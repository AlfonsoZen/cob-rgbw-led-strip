import type { WledClient } from '../wled/client.js';
import { FX_BREATHE, FX_PERCENT, SEGMENT_CENTRAL, type RgbColor, type WledSegment } from '../wled/state.js';
import { SessionStore } from './store.js';

const TICK_MS = 3_000;
const REST_MS = 8_000;

export type PomodoroPhase = 'idle' | 'running' | 'resting';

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
 * Máquina de estados del Pomodoro. Controla únicamente el Segment 0
 * (Tiras Centrales) — el Segment 1 nunca aparece en ningún payload que
 * genera esta clase, así que WLED lo deja intacto reaccionando a los
 * bajos.
 */
export class PomodoroSession {
  private phase: PomodoroPhase = 'idle';
  private tickTimer: NodeJS.Timeout | undefined;
  private restTimer: NodeJS.Timeout | undefined;
  private snapshot: WledSegment | undefined;
  private endsAt = 0;
  private totalMs = 0;

  constructor(
    private readonly wled: WledClient,
    private readonly store: SessionStore,
    /** Se invoca cuando la sesión termina o se cancela, para reportar el estado a SinricPro. */
    private readonly onEnded: () => void,
  ) {}

  get isActive(): boolean {
    return this.phase !== 'idle';
  }

  /**
   * Inicia (o re-arma, si ya había una corriendo) una sesión de `minutes`
   * minutos. Si llega un comando duplicado o una nueva duración mientras ya
   * hay una sesión activa, NO vuelve a capturar el snapshot: usar el
   * snapshot ya guardado evita el bug de capturar el propio efecto de
   * progreso del Pomodoro como si fuera el estado "original" a restaurar.
   */
  async start(minutes: number): Promise<void> {
    this.clearTimers();

    if (this.phase === 'idle') {
      this.snapshot = (await this.wled.getSegment(SEGMENT_CENTRAL)) ?? { id: SEGMENT_CENTRAL };
    }

    this.totalMs = minutes * 60_000;
    this.endsAt = Date.now() + this.totalMs;
    this.phase = 'running';

    await this.store.save({ segment: this.snapshot!, endsAt: this.endsAt, totalMs: this.totalMs });

    await this.tick();
    this.tickTimer = setInterval(() => {
      this.tick().catch((error) => console.error('[pomodoro] fallo en tick:', error));
    }, TICK_MS);
  }

  /** Cancelación explícita (Alexa apaga el switch a mitad de sesión). */
  async cancel(): Promise<void> {
    if (this.phase === 'idle') return;
    await this.finish();
  }

  /** Al arrancar el proceso: si quedó una sesión sin terminar (crash previo), restaurar ya. */
  async recoverFromDisk(): Promise<void> {
    const saved = await this.store.load();
    if (!saved) return;

    console.warn('[pomodoro] sesión sin terminar encontrada al arrancar; restaurando Segment 0.');
    await this.store.clear();
    try {
      await this.wled.setSegment(saved.segment);
    } catch (error) {
      console.error('[pomodoro] no se pudo restaurar el snapshot recuperado del disco:', error);
    }
  }

  private async tick(): Promise<void> {
    const remainingMs = Math.max(0, this.endsAt - Date.now());
    const fraction = this.totalMs === 0 ? 0 : remainingMs / this.totalMs;

    if (fraction <= 0) {
      await this.enterRest();
      return;
    }

    const color = colorForRemaining(fraction);
    try {
      await this.wled.setSegment({
        id: SEGMENT_CENTRAL,
        fx: FX_PERCENT,
        pal: 0,
        ix: Math.round(fraction * 255),
        col: [color, [0, 0, 0]],
      });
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
        fx: FX_BREATHE,
        sx: 40,
        ix: 128,
        col: [REST_BLUE, [0, 0, 0]],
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
    const snapshot = this.snapshot;
    this.phase = 'idle';
    this.snapshot = undefined;

    await this.store.clear();

    if (snapshot) {
      try {
        await this.wled.setSegment(snapshot);
      } catch (error) {
        console.error('[pomodoro] no se pudo restaurar el efecto audio-reactivo original:', error);
      }
    }

    this.onEnded();
  }

  private clearTimers(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.restTimer) clearTimeout(this.restTimer);
    this.tickTimer = undefined;
    this.restTimer = undefined;
  }
}
