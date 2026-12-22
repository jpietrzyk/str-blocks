import { describe, expect, it } from 'vitest';
import { createBlockTemplate } from '../domain/block';
import { buildDraftBlock, draftFromBlock, draftSignature, parseBpmInput, parseTagInput } from './draft';
import { collectTags, filterBlocks, sortBlocks } from './listFilters';

describe('draft helpers', () => {
  it('robi szkic z bloku i buduje z powrotem', () => {
    const block = {
      ...createBlockTemplate('beat', 'Beat'),
      tags: ['acid', 'loop'],
      bpmHint: 132,
      notes: 'notatka',
    };
    const draft = draftFromBlock(block);

    expect(draft.tagsText).toBe('acid, loop');
    expect(draft.bpmText).toBe('132');
    expect(buildDraftBlock(draft)).toEqual(block);
  });

  it('parsuje tagi z przecinków i deduplikuje', () => {
    expect(parseTagInput('acid, loop, acid, , bass')).toEqual(['acid', 'loop', 'bass']);
    expect(parseTagInput('   ')).toEqual([]);
  });

  it('parsuje BPM, także z przecinkiem', () => {
    expect(parseBpmInput('132')).toBe(132);
    expect(parseBpmInput('132,5')).toBe(132.5);
    expect(parseBpmInput('')).toBeUndefined();
    expect(parseBpmInput('abc')).toBeNaN();
  });

  it('zmiana pól wpływa na sygnaturę szkicu', () => {
    const base = draftFromBlock(createBlockTemplate('beat', 'Beat'));
    const changed = { ...base, bpmText: '120' };
    expect(draftSignature(base)).not.toBe(draftSignature(changed));
  });
});

describe('listFilters', () => {
  const blocks = [
    { ...createBlockTemplate('b-one', 'Beta'), tags: ['loop'], role: 'bass', bpmHint: 120 },
    { ...createBlockTemplate('a-two', 'Alfa'), tags: ['acid', 'loop'], role: 'lead' },
    { ...createBlockTemplate('c-three', 'Gamma'), tags: ['drums'] },
  ];

  it('sortuje po nazwie', () => {
    expect(sortBlocks(blocks).map((b) => b.name)).toEqual(['Alfa', 'Beta', 'Gamma']);
  });

  it('filtruje po tekście (nazwa, id, tag, rola, kod)', () => {
    expect(filterBlocks(blocks, 'acid', null).map((b) => b.id)).toEqual(['a-two']);
    expect(filterBlocks(blocks, 'lead', null).map((b) => b.id)).toEqual(['a-two']);
    expect(filterBlocks(blocks, 'sawtooth', null)).toHaveLength(3);
    expect(filterBlocks(blocks, 'BETA', null).map((b) => b.id)).toEqual(['b-one']);
  });

  it('filtruje po tagu i łączy z tekstem', () => {
    expect(filterBlocks(blocks, '', 'loop').map((b) => b.id)).toEqual(['a-two', 'b-one']);
    expect(filterBlocks(blocks, 'alfa', 'loop').map((b) => b.id)).toEqual(['a-two']);
    expect(filterBlocks(blocks, 'alfa', 'drums')).toEqual([]);
  });

  it('zbiera unikalne tagi posortowane', () => {
    expect(collectTags(blocks)).toEqual(['acid', 'drums', 'loop']);
  });
});
