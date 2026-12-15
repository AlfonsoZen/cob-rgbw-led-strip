#include "wled.h"
#include <HTTPClient.h>
#include <WiFi.h>
#include "config.h"
#include "log.h"

int Wled::request(const char *method, const String &path, const String &body, String &response) {
  if (WiFi.status() != WL_CONNECTED) {
    lastError_ = "sin Wi-Fi";
    return -1;
  }
  for (int attempt = 1; attempt <= WLED_RETRIES; ++attempt) {
    HTTPClient http;
    http.setTimeout(WLED_TIMEOUT_MS);
    http.setConnectTimeout(WLED_TIMEOUT_MS);
    if (!http.begin(base_ + path)) {
      lastError_ = "URL inválida";
      return -1;
    }
    int code;
    if (strcmp(method, "POST") == 0) {
      http.addHeader("Content-Type", "application/json");
      code = http.POST(body);
    } else {
      code = http.GET();
    }
    if (code > 0) {
      response = http.getString();
      http.end();
      if (code >= 200 && code < 300) return code;
      lastError_ = String("WLED respondió ") + code + " en " + path;
      return code;  // error HTTP real: no se reintenta
    }
    lastError_ = String("WLED no responde (") + HTTPClient::errorToString(code) + ")";
    http.end();
    if (attempt < WLED_RETRIES) delay(300 * attempt);
  }
  logf("[wled] %s %s: %s", method, path.c_str(), lastError_.c_str());
  return -1;
}

bool Wled::getState(JsonDocument &out) {
  String res;
  if (request("GET", "/state", "", res) < 200) return false;
  DeserializationError err = deserializeJson(out, res);
  if (err) {
    lastError_ = String("JSON inválido de WLED: ") + err.c_str();
    return false;
  }
  return true;
}

bool Wled::post(const JsonDocument &partial) {
  String body, res;
  serializeJson(partial, body);
  int code = request("POST", "/state", body, res);
  return code >= 200 && code < 300;
}

int Wled::lookup(std::vector<String> &cache, const char *path, const char *name) {
  if (cache.empty()) {
    String res;
    if (request("GET", path, "", res) < 200) return -1;
    JsonDocument doc;
    if (deserializeJson(doc, res)) return -1;
    for (JsonVariant v : doc.as<JsonArray>()) cache.push_back(v.as<String>());
    logf("[wled] catálogo %s: %u nombres", path, (unsigned)cache.size());
  }
  for (size_t i = 0; i < cache.size(); ++i) {
    if (cache[i].equalsIgnoreCase(name)) return (int)i;
  }
  lastError_ = String("WLED no tiene \"") + name + "\" en " + path;
  logf("[wled] %s", lastError_.c_str());
  return -1;
}
