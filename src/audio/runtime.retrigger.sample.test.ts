import { beforeAll, describe, expect, it, vi } from 'vitest';
import { miniAllStrings } from '@strudel/mini';
import type { PatternEvent } from './types';

const { getSoundMock, getSampleBufferMock } = vi.hoisted(() => ({
  getSoundMock: vi.fn(),
  getSampleBufferMock: vi.fn(),
}));

vi.mock('@strudel/webaudio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@strudel/webaudio')>();
  return {
    ...actual,
    getSound: getSoundMock,
    getSampleBuffer: getSampleBufferMock,
  };
});

const { strudelRuntime } = await import('./runtime');
const { RETRIGGER_FADE_IN_SECONDS } = await import('../domain/retrigger');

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

function setupSample(sampleDuration = 4, playbackRate = 1) {
  getSoundMock.mockReturnValue({ data: { type: 'sample', samples: ['sample-url'] } });
  getSampleBufferMock.mockResolvedValue({
    buffer: { duration: sampleDuration },
    playbackRate,
  });
}

describe('runtime prepareEventSlice — sample', () => {
  it('wylicza begin z upływu czasu i zachowuje naturalne odtwarzanie sampla', async () => {
    setupSample(4, 1);
    const event: PatternEvent = {
      at: 0,
      durationCycles: 2,
      handle: fakeHandle({ s: 'loop', speed: 1 }),
    };

    const slice = await strudelRuntime.prepareEventSlice(event, {
      cps: 0.5,
      atCycle: 1,
    });

    expect(slice).not.toBeNull();
    expect(slice?.value.s).toBe('loop');
    expect(slice?.value.begin).toBeCloseTo(0.5);
    expect(slice?.value.release).toBeUndefined();
    expect(slice?.value.attack).toBe(RETRIGGER_FADE_IN_SECONDS);
    expect(slice?.holdCycles).toBeCloseTo(1);
    expect(slice?.audibleEndCycles).toBeCloseTo((4 + 0.01) * 0.5);
  });

  it('przelicza offset przez playbackRate oraz unit c', async () => {
    setupSample(4, 2);
    const event: PatternEvent = {
      at: 0,
      durationCycles: 2,
      handle: fakeHandle({ s: 'loop', speed: 2, transpose: 0 }),
    };

    const slice = await strudelRuntime.prepareEventSlice(event, {
      cps: 0.5,
      atCycle: 0.5,
    });

    expect(slice?.value.begin).toBeCloseTo(0.5);
  });

  it('przygotowuje ogon release od pozycji w samplu', async () => {
    setupSample(8, 1);
    const event: PatternEvent = {
      at: 0,
      durationCycles: 2,
      handle: fakeHandle({ s: 'loop', release: 2 }),
    };

    const slice = await strudelRuntime.prepareEventSlice(event, {
      cps: 0.5,
      atCycle: 2.5,
    });

    expect(slice).not.toBeNull();
    expect(slice?.value.begin).toBeCloseTo(5 / 8);
    expect(slice?.value.release).toBe(RETRIGGER_FADE_IN_SECONDS);
    expect(slice?.value.gain).toBeCloseTo(0.8 * 0.5);
    expect(slice?.holdCycles).toBeCloseTo(0.5);
  });

  it('pozwala odtworzyć naturalny ogon sampla po zakończeniu gate', async () => {
    setupSample(10, 1);
    const event: PatternEvent = {
      at: 0,
      durationCycles: 2,
      handle: fakeHandle({ s: 'loop' }),
    };

    const slice = await strudelRuntime.prepareEventSlice(event, {
      cps: 0.5,
      atCycle: 3,
    });

    expect(slice).not.toBeNull();
    expect(slice?.value.begin).toBeCloseTo(0.6);
    expect(slice?.holdCycles).toBeCloseTo(2);
    expect(slice?.audibleEndCycles).toBeCloseTo(10.01 * 0.5);
  });

  it('zawija pozycję w pętli i pomija koniec sampla bez pętli', async () => {
    setupSample(4, 1);
    const loopEvent: PatternEvent = {
      at: 0,
      durationCycles: 4,
      handle: fakeHandle({ s: 'loop', loop: true }),
    };
    const looped = await strudelRuntime.prepareEventSlice(loopEvent, {
      cps: 0.5,
      atCycle: 2,
    });
    expect(looped?.value.begin).toBeCloseTo(0);

    const oneShotEvent: PatternEvent = {
      at: 0,
      durationCycles: 4,
      handle: fakeHandle({ s: 'loop' }),
    };
    expect(
      await strudelRuntime.prepareEventSlice(oneShotEvent, {
        cps: 0.5,
        atCycle: 2.1,
      }),
    ).toBeNull();
  });
});
