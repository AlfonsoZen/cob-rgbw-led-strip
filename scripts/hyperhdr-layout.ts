/**
 * Genera el layout de LEDs para HyperHDR (Hardware LED → Diseño de LED → JSON).
 * La geometría vive en src/ambilight/geometry.ts (compartida con el intermediario).
 *
 * Uso:
 *   node scripts/hyperhdr-layout.ts                 # solo centrales, halo corto
 *   node scripts/hyperhdr-layout.ts --halo-top=0    # halo de arriba hasta el techo
 *   node scripts/hyperhdr-layout.ts --todas         # + laterales (borde izq/der completo)
 *   node scripts/hyperhdr-layout.ts --modo=full     # las centrales recorren la pantalla completa
 *                                                   # (default `split`: halos = mitad sup/inf)
 */
import { buildLayout, DEFAULT_ZONES, type LayoutMode } from '../src/ambilight/geometry.ts';

const haloTopArg = process.argv.find((a) => a.startsWith('--halo-top='));
const zones = { ...DEFAULT_ZONES, ...(haloTopArg ? { haloTop: Number(haloTopArg.split('=')[1]) } : {}) };
const includeLaterals = process.argv.includes('--todas');
const modeArg = process.argv.find((a) => a.startsWith('--modo='))?.split('=')[1] ?? 'split';
if (modeArg !== 'split' && modeArg !== 'full') throw new Error(`--modo debe ser split o full, no ${modeArg}`);
const mode: LayoutMode = modeArg;

const leds = buildLayout(zones, includeLaterals, mode);
console.log(JSON.stringify(leds, null, 2));
console.error(
  `${leds.length} LEDs, ${leds.filter((l) => !l.disabled).length} activos ` +
    `(${includeLaterals ? 'centrales + laterales' : 'solo centrales'}, haloTop=${zones.haloTop}, modo=${mode})`,
);
