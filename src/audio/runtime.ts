import * as core from '@strudel/core';
import * as edo from '@strudel/edo';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import * as webaudio from '@strudel/webaudio';
import {
  aliasBank,
  getADSRValues,
  getAudioContext,
  getDefaultValue,
  getParamADSR,
  getSampleBuffer,
  getSound,
  getSuperdoughAudioController,
  initAudioOnFirstClick,
  registerSound,
  registerSynthSounds,
  registerZZFXSounds,
  samples,
  superdough,
  webaudioRepl,
  type AudioOrbitLike,
  type StrudelRepl,
} from '@strudel/webaudio';
import { transpiler } from '@strudel/transpiler';
import { miniAllStrings } from '@strudel/mini';
import {
  evalScope,
  evaluate as evaluateCode,
  Fraction,
  Hap,
  isPattern,
  Pattern,
  pure,
  setClockTime,
  setTime,
  silence,
  stack,
  TimeSpan,
  type HapLike,
  type QueryState,
} from '@strudel/core';
import {
  envelopeLevelAt,
  RETRIGGER_FADE_IN_SECONDS,
  RETRIGGER_MIN_HOLD_CYCLES,
  samplePositionAt,
  sampleSliceSeconds,
} from '../domain/retrigger';
import { SCRUB_BUS_FADE_MS, SCRUB_LEAD_SECONDS } from '../domain/scrub';
import { prebakeSounds } from './prebake';
import type {
  PatternClip,
  PatternEvent,
  PreparedEventSlice,
  RetriggerOptions,
  ScrubEvent,
  StrudelInitOptions,
  StrudelRuntime,
} from './types';

let repl: StrudelRepl | null = null;
let initDone: Promise<unknown> | null = null;
let configured = false;

interface ScrubVoice {
  orbitNumber: number;
  orbit: AudioOrbitLike;
  gain: GainNode;
}

interface RetriggerSoundSpec {
  buffer: AudioBuffer;
  playbackRate: number;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  offsetSeconds: number;
  envelope: [number, number, number, number];
  maxGain: number;
  holdSeconds: number;
}

const RETRIGGER_SOUND_KEY = '__str_blocks_retrigger';
const SAMPLE_DEFAULT_ADSR: readonly [number, number, number, number] = [0.001, 0.001, 1, 0.01];
const SYNTH_DEFAULT_ADSR: readonly [number, number, number, number] = [0.001, 0.05, 0.6, 0.01];
const SOUNDFONT_DEFAULT_ADSR: readonly [number, number, number, number] = [0.001, 0.001, 1, 0.01];
const RETRIGGER_SOUND_DATA = { type: 'retrigger', prebake: true } as const;

let scrubGeneration = 0;
let scrubActive = false;
let scrubVoices: ScrubVoice[] = [];
let retriggerSoundRegistered = false;
let nextScrubOrbit = 100000;
const SCRUB_QUERY_PAD = 1e-6;
const SCRUB_QUERY_TOLERANCE = 1e-9;

function requireRepl(): StrudelRepl {
  if (!repl) {
    throw new Error('Silnik Strudel nie jest gotowy.');
  }
  return repl;
}

function hushGlobal(): void {
  repl?.stop();
}

function evaluateGlobal(code: string, autoplay = true): Promise<unknown> {
  return requireRepl().evaluate(code, autoplay);
}

async function evaluatePatternGlobal(code: string): Promise<unknown> {
  const trimmed = code.trim();
  if (!trimmed) {
    throw new Error('Kod bloku jest pusty.');
  }
  const { pattern } = await evaluateCode(trimmed, transpiler);
  if (!isPattern(pattern)) {
    throw new Error('Kod bloku nie zwraca patternu Strudel.');
  }
  return pattern;
}

