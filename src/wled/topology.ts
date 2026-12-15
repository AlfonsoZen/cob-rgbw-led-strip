import { ALL_SEGMENT_IDS, pickLook, type SegmentRange, type Topology, type WledSegment, type WledState } from './state.ts';

/**
 * Lee `WLED_SEGMENTS` = "0-60,60-180,180-240" (rangos [start, stop), en orden lateral
 * izq., centrales, lateral der.). Tras cortar las tiras: "0-48,48-156,156-204".
 */
export function parseTopology(spec: string): Topology {
  const ranges = spec.split(',').map((part): SegmentRange => {
    const m = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(part);
    if (!m) throw new Error(`WLED_SEGMENTS: "${part}" no es un rango "inicio-fin"`);
    return { start: Number(m[1]), stop: Number(m[2]) };
  });
  if (ranges.length !== 3) {
    throw new Error(`WLED_SEGMENTS debe tener 3 rangos (lateral izq., centrales, lateral der.), tiene ${ranges.length}`);
  }
  ranges.forEach((r, i) => {
    if (r.stop <= r.start) throw new Error(`WLED_SEGMENTS: el rango ${i} (${r.start}-${r.stop}) está vacío`);
    const prev = ranges[i - 1];
    if (prev && r.start < prev.stop) throw new Error(`WLED_SEGMENTS: el rango ${i} se encima con el anterior`);
  });
  return ranges as unknown as Topology;
}

export function topologyMatches(state: WledState, topo: Topology): boolean {
  const segs = state.seg ?? [];
  if (segs.length !== topo.length) return false;
  return topo.every((r, i) => {
    const s = segs.find((x) => x.id === i);
    return s !== undefined && s.start === r.start && s.stop === r.stop;
  });
}

/**
 * Payload que deja WLED con exactamente los 3 segmentos de `topo`. Los segmentos
 * nuevos heredan el look del segmento 0 actual, para que imponer la topología no
 * cambie lo que se ve; los segmentos sobrantes se borran (`stop: 0`).
 */
export function topologyPayload(state: WledState, topo: Topology): WledSegment[] {
  const segs = state.seg ?? [];
  const base = segs.find((s) => s.id === 0) ?? segs[0];
  const look: Omit<WledSegment, 'id'> = {};
  if (base) {
    for (const k of ['on', 'bri', 'col', 'fx', 'sx', 'ix', 'pal', 'c1', 'c2', 'c3'] as const) {
      if (base[k] !== undefined) (look as Record<string, unknown>)[k] = base[k];
    }
  }

  const payload: WledSegment[] = ALL_SEGMENT_IDS.map((id) => {
    const existing = segs.find((s) => s.id === id);
    const range = topo[id];
    // Un segmento que ya existía conserva su propio look; solo se corrige su rango.
    return existing ? { id, start: range.start, stop: range.stop } : { ...look, id, start: range.start, stop: range.stop };
  });
  for (const s of segs) {
    if (s.id >= topo.length) payload.push({ id: s.id, stop: 0 });
  }
  return payload;
}
