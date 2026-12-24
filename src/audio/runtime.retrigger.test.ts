import { beforeAll, describe, expect, it } from 'vitest';
import { miniAllStrings } from '@strudel/mini';
import { s } from '@strudel/core';
import { RETRIGGER_FADE_IN_SECONDS } from '../domain/retrigger';
import { strudelRuntime } from './runtime';
import type { PatternEvent, PreparedEventSlice } from './types';

interface Queryable {
  queryArc(begin: number, end: number): Array<{
    whole?: { begin: { valueOf(): number }; end: { valueOf(): number } };
    part: { begin: { valueOf(): number }; end: { valueOf(): number } };
    value: Record<string, unknown>;
    hasOnset(): boolean;
  }>;
}

beforeAll(() => {
  miniAllStrings();
});

function fakeHandle(value: Record<string, unknown>) {
  return {
    value,
    ensureObjectValue() {
      void 0;
    },
  };
}

describe('runtime queryEvents', () => {
  it('zwraca aktywne zdarzenia bez onsetu wraz z pełnym whole', () => {
    const timeline = strudelRuntime.timelinePattern(
      [{ start: 0, length: 4, patterns: [s('bd').slow(4)] }],
      4,
    );

    const active = strudelRuntime.queryEvents(timeline, 2, 2, 0.5);
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ at: 0, durationCycles: 4 });
    expect(active[0]?.handle).toBeDefined();
  });

  it('zwraca zakończone zdarzenia w oknie wstecz, żeby można było znaleźć ogony', () => {
    const timeline = strudelRuntime.timelinePattern(
      [
        { start: 0, length: 2, patterns: [s('bd').slow(2)] },
        { start: 2, length: 2, patterns: [] },
      ],
      4,
    );

    const events = strudelRuntime.queryEvents(timeline, 1.5, 2.5, 0.5);
    expect(events.map((event) => event.at)).toEqual([0]);
  });

  it('bezpiecznie obsługuje zły zakres i wzorzec', () => {
    expect(strudelRuntime.queryEvents(null, 0, 1, 0.5)).toEqual([]);
    expect(strudelRuntime.queryEvents({}, 0, 1, 0.5)).toEqual([]);
    expect(strudelRuntime.queryEvents({}, 0, 1, 0)).toEqual([]);
    expect(strudelRuntime.queryEvents({}, 1, 0, 0.5)).toEqual([]);
  });
});

describe('runtime prepareEventSlice', () => {
  it('przygotowuje środek długiego syntezatora z pozostałym gate i przybliżoną obwiednią', async () => {
    const event: PatternEvent = {
      at: 0,
      durationCycles: 4,
      handle: fakeHandle({ s: 'sine', attack: 1, decay: 1, sustain: 0.5, release: 2 }),
    };

    const slice = await strudelRuntime.prepareEventSlice(event, {
      cps: 0.5,
      atCycle: 2,
    });

    expect(slice).not.toBeNull();
    expect(slice?.event).toBe(event);
    expect(slice?.holdCycles).toBeCloseTo(2);
    expect(slice?.audibleEndCycles).toBeCloseTo(5);
    expect(slice?.value.attack).toBe(RETRIGGER_FADE_IN_SECONDS);
    expect(slice?.value.decay).toBe(0.001);
    expect(slice?.value.sustain).toBe(1);
    expect(slice?.value.release).toBe(2);
    expect(slice?.value.gain).toBeCloseTo(0.8 * 0.5);
  });

  it('przygotowuje sam ogon syntezatora po zakończeniu gate', async () => {
    const event: PatternEvent = {
      at: 0,
      durationCycles: 4,
      handle: fakeHandle({ s: 'sine', attack: 1, decay: 1, sustain: 0.5, release: 2 }),
    };

    const slice = await strudelRuntime.prepareEventSlice(event, {
      cps: 0.5,
      atCycle: 4.5,
    });

    expect(slice).not.toBeNull();
    expect(slice?.holdCycles).toBeCloseTo(0.5);
    expect(slice?.value.release).toBe(RETRIGGER_FADE_IN_SECONDS);
    expect(slice?.value.gain).toBeCloseTo(0.8 * 0.25);
    expect(slice?.audibleEndCycles).toBeCloseTo(5);
  });

  it('pomija pozycję po końcu zdarzenia i uszkodzone dane', async () => {
    const event: PatternEvent = {
      at: 0,
      durationCycles: 4,
      handle: fakeHandle({ s: 'sine', release: 1 }),
    };

    expect(await strudelRuntime.prepareEventSlice(event, { cps: 0.5, atCycle: 6 })).toBeNull();
    expect(
      await strudelRuntime.prepareEventSlice({ at: 0, durationCycles: 0, handle: null }, {
        cps: 0.5,
        atCycle: 0,
      }),
    ).toBeNull();
    expect(
      await strudelRuntime.prepareEventSlice(event, { cps: 0, atCycle: 0 }),
    ).toBeNull();
  });
});

describe('runtime timelinePattern z catch-up', () => {
  it('dokłada jednorazowe hapy tylko przy surowym cyklu 0', () => {
    const catchUp: PreparedEventSlice[] = [
      {
        event: { at: 0, durationCycles: 2, handle: 'a' },
        value: { s: 'sd', catchUp: true },
        holdCycles: 1.5,
        audibleEndCycles: 2.5,
      },
    ];
    const timeline = strudelRuntime.timelinePattern(
      [{ start: 0, length: 4, patterns: [s('bd').slow(4)] }],
      4,
      2,
      catchUp,
    );
    const query = timeline as Queryable;

    const first = query.queryArc(0, 0.05);
    const catchUps = first.filter((hap) => hap.value.catchUp === true);
    expect(catchUps).toHaveLength(1);
    expect(catchUps[0]?.hasOnset()).toBe(true);
    expect(Number(catchUps[0]?.whole?.begin.valueOf())).toBe(0);
    expect(Number(catchUps[0]?.whole?.end.valueOf())).toBe(1.5);
    expect(Number(catchUps[0]?.part.begin.valueOf())).toBe(0);
    expect(Number(catchUps[0]?.part.end.valueOf())).toBeCloseTo(0.05);

    expect(query.queryArc(0.5, 1.5).filter((hap) => hap.value.catchUp === true)).toEqual([]);
    expect(query.queryArc(2, 2.5).filter((hap) => hap.value.catchUp === true)).toEqual([]);
    expect(query.queryArc(8, 8.5).filter((hap) => hap.value.catchUp === true)).toEqual([]);
  });

  it('nie psuje bazowego patternu i jego pętli', () => {
    const timeline = strudelRuntime.timelinePattern(
      [{ start: 0, length: 4, patterns: [s('bd').slow(4)] }],
      4,
      2,
      [
        {
          event: { at: 0, durationCycles: 2, handle: 'a' },
          value: { s: 'sd', catchUp: true },
          holdCycles: 1.5,
          audibleEndCycles: 2.5,
        },
      ],
    );
    const query = timeline as Queryable;

    const onsets = query
      .queryArc(0, 8)
      .filter((hap) => hap.hasOnset())
      .map((hap) => [Number(hap.whole?.begin.valueOf()), hap.value.s]);
    expect(onsets).toEqual([
      [2, 'bd'],
      [6, 'bd'],
      [0, 'sd'],
    ]);
  });
});