function timelinePatternGlobal(
  clips: PatternClip[],
  totalLength: number,
  startCycle = 0,
  catchUp?: PreparedEventSlice[],
): unknown {
  if (!Number.isInteger(totalLength) || totalLength < 1) {
    throw new Error('Długość timeline\u2019u musi być dodatnią liczbą całkowitą.');
  }
  if (!Number.isInteger(startCycle) || startCycle < 0 || startCycle >= totalLength) {
    throw new Error('Cykl startowy musi być liczbą całkowitą z zakresu 0..totalLength-1.');
  }
  const normalized = clips.filter((clip) => clip.length > 0);
  if (normalized.length === 0) {
    return silence;
  }
  const parts = normalized.map((clip) => {
    const clipPattern = clip.patterns.length === 0 ? silence : stack(...clip.patterns);
    const start = Fraction(clip.start).div(totalLength);
    const stop = Fraction(clip.start + clip.length).div(totalLength);
    return pure(clipPattern).compress(start, stop);
  });
  const timeline = stack(...parts).slow(totalLength).restartJoin();
  const shifted = startCycle === 0 ? timeline : timeline.early(startCycle);
  if (!catchUp || catchUp.length === 0) {
    return shifted;
  }
  const ordered = catchUp
    .filter((slice) => Number.isFinite(slice.holdCycles) && slice.holdCycles > 0)
    .slice()
    .sort((left, right) => left.event.at - right.event.at);
  if (ordered.length === 0) {
    return shifted;
  }
  const base = shifted as unknown as {
    query(state: QueryState): HapLike[];
    _steps?: unknown;
  };
  return new Pattern((state: QueryState) => {
    const haps = base.query(state);
    const queryBegin = Number(state.span.begin.valueOf());
    const queryEnd = Number(state.span.end.valueOf());
    if (!Number.isFinite(queryBegin) || !Number.isFinite(queryEnd) || queryBegin > 0 || queryEnd <= 0) {
      return haps;
    }
    for (const slice of ordered) {
      const hold = Math.max(slice.holdCycles, RETRIGGER_MIN_HOLD_CYCLES);
      const partBegin = Math.max(0, queryBegin);
      const partEnd = Math.min(hold, queryEnd);
      if (partEnd <= partBegin) {
        continue;
      }
      const whole = new TimeSpan(0, hold);
      const part = new TimeSpan(partBegin, partEnd);
      haps.push(new Hap(whole, part, { ...slice.value }, { catchUp: true }));
    }
    return haps;
  }, base._steps);
}

function playPatternGlobal(pattern: unknown): Promise<unknown> {
  return requireRepl().setPattern(pattern, true);
}

interface QueryablePattern {
  queryArc(begin: number, end: number, options?: Record<string, unknown>): HapLike[];
}

function queryScrubEventsGlobal(
  pattern: unknown,
  fromCycle: number,
  toCycle: number,
  cps: number,
): ScrubEvent[] {
  if (
    !Number.isFinite(fromCycle) ||
    !Number.isFinite(toCycle) ||
    !Number.isFinite(cps) ||
    cps <= 0 ||
    toCycle < fromCycle
  ) {
    return [];
  }
  const queryable = pattern as Partial<QueryablePattern> | null;
  if (!queryable || typeof queryable.queryArc !== 'function') {
    return [];
  }
  const haps = queryable.queryArc(fromCycle, toCycle + SCRUB_QUERY_PAD, { _cps: cps });
  const events: ScrubEvent[] = [];
  for (const hap of haps) {
    if (!hap.hasOnset()) {
      continue;
    }
    const at = Number(hap.whole.begin.valueOf());
    const end = Number(hap.whole.end.valueOf());
    if (
      !Number.isFinite(at) ||
      at < fromCycle - SCRUB_QUERY_TOLERANCE ||
      at > toCycle + SCRUB_QUERY_TOLERANCE
    ) {
      continue;
    }
    const durationCycles = Number.isFinite(end) && end > at ? end - at : Number(hap.duration) || 0;
    events.push({ at, durationCycles, handle: hap });
  }
  events.sort((left, right) => left.at - right.at);
  return events;
}

