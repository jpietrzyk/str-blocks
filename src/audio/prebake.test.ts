import { describe, expect, it, vi } from 'vitest';
import { prebakeSounds } from './prebake';

describe('prebakeSounds', () => {
  it('rejestruje zzfx i soundfonty oraz ładuje pakiety i aliasy', async () => {
    const log: string[] = [];
    const registerZZFXSounds = vi.fn(() => {
      log.push('zzfx');
    });
    const samples = vi.fn(async (url: string) => {
      log.push(`sample:${url}`);
    });
    const aliasBank = vi.fn(async (url: string) => {
      log.push(`alias:${url}`);
    });
    const registerSoundfonts = vi.fn(() => {
      log.push('soundfonts');
    });
    const onWarning = vi.fn();

    await prebakeSounds({
      registerZZFXSounds,
      samples,
      aliasBank,
      loadSoundfonts: async () => ({ registerSoundfonts }),
      samplePacks: ['pack-a', 'pack-b'],
      aliasBanks: ['alias-a'],
      onWarning,
    });

    expect(registerZZFXSounds).toHaveBeenCalledTimes(1);
    expect(registerSoundfonts).toHaveBeenCalledTimes(1);
    expect(samples.mock.calls.map(([url]) => url)).toEqual(['pack-a', 'pack-b']);
    expect(aliasBank).toHaveBeenCalledWith('alias-a');
    expect(onWarning).not.toHaveBeenCalled();
    expect(log.indexOf('alias:alias-a')).toBeGreaterThan(log.indexOf('sample:pack-a'));
    expect(log.indexOf('alias:alias-a')).toBeGreaterThan(log.indexOf('sample:pack-b'));
  });

  it('nie przerywa prebake, gdy pojedynczy pakiet się nie załaduje', async () => {
    const onWarning = vi.fn();
    const samples = vi.fn(async (url: string) => {
      if (url === 'bad') {
        throw new Error('404');
      }
    });
    const aliasBank = vi.fn(async () => undefined);
    const registerSoundfonts = vi.fn();

    await expect(
      prebakeSounds({
        registerZZFXSounds: vi.fn(),
        samples,
        aliasBank,
        loadSoundfonts: async () => ({ registerSoundfonts }),
        samplePacks: ['ok', 'bad'],
        aliasBanks: ['alias'],
        onWarning,
      }),
    ).resolves.toBeUndefined();

    expect(registerSoundfonts).toHaveBeenCalledTimes(1);
    expect(aliasBank).toHaveBeenCalledWith('alias');
    expect(onWarning).toHaveBeenCalledWith(expect.stringContaining('bad'));
    expect(onWarning).toHaveBeenCalledWith(expect.stringContaining('404'));
  });

  it('raportuje błąd ładowania soundfontów, ale ładuje resztę', async () => {
    const onWarning = vi.fn();
    const samples = vi.fn(async () => undefined);
    const aliasBank = vi.fn(async () => undefined);

    await prebakeSounds({
      registerZZFXSounds: vi.fn(),
      samples,
      aliasBank,
      loadSoundfonts: async () => {
        throw new Error('brak modułu');
      },
      samplePacks: ['pack'],
      aliasBanks: [],
      onWarning,
    });

    expect(samples).toHaveBeenCalledWith('pack');
    expect(onWarning).toHaveBeenCalledWith(expect.stringContaining('soundfonty GM'));
  });
});
