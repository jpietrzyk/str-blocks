export interface StrudelInitOptions {
  onEvalError?: (error: unknown) => void;
  beforeStart?: () => Promise<unknown> | unknown;
  beforeEval?: (context: { code: string }) => Promise<unknown> | unknown;
  prebake?: () => Promise<unknown>;
  audioContext?: AudioContext;
  [key: string]: unknown;
}

export interface StrudelRuntime {
  initAudioOnFirstClick(): Promise<unknown>;
  initStrudel(options?: StrudelInitOptions): Promise<unknown>;
  evaluate(code: string, autoplay?: boolean): Promise<unknown>;
  hush(): void;
}

export type PlayResult = { ok: true } | { ok: false; error: string };

export interface PlayOptions {
  bpm?: number;
}