function finiteNumber(value: unknown, fallback?: number): number | undefined {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function queryEventsGlobal(
  pattern: unknown,
  fromCycle: number,
  toCycle: number,
  cps: number,
): PatternEvent[] {
  if (
    !Number.isFinite(fromCycle) ||
    !Number.isFinite(toCycle) ||
    !Number.isFinite(cps) ||
    cps <= 0 ||
    toCycle < fromCycle
  ) {
    return [];
  }
  const queryable = pattern as Partial<QueryablePattern> | null;
  if (!queryable || typeof queryable.queryArc !== 'function') {
    return [];
  }
  let haps: HapLike[];
  try {
    haps = queryable.queryArc(fromCycle, toCycle + SCRUB_QUERY_PAD, { _cps: cps });
  } catch {
    return [];
  }
  const events: PatternEvent[] = [];
  for (const hap of haps) {
    if (!hap || !hap.whole) {
      continue;
    }
    const at = Number(hap.whole.begin.valueOf());
    const end = Number(hap.whole.end.valueOf());
    if (!Number.isFinite(at) || !Number.isFinite(end) || at > toCycle + SCRUB_QUERY_TOLERANCE) {
      continue;
    }
    const rawDuration = hap.duration as unknown;
    const hapDuration =
      typeof rawDuration === 'number'
        ? rawDuration
        : Number((rawDuration as { valueOf?: () => number } | null)?.valueOf?.() ?? rawDuration);
    const durationCycles =
      Number.isFinite(hapDuration) && hapDuration > 0
        ? hapDuration
        : end > at
          ? end - at
          : 0;
    events.push({ at, durationCycles, handle: hap });
  }
  events.sort((left, right) => left.at - right.at);
  return events;
}

function readHapValue(handle: unknown): Record<string, unknown> | null {
  const hap = handle as Partial<HapLike> | null;
  if (!hap || !hap.value) {
    return null;
  }
  if (typeof hap.ensureObjectValue === 'function') {
    try {
      hap.ensureObjectValue();
    } catch {
      return null;
    }
  }
  const source = hap.value;
  if (!source || typeof source !== 'object') {
    return null;
  }
  return { ...(source as Record<string, unknown>) };
}

function clampLevel(level: number): number {
  if (!Number.isFinite(level)) {
    return 0;
  }
  return Math.min(1, Math.max(0, level));
}

function applyRetriggerEnvelope(
  value: Record<string, unknown>,
  level: number,
  inTail: boolean,
  hasExplicitRelease: boolean,
): void {
  const rawGain = finiteNumber(value.gain);
  const defaultGain = finiteNumber(getDefaultValue('gain'), 0.8) ?? 0.8;
  value.gain = (rawGain ?? defaultGain) * clampLevel(level);
  value.attack = RETRIGGER_FADE_IN_SECONDS;
  value.decay = 0.001;
  value.sustain = 1;
  if (inTail) {
    value.release = RETRIGGER_FADE_IN_SECONDS;
  } else if (!hasExplicitRelease) {
    delete value.release;
  }
}

function ensureRetriggerSoundRegistered(): void {
  if (retriggerSoundRegistered) {
    return;
  }
  try {
    if (!getSound(RETRIGGER_SOUND_KEY)) {
      registerSound(
        RETRIGGER_SOUND_KEY,
        async (time, value, onEnded) => {
          const rawSpec = value.__retriggerSpec;
          const spec =
            rawSpec && typeof rawSpec === 'object' ? (rawSpec as RetriggerSoundSpec) : undefined;
          if (!spec || !Number.isFinite(time)) {
            return undefined;
          }
          const context = getAudioContext();
          const source = context.createBufferSource();
          source.buffer = spec.buffer;
          source.playbackRate.value = spec.playbackRate;
          if (spec.loop) {
            source.loop = true;
            source.loopStart = spec.loopStart;
            source.loopEnd = spec.loopEnd;
          }
          const gain = context.createGain();
          const requestedDuration = finiteNumber(value.duration);
          const holdSeconds =
            requestedDuration !== undefined && requestedDuration > 0
              ? requestedDuration
              : Math.max(spec.holdSeconds, 0.001);
          const holdEnd = time + holdSeconds;
          const [attack, decay, sustain, release] = spec.envelope;
          getParamADSR(
            gain.gain,
            attack,
            decay,
            sustain,
            release,
            0,
            Math.max(0.0001, spec.maxGain),
            time,
            holdEnd,
            'linear',
          );
          const envEnd = holdEnd + release + 0.01;
          const maxOffset = Math.max(0, spec.buffer.duration - 0.001);
          const offset = Math.min(Math.max(0, spec.offsetSeconds), maxOffset);
          source.onended = () => {
            try {
              source.disconnect();
            } catch {
              void 0;
            }
            try {
              gain.disconnect();
            } catch {
              void 0;
            }
            onEnded();
          };
          source.connect(gain);
          source.start(time, offset);
          source.stop(envEnd);
          const stop = (releaseTime?: number) => {
            try {
              source.stop(releaseTime);
            } catch {
              void 0;
            }
          };
          return { node: gain, nodes: { source: [source] }, stop };
        },
        RETRIGGER_SOUND_DATA,
      );
    }
    retriggerSoundRegistered = true;
  } catch (error) {
    console.warn('Nie udało się zarejestrować źródła retriggeru', error);
  }
}

async function prepareSoundfontSlice(
  event: PatternEvent,
  options: RetriggerOptions,
  value: Record<string, unknown>,
  working: Record<string, unknown>,
  soundName: string,
  sound: ReturnType<typeof getSound>,
  elapsedSeconds: number,
): Promise<PreparedEventSlice | null> {
  const data = sound?.data;
  const fonts = Array.isArray(data?.fonts) ? (data.fonts as unknown[]) : [];
  if (fonts.length === 0) {
    return null;
  }
  const rawIndex = Number(value.n);
  const index = Number.isFinite(rawIndex)
    ? ((Math.round(rawIndex) % fonts.length) + fonts.length) % fonts.length
    : 0;
  const font = fonts[index];
  if (typeof font !== 'string') {
    return null;
  }
  ensureRetriggerSoundRegistered();
  const context = getAudioContext();
  const { getFontBufferSource } = await import('@strudel/soundfonts');
  const template = await getFontBufferSource(font, { ...working, s: soundName }, context);
  const buffer = template.buffer;
  const bufferDuration = buffer?.duration ?? 0;
  const playbackRate = finiteNumber(template.playbackRate?.value, 1) ?? 1;
  if (!buffer || !(bufferDuration > 0) || !(playbackRate > 0)) {
    return null;
  }
  const loop = Boolean(template.loop);
  const loopStart = Math.max(0, finiteNumber(template.loopStart, 0) ?? 0);
  const loopEnd = Math.max(loopStart, Math.min(bufferDuration, finiteNumber(template.loopEnd, bufferDuration) ?? bufferDuration));
  const eventGateSeconds = event.durationCycles / options.cps;
  const releaseSeconds = finiteNumber(value.release) ?? 0.01;
  const audibleEndSeconds = eventGateSeconds + releaseSeconds;
  if (elapsedSeconds >= audibleEndSeconds - 1e-6) {
    return null;
  }
  const position = samplePositionAt({
    bufferDuration,
    elapsedSeconds,
    playbackRate,
    begin: 0,
    end: 1,
    loop,
    loopBegin: loopStart / bufferDuration,
    loopEnd: loopEnd / bufferDuration,
  });
  if (!position || position.ended) {
    return null;
  }
  const inTail = elapsedSeconds >= eventGateSeconds - 1e-6;
  const originalEnv = getADSRValues(
    [value.attack, value.decay, value.sustain, value.release],
    'linear',
    SOUNDFONT_DEFAULT_ADSR,
  );
  const level = clampLevel(
    envelopeLevelAt(
      {
        attack: originalEnv[0],
        decay: originalEnv[1],
        sustain: originalEnv[2],
        release: originalEnv[3],
        gateSeconds: eventGateSeconds,
      },
      elapsedSeconds,
    ),
  );
  const rewritten = elapsedSeconds > 1e-6 || inTail;
  const envelope: [number, number, number, number] = rewritten
    ? [
        RETRIGGER_FADE_IN_SECONDS,
        0.001,
        1,
        inTail ? RETRIGGER_FADE_IN_SECONDS : originalEnv[3],
      ]
    : [originalEnv[0], originalEnv[1], originalEnv[2], originalEnv[3]];
  const maxGain = 0.3 * (rewritten ? level : 1);
  const spec: RetriggerSoundSpec = {
    buffer,
    playbackRate,
    loop,
    loopStart,
    loopEnd,
    offsetSeconds: position.begin * bufferDuration,
    envelope,
    maxGain,
    holdSeconds: Math.max(eventGateSeconds - Math.min(elapsedSeconds, eventGateSeconds), 0.001),
  };
  working.s = RETRIGGER_SOUND_KEY;
  working.__retriggerSpec = spec;
  working.release = envelope[3];
  delete working.bank;
  delete working.source;
  if (options.drySends) {
    working.room = 0;
    working.delay = 0;
  }
  const remainingSeconds = inTail
    ? audibleEndSeconds - elapsedSeconds
    : Math.max(eventGateSeconds - elapsedSeconds, 0);
  return {
    event,
    value: working,
    holdCycles: Math.max(remainingSeconds * options.cps, RETRIGGER_MIN_HOLD_CYCLES),
    audibleEndCycles: event.at + audibleEndSeconds * options.cps,
  };
}

async function prepareEventSliceGlobal(
  event: PatternEvent,
  options: RetriggerOptions,
): Promise<PreparedEventSlice | null> {
  try {
    if (
      !event ||
      !Number.isFinite(event.at) ||
      !Number.isFinite(event.durationCycles) ||
      event.durationCycles <= 0 ||
      !Number.isFinite(options.cps) ||
      options.cps <= 0 ||
      !Number.isFinite(options.atCycle)
    ) {
      return null;
    }
    const value = readHapValue(event.handle);
    if (!value) {
      return null;
    }
    const elapsedSeconds = Math.max(0, options.atCycle - event.at) / options.cps;
    if (!Number.isFinite(elapsedSeconds)) {
      return null;
    }
    const eventGateSeconds = event.durationCycles / options.cps;
    const rawS = typeof value.s === 'string' ? value.s : undefined;
    const rawBank = typeof value.bank === 'string' ? value.bank : undefined;
    const soundName = rawS ? (rawBank ? `${rawBank}_${rawS}` : rawS) : 'triangle';
    const sound = getSound(soundName);
    const soundType = typeof sound?.data?.type === 'string' ? sound.data.type : 'synth';
    const working: Record<string, unknown> = { ...value };
    delete working.bank;
    working.s = soundName;
    if (options.drySends) {
      working.room = 0;
      working.delay = 0;
    }

    if (soundType === 'sample' && sound?.data?.samples) {
      const metadataValue: Record<string, unknown> = { ...working };
      const sample = await getSampleBuffer(metadataValue, sound.data.samples);
      const bufferDuration = sample.buffer?.duration ?? 0;
      const playbackRate = sample.playbackRate;
      if (!(bufferDuration > 0) || !(playbackRate > 0)) {
        return null;
      }
      const loop = Boolean(value.loop);
      const hasExplicitRelease = value.release != null;
      const naturalPlayback = value.clip == null && !loop && !hasExplicitRelease;
      const originalBegin = finiteNumber(value.begin, 0) ?? 0;
      const originalEnd = finiteNumber(value.end, 1) ?? 1;
      let sourceHoldSeconds: number;
      let releaseSeconds: number;
      if (naturalPlayback) {
        sourceHoldSeconds =
          sampleSliceSeconds({
            bufferDuration,
            playbackRate,
            begin: originalBegin,
            end: originalEnd,
          }) ?? 0;
        releaseSeconds = 0.01;
      } else {
        sourceHoldSeconds = eventGateSeconds;
        releaseSeconds = finiteNumber(value.release, 0.01) ?? 0.01;
      }
      if (!(sourceHoldSeconds > 0)) {
        return null;
      }
      const audibleEndSeconds = sourceHoldSeconds + releaseSeconds;
      if (elapsedSeconds >= audibleEndSeconds - 1e-6) {
        return null;
      }
      const position = samplePositionAt({
        bufferDuration,
        elapsedSeconds,
        playbackRate,
        begin: originalBegin,
        end: originalEnd,
        loop,
        loopBegin: finiteNumber(value.loopBegin, 0) ?? 0,
        loopEnd: finiteNumber(value.loopEnd, 1) ?? 1,
      });
      if (!position || position.ended) {
        return null;
      }
      const inTail = elapsedSeconds >= sourceHoldSeconds - 1e-6;
      const originalEnv = getADSRValues(
        [value.attack, value.decay, value.sustain, value.release],
        'linear',
        SAMPLE_DEFAULT_ADSR,
      );
      const level = clampLevel(
        envelopeLevelAt(
          {
            attack: originalEnv[0],
            decay: originalEnv[1],
            sustain: originalEnv[2],
            release: originalEnv[3],
            gateSeconds: sourceHoldSeconds,
          },
          elapsedSeconds,
        ),
      );
      working.begin = position.begin;
      if (elapsedSeconds > 1e-6 || inTail) {
        applyRetriggerEnvelope(working, level, inTail, hasExplicitRelease);
      }
      const remainingSeconds = inTail
        ? audibleEndSeconds - elapsedSeconds
        : Math.max(sourceHoldSeconds - elapsedSeconds, 0);
      return {
        event,
        value: working,
        holdCycles: Math.max(remainingSeconds * options.cps, RETRIGGER_MIN_HOLD_CYCLES),
        audibleEndCycles: event.at + audibleEndSeconds * options.cps,
      };
    }

    if (soundType === 'soundfont') {
      return prepareSoundfontSlice(event, options, value, working, soundName, sound, elapsedSeconds);
    }

    const hasExplicitRelease = value.release != null;
    const releaseSeconds = finiteNumber(value.release, 0.01) ?? 0.01;
    const sourceHoldSeconds = eventGateSeconds;
    const audibleEndSeconds = sourceHoldSeconds + releaseSeconds;
    if (!(sourceHoldSeconds > 0) || elapsedSeconds >= audibleEndSeconds - 1e-6) {
      return null;
    }
    const inTail = elapsedSeconds >= sourceHoldSeconds - 1e-6;
    const originalEnv = getADSRValues(
      [value.attack, value.decay, value.sustain, value.release],
      'linear',
      SYNTH_DEFAULT_ADSR,
    );
    const level = clampLevel(
      envelopeLevelAt(
        {
          attack: originalEnv[0],
          decay: originalEnv[1],
          sustain: originalEnv[2],
          release: originalEnv[3],
          gateSeconds: sourceHoldSeconds,
        },
        elapsedSeconds,
      ),
    );
    if (elapsedSeconds > 1e-6 || inTail) {
      applyRetriggerEnvelope(working, level, inTail, hasExplicitRelease);
    }
    const remainingSeconds = inTail
      ? audibleEndSeconds - elapsedSeconds
      : Math.max(sourceHoldSeconds - elapsedSeconds, 0);
    return {
      event,
      value: working,
      holdCycles: Math.max(remainingSeconds * options.cps, RETRIGGER_MIN_HOLD_CYCLES),
      audibleEndCycles: event.at + audibleEndSeconds * options.cps,
    };
  } catch (error) {
    console.warn('Nie udało się przygotować wycinka zdarzenia', error);
    return null;
  }
}

function createScrubVoice(): ScrubVoice | null {
  try {
    const context = getAudioContext();
    if (context.state === 'suspended') {
      void context.resume().catch((error) => {
        console.warn('Nie udało się wznowić kontekstu audio dla scrubu', error);
      });
    }
    const controller = getSuperdoughAudioController();
    const orbitNumber = nextScrubOrbit++;
    const orbit = controller.getOrbit(orbitNumber, [1, 2]);
    orbit.output.disconnect();
    const gain = new GainNode(context, {
      gain: 1,
      channelCount: 2,
      channelCountMode: 'explicit',
    });
    orbit.output.connect(gain);
    gain.connect(context.destination);
    return { orbitNumber, orbit, gain };
  } catch (error) {
    console.warn('Nie udało się utworzyć głosu scrubu', error);
    return null;
  }
}

function fadeAndDisposeScrubVoice(voice: ScrubVoice): void {
  try {
    const context = getAudioContext();
    const now = context.currentTime;
    const fadeSeconds = SCRUB_BUS_FADE_MS / 1000;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + fadeSeconds);
  } catch (error) {
    console.warn('Nie udało się wyciszyć wycinka scrubu', error);
  }
  setTimeout(
    () => {
      try {
        voice.orbit.output.disconnect();
      } catch {
        void 0;
      }
      try {
        voice.orbit.disconnect();
      } catch {
        void 0;
      }
      try {
        voice.gain.disconnect();
      } catch {
        void 0;
      }
      try {
        const controller = getSuperdoughAudioController();
        delete controller.nodes[voice.orbitNumber];
      } catch {
        void 0;
      }
    },
    SCRUB_BUS_FADE_MS + 20,
  );
}

