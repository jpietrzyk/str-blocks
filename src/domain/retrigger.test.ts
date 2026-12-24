import { describe, expect, it } from 'vitest';
import {
  envelopeLevelAt,
  eventPhase,
  samplePlaybackRate,
  samplePositionAt,
  sampleSliceSeconds,
  selectCatchUpEvents,
  selectLatestEventAt,
  selectScrubTarget,
  sliceStateAt,
  type AudibleEvent,
} from './retrigger';

const longEvent: AudibleEvent = { onset: 0, gateEnd: 4, audibleEnd: 6 };

describe('retrigger — faza i wycinek zdarzenia', () => {
  it('rozróżnia upcoming, active, tail i past na granicach', () => {
    expect(eventPhase(longEvent, -1)).toBe('upcoming');
    expect(eventPhase(longEvent, 0)).toBe('active');
    expect(eventPhase(longEvent, 2)).toBe('active');
    expect(eventPhase(longEvent, 4)).toBe('tail');
    expect(eventPhase(longEvent, 5.999)).toBe('tail');
    expect(eventPhase(longEvent, 6)).toBe('past');
    expect(eventPhase(longEvent, Number.NaN)).toBe('past');
  });

  it('liczy pozostały gate i ogon', () => {
    expect(sliceStateAt(longEvent, 1.5)).toEqual({
      phase: 'active',
      elapsedCycles: 1.5,
      remainingGateCycles: 2.5,
      remainingTailCycles: 2,
      remainingCycles: 4.5,
    });
    expect(sliceStateAt(longEvent, 5)).toEqual({
      phase: 'tail',
      elapsedCycles: 5,
      remainingGateCycles: 0,
      remainingTailCycles: 1,
      remainingCycles: 1,
    });
    expect(sliceStateAt(longEvent, 0)).toEqual({
      phase: 'active',
      elapsedCycles: 0,
      remainingGateCycles: 4,
      remainingTailCycles: 2,
      remainingCycles: 6,
    });
    expect(sliceStateAt(longEvent, 4)).toEqual({
      phase: 'tail',
      elapsedCycles: 4,
      remainingGateCycles: 0,
      remainingTailCycles: 2,
      remainingCycles: 2,
    });
    expect(sliceStateAt(longEvent, 4 + 1e-12)).toMatchObject({ phase: 'tail' });
    expect(sliceStateAt(longEvent, 6)).toBeNull();
    expect(sliceStateAt(longEvent, -0.1)).toBeNull();
  });

  it('wybiera do dogrania tylko zdarzenia rozpoczęte przed pozycją i słyszalne po niej', () => {
    const events: AudibleEvent[] = [
      { onset: 0, gateEnd: 2, audibleEnd: 3 },
      { onset: 0, gateEnd: 4, audibleEnd: 6 },
      { onset: 2, gateEnd: 4, audibleEnd: 4.5 },
      { onset: 2, gateEnd: 2.5, audibleEnd: 2.5 },
    ];

    expect(selectCatchUpEvents(events, 2)).toEqual([
      { onset: 0, gateEnd: 2, audibleEnd: 3 },
      { onset: 0, gateEnd: 4, audibleEnd: 6 },
    ]);
    expect(selectCatchUpEvents(events, 0)).toEqual([]);
    expect(selectCatchUpEvents(events, 3)).toEqual([
      { onset: 0, gateEnd: 4, audibleEnd: 6 },
      { onset: 2, gateEnd: 4, audibleEnd: 4.5 },
    ]);
    expect(selectCatchUpEvents(events, 6)).toEqual([]);
    expect(selectCatchUpEvents(events, Number.NaN)).toEqual([]);
  });

  it('wybiera najpóźniejszy aktywny onset i cel scrubu w przód oraz w tył', () => {
    const events: AudibleEvent[] = [
      { onset: 0, gateEnd: 2, audibleEnd: 3 },
      { onset: 0.5, gateEnd: 2.5, audibleEnd: 4 },
      { onset: 3, gateEnd: 3.5, audibleEnd: 3.8 },
    ];

    expect(selectLatestEventAt(events, 2.2)).toEqual(events[1]);
    expect(selectLatestEventAt(events, 3.2)).toEqual(events[2]);
    expect(selectLatestEventAt(events, 4.1)).toBeNull();

    expect(selectScrubTarget(events, 1, 2.2)).toEqual({
      event: events[1],
      position: 2.2,
      mode: 'inside',
    });
    expect(selectScrubTarget(events, 2.2, 1)).toEqual({
      event: events[1],
      position: 1,
      mode: 'inside',
    });
    expect(selectScrubTarget(events, 0, 3.1)).toEqual({
      event: events[2],
      position: 3.1,
      mode: 'inside',
    });
    expect(selectScrubTarget(events, 1, 3.7)).toEqual({
      event: events[2],
      position: 3.7,
      mode: 'inside',
    });
    expect(selectScrubTarget(events, 3.7, 1)).toEqual({
      event: events[1],
      position: 1,
      mode: 'inside',
    });

    const shortEvents: AudibleEvent[] = [
      { onset: 0, gateEnd: 0.5, audibleEnd: 0.5 },
      { onset: 3, gateEnd: 3.5, audibleEnd: 3.5 },
    ];
    expect(selectScrubTarget(shortEvents, 1, 3.7)).toEqual({
      event: shortEvents[1],
      position: 3,
      mode: 'onset',
    });
    expect(selectScrubTarget(shortEvents, 3.7, 0)).toEqual({
      event: shortEvents[0],
      position: 0,
      mode: 'inside',
    });
    expect(selectScrubTarget(shortEvents, 3.7, 3.7)).toBeNull();
  });
});

