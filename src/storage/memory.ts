import {
  blockFileName,
  parseBlock,
  parseBlockIdFromFileName,
  serializeBlock,
  validateBlockForSave,
  type Block,
} from '../domain/block';
import {
  parseTrack,
  parseTrackIdFromFileName,
  serializeTrack,
  trackFileName,
  validateTrackForSave,
  type Track,
} from '../domain/track';
import {
  WorkspaceConflictError,
  type TrackListing,
  type Workspace,
  type WorkspaceIssue,
  type WorkspaceListing,
} from './workspace';

export class MemoryWorkspace implements Workspace {
  readonly name: string;
  private readonly files = new Map<string, string>();

  constructor(name = 'Pamięć', initialFiles: Record<string, string> = {}) {
    this.name = name;
    for (const [fileName, source] of Object.entries(initialFiles)) {
      this.files.set(fileName, source);
    }
  }

  async listBlocks(): Promise<WorkspaceListing> {
    const blocks: Block[] = [];
    const issues: WorkspaceIssue[] = [];
    const sortedEntries = [...this.files.entries()].sort(([a], [b]) => a.localeCompare(b));
    for (const [fileName, source] of sortedEntries) {
      if (!parseBlockIdFromFileName(fileName)) {
        continue;
      }
      try {
        blocks.push(parseBlock(source));
      } catch (error) {
        issues.push({ fileName, message: error instanceof Error ? error.message : String(error) });
      }
    }
    return { blocks, issues };
  }

  async writeBlock(block: Block, previousId?: string): Promise<void> {
    const errors = validateBlockForSave(block);
    if (errors.length) {
      throw new Error(errors.join(' '));
    }
    const fileName = blockFileName(block.id);
    if (block.id !== previousId && this.files.has(fileName)) {
      throw new WorkspaceConflictError(`Blok o id "${block.id}" już istnieje.`);
    }
    this.files.set(fileName, serializeBlock(block));
    if (previousId && previousId !== block.id) {
      this.files.delete(blockFileName(previousId));
    }
  }

  async deleteBlock(id: string): Promise<void> {
    this.files.delete(blockFileName(id));
  }

  async listTracks(): Promise<TrackListing> {
    const tracks: Track[] = [];
    const issues: WorkspaceIssue[] = [];
    const sortedEntries = [...this.files.entries()].sort(([a], [b]) => a.localeCompare(b));
    for (const [fileName, source] of sortedEntries) {
      if (!parseTrackIdFromFileName(fileName)) {
        continue;
      }
      try {
        tracks.push(parseTrack(source));
      } catch (error) {
        issues.push({ fileName, message: error instanceof Error ? error.message : String(error) });
      }
    }
    return { tracks, issues };
  }

  async writeTrack(track: Track, previousId?: string): Promise<void> {
    const errors = validateTrackForSave(track);
    if (errors.length) {
      throw new Error(errors.join(' '));
    }
    const fileName = trackFileName(track.id);
    if (track.id !== previousId && this.files.has(fileName)) {
      throw new WorkspaceConflictError(`Track o id "${track.id}" już istnieje.`);
    }
    this.files.set(fileName, serializeTrack(track));
    if (previousId && previousId !== track.id) {
      this.files.delete(trackFileName(previousId));
    }
  }

  async deleteTrack(id: string): Promise<void> {
    this.files.delete(trackFileName(id));
  }

  getFile(id: string): string | undefined {
    return this.files.get(blockFileName(id));
  }

  getTrackFile(id: string): string | undefined {
    return this.files.get(trackFileName(id));
  }

  getFileNames(): string[] {
    return [...this.files.keys()].sort();
  }

  setRawFile(fileName: string, source: string): void {
    this.files.set(fileName, source);
  }
}
