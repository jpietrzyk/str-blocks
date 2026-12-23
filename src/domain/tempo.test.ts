import { describe, expect, it } from 'vitest';
import { bpmToCpm, cpmToBpm, cpmToCps, formatTempo, isValidTempo } from './tempo';

describe('tempo helpers', () => {
  it('przelicza CPM i BPM w 4/4', () => {
    expect(cpmToBpm(32)).toBe(128);
    expect(bpmToCpm(132)).toBe(33);
    expect(cpmToCps(30)).toBe(0.5);
  });

  it('formatuje i waliduje tempo', () => {
    expect(formatTempo(133.32)).toBe('133.32');
    expect(isValidTempo(1)).toBe(true);
    expect(isValidTempo(0)).toBe(false);
    expect(isValidTempo(-1)).toBe(false);
    expect(isValidTempo(Number.NaN)).toBe(false);
    expect(isValidTempo(undefined)).toBe(false);
  });
});
