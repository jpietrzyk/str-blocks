import { describe, expect, it } from 'vitest';
import {
  addSectionDraft,
  buildTrackFromDraft,
  draftFromTrack,
  duplicateSection,
  moveSection,
  removeSection,
  toggleSectionBlock,
  updateSection,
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

  it('dodaje, duplikuje, przesuwa i usuwa sekcje', () => {
    let next = addSectionDraft(draft());
    expect(next.sections).toHaveLength(3);
    expect(next.sections[2].startText).toBe('12');
    expect(next.sections[2].lengthText).toBe('4');

    next = duplicateSection(next, 0);
    expect(next.sections.map((section) => section.name)).toEqual(['Intro', 'Intro', 'Drop', '']);
    expect(next.sections[1].startText).toBe('4');
    expect(next.sections[1].blocks).not.toBe(next.sections[0].blocks);

    next = moveSection(next, 0, 1);
    expect(next.sections.map((section) => section.name)).toEqual(['Intro', 'Intro', 'Drop', '']);
    expect(moveSection(next, 0, -1)).toBe(next);

    next = removeSection(next, 2);
    expect(next.sections.map((section) => section.name)).toEqual(['Intro', 'Intro', '']);
  });

  it('aktualizuje sekcję i przełącza bloki', () => {
    let next = updateSection(draft(), 0, { name: 'Wstęp', lengthText: '2' });
    expect(next.sections[0]).toMatchObject({ name: 'Wstęp', lengthText: '2' });

    next = toggleSectionBlock(next, 0, 'drums');
    expect(next.sections[0].blocks).toEqual([]);
    next = toggleSectionBlock(next, 0, 'bass');
    expect(next.sections[0].blocks).toEqual(['bass']);
  });
});
