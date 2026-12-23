import { describe, expect, it } from 'vitest';
import {
  BlockParseError,
  blockFileName,
  createBlockTemplate,
  parseBlock,
  parseBlockIdFromFileName,
  resolveBlockCpm,
  serializeBlock,
  slugify,
  uniqueBlockId,
  validateBlockForSave,
} from './block';

const SAMPLE_SOURCE = `---
id: bass-acid-01
name: Acid 303 Saw
role: bass
tags:
  - acid
  - loop
cpm: 33
bpm_hint: 132
created: 2026-12-22
---

Notatka o brzmieniu.

\`\`\`js
note("f1 f1 <g#1 ab1> f1")
  .s("sawtooth")
  .lpf(800)
\`\`\`
`;

describe('parseBlock', () => {
  it('parsuje frontmatter, notatki i kod', () => {
    const block = parseBlock(SAMPLE_SOURCE);

    expect(block.id).toBe('bass-acid-01');
    expect(block.name).toBe('Acid 303 Saw');
    expect(block.role).toBe('bass');
    expect(block.tags).toEqual(['acid', 'loop']);
    expect(block.cpm).toBe(33);
    expect(block.bpmHint).toBe(132);
    expect(block.notes).toBe('Notatka o brzmieniu.');
    expect(block.code).toBe('note("f1 f1 <g#1 ab1> f1")\n  .s("sawtooth")\n  .lpf(800)');
    expect(block.extra).toEqual({ created: '2026-12-22' });
  });

  it('serializuje i parsuje z powrotem bez zmian', () => {
    const block = parseBlock(SAMPLE_SOURCE);
    const serialized = serializeBlock(block);
    const reparsed = parseBlock(serialized);

    expect(reparsed).toEqual(block);
    expect(serializeBlock(reparsed)).toBe(serialized);
  });

  it('radzi sobie z minimalnym blokiem i domyślnymi wartościami', () => {
    const block = parseBlock(`---\nid: drums\nname: Drums\n---\n\n\`\`\`js\ns("bd sd")\n\`\`\`\n`);

    expect(block.tags).toEqual([]);
    expect(block.role).toBeUndefined();
    expect(block.cpm).toBeUndefined();
    expect(block.bpmHint).toBeUndefined();
    expect(block.notes).toBeUndefined();
    expect(block.code).toBe('s("bd sd")');
  });

  it('normalizuje CRLF i BOM', () => {
    const source = `\uFEFF---\r\nid: crlf\r\nname: CRLF\r\n---\r\n\r\n\`\`\`js\r\nnote("c3")\r\n\`\`\`\r\n`;
    expect(parseBlock(source).code).toBe('note("c3")');
  });

  it('odrzuca brak frontmattera', () => {
    expect(() => parseBlock('# tylko markdown')).toThrow(BlockParseError);
  });

  it('odrzuca brak wymaganych pól', () => {
    expect(() => parseBlock('---\nname: Brak id\n---\n```js\nnote("c3")\n```\n')).toThrow(/id/);
    expect(() => parseBlock('---\nid: brak-nazwy\n---\n```js\nnote("c3")\n```\n')).toThrow(/name/);
  });

  it('odrzuca niepoprawne id', () => {
    expect(() => parseBlock('---\nid: "zły id"\nname: Test\n---\n```js\nnote("c3")\n```\n')).toThrow(/id/);
  });

  it('odrzuca brak bloku kodu', () => {
    expect(() => parseBlock('---\nid: test\nname: Test\n---\n\nSamo notatka\n')).toThrow(/bloku kodu/);
  });

  it('odrzuca pusty blok kodu', () => {
    expect(() => parseBlock('---\nid: test\nname: Test\n---\n```js\n   \n```\n')).toThrow(/pusty/);
  });

  it('odrzuca źle typy pól', () => {
    expect(() => parseBlock('---\nid: test\nname: Test\ntags: acid\n---\n```js\nnote("c3")\n```\n')).toThrow(/tags/);
    expect(() => parseBlock('---\nid: test\nname: Test\nbpm_hint: -1\n---\n```js\nnote("c3")\n```\n')).toThrow(/bpm_hint/);
    expect(() => parseBlock('---\nid: test\nname: Test\ncpm: 0\n---\n```js\nnote("c3")\n```\n')).toThrow(/cpm/);
    expect(() => parseBlock('---\nid: test\nname: Test\nrole: 3\n---\n```js\nnote("c3")\n```\n')).toThrow(/role/);
  });

  it('deduplikuje tagi', () => {
    const block = parseBlock('---\nid: test\nname: Test\ntags: [acid, acid, loop]\n---\n```js\nnote("c3")\n```\n');
    expect(block.tags).toEqual(['acid', 'loop']);
  });
});

