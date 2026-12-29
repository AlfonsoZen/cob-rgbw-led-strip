#pragma once
#include <Arduino.h>
#include <ArduinoJson.h>
#include "wled.h"

/**
 * Un efecto por voz. Los "looks" son JSON de segmento de WLED, pero con `fx` y `pal`
 * por **nombre** (se resuelven contra el WLED real al aplicarlos).
 */
struct EffectDef {
  const char *name;     // valor del modo "Efecto" en el portal de SinricPro
  const char *aliases;  // otras formas de decirlo, separadas por '|'
  const char *look;     // los 3 segmentos...
  const char *laterals; // ...salvo que esto sobreescriba los laterales (o nullptr)
  bool audio;           // enciende el micrófono (usermod AudioReactive)
  bool parallel;        // las 3 centrales como columnas paralelas (SEGMENTS_PARALLEL)
  const char *middle;   // con `parallel`: look propio de la central de en medio (se puede omitir)
};

extern const EffectDef EFFECTS[];
extern const size_t EFFECT_COUNT;

/** Minúsculas, sin acentos ni signos: "Música" == "musica". */
String normalizeName(const String &s);

/** Busca por nombre o alias. Acepta prefijos tipo "Efecto.Aurora". nullptr si no existe. */
const EffectDef *findEffect(const String &mode);

/**
 * Llena `seg` (un JsonArray de WLED) con el look de un segmento, resolviendo nombres.
 * @return false si WLED no tiene ese efecto/paleta o no responde.
 */
bool renderLook(Wled &wled, const char *lookJson, int segId, JsonObject seg);
