import { isValidStartCycle, timelinePosition, type PlaybackPosition } from '../domain/playback';
import {
  clampScrubCycle,
  SCRUB_GRAB_LOOKBEHIND_CYCLES,
  SCRUB_LEAD_SECONDS,
  SCRUB_MAX_PREVIEW_SECONDS,
  SCRUB_MAX_RELEASE_SECONDS,
  SCRUB_MIN_TRIGGER_INTERVAL_MS,
  scrubDirection,
  selectGrabOnset,
  selectScrubOnset,
} from '../domain/scrub';
import { cpmToCps } from '../domain/tempo';
import { trackPlaybackPlanSignature, type TrackPlaybackPlan } from '../domain/track';
import { errorMessage } from '../utils/errors';
import type {
  PatternClip,
  PlayOptions,
  PlayResult,
  PlayTrackOptions,
  ScrubEvent,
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
  now?: () => number;
}

interface PreparedTrack {
  signature: string;
  clips: PatternClip[];
  totalLength: number;
  cpm: number;
  basePattern?: unknown;
}

interface TrackSession {
  prepared: PreparedTrack;
  startCycle: number;
}

interface ScrubState {
  token: number;
  totalLength: number;
  cursor: number;
  ready: boolean;
  prepared: PreparedTrack | null;
  lastTriggerAt: number;
}

type PreparedResult =
  | { ok: true; prepared: PreparedTrack }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled?: false; error: string };

export class AudioEngine {
  private readonly loadStrudel: () => Promise<StrudelRuntime>;
  private readonly now: () => number;
  private strudel: StrudelRuntime | null = null;
  private initPromise: Promise<void> | null = null;
  private replReady = false;
  private lastEvalError: unknown = null;
  private playToken = 0;
  private nextScrubToken = 0;
  private operationQueue: Promise<void> = Promise.resolve();
  private preparedTrack: PreparedTrack | null = null;
  private trackSession: TrackSession | null = null;
  private scrub: ScrubState | null = null;

  constructor(deps: AudioEngineDeps = {}) {
    this.loadStrudel =
      deps.loadStrudel ?? (() => import('./runtime').then((module) => module.strudelRuntime));
    this.now = deps.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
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
    this.endScrub();
    const trimmed = code.trim();
    if (!trimmed) {
      return Promise.resolve({ ok: false, error: 'Kod bloku jest pusty.' });
    }
    this.preparedTrack = null;
    const token = ++this.playToken;
    return this.enqueue(() => this.performPlay(token, trimmed, options));
  }

  playTrack(plan: TrackPlaybackPlan, options: PlayTrackOptions = {}): Promise<PlayResult> {
    this.endScrub();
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
    this.endScrub();
    const session = this.trackSession;
    if (!session) {
      return Promise.resolve({ ok: false, error: 'Brak aktywnego tracka do przewinięcia.' });
    }
    if (!isValidStartCycle(cycle, session.prepared.totalLength)) {
      return Promise.resolve({
        ok: false,
        error: this.invalidStartMessage(session.prepared.totalLength),
      });
    }
    const token = ++this.playToken;
    return this.enqueue(() => this.performSeekTrack(token, cycle));
  }

  beginScrub(plan: TrackPlaybackPlan, cycle: number): Promise<PlayResult> {
    if (!plan.clips.some((clip) => clip.blockIds.length > 0)) {
      return Promise.resolve({ ok: false, error: 'Track nie zawiera żadnych bloków.' });
    }
    if (!Number.isInteger(plan.totalLength) || plan.totalLength < 1) {
      return Promise.resolve({
        ok: false,
        error: 'Długość timeline\u2019u musi być dodatnią liczbą całkowitą.',
      });
    }
    this.endScrub();
    this.playToken += 1;
    const signature = trackPlaybackPlanSignature(plan);
    if (this.trackSession && this.trackSession.prepared.signature !== signature) {
      this.trackSession = null;
    }
    this.hush();
    this.lastEvalError = null;
    const scrub: ScrubState = {
      token: ++this.nextScrubToken,
      totalLength: plan.totalLength,
      cursor: clampScrubCycle(cycle, plan.totalLength),
      ready: false,
      prepared: null,
      lastTriggerAt: Number.NEGATIVE_INFINITY,
    };
    this.scrub = scrub;
    return this.performBeginScrub(scrub, plan, signature);
  }

