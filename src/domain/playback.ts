import { CYCLE_EPSILON, isValidCycleNumber, maxStartCycle, roundCycle } from './cycles';

export interface PlaybackClipWindow {
  start: number;
  length: number;
}

export interface PlaybackPosition {
  cycle: number;
  totalLength: number;
}

export function normalizeCycle(cycle: number, totalLength: number): number {
  if (!Number.isFinite(cycle) || !Number.isFinite(totalLength) || totalLength <= 0) {
    return 0;
  }
  const wrapped = ((cycle % totalLength) + totalLength) % totalLength;
  return wrapped === 0 ? 0 : wrapped;
}

export function timelinePosition(
  startCycle: number,
  schedulerCycle: number,
  totalLength: number,
): number {
  return normalizeCycle(normalizeCycle(startCycle, totalLength) + schedulerCycle, totalLength);
}

export function isValidStartCycle(cycle: number, totalLength: number): boolean {
  return (
    isValidCycleNumber(totalLength, { allowZero: false }) &&
    isValidCycleNumber(cycle, { allowZero: true }) &&
    roundCycle(cycle) < roundCycle(totalLength) - CYCLE_EPSILON
  );
}

export function clampStartCycle(cycle: number, totalLength: number): number {
  if (!Number.isFinite(cycle) || !Number.isFinite(totalLength) || totalLength <= 0) {
    return 0;
  }
  const max = maxStartCycle(totalLength);
  return roundCycle(Math.min(max, Math.max(0, cycle)));
}

export function activeClipIndices(
  clips: ReadonlyArray<PlaybackClipWindow>,
  cycle: number,
): number[] {
  if (!Number.isFinite(cycle)) {
    return [];
  }
  const active: number[] = [];
  clips.forEach((clip, index) => {
    if (!Number.isFinite(clip.start) || !Number.isFinite(clip.length) || clip.length <= 0) {
      return;
    }
    const start = clip.start;
    const stop = clip.start + clip.length;
    if (cycle >= start - CYCLE_EPSILON && cycle < stop - CYCLE_EPSILON) {
      active.push(index);
    }
  });
  return active;
}
