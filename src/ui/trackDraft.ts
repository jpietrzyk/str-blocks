import type { Track } from '../domain/track';
import { parseTempoInput } from './draft';

export interface TrackSectionDraft {
  name: string;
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
}

export function draftFromTrack(track: Track, originalId: string | null = track.id): TrackDraft {
  return {
    id: track.id,
    name: track.name,
    cpmText: String(track.cpm),
    sections: track.sections.map((section) => ({
      name: section.name ?? '',
      lengthText: String(section.length),
      blocks: [...section.blocks],
      extra: { ...section.extra },
    })),
    extra: { ...track.extra },
    originalId,
  };
}

export function buildTrackFromDraft(draft: TrackDraft): Track {
  return {
    id: draft.id.trim(),
    name: draft.name.trim(),
    cpm: parseTempoInput(draft.cpmText) ?? 0,
    sections: draft.sections.map((section) => ({
      name: section.name.trim() || undefined,
      length: parseTempoInput(section.lengthText) ?? 0,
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

export function addSectionDraft(draft: TrackDraft): TrackDraft {
  return {
    ...draft,
    sections: [
      ...draft.sections,
      { name: '', lengthText: '4', blocks: [], extra: {} },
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
    blocks: [...section.blocks],
    extra: { ...section.extra },
  };
  return {
    ...draft,
    sections: [...draft.sections.slice(0, index + 1), copy, ...draft.sections.slice(index + 1)],
  };
}

export function moveSection(draft: TrackDraft, index: number, direction: -1 | 1): TrackDraft {
  const target = index + direction;
  if (target < 0 || target >= draft.sections.length) {
    return draft;
  }
  const sections = [...draft.sections];
  [sections[index], sections[target]] = [sections[target], sections[index]];
  return { ...draft, sections };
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