  updateScrub(cycle: number): void {
    const scrub = this.scrub;
    if (!scrub) {
      return;
    }
    const next = clampScrubCycle(cycle, scrub.totalLength);
    const previous = scrub.cursor;
    scrub.cursor = next;
    if (!scrub.ready || !scrub.prepared || !this.strudel) {
      return;
    }
    const direction = scrubDirection(previous, next);
    if (direction === 0) {
      return;
    }
    const prepared = scrub.prepared;
    let events: ScrubEvent[];
    try {
      const basePattern = this.basePatternFor(prepared, this.strudel);
      events = this.strudel.queryScrubEvents(
        basePattern,
        Math.min(previous, next),
        Math.max(previous, next),
        cpmToCps(prepared.cpm),
      );
    } catch (error) {
      console.warn('Nie udało się odczytać zdarzeń do scrubu', error);
      return;
    }
    const selected = selectScrubOnset(events, previous, next, direction);
    if (!selected) {
      return;
    }
    const now = this.now();
    if (now - scrub.lastTriggerAt < SCRUB_MIN_TRIGGER_INTERVAL_MS) {
      return;
    }
    scrub.lastTriggerAt = now;
    this.playScrubEvent(selected, prepared);
  }

  endScrub(): void {
    const hadScrub = this.scrub !== null;
    this.scrub = null;
    if (!hadScrub || !this.strudel) {
      return;
    }
    try {
      this.strudel.endScrubBus();
    } catch (error) {
      console.warn('Nie udało się zatrzymać magistrali scratch', error);
    }
  }

  getTrackPosition(): PlaybackPosition | null {
    if (this.scrub) {
      return null;
    }
    const session = this.trackSession;
    if (!session || !this.strudel) {
      return null;
    }
    const schedulerCycle = this.strudel.currentCycle();
    if (schedulerCycle === null) {
      return null;
    }
    return {
      cycle: timelinePosition(
        session.startCycle,
        schedulerCycle,
        session.prepared.totalLength,
      ),
      totalLength: session.prepared.totalLength,
    };
  }

