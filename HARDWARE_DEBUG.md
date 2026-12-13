# Diagnóstico de parpadeo en las tiras LED

Bitácora de la sesión de debugging del parpadeo en el sistema de LEDs (agosto 2026).
Mapa completo de sospechosos, con el estado de cada uno según lo que ya se probó.
Sirve como referencia para retomar el diagnóstico sin repetir pruebas ya descartadas.

## Contexto del hardware

- 5 tiras FCOB COB RGB, IC WS2811, 24V, sin cortar: 3m + 2m + 2m + 2m + 3m = 12m totales.
- Direccionable cada 50mm → 240 píxeles totales (60 + 40 + 40 + 40 + 60).
- Conectadas en serie (zig-zag) para datos: lateral → central → central → central → lateral.
  Las 3 centrales quedan contiguas (un segmento WLED), las 2 laterales quedan en extremos
  opuestos de la cadena (2 segmentos WLED adicionales) — 3 segmentos WLED en total, no 2.
- Alimentación en estrella: las 5 tiras conectadas directo a una fuente de 24V/300W mediante
  un nudo de 6 cables calibre 16 unidos con estaño.
- ESP32 (Steren, genérica) + nivelador lógico 3.3V↔5V (módulo bidireccional tipo I2C,
  BSS138) + micrófono INMP441 para AudioReactive, todo en protoboard.
- Dato de dado hoy en GPIO4 (se cambió desde GPIO16 para descartar conflicto con PSRAM).

## A. Señal de datos / timing

| Factor | Estado |
|---|---|
| Conflicto GPIO16/PSRAM | ❌ Descartado — GPIO4 dio el mismo resultado |
| Nivelador lógico lento (BSS138 bidireccional, pensado para I2C no para timing de WS281x) | ❌ Descartado — bypass directo a 3.3V dio el mismo resultado |
| Protoboard viejo (huecos con apariencia de quemado) | ❌ Descartado — protoboard nuevo dio el mismo resultado |
| Acumulación de degradación de señal en cadena larga (240px) | ❌ Descartado — aislado a 60px (tira 1 sola), sigue igual |
| Cable de datos de mala calidad (calibre 22, comprado en tlapalería, posible CCA, sin trenzar) | ⏳ Pendiente — cable Neopixel (3 cond., 26AWG, pensado para esta aplicación) en camino |
| Empalme entre el pigtail de fábrica de la tira y el cable de datos del usuario | ⏳ Pendiente — hallazgo nuevo, sin probar. Concentración de síntomas raros cerca del inicio de la tira 1 lo hace sospechoso |
| Falta de resistor en serie cerca del GPIO | ⏳ Nunca probado |

## B. Tierra / referencia

| Factor | Estado |
|---|---|
| Tierra común ESP32↔tira, necesaria para recibir datos | ✅ Confirmado que hace falta (sin ella, cero datos) — pero no basta por sí sola para eliminar el parpadeo |
| Lazo de tierra (2 caminos en paralelo: original a la tira + nuevo directo a la fuente) | ⚠️ Inconcluso — no se pudo aislar limpiamente porque quitar el original rompe la recepción de datos por completo |
| Cambio de fuente de alimentación de la ESP32 (USB de laptop vs. adaptador de pared) alterando la referencia de tierra respecto a tierra física de la instalación | ⚠️ Se observó un cambio de comportamiento (antes: se congelaba al desconectar tierra; después: se "volvía loca"), pero falta una prueba de control A/B (volver a laptop, comparar conteo de parpadeos) |

## C. Energía de las tiras (la categoría con más evidencia a favor)

