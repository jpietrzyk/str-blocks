import { afterEach, describe, expect, it, vi } from 'vitest';
import { strudelRuntime } from './runtime';

describe('runtime historii ogonów efektów', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('bez OfflineAudioContext zwraca pustą historię zamiast błędu', async () => {
    vi.stubGlobal('OfflineAudioContext', undefined);
    const pattern = { queryArc: () => [] };

    await expect(
      strudelRuntime.renderEffectTails(pattern, { cps: 0.5, atCycle: 4 }),
    ).resolves.toEqual([]);
    await expect(
      strudelRuntime.renderEffectTails(pattern, { cps: 0.5, atCycle: 0 }),
    ).resolves.toEqual([]);
  });

  it('stopEffectTails jest bezpieczne przed inicjalizacją audio', () => {
    expect(() => strudelRuntime.stopEffectTails()).not.toThrow();
  });
});
