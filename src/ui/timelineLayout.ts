import { isValidCycleNumber, TRACK_GRID_FINE_STEP } from '../domain/cycles';
import type { TrackSectionDraft } from './trackDraft';
import { parseLengthInput, parseStartInput } from './trackDraft';

export const TIMELINE_PX_PER_CYCLE = 40;
export const TIMELINE_LANE_HEIGHT = 48;
export const TIMELINE_RULER_HEIGHT = 28;

export interface TimelineClip {
  index: number;
  section: TrackSectionDraft;
  start: number;
  length: number;
  lane: number;
  invalid: boolean;
}

export function assignTimelineLanes(sections: TrackSectionDraft[]): TimelineClip[] {
  const clips: TimelineClip[] = sections.map((section, index) => {
    const rawStart = parseStartInput(section.startText);
    const rawLength = parseLengthInput(section.lengthText);
    const validStart = rawStart !== undefined && isValidCycleNumber(rawStart, { allowZero: true });
    const validLength =
      rawLength !== undefined &&
      isValidCycleNumber(rawLength, { allowZero: false }) &&
      rawLength >= TRACK_GRID_FINE_STEP - 1e-9;
    const start = rawStart !== undefined && Number.isFinite(rawStart) && rawStart > 0 ? rawStart : 0;
    const length = rawLength !== undefined && Number.isFinite(rawLength) && rawLength > 0 ? rawLength : 0;
    return { index, section, start, length, lane: 0, invalid: !validStart || !validLength };
  });

  const sorted = [...clips].sort((a, b) => a.start - b.start || a.index - b.index);
  const laneEnds: number[] = [];
  for (const clip of sorted) {
    let lane = laneEnds.findIndex((end) => end <= clip.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(0);
    }
    clip.lane = lane;
    laneEnds[lane] = clip.start + clip.length;
  }
  return sorted;
}
