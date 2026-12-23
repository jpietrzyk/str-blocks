import { describe, expect, it, vi } from 'vitest';
import { cpmToCps } from '../domain/tempo';
import { AudioEngine, type StrudelRuntime } from './engine';

function createFakeRuntime(overrides: Partial<StrudelRuntime> = {}) {
  let capturedOptions: Parameters<StrudelRuntime['initStrudel']>[0];
  const evaluate = vi.fn<StrudelRuntime['evaluate']>(async () => undefined);
  const evaluatePattern = vi.fn<StrudelRuntime['evaluatePattern']>(async (code) => ({ patternFor: code }));
  const timelinePattern = vi.fn<StrudelRuntime['timelinePattern']>((clips, totalLength) => ({
    timeline: { clips, totalLength },
  }));
  const playPattern = vi.fn<StrudelRuntime['playPattern']>(async () => undefined);
  const hush = vi.fn<StrudelRuntime['hush']>();
  const initAudioOnFirstClick = vi.fn(async () => undefined);
  const initStrudel = vi.fn<StrudelRuntime['initStrudel']>(async (options) => {
    capturedOptions = options;
    return {};
  });
  const runtime: StrudelRuntime = {
    initAudioOnFirstClick,
    initStrudel,
    evaluate,
    evaluatePattern,
    timelinePattern,
    playPattern,
    hush,
    ...overrides,
  };
  return {
    runtime,
    evaluate,
    evaluatePattern,
    timelinePattern,
    playPattern,
    hush,
    initAudioOnFirstClick,
    initStrudel,
    getOptions: () => capturedOptions,
  };
}

describe('cpmToCps', () => {
  it('przelicza cykle na minutę na cykle na sekundę', () => {
    expect(cpmToCps(30)).toBe(0.5);
    expect(cpmToCps(60)).toBe(1);
    expect(cpmToCps(33)).toBe(0.55);
  });
});

