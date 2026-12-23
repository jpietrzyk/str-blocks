import { describe, expect, it } from 'vitest';
import { createBlockTemplate } from './block';
import {
  buildTrackPlayback,
  createTrackTemplate,
  parseTrack,
  parseTrackIdFromFileName,
  serializeTrack,
  trackFileName,
  uniqueTrackId,
  validateTrackForSave,
  type Track,
} from './track';

function source(overrides: Partial<Track> = {}): string {
  const track: Track = {
    id: 'set-01',
    name: 'Set 01',
    cpm: 32,
    sections: [
      { name: 'Intro', length: 4, blocks: ['drums', 'bass'], extra: {} },
      { length: 2, blocks: [], extra: {} },
    ],
    extra: {},
    ...overrides,
  };
  return serializeTrack(track);
}

describe('track format', () => {
  it('parsuje i serializuje tracka z zachowaniem kolejności sekcji', () => {
    const track = parseTrack(source());

    expect(track).toEqual({
      id: 'set-01',
      name: 'Set 01',
      cpm: 32,
      sections: [
        { name: 'Intro', length: 4, blocks: ['drums', 'bass'], extra: {} },
        { name: undefined, length: 2, blocks: [], extra: {} },
      ],
      extra: {},
    });
    expect(parseTrack(serializeTrack(track))).toEqual(track);
  });

  it('zachowuje nieznane pola tracka i sekcji', () => {
    const raw = [
      'id: set-01',
      'name: Set 01',
      'cpm: 32',
      'author: jp',
      'sections:',
      '  - name: Intro',
      '    length: 4',
      '    blocks: [drums]',
      '    color: red',
      '',
    ].join('\n');

    const track = parseTrack(raw);
    expect(track.extra).toEqual({ author: 'jp' });
    expect(track.sections[0].extra).toEqual({ color: 'red' });

    const serialized = serializeTrack(track);
    expect(serialized).toContain('author: jp');
    expect(serialized).toContain('color: red');
    expect(parseTrack(serialized)).toEqual(track);
  });

  it('odrzuca brak wymaganych pól i błędne sekcje', () => {
    expect(() => parseTrack('name: Bez id\ncpm: 30\nsections: []\n')).toThrow(/id/);
    expect(() => parseTrack('id: x\nname: X\nsections:\n  - length: 4\n    blocks: []\n')).toThrow(/cpm/);
    expect(() => parseTrack('id: x\nname: X\ncpm: 30\nsections: []\n')).toThrow(/sections/);
    expect(() => parseTrack('id: x\nname: X\ncpm: 30\nsections:\n  - length: 0\n    blocks: []\n')).toThrow(/length/);
    expect(() => parseTrack('id: x\nname: X\ncpm: 30\nsections:\n  - length: 1.5\n    blocks: []\n')).toThrow(/length/);
    expect(() =>
      parseTrack('id: x\nname: X\ncpm: 30\nsections:\n  - length: 4\n    blocks: [a, a]\n'),
    ).toThrow(/zdublowany/);
  });

  it('buduje nazwy plików i unikalne id', () => {
    expect(trackFileName('set-01')).toBe('set-01.track.yaml');
    expect(parseTrackIdFromFileName('set-01.track.yaml')).toBe('set-01');
    expect(parseTrackIdFromFileName('set-01.strudel.md')).toBeNull();
    expect(uniqueTrackId('Nowy Track', ['nowy-track'])).toBe('nowy-track-2');
  });

  it('tworzy szablon tracka', () => {
    const track = createTrackTemplate('Nowy Track', 'Mój set');
    expect(track.id).toBe('nowy-track');
    expect(track.name).toBe('Mój set');
    expect(track.cpm).toBe(30);
    expect(track.sections).toHaveLength(1);
  });

  it('waliduje track przed zapisem', () => {
    const track = createTrackTemplate('set', 'Set');
    expect(validateTrackForSave(track)).toContain('Track musi zawierać co najmniej jeden blok.');

    const withBlock: Track = {
      ...track,
      sections: [{ name: 'A', length: 4, blocks: ['drums'], extra: {} }],
    };
    expect(validateTrackForSave(withBlock)).toEqual([]);
    expect(
      validateTrackForSave({
        ...withBlock,
        cpm: 0,
        sections: [{ name: 'A', length: 0, blocks: ['drums', 'drums'], extra: {} }],
      }),
    ).toEqual([
      'CPM musi być dodatnią liczbą.',
      'Sekcja "A" musi mieć dodatnią liczbę całkowitą cykli.',
      'Sekcja "A" zawiera zdublowany blok "drums".',
    ]);
  });

  it('buduje plan odtwarzania i wykrywa brakujące bloki', () => {
    const drums = createBlockTemplate('drums', 'Drums');
    const bass = createBlockTemplate('bass', 'Bass');
    const track: Track = {
      id: 'set',
      name: 'Set',
      cpm: 32,
      sections: [
        { name: 'A', length: 4, blocks: ['bass', 'drums'], extra: {} },
        { name: 'B', length: 4, blocks: ['bass'], extra: {} },
      ],
      extra: {},
    };

    const result = buildTrackPlayback(track, [drums, bass]);
    expect(result).toEqual({
      ok: true,
      plan: {
        cpm: 32,
        blocks: [
          { id: 'bass', name: 'Bass', code: bass.code },
          { id: 'drums', name: 'Drums', code: drums.code },
        ],
        sections: [
          { length: 4, blockIds: ['bass', 'drums'] },
          { length: 4, blockIds: ['bass'] },
        ],
      },
    });

    const missing = buildTrackPlayback(track, [drums]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors).toContain('Brak bloku o id "bass".');
    }
  });
});
