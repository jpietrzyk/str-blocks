import type { Block } from '../domain/block';

export interface BlockDraft {
  block: Block;
  originalId: string | null;
  tagsText: string;
  bpmText: string;
}

export function draftFromBlock(block: Block, originalId: string | null = block.id): BlockDraft {
  return {
    block: { ...block, tags: [...block.tags], extra: { ...block.extra } },
    originalId,
    tagsText: block.tags.join(', '),
    bpmText: block.bpmHint !== undefined ? String(block.bpmHint) : '',
  };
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
  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }
  return Number(trimmed.replace(',', '.'));
}

export function buildDraftBlock(draft: BlockDraft): Block {
  return {
    ...draft.block,
    tags: parseTagInput(draft.tagsText),
    bpmHint: parseBpmInput(draft.bpmText),
  };
}

export function draftSignature(draft: BlockDraft): string {
  const { block } = draft;
  return JSON.stringify({
    id: block.id,
    name: block.name,
    role: block.role ?? '',
    tagsText: draft.tagsText,
    bpmText: draft.bpmText,
    notes: block.notes ?? '',
    code: block.code,
    extra: block.extra,
  });
}
