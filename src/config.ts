export interface Config {
  wledIp: string;
  wledTimeoutMs: number;
  sinricAppKey: string;
  sinricAppSecret: string;
  sinricLightId: string;
  sinricPomodoroId: string;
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
  return value;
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
 * Carga y valida la configuración desde process.env. Falla de forma
 * inmediata y explícita si falta algo — evita el equivalente en Node de
 * B3/B2 en wake-up-system: descubrir en producción, a medianoche, que una
 * credencial nunca se cargó porque el .env no existía.
 */
export function loadConfig(): Config {
  const config: Config = {
    wledIp: required('WLED_IP'),
    wledTimeoutMs: optionalInt('WLED_TIMEOUT_MS', 4000),
    sinricAppKey: required('SINRICPRO_APP_KEY'),
    sinricAppSecret: required('SINRICPRO_APP_SECRET'),
    sinricLightId: required('SINRICPRO_LIGHT_ID'),
    sinricPomodoroId: required('SINRICPRO_POMODORO_ID'),
    pomodoroRangeInstance: process.env['SINRICPRO_POMODORO_RANGE_INSTANCE'] ?? 'rangeInstance1',
    pomodoroDefaultMinutes: optionalInt('POMODORO_MINUTES', 25),
    pomodoroMinMinutes: optionalInt('POMODORO_MIN_MINUTES', 5),
    pomodoroMaxMinutes: optionalInt('POMODORO_MAX_MINUTES', 60),
  };

  if (config.pomodoroMinMinutes > config.pomodoroMaxMinutes) {
    throw new ConfigError('POMODORO_MIN_MINUTES no puede ser mayor que POMODORO_MAX_MINUTES');
  }

  return config;
}

export { ConfigError };