function stopScrubVoices(): void {
  const voices = scrubVoices;
  scrubVoices = [];
  for (const voice of voices) {
    fadeAndDisposeScrubVoice(voice);
  }
}

function beginScrubBusGlobal(): number {
  const context = getAudioContext();
  if (context.state === 'suspended') {
    void context.resume().catch((error) => {
      console.warn('Nie udało się wznowić kontekstu audio dla scrubu', error);
    });
  }
  scrubGeneration += 1;
  scrubActive = true;
  stopScrubVoices();
  return scrubGeneration;
}

function stopScrubSliceGlobal(): void {
  stopScrubVoices();
}

function endScrubBusGlobal(): void {
  scrubGeneration += 1;
  scrubActive = false;
  stopScrubVoices();
}

function playEventSliceGlobal(
  slice: PreparedEventSlice,
  options: RetriggerOptions,
): Promise<unknown> {
  if (
    !scrubActive ||
    !slice ||
    !Number.isFinite(options.cps) ||
    options.cps <= 0 ||
    !Number.isFinite(slice.holdCycles) ||
    slice.holdCycles <= 0
  ) {
    return Promise.resolve();
  }
  const voice = createScrubVoice();
  if (!voice) {
    return Promise.resolve();
  }
  stopScrubVoices();
  scrubVoices.push(voice);
  const value: Record<string, unknown> = { ...slice.value };
  value.orbit = voice.orbitNumber;
  if (options.drySends !== false) {
    value.room = 0;
    value.delay = 0;
  }
  const context = getAudioContext();
  const targetTime = context.currentTime + Math.max(0, options.leadSeconds ?? SCRUB_LEAD_SECONDS);
  const durationSeconds = Math.max(slice.holdCycles / options.cps, 0.001);
  return superdough(
    value,
    targetTime,
    durationSeconds,
    options.cps,
    slice.event.at,
  ).catch((error) => {
    console.warn('Nie udało się odegrać wycinka scrub', error);
    return undefined;
  });
}

