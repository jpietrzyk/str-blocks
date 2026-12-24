import { describe, expect, it, vi } from 'vitest';
import { cpmToCps } from '../domain/tempo';
import { AudioEngine, type StrudelRuntime } from './engine';
import type { PatternEvent, PreparedEventSlice } from './types';

function rc(
  start: number,
  length: number,
  blocks: Array<[string, unknown]>,
  extra: Record<string, unknown> = {},
) {
  return {
    start,
    length,
    offset: 0,
    overrides: {},
    blocks: blocks.map(([id, pattern]) => ({ id, pattern, offset: 0, overrides: {} })),
    ...extra,
  };
}

function createFakeRuntime(overrides: Partial<StrudelRuntime> = {}) {
  let capturedOptions: Parameters<StrudelRuntime['initStrudel']>[0];
  const evaluate = vi.fn<StrudelRuntime['evaluate']>(async () => undefined);
  const evaluatePattern = vi.fn<StrudelRuntime['evaluatePattern']>(async (code) => ({ patternFor: code }));
  const timelinePattern = vi.fn<StrudelRuntime['timelinePattern']>(
    (clips, totalLength, startCycle = 0, catchUp, effectTails) => ({
      timeline: {
        clips,
        totalLength,
        startCycle,
        ...(catchUp ? { catchUp } : {}),
        ...(effectTails ? { effectTails } : {}),
      },
    }),
  );
  const playPattern = vi.fn<StrudelRuntime['playPattern']>(async () => undefined);
  const setTrackMix = vi.fn<StrudelRuntime['setTrackMix']>();
  const currentCycle = vi.fn<StrudelRuntime['currentCycle']>(() => null);
  const hush = vi.fn<StrudelRuntime['hush']>();
  const queryScrubEvents = vi.fn<StrudelRuntime['queryScrubEvents']>(() => []);
  const queryEvents = vi.fn<StrudelRuntime['queryEvents']>(() => []);
  const prepareEventSlice = vi.fn<StrudelRuntime['prepareEventSlice']>(async () => null);
  const playEventSlice = vi.fn<StrudelRuntime['playEventSlice']>(async () => undefined);
  const renderEffectTails = vi.fn<StrudelRuntime['renderEffectTails']>(async () => []);
  const resetOrbitEffects = vi.fn<StrudelRuntime['resetOrbitEffects']>();
  const stopEffectTails = vi.fn<StrudelRuntime['stopEffectTails']>();
  const renderTimelineBuffer = vi.fn<StrudelRuntime['renderTimelineBuffer']>(async () => null);
  const renderTimelineExport = vi.fn<StrudelRuntime['renderTimelineExport']>(async () => null);
  const startBufferPlayback = vi.fn<StrudelRuntime['startBufferPlayback']>(async () => undefined);
  const updateBufferPlayback = vi.fn<StrudelRuntime['updateBufferPlayback']>();
  const seekBufferPlayback = vi.fn<StrudelRuntime['seekBufferPlayback']>();
  const stopBufferPlayback = vi.fn<StrudelRuntime['stopBufferPlayback']>();
  const getBufferPlaybackPosition = vi.fn<StrudelRuntime['getBufferPlaybackPosition']>(() => null);
  const bufferSampleRate = vi.fn<StrudelRuntime['bufferSampleRate']>(() => 48000);
  const beginScrubBus = vi.fn<StrudelRuntime['beginScrubBus']>(() => 1);
  const stopScrubSlice = vi.fn<StrudelRuntime['stopScrubSlice']>();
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
    setTrackMix,
    currentCycle,
    hush,
    queryScrubEvents,
    queryEvents,
    prepareEventSlice,
    playEventSlice,
    renderEffectTails,
    resetOrbitEffects,
    stopEffectTails,
    renderTimelineBuffer,
    renderTimelineExport,
    startBufferPlayback,
    updateBufferPlayback,
    seekBufferPlayback,
    stopBufferPlayback,
    getBufferPlaybackPosition,
    bufferSampleRate,
    beginScrubBus,
    stopScrubSlice,
    endScrubBus,
    ...overrides,
  };
  return {
    runtime,
    evaluate: runtime.evaluate as typeof evaluate,
    evaluatePattern: runtime.evaluatePattern as typeof evaluatePattern,
    timelinePattern: runtime.timelinePattern as typeof timelinePattern,
    playPattern: runtime.playPattern as typeof playPattern,
    setTrackMix: runtime.setTrackMix as typeof setTrackMix,
    currentCycle: runtime.currentCycle as typeof currentCycle,
    hush: runtime.hush as typeof hush,
    queryScrubEvents: runtime.queryScrubEvents as typeof queryScrubEvents,
    queryEvents: runtime.queryEvents as typeof queryEvents,
    prepareEventSlice: runtime.prepareEventSlice as typeof prepareEventSlice,
    playEventSlice: runtime.playEventSlice as typeof playEventSlice,
    renderEffectTails: runtime.renderEffectTails as typeof renderEffectTails,
    resetOrbitEffects: runtime.resetOrbitEffects as typeof resetOrbitEffects,
    stopEffectTails: runtime.stopEffectTails as typeof stopEffectTails,
    renderTimelineBuffer: runtime.renderTimelineBuffer as typeof renderTimelineBuffer,
    renderTimelineExport: runtime.renderTimelineExport as typeof renderTimelineExport,
    startBufferPlayback: runtime.startBufferPlayback as typeof startBufferPlayback,
    updateBufferPlayback: runtime.updateBufferPlayback as typeof updateBufferPlayback,
    seekBufferPlayback: runtime.seekBufferPlayback as typeof seekBufferPlayback,
    stopBufferPlayback: runtime.stopBufferPlayback as typeof stopBufferPlayback,
    getBufferPlaybackPosition: runtime.getBufferPlaybackPosition as typeof getBufferPlaybackPosition,
    bufferSampleRate: runtime.bufferSampleRate as typeof bufferSampleRate,
    beginScrubBus: runtime.beginScrubBus as typeof beginScrubBus,
    stopScrubSlice: runtime.stopScrubSlice as typeof stopScrubSlice,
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
      rc(0, 4, [['drums', { patternFor: 's("bd")' }], ['bass', { patternFor: 'note("c2")' }]]),
      rc(3, 3, [['bass', { patternFor: 'note("c2")' }]]),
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
        rc(0, 4, [['drums', { patternFor: 's("bd")' }]]),
        rc(4, 2, []),
        rc(6, 2, [['drums', { patternFor: 's("bd")' }]]),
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
    expect(fake.timelinePattern.mock.calls.at(-1)?.[2]).toBe(4);
    expect(fake.playPattern).toHaveBeenCalledWith({
      timeline: {
        clips: [rc(0, 6, [['drums', { patternFor: 's("bd")' }]])],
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
      [rc(0, 6, [['drums', { patternFor: 's("bd")' }]])],
      6,
      3,
    );
    expect(fake.playPattern).toHaveBeenCalledWith({
      timeline: {
        clips: [rc(0, 6, [['drums', { patternFor: 's("bd")' }]])],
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
      error: 'Cykl startowy musi być liczbą z zakresu 0..5.999999.',
    };

    expect(await engine.seekTrack(6)).toEqual(expected);
    expect(await engine.seekTrack(-1)).toEqual(expected);
    expect(fake.timelinePattern).toHaveBeenCalledTimes(timelineCalls);
    expect(await engine.seekTrack(1.5)).toEqual({ ok: true });
    expect(fake.timelinePattern.mock.calls.length).toBeGreaterThan(timelineCalls);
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
    expect(fake.timelinePattern).toHaveBeenLastCalledWith(expect.any(Array), 6, 4);
    expect(fake.playPattern).toHaveBeenCalledWith({
      timeline: {
        clips: [rc(0, 6, [['drums', { patternFor: 's("bd")' }]])],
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
    fake.playPattern.mockClear();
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

  describe('retrigger przy starcie i seeku', () => {
    const plan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 6, blockIds: ['drums'] }],
      totalLength: 6,
    };
    const longEvent: PatternEvent = { at: 0, durationCycles: 4, handle: 'long' };
    const onsetAtSeek: PatternEvent = { at: 2, durationCycles: 2, handle: 'onset' };
    const slice = (event: PatternEvent, atCycle: number): PreparedEventSlice => ({
      event,
      value: { marker: event.handle, atCycle },
      holdCycles: Math.max(event.at + event.durationCycles - atCycle, 0.001),
      audibleEndCycles: event.at + event.durationCycles,
    });

    it('playTrack w środku długiego zdarzenia dokłada catch-up i nie dubluje onsetu w S', async () => {
      const fake = createFakeRuntime();
      fake.queryEvents.mockReturnValue([longEvent, onsetAtSeek]);
      fake.prepareEventSlice.mockImplementation(async (event, options) =>
        event === longEvent ? slice(event, options.atCycle) : slice(event, options.atCycle),
      );
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      const result = await engine.playTrack(plan, { startCycle: 2 });

      expect(result).toEqual({ ok: true });
      expect(fake.queryEvents).toHaveBeenCalledWith(
        expect.anything(),
        0,
        2,
        0.5,
      );
      expect(fake.prepareEventSlice).toHaveBeenCalledTimes(1);
      expect(fake.prepareEventSlice).toHaveBeenCalledWith(longEvent, {
        cps: 0.5,
        atCycle: 2,
        drySends: false,
      });
      const catchUp = [slice(longEvent, 2)];
      expect(fake.timelinePattern).toHaveBeenCalledWith(
        [rc(0, 6, [['drums', { patternFor: 's("bd")' }]])],
        6,
        2,
        catchUp,
      );
      expect(fake.playPattern).toHaveBeenCalledWith({
        timeline: expect.objectContaining({ startCycle: 2, catchUp }),
      });
    });

    it('seekTrack dogrywa aktywne zdarzenia i ogony bez rekompilacji', async () => {
      const fake = createFakeRuntime();
      fake.queryEvents.mockReturnValueOnce([]);
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
      await engine.playTrack(plan);
      fake.evaluate.mockClear();
      fake.evaluatePattern.mockClear();
      fake.timelinePattern.mockClear();
      fake.playPattern.mockClear();
      fake.queryEvents.mockReset();
      fake.queryEvents.mockReturnValue([longEvent]);
      fake.prepareEventSlice.mockImplementation(async (event, options) =>
        slice(event, options.atCycle),
      );
      // longEvent trwa do 4, więc przy seeku na 2.5 musi zostać dograny
      fake.queryEvents.mockReturnValue([{ ...longEvent, durationCycles: 4 }]);

      const result = await engine.seekTrack(2);

      expect(result).toEqual({ ok: true });
      expect(fake.evaluate).not.toHaveBeenCalled();
      expect(fake.evaluatePattern).not.toHaveBeenCalled();
      const catchUp = [slice(longEvent, 2)];
      expect(fake.timelinePattern).toHaveBeenCalledWith(
        [rc(0, 6, [['drums', { patternFor: 's("bd")' }]])],
        6,
        2,
        catchUp,
      );
      expect(fake.playPattern).toHaveBeenCalledTimes(1);
    });

    it('pomija zdarzenia, których nie da się przygotować i nadal startuje', async () => {
      const fake = createFakeRuntime();
      fake.queryEvents.mockReturnValue([longEvent]);
      fake.prepareEventSlice.mockRejectedValue(new Error('brak sampla'));
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      const result = await engine.playTrack(plan, { startCycle: 2 });

      expect(result).toEqual({ ok: true });
      expect(fake.timelinePattern).toHaveBeenCalledWith(expect.any(Array), 6, 2);
      expect(fake.playPattern).toHaveBeenCalledTimes(1);
    });

    it('Stop w trakcie przygotowania catch-up nie uruchamia transportu', async () => {
      let finishPrepare: (value: PreparedEventSlice | null) => void = () => {};
      const fake = createFakeRuntime();
      fake.queryEvents.mockReturnValue([longEvent]);
      fake.prepareEventSlice.mockImplementation(
        () =>
          new Promise((resolve) => {
            finishPrepare = resolve;
          }),
      );
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      const starting = engine.playTrack(plan, { startCycle: 2 });
      await vi.waitFor(() => expect(fake.prepareEventSlice).toHaveBeenCalledTimes(1));
      engine.stop();
      finishPrepare(slice(longEvent, 2));

      expect(await starting).toEqual({ ok: true });
      expect(fake.playPattern).not.toHaveBeenCalled();
    });
  });

  describe('historia ogonów efektów', () => {
    const plan = {
      cpm: 30,
      blocks: [{ id: 'pad', name: 'Pad', code: 'note("c3").room(0.8)' }],
      clips: [{ start: 0, length: 6, blockIds: ['pad'] }],
      totalLength: 6,
    };
    const profile = {
      orbit: 1,
      hasDelay: true,
      delaySeconds: 0.5,
      delayFeedback: 0.5,
      hasRoom: true,
      reverbSeconds: 3,
    };
    const tail = {
      orbit: 1,
      buffer: { duration: 2 } as AudioBuffer,
      tailSeconds: 2,
      holdCycles: 1,
      audibleEndCycles: 3,
      profile,
    };

    it('przygotowuje ogony przy starcie z cyklu, przekazuje je do timeline i resetuje orbity', async () => {
      const fake = createFakeRuntime();
      fake.renderEffectTails.mockResolvedValue([tail]);
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      expect(await engine.playTrack(plan, { startCycle: 2 })).toEqual({ ok: true });

      expect(fake.renderEffectTails).toHaveBeenCalledWith(expect.anything(), {
        cps: 0.5,
        atCycle: 2,
        isCancelled: expect.any(Function),
      });
      const runtimeClips = [
        rc(0, 6, [['pad', { patternFor: 'note("c3").room(0.8)' }]]),
      ];
      expect(fake.timelinePattern).toHaveBeenCalledWith(runtimeClips, 6, 2, [], [tail]);
      expect(fake.resetOrbitEffects).toHaveBeenCalledWith([profile]);
      expect(fake.resetOrbitEffects.mock.invocationCallOrder[0]).toBeLessThan(
        fake.playPattern.mock.invocationCallOrder[0],
      );
      expect(fake.playPattern).toHaveBeenCalledWith({
        timeline: expect.objectContaining({ startCycle: 2, effectTails: [tail] }),
      });
    });

    it('nie renderuje historii dla cyklu 0, ale czyści starą pamięć orbit', async () => {
      const fake = createFakeRuntime();
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      expect(await engine.playTrack(plan)).toEqual({ ok: true });

      expect(fake.renderEffectTails).not.toHaveBeenCalled();
      expect(fake.resetOrbitEffects).toHaveBeenCalled();
      expect(fake.timelinePattern).toHaveBeenCalledWith(expect.any(Array), 6, 0);
    });

    it('przy błędzie renderu historii startuje z zachowaniem planu 06', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const fake = createFakeRuntime();
      fake.renderEffectTails.mockRejectedValue(new Error('brak offline audio'));
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      expect(await engine.playTrack(plan, { startCycle: 2 })).toEqual({ ok: true });

      expect(fake.timelinePattern).toHaveBeenCalledWith(expect.any(Array), 6, 2);
      expect(fake.playPattern).toHaveBeenCalledTimes(1);
      expect(fake.resetOrbitEffects).toHaveBeenCalled();
      warn.mockRestore();
    });

    it('seek przygotowuje nowe ogony bez rekompilacji i resetuje orbity', async () => {
      const fake = createFakeRuntime();
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
      await engine.playTrack(plan);
      fake.renderEffectTails.mockClear();
      fake.resetOrbitEffects.mockClear();
      fake.timelinePattern.mockClear();
      fake.playPattern.mockClear();
      fake.renderEffectTails.mockResolvedValue([tail]);

      expect(await engine.seekTrack(3)).toEqual({ ok: true });

      expect(fake.renderEffectTails).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ cps: 0.5, atCycle: 3 }),
      );
      expect(fake.resetOrbitEffects).toHaveBeenCalledWith([profile]);
      expect(fake.timelinePattern).toHaveBeenCalledWith(expect.any(Array), 6, 3, [], [tail]);
      expect(fake.playPattern).toHaveBeenCalledTimes(1);
    });

    it('Stop w trakcie renderu historii nie uruchamia transportu ani nie zostawia ogonów', async () => {
      let finishRender: (value: typeof tail[]) => void = () => {};
      const fake = createFakeRuntime();
      fake.renderEffectTails.mockImplementation(
        () =>
          new Promise((resolve) => {
            finishRender = resolve;
          }),
      );
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      const starting = engine.playTrack(plan, { startCycle: 2 });
      await vi.waitFor(() => expect(fake.renderEffectTails).toHaveBeenCalledTimes(1));
      engine.stop();
      finishRender([tail]);

      expect(await starting).toEqual({ ok: true });
      expect(fake.playPattern).not.toHaveBeenCalled();
      expect(fake.resetOrbitEffects).not.toHaveBeenCalledWith([profile]);
      expect(fake.stopEffectTails).toHaveBeenCalled();
    });

    it('scrub nie renderuje historii, ale zatrzymuje stare ogony i czyści orbity', async () => {
      const fake = createFakeRuntime();
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
      await engine.preload();

      expect(await engine.beginScrub(plan, 2)).toEqual({ ok: true });

      expect(fake.renderEffectTails).not.toHaveBeenCalled();
      expect(fake.stopEffectTails).toHaveBeenCalled();
      expect(fake.resetOrbitEffects).toHaveBeenCalledWith();
      engine.endScrub();
    });
  });

  describe('scrub', () => {
    const plan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 6, blockIds: ['drums'] }],
      totalLength: 6,
    };
    type TestEvent = PatternEvent & { audibleEndCycles?: number };
    const events: TestEvent[] = [
      { at: 0, durationCycles: 4, handle: 'long' },
      { at: 3, durationCycles: 0.5, handle: 'mid' },
      { at: 5, durationCycles: 0.5, handle: 'short' },
    ];

    function createScrubFake(startNow = 100, initialEvents: TestEvent[] = events) {
      let currentNow = startNow;
      let currentEvents = initialEvents;
      const fake = createFakeRuntime();
      fake.queryEvents.mockImplementation((_pattern, from, to) =>
        currentEvents
          .filter(
            (event) =>
              event.at <= to + 1e-9 && event.at + event.durationCycles > from - 1e-9,
          )
          .sort((left, right) => left.at - right.at),
      );
      fake.queryScrubEvents.mockImplementation((_pattern, from, to) =>
        currentEvents
          .filter((event) => event.at >= from - 1e-9 && event.at <= to + 1e-9)
          .map((event) => ({
            at: event.at,
            durationCycles: event.durationCycles,
            handle: event.handle,
          })),
      );
      fake.prepareEventSlice.mockImplementation(async (event, options) => {
        const testEvent = event as TestEvent;
        const audibleEnd = testEvent.audibleEndCycles ?? event.at + event.durationCycles;
        if (options.atCycle < event.at - 1e-9 || options.atCycle >= audibleEnd - 1e-9) {
          return null;
        }
        return {
          event,
          value: { handle: event.handle, atCycle: options.atCycle },
          holdCycles: Math.max(audibleEnd - options.atCycle, 0.001),
          audibleEndCycles: audibleEnd,
        };
      });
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
        setEvents: (next: TestEvent[]) => {
          currentEvents = next;
        },
      };
    }

    it('przygotowuje track i zaczepia wycinek od pozycji kursora wewnątrz długiego zdarzenia', async () => {
      const { fake, engine } = createScrubFake();

      expect(await engine.beginScrub(plan, 2.5)).toEqual({ ok: true });

      expect(fake.evaluatePattern).toHaveBeenCalledTimes(1);
      expect(fake.evaluate).not.toHaveBeenCalled();
      expect(fake.timelinePattern).toHaveBeenCalledWith(
        [rc(0, 6, [['drums', { patternFor: 's("bd")' }]])],
        6,
        0,
      );
      expect(fake.playPattern).not.toHaveBeenCalled();
      expect(fake.beginScrubBus).toHaveBeenCalledTimes(1);
      expect(fake.prepareEventSlice).toHaveBeenCalledWith(events[0], {
        cps: 0.5,
        atCycle: 2.5,
        drySends: true,
      });
      const expectedSlice = {
        event: events[0],
        value: { handle: 'long', atCycle: 2.5 },
        holdCycles: 1.5,
        audibleEndCycles: 4,
      };
      expect(fake.playEventSlice).toHaveBeenCalledWith(
        expectedSlice,
        expect.objectContaining({
          cps: 0.5,
          atCycle: 2.5,
          drySends: true,
        }),
      );
    });

    it('na ruch wewnątrz zdarzenia gra od nowej pozycji w przód i w tył', async () => {
      const { fake, engine, setNow } = createScrubFake();
      await engine.beginScrub(plan, 1);
      fake.playEventSlice.mockClear();

      setNow(200);
      engine.updateScrub(2.5);
      await vi.waitFor(() =>
        expect(fake.playEventSlice).toHaveBeenLastCalledWith(
          expect.objectContaining({ value: { handle: 'long', atCycle: 2.5 } }),
          expect.anything(),
        ),
      );

      fake.playEventSlice.mockClear();
      setNow(300);
      engine.updateScrub(1.5);
      await vi.waitFor(() =>
        expect(fake.playEventSlice).toHaveBeenLastCalledWith(
          expect.objectContaining({ value: { handle: 'long', atCycle: 1.5 } }),
          expect.anything(),
        ),
      );
    });

    it('ogranicza częstotliwość triggerów, ale nadal przesuwa kursor', async () => {
      const { fake, engine, setNow } = createScrubFake(100);
      await engine.beginScrub(plan, 1);
      fake.playEventSlice.mockClear();

      setNow(120);
      engine.updateScrub(2);
      await Promise.resolve();
      expect(fake.playEventSlice).not.toHaveBeenCalled();

      setNow(140);
      engine.updateScrub(2.5);
      await vi.waitFor(() =>
        expect(fake.playEventSlice).toHaveBeenCalledWith(
          expect.objectContaining({ value: { handle: 'long', atCycle: 2.5 } }),
          expect.anything(),
        ),
      );
    });

    it('w przerwie wraca do przekroczonego onsetu, a wejście w ciszę wycisza wycinek', async () => {
      const { fake, engine, setNow } = createScrubFake();
      await engine.beginScrub(plan, 1);
      fake.playEventSlice.mockClear();

      setNow(200);
      engine.updateScrub(4.5);
      await vi.waitFor(() =>
        expect(fake.playEventSlice).toHaveBeenLastCalledWith(
          expect.objectContaining({ value: { handle: 'mid', atCycle: 3 } }),
          expect.objectContaining({ atCycle: 3 }),
        ),
      );

      fake.playEventSlice.mockClear();
      fake.stopScrubSlice.mockClear();
      setNow(300);
      engine.updateScrub(4.8);
      await vi.waitFor(() => expect(fake.stopScrubSlice).toHaveBeenCalledTimes(1));
      expect(fake.playEventSlice).not.toHaveBeenCalled();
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
      fake.queryEvents.mockImplementation((_pattern, from, to) =>
        events.filter(
          (event) => event.at <= to + 1e-9 && event.at + event.durationCycles > from - 1e-9,
        ),
      );
      fake.queryScrubEvents.mockImplementation((_pattern, from, to) =>
        events
          .filter((event) => event.at >= from - 1e-9 && event.at <= to + 1e-9)
          .map((event) => ({
            at: event.at,
            durationCycles: event.durationCycles,
            handle: event.handle,
          })),
      );
      fake.prepareEventSlice.mockImplementation(async (event, options) => ({
        event,
        value: { handle: event.handle, atCycle: options.atCycle },
        holdCycles: 1,
        audibleEndCycles: event.at + event.durationCycles,
      }));
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime, now: () => 100 });

      const starting = engine.beginScrub(plan, 1);
      await vi.waitFor(() => expect(fake.evaluatePattern).toHaveBeenCalledTimes(1));
      engine.updateScrub(2.5);
      resolvePattern({ pattern: 1 });

      expect(await starting).toEqual({ ok: true });
      expect(fake.beginScrubBus).toHaveBeenCalledTimes(1);
      expect(fake.playEventSlice).toHaveBeenCalledWith(
        expect.objectContaining({ value: { handle: 'long', atCycle: 2.5 } }),
        expect.anything(),
      );
    });

    it('współdzieli przygotowaną sesję z odtwarzaniem i nie rekompiluje przy ruchu', async () => {
      const { fake, engine, setNow } = createScrubFake();
      await engine.playTrack(plan);
      fake.evaluate.mockClear();
      fake.evaluatePattern.mockClear();
      fake.playPattern.mockClear();
      fake.hush.mockClear();

      const starting = engine.beginScrub(plan, 2.5);
      fake.currentCycle.mockReturnValue(1);
      expect(engine.getTrackPosition()).toBeNull();
      expect(await starting).toEqual({ ok: true });

      expect(fake.hush).toHaveBeenCalledTimes(1);
      expect(fake.evaluate).not.toHaveBeenCalled();
      expect(fake.evaluatePattern).not.toHaveBeenCalled();
      expect(fake.playPattern).not.toHaveBeenCalled();
      expect(fake.beginScrubBus).toHaveBeenCalledTimes(1);
      expect(fake.playEventSlice).toHaveBeenCalledWith(
        expect.objectContaining({ value: { handle: 'long', atCycle: 2.5 } }),
        expect.anything(),
      );

      engine.endScrub();
      expect(fake.endScrubBus).toHaveBeenCalledTimes(1);
      setNow(200);
      engine.updateScrub(4);
      await Promise.resolve();
      expect(fake.playEventSlice).toHaveBeenCalledTimes(1);
    });

    it('reuse przygotowanego tracka po Stopie i po kolejnym scrubie', async () => {
      const { fake, engine } = createScrubFake();
      await engine.beginScrub(plan, 2.5);
      engine.endScrub();
      engine.stop();
      fake.evaluatePattern.mockClear();
      fake.timelinePattern.mockClear();
      fake.beginScrubBus.mockClear();

      expect(await engine.beginScrub(plan, 2.5)).toEqual({ ok: true });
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
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime, now: () => 100 });

      const starting = engine.beginScrub(plan, 2);
      engine.endScrub();
      engine.updateScrub(4);
      resolvePattern({ pattern: 1 });

      expect(await starting).toEqual({ ok: true });
      expect(fake.beginScrubBus).not.toHaveBeenCalled();
      expect(fake.playEventSlice).not.toHaveBeenCalled();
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
      expect(fake.queryEvents).not.toHaveBeenCalled();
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
      fake.queryEvents.mockImplementation((_pattern, from, to) =>
        events
          .filter((event) => event.at <= to + 1e-9 && event.at + event.durationCycles > from - 1e-9)
          .sort((left, right) => left.at - right.at),
      );
      fake.prepareEventSlice.mockImplementation(async (event, options) => ({
        event,
        value: { handle: event.handle, atCycle: options.atCycle },
        holdCycles: 1,
        audibleEndCycles: event.at + event.durationCycles,
      }));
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
      await engine.beginScrub(plan, 2.5);
      const calls = fake.queryEvents.mock.calls.length;
      engine.stop();

      expect(fake.endScrubBus).toHaveBeenCalledTimes(1);
      engine.updateScrub(4);
      expect(fake.queryEvents).toHaveBeenCalledTimes(calls);
      expect(fake.playEventSlice).toHaveBeenCalledTimes(1);
      expect(fake.playPattern).not.toHaveBeenCalled();
    });

    it('endScrub w trakcie asynchronicznego przygotowania wycinka nie odtwarza go', async () => {
      let finishPrepare: (value: PreparedEventSlice | null) => void = () => {};
      const { fake, engine, setNow } = createScrubFake();
      await engine.beginScrub(plan, 1);
      fake.playEventSlice.mockClear();
      fake.prepareEventSlice.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishPrepare = resolve;
          }),
      );

      setNow(200);
      engine.updateScrub(2.5);
      await vi.waitFor(() => expect(fake.prepareEventSlice).toHaveBeenCalledTimes(2));
      engine.endScrub();
      finishPrepare({
        event: events[0],
        value: { handle: 'long', atCycle: 2.5 },
        holdCycles: 1.5,
        audibleEndCycles: 4,
      });
      await Promise.resolve();

      expect(fake.playEventSlice).not.toHaveBeenCalled();
    });
  });

  describe('tryb bufora', () => {
    const plan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 8, blockIds: ['drums'] }],
      totalLength: 8,
    };
    const transform = {
      mode: 'tape' as const,
      rate: 0.5,
      reverse: false,
      grainMs: 60,
      density: 4,
    };
    const fakeBuffer = (range = { fromCycle: 0, toCycle: 8 }) =>
      ({
        buffer: {
          length: Math.round(((range.toCycle - range.fromCycle) / 0.5) * 48000),
          numberOfChannels: 2,
          sampleRate: 48000,
          duration: (range.toCycle - range.fromCycle) / 0.5,
        } as AudioBuffer,
        sampleRate: 48000,
        range,
        cps: 0.5,
        sourceSeconds: (range.toCycle - range.fromCycle) / 0.5,
        peak: 0.5,
        renderMs: 10,
      });

    it('renderuje bufor i odtwarza go bez żywego schedulera, catch-upu i ogonów efektów', async () => {
      let now = 1000;
      const rendered = fakeBuffer();
      const fake = createFakeRuntime();
      fake.renderTimelineBuffer.mockResolvedValue(rendered);
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime, now: () => now });

      const result = await engine.playTrack(plan, {
        startCycle: 2,
        buffer: { range: { fromCycle: 0, toCycle: 8 }, transform },
      });

      expect(result).toEqual({ ok: true });
      expect(fake.renderTimelineBuffer).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ cps: 0.5, fromCycle: 0, toCycle: 8 }),
      );
      expect(fake.startBufferPlayback).toHaveBeenCalledWith(rendered, {
        startCycle: 2,
        transform,
      });
      expect(fake.playPattern).not.toHaveBeenCalled();
      expect(fake.queryEvents).not.toHaveBeenCalled();
      expect(fake.prepareEventSlice).not.toHaveBeenCalled();
      expect(fake.renderEffectTails).not.toHaveBeenCalled();
      expect(fake.resetOrbitEffects).toHaveBeenCalled();
      expect(fake.timelinePattern).toHaveBeenCalledWith(
        [rc(0, 8, [['drums', { patternFor: 's("bd")' }]])],
        8,
        0,
      );

      fake.getBufferPlaybackPosition.mockReturnValue({
        sourceSeconds: 4,
        atMs: 1000,
        rate: 1,
        reverse: false,
        playing: true,
      });
      now = 3000;
      expect(engine.getTrackPosition()).toEqual({ cycle: 3, totalLength: 8 });
      expect(fake.currentCycle).not.toHaveBeenCalled();
    });

    it('cache' + "'" + 'uje bufor, unieważnia po zmianie zakresu i czyści na żądanie', async () => {
      const fake = createFakeRuntime();
      fake.renderTimelineBuffer
        .mockResolvedValueOnce(fakeBuffer())
        .mockResolvedValueOnce(fakeBuffer({ fromCycle: 2, toCycle: 6 }))
        .mockResolvedValueOnce(fakeBuffer());
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      await engine.playTrack(plan, { buffer: { range: { fromCycle: 0, toCycle: 8 }, transform } });
      expect(fake.renderTimelineBuffer).toHaveBeenCalledTimes(1);
      await engine.playTrack(plan, {
        startCycle: 3,
        buffer: { range: { fromCycle: 0, toCycle: 8 }, transform },
      });
      expect(fake.renderTimelineBuffer).toHaveBeenCalledTimes(1);

      const excerpt = await engine.playTrack(plan, {
        startCycle: 2,
        buffer: { range: { fromCycle: 2, toCycle: 6 }, transform },
      });
      expect(excerpt).toEqual({ ok: true });
      expect(fake.renderTimelineBuffer).toHaveBeenCalledTimes(2);

      engine.clearBufferCache();
      await engine.playTrack(plan, { buffer: { range: { fromCycle: 0, toCycle: 8 }, transform } });
      expect(fake.renderTimelineBuffer).toHaveBeenCalledTimes(3);
    });

    it('waliduje zakres i pozycję startową przed uruchomieniem czegokolwiek', async () => {
      const fake = createFakeRuntime();
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      const outside = await engine.playTrack(plan, {
        startCycle: 0,
        buffer: { range: { fromCycle: 2, toCycle: 6 }, transform },
      });
      expect(outside).toEqual({
        ok: false,
        error: 'Cykl startowy musi należeć do wybranego wycinka bufora.',
      });
      const invalid = await engine.playTrack(plan, {
        buffer: { range: { fromCycle: 4, toCycle: 4 }, transform },
      });
      expect(invalid.ok).toBe(false);
      expect(fake.renderTimelineBuffer).not.toHaveBeenCalled();
      expect(fake.startBufferPlayback).not.toHaveBeenCalled();
    });

    it('seek w trybie bufora przeskakuje kursor bez rekompilacji i przycina do zakresu', async () => {
      const fake = createFakeRuntime();
      fake.renderTimelineBuffer.mockResolvedValue(fakeBuffer({ fromCycle: 2, toCycle: 6 }));
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
      await engine.playTrack(plan, {
        startCycle: 2,
        buffer: { range: { fromCycle: 2, toCycle: 6 }, transform },
      });
      fake.timelinePattern.mockClear();
      fake.playPattern.mockClear();
      fake.queryEvents.mockClear();
      fake.renderEffectTails.mockClear();

      expect(await engine.seekTrack(4)).toEqual({ ok: true });
      expect(fake.seekBufferPlayback).toHaveBeenLastCalledWith(4);
      expect(await engine.seekTrack(7)).toEqual({ ok: true });
      expect(fake.seekBufferPlayback).toHaveBeenLastCalledWith(5.999999);
      expect(fake.timelinePattern).not.toHaveBeenCalled();
      expect(fake.playPattern).not.toHaveBeenCalled();
      expect(fake.queryEvents).not.toHaveBeenCalled();
      expect(fake.renderEffectTails).not.toHaveBeenCalled();

      engine.updateTrackTransform({ ...transform, mode: 'granular', rate: 1.2, reverse: true });
      expect(fake.updateBufferPlayback).toHaveBeenCalledWith({
        mode: 'granular',
        rate: 1.2,
        reverse: true,
        grainMs: 60,
        density: 4,
      });
    });

    it('Stop w trakcie renderu odrzuca spóźniony bufor i nie zostawia głosu', async () => {
      let finishRender: (value: ReturnType<typeof fakeBuffer>) => void = () => {};
      const fake = createFakeRuntime();
      fake.renderTimelineBuffer.mockImplementation(
        () =>
          new Promise((resolve) => {
            finishRender = resolve;
          }),
      );
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      const playing = engine.playTrack(plan, { buffer: { transform } });
      await vi.waitFor(() => expect(fake.renderTimelineBuffer).toHaveBeenCalledTimes(1));
      engine.stop();
      finishRender(fakeBuffer());

      expect(await playing).toEqual({ ok: true });
      expect(fake.startBufferPlayback).not.toHaveBeenCalled();
      expect(fake.stopBufferPlayback).toHaveBeenCalled();
      expect(engine.getTrackPosition()).toBeNull();
    });

    it('nieudany render zwraca błąd i nie startuje odtwarzania', async () => {
      const fake = createFakeRuntime();
      fake.renderTimelineBuffer.mockResolvedValue(null);
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });

      expect(await engine.playTrack(plan, { buffer: { transform } })).toEqual({
        ok: false,
        error: 'Nie udało się wyrenderować bufora timeline\u2019u.',
      });
      expect(fake.startBufferPlayback).not.toHaveBeenCalled();
    });

    it('scrub zatrzymuje głos bufora, zachowuje sesję i wznawia bufor po seeku', async () => {
      const fake = createFakeRuntime();
      fake.renderTimelineBuffer.mockResolvedValue(fakeBuffer());
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
      await engine.playTrack(plan, {
        startCycle: 2,
        buffer: { range: { fromCycle: 0, toCycle: 8 }, transform },
      });
      fake.stopBufferPlayback.mockClear();
      fake.renderTimelineBuffer.mockClear();
      fake.startBufferPlayback.mockClear();

      expect(await engine.beginScrub(plan, 2.5)).toEqual({ ok: true });
      expect(fake.stopBufferPlayback).toHaveBeenCalled();
      expect(fake.beginScrubBus).toHaveBeenCalled();
      engine.endScrub();

      expect(await engine.seekTrack(5)).toEqual({ ok: true });
      expect(fake.startBufferPlayback).toHaveBeenLastCalledWith(expect.anything(), {
        startCycle: 5,
        transform,
      });
      expect(fake.renderTimelineBuffer).not.toHaveBeenCalled();
      expect(fake.playPattern).not.toHaveBeenCalled();
    });

    it('powrót do live zatrzymuje bufor i nie używa bufora w playTrack z listy', async () => {
      const fake = createFakeRuntime();
      fake.renderTimelineBuffer.mockResolvedValue(fakeBuffer());
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
      await engine.playTrack(plan, { buffer: { transform } });
      fake.stopBufferPlayback.mockClear();
      fake.playPattern.mockClear();

      expect(await engine.playTrack(plan, { startCycle: 0 })).toEqual({ ok: true });
      expect(fake.stopBufferPlayback).toHaveBeenCalled();
      expect(fake.playPattern).toHaveBeenCalledTimes(1);
      expect(fake.startBufferPlayback).toHaveBeenCalledTimes(1);

      fake.updateBufferPlayback.mockClear();
      engine.updateTrackTransform(transform);
      expect(fake.updateBufferPlayback).not.toHaveBeenCalled();
    });
  });
  describe('mikser i eksport', () => {
    const basePlan = {
      cpm: 30,
      blocks: [{ id: 'drums', name: 'Drums', code: 's("bd")' }],
      clips: [{ start: 0, length: 4, blockIds: ['drums'] }],
      totalLength: 4,
    };
    const mixedPlan = {
      ...basePlan,
      mixer: {
        master: { gain: 0.9, extra: {} },
        channels: {
          drums: {
            gain: 0.5,
            pan: -0.25,
            mute: false,
            solo: false,
            room: 0.2,
            extra: {},
          },
        },
        extra: {},
      },
    };

    it('updateTrackMix aktualizuje live bez restartu i bez rekompilacji bloków', async () => {
      const fake = createFakeRuntime();
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
      await engine.playTrack(basePlan);
      fake.timelinePattern.mockClear();
      fake.evaluatePattern.mockClear();
      fake.playPattern.mockClear();
      fake.hush.mockClear();

      const result = engine.updateTrackMix(mixedPlan);

      expect(result).toEqual({ bufferInvalidated: false });
      expect(fake.timelinePattern).not.toHaveBeenCalled();
      expect(fake.evaluatePattern).not.toHaveBeenCalled();
      expect(fake.playPattern).not.toHaveBeenCalled();
      expect(fake.hush).not.toHaveBeenCalled();
      expect(fake.setTrackMix).toHaveBeenLastCalledWith({
        masterGain: 0.9,
        occurrences: {
          '0:drums': {
            gain: 0.5,
            pan: -0.25,
            mute: false,
            solo: false,
            room: 0.2,
            delay: undefined,
            audible: true,
          },
        },
      });
    });

    it('zmiana miksu unieważnia gotowy bufor i wymaga ponownego renderu', async () => {
      const fake = createFakeRuntime();
      fake.renderTimelineBuffer.mockResolvedValue({
        buffer: { length: 384000, numberOfChannels: 2, sampleRate: 48000, duration: 8 } as AudioBuffer,
        sampleRate: 48000,
        range: { fromCycle: 0, toCycle: 4 },
        cps: 0.5,
        sourceSeconds: 8,
        peak: 0.5,
        renderMs: 10,
      });
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
      await engine.playTrack(basePlan, {
        buffer: {
          range: { fromCycle: 0, toCycle: 4 },
          transform: { mode: 'tape', rate: 1, reverse: false, grainMs: 60, density: 4 },
        },
      });
      expect(fake.renderTimelineBuffer).toHaveBeenCalledTimes(1);
      fake.stopBufferPlayback.mockClear();

      expect(engine.updateTrackMix(mixedPlan)).toEqual({ bufferInvalidated: true });
      expect(fake.stopBufferPlayback).toHaveBeenCalled();
      expect(fake.timelinePattern).toHaveBeenCalledTimes(1);
      expect(fake.evaluatePattern).toHaveBeenCalledTimes(1);

      expect(
        await engine.playTrack(mixedPlan, {
          buffer: {
            range: { fromCycle: 0, toCycle: 4 },
            transform: { mode: 'tape', rate: 1, reverse: false, grainMs: 60, density: 4 },
          },
        }),
      ).toEqual({ ok: true });
      expect(fake.renderTimelineBuffer).toHaveBeenCalledTimes(2);
      expect(fake.renderTimelineBuffer).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ masterGain: 0.9 }),
      );
    });

    it('eksportuje pełny miks, normalizuje opcjonalnie i zatrzymuje odtwarzanie', async () => {
      const fake = createFakeRuntime();
      const left = Float32Array.from([0.5, -0.25, 0, 0]);
      const right = Float32Array.from([0.25, 0, 0, 0]);
      const exportBuffer = {
        length: 4,
        numberOfChannels: 2,
        sampleRate: 48000,
        duration: 4 / 48000,
        getChannelData: (channel: number) => (channel === 0 ? left : right),
      } as AudioBuffer;
      fake.renderTimelineExport.mockResolvedValue({
        buffer: exportBuffer,
        sampleRate: 48000,
        range: { fromCycle: 0, toCycle: 4 },
        cps: 0.5,
        sourceSeconds: 8,
        tailSeconds: 0,
        peak: 0.5,
        normalizedGain: 1,
        renderMs: 10,
      });
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
      await engine.playTrack(basePlan);
      fake.hush.mockClear();
      fake.playPattern.mockClear();

      const result = await engine.exportTrackAudio(mixedPlan, {
        includeTail: true,
        normalize: true,
      });

      expect(fake.hush).toHaveBeenCalled();
      expect(fake.playPattern).not.toHaveBeenCalled();
      expect(fake.renderTimelineExport).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          cps: 0.5,
          fromCycle: 0,
          toCycle: 4,
          includeTail: true,
          masterGain: 0.9,
        }),
      );
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.rendered.normalizedGain).toBeCloseTo(10 ** (-1 / 20) / 0.5);
        expect(result.rendered.peak).toBe(0.5);
        expect(Math.max(...left.map(Math.abs))).toBeCloseTo(10 ** (-1 / 20));
        expect(Math.max(...right.map(Math.abs))).toBeCloseTo(10 ** (-1 / 20) * 0.5);
      }
    });

    it('waliduje zakres eksportu i zwraca błąd po anulowaniu', async () => {
      const fake = createFakeRuntime();
      const engine = new AudioEngine({ loadStrudel: async () => fake.runtime });
      expect(await engine.exportTrackAudio({ ...basePlan, clips: [] }, { includeTail: false })).toEqual({
        ok: false,
        error: 'Track nie zawiera żadnych bloków.',
      });
      expect(
        await engine.exportTrackAudio(basePlan, {
          range: { fromCycle: 2, toCycle: 1 },
          includeTail: false,
        }),
      ).toEqual({
        ok: false,
        error: 'Zakres eksportu musi spełniać 0 ≤ od < do ≤ 4.',
      });
      let finish: (value: null) => void = () => {};
      fake.renderTimelineExport.mockImplementation(
        () => new Promise((resolve) => { finish = resolve; }),
      );
      const pending = engine.exportTrackAudio(basePlan, { includeTail: false });
      await vi.waitFor(() => expect(fake.renderTimelineExport).toHaveBeenCalled());
      engine.cancelExport();
      finish(null);
      expect(await pending).toEqual({ ok: false, error: 'Eksport został anulowany.' });
    });
  });

});