| Factor | Estado |
|---|---|
| Límite de corriente de WLED (auto-brightness-limiter) mal calibrado, pegado en 850mA por defecto | ✅ Corregido permanentemente → 10,000mA (margen del 80% sobre los ~12.5A teóricos de la fuente de 300W) |
| Nudo de estaño (6 cables calibre 16 unidos a mano) con resistencia bajo carga | 🔴 Sospechoso fuerte — reemplazo por conector 1-entrada/5-salidas en camino |
| Calibre insuficiente en el tramo principal fuente→distribución | 🔴 Mejora en camino: subir de 16 AWG a 12-14 AWG solo en el tramo troncal (las ramas individuales a cada tira, 16 AWG, probablemente ya son suficientes) |
| Fuente de 300W genérica, posible ruido/mala regulación bajo carga | 🔴 Sospechoso — prueba con fuente alterna de 200W (tipo laptop) en curso |
| Margen de la fuente de 300W ajustado para 12m reales (252W teóricos máx. vs 300W nominales) | ⚠️ Mitigado por el límite de software (ABL en 240W), pero considerar una fuente de 350-400W si se renueva otro material |
| Empalme entre el pigtail de fábrica de la tira y el cable de alimentación del usuario | ⏳ Pendiente — mismo hallazgo que en A, lado de energía |
| **Correlación directa parpadeo↔corriente**: blanco 100% (~6x más corriente que azul 50%) parpadea ~5x más seguido (2-3 veces/seg vs 5 veces/10seg) | ✅ **Confirmado — la evidencia más fuerte de toda la sesión.** Apunta con fuerza a esta categoría completa |

## D. La tira misma

| Factor | Estado |
|---|---|
| Tira 1 específicamente defectuosa (IC o soldadura de fábrica dañada) | ⏳ Pendiente — prueba de intercambiar de tira, la más laboriosa, dejar como último recurso |
| Fragmento sin canal verde en la penúltima tira (tira 4) | ✅ Confirmado defecto físico localizado — **no relacionado** con el parpadeo, es un problema aparte (ver sección de compras: considerar reclamo al vendedor) |
| Cable pigtail de fábrica de baja calidad (~20AWG, similar al de tlapalería) | ⏳ Pendiente — mismo hallazgo que en A/C |

## E. Interferencia / entorno / software

| Factor | Estado |
|---|---|
| AudioReactive corriendo en segundo plano (I2S + FFT) compitiendo por CPU/DMA | ✅ Confirmado factor menor — mejora leve al desactivar, no elimina el problema |
| Actividad WiFi general de la ESP32 | ⏳ Nunca aislado específicamente |
| Pestaña del navegador con la UI de WLED abierta, sondeando de fondo | ⏳ Sugerido, sin confirmar si se cerró durante las pruebas |
| Interferencia electromagnética ambiental (otros aparatos cerca) | ⏳ Nunca evaluado |

## Cosas ya corregidas de forma permanente (no revisar de nuevo)

- Orden de color RGB/GRB (estaba en GRB, tira real es RGB) → corregido en `hw.led.ins[0].order`.
- Límite de corriente ABL → corregido a 10,000mA.
- Topología de segmentos WLED → 3 segmentos reales (0: lateral 0-59, 1: central 60-179, 2: lateral 180-239), documentado en `src/wled/state.ts` del bridge Node.js.
- Pin de datos → GPIO4 (cambiado desde GPIO16 para descartar PSRAM, se quedó ahí).

## Compras en curso para atacar la categoría C (energía)

- Conector "1 entrada, 5 salidas" (XALXMAW) × 2 — uno para riel +, otro para riel -,
  reemplaza el nudo de estaño.
- Cable Neopixel 3 conductores, 26 AWG, 10m — reemplaza el cable de datos de tlapalería.
- Cable calibre 12-14 AWG para el tramo troncal fuente→bloque de distribución (pendiente de comprar).
- Fuente alterna de 200W (tipo laptop, ya en posesión) para prueba de control A/B contra la de 300W.

## Orden de prioridad sugerido para retomar

1. Probar tira 1 aislada con la fuente de 200W (gratis, inmediato) → descarta o confirma la fuente de 300W.
2. Instalar bloque de distribución + cable de datos nuevo cuando lleguen → ataca las dos sospechas más fuertes de la categoría C.
3. Resoldar el empalme pigtail-de-fábrica↔cable-de-usuario en la tira 1 (datos y energía) mientras se hacen las otras modificaciones.
4. Si nada de lo anterior resuelve: prueba de intercambiar de tira (categoría D), último recurso.
