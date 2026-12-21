# alexa-bridge — firmware del puente Alexa → WLED

Corre en el ESP32 que antes era de `wake-up-system` (siempre encendido). Mantiene la
conexión con SinricPro y le manda comandos HTTP al ESP32 de WLED, así **Alexa controla las
leds aunque la PC esté apagada**. Es el mismo patrón que wake-up-system: SinricPro en el
propio ESP32, sin emulación de Hue/Wemo (ya no funciona con los Echo modernos).

```
Alexa ─▶ SinricPro ─WebSocket─▶ alexa-bridge (este ESP32) ─HTTP─▶ ESP32 WLED (192.168.0.248)
```

Frases, dispositivos del portal y reglas entre comandos: ver el README de la raíz del repo.
La lógica se validó primero en un prototipo de Node contra un WLED simulado (borrado; ver el
commit `58ab9f9`).

## Archivos

| | |
|---|---|
| `src/config.h` | IP de WLED, rangos de segmentos, instance IDs, tiempos del Pomodoro |
| `src/secrets.h` | Wi-Fi, llaves de SinricPro, IDs de dispositivos, contraseña OTA (**no se versiona**; plantilla en `secrets.example.h`) |
| `src/controller.*` | Reglas entre ambilight, Pomodoro, colores y efectos; topología |
| `src/effects.*` | Catálogo de efectos por voz (nombres de WLED, no índices) |
| `src/devices.*` | Los 3 dispositivos de SinricPro |
| `src/wled.*` | Cliente HTTP con timeout y reintentos |
| `src/web.*` | Estado, log y actualización por Wi-Fi |

## Primera carga (USB, una sola vez)

1. Rellenar los 3 `SINRICPRO_*_ID` en `src/secrets.h` (si son inválidos o repetidos, el
   firmware arranca sin SinricPro, pero con web y OTA, para corregirlo por Wi-Fi).
2. Conectar el ESP32 por USB y pasarlo a WSL (PowerShell como administrador la primera vez):
   `usbipd bind --busid <BUSID>` y luego `usbipd attach --wsl --busid <BUSID>`.
   ⚠️ El ESP32 de WLED también es un CP210x (COM7, ambilight): **no confundirlos**.
3. `pio run -t upload --upload-port /dev/ttyUSB0 && pio device monitor`

**Este ESP32**: MAC `1c:c3:ab:b5:0c:94`, IP actual `192.168.0.133` (reservarla en el router).

## Siguientes actualizaciones (Wi-Fi, desde cualquier máquina de la red)

```bash
./ota.sh 192.168.0.X      # IP del puente; desde Windows o la laptop sirve led-bridge.local
```

## Depurar sin cable

- `curl http://<ip>/` → estado (Wi-Fi, ambilight, Pomodoro, último error de WLED)
- `curl http://<ip>/log` → últimas líneas del log

## Notas

- En el portal, en cada dispositivo: **Edit Device → Other → "Restore Device State When
  Connect" desactivado**. El estado real lo tiene WLED; restaurarlo desde la nube al reconectar
  pisaría lo que esté en las luces.

- El relevador de wake-up-system (GPIO 33) se fuerza a apagado al arrancar.
- El estado que hay que recordar tras un corte de luz (ambilight pedido, snapshot del
  Pomodoro) vive en NVS (`Preferences`).
- `WLED_HOST` es una IP fija porque el ESP32 no resuelve `wled.local`: **reservar
  192.168.0.248 en el router** (CLAUDE.md D1), o el puente perderá a WLED cuando cambie.
