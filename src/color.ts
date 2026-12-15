import type { RgbColor } from './wled/state.ts';

/**
 * Temperatura de color (K) → RGB, aproximación de Tanner Helland.
 *
 * Las tiras son RGB puro, sin canal blanco (CLAUDE.md D4): "Alexa, pon las leds en
 * blanco cálido" (2200 K) solo se puede imitar mezclando rojo, verde y azul.
 */
export function kelvinToRgb(kelvin: number): RgbColor {
  const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
  const clamp = (v: number): number => Math.round(Math.max(0, Math.min(255, v)));

  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;

  return [clamp(r), clamp(g), clamp(b)];
}
