import { CYCLE_EPSILON, isValidCycleNumber, roundCycle } from './cycles';

export const EXPORT_MAX_SECONDS = 300;
export const EXPORT_MAX_EVENTS = 8192;
export const EXPORT_TAIL_SECONDS = 16;
export const EXPORT_PREROLL_SECONDS = 16;
export const EXPORT_FADE_OUT_SECONDS = 0.05;
export const EXPORT_END_FADE_SECONDS = 0.01;
export const EXPORT_SILENCE_THRESHOLD = 1e-4;
export const EXPORT_NORMALIZE_DB = -1;
export const EXPORT_NORMALIZE_PEAK = 10 ** (EXPORT_NORMALIZE_DB / 20);
export const EXPORT_TAIL_KEEP_SECONDS = 0.01;

export interface ExportRange {
  fromCycle: number;
  toCycle: number;
}

export interface ExportOptions {
  range?: ExportRange;
  includeTail: boolean;
  normalize?: boolean;
}

export interface ExportRenderPlan {
  range: ExportRange;
  sourceSeconds: number;
  prerollSeconds: number;
  prerollCycles: number;
  tailSeconds: number;
  offlineSeconds: number;
  renderStartCycle: number;
}

export type ExportPlanResult =
  | { ok: true; plan: ExportRenderPlan }
  | { ok: false; error: string };

export type WavEncoding = 'pcm16' | 'pcm24' | 'float32';

export function resolveExportPlan(
  range: ExportRange,
  totalLength: number,
  cps: number,
  includeTail: boolean,
): ExportPlanResult {
  if (!isValidCycleNumber(totalLength, { allowZero: false })) {
    return { ok: false, error: 'Track nie ma poprawnej długości.' };
  }
  if (!Number.isFinite(cps) || cps <= 0) {
    return { ok: false, error: 'Tempo tracka musi być dodatnie.' };
  }
  if (
    !range ||
    !isValidCycleNumber(range.fromCycle, { allowZero: true }) ||
    !isValidCycleNumber(range.toCycle, { allowZero: true })
  ) {
    return { ok: false, error: 'Zakres eksportu musi mieć skończone cykle.' };
  }
  const fromCycle = roundCycle(range.fromCycle);
  const toCycle = roundCycle(range.toCycle);
  const total = roundCycle(totalLength);
  if (fromCycle < 0 || toCycle <= fromCycle || toCycle > total + CYCLE_EPSILON) {
    return {
      ok: false,
      error: `Zakres eksportu musi spełniać 0 ≤ od < do ≤ ${total}.`,
    };
  }
  const sourceSeconds = (toCycle - fromCycle) / cps;
  const tailSeconds = includeTail ? EXPORT_TAIL_SECONDS : 0;
  if (!(sourceSeconds > 0) || sourceSeconds + tailSeconds > EXPORT_MAX_SECONDS + CYCLE_EPSILON) {
    return {
      ok: false,
      error: `Eksport może obejmować najwyżej ${EXPORT_MAX_SECONDS} s łącznie ze źródłem i ogonem. Wybierz krótszy zakres.`,
    };
  }
  const requestedPreroll = fromCycle > 0 ? EXPORT_PREROLL_SECONDS : 0;
  const renderStartCycle = Math.max(0, roundCycle(fromCycle - requestedPreroll * cps));
  const actualPrerollSeconds = (fromCycle - renderStartCycle) / cps;
  return {
    ok: true,
    plan: {
      range: { fromCycle, toCycle },
      sourceSeconds,
      prerollSeconds: actualPrerollSeconds,
      prerollCycles: requestedPreroll * cps,
      tailSeconds,
      offlineSeconds: actualPrerollSeconds + sourceSeconds + tailSeconds,
      renderStartCycle,
    },
  };
}

export function measureTrackPeak(channels: readonly Float32Array[]): number {
  let peak = 0;
  for (const channel of channels) {
    for (let index = 0; index < channel.length; index += 1) {
      const value = Math.abs(channel[index]);
      if (value > peak) {
        peak = value;
      }
    }
  }
  return Number.isFinite(peak) ? peak : 0;
}

export function normalizeTrackPeak(
  channels: readonly Float32Array[],
  targetPeak = EXPORT_NORMALIZE_PEAK,
): { peak: number; scale: number } {
  const peak = measureTrackPeak(channels);
  if (!(peak > 0) || !(targetPeak > 0)) {
    return { peak, scale: 1 };
  }
  const scale = targetPeak / peak;
  if (!Number.isFinite(scale)) {
    return { peak, scale: 1 };
  }
  for (const channel of channels) {
    for (let index = 0; index < channel.length; index += 1) {
      channel[index] *= scale;
    }
  }
  return { peak, scale };
}

export function trimTailSilence(
  channels: readonly Float32Array[],
  threshold = EXPORT_SILENCE_THRESHOLD,
): number {
  let frames = 0;
  for (const channel of channels) {
    frames = Math.max(frames, channel.length);
  }
  let lastAudible = -1;
  for (let index = frames - 1; index >= 0; index -= 1) {
    let audible = false;
    for (const channel of channels) {
      if (index < channel.length && Math.abs(channel[index]) >= threshold) {
        audible = true;
        break;
      }
    }
    if (audible) {
      lastAudible = index;
      break;
    }
  }
  return lastAudible < 0 ? 0 : lastAudible + 1;
}

function formatCycleForFile(cycle: number): string {
  return roundCycle(cycle).toFixed(6).replace(/0+$/, '').replace(/\.$/, '') || '0';
}

export function exportFileName(trackId: string, range: ExportRange): string {
  const safeId = trackId.trim().replace(/[^A-Za-z0-9_-]+/g, '-') || 'track';
  return `${safeId}-${formatCycleForFile(range.fromCycle)}-${formatCycleForFile(range.toCycle)}.wav`;
}
