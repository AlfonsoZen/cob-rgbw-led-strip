#include "web.h"
#include <ArduinoJson.h>
#include <Update.h>
#include <WebServer.h>
#include <WiFi.h>
#include "config.h"
#include "log.h"

namespace {
WebServer server(80);
Controller *ctl = nullptr;
bool updateOk = false;

bool authorized() {
  if (server.authenticate("admin", OTA_PASSWORD)) return true;
  server.requestAuthentication();
  return false;
}

void handleStatus() {
  JsonDocument d;
  d["uptime_s"] = millis() / 1000;
  d["wifi_rssi"] = WiFi.RSSI();
  d["ip"] = WiFi.localIP().toString();
  d["free_heap"] = ESP.getFreeHeap();
  d["ambilight"] = ctl->ambilight();
  d["pomodoro_active"] = ctl->pomodoroActive();
  d["pomodoro_remaining_s"] = ctl->pomodoroRemainingS();
  d["last_wled_error"] = ctl->lastError();
  d["firmware"] = __DATE__ " " __TIME__;
  String out;
  serializeJsonPretty(d, out);
  server.send(200, "application/json", out);
}

void handleUpdateDone() {
  if (!authorized()) return;
  server.send(updateOk ? 200 : 500, "text/plain", updateOk ? "OK, reiniciando\n" : (String("FALLO: ") + Update.errorString() + "\n"));
  if (updateOk) {
    logf("[ota] firmware nuevo instalado; reiniciando");
    delay(500);
    ESP.restart();
  }
}

void handleUpload() {
  // La autenticación se valida en cada fragmento: sin credenciales no se escribe nada.
  if (!server.authenticate("admin", OTA_PASSWORD)) return;
  HTTPUpload &up = server.upload();
  if (up.status == UPLOAD_FILE_START) {
    logf("[ota] recibiendo %s", up.filename.c_str());
    updateOk = Update.begin(UPDATE_SIZE_UNKNOWN);
  } else if (up.status == UPLOAD_FILE_WRITE && updateOk) {
    updateOk = Update.write(up.buf, up.currentSize) == up.currentSize;
  } else if (up.status == UPLOAD_FILE_END && updateOk) {
    updateOk = Update.end(true);
    logf("[ota] %u bytes, %s", up.totalSize, updateOk ? "ok" : Update.errorString());
  } else if (up.status == UPLOAD_FILE_ABORTED) {
    Update.abort();
    updateOk = false;
  }
}
}  // namespace

void setupWeb(Controller &controller) {
  ctl = &controller;
  server.on("/", HTTP_GET, handleStatus);
  server.on("/log", HTTP_GET, []() { server.send(200, "text/plain; charset=utf-8", logDump()); });
  server.on("/update", HTTP_POST, handleUpdateDone, handleUpload);
  server.begin();
}

void loopWeb() { server.handleClient(); }
