# Proyecto: Workspace WLED "Stealth" + Audio Reactive + SinricPro (Node.js)

## Contexto del Proyecto
Sistema de iluminación inteligente montado sobre paneles acústicos de MDF en mi escritorio.
Controla 5 tiras FCOB (WS2811 a 24V) mediante un ESP32 con firmware WLED (Sound Reactive) y
un micrófono I2S.

El ESP32 opera de forma autónoma para los efectos reactivos al audio. El puente en
**Node.js (TypeScript)** de `src/` lo integra con Alexa (vía SinricPro) y ejecuta una lógica
de temporizador Pomodoro controlada por voz.

> **Convención de este documento:** ✅ = verificado contra el dispositivo real.
> 🎯 = intención de diseño, todavía no implementada en el ESP32.
> Los desajustes entre ambos viven en la sección 6 como to-dos.

---

## 1. Arquitectura de Hardware

Valores ✅ leídos del dispositivo el **2026-10-10** (`/json/info`, `/json/cfg`):

| | |
|---|---|
| Cerebro | ESP32 (Steren genérica), WLED **16.0.1** "Niji" (FOSS), core 4.4.8 |
| IP | **192.168.0.248** — ⚠️ por DHCP, sin reserva en el router (ver D1) |
| MAC | `1c:c3:ab:b4:d9:dc` |
| Píxeles | **240** (direccionable cada 50mm → 20 px/m; la tira es COB de 720 LEDs/m) |
| Pin de datos | **GPIO 4** (se movió desde GPIO16 para descartar conflicto con PSRAM) |
| Orden de color | **RGB** (`order: 1`) |
| Canales | **RGB puro — sin canal blanco** (`rgbw: false`, `lc: 1`), pese al nombre del repo |
| Límite ABL | 10,000 mA (corregido desde los 850 mA por defecto) |
| FPS objetivo | 42 |
| Micrófono | INMP441 (I2S digital) en pines **32 / 15 / 14** — gain 60, squelch 10, AGC off |
| AudioReactive | activo y procesando |

**Tiras y topología de la cadena** (según `HARDWARE_DEBUG.md`, consistente con los 240 px
verificados): 5 tiras FCOB RGB sin cortar, `3m + 2m + 2m + 2m + 3m` = 12m, en serie zig-zag
a un solo pin:

```
lateral(3m, 60px) → central(2m, 40px) → central(2m, 40px) → central(2m, 40px) → lateral(3m, 60px)
   [0..59]              [60..99]             [100..139]           [140..179]         [180..239]
```

- Laterales (tiras 1 y 5): orientación vertical piso-techo.
- Centrales (tiras 2, 3 y 4): orientación vertical sobre el escritorio.

Las 3 centrales quedan **contiguas** (un solo rango), pero las 2 laterales quedan en
**extremos opuestos** de la cadena. Por eso "centrales vs laterales" necesita **3 segmentos
WLED, no 2**.

**Alimentación:** estrella desde una fuente de 24V/300W. Hay un parpadeo activo en
diagnóstico — bitácora completa de sospechosos y pruebas ya descartadas en
**`HARDWARE_DEBUG.md`**. No repetir pruebas listadas ahí como descartadas.

---

## 2. Configuración Lógica en WLED

**🎯 Diseño pretendido** — 3 segmentos con separación de frecuencias para el audio:

| Segmento | Rango | Tiras | Reacción de audio |
|---|---|---|---|
| 0 | 0–59 | lateral izquierda | solo bajos (Lows/Bass), alta sensibilidad |
| 1 | 60–179 | 3 centrales | medios/altos (agudos/voces), sensibilidad normal |
| 2 | 180–239 | lateral derecha | solo bajos (Lows/Bass), alta sensibilidad |

**✅ Estado real del ESP32 hoy:** existe **un único segmento** (id 0, 0→240, fx 38, pal 4),
y los 4 presets guardados ("Two Dots", "Breathe", "Aurora", "Colorwaves") también son de un
solo segmento. La separación de frecuencias **no está configurada**. Ver **D3**.

