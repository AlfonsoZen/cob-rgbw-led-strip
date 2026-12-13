import { SinricProLight, type SinricProLightDevice } from 'sinricpro/devices';
import { PERIODIC_POLL } from '../sinric.js';
import type { WledClient } from '../wled/client.js';
import { ALL_SEGMENT_IDS, LATERAL_SEGMENT_IDS, SEGMENT_CENTRAL } from '../wled/state.js';

const TAG = '[light]';

function alexaBrightnessToWled(pct: number): number {
  return Math.round((Math.max(0, Math.min(100, pct)) * 255) / 100);
}

function wledBrightnessToAlexa(bri: number): number {
  return Math.round((Math.max(0, Math.min(255, bri)) * 100) / 255);
}

interface LastReported {
  on: boolean;
  brightnessPct: number;
  color: [number, number, number];
}

export interface LightDevice {
  device: SinricProLightDevice;
  /**
   * Compara el estado real de WLED contra lo último reportado a SinricPro y
   * corrige (sendXEvent) si divergen. Se debe llamar periódicamente y al
   * reconectar — es lo que evita que el estado quede "congelado" para
   * Alexa como pasaba en wake-up-system (B1), por ejemplo si alguien
   * cambió las luces desde la app de WLED en vez de por voz, o si una
   * sesión de Pomodoro terminó y restauró un color distinto al reportado.
   */
  reconcile: () => Promise<void>;
  /** true mientras el Pomodoro tiene tomado el Segment 0 — pausa la reconciliación de color. */
  suspendReconcile: { value: boolean };
}

/**
 * Dispositivo A (Smart Light) — passthrough hacia WLED.
 *
 * Lección aplicada de wake-up-system (B1: el switch de Alexa quedaba
 * marcado "encendido" para siempre porque el callback confirmaba `true`
 * sin verificar nada real). Acá cada callback solo devuelve `true` si el
 * POST a WLED efectivamente tuvo éxito; si WLED no responde, se devuelve
 * `false` para que Alexa reporte el fallo en vez de mentir sobre el estado.
 */
export function createLightDevice(deviceId: string, wled: WledClient): LightDevice {
  const device = SinricProLight(deviceId);
  const suspendReconcile = { value: false };

  let lastReported: LastReported | null = null;

  device.onPowerState(async (_id, state) => {
    try {
      await wled.setState({ on: state });
      lastReported = lastReported ? { ...lastReported, on: state } : null;
      return true;
    } catch (error) {
      console.error(`${TAG} fallo al aplicar power=${state} en WLED:`, error);
      return false;
    }
  });

  device.onBrightness(async (_id, brightnessPct) => {
    try {
      await wled.setState({ bri: alexaBrightnessToWled(brightnessPct) });
      lastReported = lastReported ? { ...lastReported, brightnessPct } : null;
      return true;
    } catch (error) {
      console.error(`${TAG} fallo al aplicar brightness=${brightnessPct} en WLED:`, error);
      return false;
    }
  });

  device.onColor(async (_id, r, g, b) => {
    try {
      // Pasa el color base a los 3 segmentos físicos (comportamiento
      // "passthrough" descrito en el README) salvo que el Pomodoro tenga
      // tomado el segmento central, en cuyo caso tocarlo pisaría su
      // animación de progreso — ahí solo se actualizan los dos laterales.
      const ids = suspendReconcile.value ? LATERAL_SEGMENT_IDS : ALL_SEGMENT_IDS;
      const seg = ids.map((id) => ({ id, col: [[r, g, b]] as [number, number, number][] }));
      await wled.setState({ seg });
      lastReported = lastReported ? { ...lastReported, color: [r, g, b] } : null;
      return true;
    } catch (error) {
      console.error(`${TAG} fallo al aplicar color=(${r},${g},${b}) en WLED:`, error);
      return false;
    }
  });

  const reconcile = async (): Promise<void> => {
    if (suspendReconcile.value) return; // Pomodoro tiene el Segment 0; su color no es el color "base".

    let state;
    try {
      state = await wled.getState();
    } catch (error) {
      console.warn(`${TAG} reconciliación saltada, WLED no responde:`, error);
      return;
    }

    const centralSeg = state.seg?.find((s) => s.id === SEGMENT_CENTRAL);
    const on = state.on ?? false;
    const brightnessPct = wledBrightnessToAlexa(state.bri ?? 0);
    const rgb = centralSeg?.col?.[0];
    const color: [number, number, number] = rgb ? [rgb[0], rgb[1], rgb[2]] : [0, 0, 0];

    if (!lastReported) {
      lastReported = { on, brightnessPct, color };
      return; // primera lectura: solo establece la línea base, no emite eventos.
    }

    if (lastReported.on !== on) {
      await device.sendPowerStateEvent(on, PERIODIC_POLL);
    }
    if (lastReported.brightnessPct !== brightnessPct) {
      await device.sendBrightnessEvent(brightnessPct, PERIODIC_POLL);
    }
    if (
      lastReported.color[0] !== color[0] ||
      lastReported.color[1] !== color[1] ||
      lastReported.color[2] !== color[2]
    ) {
      await device.sendColorEvent(color[0], color[1], color[2], PERIODIC_POLL);
    }

    lastReported = { on, brightnessPct, color };
  };

  return { device, reconcile, suspendReconcile };
}
