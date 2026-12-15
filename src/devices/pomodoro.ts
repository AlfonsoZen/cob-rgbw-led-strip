import { SinricProCustomDevice, type SinricProCustomDeviceType } from 'sinricpro/devices';
import type { LedController } from '../control/controller.ts';
import { PERIODIC_POLL } from '../sinric.ts';
import { confirmed } from './result.ts';

const TAG = '[pomodoro-device]';

export interface PomodoroDeviceOptions {
  deviceId: string;
  rangeInstanceId: string;
  defaultMinutes: number;
  minMinutes: number;
  maxMinutes: number;
  controller: LedController;
}

/**
 * Dispositivo "Pomodoro" (Custom Device: Power State + Range Controller en minutos).
 *   "Alexa, enciende el pomodoro"     → sesión de POMODORO_MINUTES
 *   "Alexa, pon el pomodoro en 45"    → sesión de 45 minutos (re-arma si ya había una)
 *   "Alexa, apaga el pomodoro"        → cancela y restaura las luces
 *
 * Lección aplicada de wake-up-system (B1): cuando la sesión termina sola (se acaba el
 * tiempo) o se cancela, se emite `sendPowerStateEvent(false)` y `sendRangeValueEvent(0)`
 * de vuelta. Sin esto el dispositivo quedaría "encendido" para Alexa para siempre, y un
 * "Alexa, enciende el pomodoro" posterior podría no volver a disparar el comando.
 */
export function createPomodoroDevice(options: PomodoroDeviceOptions): SinricProCustomDeviceType {
  const { deviceId, rangeInstanceId, defaultMinutes, minMinutes, maxMinutes, controller } = options;
  const device = SinricProCustomDevice(deviceId, 'POMODORO');

  controller.events.on('pomodoroEnded', () => {
    device.sendPowerStateEvent(false, PERIODIC_POLL).catch((error) => {
      console.error(`${TAG} no se pudo reportar power=false tras terminar la sesión:`, error);
    });
    device.sendRangeValueEvent(0, rangeInstanceId, PERIODIC_POLL).catch((error) => {
      console.error(`${TAG} no se pudo reportar rangeValue=0 tras terminar la sesión:`, error);
    });
  });

  device.onPowerState((_id, on) =>
    on
      ? confirmed(TAG, `inicio (${defaultMinutes} min)`, () => controller.startPomodoro(defaultMinutes))
      : confirmed(TAG, 'cancelado', () => controller.cancelPomodoro()),
  );

  device.onRangeValue((_id, value, instanceId) => {
    if (instanceId !== rangeInstanceId) {
      console.warn(`${TAG} rangeValue en instancia desconocida "${instanceId}" (esperaba "${rangeInstanceId}"), ignorado`);
      return false;
    }
    // "Pon el pomodoro en 0" = cancelar.
    if (value <= 0) return confirmed(TAG, 'cancelado (0 min)', () => controller.cancelPomodoro());
    const minutes = Math.min(maxMinutes, Math.max(minMinutes, Math.round(value)));
    return confirmed(TAG, `inicio (${minutes} min)`, () => controller.startPomodoro(minutes));
  });

  return device;
}
