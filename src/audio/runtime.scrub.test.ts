import { beforeAll, describe, expect, it } from 'vitest';
import { miniAllStrings } from '@strudel/mini';
import { s } from '@strudel/core';
import { strudelRuntime } from './runtime';

beforeAll(() => {
  miniAllStrings();
});

describe('runtime queryScrubEvents', () => {
  it('zwraca onsety z domkniętego zakresu, także na pozycji docelowej', () => {
    const pattern = s('bd sd').slow(2);
    const timeline = strudelRuntime.timelinePattern([{ start: 1, length: 4, patterns: [pattern] }], 5);

    expect(strudelRuntime.queryScrubEvents(timeline, 1, 2, 0.5).map((event) => event.at)).toEqual([
      1, 2,
    ]);
    expect(strudelRuntime.queryScrubEvents(timeline, 1.5, 2, 0.5).map((event) => event.at)).toEqual([
      2,
    ]);
    expect(strudelRuntime.queryScrubEvents(timeline, 2.1, 3, 0.5).map((event) => event.at)).toEqual([
      3,
    ]);
  });

  it('zwraca tylko onsety, pomija wybrzmiewające ogony i przerwy', () => {
    const timeline = strudelRuntime.timelinePattern(
      [
        { start: 0, length: 2, patterns: [s('bd').slow(4)] },
        { start: 2, length: 2, patterns: [] },
        { start: 4, length: 2, patterns: [s('sd')] },
      ],
      6,
    );

    expect(strudelRuntime.queryScrubEvents(timeline, 0, 5.5, 0.5).map((event) => event.at)).toEqual([
      0, 4, 5,
    ]);
    expect(strudelRuntime.queryScrubEvents(timeline, 0.5, 3.5, 0.5)).toEqual([]);
  });

  it('zachowuje czas trwania zdarzenia i nie mutuje patternu', () => {
    const timeline = strudelRuntime.timelinePattern(
      [{ start: 0, length: 4, patterns: [s('bd').slow(4)] }],
      4,
    );

    const first = strudelRuntime.queryScrubEvents(timeline, 0, 3.5, 0.5);
    const second = strudelRuntime.queryScrubEvents(timeline, 0, 3.5, 0.5);

    expect(first.map((event) => [event.at, event.durationCycles])).toEqual([[0, 4]]);
    expect(second.map((event) => [event.at, event.durationCycles])).toEqual([[0, 4]]);
    expect(first[0]?.handle).toBeDefined();
  });

  it('bezpiecznie obsługuje pusty lub odwrócony zakres i zły wzorzec', () => {
    const timeline = strudelRuntime.timelinePattern(
      [{ start: 0, length: 2, patterns: [s('bd')] }],
      2,
    );

    expect(strudelRuntime.queryScrubEvents(timeline, 2, 1, 0.5)).toEqual([]);
    expect(strudelRuntime.queryScrubEvents(timeline, 0, 1, 0)).toEqual([]);
    expect(strudelRuntime.queryScrubEvents(null, 0, 1, 0.5)).toEqual([]);
    expect(strudelRuntime.queryScrubEvents({}, 0, 1, 0.5)).toEqual([]);
  });
});
