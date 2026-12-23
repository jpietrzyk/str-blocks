import { cpmToCps } from '../domain/tempo';
import type { TrackPlaybackPlan } from '../domain/track';
import { errorMessage } from '../utils/errors';
import type { PlayOptions, PlayResult, StrudelRuntime } from './types';

export type { PlayOptions, PlayResult, StrudelRuntime } from './types';

export interface AudioEngineDeps {
  loadStrudel?: () => Promise<StrudelRuntime>;
}

export class AudioEngine {
  private readonly loadStrudel: () => Promise<StrudelRuntime>;
  private strudel: StrudelRuntime | null = null;
  private initPromise: Promise<void> | null = null;
  private replReady = false;
  private lastEvalError: unknown = null;
  private playToken = 0;

  constructor(deps: AudioEngineDeps = {}) {
    this.loadStrudel =
      deps.loadStrudel ?? (() => import('./runtime').then((module) => module.strudelRuntime));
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
      if (options.cpm !== undefined) {
        await strudel.evaluate(`setcps(${cpmToCps(options.cpm)})`, false);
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

  async playTrack(plan: TrackPlaybackPlan): Promise<PlayResult> {
    const token = ++this.playToken;
    if (!plan.clips.some((clip) => clip.blockIds.length > 0)) {
      return { ok: false, error: 'Track nie zawiera żadnych bloków.' };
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
      await strudel.evaluate(`setcps(${cpmToCps(plan.cpm)})`, false);
      if (token !== this.playToken) {
        return { ok: true };
      }
      if (this.lastEvalError) {
        return { ok: false, error: errorMessage(this.lastEvalError) };
      }
      this.lastEvalError = null;

      const patterns = new Map<string, unknown>();
      for (const block of plan.blocks) {
        let pattern: unknown;
        try {
          pattern = await strudel.evaluatePattern(block.code);
        } catch (error) {
          return { ok: false, error: `Blok "${block.name}" (${block.id}): ${errorMessage(error)}` };
        }
        if (token !== this.playToken) {
          this.hush();
          return { ok: true };
        }
        patterns.set(block.id, pattern);
      }

      const clips = plan.clips.map((clip) => ({
        start: clip.start,
        length: clip.length,
        patterns: clip.blockIds.map((blockId) => patterns.get(blockId)),
      }));
      const pattern = strudel.timelinePattern(clips, plan.totalLength);
      await strudel.playPattern(pattern);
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
