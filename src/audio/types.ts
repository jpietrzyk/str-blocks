import type { OrbitEffectProfile } from '../domain/effectTail';
import type {
  BufferPlaybackAnchor,
  BufferRenderRange,
  BufferTransform,
} from '../domain/bufferPlayback';
import type { ExportRange } from '../domain/export';
import type { EffectiveMix, MixOverrides } from '../domain/mix';

export interface StrudelInitOptions {
  onEvalError?: (error: unknown) => void;
  beforeStart?: () => Promise<unknown> | unknown;
  beforeEval?: (context: { code: string }) => Promise<unknown> | unknown;
  prebake?: () => Promise<unknown>;
  audioContext?: AudioContext;
  [key: string]: unknown;
}

export interface PatternClipBlock {
  id: string;
  pattern: unknown;
  offset: number;
  overrides: MixOverrides;
}

export interface PatternClip {
  start: number;
  length: number;
  offset?: number;
  overrides?: MixOverrides;
  blocks?: PatternClipBlock[];
  /** Starszy format bez metadanych per blok; nadal obsługiwany przez runtime. */
  patterns?: unknown[];
}

export interface ScrubEvent {
  at: number;
  durationCycles: number;
  handle: unknown;
}

export interface PatternEvent {
  at: number;
  durationCycles: number;
  handle: unknown;
}

export interface RetriggerOptions {
  cps: number;
  atCycle: number;
  leadSeconds?: number;
  drySends?: boolean;
}

export interface PreparedEventSlice {
  event: PatternEvent;
  value: Record<string, unknown>;
  holdCycles: number;
  audibleEndCycles: number;
}

export interface TrackMixSnapshot {
  masterGain: number;
  occurrences: Record<string, EffectiveMix>;
}

export interface EffectTailRenderOptions {
  cps: number;
  atCycle: number;
  isCancelled?: () => boolean;
}

export interface PreparedEffectTail {
  orbit: number;
  buffer: AudioBuffer;
  tailSeconds: number;
  holdCycles: number;
  audibleEndCycles: number;
  profile: OrbitEffectProfile;
}


export interface BufferRenderOptions {
  cps: number;
  fromCycle: number;
  toCycle: number;
  masterGain?: number;
  isCancelled?: () => boolean;
}

export interface RenderedTimelineBuffer {
  buffer: AudioBuffer;
  sampleRate: number;
  range: BufferRenderRange;
  cps: number;
  sourceSeconds: number;
  peak: number;
  renderMs: number;
}

export interface ExportRenderOptions {
  cps: number;
  fromCycle: number;
  toCycle: number;
  includeTail: boolean;
  masterGain: number;
  isCancelled?: () => boolean;
}

export interface RenderedTrackExport {
  buffer: AudioBuffer;
  sampleRate: number;
  range: ExportRange;
  cps: number;
  sourceSeconds: number;
  tailSeconds: number;
  peak: number;
  normalizedGain: number;
  renderMs: number;
}

export interface BufferPlaybackOptions {
  startCycle: number;
  transform: BufferTransform;
}

export interface BufferPlaybackConfig {
  range?: BufferRenderRange;
  transform: BufferTransform;
}

export interface StrudelRuntime {
  initAudioOnFirstClick(): Promise<unknown>;
  initStrudel(options?: StrudelInitOptions): Promise<unknown>;
  evaluate(code: string, autoplay?: boolean): Promise<unknown>;
  evaluatePattern(code: string): Promise<unknown>;
  timelinePattern(
    clips: PatternClip[],
    totalLength: number,
    startCycle?: number,
    catchUp?: PreparedEventSlice[],
    effectTails?: PreparedEffectTail[],
  ): unknown;
  playPattern(pattern: unknown): Promise<unknown>;
  setTrackMix(snapshot: TrackMixSnapshot): void;
  currentCycle(): number | null;
  hush(): void;
  queryScrubEvents(
    pattern: unknown,
    fromCycle: number,
    toCycle: number,
    cps: number,
  ): ScrubEvent[];
  queryEvents(
    pattern: unknown,
    fromCycle: number,
    toCycle: number,
    cps: number,
  ): PatternEvent[];
  prepareEventSlice(
    event: PatternEvent,
    options: RetriggerOptions,
  ): Promise<PreparedEventSlice | null>;
  playEventSlice(slice: PreparedEventSlice, options: RetriggerOptions): Promise<unknown>;
  renderEffectTails(
    pattern: unknown,
    options: EffectTailRenderOptions,
  ): Promise<PreparedEffectTail[]>;
  resetOrbitEffects(profiles?: readonly OrbitEffectProfile[]): void;
  stopEffectTails(): void;
  renderTimelineBuffer(
    pattern: unknown,
    options: BufferRenderOptions,
  ): Promise<RenderedTimelineBuffer | null>;
  renderTimelineExport(
    pattern: unknown,
    options: ExportRenderOptions,
  ): Promise<RenderedTrackExport | null>;
  startBufferPlayback(
    buffer: RenderedTimelineBuffer,
    options: BufferPlaybackOptions,
  ): Promise<unknown>;
  updateBufferPlayback(transform: BufferTransform): void;
  seekBufferPlayback(cycle: number): void;
  stopBufferPlayback(): void;
  getBufferPlaybackPosition(): BufferPlaybackAnchor | null;
  bufferSampleRate(): number;
  beginScrubBus(): number;
  stopScrubSlice(): void;
  endScrubBus(): void;
}

export type PlayResult = { ok: true } | { ok: false; error: string };

export interface PlayOptions {
  cpm?: number;
}

export interface PlayTrackOptions {
  startCycle?: number;
  buffer?: BufferPlaybackConfig;
}
