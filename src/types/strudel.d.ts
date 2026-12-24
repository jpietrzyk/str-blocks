declare module '@strudel/core' {
  export interface FractionLike {
    valueOf(): number;
    div(value: number | string | FractionLike): FractionLike;
    mul(value: number | string | FractionLike): FractionLike;
    add(value: number | string | FractionLike): FractionLike;
    sub(value: number | string | FractionLike): FractionLike;
    lte(other: FractionLike): boolean;
    lt(other: FractionLike): boolean;
    gt(other: FractionLike): boolean;
    gte(other: FractionLike): boolean;
    equals(other: FractionLike): boolean;
  }
  export interface TimeSpanLike {
    begin: FractionLike;
    end: FractionLike;
  }
  export class TimeSpan {
    constructor(begin: number | string | FractionLike, end: number | string | FractionLike);
    begin: FractionLike;
    end: FractionLike;
  }
  export class Hap implements HapLike {
    constructor(whole: unknown, part: unknown, value: unknown, context?: Record<string, unknown>);
    whole: HapLike['whole'];
    part: HapLike['part'];
    duration: number | FractionLike;
    value: Record<string, unknown>;
    context?: Record<string, unknown>;
    hasOnset(): boolean;
    ensureObjectValue(): void;
  }
  export interface HapLike {
    whole: {
      begin: { valueOf(): number };
      end: { valueOf(): number };
    };
    part: {
      begin: { valueOf(): number };
      end: { valueOf(): number };
    };
    duration: number | FractionLike;
    value: Record<string, unknown>;
    context?: Record<string, unknown>;
    hasOnset(): boolean;
    ensureObjectValue(): void;
  }
  export interface QueryState {
    span: TimeSpanLike;
    controls: Record<string, unknown>;
  }
  export interface PatternLike {
    compress(begin: unknown, end: unknown): PatternLike;
    slow(factor: number): PatternLike;
    early(offset: unknown): PatternLike;
    restartJoin(): PatternLike;
    queryArc(begin: number, end: number, options?: Record<string, unknown>): HapLike[];
    query(state: QueryState): HapLike[];
    _steps?: unknown;
  }
  export class Pattern implements PatternLike {
    constructor(query: (state: QueryState) => HapLike[], steps?: unknown);
    compress(begin: unknown, end: unknown): PatternLike;
    slow(factor: number): PatternLike;
    early(offset: unknown): PatternLike;
    restartJoin(): PatternLike;
    queryArc(begin: number, end: number, options?: Record<string, unknown>): HapLike[];
    query(state: QueryState): HapLike[];
    _steps?: unknown;
  }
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
  export function Fraction(value: number | string | FractionLike): FractionLike;
  export function stack(...patterns: unknown[]): PatternLike;
  export function setTime(getTime: () => number): void;
  export function setClockTime(getTime: () => number): void;
}

declare module '@strudel/webaudio' {
  export interface AudioOrbitLike {
    output: GainNode;
    summingNode?: GainNode;
    disconnect(): void;
  }

  export interface AudioControllerLike {
    nodes: Record<number, AudioOrbitLike>;
    buses?: Record<number, unknown>;
    getOrbit(orbit: number, channels?: number[]): AudioOrbitLike;
    duck?(targetOrbits: unknown, t: number, onsettime?: number, attacktime?: number, depth?: number): void;
    getBus?(busNum: number): unknown;
  }

  export const DEFAULT_MAX_POLYPHONY: number;
  export function setMaxPolyphony(polyphony: number): void;
  export function onceEnded(node: AudioScheduledSourceNode, callback: () => void): void;
  export function setAudioContext(context: AudioContext | OfflineAudioContext): BaseAudioContext;
  export function setSuperdoughAudioController(
    controller: AudioControllerLike,
  ): AudioControllerLike;
  export function getAudioContext(): AudioContext;
  export function getSuperdoughAudioController(): AudioControllerLike;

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
  export function getAudioContext(): AudioContext;
  export function superdough(
    value: Record<string, unknown>,
    time: number,
    hapDuration: number,
    cps?: number,
    cycle?: number,
  ): Promise<unknown>;
  export function registerSound(
    key: string,
    onTrigger: (
      time: number,
      value: Record<string, unknown>,
      onEnded: () => void,
      cps?: number,
    ) => unknown | Promise<unknown>,
    data?: Record<string, unknown>,
  ): void;
  export function getSound(soundName: string): {
    onTrigger?: (...args: unknown[]) => unknown;
    data?: Record<string, unknown>;
  } | undefined;
  export function getDefaultValue(key: string): unknown;
  export function getParamADSR(
    param: AudioParam,
    attack: number,
    decay: number,
    sustain: number,
    release: number,
    min: number,
    max: number,
    begin: number,
    end: number,
    curve?: 'linear' | 'exponential',
  ): void;
  export function getADSRValues(
    params: readonly [unknown, unknown, unknown, unknown],
    curve?: 'linear' | 'exponential',
    defaultValues?: readonly [number, number, number, number],
  ): [number, number, number, number];
  export function getSampleBuffer(
    hapValue: Record<string, unknown>,
    bank: unknown,
    resolveUrl?: unknown,
  ): Promise<{ buffer: AudioBuffer; playbackRate: number }>;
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
  export function getFontBufferSource(
    font: string,
    value: Record<string, unknown>,
    audioContext: AudioContext,
  ): Promise<AudioBufferSourceNode>;
}
