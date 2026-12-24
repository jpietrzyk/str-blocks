import { describe, expect, it } from 'vitest';
import { createBlockTemplate } from './block';
import {
  buildTrackPlayback,
  createTrackTemplate,
  parseTrack,
  parseTrackIdFromFileName,
  serializeTrack,
  trackFileName,
  trackMixSignature,
  trackPlaybackSignature,
  trackTimelineLength,
  uniqueTrackId,
  validateTrackForSave,
  type Track,
  type TrackSection,
} from './track';
import { createDefaultChannel, createDefaultMixer } from './mix';

function blk(id: string, extra: Partial<TrackSection['blocks'][number]> = {}) {
  return { id, offset: 0, overrides: {}, extra: {}, ...extra };
}

function sec(extra: Partial<TrackSection> = {}): TrackSection {
  return {
    start: 0,
    length: 4,
    offset: 0,
    overrides: {},
    blocks: [],
    extra: {},
    ...extra,
  };
}

function track(extra: Partial<Track> = {}): Track {
  return {
    id: 'set-01',
    name: 'Set 01',
    cpm: 32,
    sections: [
      sec({ name: 'Intro', start: 0, length: 4, blocks: [blk('drums'), blk('bass')] }),
      sec({ start: 4, length: 2, blocks: [] }),
    ],
    mixer: createDefaultMixer(),
    extra: {},
    ...extra,
  };
}

function source(extra: Partial<Track> = {}): string {
  return serializeTrack(track(extra));
}

