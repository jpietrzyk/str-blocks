import { isValidStartCycle, timelinePosition, type PlaybackPosition } from '../domain/playback';
import { cpmToCps } from '../domain/tempo';
import type { TrackPlaybackPlan } from '../domain/track';
import { errorMessage } from '../utils/errors';
import type {
  PatternClip,
  PlayOptions,
  PlayResult,
  PlayTrackOptions,
  StrudelRuntime,
} from './types';

export type {
  PlayOptions,
  PlayResult,
  PlayTrackOptions,
  StrudelRuntime,
} from './types';

export interface AudioEngineDeps {
  loadStrudel?: () => Promise<StrudelRuntime>;
}

interface TrackSession {
  clips: PatternClip[];
  totalLength: number;
  startCycle: number;
}

export class AudioEngine {
  private readonly loadStrudel: () => Promise<StrudelRuntime>;
  private strudel: StrudelRuntime | null = null;
  private initPromise: Promise<void> | null = null;
  private replReady = false;
  private lastEvalError: unknown = null;
  private playToken = 0;
  private operationQueue: Promise<void> = Promise.resolve();
  private trackSession: TrackSession | null = null;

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

  play(code: string, options: PlayOptions = {}): Promise<PlayResult> {
    const trimmed = code.trim();
    if (!trimmed) {
      return Promise.resolve({ ok: false, error: 'Kod bloku jest pusty.' });
    }
    const token = ++this.playToken;
    return this.enqueue(() => this.performPlay(token, trimmed, options));
  }

  playTrack(plan: TrackPlaybackPlan, options: PlayTrackOptions = {}): Promise<PlayResult> {
    if (!plan.clips.some((clip) => clip.blockIds.length > 0)) {
      return Promise.resolve({ ok: false, error: 'Track nie zawiera żadnych bloków.' });
    }
    const startCycle = options.startCycle ?? 0;
    if (!isValidStartCycle(startCycle, plan.totalLength)) {
      return Promise.resolve({ ok: false, error: this.invalidStartMessage(plan.totalLength) });
    }
    const token = ++this.playToken;
    return this.enqueue(() => this.performPlayTrack(token, plan, startCycle));
  }

  seekTrack(cycle: number): Promise<PlayResult> {
    const session = this.trackSession;
    if (!session) {
      return Promise.resolve({ ok: false, error: 'Brak aktywnego tracka do przewinięcia.' });
    }
    if (!isValidStartCycle(cycle, session.totalLength)) {
      return Promise.resolve({ ok: false, error: this.invalidStartMessage(session.totalLength) });
    }
    const token = ++this.playToken;
    return this.enqueue(() => this.performSeekTrack(token, cycle));
  }

  getTrackPosition(): PlaybackPosition | null {
    const session = this.trackSession;
    if (!session || !this.strudel) {
      return null;
    }
    const schedulerCycle = this.strudel.currentCycle();
    if (schedulerCycle === null) {
      return null;
    }
    return {
      cycle: timelinePosition(session.startCycle, schedulerCycle, session.totalLength),
      totalLength: session.totalLength,
    };
  }

  stop(): void {
    this.playToken += 1;
    this.trackSession = null;
    this.hush();
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.operationQueue.then(operation, operation);
    this.operationQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async performPlay(token: number, code: string, options: PlayOptions): Promise<PlayResult> {
    if (token !== this.playToken) {
      return { ok: true };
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
    this.trackSession = null;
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
      await strudel.evaluate(code, true);
    } catch (error) {
      if (token !== this.playToken) {
        this.hush();
        return { ok: true };
      }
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

  private async performPlayTrack(
    token: number,
    plan: TrackPlaybackPlan,
    startCycle: number,
  ): Promise<PlayResult> {
    if (token !== this.playToken) {
      return { ok: true };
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
    this.trackSession = null;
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
          return { ok: true };
        }
        patterns.set(block.id, pattern);
      }

      const clips: PatternClip[] = plan.clips.map((clip) => ({
        start: clip.start,
        length: clip.length,
        patterns: clip.blockIds.map((blockId) => patterns.get(blockId)),
      }));
      const pattern = strudel.timelinePattern(clips, plan.totalLength, startCycle);
      await strudel.playPattern(pattern);
      if (token !== this.playToken) {
        this.hush();
        return { ok: true };
      }
      if (this.lastEvalError) {
        return { ok: false, error: errorMessage(this.lastEvalError) };
      }
      this.trackSession = { clips, totalLength: plan.totalLength, startCycle };
      return { ok: true };
    } catch (error) {
      if (token !== this.playToken) {
        this.hush();
        return { ok: true };
      }
      this.trackSession = null;
      this.hush();
      return { ok: false, error: errorMessage(error) };
    }
  }

  private async performSeekTrack(token: number, cycle: number): Promise<PlayResult> {
    if (token !== this.playToken) {
      return { ok: true };
    }
    const strudel = this.strudel;
    const session = this.trackSession;
    if (!strudel || !session) {
      return { ok: false, error: 'Brak aktywnego tracka do przewinięcia.' };
    }

    this.lastEvalError = null;
    this.hush();
    try {
      const pattern = strudel.timelinePattern(session.clips, session.totalLength, cycle);
      await strudel.playPattern(pattern);
      if (token !== this.playToken) {
        this.hush();
        return { ok: true };
      }
      if (this.lastEvalError) {
        this.trackSession = null;
        return { ok: false, error: errorMessage(this.lastEvalError) };
      }
      this.trackSession = { ...session, startCycle: cycle };
      return { ok: true };
    } catch (error) {
      if (token !== this.playToken) {
        this.hush();
        return { ok: true };
      }
      this.trackSession = null;
      this.hush();
      return { ok: false, error: errorMessage(error) };
    }
  }

  private invalidStartMessage(totalLength: number): string {
    return `Cykl startowy musi być liczbą całkowitą z zakresu 0..${Math.max(totalLength - 1, 0)}.`;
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
