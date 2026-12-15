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

**✅ Dirección de datos y excedente** (prueba de píxeles extremos, 2026-12-12). Las tiras
**no están cortadas a la medida**: laterales miden 300cm (deberían 240cm = 48px), centrales
200cm (deberían 180cm = 36px); el sobrante está **abajo** en todas. Corte pendiente
(próximas semanas) → el total pasará de 240 a **204 px** y habrá que actualizar WLED,
segmentos y layout de HyperHDR.

| # | Tira | Píxeles | Datos entran por | Excedente (abajo) | Útil |
|---|---|---|---|---|---|
| 1 | Lateral izq. | 0–59 | abajo ↑ | 0–11 | 12–59 |
| 2 | Central izq. | 60–99 | arriba ↓ | 96–99 | 60–95 |
| 3 | Central centro | 100–139 | abajo ↑ | 100–103 | 104–139 |
| 4 | Central der. | 140–179 | arriba ↓ | 176–179 | 140–175 |
| 5 | Lateral der. | 180–239 | abajo ↑ | 180–191 | 192–239 |

En las tiras 1, 3 y 5 el excedente está en el extremo de **entrada** de datos: cortarlo
implica re-soldar la entrada.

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

**✅ Estado real del ESP32 (2026-12-14):** existe **un único segmento** (id 0, 0→240), y los 4
presets guardados ("Two Dots", "Breathe", "Aurora", "Colorwaves") también son de un solo
segmento. **El puente impone los 3 segmentos** de `WLED_SEGMENTS` al arrancar y en cada
reconciliación (`src/wled/topology.ts`); los segmentos nuevos heredan el look del segmento 0.
La separación de frecuencias se aplica con el efecto de voz **"Música"** (`src/effects.ts`).

> Nota histórica: el enunciado original hablaba de "Segment 0 = centrales, Segment 1 =
> laterales" (2 segmentos). Quedó obsoleto con la topología zig-zag real: el central es el **1**.

---

## 3. Puente Node.js (TypeScript) + SinricPro

**Decisión 2026-12-14: el puente corre en un ESP32 siempre encendido** (el que antes era de
`../wake-up-system`, proyecto pospuesto a 2027), en `firmware/alexa-bridge/` (C++/PlatformIO).
Motivo: la PC suele estar apagada (el usuario trabaja desde una laptop) y el truco de emular
Hue/Wemo ya no funciona con los Echo modernos; SinricPro en el propio ESP32 sí. El código Node
de `src/` (salvo `src/ambilight/`) fue el prototipo de esa lógica, validado contra un WLED
simulado; **borrarlo cuando el firmware funcione en el hardware real**.

Expone 3 dispositivos virtuales a Alexa vía SinricPro (caben en el plan gratuito de 3 si se
borra el dispositivo "Computadora" de wake-up-system, que comparte cuenta) y le manda comandos
a la API JSON de WLED. Detalle completo, frases y alta en el
portal: **README** ("Comandos de voz", "Dispositivos en SinricPro").

| Dispositivo | Tipo en SinricPro | Qué hace |
|---|---|---|
| **Leds** | Custom: Power, Brightness, Color, Color Temperature, Mode "Efecto" | Todo/nada, color sólido, blancos (RGB, sin canal blanco), brillo, efectos del catálogo (incl. "Música" = micrófono) |
| **Pomodoro** | Custom: Power + Range "Minutos" | Sesión de N min solo en el central; laterales intactos |
| **Ambilight** | Switch | `lor` de WLED: 0 = muestra el USB de HyperHDR, 2 = lo ignora |

**El controlador (`firmware/alexa-bridge/src/controller.cpp`; prototipo en
`src/control/controller.ts`) es el único que le habla a WLED**. Reglas decididas por el usuario (2026-12-14):
- Pedir color o efecto **apaga el ambilight** (si no, no se vería) y se le reporta a Alexa.
- "Apaga las leds" apaga todo (ambilight y Pomodoro incluidos).
- El Pomodoro pausa el ambilight y lo reanuda al terminar. **Pedir un color o efecto cancela
  el Pomodoro** (cambio del usuario, 2026-12-15) y se aplica a las 3 zonas.
- La barra del Pomodoro **no usa el efecto Percent** (recorría las centrales en serpiente y
  empezaba lleno): se pinta LED por LED (`"i"` de la API, segmento congelado) como **3 columnas
  paralelas que suben** de abajo a arriba, en **azul**; descanso = verde respirando. Columnas y
  colores en `POMODORO_COLUMNS` de `firmware/alexa-bridge/src/config.h`: arrancan en la primera
  fila **visible** (fila 33; el escritorio tapa desde la 34 y el sobrante), recalcular al cortar.
- La intención del ambilight y el snapshot del Pomodoro se guardan en NVS porque `lor` vuelve
  a 0 al reiniciar el ESP32 de WLED; la reconciliación (15 s) lo re-impone.
- Efectos y paletas se resuelven **por nombre** contra `/json/eff` y `/json/pal`, nunca por índice.

**Firmware**: primera carga por USB (usbipd → WSL); después por Wi-Fi con
`firmware/alexa-bridge/ota.sh <ip>`. Estado y log sin cable en `http://<ip>/` y `/log`.
Credenciales en `firmware/alexa-bridge/src/secrets.h` (gitignored). Detalle en su README.
⚠️ Ambos ESP32 son CP210x: el de WLED es COM7 (ambilight), no flashear ese.

---

## 3b. Ambilight (✅ funcionando desde 2026-12-12)

```
DirectX (DISPLAY1) → HyperHDR (Windows) ─udpraw 127.0.0.1:19446→ intermediario (Node Windows)
                                                                  ─Adalight USB COM7 @115200→ ESP32/WLED
```

