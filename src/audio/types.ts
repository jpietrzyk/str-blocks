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

export interface StrudelRuntime {
  initAudioOnFirstClick(): Promise<unknown>;
  initStrudel(options?: StrudelInitOptions): Promise<unknown>;
  evaluate(code: string, autoplay?: boolean): Promise<unknown>;
  evaluatePattern(code: string): Promise<unknown>;
  timelinePattern(clips: PatternClip[], totalLength: number, startCycle?: number): unknown;
  playPattern(pattern: unknown): Promise<unknown>;
  currentCycle(): number | null;
  hush(): void;
}

export type PlayResult = { ok: true } | { ok: false; error: string };

export interface PlayOptions {
  cpm?: number;
}

export interface PlayTrackOptions {
  startCycle?: number;
}
