import {
  BUFFER_GRANULAR_DENSITY_DEFAULT,
  BUFFER_GRANULAR_DENSITY_MAX,
  BUFFER_GRANULAR_DENSITY_MIN,
  BUFFER_GRANULAR_GRAIN_MS_DEFAULT,
  BUFFER_GRANULAR_GRAIN_MS_MAX,
  BUFFER_GRANULAR_GRAIN_MS_MIN,
  normalizeBufferTransform,
  resolveBufferRenderPlan,
  type BufferRenderRange,
  type BufferTransform,
} from '../domain/bufferPlayback';

export interface BufferPlaybackUiState {
  enabled: boolean;
  scope: 'whole' | 'excerpt';
  fromText: string;
  toText: string;
  transform: BufferTransform;
}

export type BufferRangeResolution =
  | { ok: true; range: BufferRenderRange }
  | { ok: false; error: string };

export function createDefaultBufferState(): BufferPlaybackUiState {
  return {
    enabled: false,
    scope: 'whole',
    fromText: '0',
    toText: '',
    transform: normalizeBufferTransform({ mode: 'tape', rate: 1 }),
  };
}

export function parseBufferCycleText(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : undefined;
}

export function resolveBufferUiRange(
  state: Pick<BufferPlaybackUiState, 'scope' | 'fromText' | 'toText'>,
  totalLength: number,
  cpm: number,
): BufferRangeResolution {
  if (!(totalLength >= 1) || !Number.isFinite(cpm) || cpm <= 0) {
    return { ok: false, error: 'Track nie ma poprawnego tempa lub długości.' };
  }
  if (state.scope === 'whole') {
    return { ok: true, range: { fromCycle: 0, toCycle: Math.floor(totalLength) } };
  }
  const fromCycle = parseBufferCycleText(state.fromText);
  const toCycle = parseBufferCycleText(state.toText);
  if (fromCycle === undefined || toCycle === undefined) {
    return {
      ok: false,
      error: `Podaj całkowite cykle: od 0 do ${totalLength - 1} i do w zakresie 1..${totalLength}.`,
    };
  }
  const resolved = resolveBufferRenderPlan(
    { fromCycle, toCycle },
    Math.floor(totalLength),
    cpm / 60,
  );
  if (!resolved.ok) {
    return resolved;
  }
  return { ok: true, range: { fromCycle, toCycle } };
}

export function clampCycleToBuffer(cycle: number, range: BufferRenderRange): number {
  if (!Number.isFinite(cycle)) {
    return range.fromCycle;
  }
  const max = Math.max(range.fromCycle, range.toCycle - 1);
  return Math.min(max, Math.max(range.fromCycle, Math.floor(cycle)));
}

export function bufferTransformSummary(transform: BufferTransform): string {
  const direction = transform.reverse ? 'wstecz' : 'w przód';
  const rate = `${transform.rate.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}×`;
  const label =
    transform.mode === 'tape'
      ? 'taśma'
      : transform.mode === 'stretch'
        ? 'time-stretch'
        : 'granulacja';
  return `${label} ${rate} ${direction}`;
}

export const BUFFER_GRAIN_LIMITS = {
  min: BUFFER_GRANULAR_GRAIN_MS_MIN,
  max: BUFFER_GRANULAR_GRAIN_MS_MAX,
  default: BUFFER_GRANULAR_GRAIN_MS_DEFAULT,
} as const;

export const BUFFER_DENSITY_LIMITS = {
  min: BUFFER_GRANULAR_DENSITY_MIN,
  max: BUFFER_GRANULAR_DENSITY_MAX,
  default: BUFFER_GRANULAR_DENSITY_DEFAULT,
} as const;
