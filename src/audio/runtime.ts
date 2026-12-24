import * as core from '@strudel/core';
import * as edo from '@strudel/edo';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import * as webaudio from '@strudel/webaudio';
import {
  aliasBank,
  initAudioOnFirstClick,
  registerSynthSounds,
  registerZZFXSounds,
  samples,
  webaudioRepl,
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
} from '@strudel/core';
import { prebakeSounds } from './prebake';
import type { PatternClip, StrudelInitOptions, StrudelRuntime } from './types';

let repl: StrudelRepl | null = null;
let initDone: Promise<unknown> | null = null;
let configured = false;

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
};
