import type { Topology } from './wled/state.ts';
import { parseTopology } from './wled/topology.ts';

export interface Config {
  wledHost: string;
  wledTimeoutMs: number;
  topology: Topology;
  sinricAppKey: string;
  sinricAppSecret: string;
  sinricLedsId: string;
  sinricPomodoroId: string;
  sinricAmbilightId: string;
  pomodoroRangeInstance: string;
  pomodoroDefaultMinutes: number;
  pomodoroMinMinutes: number;
  pomodoroMaxMinutes: number;
}

class ConfigError extends Error {}

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new ConfigError(`Falta la variable de entorno ${name} (ver .env.example)`);
  }
  return value.trim();
}

function optional(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? fallback : value.trim();
}

function optionalInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) {
    throw new ConfigError(`La variable ${name} debe ser un entero, recibido: "${raw}"`);
  }
  return parsed;
}

/**
 * Carga y valida la configuración desde process.env. Falla de forma inmediata y
 * explícita si falta algo — evita el equivalente en Node de B3/B2 en wake-up-system:
 * descubrir en producción, a medianoche, que una credencial nunca se cargó.
 */
export function loadConfig(): Config {
  let topology: Topology;
  try {
    topology = parseTopology(optional('WLED_SEGMENTS', '0-60,60-180,180-240'));
  } catch (error) {
    throw new ConfigError((error as Error).message);
  }

  const config: Config = {
    wledHost: required('WLED_IP'),
    wledTimeoutMs: optionalInt('WLED_TIMEOUT_MS', 4000),
    topology,
    sinricAppKey: required('SINRICPRO_APP_KEY'),
    sinricAppSecret: required('SINRICPRO_APP_SECRET'),
    sinricLedsId: required('SINRICPRO_LEDS_ID'),
    sinricPomodoroId: required('SINRICPRO_POMODORO_ID'),
    sinricAmbilightId: required('SINRICPRO_AMBILIGHT_ID'),
    pomodoroRangeInstance: optional('SINRICPRO_POMODORO_RANGE_INSTANCE', 'rangeInstance1'),
    pomodoroDefaultMinutes: optionalInt('POMODORO_MINUTES', 25),
    pomodoroMinMinutes: optionalInt('POMODORO_MIN_MINUTES', 1),
    pomodoroMaxMinutes: optionalInt('POMODORO_MAX_MINUTES', 120),
  };

  if (config.pomodoroMinMinutes > config.pomodoroMaxMinutes) {
    throw new ConfigError('POMODORO_MIN_MINUTES no puede ser mayor que POMODORO_MAX_MINUTES');
  }
  const ids = [config.sinricLedsId, config.sinricPomodoroId, config.sinricAmbilightId];
  if (new Set(ids).size !== ids.length) {
    throw new ConfigError('Los 3 SINRICPRO_*_ID deben ser distintos (uno por dispositivo del portal)');
  }

  return config;
}

export { ConfigError };
