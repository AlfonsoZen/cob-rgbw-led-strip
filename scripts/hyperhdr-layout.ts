/**
 * Genera el layout de LEDs para HyperHDR (Hardware LED → Diseño de LED → JSON).
 * La geometría vive en src/ambilight/geometry.ts (compartida con el intermediario).
 *
 * Uso:
 *   node scripts/hyperhdr-layout.ts                 # solo centrales, halo corto
 *   node scripts/hyperhdr-layout.ts --halo-top=0    # halo de arriba hasta el techo
 *   node scripts/hyperhdr-layout.ts --todas         # + laterales (borde izq/der completo)
 */
import { buildLayout, DEFAULT_ZONES } from '../src/ambilight/geometry.ts';

const haloTopArg = process.argv.find((a) => a.startsWith('--halo-top='));
const zones = { ...DEFAULT_ZONES, ...(haloTopArg ? { haloTop: Number(haloTopArg.split('=')[1]) } : {}) };
const includeLaterals = process.argv.includes('--todas');

const leds = buildLayout(zones, includeLaterals);
console.log(JSON.stringify(leds, null, 2));
console.error(
  `${leds.length} LEDs, ${leds.filter((l) => !l.disabled).length} activos ` +
    `(${includeLaterals ? 'centrales + laterales' : 'solo centrales'}, haloTop=${zones.haloTop})`,
);
