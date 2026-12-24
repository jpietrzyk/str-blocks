import * as core from '@strudel/core';
import * as edo from '@strudel/edo';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import * as webaudio from '@strudel/webaudio';
import {
  DEFAULT_MAX_POLYPHONY,
  aliasBank,
  getADSRValues,
  getAudioContext,
  getDefaultValue,
  getParamADSR,
  getSampleBuffer,
  getSound,
  getSuperdoughAudioController,
  initAudioOnFirstClick,
  onceEnded,
  registerSound,
  registerSynthSounds,
  registerZZFXSounds,
  samples,
  setAudioContext,
  setMaxPolyphony,
  setSuperdoughAudioController,
  superdough,
  webaudioRepl,
  type AudioControllerLike,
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
  EFFECT_TAIL_FADE_IN_SECONDS,
  EFFECT_TAIL_FADE_OUT_SECONDS,
  EFFECT_TAIL_MAX_EVENTS,
  EFFECT_TAIL_MAX_ORBITS,
  EFFECT_TAIL_MAX_SECONDS,
  EFFECT_TAIL_SOURCE_LOOKBACK_SECONDS,
  orbitEffectProfile,
  orbitEffectWindows,
  type OrbitEffectProfile,
} from '../domain/effectTail';
import {
  envelopeLevelAt,
  RETRIGGER_FADE_IN_SECONDS,
  RETRIGGER_MIN_HOLD_CYCLES,
  samplePositionAt,
  sampleSliceSeconds,
} from '../domain/retrigger';
import { SCRUB_BUS_FADE_MS, SCRUB_LEAD_SECONDS } from '../domain/scrub';
import { CYCLE_EPSILON, cycleTicks, isValidCycleNumber, roundCycle } from '../domain/cycles';
import {
  EXPORT_END_FADE_SECONDS,
  EXPORT_FADE_OUT_SECONDS,
  EXPORT_MAX_EVENTS,
  EXPORT_SILENCE_THRESHOLD,
  EXPORT_TAIL_KEEP_SECONDS,
  measureTrackPeak,
  resolveExportPlan,
  trimTailSilence,
} from '../domain/export';
import { applyMixToValue, isNeutralMix } from '../domain/mix';
import {
  BUFFER_RENDER_MAX_EVENTS,
  bufferCycleToSeconds,
  foldTailIntoLoop,
  normalizeBufferPeak,
  normalizeBufferTransform,
  resolveBufferRenderPlan,
  type BufferPlaybackAnchor,
  type BufferTransform,
} from '../domain/bufferPlayback';
import { prebakeSounds } from './prebake';
import bufferPlayerWorkletUrl from './bufferPlayer.worklet.ts?worker&url';
import type {
  BufferPlaybackOptions,
  BufferRenderOptions,
  EffectTailRenderOptions,
  ExportRenderOptions,
  PatternClip,
  PatternEvent,
  PreparedEffectTail,
  PreparedEventSlice,
  RenderedTimelineBuffer,
  RenderedTrackExport,
  RetriggerOptions,
  ScrubEvent,
  StrudelInitOptions,
  StrudelRuntime,
  TrackMixSnapshot,
} from './types';

let repl: StrudelRepl | null = null;
let initDone: Promise<unknown> | null = null;
let configured = false;
let liveAudioContext: AudioContext | null = null;
let trackMixSnapshot: TrackMixSnapshot | null = null;
let activeEffectRender: Promise<void> | null = null;
let bufferPlaybackVoice: BufferPlaybackVoice | null = null;
let bufferPlaybackGeneration = 0;
let bufferPlaybackAnchor: BufferPlaybackAnchor | null = null;
let bufferWorkletContext: AudioContext | null = null;
let bufferWorkletLoad: Promise<void> | null = null;

interface ScrubVoice {
  orbitNumber: number;
  orbit: AudioOrbitLike;
  gain: GainNode;
  context: AudioContext;
  controller: AudioControllerLike;
}

interface BufferPlaybackVoice {
  node: AudioWorkletNode;
  gain: GainNode;
  context: AudioContext;
  buffer: RenderedTimelineBuffer;
  transform: BufferTransform;
  generation: number;
  lengthSeconds: number;
}

interface EffectTailSoundSpec {
  buffer: AudioBuffer;
}

interface EffectTailVoice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  context: AudioContext;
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
const EFFECT_TAIL_SOUND_KEY = '__str_blocks_effect_tail';
const EFFECT_TAIL_VOICE_FADE_SECONDS = 0.015;
const EFFECT_TAIL_SILENCE_THRESHOLD = 1e-5;
const EFFECT_TAIL_REVERB_WAIT_MS = 5000;
const ORBIT_RESET_FADE_SECONDS = 0.015;
const SAMPLE_DEFAULT_ADSR: readonly [number, number, number, number] = [0.001, 0.001, 1, 0.01];
const SYNTH_DEFAULT_ADSR: readonly [number, number, number, number] = [0.001, 0.05, 0.6, 0.01];
const SOUNDFONT_DEFAULT_ADSR: readonly [number, number, number, number] = [0.001, 0.001, 1, 0.01];
const RETRIGGER_SOUND_DATA = { type: 'retrigger', prebake: true } as const;
const EFFECT_TAIL_SOUND_DATA = { type: 'effecttail', prebake: true } as const;

let scrubGeneration = 0;
let scrubActive = false;
let scrubVoices: ScrubVoice[] = [];
let retriggerSoundRegistered = false;
let effectTailSoundRegistered = false;
let effectTailVoices: EffectTailVoice[] = [];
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

function cycleToFraction(value: number): ReturnType<typeof Fraction> {
  const ticks = cycleTicks(value);
  return ticks === 0 ? Fraction(0) : Fraction(ticks).div(1_000_000);
}

function normalizePatternClips(clips: PatternClip[]): Array<{
  clipIndex: number;
  start: number;
  length: number;
  offset: number;
  blocks: Array<{ id: string; pattern: unknown; offset: number; overrides?: PatternClip['overrides'] }>;
}> {
  const normalized: Array<{
    clipIndex: number;
    start: number;
    length: number;
    offset: number;
    blocks: Array<{ id: string; pattern: unknown; offset: number; overrides?: PatternClip['overrides'] }>;
  }> = [];
  clips.forEach((clip, clipIndex) => {
    if (!(clip.length > 0) || !Number.isFinite(clip.start) || !Number.isFinite(clip.length) || clip.start < 0) {
      return;
    }
    const blocks = clip.blocks
      ? clip.blocks.map((block) => ({
          id: block.id,
          pattern: block.pattern,
          offset: block.offset ?? 0,
          overrides: block.overrides,
        }))
      : (clip.patterns ?? []).map((pattern, index) => ({
          id: `legacy-${index}`,
          pattern,
          offset: 0,
          overrides: undefined,
        }));
    normalized.push({
      clipIndex,
      start: roundCycle(clip.start),
      length: roundCycle(clip.length),
      offset: roundCycle(clip.offset ?? 0),
      blocks,
    });
  });
  return normalized;
}

function wrapPatternMix(pattern: unknown, occurrenceId: string): unknown {
  const base = pattern as
    | { query(state: QueryState): HapLike[]; _steps?: unknown }
    | null
    | undefined;
  if (!base || typeof base.query !== 'function') {
    return pattern;
  }
  return new Pattern((state: QueryState) => {
    const haps = base.query(state);
    const snapshot = trackMixSnapshot;
    if (!snapshot) {
      return haps;
    }
    const mix = snapshot.occurrences[occurrenceId];
    if (!mix) {
      return haps;
    }
    if (!mix.audible) {
      return [];
    }
    if (isNeutralMix(mix)) {
      return haps;
    }
    const out: HapLike[] = [];
    for (const hap of haps) {
      const value = readHapValue(hap);
      if (!value) {
        out.push(hap);
        continue;
      }
      const nextValue = applyMixToValue(value, mix);
      if (!nextValue) {
        continue;
      }
      out.push(new Hap(hap.whole, hap.part, nextValue, hap.context));
    }
    return out;
  }, base._steps);
}

