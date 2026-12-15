#pragma once
// Copiar a secrets.h (está en .gitignore) y rellenar. Lección B3 de wake-up-system:
// nunca commitear credenciales.

#define WIFI_SSID "mi-red"
#define WIFI_PASSWORD "mi-contraseña"

// portal.sinric.pro → Credentials
#define SINRICPRO_APP_KEY "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
#define SINRICPRO_APP_SECRET "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"

// Device IDs de los 3 dispositivos del portal (24 caracteres hex)
#define SINRICPRO_LEDS_ID "xxxxxxxxxxxxxxxxxxxxxxxx"
#define SINRICPRO_POMODORO_ID "xxxxxxxxxxxxxxxxxxxxxxxx"
#define SINRICPRO_AMBILIGHT_ID "xxxxxxxxxxxxxxxxxxxxxxxx"

// Contraseña para actualizar el firmware por Wi-Fi (POST /update, usuario "admin")
#define OTA_PASSWORD "cambia-esto"