describe('AudioEngine', () => {
  it('preload inicjalizuje Strudel tylko raz', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

    await Promise.all([engine.preload(), engine.preload()]);
    await engine.preload();

    expect(fake.initStrudel).toHaveBeenCalledTimes(1);
    expect(fake.initAudioOnFirstClick).toHaveBeenCalledTimes(1);
  });

  it('play ewaluuje kod z setcps wyliczonym z CPM', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

    const result = await engine.play('note("c3")', { cpm: 30 });

    expect(result).toEqual({ ok: true });
    expect(fake.evaluate).toHaveBeenNthCalledWith(1, 'setcps(0.5)', false);
    expect(fake.evaluate).toHaveBeenNthCalledWith(2, 'note("c3")', true);
  });

  it('play bez CPM nie dodaje setcps', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

    await engine.play('note("c3")');

    expect(fake.evaluate).toHaveBeenCalledWith('note("c3")', true);
  });

  it('zatrzymuje poprzedni pattern przed ewaluacją nowego', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

    await engine.play('note("c3")');
    await engine.play('note("d3")');

    expect(fake.hush).toHaveBeenCalledTimes(2);
    expect(fake.hush.mock.invocationCallOrder[0]).toBeLessThan(fake.evaluate.mock.invocationCallOrder[0]);
    expect(fake.hush.mock.invocationCallOrder[1]).toBeLessThan(fake.evaluate.mock.invocationCallOrder[1]);
  });

  it('zwraca błąd ewaluacji z onEvalError', async () => {
    const fake = createFakeRuntime();
    fake.evaluate.mockImplementation(async () => {
      fake.getOptions()?.onEvalError?.(new SyntaxError('niepoprawny kod'));
    });
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

    const result = await engine.play('note(');

    expect(result).toEqual({ ok: false, error: 'niepoprawny kod' });
  });

  it('zwraca błąd dla pustego kodu bez ładowania silnika', async () => {
    const loadStrudel = vi.fn(async () => createFakeRuntime().runtime);
    const engine = new AudioEngine({ loadStrudel });

    const result = await engine.play('   ');

    expect(result).toEqual({ ok: false, error: 'Kod bloku jest pusty.' });
    expect(loadStrudel).not.toHaveBeenCalled();
  });

  it('stop woła hush tylko po inicjalizacji', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

    engine.stop();
    expect(fake.hush).not.toHaveBeenCalled();

    await engine.preload();
    engine.stop();
    expect(fake.hush).toHaveBeenCalledTimes(1);
  });

  it('stop w trakcie ewaluacji zatrzymuje pattern po jej zakończeniu', async () => {
    let finishEval: () => void = () => {};
    const fake = createFakeRuntime();
    fake.evaluate.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishEval = resolve;
        }),
    );
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

    const playPromise = engine.play('note("c3")');
    await vi.waitFor(() => expect(fake.evaluate).toHaveBeenCalledTimes(1));
    engine.stop();
    const hushCallsAfterStop = fake.hush.mock.calls.length;

    finishEval();
    const result = await playPromise;

    expect(result).toEqual({ ok: true });
    expect(fake.hush.mock.calls.length).toBeGreaterThan(hushCallsAfterStop);
  });

  it('przekazuje beforeStart czekające na gest użytkownika', async () => {
    let resolveAudio: () => void = () => {};
    const audioReady = new Promise<void>((resolve) => {
      resolveAudio = resolve;
    });
    const fake = createFakeRuntime({ initAudioOnFirstClick: vi.fn(() => audioReady) });
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
    await engine.preload();

    const beforeStart = fake.getOptions()?.beforeStart;
    let resolved = false;
    const pending = Promise.resolve(beforeStart?.()).then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);

    resolveAudio();
    await pending;
    expect(resolved).toBe(true);
  });

  it('playTrack ustawia tempo, kompiluje klipy i uruchamia timeline', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
    const plan = {
      cpm: 30,
      blocks: [
        { id: 'drums', name: 'Drums', code: 's("bd")' },
        { id: 'bass', name: 'Bass', code: 'note("c2")' },
      ],
      clips: [
        { start: 0, length: 4, blockIds: ['drums', 'bass'] },
        { start: 3, length: 3, blockIds: ['bass'] },
      ],
      totalLength: 6,
    };

    const result = await engine.playTrack(plan);

    expect(result).toEqual({ ok: true });
    expect(fake.evaluate).toHaveBeenNthCalledWith(1, 'setcps(0.5)', false);
    expect(fake.evaluatePattern).toHaveBeenNthCalledWith(1, 's("bd")');
    expect(fake.evaluatePattern).toHaveBeenNthCalledWith(2, 'note("c2")');
    const runtimeClips = [
      { start: 0, length: 4, patterns: [{ patternFor: 's("bd")' }, { patternFor: 'note("c2")' }] },
      { start: 3, length: 3, patterns: [{ patternFor: 'note("c2")' }] },
    ];
    expect(fake.timelinePattern).toHaveBeenCalledWith(runtimeClips, 6);
    expect(fake.playPattern).toHaveBeenCalledWith({ timeline: { clips: runtimeClips, totalLength: 6 } });
    expect(fake.hush.mock.invocationCallOrder[0]).toBeLessThan(fake.evaluate.mock.invocationCallOrder[0]);
  });

  it('playTrack kompiluje klip bez bloków jako ciszę i nadal gra pozostałe', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

    const result = await engine.playTrack({
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [
        { start: 0, length: 4, blockIds: ['drums'] },
        { start: 4, length: 2, blockIds: [] },
        { start: 6, length: 2, blockIds: ['drums'] },
      ],
      totalLength: 8,
    });

    expect(result).toEqual({ ok: true });
    expect(fake.evaluatePattern).toHaveBeenCalledTimes(1);
    expect(fake.timelinePattern).toHaveBeenCalledWith(
      [
        { start: 0, length: 4, patterns: [{ patternFor: 's("bd")' }] },
        { start: 4, length: 2, patterns: [] },
        { start: 6, length: 2, patterns: [{ patternFor: 's("bd")' }] },
      ],
      8,
    );
  });

  it('playTrack zwraca błąd z nazwą i id bloku', async () => {
    const fake = createFakeRuntime({
      evaluatePattern: vi.fn(async (code) => {
        if (code.includes('bad')) {
          throw new SyntaxError('Unexpected token');
        }
        return { patternFor: code };
      }),
    });
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

    const result = await engine.playTrack({
      cpm: 30,
      blocks: [
        { id: 'good', name: 'Dobry', code: 's("bd")' },
        { id: 'bad', name: 'Zły', code: 'bad(' },
      ],
      clips: [{ start: 0, length: 4, blockIds: ['good', 'bad'] }],
      totalLength: 4,
    });

    expect(result).toEqual({ ok: false, error: 'Blok "Zły" (bad): Unexpected token' });
    expect(fake.playPattern).not.toHaveBeenCalled();
  });

  it('playTrack odrzuca plan bez bloków bez ładowania silnika', async () => {
    const loadStrudel = vi.fn(async () => createFakeRuntime().runtime);
    const engine = new AudioEngine({ loadStrudel });

    const result = await engine.playTrack({
      cpm: 30,
      blocks: [],
      clips: [{ start: 0, length: 4, blockIds: [] }],
      totalLength: 4,
    });

    expect(result).toEqual({ ok: false, error: 'Track nie zawiera żadnych bloków.' });
    expect(loadStrudel).not.toHaveBeenCalled();
  });

  it('stop w trakcie kompilacji tracka przerywa start', async () => {
    let finishEvalPattern: (value: unknown) => void = () => {};
    const evaluatePattern = vi.fn<StrudelRuntime['evaluatePattern']>(
      () =>
        new Promise((resolve) => {
          finishEvalPattern = resolve;
        }),
    );
    const fake = createFakeRuntime({ evaluatePattern });
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

    const playPromise = engine.playTrack({
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 4, blockIds: ['drums'] }],
      totalLength: 4,
    });
    await vi.waitFor(() => expect(evaluatePattern).toHaveBeenCalledTimes(1));
    engine.stop();
    finishEvalPattern({ pattern: 1 });

    expect(await playPromise).toEqual({ ok: true });
    expect(fake.playPattern).not.toHaveBeenCalled();
  });
});
