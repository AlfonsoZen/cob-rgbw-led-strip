#pragma once
#include <Arduino.h>
#include <ArduinoJson.h>
#include <functional>
#include "effects.h"
#include "wled.h"

/** Lo que se le reporta a Alexa del dispositivo "Leds" tras cada reconciliación. */
struct LedsReport {
  bool on;
  int brightnessPct;
  uint8_t r, g, b;  // color del segmento central
};

/**
 * Dueño único del estado de las luces: todos los dispositivos de Alexa pasan por aquí,
 * porque sus comandos interactúan entre sí. Reglas (decididas por el usuario, 2026-12-14):
 *
 * - Ambilight = `lor` de WLED (0 = muestra lo que llega por USB de HyperHDR, 2 = lo
 *   ignora). Pedir color o efecto lo apaga; "apaga las leds" también.
 * - El Pomodoro pausa el ambilight y se queda con el segmento central (id 1), que pinta
 *   como 3 columnas paralelas que suben. Pedir un color o efecto lo cancela (2026-12-15).
 * - Impone los 3 segmentos de SEGMENTS_INIT y el `lor` pedido al arrancar y cada
 *   RECONCILE_MS (WLED vuelve a 1 segmento y a lor 0 cuando se reinicia).
 *
 * Todo corre en el loop() (un solo hilo): los comandos no se pueden intercalar.
 * Cada comando devuelve true solo si WLED lo confirmó (lección B1).
 */
class Controller {
 public:
  explicit Controller(Wled &wled) : wled_(wled) {}

  void begin();  // lee NVS, recupera un Pomodoro interrumpido
  void loop();   // ticks del Pomodoro + reconciliación

  bool setPower(bool on);
  bool setBrightness(int pct);
  bool setColor(uint8_t r, uint8_t g, uint8_t b);
  bool setEffect(const EffectDef &def);
  bool setAmbilight(bool on);
  bool startPomodoro(int minutes);
  bool cancelPomodoro();

  bool ambilight() const { return ambilightWanted_; }
  bool pomodoroActive() const { return phase_ != Phase::Idle; }
  long pomodoroRemainingS() const;
  /** true una sola vez si al arrancar se restauró un Pomodoro interrumpido (hay que avisar a Alexa). */
  bool takeRecovered() { bool r = recovered_; recovered_ = false; return r; }
  const String &lastError() const { return wled_.lastError(); }

  std::function<void(bool)> onAmbilightChanged;  // cambió por otra causa: avisar a Alexa
  std::function<void()> onPomodoroEnded;         // terminó o se canceló: avisar a Alexa
  std::function<void(const LedsReport &)> onReconciled;

 private:
  enum class Phase { Idle, Running, Resting };

  int lor() const { return ambilightWanted_ && phase_ == Phase::Idle ? 0 : 2; }
  bool enforce(JsonDocument &state);
  bool applyLook(JsonDocument &payload);  // payload con "seg" ya armado
  void commitAmbilight(bool on, bool notify);
  void fillProgress(JsonObject seg, float fraction);
  void tick();
  void enterRest();
  void finish();
  void reconcile();
  void saveSnapshot();
  void clearSnapshot();

  Wled &wled_;
  bool ambilightWanted_ = false;
  bool hasIntent_ = false;
  bool recovered_ = false;  // false hasta la primera vez que se guarda en NVS

  Phase phase_ = Phase::Idle;
  uint32_t startedAt_ = 0, totalMs_ = 0, restAt_ = 0, lastTick_ = 0;
  int fxSolid_ = -1;
  JsonDocument snapshot_;  // {"on":bool, "seg":{look del central}}

  uint32_t lastReconcile_ = 0;
};
