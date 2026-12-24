import { dump, load } from 'js-yaml';
import { slugify, type Block } from './block';
import { isValidTempo } from './tempo';

export interface TrackSection {
  name?: string;
  start: number;
  length: number;
  blocks: string[];
  extra: Record<string, unknown>;
}

export interface Track {
  id: string;
  name: string;
  cpm: number;
  sections: TrackSection[];
  extra: Record<string, unknown>;
}

export interface TrackPlaybackBlock {
  id: string;
  name: string;
  code: string;
}

export interface TrackPlaybackClip {
  start: number;
  length: number;
  blockIds: string[];
}

export interface TrackPlaybackPlan {
  cpm: number;
  blocks: TrackPlaybackBlock[];
  clips: TrackPlaybackClip[];
  totalLength: number;
}

export type TrackPlaybackResult = { ok: true; plan: TrackPlaybackPlan } | { ok: false; errors: string[] };

export class TrackParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrackParseError';
  }
}

export const TRACK_FILE_EXTENSION = '.track.yaml';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const TRACK_KEYS = new Set(['id', 'name', 'cpm', 'sections']);
const SECTION_KEYS = new Set(['name', 'start', 'length', 'blocks']);

export function uniqueTrackId(base: string, existingIds: Iterable<string>): string {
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

export function trackFileName(id: string): string {
  return `${id}${TRACK_FILE_EXTENSION}`;
}

export function parseTrackIdFromFileName(fileName: string): string | null {
  if (!fileName.endsWith(TRACK_FILE_EXTENSION)) {
    return null;
  }
  const id = fileName.slice(0, -TRACK_FILE_EXTENSION.length);
  return id || null;
}

export function createTrackTemplate(id: string, name: string): Track {
  const cleanName = name.trim() || id.trim() || 'Nowy track';
  return {
    id: slugify(id || cleanName),
    name: cleanName,
    cpm: 30,
    sections: [{ name: 'Sekcja 1', start: 0, length: 4, blocks: [], extra: {} }],
    extra: {},
  };
}

export function validateTrackForSave(track: Track): string[] {
  const errors: string[] = [];
  const id = track.id.trim();
  if (!id) {
    errors.push('Id nie może być puste.');
  } else if (!ID_PATTERN.test(id)) {
    errors.push('Id może zawierać tylko litery, cyfry, "-" i "_" oraz zaczynać się od litery lub cyfry.');
  }
  if (!track.name.trim()) {
    errors.push('Nazwa nie może być pusta.');
  }
  if (!isValidTempo(track.cpm)) {
    errors.push('CPM musi być dodatnią liczbą.');
  }
  if (track.sections.length === 0) {
    errors.push('Track musi mieć co najmniej jedną sekcję.');
  }
  let hasBlock = false;
  track.sections.forEach((section, index) => {
    const label = section.name?.trim() || `Sekcja ${index + 1}`;
    if (!Number.isInteger(section.start) || section.start < 0) {
      errors.push(`Sekcja "${label}" musi mieć nieujemną liczbę całkowitą startu.`);
    }
    if (!Number.isInteger(section.length) || section.length < 1) {
      errors.push(`Sekcja "${label}" musi mieć dodatnią liczbę całkowitą cykli.`);
    }
    const seen = new Set<string>();
    for (const blockId of section.blocks) {
      if (!ID_PATTERN.test(blockId.trim())) {
        errors.push(`Sekcja "${label}" zawiera niepoprawne id bloku "${blockId}".`);
      }
      if (seen.has(blockId)) {
        errors.push(`Sekcja "${label}" zawiera zdublowany blok "${blockId}".`);
      }
      seen.add(blockId);
      hasBlock = true;
    }
  });
  if (!hasBlock) {
    errors.push('Track musi zawierać co najmniej jeden blok.');
  }
  return errors;
}

export function trackTimelineLength(track: Pick<Track, 'sections'>): number {
  let total = 0;
  for (const section of track.sections) {
    const end = section.start + section.length;
    if (Number.isFinite(end) && end > total) {
      total = end;
    }
  }
  return total;
}

export function trackPlaybackSignature(track: Pick<Track, 'cpm' | 'sections'>): string {
  return JSON.stringify({
    cpm: track.cpm,
    clips: track.sections.map((section) => ({
      start: section.start,
      length: section.length,
      blockIds: section.blocks,
    })),
  });
}

export function trackPlaybackPlanSignature(plan: TrackPlaybackPlan): string {
  return JSON.stringify({
    cpm: plan.cpm,
    totalLength: plan.totalLength,
    blocks: plan.blocks.map((block) => ({ id: block.id, code: block.code })),
    clips: plan.clips.map((clip) => ({
      start: clip.start,
      length: clip.length,
      blockIds: clip.blockIds,
    })),
  });
}

export function parseTrack(source: string): Track {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let data: unknown;
  try {
    data = load(text);
  } catch (error) {
    throw new TrackParseError(`Niepoprawny YAML tracka: ${errorMessage(error)}`);
  }
  if (!isPlainObject(data)) {
    throw new TrackParseError('Track musi być obiektem YAML.');
  }

  const id = requireString(data, 'id');
  if (!ID_PATTERN.test(id)) {
    throw new TrackParseError(`Niepoprawne id "${id}": dozwolone są litery, cyfry, "-" i "_".`);
  }
  const name = requireString(data, 'name');
  const cpm = requireTempo(data, 'cpm');
  const rawSections = data.sections;
  if (!Array.isArray(rawSections) || rawSections.length === 0) {
    throw new TrackParseError('Pole "sections" musi być niepustą listą sekcji.');
  }
  const sections: TrackSection[] = [];
  let previousEnd = 0;
  rawSections.forEach((raw, index) => {
    const section = parseSection(raw, index, previousEnd);
    sections.push(section);
    previousEnd = section.start + section.length;
  });

  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!TRACK_KEYS.has(key)) {
      extra[key] = value;
    }
  }

  return { id, name, cpm, sections, extra };
}

