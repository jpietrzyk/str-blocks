export const TRACK_CYCLE_PRECISION = 6;
export const TRACK_CYCLE_STEP = 1 / 16;
export const TRACK_GRID_FINE_STEP = 1 / 48;
export const CYCLE_EPSILON = 1e-9;
export const MIN_CYCLE_DURATION = 1e-6;

const CYCLE_SCALE = 10 ** TRACK_CYCLE_PRECISION;

export function roundCycle(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const rounded = Math.round(value * CYCLE_SCALE) / CYCLE_SCALE;
  return rounded === 0 ? 0 : rounded;
}

export function cycleTicks(value: number): number {
  return Math.round(roundCycle(value) * CYCLE_SCALE);
}

export function isValidCycleNumber(
  value: unknown,
  options: { allowZero: boolean } = { allowZero: true },
): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return false;
  }
  const normalized = roundCycle(value);
  return options.allowZero ? normalized >= 0 : normalized > 0;
}

export function cyclesEqual(left: number, right: number): boolean {
  return Math.abs(roundCycle(left) - roundCycle(right)) <= CYCLE_EPSILON;
}

export function snapCycle(
  value: number,
  step: number,
  min = 0,
  max = Number.POSITIVE_INFINITY,
): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  if (!Number.isFinite(step) || step <= 0) {
    step = TRACK_CYCLE_STEP;
  }
  const snapped = Math.round(value / step) * step;
  return roundCycle(Math.min(max, Math.max(min, snapped)));
}

export function maxStartCycle(totalLength: number): number {
  if (!Number.isFinite(totalLength) || totalLength <= 0) {
    return 0;
  }
  return Math.max(0, roundCycle(totalLength - MIN_CYCLE_DURATION));
}
