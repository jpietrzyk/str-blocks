import { describe, expect, it } from 'vitest';
import { createBlockTemplate } from './block';
import {
  buildTrackPlayback,
  createTrackTemplate,
  parseTrack,
  parseTrackIdFromFileName,
  serializeTrack,
  trackFileName,
  trackPlaybackSignature,
  trackTimelineLength,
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
      { name: 'Intro', start: 0, length: 4, blocks: ['drums', 'bass'], extra: {} },
      { start: 4, length: 2, blocks: [], extra: {} },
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
        { name: 'Intro', start: 0, length: 4, blocks: ['drums', 'bass'], extra: {} },
        { name: undefined, start: 4, length: 2, blocks: [], extra: {} },
      ],
      extra: {},
    });
    expect(parseTrack(serializeTrack(track))).toEqual(track);
  });

  it('czyta stary format bez startu jako sekwencję i zapisuje jawny start', () => {
    const raw = [
      'id: set-01',
      'name: Set 01',
      'cpm: 32',
      'sections:',
      '  - name: Intro',
      '    length: 4',
      '    blocks: [drums]',
      '  - name: Drop',
      '    length: 6',
      '    blocks: [bass]',
      '',
    ].join('\n');

    const track = parseTrack(raw);

    expect(track.sections.map((section) => section.start)).toEqual([0, 4]);
    expect(parseTrack(serializeTrack(track))).toEqual(track);
    expect(serializeTrack(track)).toContain('start: 0');
    expect(serializeTrack(track)).toContain('start: 4');
  });

  it('parsuje nakładanie, przerwy i kolejność sekcji niezgodną z czasem', () => {
    const raw = [
      'id: set-02',
      'name: Set 02',
      'cpm: 32',
      'sections:',
      '  - name: Lead',
      '    start: 8',
      '    length: 4',
      '    blocks: [lead]',
      '  - name: Bass',
      '    start: 0',
      '    length: 16',
      '    blocks: [bass]',
      '  - name: Drums',
      '    start: 4',
      '    length: 12',
      '    blocks: [drums]',
      '  - name: Cisza',
      '    start: 20',
      '    length: 4',
      '    blocks: []',
      '',
    ].join('\n');

    const track = parseTrack(raw);

    expect(track.sections.map((section) => [section.name, section.start, section.length])).toEqual([
      ['Lead', 8, 4],
      ['Bass', 0, 16],
      ['Drums', 4, 12],
      ['Cisza', 20, 4],
    ]);
    expect(trackTimelineLength(track)).toBe(24);
    expect(parseTrack(serializeTrack(track))).toEqual(track);
  });

  it('wylicza domyślny start kolejnych sekcji po sekcji z jawnym startem', () => {
    const raw = [
      'id: set-03',
      'name: Set 03',
      'cpm: 30',
      'sections:',
      '  - start: 3',
      '    length: 2',
      '    blocks: [a]',
      '  - length: 4',
      '    blocks: [b]',
      '',
    ].join('\n');

    expect(parseTrack(raw).sections.map((section) => section.start)).toEqual([3, 5]);
  });

  it('zachowuje nieznane pola tracka i sekcji', () => {
    const raw = [
      'id: set-01',
      'name: Set 01',
      'cpm: 32',
      'author: jp',
      'sections:',
      '  - name: Intro',
      '    start: 0',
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

  it('odrzuca błędny start sekcji', () => {
    const prefix = 'id: x\nname: X\ncpm: 30\nsections:\n';
    expect(() => parseTrack(`${prefix}  - start: -1\n    length: 4\n    blocks: []\n`)).toThrow(/start/);
    expect(() => parseTrack(`${prefix}  - start: 1.5\n    length: 4\n    blocks: []\n`)).toThrow(/start/);
    expect(() => parseTrack(`${prefix}  - start: "2"\n    length: 4\n    blocks: []\n`)).toThrow(/start/);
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
    expect(track.sections[0].start).toBe(0);
  });

  it('waliduje track przed zapisem', () => {
    const track = createTrackTemplate('set', 'Set');
    expect(validateTrackForSave(track)).toContain('Track musi zawierać co najmniej jeden blok.');

    const withBlock: Track = {
      ...track,
      sections: [{ name: 'A', start: 0, length: 4, blocks: ['drums'], extra: {} }],
    };
    expect(validateTrackForSave(withBlock)).toEqual([]);
    expect(
      validateTrackForSave({
        ...withBlock,
        cpm: 0,
        sections: [{ name: 'A', start: -1, length: 0, blocks: ['drums', 'drums'], extra: {} }],
      }),
    ).toEqual([
      'CPM musi być dodatnią liczbą.',
      'Sekcja "A" musi mieć nieujemną liczbę całkowitą startu.',
      'Sekcja "A" musi mieć dodatnią liczbę całkowitą cykli.',
      'Sekcja "A" zawiera zdublowany blok "drums".',
    ]);
  });

  it('liczy długość timeline jako maksimum końców sekcji', () => {
    const track = parseTrack(
      [
        'id: x',
        'name: X',
        'cpm: 30',
        'sections:',
        '  - start: 0',
        '    length: 4',
        '    blocks: [a]',
        '  - start: 2',
        '    length: 8',
        '    blocks: [b]',
        '  - start: 12',
        '    length: 1',
        '    blocks: []',
        '',
      ].join('\n'),
    );

    expect(trackTimelineLength(track)).toBe(13);
    expect(trackTimelineLength({ sections: [] })).toBe(0);
  });

  it('buduje plan odtwarzania z klipami i wykrywa brakujące bloki', () => {
    const drums = createBlockTemplate('drums', 'Drums');
    const bass = createBlockTemplate('bass', 'Bass');
    const track: Track = {
      id: 'set',
      name: 'Set',
      cpm: 32,
      sections: [
        { name: 'A', start: 0, length: 4, blocks: ['bass', 'drums'], extra: {} },
        { name: 'B', start: 2, length: 6, blocks: ['bass'], extra: {} },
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
        clips: [
          { start: 0, length: 4, blockIds: ['bass', 'drums'] },
          { start: 2, length: 6, blockIds: ['bass'] },
        ],
        totalLength: 8,
      },
    });

    const missing = buildTrackPlayback(track, [drums]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors).toContain('Brak bloku o id "bass".');
    }
  });

  it('zwraca błędy walidacji przed planem odtwarzania', () => {
    const track = createTrackTemplate('set', 'Set');
    const result = buildTrackPlayback(track, []);

    expect(result).toEqual({
      ok: false,
      errors: ['Track musi zawierać co najmniej jeden blok.'],
    });
  });

  it('sygnatura planu zależy od tempa i klipów, ale nie od nazw', () => {
    const base: Track = {
      id: 'set',
      name: 'Set',
      cpm: 30,
      sections: [{ name: 'A', start: 0, length: 4, blocks: ['bass'], extra: {} }],
      extra: {},
    };
    const renamed: Track = { ...base, name: 'Inna nazwa', sections: [{ ...base.sections[0], name: 'B' }] };
    const moved: Track = {
      ...base,
      sections: [{ ...base.sections[0], start: 2 }],
    };
    const faster: Track = { ...base, cpm: 31 };
    const differentBlocks: Track = {
      ...base,
      sections: [{ ...base.sections[0], blocks: ['bass', 'drums'] }],
    };

    expect(trackPlaybackSignature(renamed)).toBe(trackPlaybackSignature(base));
    expect(trackPlaybackSignature(moved)).not.toBe(trackPlaybackSignature(base));
    expect(trackPlaybackSignature(faster)).not.toBe(trackPlaybackSignature(base));
    expect(trackPlaybackSignature(differentBlocks)).not.toBe(trackPlaybackSignature(base));
  });
});
