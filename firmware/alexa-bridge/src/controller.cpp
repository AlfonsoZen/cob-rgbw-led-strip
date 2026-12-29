#include "controller.h"
#include <Preferences.h>
#include "config.h"
#include "log.h"

namespace {
struct Range { int start, stop; };
const Range kSegments[3] = SEGMENTS_INIT;
struct Seg { int id, start, stop; bool rev; };
const Seg kNormal[] = {{0, kSegments[0].start, kSegments[0].stop, false},
                       {1, kSegments[1].start, kSegments[1].stop, false},
                       {2, kSegments[2].start, kSegments[2].stop, false}};
const Seg kParallel[] = SEGMENTS_PARALLEL;
struct Column { int bottom, top; };
const Column kColumns[] = POMODORO_COLUMNS;
const uint8_t kBarColor[3] = {POMODORO_COLOR};
const uint8_t kRestColor[3] = {POMODORO_REST_COLOR};
constexpr int kCentral = 1;
constexpr int kMiddle = 3;  // central de en medio en la topología paralela
const char *const kLookKeys[] = {"on", "bri", "col", "fx", "sx", "ix", "pal", "c1", "c2", "c3", "o1", "o2", "o3"};

Preferences prefs;

void copyLook(JsonObjectConst from, JsonObject to) {
  for (const char *k : kLookKeys) {
    if (!from[k].isNull()) to[k] = from[k];
  }
}

JsonObjectConst findSeg(const JsonDocument &state, int id) {
  for (JsonObjectConst s : state["seg"].as<JsonArrayConst>()) {
    if ((s["id"] | -1) == id) return s;
  }
  return JsonObjectConst();
}

void setGeometry(JsonObject seg, const Seg &g) {
  seg["id"] = g.id;
  seg["start"] = g.start;
  seg["stop"] = g.stop;
  seg["rev"] = g.rev;
}

/** Borra los segmentos extra de la topología paralela (WLED ignora los que no existen). */
void removeExtras(JsonArray segs) {
  for (const Seg &g : kParallel) {
    if (g.id < 3) continue;
    JsonObject del = segs.add<JsonObject>();
    del["id"] = g.id;
    del["stop"] = 0;
  }
}

template <size_t N>
bool matches(const JsonDocument &state, const Seg (&topo)[N]) {
  if (state["seg"].size() != N) return false;
  for (const Seg &g : topo) {
    JsonObjectConst s = findSeg(state, g.id);
    if (s.isNull() || (s["start"] | -1) != g.start || (s["stop"] | -1) != g.stop) return false;
  }
  return true;
}

/** Devuelve las centrales al look (y a la topología) de antes del Pomodoro. */
void restoreCentral(const JsonDocument &snap, JsonArray segs) {
  const bool parallel = snap["par"] | false;
  auto add = [&](const Seg &g) {
    JsonObject s = segs.add<JsonObject>();
    copyLook(parallel && g.id == kMiddle && !snap["mid"].isNull() ? snap["mid"] : snap["seg"], s);
    setGeometry(s, g);
    s["frz"] = false;  // la barra dejó el segmento congelado
  };
  if (!parallel) return add(kNormal[kCentral]);
  for (const Seg &g : kParallel) {
    if (g.id != 0 && g.id != 2) add(g);
  }
}

/** Agrega un rango [desde, hasta) relativo al segmento central a la lista "i" de WLED. */
void addRange(JsonArray i, int from, int to, const uint8_t c[3], float level = 1.0f) {
  if (to <= from) return;
  char hex[7];
  snprintf(hex, sizeof(hex), "%02X%02X%02X", (int)roundf(c[0] * level), (int)roundf(c[1] * level),
           (int)roundf(c[2] * level));
  i.add(from);
  i.add(to);
  i.add(hex);
}
}  // namespace

// ── Arranque ────────────────────────────────────────────────────────────────────

