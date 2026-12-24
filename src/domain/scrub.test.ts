import { describe, expect, it } from 'vitest';
import {
  clampScrubCycle,
  scrubDirection,
  selectGrabOnset,
  selectScrubOnset,
  snapScrubCycle,
} from './scrub';

describe('scrub', () => {
  it('clampuje kursor do [0, total) i zachowuje ostatni cykl na prawej krawędzi', () => {
    expect(clampScrubCycle(-2, 8)).toBe(0);
    expect(clampScrubCycle(0, 8)).toBe(0);
    expect(clampScrubCycle(3.25, 8)).toBe(3.25);
    const right = clampScrubCycle(8, 8);
    expect(right).toBeLessThan(8);
    expect(Math.floor(right)).toBe(7);
    expect(clampScrubCycle(99, 8)).toBe(right);
    expect(clampScrubCycle(2, 0)).toBe(0);
    expect(clampScrubCycle(Number.NaN, 8)).toBe(0);
  });

  it('zaokrągla pozycję do najbliższego poprawnego cyklu', () => {
    expect(snapScrubCycle(4.4, 12)).toBe(4);
    expect(snapScrubCycle(4.5, 12)).toBe(5);
    expect(snapScrubCycle(11.9, 12)).toBe(11);
    expect(snapScrubCycle(-1, 12)).toBe(0);
    expect(snapScrubCycle(99, 12)).toBe(11);
    expect(snapScrubCycle(1, 0)).toBe(0);
  });

  it('rozpoznaje kierunek ruchu', () => {
    expect(scrubDirection(1, 2)).toBe(1);
    expect(scrubDirection(2, 1)).toBe(-1);
    expect(scrubDirection(2, 2)).toBe(0);
    expect(scrubDirection(Number.NaN, 2)).toBe(0);
  });

  it('wybiera onset najbliższy pozycji docelowej w obu kierunkach', () => {
    const onsets = [{ at: 1 }, { at: 2 }, { at: 2.5 }, { at: 4 }];

    expect(selectScrubOnset(onsets, 0, 3, 1)).toEqual({ at: 2.5 });
    expect(selectScrubOnset(onsets, 1, 2, 1)).toEqual({ at: 2 });
    expect(selectScrubOnset(onsets, 3, 0, -1)).toEqual({ at: 1 });
    expect(selectScrubOnset(onsets, 2.5, 1, -1)).toEqual({ at: 1 });
  });

  it('wlicza pozycję docelową i wyklucza startową', () => {
    const onsets = [{ at: 1 }, { at: 2 }];

    expect(selectScrubOnset(onsets, 1, 2, 1)).toEqual({ at: 2 });
    expect(selectScrubOnset(onsets, 1, 2, -1)).toBeNull();
    expect(selectScrubOnset(onsets, 2, 1, -1)).toEqual({ at: 1 });
    expect(selectScrubOnset(onsets, 2, 1, 1)).toBeNull();
    expect(selectScrubOnset(onsets, 2, 2, 1)).toBeNull();
  });

  it('wybiera zaczepienie z ostatniego pół cyklu bez zawijania', () => {
    const onsets = [{ at: 0 }, { at: 0.5 }, { at: 1.5 }, { at: 3 }];

    expect(selectGrabOnset(onsets, 2, 0.5)).toEqual({ at: 1.5 });
    expect(selectGrabOnset(onsets, 0.2, 0.5)).toEqual({ at: 0 });
    expect(selectGrabOnset(onsets, 3, 0.5)).toEqual({ at: 3 });
    expect(selectGrabOnset(onsets, 2.7, 0.5)).toBeNull();
    expect(selectGrabOnset([], 2, 0.5)).toBeNull();
  });
});
