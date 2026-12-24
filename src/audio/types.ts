import type { OrbitEffectProfile } from '../domain/effectTail';

export interface StrudelInitOptions {
  onEvalError?: (error: unknown) => void;
  beforeStart?: () => Promise<unknown> | unknown;
  beforeEval?: (context: { code: string }) => Promise<unknown> | unknown;
  prebake?: () => Promise<unknown>;
  audioContext?: AudioContext;
  [key: string]: unknown;
}

export interface PatternClip {
  start: number;
  length: number;
  patterns: unknown[];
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
}