function timelinePatternGlobal(
  clips: PatternClip[],
  totalLength: number,
  startCycle = 0,
  catchUp?: PreparedEventSlice[],
  effectTails?: PreparedEffectTail[],
): unknown {
  if (!isValidCycleNumber(totalLength, { allowZero: false })) {
    throw new Error('Długość timeline\u2019u musi być dodatnią skończoną liczbą.');
  }
  const total = roundCycle(totalLength);
  if (
    !isValidCycleNumber(startCycle, { allowZero: true }) ||
    roundCycle(startCycle) >= total - CYCLE_EPSILON
  ) {
    throw new Error('Cykl startowy musi być liczbą z zakresu 0..totalLength.');
  }
  const normalized = normalizePatternClips(clips);
  if (normalized.length === 0) {
    return silence;
  }
  const totalFraction = cycleToFraction(total);
  const parts = normalized.map((clip) => {
    let blockStack = silence;
    if (clip.blocks.length > 0) {
      const wrappedBlocks = clip.blocks.map((block) => {
        let blockPattern = block.pattern;
        if (Number.isFinite(block.offset) && block.offset > 0) {
          const withOffset = blockPattern as { early?: (offset: unknown) => unknown } | null;
          if (withOffset && typeof withOffset.early === 'function') {
            blockPattern = withOffset.early(cycleToFraction(block.offset));
          }
        }
        return wrapPatternMix(blockPattern, `${clip.clipIndex}:${block.id}`);
      });
      blockStack = stack(...wrappedBlocks);
    }
    if (clip.offset > 0) {
      const withEarly = blockStack as unknown as { early?: (offset: unknown) => unknown };
      if (typeof withEarly.early === 'function') {
        blockStack = withEarly.early(cycleToFraction(clip.offset));
      }
    }
    const start = cycleToFraction(clip.start).div(totalFraction);
    const stop = cycleToFraction(clip.start + clip.length).div(totalFraction);
    return pure(blockStack).compress(start, stop);
  });
  const timeline = stack(...parts).slow(total).restartJoin();
  const shifted =
    startCycle === 0 ? timeline : timeline.early(cycleToFraction(startCycle));

  const overlays: Array<{
    order: number;
    sortAt: number;
    holdCycles: number;
    value: Record<string, unknown>;
    context: Record<string, unknown>;
  }> = [];
  const orderedCatchUp = (catchUp ?? [])
    .filter((slice) => Number.isFinite(slice.holdCycles) && slice.holdCycles > 0)
    .slice()
    .sort((left, right) => left.event.at - right.event.at);
  for (const slice of orderedCatchUp) {
    overlays.push({
      order: 1,
      sortAt: slice.event.at,
      holdCycles: slice.holdCycles,
      value: { ...slice.value },
      context: { catchUp: true },
    });
  }
  const orderedTails = (effectTails ?? [])
    .filter(
      (tail) =>
        tail &&
        Number.isFinite(tail.holdCycles) &&
        tail.holdCycles > 0 &&
        tail.buffer &&
        tail.buffer.duration > 0,
    )
    .slice()
    .sort((left, right) => left.orbit - right.orbit);
  for (const tail of orderedTails) {
    overlays.push({
      order: 0,
      sortAt: tail.orbit,
      holdCycles: tail.holdCycles,
      value: {
        s: EFFECT_TAIL_SOUND_KEY,
        orbit: tail.orbit,
        room: 0,
        delay: 0,
        postgain: 1,
        gain: 1,
        __effectTailSpec: { buffer: tail.buffer } satisfies EffectTailSoundSpec,
      },
      context: { effectTail: true },
    });
  }
  if (overlays.length === 0) {
    return shifted;
  }
  overlays.sort((left, right) => left.order - right.order || left.sortAt - right.sortAt);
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
    for (const overlay of overlays) {
      const hold = Math.max(overlay.holdCycles, RETRIGGER_MIN_HOLD_CYCLES);
      const partBegin = Math.max(0, queryBegin);
      const partEnd = Math.min(hold, queryEnd);
      if (partEnd <= partBegin) {
        continue;
      }
      const whole = new TimeSpan(0, hold);
      const part = new TimeSpan(partBegin, partEnd);
      haps.push(new Hap(whole, part, { ...overlay.value }, overlay.context));
    }
    return haps;
  }, base._steps);
}

function playPatternGlobal(pattern: unknown): Promise<unknown> {
  return requireRepl().setPattern(pattern, true);
}

function getLiveMasterDestination(context: AudioContext): AudioNode {
  try {
    const controller = getSuperdoughAudioController() as unknown as {
      output?: { destinationGain?: GainNode };
    };
    const destinationGain = controller?.output?.destinationGain;
    if (destinationGain && destinationGain.gain && typeof destinationGain.connect === 'function') {
      return destinationGain;
    }
  } catch {
    void 0;
  }
  return context.destination;
}

function applyLiveMasterGain(gain: number): void {
  if (!Number.isFinite(gain) || gain < 0) {
    return;
  }
  try {
    const controller = getSuperdoughAudioController() as unknown as {
      output?: { destinationGain?: GainNode };
    };
    const destinationGain = controller?.output?.destinationGain;
    if (destinationGain?.gain) {
      destinationGain.gain.value = gain;
    }
  } catch {
    void 0;
  }
}

function setTrackMixGlobal(snapshot: TrackMixSnapshot | null): void {
  trackMixSnapshot = snapshot;
  applyLiveMasterGain(snapshot?.masterGain ?? 1);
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

interface FeedbackDelayLike extends DelayNode {
  feedback: AudioParam;
  feedbackGain: GainNode;
  delayGain: GainNode;
  start(t?: number): void;
}

interface ReverbNodeLike extends ConvolverNode {
  duration?: number;
  fade?: number;
  lp?: number;
  dim?: number;
  ir?: AudioBuffer;
  irspeed?: number;
  irbegin?: number;
  generate?: (
    d?: number,
    fade?: number,
    lp?: number,
    dim?: number,
    ir?: AudioBuffer,
    irspeed?: number,
    irbegin?: number,
  ) => void;
}

interface OfflineContextLike extends OfflineAudioContext {
  createFeedbackDelay(wet: number, time: number, feedback: number): FeedbackDelayLike;
  createReverb(
    duration?: number,
    fade?: number,
    lp?: number,
    dim?: number,
    ir?: AudioBuffer,
    irspeed?: number,
    irbegin?: number,
  ): ReverbNodeLike;
}

interface HistoryScheduleEntry {
  timeSeconds: number;
  value: Record<string, unknown>;
  durationSeconds: number;
  cycle: number;
}

interface OrbitHistoryPlan {
  orbit: number;
  historyStartCycle: number;
  historyDurationSeconds: number;
  tailSeconds: number;
  entries: HistoryScheduleEntry[];
  baseProfile: OrbitEffectProfile;
}

function getLiveAudioContext(): AudioContext {
  return liveAudioContext ?? getAudioContext();
}

async function waitForEffectRender(): Promise<void> {
  const pending = activeEffectRender;
  if (pending) {
    try {
      await pending;
    } catch {
      void 0;
    }
  }
}

function hasChanged(now: unknown, before: unknown): boolean {
  return now !== undefined && now !== before;
}

class EffectHistoryOrbit {
  readonly audioContext: OfflineContextLike;
  readonly output: GainNode;
  readonly summingNode: GainNode;
  readonly capture: GainNode;
  private readonly gateSeconds: number;
  private delayGate?: GainNode;
  private reverbGate?: GainNode;
  private djfNode?: GainNode;
  private lastDelaySeconds = 0;
  private lastDelayFeedback = 0;
  private reverbGenerationPending = false;
  private reverbGenerationPrevious: AudioBuffer | null = null;
  delayNode?: FeedbackDelayLike;
  reverbNode?: ReverbNodeLike;

  constructor(audioContext: OfflineContextLike, gateSeconds: number) {
    this.audioContext = audioContext;
    this.gateSeconds = gateSeconds;
    this.output = new GainNode(audioContext, {
      gain: 1,
      channelCount: 2,
      channelCountMode: 'explicit',
    });
    this.summingNode = new GainNode(audioContext, {
      gain: 1,
      channelCount: 2,
      channelCountMode: 'explicit',
    });
    this.capture = new GainNode(audioContext, {
      gain: 1,
      channelCount: 2,
      channelCountMode: 'explicit',
    });
    this.capture.connect(audioContext.destination);
  }

  private createGate(): GainNode {
    const gate = this.audioContext.createGain();
    gate.gain.setValueAtTime(1, 0);
    if (this.gateSeconds > 0) {
      gate.gain.setValueAtTime(0, this.gateSeconds);
    } else {
      gate.gain.setValueAtTime(0, 0);
    }
    return gate;
  }

  getDelay(delaytime = 0, feedback = 0.5, t = 0): FeedbackDelayLike {
    const clampedFeedback = Math.min(0.98, Math.max(0, feedback));
    this.lastDelaySeconds = delaytime;
    this.lastDelayFeedback = clampedFeedback;
    if (this.delayNode == null) {
      this.delayNode = this.audioContext.createFeedbackDelay(1, delaytime, clampedFeedback);
      this.delayGate = this.createGate();
      this.delayGate.connect(this.delayNode);
      this.delayNode.connect(this.capture);
      this.delayNode.start?.(t);
    }
    if (this.delayNode.delayTime.value !== delaytime) {
      this.delayNode.delayTime.setValueAtTime(delaytime, t);
    }
    if (this.delayNode.feedback.value !== clampedFeedback) {
      this.delayNode.feedback.setValueAtTime(clampedFeedback, t);
    }
    return this.delayNode;
  }

  getReverb(
    duration?: number,
    fade?: number,
    lp?: number,
    dim?: number,
    ir?: AudioBuffer,
    irspeed?: number,
    irbegin?: number,
  ): ReverbNodeLike {
    if (this.reverbNode == null) {
      this.reverbNode = this.audioContext.createReverb(
        duration,
        fade,
        lp,
        dim,
        ir,
        irspeed,
        irbegin,
      );
      this.reverbGate = this.createGate();
      this.reverbGate.connect(this.reverbNode);
      this.reverbNode.connect(this.capture);
      this.reverbGenerationPending = ir == null && this.reverbNode.buffer == null;
      this.reverbGenerationPrevious = this.reverbNode.buffer;
    }
    const node = this.reverbNode;
    if (
      hasChanged(duration, node.duration) ||
      hasChanged(fade, node.fade) ||
      hasChanged(lp, node.lp) ||
      hasChanged(dim, node.dim) ||
      hasChanged(irspeed, node.irspeed) ||
      hasChanged(irbegin, node.irbegin) ||
      node.ir !== ir
    ) {
      this.reverbGenerationPrevious = node.buffer;
      this.reverbGenerationPending = ir == null;
      node.generate?.(duration, fade, lp, dim, ir, irspeed, irbegin);
      if (ir != null || node.buffer !== this.reverbGenerationPrevious) {
        this.reverbGenerationPending = false;
      }
    }
    return node;
  }

  private isReverbReady(): boolean {
    const node = this.reverbNode;
    if (!node) {
      return true;
    }
    if (!this.reverbGenerationPending) {
      return Boolean(node.buffer);
    }
    if (!node.buffer) {
      return false;
    }
    return node.buffer !== this.reverbGenerationPrevious;
  }

  async waitForReverb(isCancelled?: () => boolean): Promise<boolean> {
    const deadline = Date.now() + EFFECT_TAIL_REVERB_WAIT_MS;
    while (!this.isReverbReady()) {
      if (isCancelled?.() || Date.now() > deadline) {
        return false;
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 10);
      });
    }
    this.reverbGenerationPending = false;
    return true;
  }

  sendDelay(node: AudioNode, amount: number): GainNode {
    const send = this.audioContext.createGain();
    send.gain.value = amount;
    node.connect(send);
    const input = this.delayGate ?? this.delayNode;
    if (input) {
      send.connect(input);
    }
    return send;
  }

  sendReverb(node: AudioNode, amount: number): GainNode {
    const send = this.audioContext.createGain();
    send.gain.value = amount;
    node.connect(send);
    const input = this.reverbGate ?? this.reverbNode;
    if (input) {
      send.connect(input);
    }
    return send;
  }

  connectToOutput(): void {
    void 0;
  }

  duck(): void {
    void 0;
  }

  getDjf(): GainNode {
    if (this.djfNode == null) {
      this.djfNode = this.audioContext.createGain();
    }
    return this.djfNode;
  }

  buildEffectiveProfile(base: OrbitEffectProfile): OrbitEffectProfile {
    const profile: OrbitEffectProfile = { ...base };
    if (this.delayNode) {
      profile.hasDelay = true;
      profile.delaySeconds = this.lastDelaySeconds;
      profile.delayFeedback = this.lastDelayFeedback;
    }
    if (this.reverbNode) {
      profile.hasRoom = true;
      profile.roomDuration = this.reverbNode.duration;
      profile.roomFade = this.reverbNode.fade;
      profile.roomLp = this.reverbNode.lp;
      profile.roomDim = this.reverbNode.dim;
      profile.roomIrSpeed = this.reverbNode.irspeed;
      profile.roomIrBegin = this.reverbNode.irbegin;
      profile.customIr = this.reverbNode.ir != null;
      profile.roomIrBuffer = profile.customIr
        ? this.reverbNode.ir
        : (this.reverbNode.buffer ?? undefined);
    }
    return profile;
  }

  disconnect(): void {
    try {
      this.capture.disconnect();
    } catch {
      void 0;
    }
    try {
      this.summingNode.disconnect();
    } catch {
      void 0;
    }
    try {
      this.output.disconnect();
    } catch {
      void 0;
    }
    try {
      this.delayGate?.disconnect();
    } catch {
      void 0;
    }
    try {
      this.reverbGate?.disconnect();
    } catch {
      void 0;
    }
    try {
      this.delayNode?.disconnect();
    } catch {
      void 0;
    }
    try {
      this.reverbNode?.disconnect();
    } catch {
      void 0;
    }
    try {
      this.djfNode?.disconnect();
    } catch {
      void 0;
    }
  }
}