describe('serializeBlock', () => {
  it('zachowuje nieznane pola frontmattera', () => {
    const block = parseBlock(SAMPLE_SOURCE);
    const serialized = serializeBlock(block);
    expect(serialized).toContain('created:');
    expect(serialized).toContain('cpm: 33');
    expect(parseBlock(serialized).extra).toEqual({ created: '2026-12-22' });
  });

  it('zachowuje kolejność pól i pomija puste opcjonalne pola', () => {
    const block = {
      id: 'test',
      name: 'Test',
      tags: [],
      code: 'note("c3")',
      extra: {},
    };
    const serialized = serializeBlock(block);
    expect(serialized).toBe('---\nid: test\nname: Test\ntags: []\n---\n\n```js\nnote("c3")\n```\n');
  });
});

describe('slugify i identyfikatory', () => {
  it('tworzy slug z polskich znaków i znaków specjalnych', () => {
    expect(slugify('  Żółć i Ćma!  ')).toBe('zolc-i-cma');
    expect(slugify('Acid 303 Saw')).toBe('acid-303-saw');
    expect(slugify('!!!')).toBe('block');
  });

  it('generuje unikalne id z sufiksem', () => {
    expect(uniqueBlockId('Acid 303', [])).toBe('acid-303');
    expect(uniqueBlockId('Acid 303', ['acid-303'])).toBe('acid-303-2');
    expect(uniqueBlockId('Acid 303', ['acid-303', 'acid-303-2'])).toBe('acid-303-3');
  });

  it('wyciąga id z nazwy pliku', () => {
    expect(blockFileName('acid')).toBe('acid.strudel.md');
    expect(parseBlockIdFromFileName('acid.strudel.md')).toBe('acid');
    expect(parseBlockIdFromFileName('acid.md')).toBeNull();
  });

  it('tworzy szablon nowego bloku', () => {
    const block = createBlockTemplate('Nowy Beat', 'Nowy Beat');
    expect(block.id).toBe('nowy-beat');
    expect(block.name).toBe('Nowy Beat');
    expect(block.code).toContain('note(');
    expect(validateBlockForSave(block)).toEqual([]);
  });

  it('waliduje dane przed zapisem', () => {
    const block = createBlockTemplate('test', 'Test');
    expect(validateBlockForSave({ ...block, id: 'zły id' })).toHaveLength(1);
    expect(validateBlockForSave({ ...block, name: ' ' })).toHaveLength(1);
    expect(validateBlockForSave({ ...block, code: ' ' })).toHaveLength(1);
    expect(validateBlockForSave({ ...block, cpm: 0 })).toHaveLength(1);
    expect(validateBlockForSave({ ...block, bpmHint: 0 })).toHaveLength(1);
    expect(validateBlockForSave({ ...block, tags: ['ok', ' '] })).toHaveLength(1);
  });

  it('wybiera CPM jako źródło prawdy tempa, a BPM tylko jako fallback', () => {
    const block = createBlockTemplate('test', 'Test');
    expect(resolveBlockCpm(block)).toBeUndefined();
    expect(resolveBlockCpm({ ...block, bpmHint: 132 })).toBe(33);
    expect(resolveBlockCpm({ ...block, cpm: 40, bpmHint: 132 })).toBe(40);
  });
});
