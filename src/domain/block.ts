import { dump, load } from 'js-yaml';
import { bpmToCpm, isValidTempo } from './tempo';

export interface Block {
  id: string;
  name: string;
  role?: string;
  tags: string[];
  cpm?: number;
  bpmHint?: number;
  notes?: string;
  code: string;
  extra: Record<string, unknown>;
}

export class BlockParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockParseError';
  }
}

export const BLOCK_FILE_EXTENSION = '.strudel.md';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const FRONTMATTER_KEYS = new Set(['id', 'name', 'role', 'tags', 'cpm', 'bpm_hint']);
const FRONTMATTER_PATTERN = /^---\n([\s\S]*?)^---[ \t]*(?:\n|$)/m;
const CODE_FENCE_PATTERN = /^```([^\n`]*)\n([\s\S]*?)^```[ \t]*$/m;

const DIACRITICS: Record<string, string> = {
  ł: 'l',
  đ: 'd',
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
};

export function slugify(value: string, fallback = 'block'): string {
  const ascii = value
    .trim()
    .toLowerCase()
    .replace(/[łđøæœß]/g, (char) => DIACRITICS[char] ?? char)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  const slug = ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || fallback;
}

export function uniqueBlockId(base: string, existingIds: Iterable<string>): string {
  const taken = new Set(existingIds);
  const root = slugify(base);
  if (!taken.has(root)) {
    return root;
  }
  for (let index = 2; ; index += 1) {
    const candidate = `${root}-${index}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
}

export function blockFileName(id: string): string {
  return `${id}${BLOCK_FILE_EXTENSION}`;
}

export function parseBlockIdFromFileName(fileName: string): string | null {
  if (!fileName.endsWith(BLOCK_FILE_EXTENSION)) {
    return null;
  }
  const id = fileName.slice(0, -BLOCK_FILE_EXTENSION.length);
  return id || null;
}

export function createBlockTemplate(id: string, name: string): Block {
  const cleanName = name.trim() || id.trim() || 'Nowy blok';
  return {
    id: slugify(id || cleanName),
    name: cleanName,
    tags: [],
    code: 'note("c3 e3 g3")\n  .s("sawtooth")\n  .lpf(800)',
    extra: {},
  };
}

export function validateBlockForSave(block: Block): string[] {
  const errors: string[] = [];
  const id = block.id.trim();
  if (!id) {
    errors.push('Id nie może być puste.');
  } else if (!ID_PATTERN.test(id)) {
    errors.push('Id może zawierać tylko litery, cyfry, "-" i "_" oraz zaczynać się od litery lub cyfry.');
  }
  if (!block.name.trim()) {
    errors.push('Nazwa nie może być pusta.');
  }
  if (!block.code.trim()) {
    errors.push('Kod bloku nie może być pusty.');
  }
  if (block.tags.some((tag) => !tag.trim())) {
    errors.push('Tagi nie mogą być puste.');
  }
  if (block.cpm !== undefined && !isValidTempo(block.cpm)) {
    errors.push('CPM musi być dodatnią liczbą.');
  }
  if (block.bpmHint !== undefined && !isValidTempo(block.bpmHint)) {
    errors.push('BPM musi być dodatnią liczbą.');
  }
  return errors;
}

export function resolveBlockCpm(block: Block): number | undefined {
  if (isValidTempo(block.cpm)) {
    return block.cpm;
  }
  if (isValidTempo(block.bpmHint)) {
    return bpmToCpm(block.bpmHint);
  }
  return undefined;
}

export function parseBlock(source: string): Block {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const frontmatterMatch = FRONTMATTER_PATTERN.exec(text);
  if (!frontmatterMatch || frontmatterMatch.index !== 0) {
    throw new BlockParseError('Brak frontmattera: plik musi zaczynać się od bloku --- ... ---.');
  }

  let data: unknown;
  try {
    data = load(frontmatterMatch[1]);
  } catch (error) {
    throw new BlockParseError(`Niepoprawny YAML we frontmatterze: ${errorMessage(error)}`);
  }
  if (!isPlainObject(data)) {
    throw new BlockParseError('Frontmatter musi być obiektem YAML.');
  }

  const id = requireString(data, 'id');
  if (!ID_PATTERN.test(id)) {
    throw new BlockParseError(`Niepoprawne id "${id}": dozwolone są litery, cyfry, "-" i "_".`);
  }
  const name = requireString(data, 'name');
  const role = optionalString(data, 'role');
  const tags = parseTags(data.tags);
  const cpm = parseCpm(data.cpm);
  const bpmHint = parseBpmHint(data.bpm_hint);

  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!FRONTMATTER_KEYS.has(key)) {
      extra[key] = value;
    }
  }

  const body = text.slice(frontmatterMatch[0].length);
  const fenceMatch = CODE_FENCE_PATTERN.exec(body);
  if (!fenceMatch) {
    throw new BlockParseError('Brak bloku kodu: oczekiwano ogrodzonego bloku ``` ... ```.');
  }
  const code = fenceMatch[2].replace(/\n$/, '');
  if (!code.trim()) {
    throw new BlockParseError('Blok kodu jest pusty.');
  }
  const notes = `${body.slice(0, fenceMatch.index)}${body.slice(fenceMatch.index + fenceMatch[0].length)}`.trim();

  return {
    id,
    name,
    role,
    tags,
    cpm,
    bpmHint,
    notes: notes || undefined,
    code,
    extra,
  };
}

export function serializeBlock(block: Block): string {
  const frontmatter: Record<string, unknown> = {
    id: block.id,
    name: block.name,
  };
  if (block.role?.trim()) {
    frontmatter.role = block.role.trim();
  }
  frontmatter.tags = block.tags;
  if (block.cpm !== undefined) {
    frontmatter.cpm = block.cpm;
  }
  if (block.bpmHint !== undefined) {
    frontmatter.bpm_hint = block.bpmHint;
  }
  for (const [key, value] of Object.entries(block.extra ?? {})) {
    if (!FRONTMATTER_KEYS.has(key)) {
      frontmatter[key] = value;
    }
  }

  const yaml = dump(frontmatter, { noRefs: true, lineWidth: 100 }).trimEnd();
  const parts = [`---\n${yaml}\n---\n`];
  const notes = block.notes?.trim();
  if (notes) {
    parts.push(`\n${notes}\n`);
  }
  parts.push(`\n\`\`\`js\n${block.code.trimEnd()}\n\`\`\`\n`);
  return parts.join('');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requireString(data: Record<string, unknown>, key: string): string {
  const value = data[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new BlockParseError(`Pole "${key}" jest wymagane i musi być niepustym tekstem.`);
  }
  return value.trim();
}

function optionalString(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new BlockParseError(`Pole "${key}" musi być tekstem.`);
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function parseTags(value: unknown): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new BlockParseError('Pole "tags" musi być listą tekstów.');
  }
  const tags = value.map((tag) => {
    if (typeof tag !== 'string' || !tag.trim()) {
      throw new BlockParseError('Pole "tags" może zawierać tylko niepuste teksty.');
    }
    return tag.trim();
  });
  return [...new Set(tags)];
}

function parseCpm(value: unknown): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'number' || !isValidTempo(value)) {
    throw new BlockParseError('Pole "cpm" musi być dodatnią liczbą.');
  }
  return value;
}

function parseBpmHint(value: unknown): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'number' || !isValidTempo(value)) {
    throw new BlockParseError('Pole "bpm_hint" musi być dodatnią liczbą.');
  }
  return value;
}
