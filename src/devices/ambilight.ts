import { SinricProSwitch, type SinricProSwitchDevice } from 'sinricpro/devices';
import type { LedController } from '../control/controller.ts';
import { PHYSICAL_INTERACTION } from '../sinric.ts';
import { confirmed } from './result.ts';

const TAG = '[ambilight]';

/**
 * Dispositivo "Ambilight" (Switch): "Alexa, enciende/apaga el ambilight".
 *
 * No toca HyperHDR ni el intermediario: siguen mandando por USB todo el tiempo y es
 * WLED quien los muestra o los ignora (`lor`). Así encender es instantáneo y no hay
 * procesos que levantar.
 */
export function createAmbilightDevice(deviceId: string, controller: LedController): SinricProSwitchDevice {
  const device = SinricProSwitch(deviceId);

  device.onPowerState((_id, on) => confirmed(TAG, `ambilight=${on}`, () => controller.setAmbilight(on)));

  // Se apagó por otra causa (un color/efecto pedido, "apaga las leds"): que Alexa lo sepa.
  controller.events.on('ambilight', (on) => {
    device.sendPowerStateEvent(on, PHYSICAL_INTERACTION).catch((error) => {
      console.error(`${TAG} no se pudo reportar ambilight=${on}:`, error);
    });
  });

  return device;
}
