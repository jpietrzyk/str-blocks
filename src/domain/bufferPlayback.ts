import { CYCLE_EPSILON, isValidCycleNumber, roundCycle } from './cycles';

export const BUFFER_RENDER_MAX_SECONDS = 120;
export const BUFFER_RENDER_PREROLL_SECONDS = 16;
export const BUFFER_RENDER_TAIL_SECONDS = 16;
export const BUFFER_RENDER_MAX_EVENTS = 2048;
export const BUFFER_CACHE_MAX_ENTRIES = 2;
export const BUFFER_CACHE_MAX_BYTES = 96 * 1024 * 1024;
export const BUFFER_PEAK_TARGET = 0.98;
export const BUFFER_RATE_MIN = 0.25;
export const BUFFER_RATE_MAX = 2;
export const BUFFER_STRETCH_RATE_MIN = 0.5;
export const BUFFER_STRETCH_GRAIN_MS = 60;
export const BUFFER_STRETCH_OVERLAP = 4;
export const BUFFER_GRANULAR_GRAIN_MS_MIN = 20;
export const BUFFER_GRANULAR_GRAIN_MS_MAX = 120;
export const BUFFER_GRANULAR_GRAIN_MS_DEFAULT = 60;
export const BUFFER_GRANULAR_DENSITY_MIN = 2;
export const BUFFER_GRANULAR_DENSITY_MAX = 8;
export const BUFFER_GRANULAR_DENSITY_DEFAULT = 4;

const EPSILON = 1e-9;

export type BufferTransformMode = 'tape' | 'stretch' | 'granular';

export interface BufferRenderRange {
  fromCycle: number;
  toCycle: number;
}

export interface BufferTransform {
  mode: BufferTransformMode;
  rate: number;
  reverse: boolean;
  grainMs: number;
  density: number;
}

export interface BufferPlaybackAnchor {
  sourceSeconds: number;
  atMs: number;
  rate: number;
  reverse: boolean;
  playing: boolean;
}

export interface BufferRenderPlan {
  range: BufferRenderRange;
  sourceSeconds: number;
  prerollCycles: number;
  prerollSeconds: number;
  tailSeconds: number;
  offlineSeconds: number;
}

export type BufferRenderPlanResult =
  | {
      ok: true;
      plan: BufferRenderPlan;
      renderStartCycle: number;
    }
  | { ok: false; error: string };

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

export function resolveBufferRenderPlan(
  range: BufferRenderRange,
  totalLength: number,
  cps: number,
): BufferRenderPlanResult {
  if (!isValidCycleNumber(totalLength, { allowZero: false })) {
    return { ok: false, error: 'Track nie ma poprawnej długości.' };
  }
  if (!Number.isFinite(cps) || cps <= 0) {
    return { ok: false, error: 'Tempo tracka musi być dodatnie.' };
  }
  if (
    !range ||
    !isValidCycleNumber(range.fromCycle, { allowZero: true }) ||
    !isValidCycleNumber(range.toCycle, { allowZero: true }) ||
    roundCycle(range.fromCycle) < 0 ||
    roundCycle(range.toCycle) > roundCycle(totalLength) + CYCLE_EPSILON ||
    roundCycle(range.toCycle) <= roundCycle(range.fromCycle)
  ) {
    return {
      ok: false,
      error: `Zakres bufora musi spełniać 0 ≤ od < do ≤ ${roundCycle(totalLength)}.`,
    };
  }
  range = { fromCycle: roundCycle(range.fromCycle), toCycle: roundCycle(range.toCycle) };
  const sourceSeconds = (range.toCycle - range.fromCycle) / cps;
  if (!(sourceSeconds > 0) || sourceSeconds > BUFFER_RENDER_MAX_SECONDS + EPSILON) {
    return {
      ok: false,
      error: `Bufor może obejmować najwyżej ${BUFFER_RENDER_MAX_SECONDS} s (${Math.floor(
        BUFFER_RENDER_MAX_SECONDS * cps,
      )} cykli przy obecnym tempie). Wybierz krótszy wycinek.`,
    };
  }
  const prerollSeconds = range.fromCycle > 0 ? BUFFER_RENDER_PREROLL_SECONDS : 0;
  const prerollCycles = Math.ceil(prerollSeconds * cps);
  const renderStartCycle = Math.max(0, roundCycle(range.fromCycle - prerollCycles));
  const actualPrerollSeconds = (range.fromCycle - renderStartCycle) / cps;
  const plan: BufferRenderPlan = {
    range: { fromCycle: range.fromCycle, toCycle: range.toCycle },
    sourceSeconds,
    prerollCycles,
    prerollSeconds: actualPrerollSeconds,
    tailSeconds: BUFFER_RENDER_TAIL_SECONDS,
    offlineSeconds: actualPrerollSeconds + sourceSeconds + BUFFER_RENDER_TAIL_SECONDS,
  };
  return { ok: true, plan, renderStartCycle };
}

