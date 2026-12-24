export const SCRUB_DRAG_THRESHOLD_PX = 4;
export const SCRUB_GRAB_LOOKBEHIND_CYCLES = 0.5;
export const SCRUB_MIN_TRIGGER_INTERVAL_MS = 38;
export const SCRUB_MAX_PREVIEW_SECONDS = 0.17;
export const SCRUB_MAX_RELEASE_SECONDS = 0.03;
export const SCRUB_LEAD_SECONDS = 0.028;
export const SCRUB_BUS_FADE_MS = 15;

const CYCLE_INSET = 1e-6;

export function clampScrubCycle(cycle: number, totalLength: number): number {
  if (!Number.isFinite(totalLength) || totalLength <= 0) {
    return 0;
  }
  if (!Number.isFinite(cycle) || cycle <= 0) {
    return 0;
  }
  const max = Math.max(0, totalLength - CYCLE_INSET);
  return Math.min(max, cycle);
}

export function snapScrubCycle(cycle: number, totalLength: number): number {
  if (!Number.isFinite(totalLength) || totalLength <= 0) {
    return 0;
  }
  const max = Math.max(0, Math.floor(totalLength) - 1);
  if (!Number.isFinite(cycle)) {
    return 0;
  }
  return Math.min(max, Math.max(0, Math.round(cycle)));
}

export function scrubDirection(from: number, to: number): -1 | 0 | 1 {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) {
    return 0;
  }
  return to > from ? 1 : -1;
}

export function selectScrubOnset<T extends { at: number }>(
  onsets: readonly T[],
  from: number,
  to: number,
  direction: -1 | 1,
): T | null {
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return null;
  }
  let selected: T | null = null;
  for (const onset of onsets) {
    if (!Number.isFinite(onset.at)) {
      continue;
    }
    if (direction > 0) {
      if (onset.at <= from || onset.at > to) {
        continue;
      }
      if (selected === null || onset.at >= selected.at) {
        selected = onset;
      }
    } else {
      if (onset.at >= from || onset.at < to) {
        continue;
      }
      if (selected === null || onset.at <= selected.at) {
        selected = onset;
      }
    }
  }
  return selected;
}

export function selectGrabOnset<T extends { at: number }>(
  onsets: readonly T[],
  cycle: number,
  lookbehind: number,
): T | null {
  if (!Number.isFinite(cycle) || !Number.isFinite(lookbehind) || lookbehind < 0) {
    return null;
  }
  const min = Math.max(0, cycle - lookbehind);
  let selected: T | null = null;
  for (const onset of onsets) {
    if (!Number.isFinite(onset.at)) {
      continue;
    }
    if (onset.at < min || onset.at > cycle) {
      continue;
    }
    if (selected === null || onset.at >= selected.at) {
      selected = onset;
    }
  }
  return selected;
}