> Nota histórica: el enunciado original de este proyecto hablaba de "Segment 0 = centrales,
> Segment 1 = laterales" (2 segmentos). Eso quedó obsoleto al descubrir la topología zig-zag
> real. El código ya usa la numeración de 3 segmentos de la tabla de arriba
> (`src/wled/state.ts`), pero varios comentarios todavía dicen "Segment 0" para referirse al
> central. Ver **D3**.

---

## 3. Puente Node.js (TypeScript) + SinricPro

Aplicación de fondo que corre en mi PC. Usa el SDK de SinricPro para exponer dispositivos a
Alexa y manda comandos a la API JSON de WLED (`http://[WLED_IP]/json/state`).

### Dispositivo A: Control de Iluminación (Smart Light)
- Encender/apagar todas las luces (los 3 segmentos).
- Cambiar el color base.
- Actúa como "passthrough": traduce el comando de Alexa a un POST hacia la API JSON de WLED.

### Dispositivo B: Controlador del Pomodoro (Custom Device: Power State + Range Controller)
- Al encenderse (o al recibir un valor de tiempo), inicia una sesión de Pomodoro (ej. 25 min).
- **Lógica:**
  - Al iniciar, guarda el estado actual del segmento central (para restaurarlo al terminar).
  - Toma control **únicamente del segmento central** — los laterales siguen reactivos al audio.
  - Aplica un efecto visual de "Progreso" (efecto *Percent*) llenando la tira de un color que
    va de Verde → Ámbar → Rojo conforme se acaba el tiempo.
  - Al finalizar, el central respira suavemente en un color de "Descanso" y luego restaura el
    efecto de Audio Reactivo que tenía originalmente.

---

## 4. Estado actual del código

- ✅ Compila limpio (`npm run typecheck` → 0 errores). Node 24, ESM nativo, `--experimental-strip-types`.
- ✅ Módulos completos: `wled/client.ts` (timeout + retries con backoff), `wled/state.ts`
  (tipos + topología), `devices/light.ts` (passthrough + reconciliación), `devices/pomodoro.ts`,
  `pomodoro/session.ts` (máquina de estados), `pomodoro/store.ts` (snapshot persistido en disco),
  `config.ts` (validación fail-fast), `index.ts` (bootstrap + shutdown ordenado).
- ❌ **Nunca se ha ejecutado contra el ESP32 real ni contra SinricPro real.** Toda la validación
  fue con mocks y fallas de red simuladas. No existe `.env`.
- ❌ Sin tests automatizados.
- `src/` todavía no está committeado al momento de escribir esto.

### Lecciones heredadas de `../wake-up-system` (no re-cometerlas)
- **B1 — estado mentiroso hacia Alexa:** ningún callback de SinricPro devuelve `true` sin haber
  confirmado el cambio real en WLED. Cuando el Pomodoro termina solo, se emite
  `sendPowerStateEvent(false)` + `sendRangeValueEvent(0)` de vuelta.
- **B2 — sin reconexión de red:** cada request a WLED tiene timeout explícito y retries
  acotados; `SinricPro.begin()` reintenta con backoff exponencial en vez de crashear.
- **B3 — credenciales en claro:** `.env` está en `.gitignore`; solo `.env.example` se versiona.
- **Interop CJS/ESM del SDK:** `import SinricPro from 'sinricpro'` (como dice el README del SDK)
  **no** da el singleton bajo ESM nativo. Usar siempre `sinricPro` desde `src/sinric.ts`
  (`SinricPro.getInstance()`).

---

## 5. Entregables Esperados
1. Código completo en Node.js (TypeScript), modular y comentado.
2. Instrucciones de qué dispositivos exactos crear en el portal de SinricPro para que coincidan
   con el código.
3. Ejemplo de los payloads JSON que el script envía a WLED para el efecto del Pomodoro sin
   afectar a las tiras laterales.

