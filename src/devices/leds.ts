import { SinricProCustomDevice, type SinricProCustomDeviceType } from 'sinricpro/devices';
import { kelvinToRgb } from '../color.ts';
import type { LedController } from '../control/controller.ts';
import { EFFECTS, findEffect } from '../effects.ts';
import { PERIODIC_POLL } from '../sinric.ts';
import { SEGMENT_CENTRAL, type RgbColor, type WledState } from '../wled/state.ts';
import { confirmed } from './result.ts';

const TAG = '[leds]';

interface LastReported {
  on: boolean;
  brightnessPct: number;
  color: RgbColor;
}

export interface LedsDevice {
  device: SinricProCustomDeviceType;
  /**
   * Compara el estado real de WLED contra lo último reportado a SinricPro y emite
   * eventos si divergen (p. ej. alguien cambió las luces desde la app de WLED). Evita
   * que Alexa se quede con un estado "congelado" como en wake-up-system (B1).
   */
  report: (state: WledState) => Promise<void>;
}

/**
 * Dispositivo "Leds" (Custom Device: Power, Brightness, Color, Color Temperature y
 * Mode Controller para los efectos). Frases:
 *   "Alexa, enciende/apaga las leds"            → todo (apagar también apaga el ambilight)
 *   "Alexa, pon las leds en rojo"               → color sólido en las 3 zonas
 *   "Alexa, pon las leds en blanco cálido"      → temperatura de color imitada con RGB
 *   "Alexa, pon las leds al 40 por ciento"      → brillo global
 *   "Alexa, pon el efecto de las leds en aurora" → efecto del catálogo (src/effects.ts)
 */
export function createLedsDevice(deviceId: string, controller: LedController): LedsDevice {
  const device = SinricProCustomDevice(deviceId, 'LEDS');
  let last: LastReported | null = null;

  const remember = (patch: Partial<LastReported>): void => {
    if (last) last = { ...last, ...patch };
  };

  device.onPowerState((_id, on) =>
    confirmed(TAG, `power=${on}`, async () => {
      await controller.setPower(on);
      remember({ on });
    }),
  );

  device.onBrightness((_id, brightnessPct) =>
    confirmed(TAG, `brillo=${brightnessPct}%`, async () => {
      await controller.setBrightness(brightnessPct);
      remember({ on: true, brightnessPct });
    }),
  );

  device.onColor((_id, r, g, b) =>
    confirmed(TAG, `color=(${r},${g},${b})`, async () => {
      await controller.setColor([r, g, b]);
      remember({ on: true, color: [r, g, b] });
    }),
  );

  device.onColorTemperature((_id, kelvin) => {
    const rgb = kelvinToRgb(kelvin);
    return confirmed(TAG, `temperatura=${kelvin}K → (${rgb.join(',')})`, async () => {
      await controller.setColor(rgb);
      remember({ on: true, color: rgb });
    });
  });

  device.onSetMode((_id, mode) => {
    const def = findEffect(mode);
    if (!def) {
      const known = EFFECTS.map((e) => e.name).join(', ');
      console.warn(`${TAG} efecto desconocido "${mode}" (conocidos: ${known})`);
      return { success: false, message: `No conozco el efecto "${mode}"` };
    }
    return confirmed(TAG, `efecto=${def.name}`, async () => {
      await controller.setEffect(def);
      remember({ on: true });
    });
  });

  const report = async (state: WledState): Promise<void> => {
    const central = state.seg?.find((s) => s.id === SEGMENT_CENTRAL);
    const rgb = central?.col?.[0];
    const now: LastReported = {
      on: state.on ?? false,
      brightnessPct: Math.round(((state.bri ?? 0) * 100) / 255),
      color: rgb ? [rgb[0], rgb[1], rgb[2]] : [0, 0, 0],
    };

    if (!last) {
      last = now; // primera lectura: solo establece la línea base, no emite eventos.
      return;
    }

    if (last.on !== now.on) await device.sendPowerStateEvent(now.on, PERIODIC_POLL);
    if (last.brightnessPct !== now.brightnessPct) await device.sendBrightnessEvent(now.brightnessPct, PERIODIC_POLL);
    // Durante el Pomodoro el central muestra la barra de progreso, no el color "base".
    const colorChanged = now.color.some((c, i) => c !== last!.color[i]);
    if (colorChanged && !controller.pomodoro.isActive) {
      await device.sendColorEvent(now.color[0], now.color[1], now.color[2], PERIODIC_POLL);
    }

    last = { ...now, color: controller.pomodoro.isActive ? last.color : now.color };
  };

  return { device, report };
}
