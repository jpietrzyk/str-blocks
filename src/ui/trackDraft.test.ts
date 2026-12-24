import { describe, expect, it } from 'vitest';
import { createDefaultMixer } from '../domain/mix';
import { validateTrackForSave } from '../domain/track';
import {
  addSectionDraft,
  applyTrackIdFromName,
  buildTrackFromDraft,
  draftFromTrack,
  draftTimelineLength,
  duplicateSection,
  parseStartInput,
  removeSection,
  sectionLength,
  sectionStart,
  toggleSectionBlock,
  trackDraftSignature,
  updateMixerChannel,
  updateSection,
  updateSectionBlock,
  updateTrackId,
  updateTrackName,
  type TrackDraft,
  type TrackSectionDraft,
} from './trackDraft';

function block(id: string) {
  return { id, offsetText: '0', overrides: {}, extra: {} };
}

function section(extra: Partial<TrackSectionDraft> = {}): TrackSectionDraft {
  return {
    name: '',
    startText: '0',
    lengthText: '4',
    offsetText: '0',
    overrides: {},
    blocks: [],
    extra: {},
    ...extra,
  };
}

function draft(): TrackDraft {
  return {
    id: 'set',
    name: 'Set',
    cpmText: '30',
    originalId: 'set',
    extra: {},
    mixer: createDefaultMixer(),
    sections: [
      section({ name: 'Intro', startText: '0', lengthText: '4', blocks: [block('drums')] }),
      section({ name: 'Drop', startText: '4', lengthText: '8', blocks: [block('bass')] }),
    ],
  };
}

describe('trackDraft', () => {
  it('buduje track z draftu i wraca do draftu', () => {
    const source: TrackDraft = {
      ...draft(),
      sections: [
        section({
          name: ' ',
          startText: '2.5',
          lengthText: '4.25',
          offsetText: '0.125',
          overrides: { gain: 0.8, pan: undefined, room: 0.2 },
          blocks: [block('drums')],
        }),
      ],
    };
    source.sections[0].blocks[0] = {
      ...source.sections[0].blocks[0],
      offsetText: '0.5',
      overrides: { mute: true },
    };
    const track = buildTrackFromDraft(source);
    expect(track).toMatchObject({ id: 'set', name: 'Set', cpm: 30 });
    expect(track.sections[0]).toEqual({
      name: undefined,
      start: 2.5,
      length: 4.25,
      offset: 0.125,
      overrides: { gain: 0.8, room: 0.2 },
      blocks: [{ id: 'drums', offset: 0.5, overrides: { mute: true }, extra: {} }],
      extra: {},
    });
    expect(buildTrackFromDraft(draftFromTrack(track))).toEqual(track);
  });

  it('oznacza błędny start w walidacji zamiast go zgubić', () => {
    const track = buildTrackFromDraft({
      ...draft(),
      sections: [section({ name: 'A', startText: 'abc', lengthText: '4', blocks: [block('drums')] })],
    });

    expect(validateTrackForSave(track)).toContain(
      'Sekcja "A" musi mieć nieujemną skończoną liczbę startu.',
    );
    expect(parseStartInput('  ')).toBeUndefined();
    expect(parseStartInput('2.5')).toBe(2.5);
  });

  it('dodaje klip na końcu timeline, duplikuje za oryginałem i usuwa', () => {
    let next = addSectionDraft(draft());
    expect(next.sections).toHaveLength(3);
    expect(next.sections[2].startText).toBe('12');
    expect(next.sections[2].lengthText).toBe('4');

    next = duplicateSection(next, 0);
    expect(next.sections.map((item) => item.name)).toEqual(['Intro', 'Intro', 'Drop', '']);
    expect(next.sections[1].startText).toBe('4');
    expect(next.sections[1].blocks).not.toBe(next.sections[0].blocks);

    next = removeSection(next, 2);
    expect(next.sections.map((item) => item.name)).toEqual(['Intro', 'Intro', '']);
  });

  it('liczy ułamkową długość timeline z nakładania i przerw', () => {
    const overlapping: TrackDraft = {
      ...draft(),
      sections: [
        section({ name: 'Bass', startText: '0', lengthText: '16', blocks: [block('bass')] }),
        section({ name: 'Lead', startText: '8.5', lengthText: '4.25', blocks: [block('lead')] }),
        section({ name: 'Outro', startText: '22', lengthText: '2', blocks: [] }),
      ],
    };

    expect(draftTimelineLength(overlapping)).toBe(24);
    expect(sectionStart(overlapping.sections[1])).toBe(8.5);
    expect(sectionLength(overlapping.sections[1])).toBe(4.25);
  });

  it('uwzględnia start, offset, overrides i mikser w sygnaturze szkicu', () => {
    const base = draft();
    const moved = updateSection(base, 0, { startText: '2' });
    const offset = updateSection(base, 0, { offsetText: '0.5' });
    const overridden = updateSection(base, 0, { overrides: { gain: 0.5 } });
    const mixed = updateMixerChannel(base, 'drums', { gain: 0.5 });

    expect(trackDraftSignature(moved)).not.toBe(trackDraftSignature(base));
    expect(trackDraftSignature(offset)).not.toBe(trackDraftSignature(base));
    expect(trackDraftSignature(overridden)).not.toBe(trackDraftSignature(base));
    expect(trackDraftSignature(mixed)).not.toBe(trackDraftSignature(base));
  });

  it('aktualizuje sekcję, przełącza bloki i edytuje overrides bloku', () => {
    let next = updateSection(draft(), 0, { name: 'Wstęp', startText: '1.5', lengthText: '2.25' });
    expect(next.sections[0]).toMatchObject({ name: 'Wstęp', startText: '1.5', lengthText: '2.25' });

    next = toggleSectionBlock(next, 0, 'drums');
    expect(next.sections[0].blocks).toEqual([]);
    next = toggleSectionBlock(next, 0, 'bass');
    expect(next.sections[0].blocks.map((item) => item.id)).toEqual(['bass']);
    next = updateSectionBlock(next, 0, 'bass', {
      offsetText: '0.25',
      overrides: { solo: true },
    });
    expect(next.sections[0].blocks[0]).toMatchObject({
      id: 'bass',
      offsetText: '0.25',
      overrides: { solo: true },
    });
  });

  it('proponuje id z nazwy nowego tracka, dopóki użytkownik go nie zmieni', () => {
    const fresh = draftFromTrack(
      buildTrackFromDraft({ ...draft(), id: 'nowy-track', name: 'Nowy track' }),
      null,
    );
    const named = updateTrackName(fresh, 'Slow Dream Piano');
    expect(named.id).toBe('slow-dream-piano');

    const manual = updateTrackId(named, 'wlasne-id');
    expect(updateTrackName(manual, 'Inna Nazwa').id).toBe('wlasne-id');
    expect(applyTrackIdFromName(updateTrackName(manual, 'Inna Nazwa')).id).toBe('inna-nazwa');

    const existing = draftFromTrack(buildTrackFromDraft({ ...draft(), name: 'Set' }));
    expect(updateTrackName(existing, 'Slow Dream Piano').id).toBe('set');
  });
});
