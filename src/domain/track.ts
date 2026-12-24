import { dump, load } from 'js-yaml';
import { slugify, type Block } from './block';
import { isValidCycleNumber, roundCycle } from './cycles';
import {
  MIX_GAIN_MAX,
  MIX_GAIN_MIN,
  MIX_PAN_MAX,
  MIX_PAN_MIN,
  MIX_SEND_MAX,
  MIX_SEND_MIN,
  createDefaultMixer,
  createDefaultOverrides,
  isEmptyOverrides,
  mixerFromUnknown,
  normalizeMixerForKey,
  normalizeOverridesForKey,
  overridesFromUnknown,
  type MixOverrides,
  type TrackMixer,
} from './mix';
import { isValidTempo } from './tempo';

export interface TrackClipBlock {
  id: string;
  offset: number;
  overrides: MixOverrides;
  extra: Record<string, unknown>;
}

export interface TrackSection {
  name?: string;
  start: number;
  length: number;
  offset: number;
  overrides: MixOverrides;
  blocks: TrackClipBlock[];
  extra: Record<string, unknown>;
}

export interface Track {
  id: string;
  name: string;
  cpm: number;
  sections: TrackSection[];
  mixer: TrackMixer;
  extra: Record<string, unknown>;
}

export interface TrackPlaybackBlock {
  id: string;
  name: string;
  code: string;
}

export interface TrackPlaybackClipBlock {
  id: string;
  offset: number;
  overrides: MixOverrides;
}

export interface TrackPlaybackClip {
  start: number;
  length: number;
  offset?: number;
  overrides?: MixOverrides;
  blocks?: TrackPlaybackClipBlock[];
  /** Zgodność ze starszym planem odtwarzania. */
  blockIds?: string[];
}

export interface TrackPlaybackPlan {
  cpm: number;
  blocks: TrackPlaybackBlock[];
  clips: TrackPlaybackClip[];
  totalLength: number;
  mixer?: TrackMixer;
}

export function playbackClipBlocks(clip: TrackPlaybackClip): TrackPlaybackClipBlock[] {
  if (clip.blocks) {
    return clip.blocks;
  }
  return (clip.blockIds ?? []).map((id) => ({ id, offset: 0, overrides: {} }));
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
const TRACK_KEYS = new Set(['id', 'name', 'cpm', 'sections', 'mixer']);
const SECTION_KEYS = new Set(['name', 'start', 'length', 'offset', 'overrides', 'blocks']);
const BLOCK_KEYS = new Set(['id', 'offset', 'overrides']);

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
    sections: [
      {
        name: 'Sekcja 1',
        start: 0,
        length: 4,
        offset: 0,
        overrides: createDefaultOverrides(),
        blocks: [],
        extra: {},
      },
    ],
    mixer: createDefaultMixer(),
    extra: {},
  };
}

function validateOverrides(overrides: MixOverrides | undefined, label: string, errors: string[]): void {
  if (!overrides) {
    return;
  }
  const numeric: Array<['gain' | 'pan' | 'room' | 'delay', number, number]> = [
    ['gain', MIX_GAIN_MIN, MIX_GAIN_MAX],
    ['pan', MIX_PAN_MIN, MIX_PAN_MAX],
    ['room', MIX_SEND_MIN, MIX_SEND_MAX],
    ['delay', MIX_SEND_MIN, MIX_SEND_MAX],
  ];
  for (const [key, min, max] of numeric) {
    const value = overrides[key];
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)) {
      errors.push(`${label}: overrides.${key} musi być liczbą z zakresu ${min}..${max}.`);
    }
  }
  for (const key of ['mute', 'solo'] as const) {
    const value = overrides[key];
    if (value !== undefined && typeof value !== 'boolean') {
      errors.push(`${label}: overrides.${key} musi być wartością true/false.`);
    }
  }
}

