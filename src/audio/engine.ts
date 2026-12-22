import { errorMessage } from '../utils/errors';

export interface StrudelRuntime {
  initAudioOnFirstClick(): Promise<unknown>;
  initStrudel(options?: {
    onEvalError?: (error: unknown) => void;
    beforeStart?: () => Promise<unknown> | unknown;
    prebake?: () => Promise<unknown>;
    [key: string]: unknown;
  }): Promise<unknown>;
  evaluate(code: string, autoplay?: boolean): Promise<unknown>;
  hush(): void;
}

export type PlayResult = { ok: true } | { ok: false; error: string };

export interface PlayOptions {
  bpm?: number;
}

export interface AudioEngineDeps {
  loadStrudel?: () => Promise<StrudelRuntime>;
}

export function bpmToCps(bpm: number): number {
  return Math.round((bpm / 240) * 1e6) / 1e6;
}

export class AudioEngine {
  private readonly loadStrudel: () => Promise<StrudelRuntime>;
  private strudel: StrudelRuntime | null = null;
  private initPromise: Promise<void> | null = null;
  private replReady = false;
  private lastEvalError: unknown = null;
  private playToken = 0;

  constructor(deps: AudioEngineDeps = {}) {
    this.loadStrudel = deps.loadStrudel ?? (() => import('@strudel/web'));
  }

  preload(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.init().catch((error) => {
        this.initPromise = null;
        this.strudel = null;
        this.replReady = false;
        throw error;
      });
    }
    return this.initPromise;
  }

  async play(code: string, options: PlayOptions = {}): Promise<PlayResult> {
    const token = ++this.playToken;
    const trimmed = code.trim();
    if (!trimmed) {
      return { ok: false, error: 'Kod bloku jest pusty.' };
    }
    try {
      await this.preload();
    } catch (error) {
      return { ok: false, error: `Nie udało się uruchomić silnika Strudel: ${errorMessage(error)}` };
    }
    if (token !== this.playToken) {
      return { ok: true };
    }
    const strudel = this.strudel;
    if (!strudel) {
      return { ok: false, error: 'Silnik Strudel nie jest gotowy.' };
    }

    this.lastEvalError = null;
    this.hush();
    try {
      if (options.bpm !== undefined) {
        await strudel.evaluate(`setcps(${bpmToCps(options.bpm)})`, false);
        if (token !== this.playToken) {
          return { ok: true };
        }
        if (this.lastEvalError) {
          return { ok: false, error: errorMessage(this.lastEvalError) };
        }
        this.lastEvalError = null;
      }
      await strudel.evaluate(trimmed, true);
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
    if (token !== this.playToken) {
      this.hush();
      return { ok: true };
    }
    if (this.lastEvalError) {
      return { ok: false, error: errorMessage(this.lastEvalError) };
    }
    return { ok: true };
  }

  stop(): void {
    this.playToken += 1;
    this.hush();
  }

  private hush(): void {
    if (!this.strudel || !this.replReady) {
      return;
    }
    try {
      this.strudel.hush();
    } catch (error) {
      console.warn('Nie udało się zatrzymać odtwarzania', error);
    }
  }

  private async init(): Promise<void> {
    const strudel = await this.loadStrudel();
    this.strudel = strudel;
    const audioReady = strudel.initAudioOnFirstClick();
    const initDone = strudel.initStrudel({
      beforeStart: () => audioReady,
      onEvalError: (error) => {
        this.lastEvalError = error;
      },
    });
    this.replReady = true;
    await initDone;
  }
}
