import { SinricPro, PERIODIC_POLL, PHYSICAL_INTERACTION } from 'sinricpro';

/**
 * Punto único de acceso al singleton de SinricPro.
 *
 * Ver el comentario en src/types/sinricpro.d.ts: `import SinricPro from
 * 'sinricpro'` (tal como lo muestra el propio README del SDK) no da el
 * singleton bajo Node ESM nativo — se descubrió corriendo el bootstrap real
 * contra credenciales de prueba, no por el type-check, que no detecta este
 * tipo de desajuste de interop CJS/ESM. Todo el resto del proyecto importa
 * `sinricPro` desde acá en vez de importar 'sinricpro' directamente.
 */
export const sinricPro = SinricPro.getInstance();

export { PERIODIC_POLL, PHYSICAL_INTERACTION };
