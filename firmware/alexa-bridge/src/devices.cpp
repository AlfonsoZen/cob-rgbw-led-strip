#include "devices.h"
#include <SinricPro.h>
#include <SinricProDevice.h>
#include <SinricProSwitch.h>
#include <Capabilities/BrightnessController.h>
#include <Capabilities/ColorController.h>
#include <Capabilities/ColorTemperatureController.h>
#include <Capabilities/ModeController.h>
#include <Capabilities/PowerStateController.h>
#include <Capabilities/RangeController.h>
#include "config.h"
#include "log.h"

// ── Tipos de dispositivo (deben coincidir con las plantillas del portal) ─────────

/** Plantilla "Leds RGB": Power, Brightness, Color, Color Temperature, Mode "Efecto". */
class LedsDevice : public SinricProDevice,
                   public PowerStateController<LedsDevice>,
                   public BrightnessController<LedsDevice>,
                   public ColorController<LedsDevice>,
                   public ColorTemperatureController<LedsDevice>,
                   public ModeController<LedsDevice> {
  friend class PowerStateController<LedsDevice>;
  friend class BrightnessController<LedsDevice>;
  friend class ColorController<LedsDevice>;
  friend class ColorTemperatureController<LedsDevice>;
  friend class ModeController<LedsDevice>;

 public:
  explicit LedsDevice(const String &id) : SinricProDevice(id, "LedsRGB") {}
};

/** Plantilla "Pomodoro": Power + Range "Minutos". */
class PomodoroDevice : public SinricProDevice,
                       public PowerStateController<PomodoroDevice>,
                       public RangeController<PomodoroDevice> {
  friend class PowerStateController<PomodoroDevice>;
  friend class RangeController<PomodoroDevice>;

 public:
  explicit PomodoroDevice(const String &id) : SinricProDevice(id, "Pomodoro") {}
};

namespace {
Controller *ctl = nullptr;
LedsDevice *leds = nullptr;
PomodoroDevice *pomodoro = nullptr;
SinricProSwitch *ambilight = nullptr;
LedsReport last{};
bool haveLast = false;

/** Temperatura de color (K) → RGB, aproximación de Tanner Helland. Las tiras no tienen blanco (D4). */
void kelvinToRgb(int kelvin, uint8_t &r, uint8_t &g, uint8_t &b) {
  float t = constrain(kelvin, 1000, 40000) / 100.0f;
  float fr = t <= 66 ? 255 : 329.698727446f * powf(t - 60, -0.1332047592f);
  float fg = t <= 66 ? 99.4708025861f * logf(t) - 161.1195681661f : 288.1221695283f * powf(t - 60, -0.0755148492f);
  float fb = t >= 66 ? 255 : (t <= 19 ? 0 : 138.5177312231f * logf(t - 10) - 305.0447927307f);
  r = (uint8_t)constrain(lroundf(fr), 0, 255);
  g = (uint8_t)constrain(lroundf(fg), 0, 255);
  b = (uint8_t)constrain(lroundf(fb), 0, 255);
}

/** Responde a Alexa con el error real de WLED en vez de un "ok" mentiroso (B1). */
bool result(bool ok, const char *what) {
  if (ok) {
    logf("[alexa] %s", what);
  } else {
    logf("[alexa] FALLO %s: %s", what, ctl->lastError().c_str());
    SinricPro.setResponseMessage(String(ctl->lastError()));
  }
  return ok;
}

// ── Leds ──
bool onLedsPower(const String &, bool &on) { return result(ctl->setPower(on), on ? "leds on" : "leds off"); }

bool onLedsBrightness(const String &, int &pct) {
  bool ok = ctl->setBrightness(pct);
  if (ok) { last.on = true; last.brightnessPct = pct; }
  return result(ok, "brillo");
}

bool onLedsColor(const String &, byte &r, byte &g, byte &b) {
  bool ok = ctl->setColor(r, g, b);
  if (ok) { last.on = true; last.r = r; last.g = g; last.b = b; }
  return result(ok, "color");
}

bool onLedsColorTemp(const String &, int &kelvin) {
  uint8_t r, g, b;
  kelvinToRgb(kelvin, r, g, b);
  bool ok = ctl->setColor(r, g, b);
  if (ok) { last.on = true; last.r = r; last.g = g; last.b = b; }
  return result(ok, "temperatura de color");
}

bool applyMode(const String &mode) {
  const EffectDef *def = findEffect(mode);
  if (!def) {
    logf("[alexa] efecto desconocido \"%s\"", mode.c_str());
    SinricPro.setResponseMessage(String(String("No conozco el efecto ") + mode));
    return false;
  }
  return result(ctl->setEffect(*def), def->name);
}
bool onLedsMode(const String &, String &mode) { return applyMode(mode); }
bool onLedsModeInstance(const String &, const String &, String &mode) { return applyMode(mode); }

// ── Pomodoro (los callbacks de rango son punteros a función: sin capturas) ──
bool onPomodoroPower(const String &, bool &on) {
  return on ? result(ctl->startPomodoro(POMODORO_DEFAULT_MIN), "pomodoro (por defecto)")
            : result(ctl->cancelPomodoro(), "pomodoro cancelado");
}

bool applyMinutes(int value) {
  if (value <= 0) return result(ctl->cancelPomodoro(), "pomodoro cancelado (0)");
  int minutes = constrain(value, POMODORO_MIN_MIN, POMODORO_MAX_MIN);
  return result(ctl->startPomodoro(minutes), "pomodoro");
}
bool onPomodoroRange(const String &, int &value) { return applyMinutes(value); }
bool onPomodoroRangeInstance(const String &, const String &, int &value) { return applyMinutes(value); }

// ── Ambilight ──
bool onAmbilightPower(const String &, bool &on) {
  return result(ctl->setAmbilight(on), on ? "ambilight on" : "ambilight off");
}
}  // namespace

