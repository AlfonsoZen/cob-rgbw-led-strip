import type { WledClient } from './client.ts';

/**
 * Traduce nombres de efectos/paletas de WLED a sus índices numéricos.
 *
 * Los índices cambian entre versiones de WLED (CLAUDE.md D2: el código tenía
 * `FX_PERCENT = 74`, que en 16.0.1 es "Colortwinkles"; Percent es el 98). Resolver
 * por nombre contra `/json/eff` y `/json/pal` hace que una actualización de firmware
 * no rompa el Pomodoro ni los efectos por voz en silencio.
 *
 * Se carga de forma perezosa y se reintenta en la siguiente llamada si WLED no
 * respondía: el puente puede arrancar con el ESP32 apagado.
 */
export class WledCatalog {
  private readonly wled: WledClient;
  private effects: Map<string, number> | undefined;
  private palettes: Map<string, number> | undefined;

  constructor(wled: WledClient) {
    this.wled = wled;
  }

  async effect(name: string): Promise<number> {
    this.effects ??= toIndex(await this.wled.getNames('eff'));
    return lookup(this.effects, name, 'efecto');
  }

  async palette(name: string): Promise<number> {
    this.palettes ??= toIndex(await this.wled.getNames('pal'));
    return lookup(this.palettes, name, 'paleta');
  }
}

function toIndex(names: string[]): Map<string, number> {
  const map = new Map<string, number>();
  // Primera aparición gana: WLED repite "RSVD" en huecos reservados.
  names.forEach((n, i) => {
    const key = n.toLowerCase();
    if (!map.has(key)) map.set(key, i);
  });
  return map;
}

function lookup(map: Map<string, number>, name: string, kind: string): number {
  const id = map.get(name.toLowerCase());
  if (id === undefined) {
    throw new Error(`WLED no tiene ${kind} "${name}" (¿cambió la versión del firmware?)`);
  }
  return id;
}