class EffectHistoryController {
  readonly audioContext: OfflineContextLike;
  readonly gateSeconds: number;
  readonly nodes: Record<number, EffectHistoryOrbit> = {};
  readonly buses: Record<number, GainNode> = {};

  constructor(audioContext: OfflineContextLike, gateSeconds: number) {
    this.audioContext = audioContext;
    this.gateSeconds = gateSeconds;
  }

  getOrbit(orbitNumber: number): EffectHistoryOrbit {
    if (this.nodes[orbitNumber] == null) {
      this.nodes[orbitNumber] = new EffectHistoryOrbit(this.audioContext, this.gateSeconds);
    }
    return this.nodes[orbitNumber];
  }

  getBus(busNumber: number): GainNode {
    if (this.buses[busNumber] == null) {
      const bus = this.audioContext.createGain();
      bus.gain.value = 1;
      this.buses[busNumber] = bus;
    }
    return this.buses[busNumber];
  }

  duck(): void {
    void 0;
  }
}

async function buildOrbitHistoryPlans(
  pattern: unknown,
  cps: number,
  atCycle: number,
  isCancelled?: () => boolean,
): Promise<OrbitHistoryPlan[]> {
  const maxLookbackCycles = Math.ceil(
    (EFFECT_TAIL_MAX_SECONDS + EFFECT_TAIL_SOURCE_LOOKBACK_SECONDS) * cps,
  );
  const queryFrom = Math.max(0, atCycle - maxLookbackCycles);
  const events = queryEventsGlobal(pattern, queryFrom, atCycle, cps);
  const candidates: Array<{ event: PatternEvent; profile: OrbitEffectProfile }> = [];
  for (const event of events) {
    if (isCancelled?.()) {
      return [];
    }
    if (
      !Number.isFinite(event.at) ||
      !Number.isFinite(event.durationCycles) ||
      event.durationCycles <= 0 ||
      !(event.at < atCycle - 1e-9)
    ) {
      continue;
    }
    const value = readHapValue(event.handle);
    const profile = orbitEffectProfile(value, cps);
    if (profile) {
      candidates.push({ event, profile });
    }
  }
  if (candidates.length === 0) {
    return [];
  }
  const windows = orbitEffectWindows(
    candidates.map((candidate) => candidate.profile),
    atCycle,
    cps,
  ).slice(0, EFFECT_TAIL_MAX_ORBITS);
  if (windows.length === 0) {
    return [];
  }

  const plans: OrbitHistoryPlan[] = [];
  for (const window of windows) {
    if (isCancelled?.()) {
      return [];
    }
    const historyDurationSeconds = Math.max(0, (atCycle - window.historyStartCycle) / cps);
    if (!(window.tailSeconds > 0) || !(historyDurationSeconds > 0)) {
      continue;
    }
    const orbitCandidates = candidates.filter(
      (candidate) => candidate.profile.orbit === window.orbit,
    );
    if (orbitCandidates.length === 0) {
      continue;
    }
    const entries: HistoryScheduleEntry[] = [];
    for (const { event } of orbitCandidates) {
      if (isCancelled?.()) {
        return [];
      }
      if (event.at >= window.historyStartCycle - 1e-9) {
        if (!(event.at < atCycle - 1e-9)) {
          continue;
        }
        const value = readHapValue(event.handle);
        if (!value) {
          continue;
        }
        const timeSeconds = Math.max(0, (event.at - window.historyStartCycle) / cps);
        if (!(timeSeconds < historyDurationSeconds)) {
          continue;
        }
        const maxDurationSeconds = Math.max(0.001, (atCycle - event.at) / cps);
        const durationSeconds = Math.min(
          Math.max(event.durationCycles / cps, 0.001),
          maxDurationSeconds,
        );
        const boundedValue: Record<string, unknown> = {
          ...value,
          orbit: window.orbit,
        };
        if (event.at + event.durationCycles > atCycle + 1e-9) {
          boundedValue.release = 0.001;
          if (boundedValue.FXrelease != null) {
            boundedValue.FXrelease = 0.001;
          }
        }
        entries.push({
          timeSeconds,
          value: boundedValue,
          durationSeconds,
          cycle: event.at,
        });
      } else {
        if (
          event.at <
          window.historyStartCycle - EFFECT_TAIL_SOURCE_LOOKBACK_SECONDS * cps - 1e-9
        ) {
          continue;
        }
        let slice: PreparedEventSlice | null;
        try {
          slice = await prepareEventSliceGlobal(event, {
            cps,
            atCycle: window.historyStartCycle,
            drySends: false,
          });
        } catch (error) {
          console.warn('Nie udało się przygotować zdarzenia do historii efektu', error);
          continue;
        }
        if (isCancelled?.()) {
          return [];
        }
        if (
          !slice ||
          !Number.isFinite(slice.holdCycles) ||
          slice.holdCycles <= 0 ||
          slice.audibleEndCycles <= window.historyStartCycle + 1e-9
        ) {
          continue;
        }
        const durationSeconds = Math.min(
          Math.max(slice.holdCycles / cps, 0.001),
          historyDurationSeconds,
        );
        if (!(durationSeconds > 0)) {
          continue;
        }
        const sliceValue: Record<string, unknown> = {
          ...slice.value,
          orbit: window.orbit,
        };
        if (slice.holdCycles / cps > historyDurationSeconds + 1e-9) {
          sliceValue.release = 0.001;
          if (sliceValue.FXrelease != null) {
            sliceValue.FXrelease = 0.001;
          }
        }
        entries.push({
          timeSeconds: 0,
          value: sliceValue,
          durationSeconds,
          cycle: event.at,
        });
      }
    }
    if (entries.length === 0) {
      continue;
    }
    entries.sort((left, right) => left.timeSeconds - right.timeSeconds);
    let limitedEntries = entries;
    if (entries.length > EFFECT_TAIL_MAX_EVENTS) {
      limitedEntries = entries.slice(entries.length - EFFECT_TAIL_MAX_EVENTS);
      console.warn('Ograniczono liczbę zdarzeń w historii ogonów efektów.');
    }
    let latest = orbitCandidates[0];
    for (const candidate of orbitCandidates) {
      if (candidate.event.at >= latest.event.at) {
        latest = candidate;
      }
    }
    plans.push({
      orbit: window.orbit,
      historyStartCycle: window.historyStartCycle,
      historyDurationSeconds,
      tailSeconds: window.tailSeconds,
      entries: limitedEntries,
      baseProfile: latest.profile,
    });
  }
  return plans;
}

