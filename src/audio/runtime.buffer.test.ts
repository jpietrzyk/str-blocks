import { afterEach, describe, expect, it, vi } from 'vitest';
import { strudelRuntime } from './runtime';

describe('runtime bufora', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('bez OfflineAudioContext zwraca null zamiast rzucać wyjątek', async () => {
    vi.stubGlobal('OfflineAudioContext', undefined);
    const pattern = { queryArc: () => [] };
    await expect(
      strudelRuntime.renderTimelineBuffer(pattern, {
        cps: 0.5,
        fromCycle: 0,
        toCycle: 4,
      }),
    ).resolves.toBeNull();
  });

  it('odrzuca niepoprawny zakres i anulowany render', async () => {
    const pattern = { queryArc: () => [] };
    await expect(
      strudelRuntime.renderTimelineBuffer(pattern, {
        cps: 0,
        fromCycle: 0,
        toCycle: 4,
      }),
    ).resolves.toBeNull();
    await expect(
      strudelRuntime.renderTimelineBuffer(pattern, {
        cps: 0.5,
        fromCycle: 4,
        toCycle: 4,
      }),
    ).resolves.toBeNull();
    await expect(
      strudelRuntime.renderTimelineBuffer(pattern, {
        cps: 0.5,
        fromCycle: 0,
        toCycle: 4,
        isCancelled: () => true,
      }),
    ).resolves.toBeNull();
  });

  it('sterowanie głosem bufora jest bezpieczne przed inicjalizacją audio', () => {
    expect(() => strudelRuntime.updateBufferPlayback({ mode: 'tape', rate: 1, reverse: false, grainMs: 60, density: 4 })).not.toThrow();
    expect(() => strudelRuntime.seekBufferPlayback(1)).not.toThrow();
    expect(() => strudelRuntime.stopBufferPlayback()).not.toThrow();
    expect(strudelRuntime.getBufferPlaybackPosition()).toBeNull();
    expect(strudelRuntime.bufferSampleRate()).toBeGreaterThanOrEqual(0);
  });
});
