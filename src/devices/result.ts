import type { CallbackResult } from 'sinricpro';

/**
 * Ejecuta un comando y solo responde éxito a Alexa si WLED lo confirmó (lección B1 de
 * wake-up-system: nunca devolver `true` sin haber verificado el cambio real).
 */
export async function confirmed(tag: string, what: string, fn: () => Promise<void>): Promise<CallbackResult> {
  try {
    await fn();
    console.log(`${tag} ${what}`);
    return true;
  } catch (error) {
    console.error(`${tag} fallo: ${what}:`, error);
    return { success: false, message: error instanceof Error ? error.message : String(error) };
  }
}
