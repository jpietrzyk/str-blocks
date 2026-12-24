import { describe, expect, it } from 'vitest';
import {
  bufferTransformSummary,
  clampCycleToBuffer,
  createDefaultBufferState,
  parseBufferCycleText,
  resolveBufferUiRange,
} from './bufferUi';

describe('bufferUi', () => {
  it('tworzy domyślny stan wyłączonego bufora', () => {
    expect(createDefaultBufferState()).toMatchObject({
      enabled: false,
      scope: 'whole',
      transform: { mode: 'tape', rate: 1, reverse: false },
    });
  });

  it('parsuje ułamkowe cykle', () => {
    expect(parseBufferCycleText('12')).toBe(12);
    expect(parseBufferCycleText(' 0 ')).toBe(0);
    expect(parseBufferCycleText('1.5')).toBe(1.5);
    expect(parseBufferCycleText('2,25')).toBe(2.25);
    expect(parseBufferCycleText('-1')).toBeUndefined();
    expect(parseBufferCycleText('abc')).toBeUndefined();
  });

  it('rozwiązuje zakres całego tracka i wycinek z walidacją', () => {
    expect(
      resolveBufferUiRange({ scope: 'whole', fromText: '', toText: '' }, 8, 30),
    ).toEqual({ ok: true, range: { fromCycle: 0, toCycle: 8 } });
    expect(
      resolveBufferUiRange({ scope: 'excerpt', fromText: '2', toText: '6' }, 8, 30),
    ).toEqual({ ok: true, range: { fromCycle: 2, toCycle: 6 } });
    expect(
      resolveBufferUiRange({ scope: 'excerpt', fromText: '6', toText: '2' }, 8, 30).ok,
    ).toBe(false);
    expect(
      resolveBufferUiRange({ scope: 'excerpt', fromText: '0', toText: '65' }, 128, 30).ok,
    ).toBe(false);
    expect(resolveBufferUiRange({ scope: 'whole', fromText: '', toText: '' }, 0, 30).ok).toBe(
      false,
    );
  });

  it('przycina cykl do zakresu i opisuje przekształcenie', () => {
    expect(clampCycleToBuffer(-1, { fromCycle: 2, toCycle: 6 })).toBe(2);
    expect(clampCycleToBuffer(6, { fromCycle: 2, toCycle: 6 })).toBe(5.999999);
    expect(clampCycleToBuffer(3.7, { fromCycle: 2, toCycle: 6 })).toBe(3.7);
    expect(
      bufferTransformSummary({ mode: 'tape', rate: 0.75, reverse: true, grainMs: 60, density: 4 }),
    ).toBe('taśma 0.75× wstecz');
    expect(
      bufferTransformSummary({
        mode: 'stretch',
        rate: 1,
        reverse: false,
        grainMs: 60,
        density: 4,
      }),
    ).toBe('time-stretch 1× w przód');
  });
});
