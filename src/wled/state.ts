export type RgbColor = [number, number, number];

/** Subconjunto de la API JSON de WLED (`/json/state`) que este puente usa. */
export interface WledSegment {
  id: number;
  start?: number;
  /** Exclusivo. `stop: 0` borra el segmento. */
  stop?: number;
  on?: boolean;
  bri?: number;
  col?: RgbColor[];
  fx?: number;
  sx?: number;
  ix?: number;
  pal?: number;
  c1?: number;
  c2?: number;
  c3?: number;
}

export interface WledState {
  on?: boolean;
  bri?: number;
  /**
   * Live override: 0 = mostrar datos en tiempo real (el ambilight por Adalight USB),
   * 2 = ignorarlos hasta reiniciar. Se usa como interruptor del ambilight. Al reiniciar
   * el ESP32 vuelve a 0: el puente lo re-impone en la reconciliación.
   */
  lor?: 0 | 1 | 2;
  seg?: WledSegment[];
  /** Usermod de audio: apaga/enciende el procesamiento del micrófono. */
  AudioReactive?: { on: boolean };
}

/** Rango [start, stop) de píxeles de un segmento. */
export interface SegmentRange {
  start: number;
  stop: number;
}

/**
 * Topología real de la cadena de datos (un solo pin, en serie zig-zag):
 * lateral izq. → 3 centrales (contiguas) → lateral der. Las dos laterales quedan en
 * extremos opuestos de la cadena, así que "centrales vs laterales" necesita 3
 * segmentos, siempre con estos ids. Los rangos vienen de `WLED_SEGMENTS` (config.ts)
 * para que cortar las tiras (240 → 204 px) sea solo cambiar el `.env`.
 */
export const SEGMENT_LATERAL_LEFT = 0;
export const SEGMENT_CENTRAL = 1;
export const SEGMENT_LATERAL_RIGHT = 2;

export const LATERAL_SEGMENT_IDS = [SEGMENT_LATERAL_LEFT, SEGMENT_LATERAL_RIGHT] as const;
export const ALL_SEGMENT_IDS = [SEGMENT_LATERAL_LEFT, SEGMENT_CENTRAL, SEGMENT_LATERAL_RIGHT] as const;

export type Topology = readonly [SegmentRange, SegmentRange, SegmentRange];

const LOOK_KEYS = ['on', 'bri', 'col', 'fx', 'sx', 'ix', 'pal', 'c1', 'c2', 'c3'] as const;
/** Lo que se ve en un segmento, sin su id ni su rango. */
export type SegmentLook = Pick<WledSegment, (typeof LOOK_KEYS)[number]>;

export function pickLook(seg: WledSegment | undefined): SegmentLook {
  if (!seg) return {};
  return Object.fromEntries(LOOK_KEYS.filter((k) => seg[k] !== undefined).map((k) => [k, seg[k]])) as SegmentLook;
}
