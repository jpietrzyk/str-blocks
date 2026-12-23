import { errorMessage } from '../utils/errors';

export const DOUGH_SAMPLES_BASE = 'https://raw.githubusercontent.com/felixroos/dough-samples/main';
export const TODEPOND_SAMPLES_BASE = 'https://raw.githubusercontent.com/todepond/samples/main';
export const UZU_DRUMKIT_BASE = 'https://raw.githubusercontent.com/tidalcycles/uzu-drumkit/main';

export const DEFAULT_SAMPLE_PACKS = [
  `${DOUGH_SAMPLES_BASE}/tidal-drum-machines.json`,
  `${DOUGH_SAMPLES_BASE}/piano.json`,
  `${DOUGH_SAMPLES_BASE}/Dirt-Samples.json`,
  `${DOUGH_SAMPLES_BASE}/vcsl.json`,
  `${DOUGH_SAMPLES_BASE}/mridangam.json`,
  `${UZU_DRUMKIT_BASE}/strudel.json`,
];

export const DEFAULT_ALIAS_BANKS = [`${TODEPOND_SAMPLES_BASE}/tidal-drum-machines-alias.json`];

export interface SoundfontsModule {
  registerSoundfonts: () => unknown;
}

export interface PrebakeOptions {
  registerZZFXSounds: () => unknown;
  samples: (url: string) => Promise<unknown>;
  aliasBank: (url: string) => Promise<unknown>;
  loadSoundfonts?: () => Promise<SoundfontsModule>;
  samplePacks?: readonly string[];
  aliasBanks?: readonly string[];
  onWarning?: (message: string) => void;
}

async function defaultLoadSoundfonts(): Promise<SoundfontsModule> {
  const module = await import('@strudel/soundfonts');
  return { registerSoundfonts: module.registerSoundfonts };
}

export async function prebakeSounds({
  registerZZFXSounds,
  samples,
  aliasBank,
  loadSoundfonts = defaultLoadSoundfonts,
  samplePacks = DEFAULT_SAMPLE_PACKS,
  aliasBanks = DEFAULT_ALIAS_BANKS,
  onWarning = (message) => console.warn(message),
}: PrebakeOptions): Promise<void> {
  const tasks: Array<{ name: string; run: () => unknown | Promise<unknown> }> = [
    { name: 'zzfx', run: () => registerZZFXSounds() },
    {
      name: 'soundfonty GM',
      run: async () => {
        const { registerSoundfonts } = await loadSoundfonts();
        registerSoundfonts();
      },
    },
    ...samplePacks.map((url) => ({ name: url, run: () => samples(url) })),
  ];

  const results = await Promise.allSettled(tasks.map((task) => Promise.resolve().then(task.run)));
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      onWarning(`Nie udało się załadować ${tasks[index].name}: ${errorMessage(result.reason)}`);
    }
  });

  for (const url of aliasBanks) {
    try {
      await aliasBank(url);
    } catch (error) {
      onWarning(`Nie udało się załadować aliasów banków ${url}: ${errorMessage(error)}`);
    }
  }
}
