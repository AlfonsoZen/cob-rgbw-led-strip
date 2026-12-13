import { SinricProCustomDevice, type SinricProCustomDeviceType } from 'sinricpro/devices';
import { PERIODIC_POLL } from '../sinric.js';
import type { WledClient } from '../wled/client.js';
import { PomodoroSession } from '../pomodoro/session.js';
import { SessionStore } from '../pomodoro/store.js';

const TAG = '[pomodoro-device]';

export interface PomodoroDeviceOptions {
  deviceId: string;
  rangeInstanceId: string;
  defaultMinutes: number;
  minMinutes: number;
  maxMinutes: number;
  wled: WledClient;
  /** Compartido con el dispositivo de luces: en true mientras el Pomodoro tiene el Segment 0. */
  suspendLightReconcile: { value: boolean };
}

export interface PomodoroDevice {
  device: SinricProCustomDeviceType;
  session: PomodoroSession;
}

/**
 * Dispositivo B — Controlador del Pomodoro (Custom Device: Power State + Range Controller).
 *
 * Lección aplicada de wake-up-system (B1): cuando la sesión termina sola
 * (se acaba el tiempo) o se cancela, se emite `sendPowerStateEvent(false)`
 * y `sendRangeValueEvent(0)` de vuelta a SinricPro. Sin esto, igual que el
 * switch momentáneo del relevador que quedaba "encendido" para Alexa para
 * siempre, este dispositivo quedaría marcado como Pomodoro activo aunque
 * ya hubiera terminado, y un "Alexa, inicia el Pomodoro" posterior podría
 * no volver a disparar el comando.
 */
export function createPomodoroDevice(options: PomodoroDeviceOptions): PomodoroDevice {
  const { deviceId, rangeInstanceId, defaultMinutes, minMinutes, maxMinutes, wled, suspendLightReconcile } = options;

  const device = SinricProCustomDevice(deviceId, 'POMODORO');
  const store = new SessionStore();

  const session = new PomodoroSession(wled, store, () => {
    suspendLightReconcile.value = false;
    device.sendPowerStateEvent(false, PERIODIC_POLL).catch((error) => {
      console.error(`${TAG} no se pudo reportar power=false tras terminar la sesión:`, error);
    });
    device.sendRangeValueEvent(0, rangeInstanceId, PERIODIC_POLL).catch((error) => {
      console.error(`${TAG} no se pudo reportar rangeValue=0 tras terminar la sesión:`, error);
    });
  });

  device.onPowerState(async (_id, state) => {
    if (!state) {
      try {
        await session.cancel();
        return true;
      } catch (error) {
        console.error(`${TAG} fallo al cancelar la sesión:`, error);
        return false;
      }
    }

    suspendLightReconcile.value = true;
    try {
      await session.start(defaultMinutes);
      return true;
    } catch (error) {
      suspendLightReconcile.value = false;
      console.error(`${TAG} fallo al iniciar la sesión por defecto (${defaultMinutes} min):`, error);
      return false;
    }
  });

  device.onRangeValue(async (_id, value, instanceId) => {
    if (instanceId !== rangeInstanceId) {
      console.warn(`${TAG} rangeValue en instancia desconocida "${instanceId}", ignorado`);
      return false;
    }

    const minutes = Math.min(maxMinutes, Math.max(minMinutes, Math.round(value)));
    suspendLightReconcile.value = true;
    try {
      await session.start(minutes);
      return true;
    } catch (error) {
      suspendLightReconcile.value = false;
      console.error(`${TAG} fallo al iniciar la sesión de ${minutes} min:`, error);
      return false;
    }
  });

  return { device, session };
}
