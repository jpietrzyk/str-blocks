import {
  BUFFER_STRETCH_GRAIN_MS,
  normalizeBufferTransform,
  type BufferTransform,
  type BufferTransformMode,
} from '../domain/bufferPlayback';

export interface BufferChannels {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

const TRANSITION_SECONDS = 0.02;
const SEEK_FADE_SECONDS = 0.015;
const SEARCH_SECONDS = 0.01;
const CORRELATION_STRIDE = 4;
const GRAIN_JITTER = 0.25;

function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

function clampSample(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(-1, Math.min(1, value));
}

function hashUnit(index: number): number {
  let x = (Math.imul(index | 0, 374761393) + 668265263) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177) | 0;
  x ^= x >>> 16;
  return ((x >>> 0) / 4294967295) * 2 - 1;
}

export class BufferReader {
  private readonly left: Float32Array;
  private readonly right: Float32Array;
  private readonly sampleRate: number;
  private readonly length: number;
  private transform: BufferTransform;
  private current: ReaderVoice | null;
  private previous: { voice: ReaderVoice; remaining: number; total: number } | null = null;
  private scratchLeft = new Float32Array(0);
  private scratchRight = new Float32Array(0);
  private stopped = false;

  constructor(channels: BufferChannels, transform: BufferTransform, startSeconds: number) {
    this.left = channels.left ?? new Float32Array(0);
    this.right = channels.right ?? this.left;
    this.sampleRate = channels.sampleRate > 0 ? channels.sampleRate : 48000;
    this.length = Math.min(this.left.length, this.right.length);
    this.transform = normalizeBufferTransform(transform);
    if (this.length > 0) {
      const normalized = normalizeBufferTransform(transform);
      this.current = new ReaderVoice(
        this.left,
        this.right,
        this.sampleRate,
        this.length,
        normalized,
        this.secondsToSamples(startSeconds),
      );
    } else {
      this.current = null;
    }
  }

  private secondsToSamples(seconds: number): number {
    if (!Number.isFinite(seconds) || this.length <= 0) {
      return 0;
    }
    return mod(Math.round(seconds * this.sampleRate), this.length);
  }

  setTransform(transform: BufferTransform): void {
    const next = normalizeBufferTransform(transform);
    const previousTransform = this.transform;
    this.transform = next;
    if (!this.current || this.length <= 0 || this.stopped) {
      return;
    }
    const structureChanged =
      next.mode !== previousTransform.mode ||
      next.reverse !== previousTransform.reverse ||
      (next.mode === 'granular' &&
        (Math.round(next.grainMs * 1000) !== Math.round(previousTransform.grainMs * 1000) ||
          next.density !== previousTransform.density));
    if (structureChanged) {
      this.startTransition(this.current.positionSamples(), next, TRANSITION_SECONDS);
    } else {
      this.current.setRate(next.rate);
    }
  }

  seek(seconds: number): void {
    if (!this.current || this.length <= 0 || this.stopped) {
      return;
    }
    const nextPosition =
      mod(Math.round(seconds * this.sampleRate), this.length);
    this.startTransition(nextPosition, this.transform, SEEK_FADE_SECONDS);
  }

  stop(): void {
    this.stopped = true;
  }

  positionSeconds(): number {
    if (!this.current || this.length <= 0) {
      return 0;
    }
    return this.current.positionSamples() / this.sampleRate;
  }

  private startTransition(
    positionSamples: number,
    transform: BufferTransform,
    fadeSeconds: number,
  ): void {
    if (this.current) {
      this.previous = {
        voice: this.current,
        remaining: Math.max(1, Math.round(fadeSeconds * this.sampleRate)),
        total: Math.max(1, Math.round(fadeSeconds * this.sampleRate)),
      };
    }
    this.current = new ReaderVoice(
      this.left,
      this.right,
      this.sampleRate,
      this.length,
      transform,
      positionSamples,
    );
  }

