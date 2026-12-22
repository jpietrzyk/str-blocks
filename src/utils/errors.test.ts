import { describe, expect, it } from 'vitest';
import { errorMessage, errorName, isAbortError } from './errors';

describe('errors util', () => {
  it('czyta message i name z obiektów podobnych DOMException', () => {
    const domLike = { name: 'AbortError', message: 'The user aborted a request.' };
    expect(errorMessage(domLike)).toBe('The user aborted a request.');
    expect(errorName(domLike)).toBe('AbortError');
    expect(isAbortError(domLike)).toBe(true);
  });

  it('obsługuje Error i prymitywy', () => {
    const error = new TypeError('zły typ');
    expect(errorMessage(error)).toBe('zły typ');
    expect(errorName(error)).toBe('TypeError');
    expect(isAbortError(error)).toBe(false);
    expect(errorMessage('goły tekst')).toBe('goły tekst');
    expect(errorName('goły tekst')).toBeUndefined();
  });
});