describe('retrigger — pozycja w samplu', () => {
  it('przelicza playbackRate z speed, transpose i unit', () => {
    expect(samplePlaybackRate({ speed: 1, transpose: 0, bufferDuration: 2 })).toBe(1);
    expect(samplePlaybackRate({ speed: -2, transpose: 12, bufferDuration: 2 })).toBe(4);
    expect(samplePlaybackRate({ speed: 1, transpose: 0, unit: 'c', bufferDuration: 2 })).toBe(2);
    expect(samplePlaybackRate({ speed: 0, bufferDuration: 2 })).toBe(1e-9);
  });

  it('przesuwa begin liniowo i wykrywa koniec sampla', () => {
    expect(
      samplePositionAt({
        bufferDuration: 2,
        elapsedSeconds: 0.5,
        playbackRate: 2,
        begin: 0.25,
        end: 1,
      }),
    ).toEqual({ begin: 0.75, ended: false });
    expect(
      samplePositionAt({
        bufferDuration: 2,
        elapsedSeconds: 3,
        playbackRate: 2,
        begin: 0,
        end: 0.5,
      }),
    ).toEqual({ begin: 0.5, ended: true });
    expect(
      samplePositionAt({
        bufferDuration: 2,
        elapsedSeconds: 1.5,
        playbackRate: 2,
        begin: 0,
        end: 0.5,
      }),
    ).toEqual({ begin: 0.5, ended: true });
  });

  it('zachowuje pętlę i zawija pozycję w obszarze loop', () => {
    expect(
      samplePositionAt({
        bufferDuration: 4,
        elapsedSeconds: 3,
        playbackRate: 1,
        begin: 0,
        end: 1,
        loop: true,
        loopBegin: 0.25,
        loopEnd: 0.75,
      }),
    ).toEqual({ begin: 0.25, ended: false });

    expect(
      samplePositionAt({
        bufferDuration: 2,
        elapsedSeconds: 1,
        playbackRate: 1,
        begin: 0.5,
        end: 1,
        loop: true,
        loopBegin: 0.25,
        loopEnd: 0.75,
      }),
    ).toEqual({ begin: 0.5, ended: false });
  });

  it('obsługuje zły zakres i liczy długość wycinka', () => {
    expect(
      samplePositionAt({ bufferDuration: 0, elapsedSeconds: 1, playbackRate: 1 }),
    ).toBeNull();
    expect(
      samplePositionAt({ bufferDuration: 2, elapsedSeconds: -1, playbackRate: 1 }),
    ).toBeNull();
    expect(
      sampleSliceSeconds({ bufferDuration: 2, playbackRate: 2, begin: 0.25, end: 0.75 }),
    ).toBe(0.5);
    expect(
      sampleSliceSeconds({ bufferDuration: 2, playbackRate: 2, begin: 0.75, end: 0.25 }),
    ).toBe(0);
  });
});

describe('retrigger — obwiednia', () => {
  const env = {
    attack: 1,
    decay: 1,
    sustain: 0.5,
    release: 2,
    gateSeconds: 3,
  };

  it('liczy poziom w ataku, decay, sustain i release', () => {
    expect(envelopeLevelAt(env, 0)).toBe(0);
    expect(envelopeLevelAt(env, 0.5)).toBe(0.5);
    expect(envelopeLevelAt(env, 1)).toBe(1);
    expect(envelopeLevelAt(env, 1.5)).toBe(0.75);
    expect(envelopeLevelAt(env, 2.5)).toBe(0.5);
    expect(envelopeLevelAt(env, 3)).toBe(0.5);
    expect(envelopeLevelAt(env, 4)).toBe(0.25);
    expect(envelopeLevelAt(env, 5)).toBe(0);
    expect(envelopeLevelAt(env, 6)).toBe(0);
  });
});
