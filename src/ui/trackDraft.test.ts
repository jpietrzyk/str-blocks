import { describe, expect, it } from 'vitest';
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
  updateSection,
  updateTrackId,
  updateTrackName,
  type TrackDraft,
} from './trackDraft';

function draft(): TrackDraft {
  return {
    id: 'set',
    name: 'Set',
    cpmText: '30',
    originalId: 'set',
    extra: {},
    sections: [
      { name: 'Intro', startText: '0', lengthText: '4', blocks: ['drums'], extra: {} },
      { name: 'Drop', startText: '4', lengthText: '8', blocks: ['bass'], extra: {} },
    ],
  };
}

describe('trackDraft', () => {
  it('buduje track z draftu i wraca do draftu', () => {
    const track = buildTrackFromDraft({
      ...draft(),
      sections: [{ name: ' ', startText: '2', lengthText: '4', blocks: ['drums'], extra: {} }],
    });
    expect(track).toMatchObject({ id: 'set', name: 'Set', cpm: 30 });
    expect(track.sections[0]).toEqual({ name: undefined, start: 2, length: 4, blocks: ['drums'], extra: {} });
    expect(buildTrackFromDraft(draftFromTrack(track))).toEqual(track);
  });

  it('oznacza błędny start w walidacji zamiast go zgubić', () => {
    const track = buildTrackFromDraft({
      ...draft(),
      sections: [{ name: 'A', startText: 'abc', lengthText: '4', blocks: ['drums'], extra: {} }],
    });

    expect(validateTrackForSave(track)).toContain('Sekcja "A" musi mieć nieujemną liczbę całkowitą startu.');
    expect(parseStartInput('  ')).toBeUndefined();
    expect(parseStartInput('2.5')).toBe(2.5);
  });

  it('dodaje klip na końcu timeline, duplikuje za oryginałem i usuwa', () => {
    let next = addSectionDraft(draft());
    expect(next.sections).toHaveLength(3);
    expect(next.sections[2].startText).toBe('12');
    expect(next.sections[2].lengthText).toBe('4');

    next = duplicateSection(next, 0);
    expect(next.sections.map((section) => section.name)).toEqual(['Intro', 'Intro', 'Drop', '']);
    expect(next.sections[1].startText).toBe('4');
    expect(next.sections[1].blocks).not.toBe(next.sections[0].blocks);

    next = removeSection(next, 2);
    expect(next.sections.map((section) => section.name)).toEqual(['Intro', 'Intro', '']);
  });

  it('liczy długość timeline z nakładania i przerw', () => {
    const overlapping: TrackDraft = {
      ...draft(),
      sections: [
        { name: 'Bass', startText: '0', lengthText: '16', blocks: ['bass'], extra: {} },
        { name: 'Lead', startText: '8', lengthText: '4', blocks: ['lead'], extra: {} },
        { name: 'Outro', startText: '22', lengthText: '2', blocks: [], extra: {} },
      ],
    };

    expect(draftTimelineLength(overlapping)).toBe(24);
    expect(sectionStart(overlapping.sections[1])).toBe(8);
    expect(sectionLength(overlapping.sections[1])).toBe(4);
  });

  it('uwzględnia start w sygnaturze szkicu', () => {
    const base = draft();
    const moved = updateSection(base, 0, { startText: '2' });

    expect(trackDraftSignature(moved)).not.toBe(trackDraftSignature(base));
  });

  it('aktualizuje sekcję i przełącza bloki', () => {
    let next = updateSection(draft(), 0, { name: 'Wstęp', startText: '1', lengthText: '2' });
    expect(next.sections[0]).toMatchObject({ name: 'Wstęp', startText: '1', lengthText: '2' });

    next = toggleSectionBlock(next, 0, 'drums');
    expect(next.sections[0].blocks).toEqual([]);
    next = toggleSectionBlock(next, 0, 'bass');
    expect(next.sections[0].blocks).toEqual(['bass']);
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
