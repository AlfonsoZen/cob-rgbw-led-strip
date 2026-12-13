export type RgbColor = [number, number, number];

/** Subconjunto de la API JSON de WLED (`/json/state`) que este puente usa. */
export interface WledSegment {
  id: number;
  on?: boolean;
  bri?: number;
  col?: RgbColor[];
  fx?: number;
  sx?: number;
  ix?: number;
  pal?: number;
}

export interface WledState {
  on?: boolean;
  bri?: number;
  seg?: WledSegment[];
}

/**
 * Topología real de la cadena de datos (un solo pin, GPIO 16, en serie):
 * lateral (3m, 60px) -> central (2m, 40px) -> central (2m, 40px) ->
 * central (2m, 40px) -> lateral (3m, 60px). Las 3 tiras centrales quedan
 * contiguas (un solo segmento), pero las dos laterales quedan en extremos
 * opuestos de la cadena — no son contiguas entre sí, así que WLED necesita
 * 3 segmentos (no 2) para representar "centrales" vs "laterales".
 */
export const SEGMENT_LATERAL_LEFT = 0;
export const SEGMENT_CENTRAL = 1;
export const SEGMENT_LATERAL_RIGHT = 2;

export const LATERAL_SEGMENT_IDS = [SEGMENT_LATERAL_LEFT, SEGMENT_LATERAL_RIGHT] as const;
export const ALL_SEGMENT_IDS = [SEGMENT_LATERAL_LEFT, SEGMENT_CENTRAL, SEGMENT_LATERAL_RIGHT] as const;

/** Efectos de WLED usados por la lógica del Pomodoro (ver README). */
export const FX_PERCENT = 74;
export const FX_BREATHE = 2;