describe('track format', () => {
  it('parsuje i serializuje tracka z zachowaniem kolejności sekcji', () => {
    const parsed = parseTrack(source());

    expect(parsed).toEqual(track());
    expect(parseTrack(serializeTrack(parsed))).toEqual(parsed);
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

    const parsed = parseTrack(raw);

    expect(parsed.sections.map((section) => section.start)).toEqual([0, 4]);
    expect(parseTrack(serializeTrack(parsed))).toEqual(parsed);
    expect(serializeTrack(parsed)).toContain('start: 0');
    expect(serializeTrack(parsed)).toContain('start: 4');
    expect(serializeTrack(parsed)).not.toContain('offset:');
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

    const parsed = parseTrack(raw);

    expect(parsed.sections.map((section) => [section.name, section.start, section.length])).toEqual([
      ['Lead', 8, 4],
      ['Bass', 0, 16],
      ['Drums', 4, 12],
      ['Cisza', 20, 4],
    ]);
    expect(trackTimelineLength(parsed)).toBe(24);
    expect(parseTrack(serializeTrack(parsed))).toEqual(parsed);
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

  it('parsuje ułamkowe pozycje, offsety, overrides i mikser oraz serializuje kompaktowo', () => {
    const raw = [
      'id: set-04',
      'name: Set 04',
      'cpm: 32',
      'mixer:',
      '  master:',
      '    gain: 0.9',
      '  channels:',
      '    drums:',
      '      gain: 0.8',
      '      pan: -0.1',
      '      room: 0.15',
      '      mute: true',
      'sections:',
      '  - name: Intro',
      '    start: 0.5',
      '    length: 3.25',
      '    offset: 0.25',
      '    overrides:',
      '      gain: 0.9',
      '      solo: true',
      '    blocks:',
      '      - drums',
      '      - id: bass',
      '        offset: 0.5',
      '        overrides:',
      '          gain: 0.7',
      '          pan: 0.2',
      '',
    ].join('\n');

    const parsed = parseTrack(raw);
    expect(parsed.sections[0]).toMatchObject({
      start: 0.5,
      length: 3.25,
      offset: 0.25,
      overrides: { gain: 0.9, solo: true },
    });
    expect(parsed.sections[0].blocks).toEqual([
      { id: 'drums', offset: 0, overrides: {}, extra: {} },
      { id: 'bass', offset: 0.5, overrides: { gain: 0.7, pan: 0.2 }, extra: {} },
    ]);
    expect(parsed.mixer.master.gain).toBe(0.9);
    expect(parsed.mixer.channels.drums).toMatchObject({
      gain: 0.8,
      pan: -0.1,
      room: 0.15,
      mute: true,
      solo: false,
    });
    expect(trackTimelineLength(parsed)).toBe(3.75);

    const serialized = serializeTrack(parsed);
    expect(serialized).toContain('- drums');
    expect(serialized).toContain('id: bass');
    expect(parseTrack(serialized)).toEqual(parsed);
  });

  it('zachowuje nieznane pola tracka, sekcji, bloku, overrides i miksera', () => {
    const raw = [
      'id: set-01',
      'name: Set 01',
      'cpm: 32',
      'author: jp',
      'mixer:',
      '  customMix: x',
      '  master:',
      '    gain: 1',
      '    customMaster: true',
      '  channels:',
      '    drums:',
      '      mute: false',
      '      customChannel: 3',
      'sections:',
      '  - name: Intro',
      '    start: 0',
      '    length: 4',
      '    color: red',
      '    overrides:',
      '      customOverride: 7',
      '    blocks:',
      '      - id: drums',
      '        customBlock: 2',
      '        overrides:',
      '          customBlockOverride: true',
      '',
    ].join('\n');

    const parsed = parseTrack(raw);
    expect(parsed.extra).toEqual({ author: 'jp' });
    expect(parsed.sections[0].extra).toEqual({ color: 'red' });
    expect(parsed.sections[0].overrides.extra).toEqual({ customOverride: 7 });
    expect(parsed.sections[0].blocks[0].extra).toEqual({ customBlock: 2 });
    expect(parsed.sections[0].blocks[0].overrides.extra).toEqual({ customBlockOverride: true });
    expect(parsed.mixer.extra).toEqual({ customMix: 'x' });
    expect(parsed.mixer.master.extra).toEqual({ customMaster: true });
    expect(parsed.mixer.channels.drums.extra).toEqual({ customChannel: 3 });

    const serialized = serializeTrack(parsed);
    expect(serialized).toContain('author: jp');
    expect(serialized).toContain('color: red');
    expect(serialized).toContain('customOverride: 7');
    expect(serialized).toContain('customBlock: 2');
    expect(serialized).toContain('customChannel: 3');
    expect(parseTrack(serialized)).toEqual(parsed);
  });

  it('odrzuca brak wymaganych pól i błędne sekcje', () => {
    expect(() => parseTrack('name: Bez id\ncpm: 30\nsections: []\n')).toThrow(/id/);
    expect(() => parseTrack('id: x\nname: X\nsections:\n  - length: 4\n    blocks: []\n')).toThrow(/cpm/);
    expect(() => parseTrack('id: x\nname: X\ncpm: 30\nsections: []\n')).toThrow(/sections/);
    expect(() => parseTrack('id: x\nname: X\ncpm: 30\nsections:\n  - length: 0\n    blocks: []\n')).toThrow(/length/);
    expect(() => parseTrack('id: x\nname: X\ncpm: 30\nsections:\n  - length: 4\n    blocks: [a, a]\n')).toThrow(/zdublowany/);
    expect(() =>
      parseTrack('id: x\nname: X\ncpm: 30\nsections:\n  - length: 4\n    blocks:\n      - id: a\n      - id: a\n'),
    ).toThrow(/zdublowany/);
  });

  it('odrzuca błędny start, offset i overrides', () => {
    const prefix = 'id: x\nname: X\ncpm: 30\nsections:\n';
    expect(() => parseTrack(`${prefix}  - start: -1\n    length: 4\n    blocks: []\n`)).toThrow(/start/);
    expect(() => parseTrack(`${prefix}  - start: "2"\n    length: 4\n    blocks: []\n`)).toThrow(/start/);
    expect(() => parseTrack(`${prefix}  - length: 4\n    offset: -0.5\n    blocks: []\n`)).toThrow(/offset/);
    expect(() =>
      parseTrack(`${prefix}  - start: 0\n    length: 4\n    overrides:\n      gain: 9\n    blocks: []\n`),
    ).toThrow(/gain/);
    expect(() =>
      parseTrack(`${prefix}  - start: 0\n    length: 4\n    blocks:\n      - id: a\n        offset: -1\n`),
    ).toThrow(/offset/);
    expect(() =>
      parseTrack(`${prefix}  - start: 0\n    length: 4\n    blocks:\n      - id: a\n        overrides:\n          mute: maybe\n`),
    ).toThrow(/mute/);
    expect(() =>
      parseTrack('id: x\nname: X\ncpm: 30\nmixer:\n  channels:\n    a:\n      gain: 3\nsections:\n  - length: 4\n    blocks: []\n'),
    ).toThrow(/gain/);
  });

  it('buduje nazwy plików i unikalne id', () => {
    expect(trackFileName('set-01')).toBe('set-01.track.yaml');
    expect(parseTrackIdFromFileName('set-01.track.yaml')).toBe('set-01');
    expect(parseTrackIdFromFileName('set-01.strudel.md')).toBeNull();
    expect(uniqueTrackId('Nowy Track', ['nowy-track'])).toBe('nowy-track-2');
  });

  it('tworzy szablon tracka', () => {
    const created = createTrackTemplate('Nowy Track', 'Mój set');
    expect(created.id).toBe('nowy-track');
    expect(created.name).toBe('Mój set');
    expect(created.cpm).toBe(30);
    expect(created.sections).toHaveLength(1);
    expect(created.sections[0]).toMatchObject({
      start: 0,
      offset: 0,
      overrides: {},
      blocks: [],
    });
    expect(created.mixer.master.gain).toBe(1);
  });

  it('waliduje track przed zapisem', () => {
    const created = createTrackTemplate('set', 'Set');
    expect(validateTrackForSave(created)).toContain('Track musi zawierać co najmniej jeden blok.');

    const withBlock: Track = {
      ...created,
      sections: [sec({ name: 'A', start: 0, length: 4, blocks: [blk('drums')] })],
    };
    expect(validateTrackForSave(withBlock)).toEqual([]);
    expect(validateTrackForSave({ ...withBlock, sections: [sec({ name: 'A', start: 0, length: 0.5, blocks: [blk('drums')] })] })).toEqual([]);
    expect(
      validateTrackForSave({
        ...withBlock,
        cpm: 0,
        sections: [
          sec({
            name: 'A',
            start: -1,
            length: 0,
            offset: -0.25,
            overrides: { gain: 9, mute: 'x' as unknown as boolean },
            blocks: [blk('drums', { offset: -1 }), blk('drums')],
          }),
        ],
      }),
    ).toEqual([
      'CPM musi być dodatnią liczbą.',
      'Sekcja "A" musi mieć nieujemną skończoną liczbę startu.',
      'Sekcja "A" musi mieć dodatnią skończoną liczbę cykli.',
      'Sekcja "A" musi mieć nieujemny skończony offset.',
      'Sekcja "A": overrides.gain musi być liczbą z zakresu 0..2.',
      'Sekcja "A": overrides.mute musi być wartością true/false.',
      'Blok "drums" w sekcji "A" musi mieć nieujemny skończony offset.',
      'Sekcja "A" zawiera zdublowany blok "drums".',
    ]);
  });

  it('liczy ułamkową długość timeline jako maksimum końców sekcji', () => {
    const parsed = parseTrack(
      [
        'id: x',
        'name: X',
        'cpm: 30',
        'sections:',
        '  - start: 0',
        '    length: 4',
        '    blocks: [a]',
        '  - start: 2.25',
        '    length: 8.5',
        '    blocks: [b]',
        '  - start: 12.5',
        '    length: 1',
        '    blocks: []',
        '',
      ].join('\n'),
    );

    expect(trackTimelineLength(parsed)).toBe(13.5);
    expect(trackTimelineLength({ sections: [] })).toBe(0);
  });

  it('buduje plan odtwarzania z klipami, offsetami, overrides i mikserem oraz wykrywa brakujące bloki', () => {
    const drums = createBlockTemplate('drums', 'Drums');
    const bass = createBlockTemplate('bass', 'Bass');
    const mixer = createDefaultMixer();
    mixer.channels.drums = { ...createDefaultChannel(), gain: 0.8 };
    const sourceTrack: Track = {
      id: 'set',
      name: 'Set',
      cpm: 32,
      sections: [
        sec({
          name: 'A',
          start: 0.5,
          length: 3.5,
          offset: 0.25,
          overrides: { pan: -0.2 },
          blocks: [
            blk('bass', { offset: 0.125, overrides: { gain: 0.5 } }),
            blk('drums'),
          ],
        }),
        sec({ name: 'B', start: 2, length: 6, blocks: [blk('bass')] }),
      ],
      mixer,
      extra: {},
    };

    const result = buildTrackPlayback(sourceTrack, [drums, bass]);
    expect(result).toEqual({
      ok: true,
      plan: {
        cpm: 32,
        blocks: [
          { id: 'bass', name: 'Bass', code: bass.code },
          { id: 'drums', name: 'Drums', code: drums.code },
        ],
        clips: [
          {
            start: 0.5,
            length: 3.5,
            offset: 0.25,
            overrides: { pan: -0.2 },
            blocks: [
              { id: 'bass', offset: 0.125, overrides: { gain: 0.5 } },
              { id: 'drums', offset: 0, overrides: {} },
            ],
          },
          {
            start: 2,
            length: 6,
            offset: 0,
            overrides: {},
            blocks: [{ id: 'bass', offset: 0, overrides: {} }],
          },
        ],
        totalLength: 8,
        mixer,
      },
    });

    const missing = buildTrackPlayback(sourceTrack, [drums]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors).toContain('Brak bloku o id "bass".');
    }
  });

  it('zwraca błędy walidacji przed planem odtwarzania', () => {
    const empty = createTrackTemplate('set', 'Set');
    const result = buildTrackPlayback(empty, []);

    expect(result).toEqual({
      ok: false,
      errors: ['Track musi zawierać co najmniej jeden blok.'],
    });
  });

  it('sygnatura aranżacji zależy od tempa, pozycji, offsetów i bloków, ale nie od nazw ani miksu', () => {
    const base: Track = track({
      cpm: 30,
      sections: [sec({ name: 'A', start: 0, length: 4, blocks: [blk('bass')] })],
    });
    const renamed: Track = { ...base, name: 'Inna nazwa', sections: [{ ...base.sections[0], name: 'B' }] };
    const moved: Track = {
      ...base,
      sections: [{ ...base.sections[0], start: 2 }],
    };
    const fractional: Track = {
      ...base,
      sections: [{ ...base.sections[0], offset: 0.5 }],
    };
    const blockOffset: Track = {
      ...base,
      sections: [{ ...base.sections[0], blocks: [blk('bass', { offset: 0.25 })] }],
    };
    const faster: Track = { ...base, cpm: 31 };
    const differentBlocks: Track = {
      ...base,
      sections: [{ ...base.sections[0], blocks: [blk('bass'), blk('drums')] }],
    };
    const mixed: Track = {
      ...base,
      mixer: { ...base.mixer, master: { gain: 0.5, extra: {} } },
      sections: [{ ...base.sections[0], overrides: { gain: 0.8 } }],
    };

    expect(trackPlaybackSignature(renamed)).toBe(trackPlaybackSignature(base));
    expect(trackPlaybackSignature(mixed)).toBe(trackPlaybackSignature(base));
    expect(trackPlaybackSignature(moved)).not.toBe(trackPlaybackSignature(base));
    expect(trackPlaybackSignature(fractional)).not.toBe(trackPlaybackSignature(base));
    expect(trackPlaybackSignature(blockOffset)).not.toBe(trackPlaybackSignature(base));
    expect(trackPlaybackSignature(faster)).not.toBe(trackPlaybackSignature(base));
    expect(trackPlaybackSignature(differentBlocks)).not.toBe(trackPlaybackSignature(base));
    expect(trackMixSignature(mixed)).not.toBe(trackMixSignature(base));
    expect(trackMixSignature(renamed)).toBe(trackMixSignature(base));
  });
});
