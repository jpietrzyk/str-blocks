import { describe, expect, it } from 'vitest';
import {
  delayEchoes,
  EFFECT_TAIL_MAX_SECONDS,
  orbitEffectProfile,
  orbitEffectWindows,
  selectEffectHistoryEvents,
} from './effectTail';

describe('effectTail profile', () => {
  it('parsuje delay z jawnym czasem i domyślnymi wartościami superdough', () => {
    const explicit = orbitEffectProfile({ delay: 0.6, delaytime: 0.25, delayfeedback: 0.75 }, 0.5);
    expect(explicit).toMatchObject({
      orbit: 1,
      hasDelay: true,
      delaySeconds: 0.25,
      delayFeedback: 0.75,
      hasRoom: false,
    });

    const defaults = orbitEffectProfile({ delay: 0.4 }, 0.5);
    expect(defaults?.delaySeconds).toBeCloseTo((3 / 16) / 0.5);
    expect(defaults?.delayFeedback).toBeCloseTo(0.5);
  });

  it('parsuje room, roomsize, orbit i clampuje feedback', () => {
    const profile = orbitEffectProfile(
      { room: 0.5, roomsize: 3, orbit: 4, delay: 0.2, delayfeedback: 2 },
      0.5,
    );
    expect(profile).toMatchObject({
      orbit: 4,
      hasDelay: true,
      delayFeedback: 0.98,
      hasRoom: true,
      reverbSeconds: 4.5,
    });
  });

  it('dla custom IR używa konserwatywnego capa i zwraca null bez wysyłek', () => {
    expect(orbitEffectProfile({ room: 0.5, ir: 'plate', roomsize: 1 }, 0.5)?.reverbSeconds).toBe(
      EFFECT_TAIL_MAX_SECONDS,
    );
    expect(orbitEffectProfile({ room: 0, delay: 0, roomsize: 4 }, 0.5)).toBeNull();
    expect(orbitEffectProfile({ delay: 0.5, delayfeedback: 0 }, 0.5)).toBeNull();
    expect(orbitEffectProfile({ room: 0.5 }, 0)).toBeNull();
  });
});

describe('delayEchoes', () => {
  it('liczy echo do progu i obsługuje skrajne wartości', () => {
    expect(delayEchoes(0)).toBe(0);
    expect(delayEchoes(0.5)).toBe(10);
    expect(delayEchoes(0.98)).toBe(342);
    expect(delayEchoes(-1)).toBe(0);
    expect(delayEchoes(5)).toBe(delayEchoes(0.98));
    expect(delayEchoes(0.5, 0.25)).toBe(2);
    expect(delayEchoes(0.5, 2)).toBe(10);
  });
});

describe('orbitEffectWindows', () => {
  it('wyznacza okna delay i reverb oraz clampuje historię do zera', () => {
    const profiles = [
      orbitEffectProfile({ delay: 0.5, delaytime: 0.5, delayfeedback: 0.5 }, 1)!,
      orbitEffectProfile({ room: 0.5, roomsize: 2 }, 1)!,
    ];

    const windows = orbitEffectWindows(profiles, 3, 1);
    expect(windows).toEqual([
      {
        orbit: 1,
        historyStartCycle: 0,
        historySeconds: 5,
        tailSeconds: 5.5,
      },
    ]);

    const later = orbitEffectWindows(profiles, 20, 1);
    expect(later[0]?.historyStartCycle).toBe(15);
  });

  it('wydziela orbity, bierze maksimum horyzontu i respektuje cap', () => {
    const profiles = [
      orbitEffectProfile({ delay: 0.5, delaytime: 0.5, delayfeedback: 0.5, orbit: 2 }, 1)!,
      orbitEffectProfile({ room: 0.5, roomsize: 4, orbit: 2 }, 1)!,
      orbitEffectProfile({ room: 0.5, roomsize: 100, orbit: 1 }, 1)!,
      orbitEffectProfile({ delay: 0, room: 0, orbit: 3 }, 1),
    ].filter((profile) => profile !== null);

    const windows = orbitEffectWindows(profiles, 20, 1);
    expect(windows.map((window) => window.orbit)).toEqual([1, 2]);
    expect(windows[0]).toMatchObject({
      historyStartCycle: 4,
      historySeconds: EFFECT_TAIL_MAX_SECONDS,
      tailSeconds: EFFECT_TAIL_MAX_SECONDS,
    });
    expect(windows[1]).toMatchObject({
      historyStartCycle: 14,
      historySeconds: 6,
      tailSeconds: 6,
    });
  });

  it('bez efektów i dla złych danych zwraca pustą listę', () => {
    expect(orbitEffectWindows([], 10, 0.5)).toEqual([]);
    expect(orbitEffectWindows([], 10, 0)).toEqual([]);
    expect(orbitEffectWindows([], Number.NaN, 0.5)).toEqual([]);
  });
});

describe('selectEffectHistoryEvents', () => {
  const events = [
    { at: 0, durationCycles: 2, id: 'past' },
    { at: 1.5, durationCycles: 1, id: 'active' },
    { at: 2, durationCycles: 1, id: 'at-seek' },
    { at: 3, durationCycles: 1, id: 'future' },
  ];

  it('wybiera zdarzenia sprzed S, które wchodzą w okno historii', () => {
    expect(selectEffectHistoryEvents(events, 1, 2).map((event) => event.id)).toEqual([
      'past',
      'active',
    ]);
    expect(selectEffectHistoryEvents(events, 0, 2).map((event) => event.id)).toEqual([
      'past',
      'active',
    ]);
    expect(selectEffectHistoryEvents(events, 2, 2)).toEqual([]);
    expect(selectEffectHistoryEvents(events, 3, 2)).toEqual([]);
  });

  it('pomija uszkodzone zdarzenia i sortuje po onsetcie', () => {
    const noisy = [
      { at: 1, durationCycles: 1, id: 'b' },
      { at: 0.5, durationCycles: 1, id: 'a' },
      { at: 0, durationCycles: 0, id: 'zero' },
      { at: Number.NaN, durationCycles: 1, id: 'nan' },
    ];
    expect(selectEffectHistoryEvents(noisy, 0, 2).map((event) => event.id)).toEqual(['a', 'b']);
  });
});
