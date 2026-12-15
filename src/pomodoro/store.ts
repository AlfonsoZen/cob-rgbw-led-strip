import { readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { WledSegment } from '../wled/state.ts';

export interface PersistedSession {
  /** Estado tal como estaba ANTES de que el Pomodoro tomara el segmento central. */
  snapshot: {
    /** Look del segmento central (id 1). */
    segment: WledSegment;
    /** Encendido global: si las leds estaban apagadas, se vuelven a apagar al terminar. */
    on: boolean;
  };
  endsAt: number;
  totalMs: number;
}

const FILE_PATH = path.join(process.cwd(), '.pomodoro-session.json');

/**
 * Persistencia mínima en disco del snapshot pre-Pomodoro.
 *
 * Sin esto, si el proceso de Node se cae o se reinicia a mitad de una sesión, el
 * segmento central queda atascado para siempre en el efecto de "progreso" (o en el
 * color de descanso) porque el snapshot para restaurarlo solo vivía en memoria — el
 * mismo tipo de estado huérfano, recuperable solo a mano, que dejó a wake-up-system
 * con el switch de Alexa roto hasta un reset manual (B1/B2). Acá el archivo se lee al
 * arrancar (`recoverFromDisk`) y, si existe, se restaura de inmediato.
 */
export class SessionStore {
  async save(session: PersistedSession): Promise<void> {
    await writeFile(FILE_PATH, JSON.stringify(session), 'utf8');
  }

  async load(): Promise<PersistedSession | null> {
    try {
      const raw = JSON.parse(await readFile(FILE_PATH, 'utf8')) as Partial<PersistedSession> & {
        segment?: WledSegment;
      };
      // Formato anterior: { segment, endsAt, totalMs } sin el encendido global.
      if (!raw.snapshot && raw.segment) {
        return { snapshot: { segment: raw.segment, on: true }, endsAt: raw.endsAt ?? 0, totalMs: raw.totalMs ?? 0 };
      }
      return raw.snapshot ? (raw as PersistedSession) : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      console.error('[pomodoro] sesión persistida corrupta, se ignora:', error);
      return null;
    }
  }

  async clear(): Promise<void> {
    try {
      await rm(FILE_PATH);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}