function extractEffectTailBuffer(
  rendered: AudioBuffer,
  plan: OrbitHistoryPlan,
  profile: OrbitEffectProfile,
  liveContext: AudioContext,
  cps: number,
  atCycle: number,
): PreparedEffectTail | null {
  const sampleRate = rendered.sampleRate || liveContext.sampleRate;
  if (!(sampleRate > 0)) {
    return null;
  }
  const startFrame = Math.round(plan.historyDurationSeconds * sampleRate);
  if (startFrame >= rendered.length) {
    return null;
  }
  const maxFrames = Math.min(
    rendered.length - startFrame,
    Math.ceil(plan.tailSeconds * sampleRate),
  );
  if (!(maxFrames > 0)) {
    return null;
  }
  const left = rendered.getChannelData(0);
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;
  let lastFrame = -1;
  for (let frame = maxFrames - 1; frame >= 0; frame -= 1) {
    const index = startFrame + frame;
    if (
      Math.abs(left[index]) > EFFECT_TAIL_SILENCE_THRESHOLD ||
      Math.abs(right[index]) > EFFECT_TAIL_SILENCE_THRESHOLD
    ) {
      lastFrame = frame;
      break;
    }
  }
  if (lastFrame < 0) {
    return null;
  }
  const frames = lastFrame + 1;
  const buffer = liveContext.createBuffer(2, frames, sampleRate);
  const outLeft = buffer.getChannelData(0);
  const outRight = buffer.getChannelData(1);
  outLeft.set(left.subarray(startFrame, startFrame + frames));
  outRight.set(right.subarray(startFrame, startFrame + frames));
  if (frames > 1) {
    const fadeInFrames = Math.min(
      frames,
      Math.max(1, Math.round(EFFECT_TAIL_FADE_IN_SECONDS * sampleRate)),
    );
    for (let frame = 0; frame < fadeInFrames; frame += 1) {
      const gain = frame / fadeInFrames;
      outLeft[frame] *= gain;
      outRight[frame] *= gain;
    }
    const fadeOutFrames = Math.min(
      frames,
      Math.max(1, Math.round(EFFECT_TAIL_FADE_OUT_SECONDS * sampleRate)),
    );
    for (let frame = 0; frame < fadeOutFrames; frame += 1) {
      const gain = frame / fadeOutFrames;
      const index = frames - 1 - frame;
      outLeft[index] *= gain;
      outRight[index] *= gain;
    }
  }
  const tailSeconds = frames / sampleRate;
  const holdCycles = Math.max(tailSeconds * cps, RETRIGGER_MIN_HOLD_CYCLES);
  return {
    orbit: plan.orbit,
    buffer,
    tailSeconds,
    holdCycles,
    audibleEndCycles: atCycle + holdCycles,
    profile,
  };
}

async function renderOrbitHistorySandbox(
  plan: OrbitHistoryPlan,
  liveContext: AudioContext,
  cps: number,
  atCycle: number,
  isCancelled?: () => boolean,
): Promise<PreparedEffectTail | null> {
  const sampleRate = liveContext.sampleRate;
  if (!(sampleRate > 0)) {
    return null;
  }
  const frames = Math.ceil(
    (plan.historyDurationSeconds + plan.tailSeconds) * sampleRate,
  );
  if (!(frames > 0)) {
    return null;
  }
  const offline = new OfflineAudioContext(2, frames, sampleRate);
  const offlineLike = offline as OfflineContextLike;
  try {
    Object.defineProperty(offline, 'close', {
      configurable: true,
      writable: true,
      value: () => Promise.resolve(),
    });
  } catch {
    void 0;
  }
  const savedController = getSuperdoughAudioController();
  const originalCloseDescriptor = Object.getOwnPropertyDescriptor(liveContext, 'close');
  let patchedClose = false;
  let swapped = false;
  try {
    Object.defineProperty(liveContext, 'close', {
      configurable: true,
      writable: true,
      value: () => Promise.resolve(),
    });
    patchedClose = true;
    setAudioContext(offline);
    swapped = true;
    setMaxPolyphony(Math.max(DEFAULT_MAX_POLYPHONY, EFFECT_TAIL_MAX_EVENTS * 4));
    const controller = new EffectHistoryController(
      offlineLike,
      plan.historyDurationSeconds,
    );
    setSuperdoughAudioController(controller as unknown as AudioControllerLike);
    for (const entry of plan.entries) {
      if (isCancelled?.()) {
        return null;
      }
      await superdough(entry.value, entry.timeSeconds, entry.durationSeconds, cps, entry.cycle);
      const scheduledOrbit = controller.nodes[plan.orbit];
      if (scheduledOrbit?.reverbNode) {
        const ready = await scheduledOrbit.waitForReverb(isCancelled);
        if (!ready) {
          if (isCancelled?.()) {
            return null;
          }
          throw new Error('Pogłos nie zdążył zostać wygenerowany przed renderem historii.');
        }
      }
    }
    if (isCancelled?.()) {
      return null;
    }
    const orbit = controller.nodes[plan.orbit];
    if (isCancelled?.()) {
      return null;
    }
    const rendered = await offline.startRendering();
    if (isCancelled?.()) {
      return null;
    }
    const profile =
      orbit?.buildEffectiveProfile(plan.baseProfile) ?? plan.baseProfile;
    return extractEffectTailBuffer(rendered, plan, profile, liveContext, cps, atCycle);
  } finally {
    setMaxPolyphony(DEFAULT_MAX_POLYPHONY);
    if (swapped) {
      try {
        setAudioContext(liveContext);
      } catch (error) {
        console.warn('Nie udało się przywrócić kontekstu audio po renderze ogona', error);
      }
    }
    try {
      setSuperdoughAudioController(savedController);
    } catch (error) {
      console.warn('Nie udało się przywrócić kontrolera audio po renderze ogona', error);
    }
    if (patchedClose) {
      try {
        if (originalCloseDescriptor) {
          Object.defineProperty(liveContext, 'close', originalCloseDescriptor);
        } else {
          delete (liveContext as { close?: unknown }).close;
        }
      } catch (error) {
        console.warn('Nie udało się przywrócić metody close kontekstu audio', error);
      }
    }
  }
}

async function renderEffectTailsGlobal(
  pattern: unknown,
  options: EffectTailRenderOptions,
): Promise<PreparedEffectTail[]> {
  const { cps, atCycle, isCancelled } = options;
  if (
    typeof OfflineAudioContext === 'undefined' ||
    !Number.isFinite(cps) ||
    cps <= 0 ||
    !Number.isFinite(atCycle) ||
    atCycle <= 0 ||
    isCancelled?.()
  ) {
    return [];
  }
  await waitForEffectRender();
  if (isCancelled?.()) {
    return [];
  }
  const liveContext = getLiveAudioContext();
  if (!(liveContext?.sampleRate > 0)) {
    return [];
  }
  let plans: OrbitHistoryPlan[];
  try {
    plans = await buildOrbitHistoryPlans(pattern, cps, atCycle, isCancelled);
  } catch (error) {
    console.warn('Nie udało się przygotować historii ogonów efektów', error);
    return [];
  }
  if (plans.length === 0 || isCancelled?.()) {
    return [];
  }

  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  activeEffectRender = gate;
  const tails: PreparedEffectTail[] = [];
  try {
    for (const plan of plans) {
      if (isCancelled?.()) {
        break;
      }
      try {
        const tail = await renderOrbitHistorySandbox(
          plan,
          liveContext,
          cps,
          atCycle,
          isCancelled,
        );
        if (tail) {
          tails.push(tail);
        }
      } catch (error) {
        if (isCancelled?.()) {
          break;
        }
        console.warn(
          `Nie udało się odtworzyć historii ogona efektu dla orbity ${plan.orbit}`,
          error,
        );
      }
    }
    return tails;
  } finally {
    release();
    if (activeEffectRender === gate) {
      activeEffectRender = null;
    }
  }
}

function fadeAndDisposeOrbit(orbit: AudioOrbitLike, context: AudioContext): void {
  try {
    const now = context.currentTime;
    const gain = orbit.output?.gain;
    if (gain) {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      gain.linearRampToValueAtTime(0, now + ORBIT_RESET_FADE_SECONDS);
    }
  } catch (error) {
    console.warn('Nie udało się wyciszyć starej orbity', error);
  }
  setTimeout(
    () => {
      try {
        orbit.output.disconnect();
      } catch {
        void 0;
      }
      try {
        orbit.disconnect();
      } catch {
        void 0;
      }
    },
    Math.round(ORBIT_RESET_FADE_SECONDS * 1000) + 30,
  );
}

