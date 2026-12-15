import { EventEmitter } from 'node:events';
import { renderEffect, type EffectDef } from '../effects.ts';
import { PomodoroSession } from '../pomodoro/session.ts';
import type { SessionStore } from '../pomodoro/store.ts';
import type { WledCatalog } from '../wled/catalog.ts';
import type { WledClient } from '../wled/client.ts';
import {
  ALL_SEGMENT_IDS,
  SEGMENT_CENTRAL,
  type RgbColor,
  type Topology,
  type WledSegment,
  type WledState,
} from '../wled/state.ts';
import { topologyMatches, topologyPayload } from '../wled/topology.ts';
import type { IntentStore } from './intent-store.ts';

const TAG = '[controller]';

interface ControllerEvents {
  /** El ambilight cambió por otra causa (color, efecto, apagar leds): reportarlo a Alexa. */
  ambilight: [on: boolean];
  /** El Pomodoro terminó solo o se canceló: reportarlo a Alexa. */
  pomodoroEnded: [];
}

/**
 * Dueño único del estado de las luces. Todos los dispositivos de Alexa pasan por aquí
 * en vez de hablarle a WLED directo, porque sus comandos interactúan entre sí:
 *
 * - **Ambilight** = `lor` de WLED (0 = muestra lo que manda HyperHDR por USB, 2 = lo
 *   ignora). Mientras está activo tapa cualquier color o efecto, así que pedir un
 *   color/efecto lo apaga (decisión del usuario, 2026-12-14), y "apaga las leds" también.
 * - **Pomodoro** pausa el ambilight mientras corre y se queda con el segmento central:
 *   un color/efecto que llegue a media sesión va a los laterales, y al central cuando
 *   la sesión termine.
 * - **Topología**: impone los 3 segmentos de `WLED_SEGMENTS` al arrancar y cada vez
 *   que reconcilia (WLED vuelve a 1 segmento cuando se reinicia).
 *
 * Los comandos se serializan (`exclusive`) para que dos órdenes seguidas de Alexa no
 * intercalen sus lecturas y escrituras contra WLED.
 */
export class LedController {
  readonly events = new EventEmitter<ControllerEvents>();
  readonly pomodoro: PomodoroSession;

  private readonly wled: WledClient;
  private readonly catalog: WledCatalog;
  private readonly topology: Topology;
  private readonly intents: IntentStore;

  private ambilightWanted = false;
  private pomodoroActive = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(deps: {
    wled: WledClient;
    catalog: WledCatalog;
    topology: Topology;
    sessionStore: SessionStore;
    intentStore: IntentStore;
  }) {
    this.wled = deps.wled;
    this.catalog = deps.catalog;
    this.topology = deps.topology;
    this.intents = deps.intentStore;
    this.pomodoro = new PomodoroSession(deps.wled, deps.sessionStore, deps.catalog, {
      takeover: () => {
        this.pomodoroActive = true;
        return { lor: 2 };
      },
      release: () => {
        this.pomodoroActive = false;
        return { lor: this.lor() };
      },
      ended: () => this.events.emit('pomodoroEnded'),
    });
  }

  /** Lo que el usuario pidió para el ambilight (puede estar en pausa por el Pomodoro). */
  get ambilight(): boolean {
    return this.ambilightWanted;
  }

  /** Recupera un Pomodoro interrumpido, lee la intención guardada e impone topología y `lor`. */
  async init(): Promise<void> {
    await this.pomodoro.recoverFromDisk();
    const saved = await this.intents.load();
    try {
      const state = await this.wled.getState();
      // Primera vez sin archivo: respetar lo que esté pasando ahora en WLED.
      this.ambilightWanted = saved?.ambilight ?? state.lor === 0;
      await this.enforce(state);
    } catch (error) {
      this.ambilightWanted = saved?.ambilight ?? false;
      console.warn(`${TAG} WLED no responde al arrancar; la reconciliación lo reintentará:`, error);
    }
    console.log(`${TAG} listo (ambilight ${this.ambilightWanted ? 'encendido' : 'apagado'})`);
  }

  // ── Comandos de Alexa ────────────────────────────────────────────────────────

  /** "Alexa, apaga las leds" apaga todo, ambilight y Pomodoro incluidos. */
  setPower(on: boolean): Promise<void> {
    return this.exclusive(async () => {
      if (on) {
        await this.wled.setState({ on: true, lor: this.lor() });
        if (this.pomodoroActive) this.pomodoro.patchSnapshot({}, true);
        return;
      }
      await this.pomodoro.cancel();
      await this.wled.setState({ on: false, lor: 2 });
      await this.commitAmbilight(false, true);
    });
  }

