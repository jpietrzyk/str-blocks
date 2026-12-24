import { describe, expect, it } from 'vitest';
import { createBlockTemplate } from '../domain/block';
import {
  applyBlockIdFromName,
  buildDraftBlock,
  draftFromBlock,
  draftSignature,
  parseBpmInput,
  parseCpmInput,
  parseTagInput,
  resetBpmOverride,
  updateBlockId,
  updateBlockName,
  updateBpmText,
  updateCpmText,
} from './draft';
import { collectTags, filterBlocks, sortBlocks } from './listFilters';

describe('draft helpers', () => {
  it('robi szkic z bloku i buduje z powrotem', () => {
    const block = {
      ...createBlockTemplate('beat', 'Beat'),
      tags: ['acid', 'loop'],
      cpm: 33,
      bpmHint: 132,
      notes: 'notatka',
    };
    const draft = draftFromBlock(block);

    expect(draft.tagsText).toBe('acid, loop');
    expect(draft.cpmText).toBe('33');
    expect(draft.bpmText).toBe('132');
    expect(draft.bpmOverridden).toBe(true);
    expect(buildDraftBlock(draft)).toEqual(block);
  });

  it('wylicza BPM z CPM i pozwala nadpisać wartość z konwersji', () => {
    const block = { ...createBlockTemplate('beat', 'Beat'), cpm: 32 };
    const draft = draftFromBlock(block);

    expect(draft.bpmText).toBe('128');
    expect(draft.bpmOverridden).toBe(false);
    expect(buildDraftBlock(draft)).toEqual(block);

    const changedCpm = updateCpmText(draft, '36');
    expect(changedCpm.bpmText).toBe('144');

    const overridden = updateBpmText(changedCpm, '130');
    expect(overridden.bpmOverridden).toBe(true);
    expect(buildDraftBlock(overridden)).toMatchObject({ cpm: 36, bpmHint: 130 });

    const cpmAfterOverride = updateCpmText(overridden, '40');
    expect(cpmAfterOverride.bpmText).toBe('130');

    const reset = resetBpmOverride(cpmAfterOverride);
    expect(reset.bpmOverridden).toBe(false);
    expect(reset.bpmText).toBe('160');
    expect(buildDraftBlock(reset).bpmHint).toBeUndefined();
  });

  it('przyjmuje dawny BPM jako CPM w szkicu', () => {
    const block = { ...createBlockTemplate('beat', 'Beat'), bpmHint: 132 };
    const draft = draftFromBlock(block);

    expect(draft.cpmText).toBe('33');
    expect(draft.bpmText).toBe('132');
    expect(draft.bpmOverridden).toBe(true);
    expect(buildDraftBlock(draft)).toMatchObject({ cpm: 33, bpmHint: 132 });
  });

  it('parsuje tagi z przecinków i deduplikuje', () => {
    expect(parseTagInput('acid, loop, acid, , bass')).toEqual(['acid', 'loop', 'bass']);
    expect(parseTagInput('   ')).toEqual([]);
  });

  it('parsuje BPM i CPM, także z przecinkiem', () => {
    expect(parseBpmInput('132')).toBe(132);
    expect(parseBpmInput('132,5')).toBe(132.5);
    expect(parseBpmInput('')).toBeUndefined();
    expect(parseBpmInput('abc')).toBeNaN();
    expect(parseCpmInput('33,5')).toBe(33.5);
  });

  it('zmiana pól wpływa na sygnaturę szkicu', () => {
    const base = draftFromBlock(createBlockTemplate('beat', 'Beat'));
    const changed = { ...base, bpmText: '120' };
    expect(draftSignature(base)).not.toBe(draftSignature(changed));
  });

  it('proponuje id z nazwy nowego bloku, dopóki użytkownik go nie zmieni', () => {
    const fresh = draftFromBlock(createBlockTemplate('nowy-blok', 'Nowy blok'), null);
    const named = updateBlockName(fresh, 'Slow Dream Piano');
    expect(named.block.id).toBe('slow-dream-piano');
    expect(updateBlockName(named, 'Żółć i Ćma').block.id).toBe('zolc-i-cma');

    const manual = updateBlockId(named, 'wlasne-id');
    expect(updateBlockName(manual, 'Inna Nazwa').block.id).toBe('wlasne-id');
    expect(applyBlockIdFromName(updateBlockName(manual, 'Inna Nazwa')).block.id).toBe('inna-nazwa');

    const existing = draftFromBlock(createBlockTemplate('beat', 'Beat'));
    expect(updateBlockName(existing, 'Slow Dream Piano').block.id).toBe('beat');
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
