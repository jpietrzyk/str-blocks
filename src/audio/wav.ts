import { measureTrackPeak, type WavEncoding } from '../domain/export';

export interface EncodedWav {
  bytes: Uint8Array;
  frames: number;
  sampleRate: number;
  channels: number;
  encoding: WavEncoding;
  peak: number;
  clipped: boolean;
}

function clampSample(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(-1, Math.min(1, value));
}

function bytesPerSample(encoding: WavEncoding): number {
  return encoding === 'pcm16' ? 2 : encoding === 'pcm24' ? 3 : 4;
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}

function writeSample(
  view: DataView,
  offset: number,
  sample: number,
  encoding: WavEncoding,
): { next: number; clipped: boolean } {
  if (encoding === 'float32') {
    view.setFloat32(offset, Number.isFinite(sample) ? sample : 0, true);
    return { next: offset + 4, clipped: false };
  }
  const clamped = clampSample(sample);
  const clipped = Number.isFinite(sample) && (sample < -1 || sample > 1);
  if (encoding === 'pcm16') {
    const scaled = clamped < 1 ? Math.round(clamped * 32768) : 32767;
    view.setInt16(offset, Math.max(-32768, Math.min(32767, scaled)), true);
    return { next: offset + 2, clipped };
  }
  const scaled = clamped < 1 ? Math.round(clamped * 8388608) : 8388607;
  const value = Math.max(-8388608, Math.min(8388607, scaled));
  view.setUint8(offset, value & 0xff);
  view.setUint8(offset + 1, (value >> 8) & 0xff);
  view.setUint8(offset + 2, (value >> 16) & 0xff);
  return { next: offset + 3, clipped };
}

export function encodeWav(
  channels: readonly Float32Array[],
  options: { sampleRate: number; encoding: WavEncoding },
): EncodedWav {
  const sampleRate = Math.round(options.sampleRate);
  if (!(sampleRate > 0) || !Number.isFinite(sampleRate)) {
    throw new Error('Częstotliwość próbkowania WAV musi być dodatnia.');
  }
  if (!['pcm16', 'pcm24', 'float32'].includes(options.encoding)) {
    throw new Error('Nieobsługiwany format WAV.');
  }
  const channelCount = Math.max(1, channels.length);
  let frames = 0;
  for (const channel of channels) {
    frames = Math.max(frames, channel.length);
  }
  const sampleBytes = bytesPerSample(options.encoding);
  const dataSize = frames * channelCount * sampleBytes;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, options.encoding === 'float32' ? 3 : 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  const blockAlign = channelCount * sampleBytes;
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, options.encoding === 'pcm16' ? 16 : options.encoding === 'pcm24' ? 24 : 32, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);
  let offset = 44;
  let clipped = false;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      const source = channels[channel];
      const sample = source && frame < source.length ? source[frame] : 0;
      const result = writeSample(view, offset, sample, options.encoding);
      offset = result.next;
      clipped = clipped || result.clipped;
    }
  }
  return {
    bytes: new Uint8Array(buffer),
    frames,
    sampleRate,
    channels: channelCount,
    encoding: options.encoding,
    peak: measureTrackPeak(channels),
    clipped,
  };
}
