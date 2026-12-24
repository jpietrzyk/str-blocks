import {
  BUFFER_CACHE_MAX_BYTES,
  BUFFER_CACHE_MAX_ENTRIES,
  bufferCacheKey,
  extrapolateBufferCycle,
  normalizeBufferTransform,
  resolveBufferRenderPlan,
  type BufferRenderRange,
  type BufferTransform,
} from '../domain/bufferPlayback';
import { isValidStartCycle, timelinePosition, type PlaybackPosition } from '../domain/playback';
import {
  RETRIGGER_MAX_EVENTS,
  RETRIGGER_MAX_TAIL_SECONDS,
  selectLatestEventAt,
} from '../domain/retrigger';
import {
  clampScrubCycle,
  SCRUB_GRAB_LOOKBEHIND_CYCLES,
  SCRUB_LEAD_SECONDS,
  SCRUB_MIN_TRIGGER_INTERVAL_MS,
  scrubDirection,
  selectGrabOnset,
  selectScrubOnset,
} from '../domain/scrub';
import { cpmToCps } from '../domain/tempo';
import {
  EXPORT_NORMALIZE_PEAK,
  normalizeTrackPeak,
  resolveExportPlan,
  type ExportOptions,
  type ExportRenderPlan,
} from '../domain/export';
import { isValidCycleNumber, roundCycle } from '../domain/cycles';
import { resolveTrackMix } from '../domain/mix';
import {
  playbackClipBlocks,
  trackPlaybackArrangementSignature,
  trackPlaybackPlanSignature,
  type TrackPlaybackPlan,
} from '../domain/track';
import { errorMessage } from '../utils/errors';
import type {
  PatternClip,
  PatternEvent,
  PlayOptions,
  PlayResult,
  PlayTrackOptions,
  PreparedEffectTail,
  PreparedEventSlice,
  RenderedTimelineBuffer,
  RenderedTrackExport,
  ScrubEvent,
  StrudelRuntime,
  TrackMixSnapshot,
} from './types';

export type {
  PlayOptions,
  PlayResult,
  PlayTrackOptions,
  StrudelRuntime,
} from './types';

export interface ExportAudioOptions extends ExportOptions {
  isCancelled?: () => boolean;
}

export type ExportAudioResult =
  | { ok: true; rendered: RenderedTrackExport }
  | { ok: false; error: string };

export interface AudioEngineDeps {
  loadStrudel?: () => Promise<StrudelRuntime>;
  now?: () => number;
}

interface PreparedTrack {
  signature: string;
  planSignature: string;
  clips: PatternClip[];
  totalLength: number;
  cpm: number;
  mixSnapshot: TrackMixSnapshot;
  basePattern?: unknown;
}

interface TrackSession {
  prepared: PreparedTrack;
  startCycle: number;
  mode: 'live' | 'buffer';
  buffer?: {
    range: BufferRenderRange;
    transform: BufferTransform;
    rendered: RenderedTimelineBuffer;
  };
}

interface BufferCacheEntry {
  key: string;
  rendered: RenderedTimelineBuffer;
  bytes: number;
  lastUsed: number;
}