---

## 6. Desajustes pendientes (to-dos)

Detectados el **2026-10-10** al validar el código contra el ESP32 real. Están aquí como
to-dos abiertos a propósito: algunos pueden quedar **corregidos o descartados** por los
features que se implementen a continuación, así que no corregirlos a ciegas — revisar primero
si el feature nuevo los vuelve irrelevantes.

### D1 — La IP de WLED está en otra subred y es dinámica
- [ ] `.env.example` dice `WLED_IP=192.168.1.50`; la LAN real es `192.168.0.x`
      (gateway `192.168.0.1`, host Windows `192.168.0.59`, ESP32 **`192.168.0.248`**).
- [ ] El ESP32 toma IP por DHCP sin reserva → el bridge se rompe solo cuando cambie.
      Opciones: reserva DHCP en el router, IP estática en WLED, o descubrimiento por mDNS
      (`wled.local`) en el cliente. **Nota:** mDNS **no** resuelve desde WSL2 (probado), así
      que si el bridge corre en WSL, mDNS no sirve como única estrategia.

### D2 — `FX_PERCENT = 74` apunta al efecto equivocado
- [ ] En WLED 16.0.1 el fx **74 es "Colortwinkles"**; el efecto *Percent* es el **98**
      (verificado en `/json/eff`, 220 efectos). Tal como está, el Pomodoro renderizaría
      destellos aleatorios en vez de una barra de progreso.
- [ ] `FX_BREATHE = 2` sí es correcto ("Breathe").
- [ ] Considerar resolver los índices por **nombre** contra `/json/eff` al arrancar, en vez de
      hardcodearlos: los índices de efectos cambian entre versiones de WLED.

### D3 — La topología de 3 segmentos no existe en el dispositivo
- [ ] El código asume `0: 0-59 / 1: 60-179 / 2: 180-239`, pero WLED tiene **un solo segmento**
      (0→240). Consecuencias concretas:
      - El Pomodoro escribe a `seg id 1`, que no existe → **no se vería nada**.
      - El passthrough de color de `light.ts` postea ids 0/1/2.
- [ ] Decidir dónde vive la topología: configurarla a mano en WLED y guardarla en un preset, o
      que el bridge la **imponga** al arrancar (postear los 3 segmentos si no existen).
- [ ] La separación de frecuencias de la sección 2 (centrales = agudos, laterales = bajos) no
      está configurada en el ESP32 en absoluto.
- [ ] Los 4 presets existentes son de un solo segmento → habrá que regrabarlos si se adopta la
      topología de 3.
- [ ] Limpiar los comentarios del código que dicen "Segment 0" refiriéndose al central
      (`session.ts`, `store.ts`, `index.ts`, README): con la numeración actual el central es
      el **1**.

### D4 — El hardware es RGB, no RGBW
- [ ] El repo se llama `cob-rgbw-led-strip` pero el dispositivo reporta `rgbw: false`, `lc: 1`,
      `rgbwm: 0`: **no hay canal blanco ni CCT**. Cualquier feature que dependa de blancos
      cálidos o mezcla de blanco tendrá que lograrse con RGB puro.

### Menores
- [ ] `CLAUDE.md` decía GPIO16 y tiras de 2.4m/1.7m; el dispositivo confirma **GPIO4** y los
      240 px solo cuadran con los 3m/2m de `HARDWARE_DEBUG.md`. Ya corregido arriba, pero vale
      re-medir físicamente para cerrar la duda.
- [ ] Latencia medida a `/json/state`: 90–140 ms desde WSL. El tick del Pomodoro cada 3s tiene
      margen de sobra, pero la reconciliación cada 15s habrá que confirmarla en uso real
      (¿genera ruido de eventos hacia Alexa?).
- [ ] `recoverFromDisk()` restaura el snapshot pero **no** reanuda el tiempo restante de la
      sesión interrumpida. Fue decisión deliberada; reconsiderar si molesta en uso real.
