import type { WledCatalog } from './wled/catalog.ts';
import { ALL_SEGMENT_IDS, LATERAL_SEGMENT_IDS, SEGMENT_CENTRAL, type RgbColor, type WledSegment } from './wled/state.ts';

/** Ajustes de un segmento, con efecto y paleta por **nombre** (se resuelven contra WLED). */
export interface Look {
  fx: string;
  pal?: string;
  sx?: number;
  ix?: number;
  c1?: number;
  c2?: number;
  c3?: number;
  col?: RgbColor[];
}

export interface EffectDef {
  /** Nombre del modo, tal como se da de alta en el Mode Controller de SinricPro. */
  name: string;
  /** Otras formas de decirlo; se comparan sin acentos ni mayúsculas. */
  aliases?: string[];
  /** Look de los 3 segmentos, salvo que `central`/`laterals` lo sobreescriban. */
  look: Look;
  central?: Look;
  laterals?: Look;
  /** Enciende el procesamiento del micrófono (usermod AudioReactive). */
  audio?: boolean;
}

/**
 * Catálogo de efectos por voz: "Alexa, pon el efecto de leds en aurora".
 *
 * Para agregar uno: añadirlo aquí y como modo en el Mode Controller del dispositivo
 * "Leds" en SinricPro (ver README). Los 4 primeros copian los ajustes de los presets
 * que ya estaban guardados en WLED.
 */
export const EFFECTS: readonly EffectDef[] = [
  {
    name: 'Aurora',
    look: { fx: 'Aurora', pal: '* Color Gradient', sx: 63, ix: 126, col: [[255, 0, 255], [0, 255, 200], [0, 0, 0]] },
  },
  {
    name: 'Colorwaves',
    aliases: ['ondas', 'olas de color'],
    look: { fx: 'Colorwaves', pal: '* Colors 1&2', sx: 16, ix: 111, col: [[255, 0, 255], [0, 0, 255], [0, 0, 0]] },
  },
  {
    name: 'Respirar',
    aliases: ['breathe', 'respiracion'],
    look: { fx: 'Breathe', pal: 'Rainbow', sx: 0, ix: 128, col: [[255, 0, 255], [0, 0, 255], [0, 0, 0]] },
  },
  {
    name: 'Dos puntos',
    aliases: ['two dots', 'puntos'],
    look: { fx: 'Two Dots', pal: 'Yelblu', sx: 1, ix: 75, col: [[255, 0, 255], [0, 0, 255], [0, 0, 0]] },
  },
  { name: 'Arcoiris', aliases: ['rainbow', 'arco iris'], look: { fx: 'Rainbow', pal: 'Default', sx: 60, ix: 128 } },
  { name: 'Fuego', aliases: ['fire', 'fogata'], look: { fx: 'Fire 2012', pal: 'Default', sx: 64, ix: 160 } },
  { name: 'Oceano', aliases: ['mar', 'ocean', 'pacifica'], look: { fx: 'Pacifica', pal: 'Default', sx: 100, ix: 128 } },
  { name: 'Velas', aliases: ['vela', 'candle'], look: { fx: 'Candle Multi', pal: 'Default', sx: 96, ix: 224 } },
  { name: 'Plasma', look: { fx: 'Plasma', pal: 'Default', sx: 64, ix: 128 } },
  {
    // "Alexa, pon el efecto de leds en música": las luces escuchan el micrófono.
    // Diseño de la sección 2 de CLAUDE.md: laterales = bajos con alta sensibilidad,
    // centrales = espectro (medios/agudos). Valores iniciales: afinarlos a ojo.
    name: 'Musica',
    aliases: ['escuchar', 'escucha', 'microfono', 'audio', 'fiesta', 'ritmo'],
    audio: true,
    look: { fx: 'Freqwave', pal: 'Default', sx: 128, ix: 128 },
    laterals: { fx: 'Gravcenter', pal: 'Lava', sx: 128, ix: 200 },
  },
];

/** Minúsculas, sin acentos ni signos: "Música" == "musica" == "MUSICA". */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Busca el efecto que corresponde al valor de modo que manda SinricPro. Acepta
 * valores con prefijo (p. ej. "Efecto.Aurora") quedándose con lo que va tras el último punto.
 */
export function findEffect(mode: string): EffectDef | undefined {
  const key = normalize(mode.slice(mode.lastIndexOf('.') + 1));
  return EFFECTS.find((e) => normalize(e.name) === key || e.aliases?.some((a) => normalize(a) === key));
}

async function resolveLook(id: number, look: Look, catalog: WledCatalog): Promise<WledSegment> {
  const seg: WledSegment = { id, fx: await catalog.effect(look.fx) };
  if (look.pal !== undefined) seg.pal = await catalog.palette(look.pal);
  if (look.sx !== undefined) seg.sx = look.sx;
  if (look.ix !== undefined) seg.ix = look.ix;
  if (look.c1 !== undefined) seg.c1 = look.c1;
  if (look.c2 !== undefined) seg.c2 = look.c2;
  if (look.c3 !== undefined) seg.c3 = look.c3;
  if (look.col !== undefined) seg.col = look.col;
  return seg;
}

/** Payload por segmento de un efecto, para los 3 segmentos. */
export async function renderEffect(def: EffectDef, catalog: WledCatalog): Promise<WledSegment[]> {
  return Promise.all(
    ALL_SEGMENT_IDS.map((id) => {
      const isLateral = (LATERAL_SEGMENT_IDS as readonly number[]).includes(id);
      const look = (isLateral ? def.laterals : id === SEGMENT_CENTRAL ? def.central : undefined) ?? def.look;
      return resolveLook(id, look, catalog);
    }),
  );
}
