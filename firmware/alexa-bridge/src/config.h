#pragma once
#include "secrets.h"

// ── WLED ────────────────────────────────────────────────────────────────────────
// ⚠️ DHCP sin reserva (CLAUDE.md D1): reservar la IP en el router. "wled.local" no
// sirve aquí: el cliente HTTP del ESP32 no resuelve mDNS.
#define WLED_HOST "192.168.0.248"
#define WLED_TIMEOUT_MS 3000
#define WLED_RETRIES 3

// Rangos [inicio, fin) de los 3 segmentos: lateral izq., 3 centrales, lateral der.
// Tras cortar las tiras: {0,48}, {48,156}, {156,204}.
#define SEGMENTS_INIT { {0, 60}, {60, 180}, {180, 240} }

// Topología alterna, solo para efectos `parallel` (Música): cada central es su propio
// segmento, así las 3 suben a la vez en lugar de recorrerse en serie por el zig-zag.
// {id, inicio, fin, invertido}: todas empiezan abajo, en la primera fila visible (mismas
// columnas que POMODORO_COLUMNS: recalcular junto con ellas al cortar).
#define SEGMENTS_PARALLEL \
  { {0, 0, 60, false}, {1, 60, 94, true}, {2, 180, 240, false}, {3, 106, 140, false}, {4, 140, 174, true} }

// ── SinricPro ───────────────────────────────────────────────────────────────────
// Instance IDs que asigna el portal a las capacidades de las plantillas. Si el
// portal muestra otros, cambiarlos aquí (los comandos sin instancia también se aceptan).
#define LEDS_MODE_INSTANCE "modeInstance1"
#define POMODORO_RANGE_INSTANCE "rangeInstance1"

// ── Pomodoro ────────────────────────────────────────────────────────────────────
#define POMODORO_DEFAULT_MIN 25
#define POMODORO_MIN_MIN 1
#define POMODORO_MAX_MIN 120
#define POMODORO_TICK_MS 3000
#define POMODORO_REST_MS 8000

// Barra de progreso: las 3 centrales se llenan EN PARALELO de abajo hacia arriba.
// Cada columna = {píxel VISIBLE de más abajo, píxel útil de más arriba} (índices absolutos).
// La cadena es zig-zag (CLAUDE.md §1): la tira 2 y la 4 reciben datos por arriba, la 3 por
// abajo. Lo de abajo queda apagado: el sobrante sin cortar (96-99, 100-103, 176-179) y las
// filas útiles 34-35 que tapa el escritorio (medido desde la silla, ver DEFAULT_ZONES en
// src/ambilight/geometry.ts: "el escritorio tapa desde la fila 34").
// Tras cortar las tiras hay que recalcular (si el corte es solo el sobrante de abajo:
// {81, 48}, {86, 119}, {153, 120}).
#define POMODORO_COLUMNS { {93, 60}, {106, 139}, {173, 140} }
#define POMODORO_COLOR 0, 0, 255        // barra (azul)
#define POMODORO_REST_COLOR 0, 255, 60  // descanso: respira en verde

// ── Varios ──────────────────────────────────────────────────────────────────────
#define RECONCILE_MS 15000
#define HOSTNAME "led-bridge"  // http://led-bridge.local (desde Windows o la laptop)

// El relevador de wake-up-system sigue soldado: mantenerlo apagado siempre.
#define LEGACY_RELAY_PIN 33
