/**
 * Puente Alexa (SinricPro) → WLED, corriendo en un ESP32 siempre encendido (el que
 * antes era de wake-up-system). Así Alexa controla las leds aunque la PC esté apagada.
 *
 *   Alexa ─▶ SinricPro (nube) ─WebSocket─▶ este ESP32 ─HTTP /json/state─▶ ESP32 con WLED
 */
#include <Arduino.h>
#include <ESPmDNS.h>
#include <WiFi.h>
#include "config.h"
#include "controller.h"
#include "devices.h"
#include "log.h"
#include "web.h"

namespace {
Wled wled(WLED_HOST);
Controller controller(wled);
uint32_t lastWifiCheck = 0;
uint32_t wifiBackoffMs = 5000;

void connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.setHostname(HOSTNAME);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  // Espera acotada (no el while infinito de wake-up-system, B2): si no conecta, el
  // loop sigue reintentando con backoff.
  for (int i = 0; i < 60 && WiFi.status() != WL_CONNECTED; ++i) delay(250);
  // El ahorro de energía del radio corta el WebSocket de SinricPro.
  WiFi.setSleep(false);
  logf("[wifi] %s %s", WiFi.status() == WL_CONNECTED ? "conectado, IP" : "sin conexión todavía",
       WiFi.localIP().toString().c_str());
}

/** Lección B2: revisar el enlace periódicamente y reconectar con backoff, sin bloquear. */
void watchWifi() {
  if (millis() - lastWifiCheck < wifiBackoffMs) return;
  lastWifiCheck = millis();
  if (WiFi.status() == WL_CONNECTED) {
    wifiBackoffMs = 5000;
    return;
  }
  logf("[wifi] caído; reconectando (siguiente intento en %lus)", wifiBackoffMs / 1000);
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  wifiBackoffMs = min<uint32_t>(wifiBackoffMs * 2, 60000);
}
}  // namespace

void setup() {
  // El relevador de wake-up-system sigue conectado: que nunca se active.
  pinMode(LEGACY_RELAY_PIN, OUTPUT);
  digitalWrite(LEGACY_RELAY_PIN, LOW);

  Serial.begin(115200);
  logf("[boot] alexa-bridge, compilado " __DATE__ " " __TIME__);

  connectWifi();
  MDNS.begin(HOSTNAME);
  setupWeb(controller);
  controller.begin();
  setupDevices(controller);
}

void loop() {
  watchWifi();
  loopWeb();
  if (WiFi.status() == WL_CONNECTED) {
    loopDevices();
    controller.loop();
  }
  delay(2);
}
