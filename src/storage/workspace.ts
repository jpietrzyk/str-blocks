import type { Block } from '../domain/block';
import type { Track } from '../domain/track';

export interface WorkspaceIssue {
  fileName: string;
  message: string;
}

export interface WorkspaceListing {
  blocks: Block[];
  issues: WorkspaceIssue[];
}

export interface TrackListing {
  tracks: Track[];
  issues: WorkspaceIssue[];
}

export interface Workspace {
  readonly name: string;
  listBlocks(): Promise<WorkspaceListing>;
  writeBlock(block: Block, previousId?: string): Promise<void>;
  deleteBlock(id: string): Promise<void>;
  listTracks(): Promise<TrackListing>;
  writeTrack(track: Track, previousId?: string): Promise<void>;
  deleteTrack(id: string): Promise<void>;
}

export class WorkspaceAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceAccessError';
  }
}

export class WorkspaceConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceConflictError';
  }
}
