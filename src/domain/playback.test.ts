import { describe, expect, it } from 'vitest';
import {
  activeClipIndices,
  clampStartCycle,
  isValidStartCycle,
  normalizeCycle,
  timelinePosition,
} from './playback';

describe('normalizeCycle', () => {
  it('zawija cykl dodatni i ujemny do zakresu pętli', () => {
    expect(normalizeCycle(0, 16)).toBe(0);
    expect(normalizeCycle(16, 16)).toBe(0);
    expect(normalizeCycle(17.5, 16)).toBe(1.5);
    expect(normalizeCycle(-1, 16)).toBe(15);
    expect(normalizeCycle(-16, 16)).toBe(0);
  });

  it('zwraca zero dla niepoprawnej długości lub cyklu', () => {
    expect(normalizeCycle(4, 0)).toBe(0);
    expect(normalizeCycle(Number.NaN, 16)).toBe(0);
    expect(normalizeCycle(4, Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('timelinePosition', () => {
  it('mapuje cykl schedulera na pozycję timeline po seeku i po zawinięciu', () => {
    expect(timelinePosition(4, 0, 16)).toBe(4);
    expect(timelinePosition(4, 3.25, 16)).toBe(7.25);
    expect(timelinePosition(12, 4, 16)).toBe(0);
    expect(timelinePosition(12, 5, 16)).toBe(1);
    expect(timelinePosition(12, 4.5, 16)).toBe(0.5);
  });
});

describe('isValidStartCycle i clampStartCycle', () => {
  it('dopuszcza ułamkowe cykle z zakresu timeline', () => {
    expect(isValidStartCycle(0, 4)).toBe(true);
    expect(isValidStartCycle(3, 4)).toBe(true);
    expect(isValidStartCycle(1.5, 4)).toBe(true);
    expect(isValidStartCycle(3.75, 3.75)).toBe(false);
    expect(isValidStartCycle(4, 4)).toBe(false);
    expect(isValidStartCycle(-1, 4)).toBe(false);
    expect(isValidStartCycle(Number.NaN, 4)).toBe(false);
    expect(isValidStartCycle(0, 0)).toBe(false);
    expect(isValidStartCycle(2, 4.5)).toBe(true);
  });

  it('ogranicza start do poprawnego zakresu', () => {
    expect(clampStartCycle(2, 4)).toBe(2);
    expect(clampStartCycle(4, 4)).toBe(3.999999);
    expect(clampStartCycle(-2, 4)).toBe(0);
    expect(clampStartCycle(2.8, 4)).toBe(2.8);
    expect(clampStartCycle(5.25, 5.5)).toBe(5.25);
    expect(clampStartCycle(5.75, 5.5)).toBe(5.499999);
    expect(clampStartCycle(2, 0)).toBe(0);
  });
});

describe('activeClipIndices', () => {
  const clips = [
    { start: 0, length: 4 },
    { start: 2, length: 4 },
    { start: 4, length: 2 },
    { start: 1, length: 0 },
  ];

  it('zwraca wszystkie klipy obejmujące cykl', () => {
    expect(activeClipIndices(clips, 0)).toEqual([0]);
    expect(activeClipIndices(clips, 1)).toEqual([0]);
    expect(activeClipIndices(clips, 2)).toEqual([0, 1]);
    expect(activeClipIndices(clips, 3)).toEqual([0, 1]);
  });

  it('respektuje półotwarty koniec klipu i część ułamkową cyklu', () => {
    expect(activeClipIndices(clips, 4)).toEqual([1, 2]);
    expect(activeClipIndices(clips, 5.9)).toEqual([1, 2]);
    expect(activeClipIndices(clips, 6)).toEqual([]);
    expect(activeClipIndices(clips, 3.99)).toEqual([0, 1]);
  });

  it('zwraca pustą listę dla niepoprawnego cyklu', () => {
    expect(activeClipIndices(clips, Number.NaN)).toEqual([]);
    expect(activeClipIndices([], 2)).toEqual([]);
  });
});
