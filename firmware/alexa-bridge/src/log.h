#pragma once
#include <Arduino.h>

// Log a Serial y a un buffer circular en RAM que se lee en http://led-bridge.local/log
// (así no hace falta conectar el USB para depurar).
void logf(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
String logDump();