void Controller::begin() {
  prefs.begin("bridge", false);
  // Primera vez (NVS vacío): se adopta lo que esté pasando en WLED en la primera
  // reconciliación, en vez de apagar el ambilight de golpe al flashear.
  hasIntent_ = prefs.isKey("ambi");
  ambilightWanted_ = prefs.getBool("ambi", false);

  // Un Pomodoro quedó a medias (corte de luz, reinicio): restaurar ya. No reanuda el
  // tiempo (decisión deliberada, ver CLAUDE.md "Menores").
  String saved = prefs.getString("snap", "");
  if (saved.length()) {
    JsonDocument snap;
    if (!deserializeJson(snap, saved)) {
      logf("[pomodoro] sesión interrumpida encontrada; restaurando el central");
      recovered_ = true;
      JsonDocument payload;
      payload["on"] = snap["on"];
      restoreCentral(snap, payload["seg"].to<JsonArray>());
      if (wled_.post(payload)) clearSnapshot();
    } else {
      clearSnapshot();
    }
  }
  logf("[controller] listo (ambilight %s)", hasIntent_ ? (ambilightWanted_ ? "encendido" : "apagado") : "según WLED");
  lastReconcile_ = millis() - RECONCILE_MS + 2000;  // primera reconciliación en ~2 s
}

void Controller::loop() {
  uint32_t now = millis();
  if (phase_ == Phase::Running && now - lastTick_ >= POMODORO_TICK_MS) tick();
  if (phase_ == Phase::Resting && now - restAt_ >= POMODORO_REST_MS) finish();
  if (now - lastReconcile_ >= RECONCILE_MS) reconcile();
}

// ── Comandos de Alexa ───────────────────────────────────────────────────────────

bool Controller::setPower(bool on) {
  JsonDocument p;
  if (on) {
    p["on"] = true;
    p["lor"] = lor();
    if (!wled_.post(p)) return false;
    if (pomodoroActive()) { snapshot_["on"] = true; saveSnapshot(); }
    return true;
  }
  cancelPomodoro();
  p["on"] = false;
  p["lor"] = 2;
  if (!wled_.post(p)) return false;
  commitAmbilight(false, true);
  return true;
}

bool Controller::setBrightness(int pct) {
  JsonDocument p;
  p["on"] = true;
  p["bri"] = (int)roundf(constrain(pct, 0, 100) * 255 / 100.0f);
  return wled_.post(p);
}

bool Controller::setColor(uint8_t r, uint8_t g, uint8_t b) {
  int solid = wled_.effect("Solid");
  if (solid < 0) return false;
  JsonDocument p;
  JsonArray segs = p["seg"].to<JsonArray>();
  for (int id = 0; id < 3; ++id) {
    JsonObject s = segs.add<JsonObject>();
    setGeometry(s, kNormal[id]);
    s["fx"] = solid;
    JsonArray c = s["col"].to<JsonArray>().add<JsonArray>();
    c.add(r); c.add(g); c.add(b);
  }
  removeExtras(segs);
  return applyLook(p);
}

bool Controller::setEffect(const EffectDef &def) {
  JsonDocument p;
  JsonArray segs = p["seg"].to<JsonArray>();
  auto add = [&](const Seg &g) {
    const bool lateral = g.id == 0 || g.id == 2;
    JsonObject s = segs.add<JsonObject>();
    setGeometry(s, g);
    const char *look = lateral && def.laterals ? def.laterals
                       : def.parallel && g.id == kMiddle && def.middle ? def.middle : def.look;
    return renderLook(wled_, look, g.id, s);
  };
  if (def.parallel) {
    for (const Seg &g : kParallel) if (!add(g)) return false;
  } else {
    for (const Seg &g : kNormal) if (!add(g)) return false;
    removeExtras(segs);
  }
  // Un efecto de audio no se ve si el micrófono está apagado en el usermod.
  if (def.audio) p["AudioReactive"]["on"] = true;
  return applyLook(p);
}

bool Controller::setAmbilight(bool on) {
  JsonDocument p;
  if (on) p["on"] = true;
  p["lor"] = on && !pomodoroActive() ? 0 : 2;  // con Pomodoro: arranca al terminar
  if (!wled_.post(p)) return false;
  if (on && pomodoroActive()) { snapshot_["on"] = true; saveSnapshot(); }
  commitAmbilight(on, false);
  return true;
}

// ── Pomodoro ────────────────────────────────────────────────────────────────────

