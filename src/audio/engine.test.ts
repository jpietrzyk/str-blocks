import { describe, expect, it, vi } from 'vitest';
import { cpmToCps } from '../domain/tempo';
import { AudioEngine, type StrudelRuntime } from './engine';

function createFakeRuntime(overrides: Partial<StrudelRuntime> = {}) {
  let capturedOptions: Parameters<StrudelRuntime['initStrudel']>[0];
  const evaluate = vi.fn<StrudelRuntime['evaluate']>(async () => undefined);
  const evaluatePattern = vi.fn<StrudelRuntime['evaluatePattern']>(async (code) => ({ patternFor: code }));
  const timelinePattern = vi.fn<StrudelRuntime['timelinePattern']>(
    (clips, totalLength, startCycle = 0) => ({
      timeline: { clips, totalLength, startCycle },
    }),
  );
  const playPattern = vi.fn<StrudelRuntime['playPattern']>(async () => undefined);
  const currentCycle = vi.fn<StrudelRuntime['currentCycle']>(() => null);
  const hush = vi.fn<StrudelRuntime['hush']>();
  const queryScrubEvents = vi.fn<StrudelRuntime['queryScrubEvents']>(() => []);
  const beginScrubBus = vi.fn<StrudelRuntime['beginScrubBus']>();
  const playScrubEvent = vi.fn<StrudelRuntime['playScrubEvent']>(async () => undefined);
  const endScrubBus = vi.fn<StrudelRuntime['endScrubBus']>();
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
    currentCycle,
    hush,
    queryScrubEvents,
    beginScrubBus,
    playScrubEvent,
    endScrubBus,
    ...overrides,
  };
  return {
    runtime,
    evaluate: runtime.evaluate as typeof evaluate,
    evaluatePattern: runtime.evaluatePattern as typeof evaluatePattern,
    timelinePattern: runtime.timelinePattern as typeof timelinePattern,
    playPattern: runtime.playPattern as typeof playPattern,
    currentCycle: runtime.currentCycle as typeof currentCycle,
    hush: runtime.hush as typeof hush,
    queryScrubEvents: runtime.queryScrubEvents as typeof queryScrubEvents,
    beginScrubBus: runtime.beginScrubBus as typeof beginScrubBus,
    playScrubEvent: runtime.playScrubEvent as typeof playScrubEvent,
    endScrubBus: runtime.endScrubBus as typeof endScrubBus,
    initAudioOnFirstClick: runtime.initAudioOnFirstClick as typeof initAudioOnFirstClick,
    initStrudel: runtime.initStrudel as typeof initStrudel,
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
    expect(fake.timelinePattern).toHaveBeenCalledWith(runtimeClips, 6, 0);
    expect(fake.playPattern).toHaveBeenCalledWith({
      timeline: { clips: runtimeClips, totalLength: 6, startCycle: 0 },
    });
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
      0,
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

  it('playTrack startuje z wybranego cyklu i mapuje pozycję schedulera', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
    const plan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 6, blockIds: ['drums'] }],
      totalLength: 6,
    };

    const result = await engine.playTrack(plan, { startCycle: 4 });

    expect(result).toEqual({ ok: true });
    expect(fake.timelinePattern.mock.calls[0]?.[2]).toBe(4);
    expect(fake.playPattern).toHaveBeenCalledWith({
      timeline: {
        clips: [{ start: 0, length: 6, patterns: [{ patternFor: 's("bd")' }] }],
        totalLength: 6,
        startCycle: 4,
      },
    });

    fake.currentCycle.mockReturnValue(0);
    expect(engine.getTrackPosition()).toEqual({ cycle: 4, totalLength: 6 });
    fake.currentCycle.mockReturnValue(1.5);
    expect(engine.getTrackPosition()).toEqual({ cycle: 5.5, totalLength: 6 });
    fake.currentCycle.mockReturnValue(3);
    expect(engine.getTrackPosition()).toEqual({ cycle: 1, totalLength: 6 });
    fake.currentCycle.mockReturnValue(null);
    expect(engine.getTrackPosition()).toBeNull();

    engine.stop();
    fake.currentCycle.mockReturnValue(1);
    expect(engine.getTrackPosition()).toBeNull();
  });

  it('seekTrack korzysta ze skompilowanych patternów i aktualizuje pozycję', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
    const plan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 6, blockIds: ['drums'] }],
      totalLength: 6,
    };
    await engine.playTrack(plan);
    fake.evaluate.mockClear();
    fake.evaluatePattern.mockClear();
    fake.timelinePattern.mockClear();
    fake.playPattern.mockClear();

    const result = await engine.seekTrack(3);

    expect(result).toEqual({ ok: true });
    expect(fake.evaluate).not.toHaveBeenCalled();
    expect(fake.evaluatePattern).not.toHaveBeenCalled();
    expect(fake.timelinePattern).toHaveBeenCalledWith(
      [{ start: 0, length: 6, patterns: [{ patternFor: 's("bd")' }] }],
      6,
      3,
    );
    expect(fake.playPattern).toHaveBeenCalledWith({
      timeline: {
        clips: [{ start: 0, length: 6, patterns: [{ patternFor: 's("bd")' }] }],
        totalLength: 6,
        startCycle: 3,
      },
    });

    fake.currentCycle.mockReturnValue(0);
    expect(engine.getTrackPosition()).toEqual({ cycle: 3, totalLength: 6 });
    fake.currentCycle.mockReturnValue(4.5);
    expect(engine.getTrackPosition()).toEqual({ cycle: 1.5, totalLength: 6 });
  });

  it('seekTrack waliduje zakres i wymaga aktywnej sesji', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
    const plan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 6, blockIds: ['drums'] }],
      totalLength: 6,
    };

    expect(await engine.seekTrack(2)).toEqual({
      ok: false,
      error: 'Brak aktywnego tracka do przewinięcia.',
    });

    await engine.playTrack(plan);
    const timelineCalls = fake.timelinePattern.mock.calls.length;
    const expected = {
      ok: false,
      error: 'Cykl startowy musi być liczbą całkowitą z zakresu 0..5.',
    };

    expect(await engine.seekTrack(6)).toEqual(expected);
    expect(await engine.seekTrack(-1)).toEqual(expected);
    expect(await engine.seekTrack(1.5)).toEqual(expected);
    expect(fake.timelinePattern).toHaveBeenCalledTimes(timelineCalls);
  });

  it('nieudany seek zatrzymuje sesję i zwraca błąd', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
    const plan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 6, blockIds: ['drums'] }],
      totalLength: 6,
    };
    await engine.playTrack(plan);
    fake.playPattern.mockRejectedValueOnce(new Error('seek failed'));

    expect(await engine.seekTrack(2)).toEqual({ ok: false, error: 'seek failed' });
    expect(engine.getTrackPosition()).toBeNull();
    expect(await engine.seekTrack(2)).toEqual({
      ok: false,
      error: 'Brak aktywnego tracka do przewinięcia.',
    });
  });

  it('przy szybkich seekach wygrywa ostatni', async () => {
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
    const plan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 6, blockIds: ['drums'] }],
      totalLength: 6,
    };
    await engine.playTrack(plan);
    fake.timelinePattern.mockClear();
    fake.playPattern.mockClear();

    const [first, second] = await Promise.all([engine.seekTrack(1), engine.seekTrack(4)]);

    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: true });
    expect(fake.timelinePattern).toHaveBeenCalledTimes(1);
    expect(fake.timelinePattern).toHaveBeenCalledWith(expect.any(Array), 6, 4);
    expect(fake.playPattern).toHaveBeenCalledWith({
      timeline: {
        clips: [{ start: 0, length: 6, patterns: [{ patternFor: 's("bd")' }] }],
        totalLength: 6,
        startCycle: 4,
      },
    });
  });

  it('stop w trakcie seeka nie pozwala wznowić starej pozycji', async () => {
    let finishPlay: () => void = () => {};
    const fake = createFakeRuntime();
    const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
    const plan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 6, blockIds: ['drums'] }],
      totalLength: 6,
    };
    await engine.playTrack(plan);
    fake.playPattern.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishPlay = resolve;
        }),
    );

    const seekPromise = engine.seekTrack(2);
    await vi.waitFor(() => expect(fake.playPattern).toHaveBeenCalledTimes(1));
    engine.stop();
    const hushCallsAfterStop = fake.hush.mock.calls.length;
    finishPlay();

    expect(await seekPromise).toEqual({ ok: true });
    expect(fake.hush.mock.calls.length).toBeGreaterThan(hushCallsAfterStop);
    expect(engine.getTrackPosition()).toBeNull();
  });

  describe('scrub', () => {
    const plan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 6, blockIds: ['drums'] }],
      totalLength: 6,
    };
    const events = [
      { at: 0, durationCycles: 0.5, handle: 'a' },
      { at: 1, durationCycles: 0.5, handle: 'b' },
      { at: 2.4, durationCycles: 0.5, handle: 'c' },
      { at: 3.5, durationCycles: 0.5, handle: 'd' },
      { at: 5, durationCycles: 0.5, handle: 'e' },
    ];

    function createScrubFake(startNow = 100) {
      let currentNow = startNow;
      const fake = createFakeRuntime();
      fake.queryScrubEvents.mockImplementation((_pattern, from, to) =>
        events.filter((event) => event.at >= from && event.at <= to),
      );
      const engine = new AudioEngine({
        loadStrudel: async () => fake.runtime,
        now: () => currentNow,
      });
      return {
        fake,
        engine,
        setNow: (value: number) => {
          currentNow = value;
        },
      };
    }

    it('przygotowuje track, gra zaczepienie i nie uruchamia transportu', async () => {
      const { fake, engine } = createScrubFake();

      expect(await engine.beginScrub(plan, 2.75)).toEqual({ ok: true });

      expect(fake.evaluatePattern).toHaveBeenCalledTimes(1);
      expect(fake.evaluate).not.toHaveBeenCalled();
      expect(fake.timelinePattern).toHaveBeenCalledWith(
        [{ start: 0, length: 6, patterns: [{ patternFor: 's("bd")' }] }],
        6,
        0,
      );
      expect(fake.playPattern).not.toHaveBeenCalled();
      expect(fake.beginScrubBus).toHaveBeenCalledTimes(1);
      expect(fake.playScrubEvent).toHaveBeenCalledTimes(1);
      expect(fake.playScrubEvent).toHaveBeenCalledWith(
        { at: 2.4, durationCycles: 0.5, handle: 'c' },
        expect.objectContaining({ cps: 0.5 }),
      );
    });

    it('na ruch gra wybrany onset, pomija powtórzenia i reaguje na kierunek', async () => {
      const { fake, engine, setNow } = createScrubFake();
      await engine.beginScrub(plan, 2.75);
      fake.playScrubEvent.mockClear();
      fake.queryScrubEvents.mockClear();

      setNow(200);
      engine.updateScrub(3.6);
      expect(fake.queryScrubEvents).toHaveBeenLastCalledWith(
        expect.anything(),
        2.75,
        3.6,
        0.5,
      );
      expect(fake.playScrubEvent).toHaveBeenLastCalledWith(
        { at: 3.5, durationCycles: 0.5, handle: 'd' },
        expect.anything(),
      );

      fake.playScrubEvent.mockClear();
      setNow(300);
      engine.updateScrub(2);
      expect(fake.playScrubEvent).toHaveBeenCalledWith(
        { at: 2.4, durationCycles: 0.5, handle: 'c' },
        expect.anything(),
      );

      fake.playScrubEvent.mockClear();
      setNow(400);
      engine.updateScrub(2);
      expect(fake.playScrubEvent).not.toHaveBeenCalled();
      expect(fake.playPattern).not.toHaveBeenCalled();
      expect(fake.evaluatePattern).toHaveBeenCalledTimes(1);
    });

    it('ogranicza częstotliwość triggerów, ale nadal przesuwa kursor', async () => {
      const { fake, engine, setNow } = createScrubFake(100);
      await engine.beginScrub(plan, 0.1);
      fake.playScrubEvent.mockClear();

      setNow(120);
      engine.updateScrub(1.1);
      expect(fake.playScrubEvent).not.toHaveBeenCalled();

      setNow(140);
      engine.updateScrub(2.5);
      expect(fake.playScrubEvent).toHaveBeenCalledWith(
        { at: 2.4, durationCycles: 0.5, handle: 'c' },
        expect.anything(),
      );
    });

    it('pozwala odczytać zaczepienie przed przygotowaniem i gra je po gotowości', async () => {
      let resolvePattern: (value: unknown) => void = () => {};
      const fake = createFakeRuntime({
        evaluatePattern: vi.fn(
          () =>
            new Promise((resolve) => {
              resolvePattern = resolve;
            }),
        ),
      });
      fake.queryScrubEvents.mockImplementation((_pattern, from, to) =>
        events.filter((event) => event.at >= from && event.at <= to),
      );
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime, now: () => 100 });

      const starting = engine.beginScrub(plan, 1);
      await vi.waitFor(() => expect(fake.evaluatePattern).toHaveBeenCalledTimes(1));
      engine.updateScrub(3.6);
      resolvePattern({ pattern: 1 });

      expect(await starting).toEqual({ ok: true });
      expect(fake.beginScrubBus).toHaveBeenCalledTimes(1);
      expect(fake.playScrubEvent).toHaveBeenCalledWith(
        { at: 3.5, durationCycles: 0.5, handle: 'd' },
        expect.anything(),
      );
    });

    it('współdzieli przygotowaną sesję z odtwarzaniem i nie rekompiluje przy ruchu', async () => {
      const fake = createFakeRuntime();
      fake.queryScrubEvents.mockImplementation((_pattern, from, to) =>
        events.filter((event) => event.at >= from && event.at <= to),
      );
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime, now: () => 100 });
      await engine.playTrack(plan);
      fake.evaluate.mockClear();
      fake.evaluatePattern.mockClear();
      fake.playPattern.mockClear();
      fake.hush.mockClear();

      const starting = engine.beginScrub(plan, 4);
      fake.currentCycle.mockReturnValue(1);
      expect(engine.getTrackPosition()).toBeNull();
      expect(await starting).toEqual({ ok: true });

      expect(fake.hush).toHaveBeenCalledTimes(1);
      expect(fake.evaluate).not.toHaveBeenCalled();
      expect(fake.evaluatePattern).not.toHaveBeenCalled();
      expect(fake.playPattern).not.toHaveBeenCalled();
      expect(fake.beginScrubBus).toHaveBeenCalledTimes(1);
      expect(fake.playScrubEvent).toHaveBeenCalledWith(
        { at: 3.5, durationCycles: 0.5, handle: 'd' },
        expect.anything(),
      );

      engine.endScrub();
      expect(fake.endScrubBus).toHaveBeenCalledTimes(1);
      const seek = engine.seekTrack(2);
      expect(await seek).toEqual({ ok: true });
      expect(fake.playPattern).toHaveBeenCalledTimes(1);
      expect(fake.evaluatePattern).not.toHaveBeenCalled();
      expect(fake.playPattern).toHaveBeenCalledWith({
        timeline: {
          clips: [{ start: 0, length: 6, patterns: [{ patternFor: 's("bd")' }] }],
          totalLength: 6,
          startCycle: 2,
        },
      });
    });

    it('reuse przygotowanego tracka po Stopie i po kolejnym scrubie', async () => {
      const { fake, engine } = createScrubFake();
      await engine.beginScrub(plan, 2.75);
      engine.endScrub();
      engine.stop();
      fake.evaluatePattern.mockClear();
      fake.timelinePattern.mockClear();
      fake.beginScrubBus.mockClear();

      expect(await engine.beginScrub(plan, 2.75)).toEqual({ ok: true });
      expect(fake.evaluatePattern).not.toHaveBeenCalled();
      expect(fake.timelinePattern).not.toHaveBeenCalled();
      expect(fake.beginScrubBus).toHaveBeenCalledTimes(1);
    });

    it('unieważnia przygotowanie po zmianie kodu bloku lub CPM', async () => {
      const { fake, engine } = createScrubFake();
      await engine.beginScrub(plan, 1);
      engine.endScrub();
      fake.evaluatePattern.mockClear();

      await engine.beginScrub(
        { ...plan, blocks: [{ id: 'drums', name: 'Drums', code: 's("sd")' }] },
        1,
      );
      engine.endScrub();
      await engine.beginScrub({ ...plan, cpm: 40 }, 1);

      expect(fake.evaluatePattern).toHaveBeenCalledTimes(2);
    });

    it('endScrub w trakcie kompilacji nie pozwala odegrać ani otworzyć magistrali', async () => {
      let resolvePattern: (value: unknown) => void = () => {};
      const fake = createFakeRuntime({
        evaluatePattern: vi.fn(
          () =>
            new Promise((resolve) => {
              resolvePattern = resolve;
            }),
        ),
      });
      fake.queryScrubEvents.mockImplementation((_pattern, from, to) =>
        events.filter((event) => event.at >= from && event.at <= to),
      );
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime, now: () => 100 });

      const starting = engine.beginScrub(plan, 2);
      engine.endScrub();
      engine.updateScrub(4);
      resolvePattern({ pattern: 1 });

      expect(await starting).toEqual({ ok: true });
      expect(fake.beginScrubBus).not.toHaveBeenCalled();
      expect(fake.playScrubEvent).not.toHaveBeenCalled();
      expect(engine.getTrackPosition()).toBeNull();
    });

    it('błąd kompilacji kończy scrub i nie otwiera magistrali', async () => {
      const fake = createFakeRuntime({
        evaluatePattern: vi.fn(async () => {
          throw new SyntaxError('bad');
        }),
      });
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      expect(await engine.beginScrub(plan, 1)).toEqual({
        ok: false,
        error: 'Blok "Drums" (drums): bad',
      });
      expect(fake.beginScrubBus).not.toHaveBeenCalled();
      engine.updateScrub(2);
      expect(fake.queryScrubEvents).not.toHaveBeenCalled();
    });

    it('nie przyjmuje planu bez bloków', async () => {
      const loadStrudel = vi.fn(async () => createFakeRuntime().runtime);
      const engine = new AudioEngine({ loadStrudel });

      expect(
        await engine.beginScrub({ ...plan, blocks: [], clips: [{ start: 0, length: 6, blockIds: [] }] }, 0),
      ).toEqual({ ok: false, error: 'Track nie zawiera żadnych bloków.' });
      expect(loadStrudel).not.toHaveBeenCalled();
    });

    it('beginScrub w trakcie playTrack anuluje tamten start', async () => {
      const resolvers: Array<(value: unknown) => void> = [];
      const fake = createFakeRuntime({
        evaluatePattern: vi.fn(
          () =>
            new Promise((resolve) => {
              resolvers.push(resolve);
            }),
        ),
      });
      fake.queryScrubEvents.mockImplementation((_pattern, from, to) =>
        events.filter((event) => event.at >= from && event.at <= to),
      );
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime, now: () => 100 });

      const playing = engine.playTrack(plan);
      await vi.waitFor(() => expect(resolvers).toHaveLength(1));
      const scrubbing = engine.beginScrub(plan, 1);
      await vi.waitFor(() => expect(resolvers).toHaveLength(2));
      resolvers[0]?.({ pattern: 1 });
      resolvers[1]?.({ pattern: 1 });

      expect(await playing).toEqual({ ok: true });
      expect(await scrubbing).toEqual({ ok: true });
      expect(fake.playPattern).not.toHaveBeenCalled();
      expect(fake.beginScrubBus).toHaveBeenCalledTimes(1);
    });

    it('Stop w trakcie scrubu odcina magistralę i blokuje spóźnione wywołania', async () => {
      const { fake, engine } = createScrubFake();
      await engine.beginScrub(plan, 2.75);
      const calls = fake.queryScrubEvents.mock.calls.length;
      engine.stop();

      expect(fake.endScrubBus).toHaveBeenCalledTimes(1);
      engine.updateScrub(4);
      expect(fake.queryScrubEvents).toHaveBeenCalledTimes(calls);
      expect(fake.playPattern).not.toHaveBeenCalled();
    });
  });
});
