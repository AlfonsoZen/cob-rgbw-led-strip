import type { WledSegment, WledState } from './state.js';

/** Red caída, timeout, o el ESP32 no responde. Es transitorio por naturaleza. */
export class WledUnreachableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'WledUnreachableError';
  }
}

/** WLED respondió, pero con un error HTTP (payload inválido, etc.). No es transitorio. */
export class WledHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'WledHttpError';
  }
}

const RETRYABLE_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = 300;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Cliente HTTP para la API JSON de WLED (`/json/state`).
 *
 * A diferencia de wake-up-system (B2: el ESP32 nunca reintentaba la conexión
 * de red y quedaba muerto hasta un reset manual), aquí cada request tiene
 * timeout explícito y reintentos acotados con backoff para fallas
 * transitorias (ESP32 reiniciando, Wi-Fi cayendo un instante). Los errores
 * HTTP (4xx/5xx) NO se reintentan porque no son transitorios: reintentar un
 * payload inválido solo generaría más ruido.
 */
export class WledClient {
  private readonly baseUrl: string;

  constructor(
    ip: string,
    private readonly timeoutMs: number,
  ) {
    this.baseUrl = `http://${ip}/json`;
  }

  async getState(): Promise<WledState> {
    const res = await this.request('/state', { method: 'GET' });
    return (await res.json()) as WledState;
  }

  async setState(partial: WledState): Promise<void> {
    await this.request('/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(partial),
    });
  }

  async getSegment(id: number): Promise<WledSegment | undefined> {
    const state = await this.getState();
    return state.seg?.find((s) => s.id === id);
  }

  async setSegment(seg: WledSegment): Promise<void> {
    await this.setState({ seg: [seg] });
  }

  private async request(path: string, init: RequestInit, attempts = RETRYABLE_ATTEMPTS): Promise<Response> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await fetch(`${this.baseUrl}${path}`, { ...init, signal: controller.signal });
        clearTimeout(timeout);

        if (!res.ok) {
          // Error HTTP real (no transitorio): no tiene sentido reintentar.
          throw new WledHttpError(res.status, `WLED respondió ${res.status} en ${path}`);
        }

        return res;
      } catch (error) {
        clearTimeout(timeout);

        if (error instanceof WledHttpError) {
          throw error;
        }

        lastError = error;
        if (attempt < attempts) {
          await sleep(RETRY_BACKOFF_MS * attempt);
        }
      }
    }

    throw new WledUnreachableError(
      `No se pudo contactar a WLED en ${this.baseUrl}${path} tras ${attempts} intentos`,
      { cause: lastError },
    );
  }
}