bool Controller::startPomodoro(int minutes) {
  // Resolver el efecto antes de tocar nada: si WLED no responde, no hay que deshacer.
  fxSolid_ = wled_.effect("Solid");
  if (fxSolid_ < 0) return false;

  bool wasIdle = phase_ == Phase::Idle;
  if (wasIdle) {
    // Re-armar una sesión NO recaptura: guardaría la propia barra como "original".
    JsonDocument state;
    if (!wled_.getState(state)) return false;
    snapshot_.clear();
    snapshot_["on"] = state["on"] | true;
    snapshot_["par"] = matches(state, kParallel);  // al terminar vuelve a las 3 columnas
    copyLook(findSeg(state, kCentral), snapshot_["seg"].to<JsonObject>());
    if (snapshot_["par"]) copyLook(findSeg(state, kMiddle), snapshot_["mid"].to<JsonObject>());
  }

  Phase prev = phase_;
  phase_ = Phase::Running;  // ya cuenta para lor(): el ambilight se pausa
  startedAt_ = millis();
  totalMs_ = (uint32_t)minutes * 60000UL;

  JsonDocument p;
  p["on"] = true;
  p["lor"] = 2;
  JsonArray segs = p["seg"].to<JsonArray>();
  JsonObject bar = segs.add<JsonObject>();
  setGeometry(bar, kNormal[kCentral]);  // la barra necesita el central completo
  fillProgress(bar, 0.0f);
  removeExtras(segs);
  if (!wled_.post(p)) {
    phase_ = prev;
    if (wasIdle) snapshot_.clear();
    return false;
  }
  saveSnapshot();
  lastTick_ = millis();
  logf("[pomodoro] inicio: %d min", minutes);
  return true;
}

bool Controller::cancelPomodoro() {
  if (phase_ == Phase::Idle) return true;
  logf("[pomodoro] cancelado");
  finish();
  return true;
}

long Controller::pomodoroRemainingS() const {
  if (phase_ != Phase::Running) return 0;
  uint32_t elapsed = millis() - startedAt_;
  return elapsed >= totalMs_ ? 0 : (long)((totalMs_ - elapsed) / 1000);
}

void Controller::fillProgress(JsonObject seg, float done) {
  // Se pinta LED por LED ("i" de la API de WLED) en vez de usar el efecto Percent: Percent
  // recorre el segmento como una sola tira (serpiente por el zig-zag) y no sabe del sobrante.
  static const uint8_t kOff[3] = {0, 0, 0};
  const int base = kSegments[kCentral].start;
  seg["id"] = kCentral;
  seg["fx"] = fxSolid_;
  seg["frz"] = true;  // congelado: los LEDs pintados se quedan
  JsonArray px = seg["i"].to<JsonArray>();
  addRange(px, 0, kSegments[kCentral].stop - base, kOff);  // todo apagado, sobrante incluido

  done = constrain(done, 0.0f, 1.0f);
  for (const Column &c : kColumns) {
    const int len = abs(c.top - c.bottom) + 1;
    const float lit = done * len;
    const int full = (int)lit;            // LEDs completamente encendidos desde abajo
    const float partial = lit - full;     // el siguiente se enciende gradualmente
    const int dir = c.top > c.bottom ? 1 : -1;
    if (full > 0) {
      int a = c.bottom, b = c.bottom + dir * (full - 1);
      addRange(px, min(a, b) - base, max(a, b) - base + 1, kBarColor);
    }
    if (full < len && partial > 0.02f) {
      int idx = c.bottom + dir * full - base;
      addRange(px, idx, idx + 1, kBarColor, partial);
    }
  }
}

void Controller::tick() {
  lastTick_ = millis();
  uint32_t elapsed = millis() - startedAt_;
  if (elapsed >= totalMs_) {
    enterRest();
    return;
  }
  JsonDocument p;
  fillProgress(p["seg"].to<JsonArray>().add<JsonObject>(), (float)elapsed / totalMs_);
  // Un tick perdido no cancela la sesión: el siguiente lo corrige.
  wled_.post(p);
}

void Controller::enterRest() {
  phase_ = Phase::Resting;
  restAt_ = millis();
  logf("[pomodoro] tiempo cumplido: descanso");
  int breathe = wled_.effect("Breathe");
  if (breathe < 0) return;
  JsonDocument p;
  JsonObject s = p["seg"].to<JsonArray>().add<JsonObject>();
  s["id"] = kCentral;
  s["frz"] = false;
  s["fx"] = breathe;
  s["pal"] = 0;
  s["sx"] = 40;
  s["ix"] = 128;
  JsonArray col = s["col"].to<JsonArray>();
  JsonArray c0 = col.add<JsonArray>();
  c0.add(kRestColor[0]); c0.add(kRestColor[1]); c0.add(kRestColor[2]);
  wled_.post(p);
}

