#include "log.h"
#include <stdarg.h>

namespace {
constexpr size_t kSize = 6144;
char buf[kSize];
size_t head = 0;     // siguiente posición a escribir
bool wrapped = false;

void push(const char *s) {
  for (; *s; ++s) {
    buf[head++] = *s;
    if (head == kSize) { head = 0; wrapped = true; }
  }
}
}  // namespace

void logf(const char *fmt, ...) {
  char line[256];
  int n = snprintf(line, sizeof(line), "[%7lu] ", millis() / 1000);
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(line + n, sizeof(line) - n, fmt, ap);
  va_end(ap);
  Serial.println(line);
  push(line);
  push("\n");
}

String logDump() {
  String out;
  out.reserve(kSize);
  if (wrapped) for (size_t i = head; i < kSize; ++i) out += buf[i];
  for (size_t i = 0; i < head; ++i) out += buf[i];
  return out;
}
