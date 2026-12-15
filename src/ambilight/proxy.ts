/**
 * Intermediario del ambilight: HyperHDR → (UDP raw) → este proceso → (Adalight USB) → WLED.
 *
 * HyperHDR no permite ajustar el brillo por LED, así que aquí se aplica el mapa de
 * ganancias de geometry.ts: los halos se desvanecen al alejarse del monitor, como la
 * luz que rebota en una pared.
 *
 * Corre en **Windows** (el puerto COM vive ahí), con el Node de Windows:
 *   node src\ambilight\proxy.ts --com=COM7 --baud=115200 --udp=19446 --halo-top=10 --curve=2 --min=6
 *
 * En HyperHDR: Hardware LED → Controlador LED → tipo `udpraw`, host 127.0.0.1, puerto 19446.
 *
 * Sin dependencias nativas: el puerto se configura con `mode` de Windows y se escribe
 * como archivo (`\\.\COM7`).
 */
import { execFileSync } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import { buildGainMap, DEFAULT_ZONES, LED_COUNT } from './geometry.ts';

// ── Configuración (CLI) ─────────────────────────────────────────────────────
function arg(name: string, fallback: string): string {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const COM = arg('com', 'COM7');
// Más de 115200 traba el lector serial de WLED en este ESP32 (ver memoria del proyecto).
const BAUD = Number(arg('baud', '115200'));
const UDP_PORT = Number(arg('udp', '19446'));
const CURVE = Number(arg('curve', '2'));
// Con valores de 1-5/255 el redondeo y la respuesta no lineal del WS2811 deforman el
// tono (un cian tenue llega como (1,0,0): rojo). En los LEDs con caída, si el canal más
// brillante queda por debajo de este umbral, el LED se apaga en vez de cambiar de color.
const MIN_LEVEL = Number(arg('min', '6'));
// Nivel en el que termina la caída (último bloque del halo); 0 = caída hasta negro.
const FLOOR = Number(arg('floor', '0'));
const zones = { ...DEFAULT_ZONES, haloTop: Number(arg('halo-top', String(DEFAULT_ZONES.haloTop))) };
// IP de WLED para el vigilante (vacío = desactivado). ⚠️ Es DHCP sin reserva (CLAUDE.md D1).
const WLED_IP = arg('wled', '192.168.0.248');

const gains = buildGainMap(zones, CURVE, FLOOR);

// ── Trama Adalight ──────────────────────────────────────────────────────────
// "Ada" + hi + lo + (hi ^ lo ^ 0x55), con hi/lo = cantidad de LEDs - 1; luego RGB.
const frame = Buffer.alloc(6 + LED_COUNT * 3);
frame.write('Ada', 0, 'ascii');
frame[3] = (LED_COUNT - 1) >> 8;
frame[4] = (LED_COUNT - 1) & 0xff;
frame[5] = frame[3] ^ frame[4] ^ 0x55;

/** Copia los colores recibidos a la trama aplicando la ganancia de cada LED. */
function fillFrame(rgb: Buffer): void {
  const n = Math.min(LED_COUNT, Math.floor(rgb.length / 3));
  for (let i = 0; i < n; i++) {
    const g = gains[i] ?? 1;
    const o = 6 + i * 3;
    const r = Math.round((rgb[i * 3] ?? 0) * g);
    const gr = Math.round((rgb[i * 3 + 1] ?? 0) * g);
    const b = Math.round((rgb[i * 3 + 2] ?? 0) * g);
    if (g < 1 && Math.max(r, gr, b) < MIN_LEVEL) {
      frame[o] = frame[o + 1] = frame[o + 2] = 0;
    } else {
      frame[o] = r;
      frame[o + 1] = gr;
      frame[o + 2] = b;
    }
  }
  frame.fill(0, 6 + n * 3); // si llegan menos LEDs, el resto en negro
}

// ── Puerto serial ───────────────────────────────────────────────────────────
// dtr/rts en off: en placas con CP2102 esas líneas reinician el ESP32.
execFileSync('mode', [`${COM}:`, `BAUD=${BAUD}`, 'PARITY=n', 'DATA=8', 'STOP=1', 'dtr=off', 'rts=off'], {
  stdio: 'ignore',
});
const fd = fs.openSync(`\\\\.\\${COM}`, 'r+');

// El driver acepta la escritura al instante y encola los bytes; si escribimos más rápido
// de lo que salen por el cable, la latencia crece sin límite. Así que espaciamos las
// tramas al tiempo real de transmisión (10 bits por byte) + 10 % de margen, y siempre
// mandamos la más reciente (las intermedias se descartan).
const FRAME_MS = ((frame.length * 10) / BAUD) * 1000 * 1.1;
let pending: Buffer | null = null;
let lastSend = 0;
let writing = false;
const stats = { received: 0, sent: 0, dropped: 0 };

function pump(): void {
  if (writing || !pending) return;
  const wait = lastSend + FRAME_MS - Date.now();
  if (wait > 0) {
    setTimeout(pump, wait);
    return;
  }
  fillFrame(pending);
  pending = null;
  writing = true;
  lastSend = Date.now();
  fs.write(fd, frame, 0, frame.length, null, (err) => {
    writing = false;
    if (err) console.error('[serial] error al escribir:', err.message);
    else {
      stats.sent++;
      lastSentOk = Date.now();
    }
    pump();
  });
}

// ── Vigilante de WLED ───────────────────────────────────────────────────────
// El lector serial de WLED se traba con ruido en el USB (p. ej. al reiniciar Windows o al
// perder bytes) y ya no sale solo: sigue recibiendo bytes pero no entra en modo `live`.
// Si estamos mandando tramas y WLED dice que no está en vivo (y no tiene el override
// `lor` activado a propósito), se reinicia el ESP32 por HTTP. Máximo uno cada 2 min.
let lastSentOk = 0;
let lastReboot = 0;
let notLiveSince = 0;

async function wledJson(path: string, body?: object): Promise<Record<string, unknown>> {
  const res = await fetch(`http://${WLED_IP}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(3000),
  });
  return (await res.json()) as Record<string, unknown>;
}

async function watchdog(): Promise<void> {
  const now = Date.now();
  if (now - lastSentOk > 5_000) {
    notLiveSince = 0; // no estamos mandando: que no esté en vivo es normal
    return;
  }
  try {
    const info = await wledJson('/json/info');
    if (info['live'] === true) {
      notLiveSince = 0;
      return;
    }
    const state = await wledJson('/json/state');
    if (state['lor'] !== 0) return; // pausa intencional (encendido por voz / Pomodoro)
    if (!notLiveSince) notLiveSince = now;
    // Dos chequeos seguidos sin `live` (~10 s) y fuera de la ventana de espera.
    if (now - notLiveSince >= 9_000 && now - lastReboot > 120_000) {
      console.log('[vigilante] WLED no recibe aunque mandamos tramas: reiniciando el ESP32');
      lastReboot = now;
      notLiveSince = 0;
      await wledJson('/json/state', { rb: true });
    }
  } catch (err) {
    console.error('[vigilante] WLED no responde:', (err as Error).message);
  }
}
if (WLED_IP) setInterval(() => void watchdog(), 10_000).unref();

// ── Entrada UDP desde HyperHDR ──────────────────────────────────────────────
const sock = dgram.createSocket('udp4');
sock.on('message', (msg) => {
  stats.received++;
  if (pending) stats.dropped++;
  pending = msg;
  pump();
});
sock.bind(UDP_PORT, '127.0.0.1', () => {
  console.log(
    `[ambilight] UDP 127.0.0.1:${UDP_PORT} → ${COM} @ ${BAUD} | ${LED_COUNT} LEDs, ` +
      `trama cada ${FRAME_MS.toFixed(0)} ms (~${(1000 / FRAME_MS).toFixed(0)} fps) | ` +
      `haloTop=${zones.haloTop} curva=${CURVE} piso=${FLOOR} min=${MIN_LEVEL}`,
  );
});

setInterval(() => {
  console.log(`[ambilight] recibidas ${stats.received}, enviadas ${stats.sent}, descartadas ${stats.dropped} (10 s)`);
  stats.received = stats.sent = stats.dropped = 0;
}, 10_000).unref();

function shutdown(): void {
  sock.close();
  try {
    fs.closeSync(fd);
  } catch {
    /* ya cerrado */
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
