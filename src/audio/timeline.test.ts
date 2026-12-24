import { beforeAll, describe, expect, it } from 'vitest';
import { miniAllStrings } from '@strudel/mini';
import { s } from '@strudel/core';
import { strudelRuntime } from './runtime';

interface HapLike {
  part: { begin: { valueOf(): number }; end: { valueOf(): number } };
  value: Record<string, unknown>;
}

interface Queryable {
  queryArc(begin: number, end: number): HapLike[];
}

interface TimelineEvent {
  begin: number;
  end: number;
  value: unknown;
}

function events(pattern: unknown, from = 0, to = 12): TimelineEvent[] {
  return (pattern as Queryable)
    .queryArc(from, to)
    .map((hap) => ({
      begin: Number(hap.part.begin.valueOf()),
      end: Number(hap.part.end.valueOf()),
      value: hap.value.s,
    }))
    .sort((a, b) => a.begin - b.begin || a.end - b.end);
}

beforeAll(() => {
  miniAllStrings();
});

describe('timelinePattern', () => {
  it('powtarza wzorzec od fazy 0 na starcie klipu i każdej pętli', () => {
    const pattern = s('bd sd').slow(2);
    const timeline = strudelRuntime.timelinePattern([{ start: 1, length: 4, patterns: [pattern] }], 5);

    expect(events(timeline)).toEqual([
      { begin: 1, end: 2, value: 'bd' },
      { begin: 2, end: 3, value: 'sd' },
      { begin: 3, end: 4, value: 'bd' },
      { begin: 4, end: 5, value: 'sd' },
      { begin: 6, end: 7, value: 'bd' },
      { begin: 7, end: 8, value: 'sd' },
      { begin: 8, end: 9, value: 'bd' },
      { begin: 9, end: 10, value: 'sd' },
      { begin: 11, end: 12, value: 'bd' },
    ]);
  });

  it('nakłada klipy i zachowuje przerwy jako ciszę', () => {
    const timeline = strudelRuntime.timelinePattern(
      [
        { start: 0, length: 3, patterns: [s('a')] },
        { start: 2, length: 3, patterns: [s('b')] },
      ],
      5,
    );

    expect(events(timeline, 0, 10)).toEqual([
      { begin: 0, end: 1, value: 'a' },
      { begin: 1, end: 2, value: 'a' },
      { begin: 2, end: 3, value: 'a' },
      { begin: 2, end: 3, value: 'b' },
      { begin: 3, end: 4, value: 'b' },
      { begin: 4, end: 5, value: 'b' },
      { begin: 5, end: 6, value: 'a' },
      { begin: 6, end: 7, value: 'a' },
      { begin: 7, end: 8, value: 'a' },
      { begin: 7, end: 8, value: 'b' },
      { begin: 8, end: 9, value: 'b' },
      { begin: 9, end: 10, value: 'b' },
    ]);
  });

  it('przycina długie zdarzenie do okna klipu bez przecieku', () => {
    const long = s('bd').slow(4);
    const timeline = strudelRuntime.timelinePattern([{ start: 1, length: 2, patterns: [long] }], 4);

    expect(events(timeline, 0, 9)).toEqual([
      { begin: 1, end: 3, value: 'bd' },
      { begin: 5, end: 7, value: 'bd' },
    ]);
  });

  it('składa pusty klip jako ciszę', () => {
    const timeline = strudelRuntime.timelinePattern(
      [
        { start: 0, length: 2, patterns: [] },
        { start: 2, length: 2, patterns: [s('bd')] },
      ],
      4,
    );

    expect(events(timeline, 0, 4)).toEqual([
      { begin: 2, end: 3, value: 'bd' },
      { begin: 3, end: 4, value: 'bd' },
    ]);
  });

  it('pomija klipy o zerowej długości i odrzuca złą długość timeline', () => {
    const empty = strudelRuntime.timelinePattern(
      [{ start: 0, length: 0, patterns: [s('bd')] }],
      1,
    );
    expect(events(empty, 0, 2)).toEqual([]);
    expect(() => strudelRuntime.timelinePattern([], 0)).toThrow(/Długość timeline/);
  });

  it('start od cyklu zachowuje fazę klipu i zawija pętlę', () => {
    const pattern = s('bd sd').slow(2);
    const timeline = strudelRuntime.timelinePattern(
      [{ start: 1, length: 4, patterns: [pattern] }],
      5,
      2,
    );

    expect(events(timeline, 0, 10)).toEqual([
      { begin: 0, end: 1, value: 'sd' },
      { begin: 1, end: 2, value: 'bd' },
      { begin: 2, end: 3, value: 'sd' },
      { begin: 4, end: 5, value: 'bd' },
      { begin: 5, end: 6, value: 'sd' },
      { begin: 6, end: 7, value: 'bd' },
      { begin: 7, end: 8, value: 'sd' },
      { begin: 9, end: 10, value: 'bd' },
    ]);
  });

  it('start w przerwie nie przesuwa początku klipu', () => {
    const timeline = strudelRuntime.timelinePattern(
      [{ start: 2, length: 2, patterns: [s('bd')] }],
      4,
      1,
    );

    expect(events(timeline, 0, 7)).toEqual([
      { begin: 1, end: 2, value: 'bd' },
      { begin: 2, end: 3, value: 'bd' },
      { begin: 5, end: 6, value: 'bd' },
      { begin: 6, end: 7, value: 'bd' },
    ]);
  });

  it('dokłada syntetyczny ogon efektu tylko w cyklu 0 i nie powtarza go w pętli', () => {
    const buffer = { duration: 1.5 } as AudioBuffer;
    const tail = {
      orbit: 2,
      buffer,
      tailSeconds: 1.5,
      holdCycles: 0.75,
      audibleEndCycles: 2.75,
      profile: {
        orbit: 2,
        hasDelay: false,
        delaySeconds: 0,
        delayFeedback: 0,
        hasRoom: true,
        reverbSeconds: 1.5,
      },
    };
    const timeline = strudelRuntime.timelinePattern(
      [{ start: 0, length: 4, patterns: [s('bd')] }],
      4,
      2,
      undefined,
      [tail],
    );
    const haps = (timeline as Queryable).queryArc(0, 8);
    const tails = haps.filter((hap) => hap.value.s === '__str_blocks_effect_tail');
    expect(tails).toHaveLength(1);
    expect(tails[0]?.part.begin.valueOf()).toBe(0);
    expect(tails[0]?.part.end.valueOf()).toBeCloseTo(0.75);
    expect(tails[0]?.value).toMatchObject({
      orbit: 2,
      room: 0,
      delay: 0,
      postgain: 1,
      gain: 1,
      __effectTailSpec: { buffer },
    });
  });

  it('start z ostatniego cyklu i niepoprawne offsety', () => {
    const timeline = strudelRuntime.timelinePattern(
      [{ start: 1, length: 4, patterns: [s('bd sd').slow(2)] }],
      5,
      4,
    );

    expect(events(timeline, 0, 6)).toEqual([
      { begin: 0, end: 1, value: 'sd' },
      { begin: 2, end: 3, value: 'bd' },
      { begin: 3, end: 4, value: 'sd' },
      { begin: 4, end: 5, value: 'bd' },
      { begin: 5, end: 6, value: 'sd' },
    ]);
    expect(() =>
      strudelRuntime.timelinePattern([{ start: 0, length: 2, patterns: [s('bd')] }], 4, 4),
    ).toThrow(/Cykl startowy/);
    expect(() =>
      strudelRuntime.timelinePattern([{ start: 0, length: 2, patterns: [s('bd')] }], 4, 1.5),
    ).toThrow(/Cykl startowy/);
    expect(() =>
      strudelRuntime.timelinePattern([{ start: 0, length: 2, patterns: [s('bd')] }], 4, -1),
    ).toThrow(/Cykl startowy/);
  });
});
