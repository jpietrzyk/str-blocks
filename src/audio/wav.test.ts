import { describe, expect, it } from 'vitest';
import { encodeWav } from './wav';

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...Array.from(bytes.subarray(offset, offset + length)));
}

describe('encodeWav', () => {
  it('zapisuje poprawny nagłówek RIFF/WAVE i ramki stereo PCM16', () => {
    const left = Float32Array.from([0, 1, -1, 0.5]);
    const right = Float32Array.from([0, -0.5, 0.25, 0]);
    const encoded = encodeWav([left, right], { sampleRate: 48000, encoding: 'pcm16' });
    const view = new DataView(encoded.bytes.buffer, encoded.bytes.byteOffset, encoded.bytes.byteLength);

    expect(ascii(encoded.bytes, 0, 4)).toBe('RIFF');
    expect(ascii(encoded.bytes, 8, 4)).toBe('WAVE');
    expect(ascii(encoded.bytes, 12, 4)).toBe('fmt ');
    expect(ascii(encoded.bytes, 36, 4)).toBe('data');
    expect(view.getUint32(4, true)).toBe(36 + 16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(40, true)).toBe(16);
    expect(view.getUint16(34, true)).toBe(16);
    expect(encoded.frames).toBe(4);
    expect(encoded.channels).toBe(2);
    expect(encoded.clipped).toBe(false);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(0);
    expect(view.getInt16(48, true)).toBe(32767);
    expect(view.getInt16(50, true)).toBe(-16384);
    expect(view.getInt16(52, true)).toBe(-32768);
    expect(view.getInt16(54, true)).toBe(8192);
    expect(view.getInt16(56, true)).toBe(16384);
    expect(view.getInt16(58, true)).toBe(0);
  });

  it('zapisuje PCM24 i float32 oraz raportuje przycięcie PCM', () => {
    const pcm24 = encodeWav([Float32Array.from([1.5, -0.5, 0])], {
      sampleRate: 44100,
      encoding: 'pcm24',
    });
    const pcmView = new DataView(pcm24.bytes.buffer, pcm24.bytes.byteOffset, pcm24.bytes.byteLength);
    expect(pcm24.clipped).toBe(true);
    expect(pcm24.bytes.length).toBe(44 + 9);
    expect(pcmView.getUint16(22, true)).toBe(1);
    expect(pcmView.getUint16(34, true)).toBe(24);
    expect(pcmView.getUint8(44) + (pcmView.getUint8(45) << 8) + (pcmView.getUint8(46) << 16)).toBe(8388607);
    const signed = pcmView.getUint8(47) + (pcmView.getUint8(48) << 8) + (pcmView.getUint8(49) << 16);
    expect(signed >= 0x800000 ? signed - 0x1000000 : signed).toBe(-4194304);

    const float = encodeWav([Float32Array.from([1.5, -0.25]), Float32Array.from([0, 0])], {
      sampleRate: 48000,
      encoding: 'float32',
    });
    const floatView = new DataView(float.bytes.buffer, float.bytes.byteOffset, float.bytes.byteLength);
    expect(float.clipped).toBe(false);
    expect(floatView.getUint16(20, true)).toBe(3);
    expect(floatView.getUint16(34, true)).toBe(32);
    expect(floatView.getFloat32(44, true)).toBe(1.5);
    expect(floatView.getFloat32(48, true)).toBe(0);
    expect(floatView.getFloat32(52, true)).toBe(-0.25);
  });

  it('obsługuje pusty bufor i odrzuca niepoprawny sample rate', () => {
    const empty = encodeWav([new Float32Array(0), new Float32Array(0)], {
      sampleRate: 48000,
      encoding: 'pcm16',
    });
    expect(empty.frames).toBe(0);
    expect(empty.bytes.length).toBe(44);
    expect(() => encodeWav([], { sampleRate: 0, encoding: 'pcm16' })).toThrow(/Częstotliwość/);
  });
});
