# Workspace WLED "Stealth" — Audio Reactive + SinricPro

Sistema de iluminación inteligente montado sobre paneles acústicos de MDF en el escritorio.
Cinco tiras FCOB WS2811 a 24V controladas por un ESP32 con firmware **WLED Sound Reactive**,
más un puente en **Node.js / TypeScript** que expone el sistema a **Alexa vía SinricPro** y
ejecuta un **temporizador Pomodoro** visualizado en las tiras centrales.

> **Estado:** primer scaffold funcional del puente Node.js en `src/` (compila, arranca,
> valida config, y se probó manualmente contra fallas de red simuladas). Falta probarlo
> contra el ESP32 y la cuenta de SinricPro reales — ver [Roadmap](#roadmap).

---

## Índice

- [Arquitectura](#arquitectura)
- [Hardware](#hardware)
- [Configuración de WLED](#configuración-de-wled)
- [El puente Node.js](#el-puente-nodejs)
- [Dispositivos en SinricPro](#dispositivos-en-sinricpro)
- [Lógica del Pomodoro](#lógica-del-pomodoro)
- [Payloads JSON hacia WLED](#payloads-json-hacia-wled)
- [Instalación y ejecución](#instalación-y-ejecución)
- [Roadmap](#roadmap)

---

## Arquitectura

```
   Voz                Cloud                    LAN
 ┌───────┐   ┌────────────────────┐   ┌────────────────────┐   ┌──────────────┐
 │ Alexa │──▶│ SinricPro (MQTT/WS)│──▶│  Puente Node.js    │──▶│ ESP32 + WLED │
 └───────┘   └────────────────────┘   │  (corre en la PC)  │   │  GPIO 16     │
                                      │  - Smart Light     │   └──────┬───────┘
                                      │  - Pomodoro switch │          │
                                      └────────────────────┘          ▼
                                          HTTP POST              5 tiras FCOB
                                     /json/state (WLED API)      (Seg. 0 y 1)

                        INMP441 (I2S) ──▶ ESP32: efectos reactivos autónomos
```

El ESP32 es **autónomo** para todo lo reactivo al audio: el micrófono I2S se procesa en el
firmware y no pasa por la PC. El puente Node.js solo actúa como traductor de intents de Alexa
hacia la API JSON de WLED, y como orquestador del Pomodoro.

---

## Hardware

| Componente | Detalle |
|---|---|
| Controlador | ESP32 con WLED SR (Sound Reactive) |
| Tiras | FCOB WS2811 24V, 720 LEDs/m |
| Tiras 1 y 5 (laterales) | 2.4 m c/u, orientación vertical piso→techo |
| Tiras 2, 3 y 4 (centrales) | 1.7 m c/u, orientación vertical sobre el escritorio |
| Cableado de datos | En serie (zig-zag), un único pin: **GPIO 16** |
| Micrófono | INMP441 (I2S) en pines **14, 15 y 32** |

---

## Configuración de WLED

Las tiras se dividen en **dos segmentos**, con separación de frecuencias para el audio:

| Segmento | Tiras | Banda de audio | Sensibilidad |
|---|---|---|---|
| **Segment 0** | Centrales (2, 3, 4) | Altas / medias (agudos, voces) | Normal |
| **Segment 1** | Laterales (1, 5) | Solo bajas (lows / bass) | Alta |

El Pomodoro toma control **únicamente del Segment 0**; el Segment 1 sigue reaccionando al
audio sin interrupción.

### Variables de entorno

```env
WLED_IP=192.168.1.50
SINRICPRO_APP_KEY=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
SINRICPRO_APP_SECRET=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
SINRICPRO_LIGHT_ID=xxxxxxxxxxxxxxxxxxxxxxxx
SINRICPRO_POMODORO_ID=xxxxxxxxxxxxxxxxxxxxxxxx
POMODORO_MINUTES=25
```

---

## El puente Node.js

Aplicación de fondo en TypeScript que corre en la PC. Responsabilidades:

1. Conectarse a SinricPro con el SDK oficial y registrar los callbacks de los dispositivos.
2. Traducir cada comando de Alexa a un `POST http://[WLED_IP]/json/state`.
3. Gestionar el ciclo de vida del Pomodoro (guardar estado → animar progreso → restaurar).

Módulos previstos:

```
src/
├── index.ts             # Bootstrap: carga config, conecta SinricPro
├── config.ts            # Lectura y validación de variables de entorno
├── wled/
│   ├── client.ts        # Cliente HTTP de la API JSON de WLED
│   └── state.ts         # Tipos del estado de WLED (segmentos, efectos, colores)
├── devices/
│   ├── light.ts         # Dispositivo A: Smart Light (passthrough)
│   └── pomodoro.ts      # Dispositivo B: Switch / Range Controller
└── pomodoro/
    └── session.ts       # Máquina de estados del temporizador y render de progreso
```

---

## Dispositivos en SinricPro

Crear en el portal <https://portal.sinric.pro> → **Devices → Add Device**:

### Dispositivo A — Control de Iluminación

- **Device Type:** `Light` (Smart Light)
- **Capabilities:** `Power State`, `Brightness`, `Color`
- Controla ambos segmentos (0 y 1) a la vez: encendido/apagado, brillo y color base.
- Se comporta como *passthrough*: cada intent de Alexa se traduce directo a WLED.

### Dispositivo B — Controlador del Pomodoro

- **Device Type:** `Switch` — encender inicia una sesión con la duración por defecto
  (`POMODORO_MINUTES`), apagar la cancela y restaura el estado previo.
- **Opcional / recomendado:** en vez de `Switch`, un **Custom Device** con las capacidades
  `Power State` + `Range Controller` (rango `5`–`60`, unidad minutos) para poder decir
  *"Alexa, pon el Pomodoro en 45"*.

> Si eliges el Custom Device, el `Range Controller` necesita un **instance ID** (p. ej.
> `rangeInstance1`); ese identificador debe coincidir con el registrado en el código.

---

## Lógica del Pomodoro

1. **Inicio** — se lee el estado actual con `GET /json/state` y se guarda en memoria
   (efecto, paleta, colores y ajustes de audio del Segment 0).
2. **Toma de control** — solo el Segment 0 pasa a un efecto de progreso; el Segment 1 queda
   intacto reaccionando a los bajos.
3. **Progreso** — el porcentaje restante se pinta con el efecto *Percent* (`fx: 74`), y el
   color base interpola **Verde → Amarillo → Rojo** conforme se agota el tiempo. Se refresca
   cada pocos segundos.
4. **Fin** — el Segment 0 hace un parpadeo suave / cambia a un color de "Descanso" (azul),
   y después restaura el efecto de audio reactivo original.
5. **Cancelación** — apagar el switch desde Alexa restaura el estado guardado de inmediato.

Interpolación de color sugerida:

| Tiempo restante | Color (RGB) |
|---|---|
| 100 % – 60 % | `[0, 255, 0]` verde |
| 60 % – 25 % | `[255, 200, 0]` ámbar |
| 25 % – 0 % | `[255, 0, 0]` rojo |
| Descanso | `[0, 120, 255]` azul |

---

## Payloads JSON hacia WLED

Todos van por `POST http://[WLED_IP]/json/state` con `Content-Type: application/json`.
La clave está en enviar **solo el objeto del Segment 0** dentro de `seg`, identificado por su
`id`: WLED deja el resto de segmentos sin tocar.

### 1. Encender todo y fijar color base (Dispositivo A)

```json
{
  "on": true,
  "bri": 200,
  "seg": [
    { "id": 0, "col": [[255, 120, 30]] },
    { "id": 1, "col": [[255, 120, 30]] }
  ]
}
```

### 2. Iniciar Pomodoro — Segment 0 al 100 % en verde

```json
{
  "on": true,
  "seg": [
    {
      "id": 0,
      "fx": 74,
      "sx": 255,
      "ix": 255,
      "pal": 0,
      "col": [[0, 255, 0], [0, 0, 0]]
    }
  ]
}
```

`fx: 74` es el efecto *Percent*; `ix` (intensity) representa el porcentaje de la tira que se
ilumina, así que se actualiza en cada tick.

### 3. Tick de progreso — quedan ~40 % del tiempo (ámbar)

```json
{
  "seg": [
    {
      "id": 0,
      "ix": 102,
      "col": [[255, 200, 0], [0, 0, 0]]
    }
  ]
}
```

> `ix = round(porcentaje_restante * 255 / 100)` → 40 % ≈ 102.
> El Segment 1 no aparece en el payload, por lo que las tiras laterales siguen en su efecto
> de audio reactivo.

### 4. Fin de sesión — parpadeo suave / color de descanso

```json
{
  "seg": [
    {
      "id": 0,
      "fx": 2,
      "sx": 40,
      "ix": 128,
      "col": [[0, 120, 255], [0, 0, 0]]
    }
  ]
}
```

`fx: 2` es *Breathe*, un parpadeo suave adecuado para señalizar el descanso.

### 5. Restaurar el estado audio-reactivo original

```json
{
  "seg": [
    {
      "id": 0,
      "fx": 137,
      "sx": 128,
      "ix": 180,
      "pal": 11,
      "col": [[255, 120, 30], [0, 0, 0]]
    }
  ]
}
```

Los valores exactos se toman del snapshot capturado en el paso 1 del ciclo, no de constantes
en el código.

---

## Instalación y ejecución

```bash
npm install
cp .env.example .env    # rellenar WLED_IP y credenciales de SinricPro
npm run dev             # modo desarrollo (tsx / ts-node-dev)
npm run build && npm start
```

Comprobación rápida de conectividad con WLED:

```bash
curl -s http://$WLED_IP/json/state | jq '.seg[] | {id, fx, on}'
```

---

## Lecciones aplicadas de wake-up-system

El proyecto hermano (`../wake-up-system`, firmware ESP32) documentó bugs conocidos en su
`CLAUDE.md` que son la misma clase de problema aquí, aunque el runtime sea distinto. Este
puente se escribió para no repetirlos:

- **B1 — el switch de Alexa nunca reportaba "apagado"**: acá ningún callback de SinricPro
  devuelve `true` sin haber confirmado el cambio real en WLED (`devices/light.ts`,
  `devices/pomodoro.ts`). Cuando el Pomodoro termina solo o se cancela, se emite
  `sendPowerStateEvent(false)` y `sendRangeValueEvent(0)` de vuelta — si no, quedaría
  marcado como "activo" para siempre igual que el switch del relevador.
- **B2 — sin reconexión de red**: `wled/client.ts` reintenta con backoff acotado y
  timeout explícito por request; `index.ts` reintenta `SinricPro.begin()` con backoff
  exponencial en vez de crashear si la primera conexión falla (verificado manualmente:
  ver historial de este chat, 3 intentos con 2s/4s/8s de espera sin morir el proceso).
- **B3 — credenciales commiteadas en claro**: `.env` está en `.gitignore` desde el primer
  commit; solo `.env.example` (con placeholders) se versiona.
- **Adicional, no documentado en wake-up-system pero de la misma familia**: si el proceso
  se cae a mitad de una sesión de Pomodoro, el Segment 0 quedaría atascado en el efecto de
  progreso para siempre (nadie recordaría el snapshot original en memoria). El snapshot se
  persiste en disco (`pomodoro/store.ts`) y se restaura al arrancar (`recoverFromDisk`,
  verificado manualmente).
- **Bug de interop descubierto al correr el bootstrap real** (no venía de wake-up-system,
  pero es la misma categoría — una asunción de integración que compila pero rompe en el
  límite real del sistema): el propio README del SDK `sinricpro` documenta
  `import SinricPro from 'sinricpro'` como si diera el singleton, pero bajo Node ESM
  nativo (este proyecto usa `"type": "module"`) el default export de un paquete CJS es el
  objeto de exports completo, no `exports.default` — `SinricPro.add(...)` compila pero
  falla en runtime. Se centralizó el acceso correcto en `src/sinric.ts`
  (`SinricPro.getInstance()`).

## Roadmap

- [x] Cliente HTTP de la API JSON de WLED con tipos TypeScript (`wled/client.ts`)
- [x] Dispositivo A: Smart Light (power, brillo, color) sobre SinricPro
- [x] Dispositivo B: Pomodoro (Custom Device: power + range controller)
- [x] Snapshot / restore del estado del Segment 0, con persistencia en disco
- [x] Render de progreso con interpolación de color verde→ámbar→rojo
- [x] Secuencia de fin de sesión y restauración del efecto reactivo
- [x] Reintentos con backoff ante caídas de red (WLED y conexión inicial a SinricPro)
- [ ] Probar contra el ESP32 y la cuenta de SinricPro reales (todo lo anterior se validó
      con mocks y fallas de red simuladas, no con hardware)
- [ ] Reconciliación periódica del dispositivo de luces (`light.ts::reconcile`) — implementada,
      falta confirmar en uso real que el intervalo de 15s no genere ruido de eventos
- [ ] Tests automatizados (por ahora la validación fue manual, ver sección anterior)