function resetOrbitEffectsGlobal(profiles?: readonly OrbitEffectProfile[]): void {
  if (activeEffectRender) {
    return;
  }
  try {
    const context = getLiveAudioContext();
    const controller = getSuperdoughAudioController();
    const oldOrbits: AudioOrbitLike[] = [];
    for (const key of Object.keys(controller.nodes)) {
      const orbitNumber = Number(key);
      if (!Number.isFinite(orbitNumber) || orbitNumber >= nextScrubOrbit) {
        continue;
      }
      const orbit = controller.nodes[orbitNumber];
      delete controller.nodes[orbitNumber];
      if (orbit) {
        oldOrbits.push(orbit);
      }
    }
    for (const orbit of oldOrbits) {
      fadeAndDisposeOrbit(orbit, context);
    }
    if (!profiles?.length) {
      return;
    }
    for (const profile of profiles) {
      if (!profile || !Number.isFinite(profile.orbit) || profile.orbit >= nextScrubOrbit) {
        continue;
      }
      try {
        const orbit = controller.getOrbit(profile.orbit, [0, 1]) as unknown as {
          getReverb?: (
            duration?: number,
            fade?: number,
            lp?: number,
            dim?: number,
            ir?: AudioBuffer,
            irspeed?: number,
            irbegin?: number,
          ) => ReverbNodeLike;
        };
        if (profile.hasRoom && profile.roomIrBuffer && typeof orbit.getReverb === 'function') {
          if (profile.customIr) {
            orbit.getReverb(
              profile.roomDuration,
              profile.roomFade,
              profile.roomLp,
              profile.roomDim,
              profile.roomIrBuffer,
              profile.roomIrSpeed,
              profile.roomIrBegin,
            );
          } else {
            const fullDuration = Math.max(
              profile.roomIrBuffer.duration,
              profile.roomDuration ?? 2,
            );
            const node = orbit.getReverb(
              fullDuration,
              profile.roomFade,
              profile.roomLp,
              profile.roomDim,
              profile.roomIrBuffer,
              profile.roomIrSpeed,
              profile.roomIrBegin,
            );
            node.duration = profile.roomDuration;
            node.ir = undefined;
          }
        }
      } catch (error) {
        console.warn(`Nie udało się przygotować świeżej orbity ${profile.orbit}`, error);
      }
    }
  } catch (error) {
    console.warn('Nie udało się wyczyścić pamięci orbit', error);
  }
}

function removeEffectTailVoice(voice: EffectTailVoice): void {
  const index = effectTailVoices.indexOf(voice);
  if (index >= 0) {
    effectTailVoices.splice(index, 1);
  }
}

function ensureEffectTailSoundRegistered(): void {
  if (effectTailSoundRegistered) {
    return;
  }
  try {
    if (!getSound(EFFECT_TAIL_SOUND_KEY)) {
      registerSound(
        EFFECT_TAIL_SOUND_KEY,
        async (time, value, onEnded) => {
          const rawSpec = value.__effectTailSpec;
          const spec =
            rawSpec && typeof rawSpec === 'object'
              ? (rawSpec as EffectTailSoundSpec)
              : undefined;
          if (!spec?.buffer || !(spec.buffer.duration > 0) || !Number.isFinite(time)) {
            return undefined;
          }
          const context = getLiveAudioContext();
          const source = context.createBufferSource();
          source.buffer = spec.buffer;
          const gain = context.createGain();
          gain.gain.value = 1;
          const voice: EffectTailVoice = { source, gain, context };
          effectTailVoices.push(voice);
          let cleaned = false;
          const cleanup = () => {
            if (cleaned) {
              return;
            }
            cleaned = true;
            removeEffectTailVoice(voice);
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
          onceEnded(source, cleanup);
          source.start(time, 0, Math.max(0.001, spec.buffer.duration));
          const stop = (endTime?: number) => {
            try {
              source.stop(endTime);
            } catch {
              void 0;
            }
          };
          return { node: gain, nodes: { source: [source] }, stop };
        },
        EFFECT_TAIL_SOUND_DATA,
      );
    }
    effectTailSoundRegistered = true;
  } catch (error) {
    console.warn('Nie udało się zarejestrować źródła ogona efektu', error);
  }
}

function stopEffectTailsGlobal(): void {
  const voices = effectTailVoices;
  effectTailVoices = [];
  for (const voice of voices) {
    try {
      const now = voice.context.currentTime;
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
      voice.gain.gain.linearRampToValueAtTime(0, now + EFFECT_TAIL_VOICE_FADE_SECONDS);
      voice.source.stop(now + EFFECT_TAIL_VOICE_FADE_SECONDS + 0.005);
    } catch {
      void 0;
    }
    setTimeout(
      () => {
        try {
          voice.source.disconnect();
        } catch {
          void 0;
        }
        try {
          voice.gain.disconnect();
        } catch {
          void 0;
        }
      },
      Math.round((EFFECT_TAIL_VOICE_FADE_SECONDS + 0.02) * 1000),
    );
  }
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
  await waitForEffectRender();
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


interface BufferScheduleEntry {
  timeSeconds: number;
  value: Record<string, unknown>;
  durationSeconds: number;
  cycle: number;
}

class BufferRenderOrbit {
  readonly audioContext: OfflineContextLike;
  readonly output: GainNode;
  readonly summingNode: GainNode;
  delayNode?: FeedbackDelayLike;
  reverbNode?: ReverbNodeLike;
  private reverbGenerationPending = false;
  private reverbGenerationPrevious: AudioBuffer | null = null;

  constructor(audioContext: OfflineContextLike) {
    this.audioContext = audioContext;
    this.output = new GainNode(audioContext, {
      gain: 1,
      channelCount: 2,
      channelCountMode: 'explicit',
    });
    this.summingNode = new GainNode(audioContext, {
      gain: 1,
      channelCount: 2,
      channelCountMode: 'explicit',
    });
    this.summingNode.connect(this.output);
    this.output.connect(audioContext.destination);
  }

  getDelay(delaytime = 0, feedback = 0.5, t = 0): FeedbackDelayLike {
    const clampedFeedback = Math.min(0.98, Math.max(0, feedback));
    if (this.delayNode == null) {
      this.delayNode = this.audioContext.createFeedbackDelay(1, delaytime, clampedFeedback);
      this.delayNode.connect(this.summingNode);
      this.delayNode.start?.(t);
    }
    if (this.delayNode.delayTime.value !== delaytime) {
      this.delayNode.delayTime.setValueAtTime(delaytime, t);
    }
    if (this.delayNode.feedback.value !== clampedFeedback) {
      this.delayNode.feedback.setValueAtTime(clampedFeedback, t);
    }
    return this.delayNode;
  }

  getReverb(
    duration?: number,
    fade?: number,
    lp?: number,
    dim?: number,
    ir?: AudioBuffer,
    irspeed?: number,
    irbegin?: number,
  ): ReverbNodeLike {
    if (this.reverbNode == null) {
      this.reverbNode = this.audioContext.createReverb(
        duration,
        fade,
        lp,
        dim,
        ir,
        irspeed,
        irbegin,
      );
      this.reverbNode.connect(this.summingNode);
      this.reverbGenerationPending = ir == null && this.reverbNode.buffer == null;
      this.reverbGenerationPrevious = this.reverbNode.buffer;
    }
    const node = this.reverbNode;
    if (
      hasChanged(duration, node.duration) ||
      hasChanged(fade, node.fade) ||
      hasChanged(lp, node.lp) ||
      hasChanged(dim, node.dim) ||
      hasChanged(irspeed, node.irspeed) ||
      hasChanged(irbegin, node.irbegin) ||
      node.ir !== ir
    ) {
      this.reverbGenerationPrevious = node.buffer;
      this.reverbGenerationPending = ir == null;
      node.generate?.(duration, fade, lp, dim, ir, irspeed, irbegin);
      if (ir != null || node.buffer !== this.reverbGenerationPrevious) {
        this.reverbGenerationPending = false;
      }
    }
    return node;
  }

  private isReverbReady(): boolean {
    const node = this.reverbNode;
    if (!node) {
      return true;
    }
    if (!this.reverbGenerationPending) {
      return Boolean(node.buffer);
    }
    if (!node.buffer) {
      return false;
    }
    return node.buffer !== this.reverbGenerationPrevious;
  }

  async waitForReverb(isCancelled?: () => boolean): Promise<boolean> {
    const deadline = Date.now() + EFFECT_TAIL_REVERB_WAIT_MS;
    while (!this.isReverbReady()) {
      if (isCancelled?.() || Date.now() > deadline) {
        return false;
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 10);
      });
    }
    this.reverbGenerationPending = false;
    return true;
  }

  sendDelay(node: AudioNode, amount: number): GainNode {
    const send = this.audioContext.createGain();
    send.gain.value = amount;
    node.connect(send);
    if (this.delayNode) {
      send.connect(this.delayNode);
    }
    return send;
  }

  sendReverb(node: AudioNode, amount: number): GainNode {
    const send = this.audioContext.createGain();
    send.gain.value = amount;
    node.connect(send);
    if (this.reverbNode) {
      send.connect(this.reverbNode);
    }
    return send;
  }

  connectToOutput(node: AudioNode): void {
    node.connect(this.output);
  }

  duck(): void {
    void 0;
  }

  getDjf(): GainNode {
    const gain = this.audioContext.createGain();
    gain.connect(this.summingNode);
    return gain;
  }

  disconnect(): void {
    try {
      this.output.disconnect();
    } catch {
      void 0;
    }
    try {
      this.summingNode.disconnect();
    } catch {
      void 0;
    }
    try {
      this.delayNode?.disconnect();
    } catch {
      void 0;
    }
    try {
      this.reverbNode?.disconnect();
    } catch {
      void 0;
    }
  }
}

class BufferRenderController {
  readonly audioContext: OfflineContextLike;
  readonly nodes: Record<number, BufferRenderOrbit> = {};
  readonly buses: Record<number, GainNode> = {};

  constructor(audioContext: OfflineContextLike) {
    this.audioContext = audioContext;
  }

  getOrbit(orbitNumber: number): BufferRenderOrbit {
    if (this.nodes[orbitNumber] == null) {
      this.nodes[orbitNumber] = new BufferRenderOrbit(this.audioContext);
    }
    return this.nodes[orbitNumber];
  }

  getBus(busNumber: number): GainNode {
    if (this.buses[busNumber] == null) {
      this.buses[busNumber] = this.audioContext.createGain();
    }
    return this.buses[busNumber];
  }

  duck(): void {
    void 0;
  }
}

