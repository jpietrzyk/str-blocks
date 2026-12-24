import { describe, expect, it } from 'vitest';
import {
  BUFFER_GRANULAR_DENSITY_MAX,
  BUFFER_GRANULAR_GRAIN_MS_MAX,
  bufferCacheKey,
  bufferCycleToSeconds,
  bufferSecondsToCycle,
  clampBufferCycle,
  extrapolateBufferCycle,
  foldTailIntoLoop,
  normalizeBufferPeak,
  normalizeBufferTransform,
  resolveBufferRenderPlan,
} from './bufferPlayback';

describe('resolveBufferRenderPlan', () => {
  it('planuje cały track i wycinek z pre-rollem oraz ogonem', () => {
    expect(resolveBufferRenderPlan({ fromCycle: 0, toCycle: 8 }, 8, 0.5)).toMatchObject({
      ok: true,
      renderStartCycle: 0,
      plan: {
        sourceSeconds: 16,
        prerollSeconds: 0,
        tailSeconds: 16,
        offlineSeconds: 32,
      },
    });
    const result = resolveBufferRenderPlan({ fromCycle: 8, toCycle: 12 }, 12, 0.5);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.renderStartCycle).toBe(0);
      expect(result.plan.sourceSeconds).toBe(8);
      expect(result.plan.prerollSeconds).toBe(16);
      expect(result.plan.offlineSeconds).toBe(40);
    }
  });

  it('odrzuca błędne zakresy, tempo i zbyt długi bufor', () => {
    expect(resolveBufferRenderPlan({ fromCycle: 2, toCycle: 2 }, 8, 0.5).ok).toBe(false);
    expect(resolveBufferRenderPlan({ fromCycle: 3, toCycle: 2 }, 8, 0.5).ok).toBe(false);
    expect(resolveBufferRenderPlan({ fromCycle: -1, toCycle: 2 }, 8, 0.5).ok).toBe(false);
    expect(resolveBufferRenderPlan({ fromCycle: 1.5, toCycle: 2 }, 8, 0.5).ok).toBe(true);
    expect(resolveBufferRenderPlan({ fromCycle: 0, toCycle: 8.5 }, 8, 0.5).ok).toBe(false);
    expect(resolveBufferRenderPlan({ fromCycle: Number.NaN, toCycle: 2 }, 8, 0.5).ok).toBe(false);
    expect(resolveBufferRenderPlan({ fromCycle: 0, toCycle: 9 }, 8, 0.5).ok).toBe(false);
    expect(resolveBufferRenderPlan({ fromCycle: 0, toCycle: 8 }, 8, 0).ok).toBe(false);
    expect(resolveBufferRenderPlan({ fromCycle: 0, toCycle: 65 }, 128, 0.5).ok).toBe(false);
  });
});

describe('normalizeBufferTransform', () => {
  it('przycina parametry zależnie od trybu i naprawia śmieci', () => {
    expect(normalizeBufferTransform({ mode: 'tape', rate: 9 })).toMatchObject({
      mode: 'tape',
      rate: 2,
      reverse: false,
    });
    expect(normalizeBufferTransform({ mode: 'stretch', rate: 0.1, grainMs: 999, density: 99 })).toMatchObject({
      mode: 'stretch',
      rate: 0.5,
      grainMs: 60,
      density: 4,
    });
    expect(
      normalizeBufferTransform({ mode: 'granular', rate: 0.1, grainMs: 999, density: 99 }),
    ).toMatchObject({
      mode: 'granular',
      rate: 0.5,
      grainMs: 120,
      density: BUFFER_GRANULAR_DENSITY_MAX,
    });
    expect(normalizeBufferTransform({ mode: 'granular', grainMs: 1, density: 1 })).toMatchObject({
      grainMs: 20,
      density: 2,
    });
    expect(normalizeBufferTransform({ mode: 'granular', grainMs: 500 })).toMatchObject({
      grainMs: BUFFER_GRANULAR_GRAIN_MS_MAX,
    });
    expect(normalizeBufferTransform(null)).toEqual({
      mode: 'tape',
      rate: 1,
      reverse: false,
      grainMs: 60,
      density: 4,
    });
  });
});

describe('mapowanie cykl-sekundy i pozycja', () => {
  const range = { fromCycle: 4, toCycle: 8 };

  it('mapuje liniowo i przycina prawą granicę', () => {
    expect(bufferCycleToSeconds(4, range, 0.5)).toBe(0);
    expect(bufferCycleToSeconds(6, range, 0.5)).toBe(4);
    expect(bufferCycleToSeconds(8, range, 0.5)).toBeLessThan(8);
    expect(bufferSecondsToCycle(2, range, 0.5)).toBe(5);
    expect(clampBufferCycle(9, range)).toBeLessThan(8);
    expect(clampBufferCycle(-1, range)).toBe(4);
  });

  it('ekstrapoluje pozycję w obie strony i zawija pętlę', () => {
    const base = { sourceSeconds: 1, atMs: 1000, rate: 1, reverse: false, playing: true };
    expect(extrapolateBufferCycle(base, 2000, 0.5, range)).toBeCloseTo(5);
    expect(extrapolateBufferCycle({ ...base, reverse: true }, 2000, 0.5, range)).toBeCloseTo(4);
    expect(extrapolateBufferCycle({ ...base, sourceSeconds: 7.5 }, 2000, 0.5, range)).toBeCloseTo(4.25);
    expect(extrapolateBufferCycle({ ...base, playing: false }, 9000, 0.5, range)).toBeCloseTo(4.5);
    expect(extrapolateBufferCycle(null, 9000, 0.5, range)).toBe(4);
  });
});

describe('operacje na buforach', () => {
  it('zwija ogon modulo długość pętli i wycisza koniec', () => {
    const loop = [new Float32Array([1, 2, 3, 4])];
    const tail = [new Float32Array([10, 10, 10, 10, 10, 10])];
    foldTailIntoLoop(loop, tail, 4, 2);
    expect(Array.from(loop[0])).toEqual([16, 12, 13, 14]);
  });

  it('normalizuje szczyt tylko gdy przekracza cel', () => {
    const channels = [new Float32Array([0.5, -2]), new Float32Array([1, 0])];
    expect(normalizeBufferPeak(channels, 0.98)).toEqual({ peak: 2, scale: 0.49 });
    expect(Math.max(...Array.from(channels[0]).map(Math.abs))).toBeCloseTo(0.98);
    const quiet = [new Float32Array([0.1, -0.2])];
    expect(normalizeBufferPeak(quiet).peak).toBeCloseTo(0.2);
    expect(normalizeBufferPeak(quiet).scale).toBe(1);
  });

  it('buduje klucz cache z sygnatury, tempa, zakresu i sample rate', () => {
    expect(bufferCacheKey('sig', 30, { fromCycle: 0, toCycle: 8 }, 48000)).toBe(
      'sig|30|0-8|48000',
    );
  });
});
