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
    Number.isInteger(totalLength) &&
    totalLength > 0 &&
    Number.isInteger(cycle) &&
    cycle >= 0 &&
    cycle < totalLength
  );
}

export function clampStartCycle(cycle: number, totalLength: number): number {
  if (!Number.isFinite(cycle) || !Number.isFinite(totalLength) || totalLength <= 0) {
    return 0;
  }
  const max = Math.max(0, Math.floor(totalLength) - 1);
  return Math.min(max, Math.max(0, Math.floor(cycle)));
}

export function activeClipIndices(
  clips: ReadonlyArray<PlaybackClipWindow>,
  cycle: number,
): number[] {
  if (!Number.isFinite(cycle)) {
    return [];
  }
  const whole = Math.floor(cycle);
  const active: number[] = [];
  clips.forEach((clip, index) => {
    if (!Number.isFinite(clip.start) || !Number.isFinite(clip.length) || clip.length <= 0) {
      return;
    }
    if (whole >= clip.start && whole < clip.start + clip.length) {
      active.push(index);
    }
  });
  return active;
}