export function normalizeBufferTransform(input: Partial<BufferTransform> | null | undefined): BufferTransform {
  const mode: BufferTransformMode =
    input?.mode === 'stretch' || input?.mode === 'granular' || input?.mode === 'tape'
      ? input.mode
      : 'tape';
  const minRate = mode === 'tape' ? BUFFER_RATE_MIN : BUFFER_STRETCH_RATE_MIN;
  const rate = clamp(finiteNumber(input?.rate, 1), minRate, BUFFER_RATE_MAX);
  const reverse = Boolean(input?.reverse);
  const grainMs =
    mode === 'stretch'
      ? BUFFER_STRETCH_GRAIN_MS
      : clamp(
          finiteNumber(input?.grainMs, BUFFER_GRANULAR_GRAIN_MS_DEFAULT),
          BUFFER_GRANULAR_GRAIN_MS_MIN,
          BUFFER_GRANULAR_GRAIN_MS_MAX,
        );
  const rawDensity = finiteNumber(input?.density, BUFFER_GRANULAR_DENSITY_DEFAULT);
  const density =
    mode === 'stretch'
      ? BUFFER_STRETCH_OVERLAP
      : clamp(Math.round(rawDensity), BUFFER_GRANULAR_DENSITY_MIN, BUFFER_GRANULAR_DENSITY_MAX);
  return { mode, rate, reverse, grainMs, density };
}

export function bufferCycleToSeconds(
  cycle: number,
  range: BufferRenderRange,
  cps: number,
): number {
  if (!Number.isFinite(cycle) || !Number.isFinite(cps) || cps <= 0) {
    return 0;
  }
  const seconds = (cycle - range.fromCycle) / cps;
  const length = Math.max(0, (range.toCycle - range.fromCycle) / cps);
  if (!(length > 0)) {
    return 0;
  }
  return clamp(seconds, 0, Math.max(0, length - EPSILON));
}

export function bufferSecondsToCycle(
  seconds: number,
  range: BufferRenderRange,
  cps: number,
): number {
  if (!Number.isFinite(seconds) || !Number.isFinite(cps) || cps <= 0) {
    return range.fromCycle;
  }
  return clamp(seconds * cps + range.fromCycle, range.fromCycle, range.toCycle);
}

export function clampBufferCycle(cycle: number, range: BufferRenderRange): number {
  if (!Number.isFinite(cycle)) {
    return range.fromCycle;
  }
  return clamp(cycle, range.fromCycle, Math.max(range.fromCycle, range.toCycle - EPSILON));
}

export function bufferCacheKey(
  signature: string,
  cpm: number,
  range: BufferRenderRange,
  sampleRate: number,
): string {
  return `${signature}|${cpm}|${range.fromCycle}-${range.toCycle}|${sampleRate}`;
}

export function foldTailIntoLoop(
  loop: readonly Float32Array[],
  tail: readonly Float32Array[],
  loopSamples: number,
  fadeOutSamples = 0,
): void {
  if (!(loopSamples > 0) || loop.length === 0) {
    return;
  }
  const channels = Math.min(loop.length, tail.length);
  for (let channel = 0; channel < channels; channel += 1) {
    const target = loop[channel];
    const source = tail[channel];
    const tailLength = source.length;
    for (let i = 0; i < tailLength; i += 1) {
      let gain = 1;
      if (fadeOutSamples > 0 && i >= tailLength - fadeOutSamples) {
        gain = Math.max(0, (tailLength - 1 - i) / fadeOutSamples);
      }
      target[i % loopSamples] += source[i] * gain;
    }
  }
}

export function normalizeBufferPeak(
  channels: readonly Float32Array[],
  targetPeak = BUFFER_PEAK_TARGET,
): { peak: number; scale: number } {
  let peak = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i += 1) {
      const value = Math.abs(channel[i]);
      if (value > peak) {
        peak = value;
      }
    }
  }
  if (!(peak > targetPeak) || !(peak > 0) || !Number.isFinite(peak)) {
    return { peak, scale: 1 };
  }
  const scale = targetPeak / peak;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i += 1) {
      channel[i] *= scale;
    }
  }
  return { peak, scale };
}

export function extrapolateBufferCycle(
  anchor: BufferPlaybackAnchor | null,
  nowMs: number,
  cps: number,
  range: BufferRenderRange,
): number {
  if (!anchor || !Number.isFinite(cps) || cps <= 0) {
    return range.fromCycle;
  }
  const length = (range.toCycle - range.fromCycle) / cps;
  if (!(length > 0)) {
    return range.fromCycle;
  }
  let sourceSeconds = finiteNumber(anchor.sourceSeconds, 0);
  if (anchor.playing) {
    const elapsedSeconds = Math.max(0, (nowMs - anchor.atMs) / 1000);
    const rate = clamp(finiteNumber(anchor.rate, 1), 0, BUFFER_RATE_MAX);
    const direction = anchor.reverse ? -1 : 1;
    sourceSeconds += elapsedSeconds * rate * direction;
  }
  const wrapped = mod(sourceSeconds, length);
  return clampBufferCycle(range.fromCycle + wrapped * cps, range);
}
