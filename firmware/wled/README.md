# WLED modificado (ESP32 de las tiras)

WLED **16.0.1** oficial + `gravimeter-por-bandas.patch`. El efecto *Gravimeter* gana la casilla
**By band** (`o1`): mide solo las bandas de audio `c1`..`c2` (0-15) en vez del volumen total. Sin
la casilla se comporta igual que el original.

También corrige un error del original: con la barra al 100 % el brillo se desbordaba (256 → 0 en un
`uint8_t`) y la barra entera se ponía negra de golpe.

Además, `audio_reactive.cpp` expone el nivel de cada banda sin recortar a 255: con música fuerte los
graves llegaban pegados a ese límite y la barra se quedaba plana. *By band* lo usa al llegar a 255.

La casilla **Voice** (`o2`, junto con `o1`) aproxima la voz: mezcla promedio y máximo de las
bandas `c1`..`c2` (se usa 5-11), descuenta parte del fondo sostenido (`c3`, 0-31 = 0-100 %; se usa
8), sube más lento y casi no sube durante golpes de caja o platillo (saltos en las bandas 13-15). No separa la voz de verdad: guitarras y sintes también la mueven.

Bandas (Hz aprox.): 0 = 43-86, 1 = 86-129, 2 = 129-216, 3 = 216-301, 4 = 301-430, 7 = 818-1120,
10 = 1895-2412, 14 = 4479-7106, 15 = 7106-9259.

⚠️ Actualizar WLED con un binario oficial quita el cambio: Música seguiría funcionando, pero todas
las tiras reaccionarían al volumen. Para otra versión, reaplicar el parche sobre su etiqueta.

```bash
git clone --depth 1 --branch v16.0.1 https://github.com/wled/WLED.git && cd WLED
git apply <repo>/firmware/wled/gravimeter-por-bandas.patch
pio run -e esp32dev
curl -F "update=@.pio/build/esp32dev/firmware.bin" http://192.168.0.248/update   # reinicia WLED
```

Para volver al original, subir igual `backup/WLED_16.0.1_ESP32_original.bin` (`backup/` está fuera
de git: también guarda la configuración, los presets y el binario modificado).