  render(left: Float32Array, right: Float32Array): void {
    const frames = Math.min(left.length, right.length);
    if (!(frames > 0)) {
      return;
    }
    left.fill(0, 0, frames);
    right.fill(0, 0, frames);
    if (this.stopped || !this.current || this.length <= 0) {
      return;
    }
    this.current.render(left, right, frames);
    if (!this.previous) {
      return;
    }
    if (this.scratchLeft.length < frames) {
      this.scratchLeft = new Float32Array(frames);
      this.scratchRight = new Float32Array(frames);
    }
    const scratchLeft = this.scratchLeft;
    const scratchRight = this.scratchRight;
    scratchLeft.fill(0, 0, frames);
    scratchRight.fill(0, 0, frames);
    const previous = this.previous;
    previous.voice.render(scratchLeft, scratchRight, frames);
    for (let i = 0; i < frames; i += 1) {
      if (previous.remaining <= 0) {
        break;
      }
      const progress = 1 - previous.remaining / previous.total;
      const oldGain = Math.cos(progress * Math.PI * 0.5);
      const newGain = Math.sin(progress * Math.PI * 0.5);
      left[i] = clampSample(left[i] * newGain + scratchLeft[i] * oldGain);
      right[i] = clampSample(right[i] * newGain + scratchRight[i] * oldGain);
      previous.remaining -= 1;
    }
    if (previous.remaining <= 0) {
      this.previous = null;
    }
  }
}

interface Grain {
  anchor: number;
  age: number;
  length: number;
}

class ReaderVoice {
  private readonly left: Float32Array;
  private readonly right: Float32Array;
  private readonly length: number;
  private readonly mode: BufferTransformMode;
  private readonly direction: number;
  private readonly grainLength: number;
  private readonly hop: number;
  private readonly searchSamples: number;
  private readonly correlationLength: number;
  private readonly jitterSamples: number;
  private cursor: number;
  private targetRate: number;
  private currentRate: number;
  private readonly rateStep: number;
  private grains: Grain[] = [];
  private samplesUntilGrain = 0;
  private previousAnchor: number | null = null;
  private grainIndex = 0;

  constructor(
    left: Float32Array,
    right: Float32Array,
    sampleRate: number,
    length: number,
    transform: BufferTransform,
    positionSamples: number,
  ) {
    this.left = left;
    this.right = right;
    this.length = length;
    this.mode = transform.mode;
    this.direction = transform.reverse ? -1 : 1;
    this.targetRate = transform.rate;
    this.currentRate = transform.rate;
    this.rateStep = Math.max(1 / Math.max(1, TRANSITION_SECONDS * sampleRate), 1e-6);
    this.cursor = mod(positionSamples, length);
    const grainMs =
      transform.mode === 'stretch' ? BUFFER_STRETCH_GRAIN_MS : transform.grainMs;
    this.grainLength = Math.max(
      2,
      Math.round((grainMs / 1000) * sampleRate),
    );
    this.hop = Math.max(1, Math.floor(this.grainLength / Math.max(2, transform.density)));
    this.searchSamples = Math.max(1, Math.round(SEARCH_SECONDS * sampleRate));
    this.correlationLength = Math.max(
      1,
      Math.min(this.grainLength - this.hop, this.hop * 2),
    );
    this.jitterSamples =
      transform.mode === 'granular'
        ? Math.round(GRAIN_JITTER * this.grainLength)
        : 0;
  }

  setRate(rate: number): void {
    this.targetRate = rate;
  }

  positionSamples(): number {
    return mod(this.cursor, this.length);
  }