namespace {
bool validId(const char *id) {
  if (strlen(id) != 24) return false;
  for (const char *c = id; *c; ++c) if (!isxdigit((unsigned char)*c)) return false;
  return true;
}
bool sinricEnabled = false;
}  // namespace

void setupDevices(Controller &controller) {
  ctl = &controller;

  // Con IDs inválidos o repetidos el SDK devuelve el mismo objeto con otro tipo y el
  // ESP32 truena en bucle (pasó con los placeholders). Sin SinricPro, pero con web y OTA
  // vivos, se corrige por Wi-Fi sin volver al cable.
  const char *ids[] = {SINRICPRO_LEDS_ID, SINRICPRO_POMODORO_ID, SINRICPRO_AMBILIGHT_ID};
  bool distinct = strcmp(ids[0], ids[1]) && strcmp(ids[0], ids[2]) && strcmp(ids[1], ids[2]);
  if (!validId(ids[0]) || !validId(ids[1]) || !validId(ids[2]) || !distinct) {
    logf("[sinric] DESACTIVADO: los 3 SINRICPRO_*_ID deben ser 24 hex y distintos (secrets.h)");
    return;
  }
  sinricEnabled = true;

  LedsDevice &ledsRef = SinricPro[SINRICPRO_LEDS_ID];
  leds = &ledsRef;
  leds->onPowerState(onLedsPower);
  leds->onBrightness(onLedsBrightness);
  leds->onColor(onLedsColor);
  leds->onColorTemperature(onLedsColorTemp);
  leds->onSetMode(onLedsMode);
  leds->onSetMode(LEDS_MODE_INSTANCE, onLedsModeInstance);

  PomodoroDevice &pomodoroRef = SinricPro[SINRICPRO_POMODORO_ID];
  pomodoro = &pomodoroRef;
  pomodoro->onPowerState(onPomodoroPower);
  pomodoro->onRangeValue(onPomodoroRange);
  pomodoro->onRangeValue(POMODORO_RANGE_INSTANCE, onPomodoroRangeInstance);

  SinricProSwitch &ambilightRef = SinricPro[SINRICPRO_AMBILIGHT_ID];
  ambilight = &ambilightRef;
  ambilight->onPowerState(onAmbilightPower);

  // Cambios que no vinieron de ese dispositivo: Alexa tiene que enterarse (B1).
  controller.onAmbilightChanged = [](bool on) { ambilight->sendPowerStateEvent(on); };
  controller.onPomodoroEnded = []() {
    pomodoro->sendPowerStateEvent(false);
    pomodoro->sendRangeValueEvent(POMODORO_RANGE_INSTANCE, 0);
  };
  controller.onReconciled = [](const LedsReport &now) {
    if (!haveLast) { last = now; haveLast = true; return; }  // primera lectura: línea base
    const String poll = "PERIODIC_POLL";
    if (now.on != last.on) leds->sendPowerStateEvent(now.on, poll);
    if (now.brightnessPct != last.brightnessPct) leds->sendBrightnessEvent(now.brightnessPct, poll);
    // Durante el Pomodoro el central muestra la barra, no el color "base".
    bool colorChanged = now.r != last.r || now.g != last.g || now.b != last.b;
    if (colorChanged && !ctl->pomodoroActive()) leds->sendColorEvent(now.r, now.g, now.b, poll);
    uint8_t r = last.r, g = last.g, b = last.b;
    last = now;
    if (ctl->pomodoroActive()) { last.r = r; last.g = g; last.b = b; }
  };

  SinricPro.onConnected([]() {
    logf("[sinric] conectado");
    // Un Pomodoro que se cortó por un reinicio ya se restauró: que Alexa no lo crea activo (B1).
    if (ctl->takeRecovered() && ctl->onPomodoroEnded) ctl->onPomodoroEnded();
  });
  SinricPro.onDisconnected([]() { logf("[sinric] desconectado (reintenta solo)"); });
  SinricPro.begin(SINRICPRO_APP_KEY, SINRICPRO_APP_SECRET);
}

void loopDevices() {
  if (sinricEnabled) SinricPro.handle();
}
