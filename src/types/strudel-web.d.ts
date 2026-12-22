declare module '@strudel/web' {
  export interface StrudelInitOptions {
    onEvalError?: (error: unknown) => void;
    beforeStart?: () => Promise<unknown> | unknown;
    beforeEval?: (context: { code: string }) => Promise<unknown> | unknown;
    prebake?: () => Promise<unknown>;
    [key: string]: unknown;
  }

  export function initStrudel(options?: StrudelInitOptions): Promise<unknown>;
  export function initAudioOnFirstClick(): Promise<unknown>;
  export function evaluate(code: string, autoplay?: boolean): Promise<unknown>;
  export function hush(): void;
}
