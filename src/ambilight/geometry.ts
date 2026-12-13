/**
 * Geometría física de las tiras para el ambilight: de aquí salen tanto el layout de
 * HyperHDR (qué zona de pantalla muestrea cada LED) como el mapa de ganancias del
 * intermediario (cuánto brillo conserva cada LED según su distancia al monitor).
 *
 * La cadena es zig-zag (ver CLAUDE.md §1). Las filas se cuentan desde ARRIBA de la
 * parte útil de cada tira (0 = la más alta). Zonas de las tiras centrales:
 *
 *   [0, haloTop)          apagado
 *   [haloTop, monTop)     halo de arriba → mitad SUPERIOR de la pantalla
 *   [monTop, monBottom)   detrás del monitor → la pantalla fila por fila
 *   [monBottom, haloEnd)  halo de abajo → mitad INFERIOR de la pantalla
 *   [haloEnd, ...)        apagado (lo tapa el escritorio)
 *
 * Al cortar las tiras: `excess: 0`, `total` = 48 (laterales) / 36 (centrales), y volver
 * a medir las ZONES (cambian si el corte se hace por abajo).
 */

export interface Strip {
  name: string;
  /** Píxeles direccionables en la cadena. */
  total: number;
  /** Píxeles sobrantes en la parte de ABAJO (tiras sin cortar a la medida). */
  excess: number;
  /** true = los datos entran por abajo y suben. */
  dataUp: boolean;
  lateral: boolean;
  /** Franja horizontal de pantalla que muestrea [hmin, hmax]. */
  h: readonly [number, number];
}

export interface Zones {
  haloTop: number;
  monTop: number;
  monBottom: number;
  haloEnd: number;
}

export interface HyperLed {
  hmin: number;
  hmax: number;
  vmin: number;
  vmax: number;
  group: number;
  disabled?: true;
}

/** Orden físico de la cadena, de izquierda a derecha (verificado 2026-12-12). */
export const STRIPS: readonly Strip[] = [
  { name: 'lateral izq', total: 60, excess: 12, dataUp: true, lateral: true, h: [0.0, 0.1] },
  { name: 'central izq', total: 40, excess: 4, dataUp: false, lateral: false, h: [0.0, 0.2] },
  { name: 'central centro', total: 40, excess: 4, dataUp: true, lateral: false, h: [0.4, 0.6] },
  { name: 'central der', total: 40, excess: 4, dataUp: false, lateral: false, h: [0.8, 1.0] },
  { name: 'lateral der', total: 60, excess: 12, dataUp: true, lateral: true, h: [0.9, 1.0] },
];

/**
 * Medidas con la "regla" de colores (bloques de 4 px) el 2026-12-12, desde la silla:
 * monitor entre el fin del cian (fila 20) y la mitad del rosa (fila 30); el escritorio
 * tapa desde la mitad del blanco (fila 34). `haloTop` 14 = mitad del verde; 0 = techo.
 */
export const DEFAULT_ZONES: Zones = { haloTop: 14, monTop: 20, monBottom: 30, haloEnd: 34 };

export const LED_COUNT = STRIPS.reduce((n, s) => n + s.total, 0);

/** Un LED de la cadena con su posición física. */
interface PixelPos {
  strip: Strip;
  /** Fila desde arriba de la parte útil, o null si es excedente. */
  row: number | null;
  useful: number;
}

/** Recorre la cadena en orden de datos y devuelve la posición física de cada píxel. */
function pixelPositions(): PixelPos[] {
  const out: PixelPos[] = [];
  for (const strip of STRIPS) {
    const useful = strip.total - strip.excess;
    for (let k = 0; k < strip.total; k++) {
      // Posición desde abajo: si los datos suben, k=0 es el de más abajo.
      const fromBottom = strip.dataUp ? k : strip.total - 1 - k;
      const row = fromBottom < strip.excess ? null : useful - 1 - (fromBottom - strip.excess);
      out.push({ strip, row, useful });
    }
  }
  return out;
}

