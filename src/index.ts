import { loadConfig } from './config.ts';
import { LedController } from './control/controller.ts';
import { IntentStore } from './control/intent-store.ts';
import { createAmbilightDevice } from './devices/ambilight.ts';
import { createLedsDevice } from './devices/leds.ts';
import { createPomodoroDevice } from './devices/pomodoro.ts';
import { SessionStore } from './pomodoro/store.ts';
import { sinricPro } from './sinric.ts';
import { WledCatalog } from './wled/catalog.ts';
import { WledClient } from './wled/client.ts';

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
  const wled = new WledClient(config.wledHost, config.wledTimeoutMs);
  const controller = new LedController({
    wled,
    catalog: new WledCatalog(wled),
    topology: config.topology,
    sessionStore: new SessionStore(),
    intentStore: new IntentStore(),
  });

  // Recupera un Pomodoro interrumpido e impone segmentos/ambilight antes de aceptar comandos.
  await controller.init();

  const leds = createLedsDevice(config.sinricLedsId, controller);
  sinricPro.add(leds.device);
  sinricPro.add(
    createPomodoroDevice({
      deviceId: config.sinricPomodoroId,
      rangeInstanceId: config.pomodoroRangeInstance,
      defaultMinutes: config.pomodoroDefaultMinutes,
      minMinutes: config.pomodoroMinMinutes,
      maxMinutes: config.pomodoroMaxMinutes,
      controller,
    }),
  );
  sinricPro.add(createAmbilightDevice(config.sinricAmbilightId, controller));

  sinricPro.onConnected(() => console.log('[bootstrap] conectado a SinricPro'));
  sinricPro.onDisconnected(() => console.warn('[bootstrap] desconectado de SinricPro (el SDK reintentará solo)'));

  await connectWithRetry({ appKey: config.sinricAppKey, appSecret: config.sinricAppSecret });

  const reconcileInterval = setInterval(() => {
    controller
      .reconcile()
      .then((state) => (state ? leds.report(state) : undefined))
      .catch((error) => console.error('[bootstrap] fallo en reconciliación:', error));
  }, RECONCILE_INTERVAL_MS);

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[bootstrap] recibido ${signal}, cerrando...`);
    clearInterval(reconcileInterval);
    try {
      await controller.cancelPomodoro(); // restaura las luces si había una sesión activa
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