interface ScrubState {
  token: number;
  totalLength: number;
  cursor: number;
  ready: boolean;
  prepared: PreparedTrack | null;
  lastTriggerAt: number;
  sliceToken: number;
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
  private exportToken = 0;
  private nextScrubToken = 0;
  private operationQueue: Promise<void> = Promise.resolve();
  private preparedTrack: PreparedTrack | null = null;
  private trackSession: TrackSession | null = null;
  private scrub: ScrubState | null = null;
  private bufferCache = new Map<string, BufferCacheEntry>();
  private bufferCacheBytes = 0;
  private bufferCacheStamp = 0;
  private bufferVoiceActive = false;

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
    this.exportToken += 1;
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
    this.exportToken += 1;
    this.endScrub();
    if (!plan.clips.some((clip) => playbackClipBlocks(clip).length > 0)) {
      return Promise.resolve({ ok: false, error: 'Track nie zawiera żadnych bloków.' });
    }
    const startCycle = roundCycle(options.startCycle ?? 0);
    if (!isValidStartCycle(startCycle, plan.totalLength)) {
      return Promise.resolve({ ok: false, error: this.invalidStartMessage(plan.totalLength) });
    }
    let bufferConfig: { range: BufferRenderRange; transform: BufferTransform } | null = null;
    if (options.buffer) {
      const range = options.buffer.range ?? {
        fromCycle: 0,
        toCycle: plan.totalLength,
      };
      const resolved = resolveBufferRenderPlan(
        range,
        plan.totalLength,
        cpmToCps(plan.cpm),
      );
      if (!resolved.ok) {
        return Promise.resolve({ ok: false, error: resolved.error });
      }
      const normalizedRange: BufferRenderRange = {
        fromCycle: resolved.plan.range.fromCycle,
        toCycle: resolved.plan.range.toCycle,
      };
      if (
        startCycle < normalizedRange.fromCycle - 1e-9 ||
        startCycle >= normalizedRange.toCycle - 1e-9
      ) {
        return Promise.resolve({
          ok: false,
          error: 'Cykl startowy musi należeć do wybranego wycinka bufora.',
        });
      }
      bufferConfig = {
        range: normalizedRange,
        transform: normalizeBufferTransform(options.buffer.transform),
      };
    }
    const token = ++this.playToken;
    return this.enqueue(() => this.performPlayTrack(token, plan, startCycle, bufferConfig));
  }

  seekTrack(cycle: number): Promise<PlayResult> {
    this.exportToken += 1;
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
    const normalizedCycle = roundCycle(cycle);
    const token = ++this.playToken;
    if (session.mode === 'buffer' && session.buffer) {
      const max = Math.max(
        session.buffer.range.fromCycle,
        roundCycle(session.buffer.range.toCycle - 1e-6),
      );
      const clamped = Math.max(
        session.buffer.range.fromCycle,
        Math.min(normalizedCycle, max),
      );
      return this.enqueue(() => this.performSeekBufferTrack(token, clamped));
    }
    return this.enqueue(() => this.performSeekTrack(token, normalizedCycle));
  }

  updateTrackTransform(transform: BufferTransform): void {
    const session = this.trackSession;
    if (!session || session.mode !== 'buffer' || !session.buffer) {
      return;
    }
    const normalized = normalizeBufferTransform(transform);
    session.buffer.transform = normalized;
    try {
      this.strudel?.updateBufferPlayback(normalized);
    } catch (error) {
      console.warn('Nie udało się zaktualizować przekształcenia bufora', error);
    }
  }

  clearBufferCache(): void {
    this.bufferCache.clear();
    this.bufferCacheBytes = 0;
  }

  getSampleRate(): number {
    try {
      const sampleRate = this.strudel?.bufferSampleRate();
      return typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate > 0
        ? sampleRate
        : 0;
    } catch {
      return 0;
    }
  }

  updateTrackMix(plan: TrackPlaybackPlan): { bufferInvalidated: boolean } {
    const prepared = this.preparedTrack;
    const signature = trackPlaybackArrangementSignature(plan);
    if (!prepared || prepared.signature !== signature) {
      return { bufferInvalidated: false };
    }
    const newPlanSignature = trackPlaybackPlanSignature(plan);
    const changed = prepared.planSignature !== newPlanSignature;
    this.applyTrackMix(this.strudel, plan, prepared);
    if (!changed) {
      return { bufferInvalidated: false };
    }
    const activeBuffer = this.trackSession?.mode === 'buffer';
    const hadCache = this.bufferCache.size > 0;
    if (hadCache) {
      this.clearBufferCache();
    }
    if (activeBuffer) {
      this.playToken += 1;
      this.trackSession = null;
      this.stopBufferVoice();
    }
    return { bufferInvalidated: activeBuffer || hadCache };
  }

  cancelExport(): void {
    this.exportToken += 1;
  }

  exportTrackAudio(
    plan: TrackPlaybackPlan,
    options: ExportAudioOptions = { includeTail: false },
  ): Promise<ExportAudioResult> {
    if (!plan.clips.some((clip) => playbackClipBlocks(clip).length > 0)) {
      return Promise.resolve({ ok: false, error: 'Track nie zawiera żadnych bloków.' });
    }
    const range = options.range ?? { fromCycle: 0, toCycle: plan.totalLength };
    const resolved = resolveExportPlan(range, plan.totalLength, cpmToCps(plan.cpm), options.includeTail);
    if (!resolved.ok) {
      return Promise.resolve({ ok: false, error: resolved.error });
    }
    const token = ++this.exportToken;
    const cancelled = () => token !== this.exportToken || Boolean(options.isCancelled?.());
    this.playToken += 1;
    this.endScrub();
    this.trackSession = null;
    this.stopBufferVoice();
    this.hush();
    return this.enqueue(() => this.performExport(token, plan, resolved.plan, options, cancelled));
  }

  beginScrub(plan: TrackPlaybackPlan, cycle: number): Promise<PlayResult> {
    this.exportToken += 1;
    if (!plan.clips.some((clip) => playbackClipBlocks(clip).length > 0)) {
      return Promise.resolve({ ok: false, error: 'Track nie zawiera żadnych bloków.' });
    }
    if (!isValidCycleNumber(plan.totalLength, { allowZero: false })) {
      return Promise.resolve({
        ok: false,
        error: 'Długość timeline\u2019u musi być dodatnią skończoną liczbą.',
      });
    }
    this.endScrub();
    this.playToken += 1;
    const signature = trackPlaybackArrangementSignature(plan);
    if (this.trackSession && this.trackSession.prepared.signature !== signature) {
      this.trackSession = null;
    }
    this.stopBufferVoice();
    this.hush();
    this.lastEvalError = null;
    const scrub: ScrubState = {
      token: ++this.nextScrubToken,
      totalLength: plan.totalLength,
      cursor: clampScrubCycle(cycle, plan.totalLength),
      ready: false,
      prepared: null,
      lastTriggerAt: Number.NEGATIVE_INFINITY,
      sliceToken: 0,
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
    const now = this.now();
    if (now - scrub.lastTriggerAt < SCRUB_MIN_TRIGGER_INTERVAL_MS) {
      return;
    }
    const requestToken = ++scrub.sliceToken;
    void this.performScrubMove(scrub, scrub.prepared, previous, next, direction, requestToken).catch(
      (error) => {
        console.warn('Nie udało się odegrać wycinka scrub', error);
      },
    );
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
    if (session.mode === 'buffer' && session.buffer) {
      const anchor = this.strudel.getBufferPlaybackPosition();
      if (!anchor) {
        return null;
      }
      return {
        cycle: extrapolateBufferCycle(
          anchor,
          this.now(),
          cpmToCps(session.prepared.cpm),
          session.buffer.range,
        ),
        totalLength: session.prepared.totalLength,
      };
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
    this.exportToken += 1;
    this.playToken += 1;
    this.endScrub();
    this.trackSession = null;
    this.stopBufferVoice();
    this.hush();
  }

  private stopBufferVoice(): void {
    this.bufferVoiceActive = false;
    try {
      this.strudel?.stopBufferPlayback();
    } catch (error) {
      console.warn('Nie udało się zatrzymać głosu bufora', error);
    }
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
    this.stopBufferVoice();
    this.hush();
    try {
      strudel.setTrackMix({ masterGain: 1, occurrences: {} });
    } catch {
      void 0;
    }
    this.resetOrbitEffects();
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
    bufferConfig: { range: BufferRenderRange; transform: BufferTransform } | null,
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
    this.stopBufferVoice();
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
        trackPlaybackArrangementSignature(plan),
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
      this.applyTrackMix(strudel, plan, prepared);
      if (bufferConfig) {
        const rendered = await this.ensureRenderedBuffer(
          strudel,
          prepared,
          bufferConfig.range,
          () => token !== this.playToken,
        );
        if (token !== this.playToken) {
          return { ok: true };
        }
        if (!rendered) {
          this.trackSession = null;
          return { ok: false, error: 'Nie udało się wyrenderować bufora timeline\u2019u.' };
        }
        this.stopBufferVoice();
        this.hush();
        this.resetOrbitEffects();
        try {
          await strudel.startBufferPlayback(rendered, {
            startCycle,
            transform: bufferConfig.transform,
          });
        } catch (error) {
          this.trackSession = null;
          this.stopBufferVoice();
          return { ok: false, error: errorMessage(error) };
        }
        if (token !== this.playToken) {
          this.stopBufferVoice();
          return { ok: true };
        }
        this.bufferVoiceActive = true;
        this.trackSession = {
          prepared,
          startCycle,
          mode: 'buffer',
          buffer: {
            range: bufferConfig.range,
            transform: bufferConfig.transform,
            rendered,
          },
        };
        return { ok: true };
      }
      this.stopBufferVoice();
      const catchUp = await this.prepareCatchUp(prepared, startCycle, () => token !== this.playToken);
      if (token !== this.playToken) {
        return { ok: true };
      }
      const effectTails = await this.prepareEffectTails(
        prepared,
        startCycle,
        () => token !== this.playToken,
      );
      if (token !== this.playToken) {
        this.resetOrbitEffects();
        return { ok: true };
      }
      const pattern = this.buildTimelinePattern(
        strudel,
        prepared,
        startCycle,
        catchUp,
        effectTails,
      );
      this.resetOrbitEffects(effectTails.map((tail) => tail.profile));
      await strudel.playPattern(pattern);
      if (token !== this.playToken) {
        this.hush();
        return { ok: true };
      }
      if (this.lastEvalError) {
        return { ok: false, error: errorMessage(this.lastEvalError) };
      }
      this.trackSession = { prepared, startCycle, mode: 'live' };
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
      strudel.setTrackMix(session.prepared.mixSnapshot);
      const catchUp = await this.prepareCatchUp(session.prepared, cycle, () => token !== this.playToken);
      if (token !== this.playToken) {
        return { ok: true };
      }
      const effectTails = await this.prepareEffectTails(
        session.prepared,
        cycle,
        () => token !== this.playToken,
      );
      if (token !== this.playToken) {
        this.resetOrbitEffects();
        return { ok: true };
      }
      const pattern = this.buildTimelinePattern(
        strudel,
        session.prepared,
        cycle,
        catchUp,
        effectTails,
      );
      this.resetOrbitEffects(effectTails.map((tail) => tail.profile));
      await strudel.playPattern(pattern);
      if (token !== this.playToken) {
        this.hush();
        return { ok: true };
      }
      if (this.lastEvalError) {
        this.trackSession = null;
        return { ok: false, error: errorMessage(this.lastEvalError) };
      }
      this.trackSession = { ...session, startCycle: cycle, mode: 'live' };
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

  private async performSeekBufferTrack(token: number, cycle: number): Promise<PlayResult> {
    if (token !== this.playToken) {
      return { ok: true };
    }
    const strudel = this.strudel;
    const session = this.trackSession;
    if (!strudel || !session || session.mode !== 'buffer' || !session.buffer) {
      return { ok: false, error: 'Brak aktywnego bufora do przewinięcia.' };
    }
    this.lastEvalError = null;
    try {
      if (this.bufferVoiceActive) {
        strudel.seekBufferPlayback(cycle);
      } else {
        await strudel.startBufferPlayback(session.buffer.rendered, {
          startCycle: cycle,
          transform: session.buffer.transform,
        });
        if (token !== this.playToken) {
          this.stopBufferVoice();
          return { ok: true };
        }
        this.bufferVoiceActive = true;
      }
      if (token !== this.playToken) {
        return { ok: true };
      }
      this.trackSession = {
        ...session,
        startCycle: cycle,
        buffer: { ...session.buffer },
      };
      return { ok: true };
    } catch (error) {
      this.bufferVoiceActive = false;
      this.trackSession = null;
      this.stopBufferVoice();
      return { ok: false, error: errorMessage(error) };
    }
  }

  private async ensureRenderedBuffer(
    strudel: StrudelRuntime,
    prepared: PreparedTrack,
    range: BufferRenderRange,
    isCancelled: () => boolean,
  ): Promise<RenderedTimelineBuffer | null> {
    const cps = cpmToCps(prepared.cpm);
    const sampleRate = strudel.bufferSampleRate();
    const key = bufferCacheKey(prepared.planSignature, prepared.cpm, range, sampleRate);
    const cached = this.bufferCache.get(key);
    if (cached) {
      cached.lastUsed = ++this.bufferCacheStamp;
      return cached.rendered;
    }
    let rendered: RenderedTimelineBuffer | null;
    try {
      rendered = await strudel.renderTimelineBuffer(this.basePatternFor(prepared, strudel), {
        cps,
        fromCycle: range.fromCycle,
        toCycle: range.toCycle,
        masterGain: prepared.mixSnapshot.masterGain,
        isCancelled,
      });
    } catch (error) {
      console.warn('Nie udało się wyrenderować bufora timeline', error);
      return null;
    }
    if (!rendered || isCancelled()) {
      return null;
    }
    const bytes =
      rendered.buffer.length * Math.max(1, rendered.buffer.numberOfChannels) * 4;
    this.bufferCache.set(key, {
      key,
      rendered,
      bytes,
      lastUsed: ++this.bufferCacheStamp,
    });
    this.bufferCacheBytes += bytes;
    while (
      this.bufferCache.size > BUFFER_CACHE_MAX_ENTRIES ||
      (this.bufferCacheBytes > BUFFER_CACHE_MAX_BYTES && this.bufferCache.size > 1)
    ) {
      const oldest = Array.from(this.bufferCache.values()).sort(
        (left, right) => left.lastUsed - right.lastUsed,
      )[0];
      if (!oldest) {
        break;
      }
      this.bufferCache.delete(oldest.key);
      this.bufferCacheBytes = Math.max(0, this.bufferCacheBytes - oldest.bytes);
    }
    return rendered;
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
    this.applyTrackMix(strudel, plan, prepared);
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
    this.resetOrbitEffects();
    try {
      strudel.beginScrubBus();
    } catch (error) {
      if (!isCurrent()) {
        return { ok: true };
      }
      this.scrub = null;
      return { ok: false, error: errorMessage(error) };
    }
    await this.triggerScrubGrab(scrub);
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
      offset: clip.offset ?? 0,
      overrides: clip.overrides ?? {},
      blocks: playbackClipBlocks(clip).map((block) => ({
        id: block.id,
        pattern: patterns.get(block.id),
        offset: block.offset ?? 0,
        overrides: block.overrides,
      })),
    }));
    const resolvedMix = resolveTrackMix(plan);
    const prepared: PreparedTrack = {
      signature,
      planSignature: trackPlaybackPlanSignature(plan),
      clips,
      totalLength: plan.totalLength,
      cpm: plan.cpm,
      mixSnapshot: {
        masterGain: resolvedMix.masterGain,
        occurrences: resolvedMix.occurrences,
      },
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

  private async prepareCatchUp(
    prepared: PreparedTrack,
    cycle: number,
    isCancelled: () => boolean,
  ): Promise<PreparedEventSlice[]> {
    if (!Number.isFinite(cycle) || cycle <= 0) {
      return [];
    }
    const strudel = this.strudel;
    if (!strudel) {
      return [];
    }
    let events: PatternEvent[];
    try {
      const basePattern = this.basePatternFor(prepared, strudel);
      const cps = cpmToCps(prepared.cpm);
      const lookbackCycles = Math.ceil(RETRIGGER_MAX_TAIL_SECONDS * cps);
      events = strudel.queryEvents(
        basePattern,
        Math.max(0, cycle - lookbackCycles),
        cycle,
        cps,
      );
    } catch (error) {
      console.warn('Nie udało się odczytać zdarzeń do dogrania', error);
      return [];
    }
    const cps = cpmToCps(prepared.cpm);
    const candidates = events
      .filter(
        (event) =>
          Number.isFinite(event.at) &&
          Number.isFinite(event.durationCycles) &&
          event.durationCycles > 0 &&
          event.at < cycle - 1e-9,
      )
      .sort((left, right) => left.at - right.at);
    const slices: PreparedEventSlice[] = [];
    for (const event of candidates) {
      if (isCancelled()) {
        return [];
      }
      let slice: PreparedEventSlice | null;
      try {
        slice = await strudel.prepareEventSlice(event, {
          cps,
          atCycle: cycle,
          drySends: false,
        });
      } catch (error) {
        console.warn('Nie udało się przygotować zdarzenia do dogrania', error);
        continue;
      }
      if (isCancelled()) {
        return [];
      }
      if (!slice || slice.audibleEndCycles <= cycle + 1e-9) {
        continue;
      }
      slices.push(slice);
      if (slices.length >= RETRIGGER_MAX_EVENTS) {
        console.warn('Ograniczono liczbę zdarzeń dogrywanych przy starcie lub seeku.');
        break;
      }
    }
    return slices;
  }

  private async prepareEffectTails(
    prepared: PreparedTrack,
    cycle: number,
    isCancelled: () => boolean,
  ): Promise<PreparedEffectTail[]> {
    if (!Number.isFinite(cycle) || cycle <= 0) {
      return [];
    }
    const strudel = this.strudel;
    if (!strudel) {
      return [];
    }
    try {
      const basePattern = this.basePatternFor(prepared, strudel);
      const tails = await strudel.renderEffectTails(basePattern, {
        cps: cpmToCps(prepared.cpm),
        atCycle: cycle,
        isCancelled,
      });
      if (isCancelled()) {
        return [];
      }
      return Array.isArray(tails) ? tails : [];
    } catch (error) {
      console.warn('Nie udało się odtworzyć historii ogonów efektów', error);
      return [];
    }
  }

  private buildTimelinePattern(
    strudel: StrudelRuntime,
    prepared: PreparedTrack,
    cycle: number,
    catchUp: PreparedEventSlice[],
    effectTails: PreparedEffectTail[],
  ): unknown {
    if (effectTails.length > 0) {
      return strudel.timelinePattern(
        prepared.clips,
        prepared.totalLength,
        cycle,
        catchUp,
        effectTails,
      );
    }
    if (catchUp.length > 0) {
      return strudel.timelinePattern(
        prepared.clips,
        prepared.totalLength,
        cycle,
        catchUp,
      );
    }
    return strudel.timelinePattern(prepared.clips, prepared.totalLength, cycle);
  }

  private resetOrbitEffects(profiles?: readonly PreparedEffectTail['profile'][]): void {
    const strudel = this.strudel;
    if (!strudel) {
      return;
    }
    try {
      if (profiles) {
        strudel.resetOrbitEffects(profiles);
      } else {
        strudel.resetOrbitEffects();
      }
    } catch (error) {
      console.warn('Nie udało się wyczyścić pamięci orbit', error);
    }
  }

  private async performScrubMove(
    scrub: ScrubState,
    prepared: PreparedTrack,
    previous: number,
    next: number,
    direction: -1 | 1,
    requestToken: number,
  ): Promise<void> {
    const strudel = this.strudel;
    if (!strudel || !this.isScrubRequestCurrent(scrub, requestToken)) {
      return;
    }
    const cps = cpmToCps(prepared.cpm);
    let selected: { event: PatternEvent; position: number; slice: PreparedEventSlice } | null;
    try {
      const basePattern = this.basePatternFor(prepared, strudel);
      const active = this.findActiveScrubEvent(strudel, basePattern, next, cps);
      if (active) {
        selected = await this.prepareScrubCandidate(
          strudel,
          active,
          next,
          cps,
          scrub,
          requestToken,
        );
      } else {
        selected = await this.findTailScrubSlice(
          strudel,
          basePattern,
          next,
          cps,
          scrub,
          requestToken,
        );
        if (!selected) {
          const onsetEvent = this.findCrossedScrubOnset(
            strudel,
            basePattern,
            previous,
            next,
            direction,
            cps,
          );
          if (onsetEvent) {
            selected = await this.prepareScrubCandidate(
              strudel,
              onsetEvent,
              onsetEvent.at,
              cps,
              scrub,
              requestToken,
            );
          }
        }
      }
    } catch (error) {
      console.warn('Nie udało się odczytać zdarzeń do scrubu', error);
      return;
    }
    if (!this.isScrubRequestCurrent(scrub, requestToken) || !this.strudel) {
      return;
    }
    if (!selected) {
      try {
        strudel.stopScrubSlice();
      } catch (error) {
        console.warn('Nie udało się wyciszyć wycinka scrub', error);
      }
      return;
    }
    scrub.lastTriggerAt = this.now();
    this.emitScrubSlice(selected.slice, cps, selected.position);
  }

  private async triggerScrubGrab(scrub: ScrubState): Promise<void> {
    const prepared = scrub.prepared;
    const strudel = this.strudel;
    if (!prepared || !strudel) {
      return;
    }
    const cps = cpmToCps(prepared.cpm);
    const requestToken = ++scrub.sliceToken;
    try {
      const basePattern = this.basePatternFor(prepared, strudel);
      let selected: { event: PatternEvent; position: number; slice: PreparedEventSlice } | null = null;
      const active = this.findActiveScrubEvent(strudel, basePattern, scrub.cursor, cps);
      if (active) {
        selected = await this.prepareScrubCandidate(
          strudel,
          active,
          scrub.cursor,
          cps,
          scrub,
          requestToken,
        );
      }
      if (!selected) {
        selected = await this.findTailScrubSlice(
          strudel,
          basePattern,
          scrub.cursor,
          cps,
          scrub,
          requestToken,
        );
      }
      if (!selected) {
        const events = strudel.queryScrubEvents(
          basePattern,
          Math.max(0, scrub.cursor - SCRUB_GRAB_LOOKBEHIND_CYCLES),
          scrub.cursor,
          cps,
        );
        const onset = selectGrabOnset(events, scrub.cursor, SCRUB_GRAB_LOOKBEHIND_CYCLES);
        if (onset) {
          selected = await this.prepareScrubCandidate(
            strudel,
            onset,
            onset.at,
            cps,
            scrub,
            requestToken,
          );
        }
      }
      if (!selected || !this.isScrubRequestCurrent(scrub, requestToken) || !this.strudel) {
        return;
      }
      scrub.lastTriggerAt = this.now();
      this.emitScrubSlice(selected.slice, cps, selected.position);
    } catch (error) {
      console.warn('Nie udało się odegrać zaczepienia scrub', error);
    }
  }

  private findActiveScrubEvent(
    strudel: StrudelRuntime,
    basePattern: unknown,
    target: number,
    cps: number,
  ): PatternEvent | null {
    const events = strudel.queryEvents(basePattern, target, target, cps);
    const wrapped = events.map((event) => ({
      event,
      onset: event.at,
      gateEnd: event.at + event.durationCycles,
      audibleEnd: event.at + event.durationCycles,
    }));
    const selected = selectLatestEventAt(wrapped, target);
    return selected?.event ?? null;
  }

  private findCrossedScrubOnset(
    strudel: StrudelRuntime,
    basePattern: unknown,
    previous: number,
    next: number,
    direction: -1 | 1,
    cps: number,
  ): ScrubEvent | null {
    const events = strudel.queryScrubEvents(
      basePattern,
      Math.min(previous, next),
      Math.max(previous, next),
      cps,
    );
    return selectScrubOnset(events, previous, next, direction);
  }

  private async findTailScrubSlice(
    strudel: StrudelRuntime,
    basePattern: unknown,
    target: number,
    cps: number,
    scrub: ScrubState,
    requestToken: number,
  ): Promise<{ event: PatternEvent; position: number; slice: PreparedEventSlice } | null> {
    const lookbackCycles = Math.ceil(RETRIGGER_MAX_TAIL_SECONDS * cps);
    const from = Math.max(0, target - lookbackCycles);
    const events = strudel.queryEvents(basePattern, from, target, cps);
    const candidates = events
      .filter(
        (event) =>
          Number.isFinite(event.at) &&
          event.at < target - 1e-9 &&
          event.at + event.durationCycles <= target + 1e-9,
      )
      .sort((left, right) => right.at - left.at)
      .slice(0, 12);
    for (const event of candidates) {
      if (!this.isScrubRequestCurrent(scrub, requestToken)) {
        return null;
      }
      let slice: PreparedEventSlice | null;
      try {
        slice = await strudel.prepareEventSlice(event, {
          cps,
          atCycle: target,
          drySends: true,
        });
      } catch (error) {
        console.warn('Nie udało się przygotować ogona do scrubu', error);
        continue;
      }
      if (!this.isScrubRequestCurrent(scrub, requestToken)) {
        return null;
      }
      if (slice && slice.audibleEndCycles > target + 1e-9) {
        return { event, position: target, slice };
      }
    }
    return null;
  }

  private async prepareScrubCandidate(
    strudel: StrudelRuntime,
    event: PatternEvent,
    atCycle: number,
    cps: number,
    scrub: ScrubState,
    requestToken: number,
  ): Promise<{ event: PatternEvent; position: number; slice: PreparedEventSlice } | null> {
    let slice: PreparedEventSlice | null;
    try {
      slice = await strudel.prepareEventSlice(event, {
        cps,
        atCycle,
        drySends: true,
      });
    } catch (error) {
      console.warn('Nie udało się przygotować wycinka scrub', error);
      return null;
    }
    if (!slice || !this.isScrubRequestCurrent(scrub, requestToken)) {
      return null;
    }
    return { event, position: atCycle, slice };
  }

  private isScrubRequestCurrent(scrub: ScrubState, requestToken: number): boolean {
    return this.scrub === scrub && scrub.sliceToken === requestToken;
  }

  private emitScrubSlice(slice: PreparedEventSlice, cps: number, atCycle: number): void {
    const strudel = this.strudel;
    if (!strudel) {
      return;
    }
    try {
      void Promise.resolve(
        strudel.playEventSlice(slice, {
          cps,
          atCycle,
          leadSeconds: SCRUB_LEAD_SECONDS,
          drySends: true,
        }),
      ).catch((error) => {
        console.warn('Nie udało się odegrać wycinka scrub', error);
      });
    } catch (error) {
      console.warn('Nie udało się odegrać wycinka scrub', error);
    }
  }

  private applyTrackMix(
    strudel: StrudelRuntime | null,
    plan: TrackPlaybackPlan,
    prepared: PreparedTrack,
  ): TrackMixSnapshot {
    const resolved = resolveTrackMix(plan);
    const snapshot: TrackMixSnapshot = {
      masterGain: resolved.masterGain,
      occurrences: resolved.occurrences,
    };
    prepared.mixSnapshot = snapshot;
    prepared.planSignature = trackPlaybackPlanSignature(plan);
    if (strudel) {
      try {
        strudel.setTrackMix(snapshot);
      } catch (error) {
        console.warn('Nie udało się zaktualizować miksu tracka', error);
      }
    }
    return snapshot;
  }

  private async performExport(
    token: number,
    plan: TrackPlaybackPlan,
    exportPlan: ExportRenderPlan,
    options: ExportAudioOptions,
    cancelled: () => boolean,
  ): Promise<ExportAudioResult> {
    if (cancelled()) {
      return { ok: false, error: 'Eksport został anulowany.' };
    }
    try {
      await this.preload();
    } catch (error) {
      return { ok: false, error: `Nie udało się uruchomić silnika Strudel: ${errorMessage(error)}` };
    }
    if (cancelled()) {
      return { ok: false, error: 'Eksport został anulowany.' };
    }
    const strudel = this.strudel;
    if (!strudel) {
      return { ok: false, error: 'Silnik Strudel nie jest gotowy.' };
    }
    this.lastEvalError = null;
    const preparedResult = await this.ensurePrepared(
      plan,
      trackPlaybackArrangementSignature(plan),
      cancelled,
    );
    if (cancelled()) {
      return { ok: false, error: 'Eksport został anulowany.' };
    }
    if (!preparedResult.ok) {
      if (preparedResult.cancelled) {
        return { ok: false, error: 'Eksport został anulowany.' };
      }
      return { ok: false, error: preparedResult.error };
    }
    const prepared = preparedResult.prepared;
    this.applyTrackMix(strudel, plan, prepared);
    let rendered: RenderedTrackExport | null;
    try {
      rendered = await strudel.renderTimelineExport(this.basePatternFor(prepared, strudel), {
        cps: cpmToCps(plan.cpm),
        fromCycle: exportPlan.range.fromCycle,
        toCycle: exportPlan.range.toCycle,
        includeTail: options.includeTail,
        masterGain: prepared.mixSnapshot.masterGain,
        isCancelled: cancelled,
      });
    } catch (error) {
      console.warn('Nie udało się wyrenderować eksportu audio', error);
      rendered = null;
    }
    if (token !== this.exportToken || cancelled()) {
      return { ok: false, error: 'Eksport został anulowany.' };
    }
    if (!rendered) {
      return { ok: false, error: 'Nie udało się wyrenderować eksportu audio.' };
    }
    let normalizedGain = 1;
    if (options.normalize) {
      const left = rendered.buffer.getChannelData(0);
      const right = rendered.buffer.numberOfChannels > 1
        ? rendered.buffer.getChannelData(1)
        : left;
      const normalized = normalizeTrackPeak([left, right], EXPORT_NORMALIZE_PEAK);
      normalizedGain = normalized.scale;
    }
    if (token !== this.exportToken || cancelled()) {
      return { ok: false, error: 'Eksport został anulowany.' };
    }
    return {
      ok: true,
      rendered: { ...rendered, normalizedGain },
    };
  }

  private invalidStartMessage(totalLength: number): string {
    const max = Math.max(0, roundCycle(totalLength - 1e-6));
    return `Cykl startowy musi być liczbą z zakresu 0..${max}.`;
  }

  private hush(): void {
    if (!this.strudel || !this.replReady) {
      return;
    }
    try {
      this.strudel.stopEffectTails();
    } catch (error) {
      console.warn('Nie udało się zatrzymać ogonów efektów', error);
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
