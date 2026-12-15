import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Lo que el usuario pidió por voz y que WLED no recuerda tras reiniciarse. */
export interface Intent {
  /** "Alexa, enciende/apaga el ambilight". */
  ambilight: boolean;
}

const FILE_PATH = path.join(process.cwd(), '.bridge-intent.json');

/**
 * El interruptor del ambilight es `lor` de WLED, que vuelve a 0 (ambilight activo)
 * cada vez que el ESP32 se reinicia, y que el propio Pomodoro cambia a 2 mientras
 * corre. Así que `lor` no sirve para saber qué quiere el usuario: se guarda aquí.
 */
export class IntentStore {
  async load(): Promise<Intent | null> {
    try {
      const raw = JSON.parse(await readFile(FILE_PATH, 'utf8')) as Partial<Intent>;
      return typeof raw.ambilight === 'boolean' ? { ambilight: raw.ambilight } : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error('[intent] archivo de intención corrupto, se ignora:', error);
      }
      return null;
    }
  }

  async save(intent: Intent): Promise<void> {
    await writeFile(FILE_PATH, JSON.stringify(intent), 'utf8');
  }
}