function currentCycleGlobal(): number | null {
  if (!repl || !repl.scheduler.started) {
    return null;
  }
  const cycle = repl.scheduler.now();
  return Number.isFinite(cycle) ? Math.max(0, cycle) : null;
}

function installPlayMethod(): void {
  const prototype = Pattern.prototype as { play?: (this: unknown) => unknown };
  if (typeof prototype.play === 'function') {
    return;
  }
  prototype.play = function play(this: unknown) {
    if (!repl) {
      throw new Error('.play: no repl found. Have you called initStrudel?');
    }
    const target = repl;
    initDone?.then(() => {
      void target.setPattern(this, true);
    });
    return this;
  };
}

function initRuntime(options: StrudelInitOptions = {}): Promise<unknown> {
  if (!configured) {
    miniAllStrings();
    installPlayMethod();
    configured = true;
  }
  initAudioOnFirstClick();
  const { prebake, audioContext, ...replOptions } = options;
  // superdough 1.4.0 closes the current context when setAudioContext receives the same
  // instance, and webaudioRepl does exactly that when no context is passed. A fresh
  // context avoids the close (fixed upstream after 1.4.0).
  const context = audioContext ?? new AudioContext();
  repl = webaudioRepl({ ...replOptions, audioContext: context, transpiler });
  setTime(() => requireRepl().scheduler.now());
  setClockTime(() => requireRepl().scheduler.getTime());

  const loadModules = evalScope(evalScope, core, mini, edo, tonal, webaudio, {
    hush: hushGlobal,
    evaluate: evaluateGlobal,
  });

  initDone = (async () => {
    await Promise.all([loadModules, registerSynthSounds()]);
    await prebakeSounds({
      registerZZFXSounds,
      samples: (url) => samples(url),
      aliasBank: (url) => aliasBank(url),
      onWarning: (message) => console.warn(`[str-blocks] ${message}`),
    });
    await prebake?.();
    ensureRetriggerSoundRegistered();
    return repl;
  })();
  return initDone;
}

