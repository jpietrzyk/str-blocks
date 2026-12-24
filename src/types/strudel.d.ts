declare module '@strudel/core' {
  export interface PatternLike {
    compress(begin: unknown, end: unknown): PatternLike;
    slow(factor: number): PatternLike;
    early(offset: unknown): PatternLike;
    restartJoin(): PatternLike;
  }
  export const Pattern: { prototype: Record<string, unknown> };
  export const silence: unknown;
  export function isPattern(value: unknown): value is PatternLike;
  export function evalScope(...args: unknown[]): Promise<unknown[]>;
  export function evaluate(
    code: string,
    transpiler?: unknown,
    options?: Record<string, unknown>,
  ): Promise<{ pattern: unknown; meta?: unknown }>;
  export function pure(value: unknown): PatternLike;
  export function s(...args: string[]): PatternLike;
  export function Fraction(value: number | string): { div(value: number | string): unknown };
  export function stack(...patterns: unknown[]): PatternLike;
  export function setTime(getTime: () => number): void;
  export function setClockTime(getTime: () => number): void;
}

declare module '@strudel/webaudio' {
  export interface StrudelRepl {
    evaluate(code: string, autoplay?: boolean, shouldHush?: boolean): Promise<unknown>;
    stop(): void;
    setPattern(pattern: unknown, autostart?: boolean): Promise<unknown>;
    scheduler: {
      started: boolean;
      now(): number;
      getTime(): number;
    };
  }

  export function initAudioOnFirstClick(): Promise<unknown>;
  export function registerSynthSounds(): Promise<unknown>;
  export function registerZZFXSounds(): void;
  export function webaudioRepl(options?: Record<string, unknown>): StrudelRepl;
  export function samples(
    source: string | Record<string, unknown>,
    baseUrl?: string,
    options?: Record<string, unknown>,
  ): Promise<void>;
  export function aliasBank(source: string | Record<string, unknown>): Promise<void>;
}

declare module '@strudel/transpiler' {
  export function transpiler(code: string, options?: Record<string, unknown>): unknown;
}

declare module '@strudel/mini' {
  export function miniAllStrings(): void;
}

declare module '@strudel/tonal' {
  export {};
}

declare module '@strudel/edo' {
  export {};
}

declare module '@strudel/soundfonts' {
  export function registerSoundfonts(): void;
  export function setSoundfontUrl(value: string): void;
}
