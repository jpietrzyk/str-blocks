import { describe, expect, it } from 'vitest';
import {
  applyMixToValue,
  createDefaultChannel,
  createDefaultMixer,
  resolveTrackMix,
  type TrackMixer,
} from './mix';
import type { TrackPlaybackPlan } from './track';

function plan(overrides: {
  mixer?: TrackMixer;
  clipOverrides?: TrackPlaybackPlan['clips'][number]['overrides'];
  blockOverrides?: TrackPlaybackPlan['clips'][number]['blocks'] extends infer B
    ? B extends Array<{ overrides?: infer O }> | undefined
      ? O[]
      : never
    : never;
} = {}): TrackPlaybackPlan {
  const mixer = overrides.mixer ?? createDefaultMixer();
  return {
    cpm: 30,
    blocks: [
      { id: 'drums', name: 'Drums', code: 's("bd")' },
      { id: 'bass', name: 'Bass', code: 'note("c2")' },
    ],
    clips: [
      {
        start: 0,
        length: 4,
        offset: 0,
        overrides: overrides.clipOverrides ?? {},
        blocks: [
          { id: 'drums', offset: 0, overrides: overrides.blockOverrides?.[0] ?? {} },
          { id: 'bass', offset: 0, overrides: overrides.blockOverrides?.[1] ?? {} },
        ],
      },
      {
        start: 4,
        length: 4,
        offset: 0,
        overrides: {},
        blocks: [{ id: 'drums', offset: 0, overrides: {} }],
      },
    ],
    totalLength: 8,
    mixer,
  };
}

describe('mix resolution', () => {
  it('neutralny miks nie zmienia wartości patternu', () => {
    const value = { s: 'bd', gain: 0.7, pan: 0.4 };
    const resolved = resolveTrackMix(plan());
    const mix = resolved.occurrences['0:drums'];
    expect(mix).toEqual({
      gain: 1,
      pan: undefined,
      mute: false,
      solo: false,
      room: undefined,
      delay: undefined,
      audible: true,
    });
    expect(applyMixToValue(value, mix)).toEqual(value);
    expect(value).toEqual({ s: 'bd', gain: 0.7, pan: 0.4 });
  });

  it('mnoży gain kanału, klipu, bloku i wartości patternu oraz nadpisuje pozostałe pola warstwowo', () => {
    const mixer = createDefaultMixer();
    mixer.channels.drums = {
      ...createDefaultChannel(),
      gain: 0.8,
      pan: -0.2,
      room: 0.1,
      delay: 0.2,
    };
    const resolved = resolveTrackMix(plan({
      mixer,
      clipOverrides: { gain: 0.5, pan: 0.3, room: 0.4, mute: false },
      blockOverrides: [{ gain: 0.5, pan: -0.7, room: 0 }, {}],
    }));
    const mix = resolved.occurrences['0:drums'];
    expect(mix.gain).toBeCloseTo(0.8 * 0.5 * 0.5);
    expect(mix.pan).toBe(-0.7);
    expect(mix.room).toBe(0);
    expect(mix.delay).toBe(0.2);
    expect(mix.audible).toBe(true);

    const next = applyMixToValue({ gain: 2 }, mix)!;
    expect(next.gain).toBeCloseTo(0.4);
    expect(next.pan).toBe(-0.7);
    expect(next.room).toBe(0);
    expect(next.delay).toBe(0.2);

    const bassMix = resolved.occurrences['0:bass'];
    expect(bassMix.gain).toBeCloseTo(0.5);
    expect(bassMix.pan).toBe(0.3);
    expect(bassMix.room).toBe(0.4);
    expect(bassMix.delay).toBeUndefined();
  });

  it('mute wygrywa z solo, a solo działa globalnie na wystąpienia', () => {
    const mixer = createDefaultMixer();
    mixer.channels.drums = { ...createDefaultChannel(), solo: true };
    const resolved = resolveTrackMix(plan({ mixer }));
    expect(resolved.occurrences['0:drums'].audible).toBe(true);
    expect(resolved.occurrences['0:bass'].audible).toBe(false);
    expect(resolved.occurrences['1:drums'].audible).toBe(true);

    const mutedSolo = resolveTrackMix(plan({
      mixer: {
        ...mixer,
        channels: {
          drums: { ...createDefaultChannel(), solo: true, mute: true },
        },
      },
    }));
    expect(mutedSolo.occurrences['0:drums'].audible).toBe(false);
    expect(mutedSolo.occurrences['0:bass'].audible).toBe(true);
    expect(mutedSolo.occurrences['1:drums'].audible).toBe(false);

    const clipSolo = resolveTrackMix(plan({ clipOverrides: { solo: true } }));
    expect(clipSolo.occurrences['0:drums'].audible).toBe(true);
    expect(clipSolo.occurrences['0:bass'].audible).toBe(true);
    expect(clipSolo.occurrences['1:drums'].audible).toBe(false);

    const blockSoloOff = resolveTrackMix(plan({
      clipOverrides: { solo: true },
      blockOverrides: [{ solo: false }, {}],
    }));
    expect(blockSoloOff.occurrences['0:drums'].audible).toBe(false);
    expect(blockSoloOff.occurrences['0:bass'].audible).toBe(true);
    expect(blockSoloOff.occurrences['1:drums'].audible).toBe(false);

    const blockMute = resolveTrackMix(plan({
      clipOverrides: { solo: true },
      blockOverrides: [{ mute: true, solo: false }, { solo: false }],
    }));
    expect(blockMute.occurrences['0:drums'].audible).toBe(false);
    expect(blockMute.occurrences['0:bass'].audible).toBe(true);
    expect(blockMute.occurrences['1:drums'].audible).toBe(true);
  });

  it('zwraca kanały do UI i obsługuje brak kanałów oraz legacy plan', () => {
    const resolved = resolveTrackMix(plan());
    expect(resolved.channels.map((entry) => entry.blockId)).toEqual(['drums', 'bass']);
    expect(resolved.masterGain).toBe(1);

    const legacy: TrackPlaybackPlan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 4, blockIds: ['drums'] }],
      totalLength: 4,
    };
    expect(resolveTrackMix(legacy).occurrences['0:drums'].audible).toBe(true);
    expect(resolveTrackMix(legacy).masterGain).toBe(1);
  });
});