function validateMixer(mixer: TrackMixer | undefined, errors: string[]): void {
  if (!mixer) {
    return;
  }
  if (!mixer.master || typeof mixer.master.gain !== 'number' || !Number.isFinite(mixer.master.gain) ||
    mixer.master.gain < MIX_GAIN_MIN || mixer.master.gain > MIX_GAIN_MAX) {
    errors.push(`Pole mixer.master.gain musi być liczbą z zakresu ${MIX_GAIN_MIN}..${MIX_GAIN_MAX}.`);
  }
  for (const [blockId, channel] of Object.entries(mixer.channels ?? {})) {
    if (!ID_PATTERN.test(blockId)) {
      errors.push(`Pole mixer.channels zawiera niepoprawne id bloku "${blockId}".`);
    }
    if (!channel || typeof channel !== 'object') {
      errors.push(`Kanał miksera "${blockId}" musi być obiektem.`);
      continue;
    }
    if (typeof channel.gain !== 'number' || !Number.isFinite(channel.gain) ||
      channel.gain < MIX_GAIN_MIN || channel.gain > MIX_GAIN_MAX) {
      errors.push(`Kanał miksera "${blockId}": gain musi być liczbą z zakresu ${MIX_GAIN_MIN}..${MIX_GAIN_MAX}.`);
    }
    for (const [key, min, max] of [['pan', MIX_PAN_MIN, MIX_PAN_MAX], ['room', MIX_SEND_MIN, MIX_SEND_MAX], ['delay', MIX_SEND_MIN, MIX_SEND_MAX]] as const) {
      const value = channel[key];
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)) {
        errors.push(`Kanał miksera "${blockId}": ${key} musi być liczbą z zakresu ${min}..${max}.`);
      }
    }
    for (const key of ['mute', 'solo'] as const) {
      if (typeof channel[key] !== 'boolean') {
        errors.push(`Kanał miksera "${blockId}": ${key} musi być wartością true/false.`);
      }
    }
  }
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
    if (!isValidCycleNumber(section.start, { allowZero: true }) || roundCycle(section.start) < 0) {
      errors.push(`Sekcja "${label}" musi mieć nieujemną skończoną liczbę startu.`);
    }
    if (!isValidCycleNumber(section.length, { allowZero: false })) {
      errors.push(`Sekcja "${label}" musi mieć dodatnią skończoną liczbę cykli.`);
    }
    if (!isValidCycleNumber(section.offset ?? 0, { allowZero: true })) {
      errors.push(`Sekcja "${label}" musi mieć nieujemny skończony offset.`);
    }
    validateOverrides(section.overrides, `Sekcja "${label}"`, errors);
    const seen = new Set<string>();
    for (const block of section.blocks) {
      const blockId = block.id;
      if (!ID_PATTERN.test(blockId.trim())) {
        errors.push(`Sekcja "${label}" zawiera niepoprawne id bloku "${blockId}".`);
      }
      if (seen.has(blockId)) {
        errors.push(`Sekcja "${label}" zawiera zdublowany blok "${blockId}".`);
      }
      seen.add(blockId);
      if (!isValidCycleNumber(block.offset ?? 0, { allowZero: true })) {
        errors.push(`Blok "${blockId}" w sekcji "${label}" musi mieć nieujemny skończony offset.`);
      }
      validateOverrides(block.overrides, `Blok "${blockId}" w sekcji "${label}"`, errors);
      hasBlock = true;
    }
  });
  validateMixer(track.mixer, errors);
  if (!hasBlock) {
    errors.push('Track musi zawierać co najmniej jeden blok.');
  }
  return errors;
}

export function trackTimelineLength(track: Pick<Track, 'sections'>): number {
  let total = 0;
  for (const section of track.sections) {
    const end = roundCycle(section.start + section.length);
    if (Number.isFinite(end) && end > total) {
      total = end;
    }
  }
  return roundCycle(total);
}

export function trackArrangementSignature(track: Pick<Track, 'cpm' | 'sections'>): string {
  return JSON.stringify({
    cpm: track.cpm,
    clips: track.sections.map((section) => ({
      start: roundCycle(section.start),
      length: roundCycle(section.length),
      offset: roundCycle(section.offset ?? 0),
      blocks: section.blocks.map((block) => ({
        id: typeof block === 'string' ? block : block.id,
        offset: roundCycle(typeof block === 'string' ? 0 : block.offset ?? 0),
      })),
    })),
  });
}

export const trackPlaybackSignature = trackArrangementSignature;

export function trackMixSignature(track: Pick<Track, 'sections' | 'mixer'>): string {
  return JSON.stringify({
    mixer: normalizeMixerForKey(track.mixer),
    clips: track.sections.map((section) => ({
      overrides: normalizeOverridesForKey(section.overrides),
      blocks: section.blocks.map((block) => ({
        id: block.id,
        overrides: normalizeOverridesForKey(block.overrides),
      })),
    })),
  });
}

export function trackPlaybackArrangementSignature(plan: TrackPlaybackPlan): string {
  return JSON.stringify({
    cpm: plan.cpm,
    totalLength: roundCycle(plan.totalLength),
    blocks: plan.blocks.map((block) => ({ id: block.id, code: block.code })),
    clips: plan.clips.map((clip) => ({
      start: roundCycle(clip.start),
      length: roundCycle(clip.length),
      offset: roundCycle(clip.offset ?? 0),
      blocks: playbackClipBlocks(clip).map((block) => ({
        id: block.id,
        offset: roundCycle(block.offset ?? 0),
      })),
    })),
  });
}