async function buildOfflineRenderEntries(
  pattern: unknown,
  renderStartCycle: number,
  toCycle: number,
  cps: number,
  maxEvents: number,
  isCancelled?: () => boolean,
  failOnLimit = false,
): Promise<BufferScheduleEntry[] | null> {
  const events = queryEventsGlobal(pattern, renderStartCycle, toCycle, cps);
  const entries: BufferScheduleEntry[] = [];
  const spanSeconds = Math.max(0, (toCycle - renderStartCycle) / cps);
  for (const event of events) {
    if (isCancelled?.()) {
      return [];
    }
    if (entries.length >= maxEvents) {
      if (failOnLimit) {
        console.warn('Przekroczono limit liczby zdarzeń w renderze offline:', maxEvents);
        return null;
      }
      console.warn('Ograniczono liczbę zdarzeń w renderze offline do ', maxEvents);
      break;
    }
    if (
      !event ||
      !Number.isFinite(event.at) ||
      event.at < renderStartCycle - SCRUB_QUERY_TOLERANCE ||
      event.at >= toCycle - SCRUB_QUERY_TOLERANCE
    ) {
      if (event && event.at < renderStartCycle - SCRUB_QUERY_TOLERANCE) {
        // obsłużone poniżej przez gałąź sliced
      } else {
        continue;
      }
    }
    if (event.at < renderStartCycle - SCRUB_QUERY_TOLERANCE) {
      let slice: PreparedEventSlice | null;
      try {
        slice = await prepareEventSliceGlobal(event, {
          cps,
          atCycle: renderStartCycle,
          drySends: false,
        });
      } catch (error) {
        console.warn('Nie udało się przygotować aktywnego zdarzenia do renderu offline', error);
        continue;
      }
      if (!slice || !(slice.holdCycles > 0)) {
        continue;
      }
      const durationSeconds = Math.min(slice.holdCycles / cps, spanSeconds);
      if (!(durationSeconds > 0)) {
        continue;
      }
      entries.push({
        timeSeconds: 0,
        value: { ...slice.value },
        durationSeconds,
        cycle: event.at,
      });
    } else {
      const value = readHapValue(event.handle);
      if (!value) {
        continue;
      }
      const durationSeconds = Math.min(
        Math.max(event.durationCycles, 0.0001) / cps,
        Math.max(0, (toCycle - event.at) / cps),
      );
      if (!(durationSeconds > 0)) {
        continue;
      }
      entries.push({
        timeSeconds: Math.max(0, (event.at - renderStartCycle) / cps),
        value: { ...value },
        durationSeconds,
        cycle: event.at,
      });
    }
  }
  entries.sort((left, right) => left.timeSeconds - right.timeSeconds);
  return entries;
}

interface OfflineRenderRequest {
  cps: number;
  renderStartCycle: number;
  toCycle: number;
  offlineSeconds: number;
  sampleRate: number;
  maxEvents: number;
  failOnEventLimit?: boolean;
  isCancelled?: () => boolean;
}

async function renderOfflineTimelineRaw(
  pattern: unknown,
  request: OfflineRenderRequest,
): Promise<AudioBuffer | null> {
  const liveContext = getLiveAudioContext();
  if (!(request.sampleRate > 0) || request.isCancelled?.()) {
    return null;
  }
  await waitForEffectRender();
  if (request.isCancelled?.()) {
    return null;
  }
  let entries: BufferScheduleEntry[] | null;
  try {
    entries = await buildOfflineRenderEntries(
      pattern,
      request.renderStartCycle,
      request.toCycle,
      request.cps,
      request.maxEvents,
      request.isCancelled,
      request.failOnEventLimit,
    );
  } catch (error) {
    console.warn('Nie udało się przygotować zdarzeń do renderu offline', error);
    return null;
  }
  if (!entries || request.isCancelled?.()) {
    return null;
  }
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  activeEffectRender = gate;
  try {
    if (request.isCancelled?.()) {
      return null;
    }
    const frames = Math.ceil(request.offlineSeconds * request.sampleRate);
    if (!(frames > 0)) {
      return null;
    }
    const offline = new OfflineAudioContext(2, frames, request.sampleRate);
    const offlineLike = offline as OfflineContextLike;
    try {
      Object.defineProperty(offline, 'close', {
        configurable: true,
        writable: true,
        value: () => Promise.resolve(),
      });
    } catch {
      void 0;
    }
    const savedController = getSuperdoughAudioController();
    const originalCloseDescriptor = Object.getOwnPropertyDescriptor(liveContext, 'close');
    let patchedClose = false;
    let swapped = false;
    let controller: BufferRenderController | null = null;
    let rendered: AudioBuffer;
    try {
      Object.defineProperty(liveContext, 'close', {
        configurable: true,
        writable: true,
        value: () => Promise.resolve(),
      });
      patchedClose = true;
      setAudioContext(offline);
      swapped = true;
      setMaxPolyphony(Math.max(DEFAULT_MAX_POLYPHONY, entries.length * 4, 256));
      controller = new BufferRenderController(offlineLike);
      setSuperdoughAudioController(controller as unknown as AudioControllerLike);
      for (const entry of entries) {
        if (request.isCancelled?.()) {
          return null;
        }
        await superdough(
          entry.value,
          entry.timeSeconds,
          entry.durationSeconds,
          request.cps,
          entry.cycle,
        );
        for (const orbit of Object.values(controller.nodes)) {
          if (orbit.reverbNode) {
            const ready = await orbit.waitForReverb(request.isCancelled);
            if (!ready) {
              if (request.isCancelled?.()) {
                return null;
              }
              throw new Error('Pogłos nie zdążył zostać wygenerowany przed renderem offline.');
            }
          }
        }
      }
      if (request.isCancelled?.()) {
        return null;
      }
      rendered = await offline.startRendering();
    } finally {
      setMaxPolyphony(DEFAULT_MAX_POLYPHONY);
      if (swapped) {
        try {
          setAudioContext(liveContext);
        } catch (error) {
          console.warn('Nie udało się przywrócić kontekstu audio po renderze offline', error);
        }
      }
      try {
        setSuperdoughAudioController(savedController);
      } catch (error) {
        console.warn('Nie udało się przywrócić kontrolera audio po renderze offline', error);
      }
      if (patchedClose) {
        try {
          if (originalCloseDescriptor) {
            Object.defineProperty(liveContext, 'close', originalCloseDescriptor);
          } else {
            delete (liveContext as { close?: unknown }).close;
          }
        } catch (error) {
          console.warn('Nie udało się przywrócić metody close kontekstu audio', error);
        }
      }
      if (controller) {
        for (const orbit of Object.values(controller.nodes)) {
          orbit.disconnect();
        }
      }
    }
    if (request.isCancelled?.()) {
      return null;
    }
    return rendered;
  } finally {
    release();
    if (activeEffectRender === gate) {
      activeEffectRender = null;
    }
  }
}

function scaleChannels(channels: Float32Array[], gain: number): void {
  if (!Number.isFinite(gain) || gain === 1) {
    return;
  }
  for (const channel of channels) {
    for (let index = 0; index < channel.length; index += 1) {
      channel[index] *= gain;
    }
  }
}

function applyFadeOut(channel: Float32Array, frames: number): void {
  const count = Math.min(channel.length, Math.max(0, Math.round(frames)));
  if (!(count > 0)) {
    return;
  }
  for (let index = 0; index < count; index += 1) {
    const position = count - 1 - index;
    const gain = count <= 1 ? 0 : position / (count - 1);
    channel[channel.length - count + index] *= gain;
  }
}

async function renderTimelineBufferGlobal(
  pattern: unknown,
  options: BufferRenderOptions,
): Promise<RenderedTimelineBuffer | null> {
  if (
    typeof OfflineAudioContext === 'undefined' ||
    !options ||
    !Number.isFinite(options.cps) ||
    options.cps <= 0 ||
    !Number.isFinite(options.fromCycle) ||
    !Number.isFinite(options.toCycle) ||
    options.toCycle <= options.fromCycle ||
    options.isCancelled?.()
  ) {
    return null;
  }
  const resolved = resolveBufferRenderPlan(
    { fromCycle: options.fromCycle, toCycle: options.toCycle },
    options.toCycle,
    options.cps,
  );
  if (!resolved.ok) {
    console.warn('Nieprawidłowy zakres bufora:', resolved.error);
    return null;
  }
  const liveContext = getLiveAudioContext();
  const sampleRate = liveContext?.sampleRate;
  if (!(sampleRate > 0) || options.isCancelled?.()) {
    return null;
  }
  const startedAt = Date.now();
  try {
    const plan = resolved.plan;
    const rendered = await renderOfflineTimelineRaw(pattern, {
      cps: options.cps,
      renderStartCycle: resolved.renderStartCycle,
      toCycle: options.toCycle,
      offlineSeconds: plan.offlineSeconds,
      sampleRate,
      maxEvents: BUFFER_RENDER_MAX_EVENTS,
      isCancelled: options.isCancelled,
    });
    if (!rendered || options.isCancelled?.()) {
      return null;
    }
    const renderedSampleRate = rendered.sampleRate || sampleRate;
    const prerollFrames = Math.round(plan.prerollSeconds * renderedSampleRate);
    const sourceFrames = Math.round(plan.sourceSeconds * renderedSampleRate);
    if (!(sourceFrames > 0) || prerollFrames >= rendered.length) {
      return null;
    }
    const availableFrames = Math.max(0, rendered.length - prerollFrames);
    const sourceFramesClamped = Math.min(sourceFrames, availableFrames);
    const tailFrames = Math.min(
      Math.max(0, availableFrames - sourceFramesClamped),
      Math.round(plan.tailSeconds * renderedSampleRate),
    );
    const renderedLeft = rendered.getChannelData(0);
    const renderedRight =
      rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : renderedLeft;
    const loopLeft = new Float32Array(sourceFramesClamped);
    const loopRight = new Float32Array(sourceFramesClamped);
    loopLeft.set(renderedLeft.subarray(prerollFrames, prerollFrames + sourceFramesClamped));
    loopRight.set(renderedRight.subarray(prerollFrames, prerollFrames + sourceFramesClamped));
    const masterGain = Number.isFinite(options.masterGain) && (options.masterGain ?? 0) >= 0
      ? options.masterGain ?? 1
      : 1;
    scaleChannels([loopLeft, loopRight], masterGain);
    if (tailFrames > 0) {
      const tailLeft = new Float32Array(tailFrames);
      const tailRight = new Float32Array(tailFrames);
      const tailStart = prerollFrames + sourceFramesClamped;
      tailLeft.set(renderedLeft.subarray(tailStart, tailStart + tailFrames));
      tailRight.set(renderedRight.subarray(tailStart, tailStart + tailFrames));
      scaleChannels([tailLeft, tailRight], masterGain);
      const fadeOutFrames = Math.min(tailFrames, Math.round(0.05 * renderedSampleRate));
      foldTailIntoLoop([loopLeft, loopRight], [tailLeft, tailRight], sourceFramesClamped, fadeOutFrames);
    }
    const normalized = normalizeBufferPeak([loopLeft, loopRight]);
    const buffer = liveContext.createBuffer(2, sourceFramesClamped, renderedSampleRate);
    buffer.copyToChannel(loopLeft, 0);
    buffer.copyToChannel(loopRight, 1);
    return {
      buffer,
      sampleRate: renderedSampleRate,
      range: { fromCycle: options.fromCycle, toCycle: options.toCycle },
      cps: options.cps,
      sourceSeconds: sourceFramesClamped / renderedSampleRate,
      peak: normalized.peak,
      renderMs: Date.now() - startedAt,
    };
  } catch (error) {
    console.warn('Nie udało się wyrenderować bufora timeline', error);
    return null;
  }
}