const round = (x: number) => Math.round(x * 10000) / 10000;

/** Zona de pantalla [vmin, vmax] que muestrea una fila central, o null si va apagada. */
function centralRegion(row: number, z: Zones): { vmin: number; vmax: number } | null {
  if (row < z.haloTop || row >= z.haloEnd) return null;
  if (row < z.monTop) return { vmin: 0, vmax: 0.5 };
  if (row >= z.monBottom) return { vmin: 0.5, vmax: 1 };
  const n = z.monBottom - z.monTop;
  return { vmin: round((row - z.monTop) / n), vmax: round((row - z.monTop + 1) / n) };
}

/**
 * Modo de muestreo vertical de las centrales:
 * - `split`: halos = promedio de la mitad superior/inferior, monitor fila por fila.
 * - `full`: todas las filas encendidas (haloTop..haloEnd) recorren la pantalla completa de
 *   arriba a abajo, proporcionalmente.
 */
export type LayoutMode = 'split' | 'full';

/** Zona de pantalla en modo `full`: la franja [haloTop, haloEnd) cubre toda la altura. */
function fullRegion(row: number, z: Zones): { vmin: number; vmax: number } | null {
  if (row < z.haloTop || row >= z.haloEnd) return null;
  const n = z.haloEnd - z.haloTop;
  return { vmin: round((row - z.haloTop) / n), vmax: round((row - z.haloTop + 1) / n) };
}

/** Layout para HyperHDR (Hardware LED → Diseño de LED). */
export function buildLayout(
  z: Zones = DEFAULT_ZONES,
  includeLaterals = false,
  mode: LayoutMode = 'split',
): HyperLed[] {
  return pixelPositions().map(({ strip, row, useful }) => {
    const base = { hmin: strip.h[0], hmax: strip.h[1], group: 0 };
    let region: { vmin: number; vmax: number } | null = null;
    if (row !== null) {
      if (!strip.lateral) region = mode === 'full' ? fullRegion(row, z) : centralRegion(row, z);
      else if (includeLaterals) region = { vmin: round(row / useful), vmax: round((row + 1) / useful) };
    }
    return region ? { ...base, ...region } : { ...base, vmin: 0.99, vmax: 1.0, disabled: true as const };
  });
}

/**
 * Ganancia de brillo por LED (0..1) que simula la luz rebotando en la pared: 1 pegado
 * al monitor y cayendo con la distancia hasta casi 0 en la punta de cada halo.
 * `curve` es el exponente de la caída: 1 = lineal, 2 = cuadrática (más natural).
 * `floor` > 0 hace que la caída termine en ese nivel en el último bloque del halo (y
 * después apagado, siempre en la misma fila): con bloques de 5 cm una caída hasta negro
 * se ve escalonada y deforma el tono en valores muy bajos; un borde fijo y suave no.
 * Los LEDs detrás del monitor y los laterales quedan en 1 (no se tocan).
 */
export function buildGainMap(z: Zones = DEFAULT_ZONES, curve = 2, floor = 0): Float32Array {
  const gains = new Float32Array(LED_COUNT).fill(1);
  pixelPositions().forEach(({ strip, row }, i) => {
    if (strip.lateral || row === null) return;
    let d = 0; // 1 = fila pegada al monitor
    let len = 1;
    if (row >= z.haloTop && row < z.monTop) {
      d = z.monTop - row;
      len = z.monTop - z.haloTop;
    } else if (row >= z.monBottom && row < z.haloEnd) {
      d = row - z.monBottom + 1;
      len = z.haloEnd - z.monBottom;
    } else return;
    gains[i] =
      floor > 0
        ? // de 1 (pegado al monitor) a `floor` (último bloque del halo)
          floor + (1 - floor) * Math.pow(1 - (d - 1) / Math.max(1, len - 1), curve)
        : // de 1 hasta casi 0 en la punta
          Math.pow(1 - (d - 1) / len, curve);
  });
  return gains;
}
