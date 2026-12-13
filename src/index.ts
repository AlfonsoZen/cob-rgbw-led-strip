import { sinricPro } from './sinric.js';
import { loadConfig } from './config.js';
import { WledClient } from './wled/client.js';
import { createLightDevice } from './devices/light.js';
import { createPomodoroDevice } from './devices/pomodoro.js';

const RECONCILE_INTERVAL_MS = 15_000;
const CONNECT_MAX_BACKOFF_MS = 30_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * `SinricPro.begin()` lanza si la primera conexión falla (ver dist/core/SinricPro.js).
 * Sin reintentos acá, un arranque en el que la red todavía no está lista
 * (ej. el script arranca como servicio antes de que la PC tenga IP) mata
 * el proceso una sola vez y se queda caído — el mismo patrón de "conectar
 * una vez y nunca más" que dejó muerto el disparo por Alexa en
 * wake-up-system (B2), solo que ahí era un `while` bloqueante y acá sería
 * un crash. El SDK sí reconecta solo el WebSocket una vez conectado
 * (WebSocketClient.scheduleReconnect); este retry cubre únicamente el
 * primer `begin()`.
 */
async function connectWithRetry(config: { appKey: string; appSecret: string }): Promise<void> {
  let attempt = 0;
  for (;;) {
    try {
      await sinricPro.begin(config);
      return;
    } catch (error) {
      attempt++;
      const backoff = Math.min(1000 * 2 ** attempt, CONNECT_MAX_BACKOFF_MS);
      console.error(`[bootstrap] fallo al conectar con SinricPro (intento ${attempt}), reintentando en ${backoff}ms:`, error);
      await sleep(backoff);
    }
  }
}

async function main(): Promise<void> {
  const config = loadConfig();
  const wled = new WledClient(config.wledIp, config.wledTimeoutMs);

  const light = createLightDevice(config.sinricLightId, wled);
  const pomodoro = createPomodoroDevice({
    deviceId: config.sinricPomodoroId,
    rangeInstanceId: config.pomodoroRangeInstance,
    defaultMinutes: config.pomodoroDefaultMinutes,
    minMinutes: config.pomodoroMinMinutes,
    maxMinutes: config.pomodoroMaxMinutes,
    wled,
    suspendLightReconcile: light.suspendReconcile,
  });

  // Recuperación de crash: si quedó una sesión de Pomodoro a medias de una
  // corrida anterior, restaurar el Segment 0 antes de aceptar comandos nuevos.
  await pomodoro.session.recoverFromDisk();

  sinricPro.add(light.device);
  sinricPro.add(pomodoro.device);

  sinricPro.onConnected(() => console.log('[bootstrap] conectado a SinricPro'));
  sinricPro.onDisconnected(() => console.warn('[bootstrap] desconectado de SinricPro (el SDK reintentará solo)'));

  await connectWithRetry({ appKey: config.sinricAppKey, appSecret: config.sinricAppSecret });

  const reconcileInterval = setInterval(() => {
    light.reconcile().catch((error) => console.error('[bootstrap] fallo en reconciliación de luces:', error));
  }, RECONCILE_INTERVAL_MS);

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[bootstrap] recibido ${signal}, cerrando...`);
    clearInterval(reconcileInterval);
    try {
      await pomodoro.session.cancel(); // restaura las luces si había una sesión activa
    } catch (error) {
      console.error('[bootstrap] fallo al cancelar el Pomodoro durante el shutdown:', error);
    }
    try {
      await sinricPro.stop();
    } catch (error) {
      console.error('[bootstrap] fallo al detener SinricPro:', error);
    }
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

// Nunca morir en silencio: un error no manejado en un script de fondo sin
// esto simplemente termina el proceso sin rastro útil, y el bridge queda
// caído hasta que alguien note que Alexa dejó de responder.
process.on('unhandledRejection', (reason) => {
  console.error('[bootstrap] unhandledRejection:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('[bootstrap] uncaughtException:', error);
  process.exit(1);
});

main().catch((error) => {
  console.error('[bootstrap] fallo fatal al iniciar:', error);
  process.exit(1);
});