async function renderTimelineExportGlobal(
  pattern: unknown,
  options: ExportRenderOptions,
): Promise<RenderedTrackExport | null> {
  if (
    typeof OfflineAudioContext === 'undefined' ||
    !options ||
    !Number.isFinite(options.cps) ||
    options.cps <= 0 ||
    !Number.isFinite(options.fromCycle) ||
    !Number.isFinite(options.toCycle) ||
    options.toCycle <= options.fromCycle ||
    options.isCancelled?.()
  ) {
    return null;
  }
  const resolved = resolveExportPlan(
    { fromCycle: options.fromCycle, toCycle: options.toCycle },
    options.toCycle,
    options.cps,
    options.includeTail,
  );
  if (!resolved.ok) {
    console.warn('Nieprawidłowy plan eksportu:', resolved.error);
    return null;
  }
  const plan = resolved.plan;
  const liveContext = getLiveAudioContext();
  const sampleRate = liveContext?.sampleRate;
  if (!(sampleRate > 0) || options.isCancelled?.()) {
    return null;
  }
  const startedAt = Date.now();
  try {
    const rendered = await renderOfflineTimelineRaw(pattern, {
      cps: options.cps,
      renderStartCycle: resolved.plan.renderStartCycle,
      toCycle: options.toCycle,
      offlineSeconds: plan.offlineSeconds,
      sampleRate,
      maxEvents: EXPORT_MAX_EVENTS,
      failOnEventLimit: true,
      isCancelled: options.isCancelled,
    });
    if (!rendered || options.isCancelled?.()) {
      return null;
    }
    const renderedSampleRate = rendered.sampleRate || sampleRate;
    const prerollFrames = Math.round(plan.prerollSeconds * renderedSampleRate);
    const sourceFrames = Math.round(plan.sourceSeconds * renderedSampleRate);
    if (!(sourceFrames > 0) || prerollFrames >= rendered.length) {
      return null;
    }
    const availableFrames = Math.max(0, rendered.length - prerollFrames);
    const sourceFramesClamped = Math.min(sourceFrames, availableFrames);
    const renderedLeft = rendered.getChannelData(0);
    const renderedRight =
      rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : renderedLeft;
    const sourceLeft = new Float32Array(sourceFramesClamped);
    const sourceRight = new Float32Array(sourceFramesClamped);
    sourceLeft.set(renderedLeft.subarray(prerollFrames, prerollFrames + sourceFramesClamped));
    sourceRight.set(renderedRight.subarray(prerollFrames, prerollFrames + sourceFramesClamped));
    const maxTailFrames = plan.tailSeconds > 0
      ? Math.min(
          Math.max(0, availableFrames - sourceFramesClamped),
          Math.round(plan.tailSeconds * renderedSampleRate),
        )
      : 0;
    let tailLeft = new Float32Array(maxTailFrames);
    let tailRight = new Float32Array(maxTailFrames);
    if (maxTailFrames > 0) {
      const tailStart = prerollFrames + sourceFramesClamped;
      tailLeft.set(renderedLeft.subarray(tailStart, tailStart + maxTailFrames));
      tailRight.set(renderedRight.subarray(tailStart, tailStart + maxTailFrames));
    }
    const masterGain = Number.isFinite(options.masterGain) && options.masterGain >= 0
      ? options.masterGain
      : 1;
    scaleChannels([sourceLeft, sourceRight, tailLeft, tailRight], masterGain);
    let actualTailFrames = 0;
    if (options.includeTail && maxTailFrames > 0) {
      const fadeFrames = Math.min(
        maxTailFrames,
        Math.round(EXPORT_FADE_OUT_SECONDS * renderedSampleRate),
      );
      applyFadeOut(tailLeft, fadeFrames);
      applyFadeOut(tailRight, fadeFrames);
      const audible = trimTailSilence(
        [tailLeft.subarray(0, maxTailFrames), tailRight.subarray(0, maxTailFrames)],
        EXPORT_SILENCE_THRESHOLD,
      );
      if (audible > 0) {
        const keep = Math.round(EXPORT_TAIL_KEEP_SECONDS * renderedSampleRate);
        actualTailFrames = Math.min(maxTailFrames, Math.min(maxTailFrames, audible + keep));
        tailLeft = tailLeft.subarray(0, actualTailFrames);
        tailRight = tailRight.subarray(0, actualTailFrames);
      } else {
        tailLeft = new Float32Array(0);
        tailRight = new Float32Array(0);
      }
    } else {
      tailLeft = new Float32Array(0);
      tailRight = new Float32Array(0);
      const endFade = Math.min(
        sourceFramesClamped,
        Math.round(EXPORT_END_FADE_SECONDS * renderedSampleRate),
      );
      applyFadeOut(sourceLeft, endFade);
      applyFadeOut(sourceRight, endFade);
    }
    const totalFrames = sourceFramesClamped + actualTailFrames;
    const allLeft = new Float32Array(totalFrames);
    const allRight = new Float32Array(totalFrames);
    allLeft.set(sourceLeft, 0);
    allRight.set(sourceRight, 0);
    if (actualTailFrames > 0) {
      allLeft.set(tailLeft, sourceFramesClamped);
      allRight.set(tailRight, sourceFramesClamped);
    }
    const peak = measureTrackPeak([allLeft, allRight]);
    const buffer = liveContext.createBuffer(2, totalFrames, renderedSampleRate);
    buffer.copyToChannel(allLeft, 0);
    buffer.copyToChannel(allRight, 1);
    return {
      buffer,
      sampleRate: renderedSampleRate,
      range: plan.range,
      cps: options.cps,
      sourceSeconds: sourceFramesClamped / renderedSampleRate,
      tailSeconds: actualTailFrames / renderedSampleRate,
      peak,
      normalizedGain: 1,
      renderMs: Date.now() - startedAt,
    };
  } catch (error) {
    console.warn('Nie udało się wyrenderować eksportu timeline', error);
    return null;
  }
}

async function ensureBufferWorklet(context: AudioContext): Promise<void> {
  if (bufferWorkletContext === context && bufferWorkletLoad) {
    await bufferWorkletLoad;
    return;
  }
  if (!context.audioWorklet || typeof AudioWorkletNode === 'undefined') {
    throw new Error('AudioWorklet nie jest dostępny w tym środowisku.');
  }
  const load = context.audioWorklet.addModule(bufferPlayerWorkletUrl).then(() => undefined);
  bufferWorkletContext = context;
  bufferWorkletLoad = load;
  try {
    await load;
  } catch (error) {
    if (bufferWorkletLoad === load) {
      bufferWorkletContext = null;
      bufferWorkletLoad = null;
    }
    throw error;
  }
}

function advanceBufferAnchor(
  anchor: BufferPlaybackAnchor,
  lengthSeconds: number,
  nowMs: number,
): BufferPlaybackAnchor {
  if (!anchor.playing || !(lengthSeconds > 0)) {
    return { ...anchor, atMs: nowMs };
  }
  const elapsedSeconds = Math.max(0, (nowMs - anchor.atMs) / 1000);
  const direction = anchor.reverse ? -1 : 1;
  const raw = anchor.sourceSeconds + elapsedSeconds * anchor.rate * direction;
  const sourceSeconds = ((raw % lengthSeconds) + lengthSeconds) % lengthSeconds;
  return { ...anchor, sourceSeconds, atMs: nowMs };
}

