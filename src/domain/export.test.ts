import { describe, expect, it } from 'vitest';
import {
  EXPORT_MAX_SECONDS,
  EXPORT_NORMALIZE_PEAK,
  exportFileName,
  measureTrackPeak,
  normalizeTrackPeak,
  resolveExportPlan,
  trimTailSilence,
} from './export';

describe('resolveExportPlan', () => {
  it('planuje cały track i wycinek z pre-rollem oraz ogonem', () => {
    expect(resolveExportPlan({ fromCycle: 0, toCycle: 8 }, 8, 0.5, true)).toMatchObject({
      ok: true,
      plan: {
        sourceSeconds: 16,
        prerollSeconds: 0,
        tailSeconds: 16,
        offlineSeconds: 32,
        renderStartCycle: 0,
      },
    });
    const excerpt = resolveExportPlan({ fromCycle: 8, toCycle: 12 }, 12, 0.5, false);
    expect(excerpt.ok).toBe(true);
    if (excerpt.ok) {
      expect(excerpt.plan.sourceSeconds).toBe(8);
      expect(excerpt.plan.prerollSeconds).toBe(16);
      expect(excerpt.plan.tailSeconds).toBe(0);
      expect(excerpt.plan.offlineSeconds).toBe(24);
      expect(excerpt.plan.renderStartCycle).toBe(0);
    }
    const nearStart = resolveExportPlan({ fromCycle: 1, toCycle: 2 }, 5, 0.5, false);
    expect(nearStart.ok).toBe(true);
    if (nearStart.ok) {
      expect(nearStart.plan.prerollSeconds).toBe(2);
      expect(nearStart.plan.renderStartCycle).toBe(0);
    }
  });

  it('obsługuje ułamkowe pozycje i waliduje zakres, tempo i limity', () => {
    const fractional = resolveExportPlan({ fromCycle: 0.5, toCycle: 2.25 }, 4.5, 0.5, false);
    expect(fractional.ok).toBe(true);
    if (fractional.ok) {
      expect(fractional.plan.sourceSeconds).toBe(3.5);
      expect(fractional.plan.renderStartCycle).toBe(0);
    }
    expect(resolveExportPlan({ fromCycle: 2, toCycle: 2 }, 8, 0.5, false).ok).toBe(false);
    expect(resolveExportPlan({ fromCycle: 3, toCycle: 2 }, 8, 0.5, false).ok).toBe(false);
    expect(resolveExportPlan({ fromCycle: -1, toCycle: 2 }, 8, 0.5, false).ok).toBe(false);
    expect(resolveExportPlan({ fromCycle: 0, toCycle: 8.5 }, 8, 0.5, false).ok).toBe(false);
    expect(resolveExportPlan({ fromCycle: 0, toCycle: 8 }, 8, 0, false).ok).toBe(false);
    expect(resolveExportPlan({ fromCycle: 0, toCycle: 8 }, 8, 0.5, true).ok).toBe(true);
    const tooLong = resolveExportPlan(
      { fromCycle: 0, toCycle: (EXPORT_MAX_SECONDS + 16) * 0.5 },
      (EXPORT_MAX_SECONDS + 16) * 0.5,
      0.5,
      true,
    );
    expect(tooLong.ok).toBe(false);
  });
});

describe('normalizacja, cisza i nazwa pliku WAV', () => {
  it('mierzy i normalizuje szczyt wszystkich kanałów, a ciszę zostawia bez zmian', () => {
    const left = Float32Array.from([0.25, -0.5]);
    const right = Float32Array.from([0.1, 0.2]);
    expect(measureTrackPeak([left, right])).toBe(0.5);
    const result = normalizeTrackPeak([left, right], EXPORT_NORMALIZE_PEAK);
    expect(result.peak).toBe(0.5);
    expect(result.scale).toBeCloseTo(EXPORT_NORMALIZE_PEAK / 0.5);
    expect(measureTrackPeak([left, right])).toBeCloseTo(EXPORT_NORMALIZE_PEAK);

    const silence = [new Float32Array(4), new Float32Array(4)];
    expect(normalizeTrackPeak(silence)).toEqual({ peak: 0, scale: 1 });
  });

  it('przycina końcową ciszę i generuje bezpieczną nazwę pliku', () => {
    const left = Float32Array.from([0, 0.2, 0, 0, 0]);
    const right = Float32Array.from([0, 0, 0, 0, 0]);
    expect(trimTailSilence([left, right], 0.01)).toBe(2);
    expect(trimTailSilence([new Float32Array(3)], 0.01)).toBe(0);

    expect(exportFileName('My Set/01', { fromCycle: 0.5, toCycle: 4 })).toBe('My-Set-01-0.5-4.wav');
    expect(exportFileName('  ', { fromCycle: 0, toCycle: 2 })).toBe('track-0-2.wav');
  });
});
