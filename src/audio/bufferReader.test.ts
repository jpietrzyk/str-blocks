import { describe, expect, it } from 'vitest';
import { normalizeBufferTransform } from '../domain/bufferPlayback';
import { BufferReader, type BufferChannels } from './bufferReader';

function channels(left: Float32Array, right = left, sampleRate = 48000): BufferChannels {
  return { left, right, sampleRate };
}

function renderBlock(reader: BufferReader, frames = 128) {
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  reader.render(left, right);
  return { left, right };
}

function renderMany(reader: BufferReader, frames: number, block = 128) {
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  let offset = 0;
  while (offset < frames) {
    const size = Math.min(block, frames - offset);
    const l = new Float32Array(size);
    const r = new Float32Array(size);
    reader.render(l, r);
    left.set(l, offset);
    right.set(r, offset);
    offset += size;
  }
  return { left, right };
}

function zeroCrossingFrequency(samples: Float32Array, sampleRate: number, from = 0, to = samples.length) {
  let crossings = 0;
  let first = -1;
  let last = -1;
  for (let i = Math.max(1, from); i < to; i += 1) {
    if (
      (samples[i - 1] <= 0 && samples[i] > 0) ||
      (samples[i - 1] >= 0 && samples[i] < 0)
    ) {
      if (first < 0) {
        first = i;
      }
      last = i;
      crossings += 1;
    }
  }
  if (crossings < 2 || last <= first) {
    return 0;
  }
  return ((crossings - 1) / 2) / ((last - first) / sampleRate);
}

describe('BufferReader — tape', () => {
  const ramp = new Float32Array(64);
  for (let i = 0; i < ramp.length; i += 1) {
    ramp[i] = i;
  }

  it('rate 1 w przód odtwarza próbkibez zmian', () => {
    const reader = new BufferReader(
      channels(ramp),
      normalizeBufferTransform({ mode: 'tape', rate: 1 }),
      0,
    );
    const { left, right } = renderBlock(reader, 16);
    expect(Array.from(left.slice(0, 8))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(Array.from(right.slice(0, 8))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('rate 2 przyspiesza odczyt, a reverse Czyta w tył i zawija pętlę', () => {
    const fast = new BufferReader(
      channels(ramp),
      normalizeBufferTransform({ mode: 'tape', rate: 2 }),
      0,
    );
    expect(Array.from(renderBlock(fast, 4).left)).toEqual([0, 2, 4, 6]);

    const backward = new BufferReader(
      channels(ramp),
      normalizeBufferTransform({ mode: 'tape', rate: 1, reverse: true }),
      4 / 48000,
    );
    expect(Array.from(renderBlock(backward, 6).left)).toEqual([4, 3, 2, 1, 0, 63]);
  });

  it('seek ustawia dokładną pozycję i nie zostawia NaN', () => {
    const long = new Float32Array(2000).fill(1);
    const reader = new BufferReader(
      channels(long),
      normalizeBufferTransform({ mode: 'tape', rate: 1 }),
      0,
    );
    reader.seek(100 / 48000);
    renderBlock(reader, 8);
    expect(reader.positionSeconds()).toBeCloseTo(108 / 48000);
  });

  it('bezpiecznie obsługuje pusty bufor i stop', () => {
    const empty = new BufferReader(
      channels(new Float32Array(0)),
      normalizeBufferTransform({ mode: 'tape' }),
      0,
    );
    expect(Array.from(renderBlock(empty, 4).left)).toEqual([0, 0, 0, 0]);
    const reader = new BufferReader(
      channels(ramp),
      normalizeBufferTransform({ mode: 'tape' }),
      0,
    );
    reader.stop();
    expect(Array.from(renderBlock(reader, 4).left)).toEqual([0, 0, 0, 0]);
  });
});

function sineBuffer(seconds: number, frequency: number, sampleRate = 48000) {
  const length = Math.round(seconds * sampleRate);
  const data = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    data[i] = Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return channels(data, data, sampleRate);
}

describe('BufferReader — time-stretch i granulacja', () => {
  const sampleRate = 48000;

  it('stretch rate 0.5 zachowuje wysokość i nie produkuje NaN', () => {
    const reader = new BufferReader(
      sineBuffer(2, 440, sampleRate),
      normalizeBufferTransform({ mode: 'stretch', rate: 0.5 }),
      0,
    );
    const { left } = renderMany(reader, 16000);
    expect(left.every(Number.isFinite)).toBe(true);
    const frequency = zeroCrossingFrequency(left, sampleRate, 4000, 16000);
    expect(frequency).toBeGreaterThan(380);
    expect(frequency).toBeLessThan(500);
    expect(Math.max(...Array.from(left).map(Math.abs))).toBeLessThan(2);
  });

  it('stretch rate 2 skraca czas i zachowuje częstotliwość', () => {
    const reader = new BufferReader(
      sineBuffer(2, 440, sampleRate),
      normalizeBufferTransform({ mode: 'stretch', rate: 2 }),
      0,
    );
    const { left } = renderMany(reader, 12000);
    const frequency = zeroCrossingFrequency(left, sampleRate, 3000, 12000);
    expect(frequency).toBeGreaterThan(360);
    expect(frequency).toBeLessThan(520);
  });

  it('granulacja jest deterministyczna i reaguje na parametry ziarna', () => {
    const transform = normalizeBufferTransform({
      mode: 'granular',
      rate: 0.75,
      grainMs: 40,
      density: 4,
    });
    const first = new BufferReader(sineBuffer(2, 220, sampleRate), transform, 0.25);
    const second = new BufferReader(sineBuffer(2, 220, sampleRate), transform, 0.25);
    const renderedFirst = renderMany(first, 4096).left;
    const renderedSecond = renderMany(second, 4096).left;
    expect(Array.from(renderedFirst)).toEqual(Array.from(renderedSecond));

    const different = new BufferReader(
      sineBuffer(2, 220, sampleRate),
      normalizeBufferTransform({ mode: 'granular', rate: 0.75, grainMs: 90, density: 2 }),
      0.25,
    );
    const renderedDifferent = renderMany(different, 4096).left;
    expect(Array.from(renderedFirst)).not.toEqual(Array.from(renderedDifferent));
    expect(renderedFirst.every(Number.isFinite)).toBe(true);
  });

  it('reverse w granulacji czyta w tył, a zmiana trybu/seek nie zostawia śmieci', () => {
    const forward = new BufferReader(
      sineBuffer(1, 330, sampleRate),
      normalizeBufferTransform({ mode: 'granular', rate: 1, grainMs: 50, density: 4 }),
      0,
    );
    const reverse = new BufferReader(
      sineBuffer(1, 330, sampleRate),
      normalizeBufferTransform({
        mode: 'granular',
        rate: 1,
        grainMs: 50,
        density: 4,
        reverse: true,
      }),
      0,
    );
    const a = renderMany(forward, 4096).left;
    const b = renderMany(reverse, 4096).left;
    expect(b.every(Number.isFinite)).toBe(true);
    expect(Math.max(...Array.from(b).map(Math.abs))).toBeGreaterThan(0.01);
    expect(Array.from(a)).not.toEqual(Array.from(b));

    forward.setTransform(normalizeBufferTransform({ mode: 'stretch', rate: 1.5 }));
    forward.seek(0.4);
    const transitioned = renderMany(forward, 8192).left;
    expect(transitioned.every(Number.isFinite)).toBe(true);
    expect(Math.max(...Array.from(transitioned).map(Math.abs))).toBeGreaterThan(0.01);
  });
});
