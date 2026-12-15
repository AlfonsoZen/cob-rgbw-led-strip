# Workspace WLED "Stealth" — Audio Reactive + Alexa (SinricPro)

Sistema de iluminación montado sobre paneles acústicos de MDF en el escritorio: cinco tiras
FCOB WS2811 a 24V controladas por un ESP32 con **WLED** (audio reactivo con micrófono I2S),
un **ambilight** con HyperHDR, y un puente en **Node.js / TypeScript** que expone todo a
**Alexa vía SinricPro**: encendido, color, brillo, blancos, efectos, modo música, ambilight y
un **Pomodoro** que se pinta en las tiras centrales.

> **Estado:** el puente vive en un **ESP32 siempre encendido** (`firmware/alexa-bridge/`), así
> Alexa funciona con la PC apagada. La lógica se validó primero como prototipo en Node (`src/`)
> contra un WLED simulado; el firmware todavía no se ha compilado ni flasheado. Ver [Roadmap](#roadmap).

---

## Índice

- [Comandos de voz](#comandos-de-voz)
- [Arquitectura](#arquitectura)
- [Dispositivos en SinricPro](#dispositivos-en-sinricpro)
- [Cómo interactúan los comandos](#cómo-interactúan-los-comandos)
- [Efectos](#efectos)
- [Lógica del Pomodoro](#lógica-del-pomodoro)
- [Payloads JSON hacia WLED](#payloads-json-hacia-wled)
- [Instalación y ejecución](#instalación-y-ejecución)
- [Lecciones aplicadas de wake-up-system](#lecciones-aplicadas-de-wake-up-system)
- [Roadmap](#roadmap)

---

## Comandos de voz

Las frases exactas las decide Alexa a partir del nombre del dispositivo y de los nombres del
modo/rango que pongas en el portal; estas son las esperadas con los nombres de abajo.

| Quiero… | Frase | Dispositivo |
|---|---|---|
| Encender / apagar todo | "Alexa, enciende / apaga las leds" | Leds |
| Color | "Alexa, pon las leds en rojo" | Leds |
| Blancos | "Alexa, pon las leds en blanco cálido / frío" | Leds |
| Brillo | "Alexa, pon las leds al 40 %" | Leds |
| Efecto | "Alexa, pon el efecto de las leds en aurora" | Leds |
| Luces que escuchan | "Alexa, pon el efecto de las leds en música" | Leds |
| Ambilight | "Alexa, enciende / apaga el ambilight" | Ambilight |
| Pomodoro de N min | "Alexa, pon el pomodoro en 45" | Pomodoro |
| Pomodoro por defecto | "Alexa, enciende el pomodoro" (25 min) | Pomodoro |
| Cancelar Pomodoro | "Alexa, apaga el pomodoro" | Pomodoro |

**Frases totalmente libres** ("Alexa, pon un pomodoro de 25 minutos", "Alexa, que las luces
escuchen"): crea una **Rutina** en la app de Alexa con disparador *"Cuando digas…"* y como
acción el dispositivo correspondiente (p. ej. Pomodoro → 25, o Leds → Efecto → Música). Una
rutina por frase.

---

## Arquitectura

```
 Voz        Cloud                         PC Windows (tareas al iniciar sesión)            ESP32 + WLED
┌─────┐  ┌───────────┐  WebSocket  ┌──────────────────────────────────┐  HTTP /json/state ┌────────────┐
│Alexa│─▶│ SinricPro │────────────▶│ Puente Node.js (src/)            │──────────────────▶│ 3 segmentos│
└─────┘  └───────────┘             │  Leds · Ambilight · Pomodoro     │                   │ lor = on/off│
                                   │  └─ LedController (dueño único)  │                   │ ambilight  │
                                   └──────────────────────────────────┘                   └─────▲──────┘
                                   HyperHDR ─udp─▶ intermediario (src/ambilight) ─USB Adalight──┘
                                                       INMP441 (I2S) ─▶ efectos de audio en el ESP32
```

- El ESP32 es autónomo para todo lo reactivo al audio; el puente solo traduce comandos.
- El **ambilight nunca se apaga en la PC**: HyperHDR y el intermediario siguen mandando por USB
  y WLED decide si los muestra (`lor: 0`) o los ignora (`lor: 2`). Encenderlo es instantáneo.
- **Producción**: el puente es el firmware `firmware/alexa-bridge/` en un ESP32 aparte, siempre
  encendido; la PC solo hace falta para el ambilight. El diagrama de arriba muestra el
  prototipo en Node, que hace lo mismo desde la PC.

```
src/
├── index.ts               # Bootstrap: config, controlador, dispositivos, reconciliación cada 15 s
├── config.ts              # Variables de entorno validadas (fail-fast)
├── sinric.ts              # Singleton del SDK (ver interop CJS/ESM en las lecciones)
├── effects.ts             # Catálogo de efectos por voz (nombres → efectos de WLED)
├── color.ts               # Kelvin → RGB (las tiras no tienen canal blanco)
├── control/
│   ├── controller.ts      # LedController: ambilight, Pomodoro, topología, cola de comandos
│   └── intent-store.ts    # Lo que pediste para el ambilight (WLED lo olvida al reiniciar)
├── devices/               # Un archivo por dispositivo de SinricPro
│   ├── leds.ts  ambilight.ts  pomodoro.ts  result.ts
├── pomodoro/
│   ├── session.ts         # Máquina de estados: progreso → descanso → restaurar
│   └── store.ts           # Snapshot en disco para sobrevivir a un crash
├── wled/
│   ├── client.ts          # HTTP con timeout y reintentos
│   ├── catalog.ts         # Índices de efectos/paletas resueltos por nombre (/json/eff, /json/pal)
│   ├── state.ts           # Tipos y ids de segmento
│   └── topology.ts        # Impone los 3 segmentos de WLED_SEGMENTS
└── ambilight/             # Intermediario HyperHDR → Adalight (proceso aparte, ver CLAUDE.md)
```

---

## Dispositivos en SinricPro

Son **3 dispositivos virtuales** (caben en el plan gratuito, que permite 3). Físicamente todo
va al mismo ESP32; son 3 porque Alexa necesita un dispositivo con nombre propio para entender
"apaga **el ambilight**" o "apaga **el pomodoro**".

En <https://portal.sinric.pro>:

### 1. Plantillas (Device Templates → crear)

| Plantilla | Capacidades |
|---|---|
| `Leds RGB` | Power State · Brightness · Color · Color Temperature · **Mode** |
| `Pomodoro` | Power State · **Range** |

- **Mode** (en `Leds RGB`): nombre del modo **"Efecto"**, y un valor por cada efecto de
  `src/effects.ts`: `Aurora`, `Colorwaves`, `Respirar`, `Dos puntos`, `Arcoiris`, `Fuego`,
  `Oceano`, `Velas`, `Plasma`, `Musica`. El puente compara sin acentos ni mayúsculas y acepta
  los alias del catálogo ("escuchar", "micrófono"…), así que puedes escribirlos como quieras.
- **Range** (en `Pomodoro`): nombre **"Minutos"**, mínimo 1, máximo 120, precisión 1, unidad
  minutos. Anota el **instance ID** que asigna el portal (p. ej. `rangeInstance1`) para
  `SINRICPRO_POMODORO_RANGE_INSTANCE`.
- ⚠️ Elige **Locale: Español** en Mode y Range si el portal lo ofrece. Si solo deja inglés,
  Alexa en español no entenderá "efecto" ni "minutos": entonces usa las **Rutinas** de la
  sección de comandos, que funcionan igual.

### 2. Dispositivos (Devices → Add Device)

| Nombre (lo que dices) | Tipo | Variable en `.env` |
|---|---|---|
| **Leds** | plantilla `Leds RGB` | `SINRICPRO_LEDS_ID` |
| **Pomodoro** | plantilla `Pomodoro` | `SINRICPRO_POMODORO_ID` |
| **Ambilight** | Switch | `SINRICPRO_AMBILIGHT_ID` |

Luego, en la app de Alexa, enlaza la skill **Sinric Pro** y haz "Descubrir dispositivos".

---

## Cómo interactúan los comandos

`LedController` es el único que le habla a WLED, para que los comandos no se pisen:

| Situación | Resultado |
|---|---|
| Color o efecto con el ambilight encendido | El ambilight se apaga (Alexa lo ve apagado) y se ve lo que pediste |
| "Apaga las leds" | Apaga todo: luces, ambilight y Pomodoro en curso |
| "Enciende las leds" | Vuelve el último color/efecto (el ambilight queda apagado) |
| Pomodoro con el ambilight encendido | El ambilight se pausa y vuelve solo al terminar |
| Color o efecto a media sesión de Pomodoro | Cancela el Pomodoro y se aplica a las 3 zonas |
| Pomodoro con las leds apagadas | Las enciende para la sesión y las vuelve a apagar al terminar |
| El ESP32 se reinicia | En ≤15 s el puente vuelve a crear los 3 segmentos y a imponer el ambilight pedido |

---

## Efectos

`src/effects.ts` define cada efecto con nombres de efecto y paleta de WLED (no índices: se
resuelven contra `/json/eff` y `/json/pal`, así que una actualización de WLED no los rompe).
Los cuatro primeros copian los ajustes de los presets que ya estaban guardados.

**Música** enciende el micrófono (`AudioReactive.on`) y aplica el diseño de frecuencias:
laterales con *Gravcenter* (bajos, sensibilidad alta) y centrales con *Freqwave* (espectro).
Son valores iniciales: hay que afinarlos a ojo.

Para agregar un efecto: añadirlo al catálogo **y** como valor del modo "Efecto" en el portal.

---

## Lógica del Pomodoro

1. **Inicio**: guarda el look del segmento central y el encendido global (en memoria y en
   `.pomodoro-session.json`), pausa el ambilight y enciende las leds.
2. **Progreso**: cada 3 s pinta las 3 centrales como **columnas paralelas azules que suben**
   de abajo a arriba, LED por LED (el último se enciende gradualmente). Los laterales no se tocan.
3. **Descanso**: 8 s de *Breathe* verde.
4. **Fin**: restaura el central y el encendido, reanuda el ambilight si estaba pedido y le
   reporta a Alexa `power=false` y `rango=0`.
5. **Cancelar** ("apaga el pomodoro" o "pon el pomodoro en 0") salta directo al paso 4.
6. **Crash**: al arrancar, si existe el archivo, restaura el snapshot (no reanuda el tiempo).

---

## Payloads JSON hacia WLED

Todos van por `POST http://[WLED_IP]/json/state`. Los índices de efecto (`fx`) y paleta
(`pal`) de abajo son los de WLED 16.0.1; el código los resuelve por nombre.

**Topología** (al arrancar, si WLED no la tiene; los segmentos nuevos heredan el look actual):

```json
{ "seg": [
  { "id": 0, "start": 0,   "stop": 60,  "fx": 50, "pal": 43, "col": [[255,0,255],[0,0,255],[0,0,0]] },
  { "id": 1, "start": 60,  "stop": 180, "fx": 50, "pal": 43, "col": [[255,0,255],[0,0,255],[0,0,0]] },
  { "id": 2, "start": 180, "stop": 240, "fx": 50, "pal": 43, "col": [[255,0,255],[0,0,255],[0,0,0]] }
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
  { "id": 0, "fx": 156, "pal": 8, "sx": 128, "ix": 200 },
  { "id": 1, "fx": 137, "pal": 0, "sx": 128, "ix": 128 },
  { "id": 2, "fx": 156, "pal": 8, "sx": 128, "ix": 200 }
] }
```

**"Enciende / apaga el ambilight"**: `{ "on": true, "lor": 0 }` / `{ "lor": 2 }`

**Pomodoro, inicio** (solo el segmento central, id 1; los laterales no aparecen):

```json
{ "on": true, "lor": 2, "seg": [ { "id": 1, "fx": 98, "pal": 0, "ix": 100, "col": [[0,255,0],[0,0,0],[0,0,0]] } ] }
```

**Pomodoro, tick con 40 % restante**: `{ "seg": [ { "id": 1, "fx": 98, "pal": 0, "ix": 40, "col": [[255,133,0],[0,0,0],[0,0,0]] } ] }`

**Pomodoro, descanso**: `{ "seg": [ { "id": 1, "fx": 2, "pal": 0, "sx": 40, "ix": 128, "col": [[0,120,255],[0,0,0],[0,0,0]] } ] }`

**Pomodoro, fin**: el snapshot guardado, más el encendido y el `lor` que correspondan:
`{ "on": false, "lor": 0, "seg": [ { "id": 1, "fx": 38, "pal": 4, "sx": 63, "ix": 126, "col": [...] } ] }`

---

## Instalación y ejecución

**Producción: firmware del ESP32 puente** → ver `firmware/alexa-bridge/README.md`.

El resto de esta sección es el **prototipo en Node** (útil para probar lógica rápido; se
retirará cuando el firmware funcione en el hardware real).

Requisitos: Node ≥ 23.6 (corre los `.ts` directo, sin compilar).

```bash
npm install
cp .env.example .env    # credenciales e IDs de SinricPro
npm run dev             # desarrollo desde WSL (recarga al guardar)
```

**Para el día a día** (sin WSL, sin Claude Code, sin celular), instálalo como tarea de Windows
que arranca al iniciar sesión y se reinicia sola si se cae:

```bash
npm run install:windows
# o: powershell.exe -ExecutionPolicy Bypass -File "$(wslpath -w scripts/install-bridge-windows.ps1)"
```

Copia el código y el `.env` a `%LOCALAPPDATA%\led-bridge` (log en `bridge.log`).
**Tras cambiar `src/` o `.env`, vuelve a correrlo.** Desinstalar: agrega `-Uninstall`.
⚠️ No corras `npm run dev` y la tarea de Windows a la vez: los dos atenderían a Alexa.

---

## Lecciones aplicadas de wake-up-system

- **B1 — estado mentiroso hacia Alexa**: ningún callback devuelve éxito sin confirmar el
  cambio en WLED (`devices/result.ts`). Cuando algo cambia por otra causa (el Pomodoro termina
  solo, un efecto apaga el ambilight) se le avisa a Alexa con un evento.
- **B2 — sin reconexión de red**: `wled/client.ts` reintenta con backoff y timeout por
  request; `index.ts` reintenta `SinricPro.begin()` con backoff exponencial; el puente arranca
  aunque WLED no responda y la reconciliación lo retoma.
- **B3 — credenciales en claro**: `.env` está en `.gitignore`; solo `.env.example` se versiona.
- **Estado huérfano tras un crash**: el snapshot del Pomodoro y la intención del ambilight se
  persisten en disco.
- **Interop CJS/ESM del SDK**: `import SinricPro from 'sinricpro'` (como dice su README) no da
  el singleton bajo Node ESM nativo. Usar siempre `sinricPro` desde `src/sinric.ts`.

## Roadmap

- [x] Leds: power, brillo, color, temperatura de color y efectos por voz
- [x] Efecto "Música" (micrófono, laterales = bajos, centrales = espectro)
- [x] Ambilight por voz vía `lor`, con pausa automática durante el Pomodoro
- [x] Pomodoro solo en el central, con snapshot persistido y restauración
- [x] Topología de 3 segmentos impuesta por el puente (`WLED_SEGMENTS`)
- [x] Efectos resueltos por nombre (WLED puede renumerarlos entre versiones)
- [x] Lógica validada en el prototipo Node contra un WLED simulado
- [x] Firmware `firmware/alexa-bridge/` (ESP32 siempre encendido, OTA por Wi-Fi)
- [ ] **Compilar y flashear el firmware; probar contra WLED y SinricPro reales**
- [ ] Retirar el prototipo Node (`src/` salvo `src/ambilight/`) y su instalador de Windows
- [ ] Afinar a ojo el efecto Música y comprobar que *Percent* se lee bien en el zig-zag central
- [ ] Confirmar en uso real que la reconciliación cada 15 s no genera ruido de eventos
- [ ] Tests automatizados
