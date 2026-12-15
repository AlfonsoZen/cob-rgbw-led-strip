#pragma once
#include "controller.h"

/**
 * Servidor HTTP en el puerto 80 (http://led-bridge.local):
 *   GET  /        estado en JSON (Wi-Fi, ambilight, Pomodoro, último error)
 *   GET  /log     últimas líneas del log
 *   POST /update  firmware nuevo (.bin), usuario "admin" + OTA_PASSWORD. Ver ota.sh.
 * La actualización es por HTTP (no ArduinoOTA) porque desde WSL2 sí se puede abrir una
 * conexión hacia el ESP32, pero el ESP32 no puede conectarse de vuelta (lo que exige espota).
 */
void setupWeb(Controller &controller);
void loopWeb();
