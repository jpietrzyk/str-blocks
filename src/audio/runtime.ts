import * as core from '@strudel/core';
import * as edo from '@strudel/edo';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import * as webaudio from '@strudel/webaudio';
import {
  aliasBank,
  getAudioContext,
  getSuperdoughAudioController,
  initAudioOnFirstClick,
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
  isPattern,
  Pattern,
  pure,
  setClockTime,
  setTime,
  silence,
  stack,
  type HapLike,
} from '@strudel/core';
import { SCRUB_BUS_FADE_MS } from '../domain/scrub';
import { prebakeSounds } from './prebake';
import type {
  PatternClip,
  ScrubEvent,
  ScrubPlayOptions,
  StrudelInitOptions,
  StrudelRuntime,
} from './types';

let repl: StrudelRepl | null = null;
let initDone: Promise<unknown> | null = null;
let configured = false;

interface ScratchBus {
  orbitNumber: number;
  orbit: AudioOrbitLike;
  gain: GainNode;
}

let scratchBus: ScratchBus | null = null;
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

function timelinePatternGlobal(clips: PatternClip[], totalLength: number, startCycle = 0): unknown {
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
  return startCycle === 0 ? timeline : timeline.early(startCycle);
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

function beginScrubBusGlobal(): void {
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
  scratchBus = { orbitNumber, orbit, gain };
}

function endScrubBusGlobal(): void {
  const bus = scratchBus;
  if (!bus) {
    return;
  }
  scratchBus = null;
  const context = getAudioContext();
  const now = context.currentTime;
  const fadeSeconds = SCRUB_BUS_FADE_MS / 1000;
  try {
    bus.gain.gain.cancelScheduledValues(now);
    bus.gain.gain.setValueAtTime(bus.gain.gain.value, now);
    bus.gain.gain.linearRampToValueAtTime(0, now + fadeSeconds);
  } catch (error) {
    console.warn('Nie udało się wyciszyć magistrali scratch', error);
  }
  setTimeout(
    () => {
      try {
        bus.orbit.output.disconnect();
      } catch {
        void 0;
      }
      try {
        bus.orbit.disconnect();
      } catch {
        void 0;
      }
      try {
        bus.gain.disconnect();
      } catch {
        void 0;
      }
      try {
        const controller = getSuperdoughAudioController();
        delete controller.nodes[bus.orbitNumber];
      } catch {
        void 0;
      }
    },
    SCRUB_BUS_FADE_MS + 20,
  );
}

function playScrubEventGlobal(event: ScrubEvent, options: ScrubPlayOptions): Promise<unknown> {
  const bus = scratchBus;
  if (!bus || !Number.isFinite(event.at) || !Number.isFinite(options.cps) || options.cps <= 0) {
    return Promise.resolve();
  }
  const hap = event.handle as Partial<HapLike> | null;
  if (!hap || typeof hap.ensureObjectValue !== 'function' || !hap.value) {
    return Promise.resolve();
  }
  hap.ensureObjectValue();
  const source = hap.value;
  if (!source || typeof source !== 'object') {
    return Promise.resolve();
  }
  const value: Record<string, unknown> = { ...source };
  value.orbit = bus.orbitNumber;
  value.room = 0;
  value.delay = 0;
  const release = Number(value.release);
  value.release = Number.isFinite(release)
    ? Math.min(release, options.releaseSeconds)
    : options.releaseSeconds;
  const durationSeconds =
    event.durationCycles > 0
      ? Math.min(event.durationCycles / options.cps, options.maxDurationSeconds)
      : options.maxDurationSeconds;
  const context = getAudioContext();
  const targetTime = context.currentTime + Math.max(0, options.leadSeconds);
  return superdough(
    value,
    targetTime,
    Math.max(0.01, durationSeconds),
    options.cps,
    event.at,
  ).catch((error) => {
    console.warn('Nie udało się odegrać wycinka scrub', error);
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
    return repl;
  })();
  return initDone;
}

export const strudelRuntime: StrudelRuntime = {
  initAudioOnFirstClick: () => initAudioOnFirstClick(),
  initStrudel: (options) => initRuntime(options),
  evaluate: (code, autoplay = true) => requireRepl().evaluate(code, autoplay),
  evaluatePattern: (code) => evaluatePatternGlobal(code),
  timelinePattern: (clips, totalLength, startCycle = 0) =>
    timelinePatternGlobal(clips, totalLength, startCycle),
  playPattern: (pattern) => playPatternGlobal(pattern),
  currentCycle: () => currentCycleGlobal(),
  hush: () => hushGlobal(),
  queryScrubEvents: (pattern, fromCycle, toCycle, cps) =>
    queryScrubEventsGlobal(pattern, fromCycle, toCycle, cps),
  beginScrubBus: () => beginScrubBusGlobal(),
  playScrubEvent: (event, options) => playScrubEventGlobal(event, options),
  endScrubBus: () => endScrubBusGlobal(),
};