export const strudelRuntime: StrudelRuntime = {
  initAudioOnFirstClick: () => initAudioOnFirstClick(),
  initStrudel: (options) => initRuntime(options),
  evaluate: (code, autoplay = true) => requireRepl().evaluate(code, autoplay),
  evaluatePattern: (code) => evaluatePatternGlobal(code),
  timelinePattern: (clips, totalLength, startCycle = 0, catchUp) =>
    timelinePatternGlobal(clips, totalLength, startCycle, catchUp),
  playPattern: (pattern) => playPatternGlobal(pattern),
  currentCycle: () => currentCycleGlobal(),
  hush: () => hushGlobal(),
  queryScrubEvents: (pattern, fromCycle, toCycle, cps) =>
    queryScrubEventsGlobal(pattern, fromCycle, toCycle, cps),
  queryEvents: (pattern, fromCycle, toCycle, cps) =>
    queryEventsGlobal(pattern, fromCycle, toCycle, cps),
  prepareEventSlice: (event, options) => prepareEventSliceGlobal(event, options),
  playEventSlice: (slice, options) => playEventSliceGlobal(slice, options),
  beginScrubBus: () => beginScrubBusGlobal(),
  stopScrubSlice: () => stopScrubSliceGlobal(),
  endScrubBus: () => endScrubBusGlobal(),
};