export function trackPlaybackPlanSignature(plan: TrackPlaybackPlan): string {
  return JSON.stringify({
    arrangement: JSON.parse(trackPlaybackArrangementSignature(plan)),
    mixer: normalizeMixerForKey(plan.mixer),
    overrides: plan.clips.map((clip) => ({
      overrides: normalizeOverridesForKey(clip.overrides),
      blocks: playbackClipBlocks(clip).map((block) => ({
        id: block.id,
        overrides: normalizeOverridesForKey(block.overrides),
      })),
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
  const mixer = mixerFromUnknown(data.mixer);
  if (typeof mixer === 'string') {
    throw new TrackParseError(mixer);
  }
  const rawSections = data.sections;
  if (!Array.isArray(rawSections) || rawSections.length === 0) {
    throw new TrackParseError('Pole "sections" musi być niepustą listą sekcji.');
  }
  const sections: TrackSection[] = [];
  let previousEnd = 0;
  rawSections.forEach((raw, index) => {
    const section = parseSection(raw, index, previousEnd);
    sections.push(section);
    previousEnd = roundCycle(section.start + section.length);
  });

  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!TRACK_KEYS.has(key)) {
      extra[key] = value;
    }
  }

  return { id, name, cpm, sections, mixer, extra };
}

function serializeOverrides(overrides: MixOverrides): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ['gain', 'pan', 'mute', 'solo', 'room', 'delay'] as const) {
    if (overrides[key] !== undefined) {
      out[key] = overrides[key];
    }
  }
  for (const [key, value] of Object.entries(overrides.extra ?? {})) {
    out[key] = value;
  }
  return out;
}

function serializeMixer(mixer: TrackMixer): Record<string, unknown> | null {
  const channels: Record<string, unknown> = {};
  for (const [blockId, channel] of Object.entries(mixer.channels ?? {})) {
    const out: Record<string, unknown> = {};
    if (channel.gain !== 1) out.gain = channel.gain;
    if (channel.pan !== undefined) out.pan = channel.pan;
    if (channel.mute) out.mute = true;
    if (channel.solo) out.solo = true;
    if (channel.room !== undefined) out.room = channel.room;
    if (channel.delay !== undefined) out.delay = channel.delay;
    for (const [key, value] of Object.entries(channel.extra ?? {})) {
      out[key] = value;
    }
    channels[blockId] = out;
  }
  const master: Record<string, unknown> = {};
  if (mixer.master.gain !== 1) master.gain = mixer.master.gain;
  for (const [key, value] of Object.entries(mixer.master.extra ?? {})) {
    master[key] = value;
  }
  const mixerExtra = mixer.extra ?? {};
  const hasMixer = Object.keys(channels).length > 0 ||
    Object.keys(master).length > 0 ||
    Object.keys(mixerExtra).length > 0;
  if (!hasMixer) {
    return null;
  }
  const out: Record<string, unknown> = {
    master,
    channels,
  };
  for (const [key, value] of Object.entries(mixerExtra)) {
    out[key] = value;
  }
  return out;
}

export function serializeTrack(track: Track): string {
  const frontmatter: Record<string, unknown> = {
    id: track.id,
    name: track.name,
    cpm: track.cpm,
  };
  const mixer = serializeMixer(track.mixer ?? createDefaultMixer());
  if (mixer) {
    frontmatter.mixer = mixer;
  }
  frontmatter.sections = track.sections.map((section) => {
    const out: Record<string, unknown> = {};
    if (section.name?.trim()) {
      out.name = section.name.trim();
    }
    out.start = roundCycle(section.start);
    out.length = roundCycle(section.length);
    if ((section.offset ?? 0) !== 0) {
      out.offset = roundCycle(section.offset);
    }
    if (!isEmptyOverrides(section.overrides)) {
      out.overrides = serializeOverrides(section.overrides);
    }
    out.blocks = section.blocks.map((block) => {
      const hasExtra = Object.keys(block.extra ?? {}).length > 0;
      if ((block.offset ?? 0) === 0 && isEmptyOverrides(block.overrides) && !hasExtra) {
        return block.id;
      }
      const entry: Record<string, unknown> = { id: block.id };
      if ((block.offset ?? 0) !== 0) {
        entry.offset = roundCycle(block.offset);
      }
      if (!isEmptyOverrides(block.overrides)) {
        entry.overrides = serializeOverrides(block.overrides);
      }
      for (const [key, value] of Object.entries(block.extra ?? {})) {
        if (!BLOCK_KEYS.has(key)) {
          entry[key] = value;
        }
      }
      return entry;
    });
    for (const [key, value] of Object.entries(section.extra ?? {})) {
      if (!SECTION_KEYS.has(key)) {
        out[key] = value;
      }
    }
    return out;
  });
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
    for (const block of section.blocks) {
      if (!blocksById.has(block.id)) {
        missing.add(block.id);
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
    const clipBlocks: TrackPlaybackClipBlock[] = [];
    for (const block of section.blocks) {
      if (!added.has(block.id)) {
        added.add(block.id);
        const libraryBlock = blocksById.get(block.id)!;
        playbackBlocks.push({ id: libraryBlock.id, name: libraryBlock.name, code: libraryBlock.code });
      }
      clipBlocks.push({
        id: block.id,
        offset: roundCycle(block.offset ?? 0),
        overrides: { ...(block.overrides ?? {}) },
      });
    }
    clips.push({
      start: roundCycle(section.start),
      length: roundCycle(section.length),
      offset: roundCycle(section.offset ?? 0),
      overrides: { ...(section.overrides ?? {}) },
      blocks: clipBlocks,
    });
  }

  return {
    ok: true,
    plan: {
      cpm: track.cpm,
      blocks: playbackBlocks,
      clips,
      totalLength: trackTimelineLength(track),
      mixer: track.mixer ?? createDefaultMixer(),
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
  } else if (!isValidCycleNumber(rawStart, { allowZero: true })) {
    throw new TrackParseError(`Pole "start" sekcji ${index + 1} musi być nieujemną skończoną liczbą.`);
  } else {
    start = roundCycle(rawStart);
  }
  const length = raw.length;
  if (!isValidCycleNumber(length, { allowZero: false })) {
    throw new TrackParseError(`Pole "length" sekcji ${index + 1} musi być dodatnią skończoną liczbą.`);
  }
  const normalizedLength = roundCycle(length);
  const rawOffset = raw.offset;
  let offset = 0;
  if (rawOffset !== undefined && rawOffset !== null) {
    if (!isValidCycleNumber(rawOffset, { allowZero: true })) {
      throw new TrackParseError(`Pole "offset" sekcji ${index + 1} musi być nieujemną skończoną liczbą.`);
    }
    offset = roundCycle(rawOffset);
  }
  const overrides = overridesFromUnknown(raw.overrides);
  if (typeof overrides === 'string') {
    throw new TrackParseError(`Sekcja ${index + 1}: ${overrides}`);
  }
  const rawBlocks = raw.blocks;
  if (rawBlocks !== undefined && rawBlocks !== null && !Array.isArray(rawBlocks)) {
    throw new TrackParseError(`Pole "blocks" sekcji ${index + 1} musi być listą id bloków.`);
  }
  const blocks: TrackClipBlock[] = [];
  const seen = new Set<string>();
  for (const entry of (rawBlocks ?? []) as unknown[]) {
    const parsed = parseBlockEntry(entry, index);
    if (seen.has(parsed.id)) {
      throw new TrackParseError(`Sekcja ${index + 1} zawiera zdublowany blok "${parsed.id}".`);
    }
    seen.add(parsed.id);
    blocks.push(parsed);
  }

  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!SECTION_KEYS.has(key)) {
      extra[key] = value;
    }
  }
  return { name, start, length: normalizedLength, offset, overrides, blocks, extra };
}

function parseBlockEntry(entry: unknown, sectionIndex: number): TrackClipBlock {
  let id: string;
  let offset = 0;
  let overrides: MixOverrides = createDefaultOverrides();
  const extra: Record<string, unknown> = {};
  if (typeof entry === 'string') {
    id = entry.trim();
  } else if (isPlainObject(entry)) {
    if (typeof entry.id !== 'string' || !entry.id.trim()) {
      throw new TrackParseError(`Sekcja ${sectionIndex + 1} może zawierać tylko niepuste id bloków.`);
    }
    id = entry.id.trim();
    if (entry.offset !== undefined && entry.offset !== null) {
      if (!isValidCycleNumber(entry.offset, { allowZero: true })) {
        throw new TrackParseError(`Blok "${id}" w sekcji ${sectionIndex + 1} musi mieć nieujemny skończony offset.`);
      }
      offset = roundCycle(entry.offset);
    }
    const parsedOverrides = overridesFromUnknown(entry.overrides);
    if (typeof parsedOverrides === 'string') {
      throw new TrackParseError(`Blok "${id}" w sekcji ${sectionIndex + 1}: ${parsedOverrides}`);
    }
    overrides = parsedOverrides;
    for (const [key, value] of Object.entries(entry)) {
      if (!BLOCK_KEYS.has(key)) {
        extra[key] = value;
      }
    }
  } else {
    throw new TrackParseError(`Sekcja ${sectionIndex + 1} może zawierać tylko niepuste id bloków.`);
  }
  if (!id) {
    throw new TrackParseError(`Sekcja ${sectionIndex + 1} może zawierać tylko niepuste id bloków.`);
  }
  if (!ID_PATTERN.test(id)) {
    throw new TrackParseError(`Sekcja ${sectionIndex + 1} zawiera niepoprawne id bloku "${id}".`);
  }
  return { id, offset, overrides, extra };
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
