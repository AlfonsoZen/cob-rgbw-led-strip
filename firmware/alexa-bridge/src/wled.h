#pragma once
#include <Arduino.h>
#include <ArduinoJson.h>
#include <vector>

/**
 * Cliente HTTP de la API JSON de WLED, con timeout y reintentos acotados (lección B2:
 * nada de quedarse colgado ni de rendirse a la primera). Los errores HTTP (4xx/5xx) no
 * se reintentan: no son transitorios.
 */
class Wled {
 public:
  explicit Wled(const char *host) : base_(String("http://") + host + "/json") {}

  /** GET /json/state. */
  bool getState(JsonDocument &out);
  /** POST /json/state con un estado parcial. */
  bool post(const JsonDocument &partial);

  /**
   * Índice de un efecto o paleta por **nombre** (CLAUDE.md D2: los índices cambian
   * entre versiones de WLED). Carga /json/eff o /json/pal la primera vez y lo cachea.
   * @return -1 si WLED no responde o no tiene ese nombre.
   */
  int effect(const char *name) { return lookup(effects_, "/eff", name); }
  int palette(const char *name) { return lookup(palettes_, "/pal", name); }

  const String &lastError() const { return lastError_; }

 private:
  int request(const char *method, const String &path, const String &body, String &response);
  int lookup(std::vector<String> &cache, const char *path, const char *name);

  String base_;
  String lastError_;
  std::vector<String> effects_;
  std::vector<String> palettes_;
};
