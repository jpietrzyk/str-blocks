import type { Block } from '../domain/block';

export function sortBlocks(blocks: Block[]): Block[] {
  return [...blocks].sort(
    (a, b) => a.name.localeCompare(b.name, 'pl', { sensitivity: 'base' }) || a.id.localeCompare(b.id),
  );
}

export function filterBlocks(blocks: Block[], query: string, activeTag: string | null): Block[] {
  const needle = query.trim().toLowerCase();
  return sortBlocks(blocks).filter((block) => {
    if (activeTag && !block.tags.includes(activeTag)) {
      return false;
    }
    if (!needle) {
      return true;
    }
    const haystack = [block.name, block.id, block.role ?? '', block.tags.join(' '), block.code]
      .join('\n')
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function collectTags(blocks: Block[]): string[] {
  const tags = new Set<string>();
  for (const block of blocks) {
    for (const tag of block.tags) {
      tags.add(tag);
    }
  }
  return [...tags].sort((a, b) => a.localeCompare(b, 'pl', { sensitivity: 'base' }));
}
