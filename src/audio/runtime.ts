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
import { evalScope, Pattern, setClockTime, setTime } from '@strudel/core';
import { prebakeSounds } from './prebake';
import type { StrudelInitOptions, StrudelRuntime } from './types';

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
  hush: () => hushGlobal(),
};
