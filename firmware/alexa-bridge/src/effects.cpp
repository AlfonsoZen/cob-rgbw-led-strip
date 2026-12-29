#include "effects.h"

// Para agregar un efecto: añadirlo aquí y como valor del modo "Efecto" del dispositivo
// "Leds" en el portal. Los 4 primeros copian los presets que ya estaban en WLED.
const EffectDef EFFECTS[] = {
    {"Aurora", "",
     R"({"fx":"Aurora","pal":"* Color Gradient","sx":63,"ix":126,"col":[[255,0,255],[0,255,200],[0,0,0]]})",
     nullptr, false, false},
    {"Colorwaves", "ondas|olas de color",
     R"({"fx":"Colorwaves","pal":"* Colors 1&2","sx":16,"ix":111,"col":[[255,0,255],[0,0,255],[0,0,0]]})",
     nullptr, false, false},
    {"Respirar", "breathe|respiracion",
     R"({"fx":"Breathe","pal":"Rainbow","sx":0,"ix":128,"col":[[255,0,255],[0,0,255],[0,0,0]]})", nullptr, false, false},
    {"Dos puntos", "two dots|puntos",
     R"({"fx":"Two Dots","pal":"Yelblu","sx":1,"ix":75,"col":[[255,0,255],[0,0,255],[0,0,0]]})", nullptr, false, false},
    {"Arcoiris", "rainbow|arco iris", R"({"fx":"Rainbow","pal":"Default","sx":60,"ix":128})", nullptr, false, false},
    {"Fuego", "fire|fogata", R"({"fx":"Fire 2012","pal":"Default","sx":64,"ix":160})", nullptr, false, false},
    {"Oceano", "mar|ocean|pacifica", R"({"fx":"Pacifica","pal":"Default","sx":100,"ix":128})", nullptr, false, false},
    {"Velas", "vela|candle", R"({"fx":"Candle Multi","pal":"Default","sx":96,"ix":224})", nullptr, false, false},
    {"Plasma", "", R"({"fx":"Plasma","pal":"Default","sx":64,"ix":128})", nullptr, false, false},
    // "Alexa, pon el efecto de las leds en música": las luces escuchan el micrófono.
    // El MISMO efecto en todas (pedido del usuario): barras que suben de abajo hacia arriba.
    // Con el WLED modificado (firmware/wled/), o1 = "escuchar solo las bandas c1..c2" (0-15):
    // laterales = graves, centrales = medios y agudos. En un WLED original esos campos se
    // ignoran y todas siguen el volumen. ix = sensibilidad, sx = velocidad de caída.
    // Colores sólidos para no destellar en blanco; el 2º color es el fondo.
    {"Musica", "escuchar|escucha|microfono|audio|fiesta|ritmo",
     R"({"fx":"Gravimeter","pal":"* Color 1","sx":128,"ix":110,"c1":4,"c2":14,"o1":true,"col":[[150,0,255],[0,0,0],[0,0,0]]})",
     R"({"fx":"Gravimeter","pal":"* Color 1","sx":128,"ix":110,"c1":0,"c2":2,"o1":true,"col":[[0,0,255],[0,0,0],[0,0,0]]})",
     true, true,
     // Central de en medio = voz (aproximada): o2 sigue 430-3015 Hz y frena los golpes de
     // batería; c3 = descuento del fondo sostenido (0-31). ix alto: rinde la mitad que las vecinas.
     R"({"fx":"Gravimeter","pal":"* Color 1","sx":128,"ix":200,"c1":5,"c2":11,"c3":8,"o1":true,"o2":true,"col":[[150,0,255],[0,0,0],[0,0,0]]})"},
};
const size_t EFFECT_COUNT = sizeof(EFFECTS) / sizeof(EFFECTS[0]);

String normalizeName(const String &s) {
  String out;
  for (size_t i = 0; i < s.length(); ++i) {
    uint8_t c = (uint8_t)s[i];
    if (c == 0xC3 && i + 1 < s.length()) {  // UTF-8 de á é í ó ú ü ñ (y mayúsculas)
      uint8_t d = (uint8_t)s[++i] | 0x20;   // 0x81→0xA1: mayúscula → minúscula
      switch (d) {
        case 0xA1: out += 'a'; break;
        case 0xA9: out += 'e'; break;
        case 0xAD: out += 'i'; break;
        case 0xB3: out += 'o'; break;
        case 0xBA: case 0xBC: out += 'u'; break;
        case 0xB1: out += 'n'; break;
      }
      continue;
    }
    if (c >= 'A' && c <= 'Z') c += 32;
    if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) out += (char)c;
  }
  return out;
}

const EffectDef *findEffect(const String &mode) {
  String key = normalizeName(mode.substring(mode.lastIndexOf('.') + 1));
  for (size_t i = 0; i < EFFECT_COUNT; ++i) {
    const EffectDef &e = EFFECTS[i];
    if (normalizeName(e.name) == key) return &e;
    String aliases = e.aliases;
    int start = 0;
    while (start <= (int)aliases.length()) {
      int bar = aliases.indexOf('|', start);
      if (bar < 0) bar = aliases.length();
      String alias = aliases.substring(start, bar);
      if (alias.length() && normalizeName(alias) == key) return &e;
      start = bar + 1;
    }
  }
  return nullptr;
}

bool renderLook(Wled &wled, const char *lookJson, int segId, JsonObject seg) {
  JsonDocument look;
  if (deserializeJson(look, lookJson)) return false;
  seg["id"] = segId;
  // Valores de fábrica de los controles extra: que no se hereden del efecto anterior.
  seg["c1"] = 128;
  seg["c2"] = 128;
  seg["c3"] = 16;
  seg["o1"] = seg["o2"] = seg["o3"] = false;
  for (JsonPair kv : look.as<JsonObject>()) {
    if (strcmp(kv.key().c_str(), "fx") == 0) {
      int fx = wled.effect(kv.value().as<const char *>());
      if (fx < 0) return false;
      seg["fx"] = fx;
    } else if (strcmp(kv.key().c_str(), "pal") == 0) {
      int pal = wled.palette(kv.value().as<const char *>());
      if (pal < 0) return false;
      seg["pal"] = pal;
    } else {
      seg[kv.key()] = kv.value();
    }
  }
  return true;
}