function disposeBufferVoice(voice: BufferPlaybackVoice, fadeSeconds = 0.015): void {
  try {
    const now = voice.context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + fadeSeconds);
  } catch (error) {
    console.warn('Nie udało się wyciszyć głosu bufora', error);
  }
  try {
    voice.node.port.postMessage({ type: 'stop' });
  } catch {
    void 0;
  }
  setTimeout(
    () => {
      try {
        voice.node.port.onmessage = null;
      } catch {
        void 0;
      }
      try {
        voice.node.disconnect();
      } catch {
        void 0;
      }
      try {
        voice.gain.disconnect();
      } catch {
        void 0;
      }
    },
    Math.round(fadeSeconds * 1000) + 30,
  );
}

async function startBufferPlaybackGlobal(
  rendered: RenderedTimelineBuffer,
  options: BufferPlaybackOptions,
): Promise<BufferPlaybackAnchor> {
  if (
    !rendered ||
    !rendered.buffer ||
    !(rendered.buffer.length > 0) ||
    !Number.isFinite(rendered.buffer.sampleRate)
  ) {
    throw new Error('Bufor odtwarzania jest pusty lub niepoprawny.');
  }
  const context = getLiveAudioContext();
  if (!context) {
    throw new Error('Brak kontekstu audio.');
  }
  if (context.state === 'suspended') {
    void context.resume().catch((error) => {
      console.warn('Nie udało się wznowić kontekstu audio dla bufora', error);
    });
  }
  await ensureBufferWorklet(context);
  if (bufferPlaybackVoice) {
    const old = bufferPlaybackVoice;
    bufferPlaybackVoice = null;
    disposeBufferVoice(old);
  }
  const transform = normalizeBufferTransform(options.transform);
  const generation = ++bufferPlaybackGeneration;
  const node = new AudioWorkletNode(context, 'str-blocks-buffer-player', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
  });
  const gain = context.createGain();
  gain.gain.value = 1;
  node.connect(gain);
  gain.connect(context.destination);
  const leftData = rendered.buffer.getChannelData(0);
  const rightData =
    rendered.buffer.numberOfChannels > 1 ? rendered.buffer.getChannelData(1) : leftData;
  const left = new Float32Array(leftData.length);
  const right = new Float32Array(rightData.length);
  left.set(leftData);
  right.set(rightData);
  const lengthSeconds = rendered.sourceSeconds > 0
    ? rendered.sourceSeconds
    : rendered.buffer.duration;
  const startSeconds = bufferCycleToSeconds(options.startCycle, rendered.range, rendered.cps);
  const voice: BufferPlaybackVoice = {
    node,
    gain,
    context,
    buffer: rendered,
    transform,
    generation,
    lengthSeconds,
  };
  bufferPlaybackVoice = voice;
  const startSecondsWrapped =
    lengthSeconds > 0 ? ((startSeconds % lengthSeconds) + lengthSeconds) % lengthSeconds : 0;
  bufferPlaybackAnchor = {
    sourceSeconds: startSecondsWrapped,
    atMs: performance.now(),
    rate: transform.rate,
    reverse: transform.reverse,
    playing: true,
  };
  node.port.onmessage = (event: MessageEvent) => {
    const data = event.data as {
      type?: string;
      sourceSeconds?: number;
      playing?: boolean;
    } | null;
    if (
      !data ||
      data.type !== 'position' ||
      bufferPlaybackVoice !== voice ||
      voice.generation !== generation
    ) {
      return;
    }
    if (typeof data.sourceSeconds === 'number' && Number.isFinite(data.sourceSeconds)) {
      bufferPlaybackAnchor = {
        sourceSeconds: data.sourceSeconds,
        atMs: performance.now(),
        rate: voice.transform.rate,
        reverse: voice.transform.reverse,
        playing: data.playing !== false,
      };
    }
  };
  node.port.postMessage(
    {
      type: 'load',
      left,
      right,
      sampleRate: rendered.buffer.sampleRate,
      transform,
      startSeconds: startSecondsWrapped,
    },
    [left.buffer, right.buffer],
  );
  return bufferPlaybackAnchor;
}

function updateBufferPlaybackGlobal(transform: BufferTransform): void {
  const voice = bufferPlaybackVoice;
  if (!voice) {
    return;
  }
  const next = normalizeBufferTransform(transform);
  const now = performance.now();
  if (bufferPlaybackAnchor) {
    bufferPlaybackAnchor = advanceBufferAnchor(
      bufferPlaybackAnchor,
      voice.lengthSeconds,
      now,
    );
  }
  voice.transform = next;
  if (bufferPlaybackAnchor) {
    bufferPlaybackAnchor = {
      ...bufferPlaybackAnchor,
      atMs: now,
      rate: next.rate,
      reverse: next.reverse,
    };
  }
  try {
    voice.node.port.postMessage({ type: 'transform', transform: next });
  } catch (error) {
    console.warn('Nie udało się zaktualizować przekształcenia bufora', error);
  }
}

function seekBufferPlaybackGlobal(cycle: number): void {
  const voice = bufferPlaybackVoice;
  if (!voice) {
    return;
  }
  const seconds = bufferCycleToSeconds(cycle, voice.buffer.range, voice.buffer.cps);
  const now = performance.now();
  bufferPlaybackAnchor = {
    sourceSeconds: seconds,
    atMs: now,
    rate: voice.transform.rate,
    reverse: voice.transform.reverse,
    playing: true,
  };
  try {
    voice.node.port.postMessage({ type: 'seek', seconds });
  } catch (error) {
    console.warn('Nie udało się przewinąć bufora', error);
  }
}

function stopBufferPlaybackGlobal(): void {
  const voice = bufferPlaybackVoice;
  bufferPlaybackVoice = null;
  bufferPlaybackAnchor = null;
  bufferPlaybackGeneration += 1;
  if (voice) {
    disposeBufferVoice(voice);
  }
}

function getBufferPlaybackPositionGlobal(): BufferPlaybackAnchor | null {
  return bufferPlaybackAnchor ? { ...bufferPlaybackAnchor } : null;
}

function createScrubVoice(): ScrubVoice | null {
  try {
    const context = getLiveAudioContext();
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
    gain.connect(getLiveMasterDestination(context));
    return { orbitNumber, orbit, gain, context, controller };
  } catch (error) {
    console.warn('Nie udało się utworzyć głosu scrubu', error);
    return null;
  }
}

function fadeAndDisposeScrubVoice(voice: ScrubVoice): void {
  try {
    const context = voice.context;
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
        delete voice.controller.nodes[voice.orbitNumber];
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
  const context = getLiveAudioContext();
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

async function playEventSliceGlobal(
  slice: PreparedEventSlice,
  options: RetriggerOptions,
): Promise<unknown> {
  await waitForEffectRender();
  if (
    !scrubActive ||
    !slice ||
    !Number.isFinite(options.cps) ||
    options.cps <= 0 ||
    !Number.isFinite(slice.holdCycles) ||
    slice.holdCycles <= 0
  ) {
    return undefined;
  }
  const voice = createScrubVoice();
  if (!voice) {
    return undefined;
  }
  stopScrubVoices();
  scrubVoices.push(voice);
  const value: Record<string, unknown> = { ...slice.value };
  value.orbit = voice.orbitNumber;
  if (options.drySends !== false) {
    value.room = 0;
    value.delay = 0;
  }
  const context = voice.context;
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
  liveAudioContext = context;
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
    ensureEffectTailSoundRegistered();
    return repl;
  })();
  return initDone;
}

export const strudelRuntime: StrudelRuntime = {
  initAudioOnFirstClick: () => initAudioOnFirstClick(),
  initStrudel: (options) => initRuntime(options),
  evaluate: (code, autoplay = true) => requireRepl().evaluate(code, autoplay),
  evaluatePattern: (code) => evaluatePatternGlobal(code),
  timelinePattern: (clips, totalLength, startCycle = 0, catchUp, effectTails) =>
    timelinePatternGlobal(clips, totalLength, startCycle, catchUp, effectTails),
  playPattern: (pattern) => playPatternGlobal(pattern),
  setTrackMix: (snapshot) => setTrackMixGlobal(snapshot),
  currentCycle: () => currentCycleGlobal(),
  hush: () => hushGlobal(),
  queryScrubEvents: (pattern, fromCycle, toCycle, cps) =>
    queryScrubEventsGlobal(pattern, fromCycle, toCycle, cps),
  queryEvents: (pattern, fromCycle, toCycle, cps) =>
    queryEventsGlobal(pattern, fromCycle, toCycle, cps),
  prepareEventSlice: (event, options) => prepareEventSliceGlobal(event, options),
  playEventSlice: (slice, options) => playEventSliceGlobal(slice, options),
  renderEffectTails: (pattern, options) => renderEffectTailsGlobal(pattern, options),
  resetOrbitEffects: (profiles) => resetOrbitEffectsGlobal(profiles),
  stopEffectTails: () => stopEffectTailsGlobal(),
  renderTimelineBuffer: (pattern, options) => renderTimelineBufferGlobal(pattern, options),
  renderTimelineExport: (pattern, options) => renderTimelineExportGlobal(pattern, options),
  startBufferPlayback: (buffer, options) => startBufferPlaybackGlobal(buffer, options),
  updateBufferPlayback: (transform) => updateBufferPlaybackGlobal(transform),
  seekBufferPlayback: (cycle) => seekBufferPlaybackGlobal(cycle),
  stopBufferPlayback: () => stopBufferPlaybackGlobal(),
  getBufferPlaybackPosition: () => getBufferPlaybackPositionGlobal(),
  bufferSampleRate: () => {
    try {
      return Number(getLiveAudioContext()?.sampleRate ?? 0) || 0;
    } catch {
      return 0;
    }
  },
  beginScrubBus: () => beginScrubBusGlobal(),
  stopScrubSlice: () => stopScrubSliceGlobal(),
  endScrubBus: () => endScrubBusGlobal(),
};
