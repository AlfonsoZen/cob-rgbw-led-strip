# Workspace WLED "Stealth" — Audio Reactive + Alexa (SinricPro)

Sistema de iluminación montado sobre paneles acústicos de MDF en el escritorio: cinco tiras
FCOB WS2811 a 24V controladas por un ESP32 con **WLED** (audio reactivo con micrófono I2S),
un **ambilight** con HyperHDR, y un **segundo ESP32** que expone todo a **Alexa vía
SinricPro**: encendido, color, efectos, modo música, ambilight y un **Pomodoro** que se pinta
en las tiras centrales.

> **Estado:** funcionando con Alexa real desde el 2026-12-15 (ambilight, color, efectos y
> Pomodoro). Pendiente: la frase de voz del Pomodoro (ver [Comandos de voz](#comandos-de-voz)).

---

## Índice

- [Comandos de voz](#comandos-de-voz)
- [Arquitectura](#arquitectura)
- [Dispositivos en SinricPro](#dispositivos-en-sinricpro)
- [Cómo interactúan los comandos](#cómo-interactúan-los-comandos)
- [Efectos](#efectos)
- [Lógica del Pomodoro](#lógica-del-pomodoro)
- [Payloads JSON hacia WLED](#payloads-json-hacia-wled)
- [Repositorio](#repositorio)
- [Lecciones aplicadas de wake-up-system](#lecciones-aplicadas-de-wake-up-system)
- [Roadmap](#roadmap)

---

## Comandos de voz

| Quiero… | Frase | Dispositivo |
|---|---|---|
| Encender / apagar todo | "Alexa, enciende / apaga las leds" | Leds |
| Color | "Alexa, pon las leds en rojo" | Leds |
| Efecto | "Alexa, pon el efecto de las leds en aurora" | Leds |
| Luces que escuchan | "Alexa, pon el efecto de las leds en música" | Leds |
| Ambilight | "Alexa, enciende / apaga el ambilight" | Ambilight |
| Pomodoro de N min | "Alexa, pon enfoque en 45" | Pomodoro (renombrado "Enfoque") |
| Pomodoro por defecto | "Alexa, enciende enfoque" (25 min) | Pomodoro |
| Cancelar Pomodoro | "Alexa, apaga enfoque" | Pomodoro |

⚠️ **Alexa captura la palabra "pomodoro"** y pone su propio temporizador en pantalla, sin
llegar al dispositivo. Por eso el dispositivo debe llamarse distinto (p. ej. **"Enfoque"**).

**Frases libres** ("Alexa, pon un pomodoro de 25 minutos"): crea una **Rutina** en la app de
Alexa con disparador *"Cuando digas…"* y como acción el dispositivo (Enfoque → 25). Las frases
de rutina ganan sobre los temporizadores de Alexa. Una rutina por frase.

---

## Arquitectura

```
 Voz        Cloud                            Siempre encendidos (LAN)
┌─────┐  ┌───────────┐   WebSocket   ┌─────────────────────┐  HTTP /json/state  ┌──────────────┐
│Alexa│─▶│ SinricPro │──────────────▶│ ESP32 alexa-bridge  │───────────────────▶│ ESP32 + WLED │
└─────┘  └───────────┘               │ firmware/alexa-…    │                    │ 3 segmentos  │
                                     │ 192.168.0.133       │                    │ 192.168.0.248│
                                     └─────────────────────┘                    └──────▲───────┘
   PC Windows (solo cuando está prendida):                                             │
   HyperHDR ─udp─▶ intermediario (src/ambilight) ─────── USB Adalight (auto) ──────────┘
                                                  INMP441 (I2S) ─▶ efectos de audio en WLED
```

- **El puente vive en un ESP32**, no en la PC: la PC suele estar apagada, y la emulación
  Hue/Wemo que usa WLED para Alexa ya no funciona con los Echo modernos. SinricPro corre en el
  propio firmware (mismo patrón que `../wake-up-system`).
- **El ambilight nunca se apaga en la PC**: HyperHDR y el intermediario siguen mandando por USB
  y WLED decide si los muestra (`lor: 0`) o los ignora (`lor: 2`). Encenderlo es instantáneo.

---

## Dispositivos en SinricPro

**3 dispositivos virtuales** (el plan gratuito permite 3). Físicamente todo va al mismo ESP32;
son 3 porque Alexa necesita un dispositivo con nombre propio para "apaga **el ambilight**".

En <https://portal.sinric.pro>:

### 1. Plantillas (Device Templates)

| Plantilla | Capacidades |
|---|---|
| `Leds RGB` | Power State · Color · **Mode** (el plan gratis permite 3 capacidades) |
| `Pomodoro` | Power State · **Range** |

- **Mode**: nombre **"Efecto"**, un valor por cada efecto de
  `firmware/alexa-bridge/src/effects.cpp`: `Aurora`, `Colorwaves`, `Respirar`, `Dos puntos`,
  `Arcoiris`, `Fuego`, `Oceano`, `Velas`, `Plasma`, `Musica`. Se comparan sin acentos ni
  mayúsculas, con alias ("escuchar", "micrófono"…).
- **Range**: nombre **"Minutos"**, mínimo 1, máximo 120, precisión 1.
- Instance IDs esperados: `modeInstance1` y `rangeInstance1` (si el portal asigna otros,
  cambiarlos en `firmware/alexa-bridge/src/config.h`).
- **Con licencias adicionales** se pueden agregar Brightness y Color Temperature a `Leds RGB`:
  el firmware ya los atiende ("pon las leds al 40 %", "en blanco cálido").

### 2. Dispositivos

| Nombre (lo que dices) | Tipo | En `secrets.h` |
|---|---|---|
| **Leds** | plantilla `Leds RGB` | `SINRICPRO_LEDS_ID` |
| **Enfoque** | plantilla `Pomodoro` | `SINRICPRO_POMODORO_ID` |
| **Ambilight** | Switch | `SINRICPRO_AMBILIGHT_ID` |

En cada uno: **Edit Device → Other → "Restore Device State When Connect" desactivado** (si no,
SinricPro reaplica su último estado cada vez que el puente se reinicia). Luego, en la app de
Alexa, enlazar la skill **Sinric Pro** y "Descubrir dispositivos".

---

## Cómo interactúan los comandos

El controlador del firmware es el único que le habla a WLED:

| Situación | Resultado |
|---|---|
| Color o efecto con el ambilight encendido | El ambilight se apaga (Alexa lo ve apagado) y se ve lo que pediste |
| "Apaga las leds" | Apaga todo: luces, ambilight y Pomodoro en curso |
| "Enciende las leds" | Vuelve el último color/efecto (el ambilight queda apagado) |
| Pomodoro con el ambilight encendido | El ambilight se pausa y vuelve solo al terminar |
| Color o efecto a media sesión de Pomodoro | Cancela el Pomodoro y se aplica a las 3 zonas |
| Pomodoro con las leds apagadas | Las enciende para la sesión y las vuelve a apagar al terminar |
| WLED se reinicia | En ≤15 s el puente vuelve a crear los 3 segmentos y a imponer el ambilight pedido |
| El puente se reinicia a media sesión | Restaura el central y le avisa a Alexa que el Pomodoro terminó |

---

## Efectos

`firmware/alexa-bridge/src/effects.cpp` define cada efecto con nombres de efecto y paleta de
WLED (no índices: se resuelven contra `/json/eff` y `/json/pal`, así que una actualización de
WLED no los rompe). Los cuatro primeros copian los presets que ya estaban guardados.

**Música** enciende el micrófono (`AudioReactive.on`): todas las tiras usan *Gravimeter*
(barras que suben), laterales en azul con los graves (43–216 Hz) y centrales en morado con
medios y agudos (301–7106 Hz), salvo la de en medio, que aproxima la **voz** (430–3015 Hz). Requiere el WLED modificado de `firmware/wled/`; en uno original
todas siguen el volumen. También está como preset 5 ("Música") en la pestaña *Presets* de WLED
(apagar antes el ambilight). Sensibilidad: *Gain* en Config → Usermods → AudioReactive (hoy 2); por barra, el `ix` de "Musica" en `effects.cpp` (laterales y centrales 110, voz 200; las laterales suben más a propósito: hay subwoofer).
Usa 5 segmentos en vez de 3
(`SEGMENTS_PARALLEL` en `config.h`) para que las 3 centrales suban a la vez desde la primera
fila visible; cualquier otro color o efecto vuelve a los 3 normales.

Para agregar un efecto: añadirlo al catálogo **y** como valor del modo "Efecto" en el portal.

---

## Lógica del Pomodoro

1. **Inicio**: guarda el look del segmento central y el encendido global (en NVS), pausa el
   ambilight y enciende las leds.
2. **Progreso**: cada 3 s pinta las 3 centrales como **columnas paralelas azules que suben**
   de abajo a arriba, LED por LED (el de la punta se enciende gradualmente). Arrancan en la
   primera fila visible: el sobrante sin cortar y lo que tapa el escritorio quedan apagados
   (`POMODORO_COLUMNS`). Los laterales no se tocan.
3. **Descanso**: 8 s de *Breathe* verde.
4. **Fin**: restaura el central y el encendido, reanuda el ambilight si estaba pedido y le
   reporta a Alexa `power=false` y `rango=0`.
5. **Cancelar** ("apaga enfoque", "pon enfoque en 0", o pedir un color/efecto).

---

## Payloads JSON hacia WLED

Todos van por `POST http://192.168.0.248/json/state`. Los índices de efecto (`fx`) y paleta
(`pal`) de abajo son los de WLED 16.0.1; el firmware los resuelve por nombre.

**Topología** (al arrancar, si WLED no la tiene; los segmentos nuevos heredan el look actual):

```json
{ "seg": [
  { "id": 0, "start": 0,   "stop": 60,  "fx": 50, "pal": 43 },
  { "id": 1, "start": 60,  "stop": 180, "fx": 50, "pal": 43 },
  { "id": 2, "start": 180, "stop": 240, "fx": 50, "pal": 43 }
] }
```

**"Pon las leds en rojo"** (apaga el ambilight con `lor: 2`):

```json
{ "on": true, "lor": 2, "seg": [
  { "id": 0, "fx": 0, "col": [[255,0,0]] },
  { "id": 1, "fx": 0, "col": [[255,0,0]] },
  { "id": 2, "fx": 0, "col": [[255,0,0]] }
] }
```

**"Efecto música"**:

```json
{ "on": true, "lor": 2, "AudioReactive": { "on": true }, "seg": [
  { "id": 0, "start": 0,   "stop": 60,  "rev": false, "fx": 132, "pal": 2, "sx": 128, "ix": 110, "c1": 0, "c2": 2, "o1": true, "col": [[0,0,255],[0,0,0],[0,0,0]] },
  { "id": 1, "start": 60,  "stop": 94,  "rev": true,  "fx": 132, "pal": 2, "sx": 128, "ix": 110, "c1": 4, "c2": 14, "o1": true, "col": [[150,0,255],[0,0,0],[0,0,0]] },
  { "id": 2, "start": 180, "stop": 240, "rev": false, "fx": 132, "pal": 2, "sx": 128, "ix": 110, "c1": 0, "c2": 2, "o1": true, "col": [[0,0,255],[0,0,0],[0,0,0]] },
  { "id": 3, "start": 106, "stop": 140, "rev": false, "fx": 132, "pal": 2, "sx": 128, "ix": 200, "c1": 5, "c2": 11, "c3": 8, "o1": true, "o2": true, "col": [[150,0,255],[0,0,0],[0,0,0]] },
  { "id": 4, "start": 140, "stop": 174, "rev": true,  "fx": 132, "pal": 2, "sx": 128, "ix": 110, "c1": 4, "c2": 14, "o1": true, "col": [[150,0,255],[0,0,0],[0,0,0]] }
] }
```

**"Enciende / apaga el ambilight"**: `{ "on": true, "lor": 0 }` / `{ "lor": 2 }`

**Pomodoro, tick a la mitad** (solo el segmento central; `"i"` = rangos `[desde, hasta, color]`
relativos al segmento; primero todo apagado y luego cada columna desde su fila visible más baja):

```json
{ "seg": [ { "id": 1, "fx": 0, "frz": true, "i": [
  0, 120, "000000",
  17, 34, "0000FF",
  46, 63, "0000FF",
  97, 114, "0000FF"
] } ] }
```

**Pomodoro, fin**: el look guardado del central, con `"frz": false`, más el encendido y el
`lor` que correspondan.

---

## Repositorio

| | |
|---|---|
| `firmware/alexa-bridge/` | Puente Alexa → WLED (ESP32, C++/PlatformIO). Instalación, OTA y depuración en su README |
| `src/ambilight/` | Intermediario HyperHDR → Adalight USB (Node en Windows) y geometría de las tiras |
| `scripts/` | Layout de HyperHDR (`npm run layout -- --halo-top=0`) e instalador del intermediario |
| `CLAUDE.md` | Contexto completo, decisiones y to-dos |
| `HARDWARE_DEBUG.md` | Bitácora del parpadeo |

`npm install && npm run typecheck` revisa las herramientas de PC (Node ≥ 23.6 corre los `.ts`
directo).

---

## Lecciones aplicadas de wake-up-system

- **B1 — estado mentiroso hacia Alexa**: ningún callback devuelve éxito sin que WLED confirme
  el cambio. Cuando algo cambia por otra causa (el Pomodoro termina, un efecto apaga el
  ambilight, un reinicio corta una sesión) se le avisa a Alexa con un evento.
- **B2 — sin reconexión de red**: el firmware revisa el Wi-Fi cada 5 s y reconecta con
  backoff; las peticiones a WLED tienen timeout y reintentos acotados.
- **B3 — credenciales en claro**: viven en `firmware/alexa-bridge/src/secrets.h`, ignorado por
  git (plantilla en `secrets.example.h`).
- **Estado huérfano tras un corte**: el snapshot del Pomodoro y el ambilight pedido viven en
  NVS y se recuperan al arrancar.

## Roadmap

- [x] Leds: power, color y efectos por voz (brillo y blancos listos en firmware, sin licencia)
- [x] Efecto "Música" (micrófono, laterales = bajos, centrales = espectro)
- [x] Ambilight por voz vía `lor`, con pausa automática durante el Pomodoro
- [x] Pomodoro en columnas paralelas, solo en el central, con recuperación tras un corte
- [x] Puente en un ESP32 siempre encendido, OTA por Wi-Fi
- [ ] Frase de voz del Pomodoro (renombrar a "Enfoque" + rutinas)
- [ ] Reservar en el router las IPs de ambos ESP32
- [x] Afinar a ojo el efecto Música (2026-12-29: barras por frecuencia, `firmware/wled/`)
- [ ] Al cortar las tiras: segmentos y columnas en `config.h`, layout de HyperHDR