- **HyperHDR** (Windows nativo, `localhost:8090`) captura la pantalla y muestrea zonas según el
  layout. Calibración: temperatura R/G/B 1 / 0.92 / 0.75, umbral de retroiluminación 0,
  detector de barras negras activo, salida continua activa.
- **Layout** (modo `split`) solo en las 3 centrales: halo de arriba **hasta el techo** (mitad
  superior de la pantalla), detrás del monitor (fila por fila), halo de abajo (mitad inferior).
  Laterales y excedente apagados. Geometría en `src/ambilight/geometry.ts`; generar con
  `node scripts/hyperhdr-layout.ts --halo-top=0`. Probados y descartados por el usuario: halo
  corto (`--halo-top=10`/`14`) y modo `full` (cada central recorre la pantalla completa).
- **Intermediario** `src/ambilight/proxy.ts`: aplica una caída de brillo cuadrática en los halos
  (simula la luz rebotando en la pared) y apaga los LEDs que quedan bajo 6/255 (a ese nivel el
  WS2811 deforma el tono). El usuario probó y **descartó** una caída lineal con piso fijo
  (`--floor`): prefiere la caída dinámica hasta negro.
- **Arranque**: tarea programada de Windows "Ambilight proxy" (al iniciar sesión), instalada con
  `scripts/install-ambilight-windows.ps1 -HaloTop 0` (copia a `%LOCALAPPDATA%\ambilight`, se
  reinicia sola si se cae, log en `ambilight.log`). **Tras cambiar `src/ambilight/` hay que
  reinstalar**, y `-HaloTop` debe coincidir con el `--halo-top` del layout de HyperHDR.
  HyperHDR arranca por `HKCU\...\Run` (entrada "HyperHDR").
- **No subir de 115200 baud**: a 230400+ el lector serial de WLED pierde bytes, se desincroniza
  y se traba hasta reiniciar el ESP32.
- **Netflix/Claro Video**: solo se capturan con la aceleración por hardware del navegador
  desactivada (el DRM entrega negro a la captura). Las apps de la Store nunca funcionan.
- ⚠️ En la API de HyperHDR, `setconfig` **reemplaza la configuración completa** de la instancia:
  siempre getconfig → modificar → setconfig del objeto entero → verificar.
- Encendido por voz y pausa durante el Pomodoro: implementados en el puente vía `lor` de WLED
  (`lor: 2` ignora el USB; verificado que funciona con Adalight). Ver sección 3.

---

## 4. Estado actual del código

- ✅ Compila limpio (`npm run typecheck`). Node ≥ 23.6 corre los `.ts` directo (imports con
  extensión `.ts`, `erasableSyntaxOnly`: **nada de enums ni parameter properties**).
- ✅ Probado contra un **WLED simulado** con la lista real de efectos/paletas (2026-12-14):
  topología, color, efectos, ambilight, Pomodoro completo (progreso → descanso → restaurar),
  crash recovery, reinicio del ESP32 y WLED caído.
- ✅ Firmware `firmware/alexa-bridge/` flasheado (2026-12-14) en el ESP32 ex-wake-up-system:
  MAC `1c:c3:ab:b5:0c:94`, IP **192.168.0.133** (DHCP sin reserva, igual que WLED: reservar
  ambas). Verificado: Wi-Fi, impone los 3 segmentos en WLED, adopta el `lor` existente, web y
  **OTA por Wi-Fi** (`./ota.sh 192.168.0.133`). PlatformIO en WSL: `~/.local/bin/pio` (vía uv).
- ❌ SinricPro **desactivado** hasta poner los 3 device IDs reales en `secrets.h` (con IDs
  inválidos o repetidos el firmware no arranca SinricPro, a propósito). Nada probado con Alexa.
- ❌ Sin tests automatizados en el repo.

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
- [x] `.env.example` decía `WLED_IP=192.168.1.50`; ya dice `192.168.0.248`. La LAN real es `192.168.0.x`
      (gateway `192.168.0.1`, host Windows `192.168.0.59`, ESP32 **`192.168.0.248`**).
- [ ] El ESP32 toma IP por DHCP sin reserva → el bridge se rompe solo cuando cambie.
      Opciones: reserva DHCP en el router, IP estática en WLED, o descubrimiento por mDNS
      (`wled.local`) en el cliente. **Nota:** mDNS **no** resuelve desde WSL2 (probado), pero
      el puente ahora corre en Windows, así que `WLED_IP=wled.local` es una opción (sin probar).

### D2 — ✅ Resuelto (2026-12-14)
- Efectos y paletas se resuelven por nombre (`src/wled/catalog.ts`). De paso: *Percent* usa
  `ix` 0–100 (no 0–255) como porcentaje lleno; corregido en `session.ts`.

### D3 — Topología de 3 segmentos: impuesta por el puente (decidido 2026-12-14)
- [x] El puente crea los 3 segmentos de `WLED_SEGMENTS` si no existen (`src/wled/topology.ts`).
- [x] Separación de frecuencias: efecto de voz "Música" (laterales Gravcenter, central Freqwave).
      Valores iniciales, falta afinar a ojo.
- [x] Comentarios "Segment 0" para el central: limpiados.
- [ ] Los 4 presets de WLED siguen siendo de un solo segmento: si se cargan desde la app de
      WLED, la reconciliación vuelve a partir en 3 (heredando el look). Regrabarlos es opcional.
- [ ] Al cortar las tiras: `WLED_SEGMENTS=0-48,48-156,156-204` en `.env` y reinstalar.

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