export function serializeTrack(track: Track): string {
  const frontmatter: Record<string, unknown> = {
    id: track.id,
    name: track.name,
    cpm: track.cpm,
    sections: track.sections.map((section) => {
      const out: Record<string, unknown> = {};
      if (section.name?.trim()) {
        out.name = section.name.trim();
      }
      out.start = section.start;
      out.length = section.length;
      out.blocks = [...section.blocks];
      for (const [key, value] of Object.entries(section.extra ?? {})) {
        if (!SECTION_KEYS.has(key)) {
          out[key] = value;
        }
      }
      return out;
    }),
  };
  for (const [key, value] of Object.entries(track.extra ?? {})) {
    if (!TRACK_KEYS.has(key)) {
      frontmatter[key] = value;
    }
  }
  return `${dump(frontmatter, { noRefs: true, lineWidth: 100 }).trimEnd()}\n`;
}

export function buildTrackPlayback(track: Track, blocks: Iterable<Block>): TrackPlaybackResult {
  const errors = validateTrackForSave(track);
  const blocksById = new Map<string, Block>();
  for (const block of blocks) {
    blocksById.set(block.id, block);
  }

  const missing = new Set<string>();
  for (const section of track.sections) {
    for (const blockId of section.blocks) {
      if (!blocksById.has(blockId)) {
        missing.add(blockId);
      }
    }
  }
  for (const blockId of missing) {
    errors.push(`Brak bloku o id "${blockId}".`);
  }
  if (errors.length) {
    return { ok: false, errors };
  }

  const playbackBlocks: TrackPlaybackBlock[] = [];
  const added = new Set<string>();
  const clips: TrackPlaybackClip[] = [];
  for (const section of track.sections) {
    for (const blockId of section.blocks) {
      if (!added.has(blockId)) {
        added.add(blockId);
        const block = blocksById.get(blockId)!;
        playbackBlocks.push({ id: block.id, name: block.name, code: block.code });
      }
    }
    clips.push({ start: section.start, length: section.length, blockIds: [...section.blocks] });
  }

  return {
    ok: true,
    plan: {
      cpm: track.cpm,
      blocks: playbackBlocks,
      clips,
      totalLength: trackTimelineLength(track),
    },
  };
}

function parseSection(raw: unknown, index: number, previousEnd: number): TrackSection {
  if (!isPlainObject(raw)) {
    throw new TrackParseError(`Sekcja ${index + 1} musi być obiektem YAML.`);
  }
  const name = optionalString(raw, 'name');
  const rawStart = raw.start;
  let start: number;
  if (rawStart === undefined || rawStart === null) {
    start = previousEnd;
  } else if (typeof rawStart !== 'number' || !Number.isInteger(rawStart) || rawStart < 0) {
    throw new TrackParseError(`Pole "start" sekcji ${index + 1} musi być nieujemną liczbą całkowitą.`);
  } else {
    start = rawStart;
  }
  const length = raw.length;
  if (typeof length !== 'number' || !Number.isInteger(length) || length < 1) {
    throw new TrackParseError(`Pole "length" sekcji ${index + 1} musi być dodatnią liczbą całkowitą.`);
  }
  const rawBlocks = raw.blocks;
  if (rawBlocks !== undefined && rawBlocks !== null && !Array.isArray(rawBlocks)) {
    throw new TrackParseError(`Pole "blocks" sekcji ${index + 1} musi być listą id bloków.`);
  }
  const blocks: string[] = [];
  const seen = new Set<string>();
  for (const entry of (rawBlocks ?? []) as unknown[]) {
    if (typeof entry !== 'string' || !entry.trim()) {
      throw new TrackParseError(`Sekcja ${index + 1} może zawierać tylko niepuste id bloków.`);
    }
    const blockId = entry.trim();
    if (!ID_PATTERN.test(blockId)) {
      throw new TrackParseError(`Sekcja ${index + 1} zawiera niepoprawne id bloku "${blockId}".`);
    }
    if (seen.has(blockId)) {
      throw new TrackParseError(`Sekcja ${index + 1} zawiera zdublowany blok "${blockId}".`);
    }
    seen.add(blockId);
    blocks.push(blockId);
  }

  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!SECTION_KEYS.has(key)) {
      extra[key] = value;
    }
  }
  return { name, start, length, blocks, extra };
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
    throw new TrackParseError(`Pole "${key}" jest wymagane i musi być niepustym tekstem.`);
  }
  return value.trim();
}

function requireTempo(data: Record<string, unknown>, key: string): number {
  const value = data[key];
  if (typeof value !== 'number' || !isValidTempo(value)) {
    throw new TrackParseError(`Pole "${key}" jest wymagane i musi być dodatnią liczbą.`);
  }
  return value;
}

function optionalString(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new TrackParseError(`Pole "${key}" musi być tekstem.`);
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}
