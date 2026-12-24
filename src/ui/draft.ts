import { slugify, type Block } from '../domain/block';
import { bpmToCpm, cpmToBpm, formatTempo, isValidTempo } from '../domain/tempo';

export const DEFAULT_BLOCK_ID = 'nowy-blok';

export interface BlockDraft {
  block: Block;
  originalId: string | null;
  tagsText: string;
  bpmText: string;
  cpmText: string;
  bpmOverridden: boolean;
  idAuto?: boolean;
}

export function suggestBlockId(name: string): string {
  return slugify(name, DEFAULT_BLOCK_ID);
}

export function updateBlockName(draft: BlockDraft, name: string): BlockDraft {
  const block = { ...draft.block, name };
  if (draft.idAuto) {
    block.id = suggestBlockId(name);
  }
  return { ...draft, block };
}

export function updateBlockId(draft: BlockDraft, id: string): BlockDraft {
  return { ...draft, idAuto: false, block: { ...draft.block, id } };
}

export function applyBlockIdFromName(draft: BlockDraft): BlockDraft {
  return {
    ...draft,
    idAuto: true,
    block: { ...draft.block, id: suggestBlockId(draft.block.name) },
  };
}

export function draftFromBlock(block: Block, originalId: string | null = block.id): BlockDraft {
  const cpm = isValidTempo(block.cpm)
    ? block.cpm
    : isValidTempo(block.bpmHint)
      ? bpmToCpm(block.bpmHint)
      : undefined;
  const bpmOverridden = block.bpmHint !== undefined;
  const bpmText = bpmOverridden
    ? formatTempo(block.bpmHint as number)
    : cpm !== undefined
      ? formatTempo(cpmToBpm(cpm))
      : '';
  return {
    block: { ...block, tags: [...block.tags], extra: { ...block.extra } },
    originalId,
    tagsText: block.tags.join(', '),
    bpmText,
    cpmText: cpm !== undefined ? formatTempo(cpm) : '',
    bpmOverridden,
    idAuto: originalId === null,
  };
}

export function parseTempoInput(text: string): number | undefined {
  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }
  return Number(trimmed.replace(',', '.'));
}

export function parseTagInput(text: string): string[] {
  return [
    ...new Set(
      text
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ];
}

export function parseBpmInput(text: string): number | undefined {
  return parseTempoInput(text);
}

export function parseCpmInput(text: string): number | undefined {
  return parseTempoInput(text);
}

export function updateCpmText(draft: BlockDraft, cpmText: string): BlockDraft {
  const next: BlockDraft = { ...draft, cpmText };
  if (draft.bpmOverridden) {
    return next;
  }
  const cpm = parseCpmInput(cpmText);
  return {
    ...next,
    bpmText: isValidTempo(cpm) ? formatTempo(cpmToBpm(cpm)) : '',
  };
}

export function updateBpmText(draft: BlockDraft, bpmText: string): BlockDraft {
  return { ...draft, bpmText, bpmOverridden: true };
}

export function resetBpmOverride(draft: BlockDraft): BlockDraft {
  const cpm = parseCpmInput(draft.cpmText);
  return {
    ...draft,
    bpmOverridden: false,
    bpmText: isValidTempo(cpm) ? formatTempo(cpmToBpm(cpm)) : '',
  };
}

export function buildDraftBlock(draft: BlockDraft): Block {
  return {
    ...draft.block,
    tags: parseTagInput(draft.tagsText),
    cpm: parseCpmInput(draft.cpmText),
    bpmHint: draft.bpmOverridden ? parseBpmInput(draft.bpmText) : undefined,
  };
}

export function draftSignature(draft: BlockDraft): string {
  const { block } = draft;
  return JSON.stringify({
    id: block.id,
    name: block.name,
    role: block.role ?? '',
    tagsText: draft.tagsText,
    cpmText: draft.cpmText,
    bpmText: draft.bpmText,
    bpmOverridden: draft.bpmOverridden,
    notes: block.notes ?? '',
    code: block.code,
    extra: block.extra,
  });
}
