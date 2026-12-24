import { slugify } from '../domain/block';
import {
  createDefaultChannel,
  createDefaultMixer,
  type MixOverrides,
  type MixerChannel,
  type TrackMixer,
} from '../domain/mix';
import { roundCycle } from '../domain/cycles';
import type { Track, TrackClipBlock } from '../domain/track';
import { parseTempoInput } from './draft';

export const DEFAULT_TRACK_ID = 'nowy-track';

export interface TrackBlockDraft {
  id: string;
  offsetText: string;
  overrides: MixOverrides;
  extra: Record<string, unknown>;
}

export interface TrackSectionDraft {
  name: string;
  startText: string;
  lengthText: string;
  offsetText: string;
  overrides: MixOverrides;
  blocks: TrackBlockDraft[];
  extra: Record<string, unknown>;
}

export interface TrackDraft {
  id: string;
  name: string;
  cpmText: string;
  sections: TrackSectionDraft[];
  mixer: TrackMixer;
  extra: Record<string, unknown>;
  originalId: string | null;
  idAuto?: boolean;
}

export function suggestTrackId(name: string): string {
  return slugify(name, DEFAULT_TRACK_ID);
}

export function updateTrackName(draft: TrackDraft, name: string): TrackDraft {
  return {
    ...draft,
    name,
    id: draft.idAuto ? suggestTrackId(name) : draft.id,
  };
}

export function updateTrackId(draft: TrackDraft, id: string): TrackDraft {
  return { ...draft, idAuto: false, id };
}

export function applyTrackIdFromName(draft: TrackDraft): TrackDraft {
  return { ...draft, idAuto: true, id: suggestTrackId(draft.name) };
}

export function cloneOverrides(overrides: MixOverrides | undefined): MixOverrides {
  if (!overrides) {
    return {};
  }
  return {
    ...overrides,
    ...(overrides.extra ? { extra: { ...overrides.extra } } : {}),
  };
}

export function cloneMixer(mixer: TrackMixer | undefined): TrackMixer {
  const base = mixer ?? createDefaultMixer();
  const channels: Record<string, MixerChannel> = {};
  for (const [id, channel] of Object.entries(base.channels ?? {})) {
    channels[id] = {
      ...createDefaultChannel(),
      ...channel,
      extra: { ...(channel.extra ?? {}) },
    };
  }
  return {
    master: { gain: base.master?.gain ?? 1, extra: { ...(base.master?.extra ?? {}) } },
    channels,
    extra: { ...(base.extra ?? {}) },
  };
}

export function draftFromTrack(track: Track, originalId: string | null = track.id): TrackDraft {
  return {
    id: track.id,
    name: track.name,
    cpmText: String(track.cpm),
    sections: track.sections.map((section) => ({
      name: section.name ?? '',
      startText: String(section.start),
      lengthText: String(section.length),
      offsetText: String(section.offset ?? 0),
      overrides: cloneOverrides(section.overrides),
      blocks: section.blocks.map((block) => ({
        id: block.id,
        offsetText: String(block.offset ?? 0),
        overrides: cloneOverrides(block.overrides),
        extra: { ...(block.extra ?? {}) },
      })),
      extra: { ...section.extra },
    })),
    mixer: cloneMixer(track.mixer),
    extra: { ...track.extra },
    originalId,
    idAuto: originalId === null,
  };
}