  setBrightness(pct: number): Promise<void> {
    const bri = Math.round((Math.max(0, Math.min(100, pct)) * 255) / 100);
    return this.exclusive(() => this.wled.setState({ on: true, bri }));
  }

  /** Color sólido en las 3 zonas. También sirve para blancos (vía `kelvinToRgb`). */
  setColor(rgb: RgbColor): Promise<void> {
    return this.exclusive(async () => {
      const fx = await this.catalog.effect('Solid');
      await this.applyLook(ALL_SEGMENT_IDS.map((id) => ({ id, fx, col: [rgb] })));
    });
  }

  setEffect(def: EffectDef): Promise<void> {
    return this.exclusive(async () => {
      const segs = await renderEffect(def, this.catalog);
      // Un efecto de audio no se ve si el micrófono está apagado en el usermod.
      await this.applyLook(segs, def.audio ? { AudioReactive: { on: true } } : {});
    });
  }

  /** "Alexa, enciende/apaga el ambilight". Si hay un Pomodoro corriendo, arranca al terminar. */
  setAmbilight(on: boolean): Promise<void> {
    return this.exclusive(async () => {
      const lor = on && !this.pomodoroActive ? 0 : 2;
      await this.wled.setState(on ? { on: true, lor } : { lor });
      if (on && this.pomodoroActive) this.pomodoro.patchSnapshot({}, true);
      await this.commitAmbilight(on, false);
    });
  }

  startPomodoro(minutes: number): Promise<void> {
    return this.exclusive(() => this.pomodoro.start(minutes));
  }

  cancelPomodoro(): Promise<void> {
    return this.exclusive(() => this.pomodoro.cancel());
  }

  /**
   * Lee WLED y corrige lo que se haya desviado (reinicio del ESP32, cambios desde la
   * app de WLED). Devuelve el estado leído para que los dispositivos se lo reporten a
   * Alexa, o `undefined` si WLED no responde.
   */
  reconcile(): Promise<WledState | undefined> {
    return this.exclusive(async () => {
      let state: WledState;
      try {
        state = await this.wled.getState();
      } catch (error) {
        console.warn(`${TAG} reconciliación saltada, WLED no responde:`, (error as Error).message);
        return undefined;
      }
      await this.enforce(state);
      return state;
    });
  }

  // ── Internos ─────────────────────────────────────────────────────────────────

  private lor(): 0 | 2 {
    return this.ambilightWanted && !this.pomodoroActive ? 0 : 2;
  }

  private async enforce(state: WledState): Promise<void> {
    const fix: WledState = {};
    if (!topologyMatches(state, this.topology)) {
      console.log(`${TAG} imponiendo los 3 segmentos (${this.topology.map((r) => `${r.start}-${r.stop}`).join(', ')})`);
      fix.seg = topologyPayload(state, this.topology);
    }
    if (state.lor !== this.lor()) {
      console.log(`${TAG} corrigiendo lor ${state.lor} → ${this.lor()}`);
      fix.lor = this.lor();
    }
    if (Object.keys(fix).length > 0) await this.wled.setState(fix);
  }

  /**
   * Aplica un look pedido por voz. Apaga el ambilight (si no, el color no se vería) y,
   * si el Pomodoro tiene el central, lo deja para cuando termine la sesión.
   */
  private async applyLook(segs: WledSegment[], extra: Partial<WledState> = {}): Promise<void> {
    const central = segs.find((s) => s.id === SEGMENT_CENTRAL);
    const toSend = this.pomodoroActive ? segs.filter((s) => s.id !== SEGMENT_CENTRAL) : segs;

    await this.wled.setState({ on: true, lor: 2, ...extra, seg: toSend });

    if (this.pomodoroActive && central) {
      const { id: _id, ...look } = central;
      this.pomodoro.patchSnapshot(look, true);
    }
    await this.commitAmbilight(false, true);
  }

  private async commitAmbilight(on: boolean, notify: boolean): Promise<void> {
    if (this.ambilightWanted === on) return;
    this.ambilightWanted = on;
    await this.intents
      .save({ ambilight: on })
      .catch((error) => console.error(`${TAG} no se pudo guardar la intención del ambilight:`, error));
    if (notify) this.events.emit('ambilight', on);
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
