import type { WledClient } from '../wled/client.ts';
import type { WledCatalog } from '../wled/catalog.ts';
import { pickLook, SEGMENT_CENTRAL, type RgbColor, type WledSegment, type WledState } from '../wled/state.ts';
import type { PersistedSession, SessionStore } from './store.ts';

const TICK_MS = 3_000;
const REST_MS = 8_000;

export type PomodoroPhase = 'idle' | 'running' | 'resting';

/** Enganches con el resto del sistema (el LedController). */
export interface SessionHooks {
  /** Campos globales extra al tomar el control, p. ej. `{ lor: 2 }` para pausar el ambilight. */
  takeover(): Partial<WledState>;
  /** Campos globales extra al soltarlo, p. ej. `{ lor: 0 }` para reanudar el ambilight. */
  release(): Partial<WledState>;
  /** La sesión terminó (sola o cancelada): reportar el estado a SinricPro. */
  ended(): void;
}

function lerp(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

function lerpColor(a: RgbColor, b: RgbColor, t: number): RgbColor {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

const GREEN: RgbColor = [0, 255, 0];
const AMBER: RgbColor = [255, 200, 0];
const RED: RgbColor = [255, 0, 0];
const REST_BLUE: RgbColor = [0, 120, 255];

/** Verde (100%) -> Ámbar (60%) -> Rojo (0%), interpolado, según el tiempo restante. */
function colorForRemaining(fraction: number): RgbColor {
  if (fraction >= 0.6) {
    const t = 1 - (fraction - 0.6) / 0.4; // 1.0 -> 0.6 se mapea a 0 -> 1
    return lerpColor(GREEN, AMBER, t);
  }
  const t = 1 - fraction / 0.6; // 0.6 -> 0.0 se mapea a 0 -> 1
  return lerpColor(AMBER, RED, t);
}

/**
 * Máquina de estados del Pomodoro. Controla únicamente el segmento central (id 1,
 * las 3 tiras de enmedio): los laterales (ids 0 y 2) nunca aparecen en los payloads de
 * esta clase, así que WLED los deja con su efecto (p. ej. reaccionando a los bajos).
 */
export class PomodoroSession {
  private readonly wled: WledClient;
  private readonly store: SessionStore;
  private readonly catalog: WledCatalog;
  private readonly hooks: SessionHooks;

  private phase: PomodoroPhase = 'idle';
  private tickTimer: NodeJS.Timeout | undefined;
  private restTimer: NodeJS.Timeout | undefined;
  private snapshot: PersistedSession['snapshot'] | undefined;
  private endsAt = 0;
  private totalMs = 0;
  private fxPercent = 0;
  /** Sube con cada start/finish: un tick que ya iba en vuelo no pinta sobre una sesión nueva o terminada. */
  private generation = 0;

  constructor(wled: WledClient, store: SessionStore, catalog: WledCatalog, hooks: SessionHooks) {
    this.wled = wled;
    this.store = store;
    this.catalog = catalog;
    this.hooks = hooks;
  }

  get isActive(): boolean {
    return this.phase !== 'idle';
  }

  /**
   * Inicia (o re-arma, si ya había una corriendo) una sesión de `minutes` minutos.
   * Si llega un comando duplicado o una nueva duración mientras ya hay una sesión
   * activa, NO vuelve a capturar el snapshot: usar el ya guardado evita capturar el
   * propio efecto de progreso como si fuera el estado "original" a restaurar.
   *
   * Lanza si el primer render falla, para que Alexa reporte el error (lección B1).
   */
  async start(minutes: number): Promise<void> {
    // Resolver los efectos antes de tocar nada: si WLED no responde, no hay nada que deshacer.
    this.fxPercent = await this.catalog.effect('Percent');
    const wasIdle = this.phase === 'idle';

    if (wasIdle) {
      const state = await this.wled.getState();
      this.snapshot = {
        // Sin start/stop: la topología la impone el controlador.
        segment: { ...pickLook(state.seg?.find((s) => s.id === SEGMENT_CENTRAL)), id: SEGMENT_CENTRAL },
        on: state.on ?? true,
      };
    }

    this.clearTimers();
    this.generation++;
    this.totalMs = minutes * 60_000;
    this.endsAt = Date.now() + this.totalMs;
    this.phase = 'running';

    try {
      await this.store.save({ snapshot: this.snapshot!, endsAt: this.endsAt, totalMs: this.totalMs });
      await this.wled.setState({ on: true, ...this.hooks.takeover(), seg: [this.progressSegment(1)] });
    } catch (error) {
      if (wasIdle) {
        this.phase = 'idle';
        this.snapshot = undefined;
        this.hooks.release();
        await this.store.clear().catch(() => undefined);
      }
      throw error;
    }

    const gen = this.generation;
    this.tickTimer = setInterval(() => {
      this.tick(gen).catch((error) => console.error('[pomodoro] fallo en tick:', error));
    }, TICK_MS);
  }

  /** Cancelación explícita ("Alexa, apaga el pomodoro"). */
  async cancel(): Promise<void> {
    if (this.phase === 'idle') return;
    await this.finish();
  }

  /**
   * Cambia lo que se restaurará al terminar. Lo usa el controlador cuando llega un
   * color/efecto/encendido a media sesión: el central sigue mostrando el progreso,
   * pero al terminar queda con lo último que se pidió en vez de con lo de antes.
   */
  patchSnapshot(segment: Partial<WledSegment>, on?: boolean): void {
    if (!this.snapshot) return;
    this.snapshot = {
      segment: { ...this.snapshot.segment, ...segment, id: SEGMENT_CENTRAL },
      on: on ?? this.snapshot.on,
    };
    this.store
      .save({ snapshot: this.snapshot, endsAt: this.endsAt, totalMs: this.totalMs })
      .catch((error) => console.error('[pomodoro] no se pudo persistir el snapshot actualizado:', error));
  }

  /**
   * Al arrancar el proceso: si quedó una sesión sin terminar (crash previo), restaurar
   * ya. No reanuda el tiempo restante (decisión deliberada, ver CLAUDE.md "Menores").
   * @returns true si había una sesión que restaurar.
   */
  async recoverFromDisk(): Promise<boolean> {
    const saved = await this.store.load();
    if (!saved) return false;

    console.warn('[pomodoro] sesión sin terminar encontrada al arrancar; restaurando el segmento central.');
    await this.store.clear();
    try {
      await this.wled.setState({ on: saved.snapshot.on, seg: [saved.snapshot.segment] });
    } catch (error) {
      console.error('[pomodoro] no se pudo restaurar el snapshot recuperado del disco:', error);
    }
    return true;
  }

  private progressSegment(fraction: number): WledSegment {
    return {
      id: SEGMENT_CENTRAL,
      fx: this.fxPercent,
      pal: 0,
      // Percent: ix 0..100 = porcentaje lleno (100..200 llena en sentido contrario).
      ix: Math.round(fraction * 100),
      col: [colorForRemaining(fraction), [0, 0, 0], [0, 0, 0]],
    };
  }

  private async tick(gen: number): Promise<void> {
    if (gen !== this.generation || this.phase !== 'running') return;
    const remainingMs = Math.max(0, this.endsAt - Date.now());
    const fraction = this.totalMs === 0 ? 0 : remainingMs / this.totalMs;

    if (fraction <= 0) {
      await this.enterRest();
      return;
    }

    try {
      await this.wled.setSegment(this.progressSegment(fraction));
    } catch (error) {
      // Un tick perdido no es motivo para cancelar la sesión completa: el
      // siguiente tick lo corrige solo si WLED vuelve a responder.
      console.warn('[pomodoro] tick de progreso falló, se reintenta en el siguiente ciclo:', error);
    }
  }

  private async enterRest(): Promise<void> {
    this.clearTimers();
    this.phase = 'resting';

    try {
      await this.wled.setSegment({
        id: SEGMENT_CENTRAL,
        fx: await this.catalog.effect('Breathe'),
        pal: 0,
        sx: 40,
        ix: 128,
        col: [REST_BLUE, [0, 0, 0], [0, 0, 0]],
      });
    } catch (error) {
      console.error('[pomodoro] no se pudo aplicar el color de descanso:', error);
    }

    this.restTimer = setTimeout(() => {
      this.finish().catch((error) => console.error('[pomodoro] fallo al finalizar la sesión:', error));
    }, REST_MS);
  }

  private async finish(): Promise<void> {
    this.clearTimers();
    this.generation++;
    const snapshot = this.snapshot;
    this.phase = 'idle';
    this.snapshot = undefined;

    await this.store.clear();

    const release = this.hooks.release();
    try {
      await this.wled.setState(snapshot ? { on: snapshot.on, ...release, seg: [snapshot.segment] } : release);
    } catch (error) {
      console.error('[pomodoro] no se pudo restaurar el estado original:', error);
    }

    this.hooks.ended();
  }

  private clearTimers(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.restTimer) clearTimeout(this.restTimer);
    this.tickTimer = undefined;
    this.restTimer = undefined;
  }
}