export function parseStartInput(text: string): number | undefined {
  const trimmed = text.trim().replace(',', '.');
  if (!trimmed) {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? roundCycle(value) : undefined;
}

export function parseLengthInput(text: string): number | undefined {
  return parseStartInput(text);
}

export function parseOffsetInput(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  const parsed = parseStartInput(trimmed);
  return parsed === undefined ? Number.NaN : parsed;
}

function selectedOverrides(overrides: MixOverrides): MixOverrides {
  const out: MixOverrides = {
    ...(overrides.gain !== undefined ? { gain: overrides.gain } : {}),
    ...(overrides.pan !== undefined ? { pan: overrides.pan } : {}),
    ...(overrides.mute !== undefined ? { mute: overrides.mute } : {}),
    ...(overrides.solo !== undefined ? { solo: overrides.solo } : {}),
    ...(overrides.room !== undefined ? { room: overrides.room } : {}),
    ...(overrides.delay !== undefined ? { delay: overrides.delay } : {}),
    ...(overrides.extra && Object.keys(overrides.extra).length > 0
      ? { extra: { ...overrides.extra } }
      : {}),
  };
  return out;
}

export function buildTrackFromDraft(draft: TrackDraft): Track {
  return {
    id: draft.id.trim(),
    name: draft.name.trim(),
    cpm: parseTempoInput(draft.cpmText) ?? 0,
    sections: draft.sections.map((section) => ({
      name: section.name.trim() || undefined,
      start: parseStartInput(section.startText) ?? Number.NaN,
      length: parseLengthInput(section.lengthText) ?? 0,
      offset: parseOffsetInput(section.offsetText),
      overrides: selectedOverrides(section.overrides),
      blocks: section.blocks.map((block) => ({
        id: block.id,
        offset: parseOffsetInput(block.offsetText),
        overrides: selectedOverrides(block.overrides),
        extra: { ...block.extra },
      })),
      extra: { ...section.extra },
    })),
    mixer: cloneMixer(draft.mixer),
    extra: { ...draft.extra },
  };
}

export function trackDraftSignature(draft: TrackDraft): string {
  return JSON.stringify({
    id: draft.id,
    name: draft.name,
    cpmText: draft.cpmText,
    sections: draft.sections,
    mixer: draft.mixer,
    extra: draft.extra,
  });
}

export function sectionStart(section: TrackSectionDraft): number | undefined {
  return parseStartInput(section.startText);
}

export function sectionLength(section: TrackSectionDraft): number | undefined {
  return parseLengthInput(section.lengthText);
}

export function sectionOffset(section: TrackSectionDraft): number {
  return parseOffsetInput(section.offsetText);
}

export function draftTimelineLength(draft: Pick<TrackDraft, 'sections'>): number {
  return draft.sections.reduce((total, section) => {
    const start = sectionStart(section) ?? 0;
    const length = sectionLength(section) ?? 0;
    return Math.max(total, roundCycle(start + length));
  }, 0);
}

export function addSectionDraft(draft: TrackDraft): TrackDraft {
  return {
    ...draft,
    sections: [
      ...draft.sections,
      {
        name: '',
        startText: String(draftTimelineLength(draft)),
        lengthText: '4',
        offsetText: '0',
        overrides: {},
        blocks: [],
        extra: {},
      },
    ],
  };
}

export function updateSection(
  draft: TrackDraft,
  index: number,
  patch: Partial<TrackSectionDraft>,
): TrackDraft {
  return {
    ...draft,
    sections: draft.sections.map((section, i) => (i === index ? { ...section, ...patch } : section)),
  };
}

export function removeSection(draft: TrackDraft, index: number): TrackDraft {
  return { ...draft, sections: draft.sections.filter((_, i) => i !== index) };
}

export function duplicateSection(draft: TrackDraft, index: number): TrackDraft {
  const section = draft.sections[index];
  if (!section) {
    return draft;
  }
  const copy: TrackSectionDraft = {
    ...section,
    startText: String((sectionStart(section) ?? 0) + (sectionLength(section) ?? 0)),
    overrides: cloneOverrides(section.overrides),
    blocks: section.blocks.map((block) => ({
      ...block,
      overrides: cloneOverrides(block.overrides),
      extra: { ...block.extra },
    })),
    extra: { ...section.extra },
  };
  return {
    ...draft,
    sections: [...draft.sections.slice(0, index + 1), copy, ...draft.sections.slice(index + 1)],
  };
}

export function toggleSectionBlock(draft: TrackDraft, index: number, blockId: string): TrackDraft {
  const section = draft.sections[index];
  if (!section) {
    return draft;
  }
  const exists = section.blocks.some((block) => block.id === blockId);
  const blocks = exists
    ? section.blocks.filter((block) => block.id !== blockId)
    : [...section.blocks, { id: blockId, offsetText: '0', overrides: {}, extra: {} }];
  return updateSection(draft, index, { blocks });
}

export function updateSectionBlock(
  draft: TrackDraft,
  sectionIndex: number,
  blockId: string,
  patch: Partial<TrackBlockDraft>,
): TrackDraft {
  const section = draft.sections[sectionIndex];
  if (!section) {
    return draft;
  }
  return updateSection(draft, sectionIndex, {
    blocks: section.blocks.map((block) =>
      block.id === blockId ? { ...block, ...patch } : block,
    ),
  });
}

export function updateMixer(draft: TrackDraft, mixer: TrackMixer): TrackDraft {
  return { ...draft, mixer };
}

export function updateMixerChannel(
  draft: TrackDraft,
  blockId: string,
  patch: Partial<MixerChannel>,
): TrackDraft {
  const current = draft.mixer.channels[blockId] ?? createDefaultChannel();
  return {
    ...draft,
    mixer: {
      ...draft.mixer,
      channels: {
        ...draft.mixer.channels,
        [blockId]: { ...current, ...patch, extra: { ...(current.extra ?? patch.extra ?? {}) } },
      },
    },
  };
}

export function resetMixerChannel(draft: TrackDraft, blockId: string): TrackDraft {
  const channels = { ...draft.mixer.channels };
  delete channels[blockId];
  return { ...draft, mixer: { ...draft.mixer, channels } };
}

export function updateMixerMasterGain(draft: TrackDraft, gain: number): TrackDraft {
  return {
    ...draft,
    mixer: { ...draft.mixer, master: { ...draft.mixer.master, gain } },
  };
}

export function blocksFromDraft(draft: TrackDraft): TrackClipBlock[] {
  return draft.sections.flatMap((section) =>
    section.blocks.map((block) => ({
      id: block.id,
      offset: parseOffsetInput(block.offsetText),
      overrides: selectedOverrides(block.overrides),
      extra: { ...block.extra },
    })),
  );
}