  private sample(channel: Float32Array, position: number): number {
    const wrapped = mod(position, this.length);
    const i1 = Math.floor(wrapped);
    const frac = wrapped - i1;
    const i0 = (i1 - 1 + this.length) % this.length;
    const i2 = (i1 + 1) % this.length;
    const i3 = (i1 + 2) % this.length;
    const y0 = channel[i0];
    const y1 = channel[i1 % this.length];
    const y2 = channel[i2];
    const y3 = channel[i3];
    const c0 = y1;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * frac + c2) * frac + c1) * frac + c0;
  }

  private alignedAnchor(nominal: number): number {
    if (this.mode !== 'stretch' || this.previousAnchor === null) {
      return nominal;
    }
    const templateStart = this.previousAnchor + this.direction * this.hop;
    let bestOffset = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (
      let offset = -this.searchSamples;
      offset <= this.searchSamples;
      offset += CORRELATION_STRIDE
    ) {
      const candidate = nominal + offset;
      let dot = 0;
      let energyA = 0;
      let energyB = 0;
      for (let i = 0; i < this.correlationLength; i += CORRELATION_STRIDE) {
        const readOffset = this.direction * i;
        const a = this.sample(this.left, candidate + readOffset);
        const b = this.sample(this.left, templateStart + readOffset);
        dot += a * b;
        energyA += a * a;
        energyB += b * b;
      }
      const denominator = Math.sqrt(energyA * energyB);
      const score = denominator > 1e-12 ? dot / denominator : 0;
      if (score > bestScore + 1e-9) {
        bestScore = score;
        bestOffset = offset;
      }
    }
    return nominal + bestOffset;
  }

  private startGrain(): void {
    let anchor = this.cursor;
    if (this.mode === 'stretch') {
      anchor = this.alignedAnchor(this.cursor);
      this.previousAnchor = anchor;
    } else if (this.mode === 'granular') {
      anchor = this.cursor + hashUnit(this.grainIndex) * this.jitterSamples;
    }
    this.grainIndex += 1;
    this.grains.push({
      anchor,
      age: 0,
      length: this.grainLength,
    });
    if (this.grains.length > 64) {
      this.grains.splice(0, this.grains.length - 64);
    }
  }

  private renderOla(left: Float32Array, right: Float32Array, frames: number): void {
    const twoPi = Math.PI * 2;
    for (let i = 0; i < frames; i += 1) {
      if (this.samplesUntilGrain <= 0) {
        this.startGrain();
        this.samplesUntilGrain += this.hop;
      }
      this.samplesUntilGrain -= 1;
      let sumLeft = 0;
      let sumRight = 0;
      let weightSum = 0;
      let write = 0;
      for (let g = 0; g < this.grains.length; g += 1) {
        const grain = this.grains[g];
        if (grain.age >= grain.length) {
          continue;
        }
        const phase = (grain.age + 0.5) / grain.length;
        const window = 0.5 - 0.5 * Math.cos(twoPi * phase);
        const readPosition = grain.anchor + this.direction * grain.age;
        sumLeft += this.sample(this.left, readPosition) * window;
        sumRight += this.sample(this.right, readPosition) * window;
        weightSum += window;
        grain.age += 1;
        if (grain.age < grain.length) {
          this.grains[write] = grain;
          write += 1;
        }
      }
      this.grains.length = write;
      const normalization = Math.max(weightSum, 0.25);
      left[i] = clampSample(sumLeft / normalization);
      right[i] = clampSample(sumRight / normalization);
      this.advanceCursor();
    }
  }

  private advanceCursor(): void {
    const delta = this.targetRate - this.currentRate;
    const maxStep = this.rateStep;
    if (Math.abs(delta) <= maxStep) {
      this.currentRate = this.targetRate;
    } else {
      this.currentRate += Math.sign(delta) * maxStep;
    }
    this.cursor = mod(this.cursor + this.direction * this.currentRate, this.length);
  }

  render(left: Float32Array, right: Float32Array, frames: number): void {
    if (!left || !right || frames <= 0) {
      return;
    }
    if (this.mode === 'tape') {
      for (let i = 0; i < frames; i += 1) {
        left[i] = this.sample(this.left, this.cursor);
        right[i] = this.sample(this.right, this.cursor);
        this.advanceCursor();
      }
      return;
    }
    this.renderOla(left, right, frames);
  }
}
