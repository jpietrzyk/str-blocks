import { slugify } from '../domain/block';
import type { Track } from '../domain/track';
import { parseTempoInput } from './draft';

export const DEFAULT_TRACK_ID = 'nowy-track';

export interface TrackSectionDraft {
  name: string;
  startText: string;
  lengthText: string;
  blocks: string[];
  extra: Record<string, unknown>;
}

export interface TrackDraft {
  id: string;
  name: string;
  cpmText: string;
  sections: TrackSectionDraft[];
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

export function draftFromTrack(track: Track, originalId: string | null = track.id): TrackDraft {
  return {
    id: track.id,
    name: track.name,
    cpmText: String(track.cpm),
    sections: track.sections.map((section) => ({
      name: section.name ?? '',
      startText: String(section.start),
      lengthText: String(section.length),
      blocks: [...section.blocks],
      extra: { ...section.extra },
    })),
    extra: { ...track.extra },
    originalId,
    idAuto: originalId === null,
  };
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
      blocks: [...section.blocks],
      extra: { ...section.extra },
    })),
    extra: { ...draft.extra },
  };
}

export function trackDraftSignature(draft: TrackDraft): string {
  return JSON.stringify({
    id: draft.id,
    name: draft.name,
    cpmText: draft.cpmText,
    sections: draft.sections,
    extra: draft.extra,
  });
}

export function parseStartInput(text: string): number | undefined {
  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

export function parseLengthInput(text: string): number | undefined {
  return parseTempoInput(text);
}

export function sectionStart(section: TrackSectionDraft): number | undefined {
  return parseStartInput(section.startText);
}

export function sectionLength(section: TrackSectionDraft): number | undefined {
  return parseLengthInput(section.lengthText);
}

export function draftTimelineLength(draft: Pick<TrackDraft, 'sections'>): number {
  return draft.sections.reduce((total, section) => {
    const start = sectionStart(section) ?? 0;
    const length = sectionLength(section) ?? 0;
    return Math.max(total, start + length);
  }, 0);
}

export function addSectionDraft(draft: TrackDraft): TrackDraft {
  return {
    ...draft,
    sections: [
      ...draft.sections,
      { name: '', startText: String(draftTimelineLength(draft)), lengthText: '4', blocks: [], extra: {} },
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
    blocks: [...section.blocks],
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
  const blocks = section.blocks.includes(blockId)
    ? section.blocks.filter((id) => id !== blockId)
    : [...section.blocks, blockId];
  return updateSection(draft, index, { blocks });
}