  stop(): void {
    this.playToken += 1;
    this.endScrub();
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
    this.preparedTrack = null;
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

      const preparedResult = await this.ensurePrepared(
        plan,
        trackPlaybackPlanSignature(plan),
        () => token !== this.playToken,
      );
      if (!preparedResult.ok) {
        if (preparedResult.cancelled) {
          return { ok: true };
        }
        return { ok: false, error: preparedResult.error };
      }
      if (token !== this.playToken) {
        return { ok: true };
      }

      const prepared = preparedResult.prepared;
      const pattern = strudel.timelinePattern(prepared.clips, prepared.totalLength, startCycle);
      await strudel.playPattern(pattern);
      if (token !== this.playToken) {
        this.hush();
        return { ok: true };
      }
      if (this.lastEvalError) {
        return { ok: false, error: errorMessage(this.lastEvalError) };
      }
      this.trackSession = { prepared, startCycle };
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
      const pattern = strudel.timelinePattern(
        session.prepared.clips,
        session.prepared.totalLength,
        cycle,
      );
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

  private async performBeginScrub(
    scrub: ScrubState,
    plan: TrackPlaybackPlan,
    signature: string,
  ): Promise<PlayResult> {
    const isCurrent = () => this.scrub?.token === scrub.token;
    try {
      await this.preload();
    } catch (error) {
      if (!isCurrent()) {
        return { ok: true };
      }
      this.scrub = null;
      return { ok: false, error: `Nie udało się uruchomić silnika Strudel: ${errorMessage(error)}` };
    }
    if (!isCurrent()) {
      return { ok: true };
    }
    const strudel = this.strudel;
    if (!strudel) {
      this.scrub = null;
      return { ok: false, error: 'Silnik Strudel nie jest gotowy.' };
    }
    const preparedResult = await this.ensurePrepared(plan, signature, () => !isCurrent());
    if (!isCurrent()) {
      return { ok: true };
    }
    if (!preparedResult.ok) {
      if (preparedResult.cancelled) {
        return { ok: true };
      }
      this.scrub = null;
      return { ok: false, error: preparedResult.error };
    }
    const prepared = preparedResult.prepared;
    try {
      this.basePatternFor(prepared, strudel);
    } catch (error) {
      if (!isCurrent()) {
        return { ok: true };
      }
      this.scrub = null;
      return { ok: false, error: errorMessage(error) };
    }
    scrub.prepared = prepared;
    scrub.ready = true;
    try {
      strudel.beginScrubBus();
    } catch (error) {
      if (!isCurrent()) {
        return { ok: true };
      }
      this.scrub = null;
      return { ok: false, error: errorMessage(error) };
    }
    this.triggerGrab(scrub);
    return { ok: true };
  }

  private async ensurePrepared(
    plan: TrackPlaybackPlan,
    signature: string,
    isCancelled: () => boolean,
  ): Promise<PreparedResult> {
    if (this.preparedTrack?.signature === signature) {
      return { ok: true, prepared: this.preparedTrack };
    }
    const strudel = this.strudel;
    if (!strudel) {
      return { ok: false, error: 'Silnik Strudel nie jest gotowy.' };
    }
    const patterns = new Map<string, unknown>();
    for (const block of plan.blocks) {
      if (isCancelled()) {
        return { ok: false, cancelled: true };
      }
      let pattern: unknown;
      try {
        pattern = await strudel.evaluatePattern(block.code);
      } catch (error) {
        return { ok: false, error: `Blok "${block.name}" (${block.id}): ${errorMessage(error)}` };
      }
      if (isCancelled()) {
        return { ok: false, cancelled: true };
      }
      patterns.set(block.id, pattern);
    }
    const clips: PatternClip[] = plan.clips.map((clip) => ({
      start: clip.start,
      length: clip.length,
      patterns: clip.blockIds.map((blockId) => patterns.get(blockId)),
    }));
    const prepared: PreparedTrack = {
      signature,
      clips,
      totalLength: plan.totalLength,
      cpm: plan.cpm,
    };
    this.preparedTrack = prepared;
    return { ok: true, prepared };
  }

  private basePatternFor(prepared: PreparedTrack, strudel: StrudelRuntime): unknown {
    if (prepared.basePattern === undefined) {
      prepared.basePattern = strudel.timelinePattern(
        prepared.clips,
        prepared.totalLength,
        0,
      );
    }
    return prepared.basePattern;
  }

  private triggerGrab(scrub: ScrubState): void {
    const prepared = scrub.prepared;
    const strudel = this.strudel;
    if (!prepared || !strudel) {
      return;
    }
    let events: ScrubEvent[];
    try {
      const basePattern = this.basePatternFor(prepared, strudel);
      events = strudel.queryScrubEvents(
        basePattern,
        Math.max(0, scrub.cursor - SCRUB_GRAB_LOOKBEHIND_CYCLES),
        scrub.cursor,
        cpmToCps(prepared.cpm),
      );
    } catch (error) {
      console.warn('Nie udało się odczytać zaczepienia scrubu', error);
      return;
    }
    const selected = selectGrabOnset(events, scrub.cursor, SCRUB_GRAB_LOOKBEHIND_CYCLES);
    if (!selected) {
      return;
    }
    scrub.lastTriggerAt = this.now();
    this.playScrubEvent(selected, prepared);
  }

  private playScrubEvent(event: ScrubEvent, prepared: PreparedTrack): void {
    const strudel = this.strudel;
    if (!strudel) {
      return;
    }
    const options = {
      cps: cpmToCps(prepared.cpm),
      maxDurationSeconds: SCRUB_MAX_PREVIEW_SECONDS,
      releaseSeconds: SCRUB_MAX_RELEASE_SECONDS,
      leadSeconds: SCRUB_LEAD_SECONDS,
    };
    void Promise.resolve(strudel.playScrubEvent(event, options)).catch((error) => {
      console.warn('Nie udało się odegrać wycinka scrub', error);
    });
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