void Controller::finish() {
  phase_ = Phase::Idle;
  JsonDocument p;
  p["lor"] = lor();
  if (!snapshot_["seg"].isNull()) {
    p["on"] = snapshot_["on"];
    restoreCentral(snapshot_, p["seg"].to<JsonArray>());
  }
  if (wled_.post(p)) clearSnapshot();  // si falla, el snapshot sigue en NVS para el reinicio
  snapshot_.clear();
  if (onPomodoroEnded) onPomodoroEnded();
}

void Controller::saveSnapshot() {
  String s;
  serializeJson(snapshot_, s);
  prefs.putString("snap", s);
}

void Controller::clearSnapshot() { prefs.remove("snap"); }

// ── Internos ────────────────────────────────────────────────────────────────────

bool Controller::applyLook(JsonDocument &p) {
  // Pedir un color o efecto cancela el Pomodoro (decisión del usuario, 2026-12-15): lo
  // pedido se ve de inmediato en las 3 zonas, sin restaurar el estado de antes.
  const bool cancelling = pomodoroActive();
  if (cancelling) {
    for (JsonObject s : p["seg"].as<JsonArray>()) {
      if ((s["id"] | -1) == kCentral) s["frz"] = false;  // la barra dejó el central congelado
    }
  }
  p["on"] = true;
  p["lor"] = 2;  // el ambilight taparía el color/efecto pedido
  if (!wled_.post(p)) return false;
  if (cancelling) {
    logf("[pomodoro] cancelado por un color/efecto");
    phase_ = Phase::Idle;
    snapshot_.clear();
    clearSnapshot();
    if (onPomodoroEnded) onPomodoroEnded();
  }
  commitAmbilight(false, true);
  return true;
}

void Controller::commitAmbilight(bool on, bool notify) {
  if (ambilightWanted_ == on && hasIntent_) return;
  ambilightWanted_ = on;
  hasIntent_ = true;
  prefs.putBool("ambi", on);
  logf("[controller] ambilight %s", on ? "encendido" : "apagado");
  if (notify && onAmbilightChanged) onAmbilightChanged(on);
}

bool Controller::enforce(JsonDocument &state) {
  JsonArrayConst segs = state["seg"].as<JsonArrayConst>();
  // La paralela también vale (la puso el efecto Música), salvo durante un Pomodoro.
  const bool topoOk = matches(state, kNormal) || (!pomodoroActive() && matches(state, kParallel));

  JsonDocument fix;
  if (!topoOk) {
    logf("[controller] imponiendo los 3 segmentos");
    JsonObjectConst base = findSeg(state, 0);
    if (base.isNull() && segs.size()) base = segs[0];
    JsonArray out = fix["seg"].to<JsonArray>();
    for (int id = 0; id < 3; ++id) {
      JsonObject s = out.add<JsonObject>();
      // Un segmento existente conserva su look; los nuevos heredan el del segmento 0.
      if (findSeg(state, id).isNull() && !base.isNull()) copyLook(base, s);
      setGeometry(s, kNormal[id]);
    }
    for (JsonObjectConst s : segs) {
      int id = s["id"] | -1;
      if (id >= 3) {
        JsonObject del = out.add<JsonObject>();
        del["id"] = id;
        del["stop"] = 0;
      }
    }
  }
  if ((state["lor"] | -1) != lor()) {
    logf("[controller] corrigiendo lor %d -> %d", (int)(state["lor"] | -1), lor());
    fix["lor"] = lor();
  }
  return fix.size() == 0 || wled_.post(fix);
}

void Controller::reconcile() {
  lastReconcile_ = millis();
  JsonDocument state;
  if (!wled_.getState(state)) return;
  if (!hasIntent_) commitAmbilight((state["lor"] | 0) == 0, false);
  enforce(state);
  if (!onReconciled) return;
  LedsReport r{};
  r.on = state["on"] | false;
  r.brightnessPct = (int)roundf((state["bri"] | 0) * 100 / 255.0f);
  JsonArrayConst c = findSeg(state, kCentral)["col"][0];
  r.r = c[0] | 0;
  r.g = c[1] | 0;
  r.b = c[2] | 0;
  onReconciled(r);
}
