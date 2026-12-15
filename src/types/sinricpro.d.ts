/**
 * Tipos ambientales mínimos para el paquete `sinricpro` (v5.1.0).
 *
 * El README del paquete promete "Full TypeScript support with strong
 * typing", pero el tarball publicado en npm (dist/) no incluye ningún
 * archivo .d.ts — solo .js + .js.map. Sin este shim, todo el SDK entra
 * como `any` y perdemos el chequeo de tipos justo en el borde con
 * SinricPro/Alexa. Cubre únicamente la superficie que este proyecto usa;
 * si se agregan más capacidades (Thermostat, etc.) hay que extenderlo.
 */

declare module 'sinricpro' {
  export type InteractionCause =
    | 'PHYSICAL_INTERACTION'
    | 'APP_INTERACTION'
    | 'VOICE_INTERACTION'
    | 'PERIODIC_POLL';

  export const PHYSICAL_INTERACTION: InteractionCause;
  export const APP_INTERACTION: InteractionCause;
  export const VOICE_INTERACTION: InteractionCause;
  export const PERIODIC_POLL: InteractionCause;

  export type CallbackResult = boolean | { success: boolean; message?: string };

  export interface SinricProDeviceLike {
    getDeviceId(): string;
  }

  export interface PowerStateCapable extends SinricProDeviceLike {
    onPowerState(callback: (deviceId: string, state: boolean) => Promise<CallbackResult> | CallbackResult): void;
    sendPowerStateEvent(state: boolean, cause?: InteractionCause): Promise<boolean>;
  }

  export interface BrightnessCapable extends SinricProDeviceLike {
    onBrightness(
      callback: (deviceId: string, brightness: number) => Promise<CallbackResult> | CallbackResult,
    ): void;
    sendBrightnessEvent(brightness: number, cause?: InteractionCause): Promise<boolean>;
  }

  export interface ColorCapable extends SinricProDeviceLike {
    onColor(
      callback: (deviceId: string, r: number, g: number, b: number) => Promise<CallbackResult> | CallbackResult,
    ): void;
    sendColorEvent(r: number, g: number, b: number, cause?: InteractionCause): Promise<boolean>;
  }

  export interface ColorTemperatureCapable extends SinricProDeviceLike {
    /** `colorTemperature` en Kelvin (Alexa usa 2200, 2700, 4000, 5500, 7000). */
    onColorTemperature(
      callback: (deviceId: string, colorTemperature: number) => Promise<CallbackResult> | CallbackResult,
    ): void;
    sendColorTemperatureEvent(colorTemperature: number, cause?: InteractionCause): Promise<boolean>;
  }

  export interface ModeCapable extends SinricProDeviceLike {
    onSetMode(
      callback: (deviceId: string, mode: string, instanceId: string) => Promise<CallbackResult> | CallbackResult,
    ): void;
    sendModeEvent(mode: string, instanceId?: string, cause?: InteractionCause): Promise<boolean>;
  }

  export interface RangeCapable extends SinricProDeviceLike {
    onRangeValue(
      callback: (
        deviceId: string,
        rangeValue: number,
        instanceId: string,
      ) => Promise<CallbackResult> | CallbackResult,
    ): void;
    onAdjustRangeValue(
      callback: (
        deviceId: string,
        rangeValueDelta: number,
        instanceId: string,
      ) => Promise<CallbackResult> | CallbackResult,
    ): void;
    sendRangeValueEvent(rangeValue: number, instanceId?: string, cause?: InteractionCause): Promise<boolean>;
  }

  export interface SinricProConfig {
    appKey: string;
    appSecret: string;
    serverUrl?: string;
    debug?: boolean;
  }

  export class SinricPro {
    static getInstance(): SinricPro;
    begin(config: SinricProConfig): Promise<void>;
    add<T extends SinricProDeviceLike>(device: T): T;
    onConnected(callback: () => void): void;
    onDisconnected(callback: () => void): void;
    stop(): Promise<void>;
  }

  // A propósito NO se declara `export default` acá. El README del SDK
  // muestra `import SinricPro from 'sinricpro'` y usarlo directamente como
  // singleton — eso funciona bajo CommonJS/ts-node (como corren sus propios
  // examples), pero bajo Node ESM nativo (este proyecto: "type": "module")
  // el default export de un paquete CJS es el objeto de exports completo,
  // no `exports.default`. `SinricPro.add(...)` con ese import compila pero
  // falla en runtime con "SinricPro.add is not a function". Usar siempre
  // `SinricPro.getInstance()` (ver src/sinric.ts) en vez del default import.
}

declare module 'sinricpro/devices' {
  import type {
    BrightnessCapable,
    ColorCapable,
    ColorTemperatureCapable,
    ModeCapable,
    PowerStateCapable,
    RangeCapable,
  } from 'sinricpro';

  export type SinricProLightDevice = PowerStateCapable & BrightnessCapable & ColorCapable;
  export function SinricProLight(deviceId: string): SinricProLightDevice;

  export type SinricProSwitchDevice = PowerStateCapable;
  export function SinricProSwitch(deviceId: string): SinricProSwitchDevice;

  export type SinricProCustomDeviceType = PowerStateCapable &
    BrightnessCapable &
    ColorCapable &
    ColorTemperatureCapable &
    RangeCapable &
    ModeCapable;
  export function SinricProCustomDevice(deviceId: string, productType?: string): SinricProCustomDeviceType;
}
