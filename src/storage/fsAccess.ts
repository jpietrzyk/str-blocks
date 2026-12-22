import { del, get, set } from 'idb-keyval';
import {
  blockFileName,
  parseBlock,
  parseBlockIdFromFileName,
  serializeBlock,
  validateBlockForSave,
  type Block,
} from '../domain/block';
import { errorMessage, errorName } from '../utils/errors';
import {
  WorkspaceAccessError,
  WorkspaceConflictError,
  type Workspace,
  type WorkspaceIssue,
  type WorkspaceListing,
} from './workspace';

const HANDLE_KEY = 'str-blocks:workspace-handle';
const BLOCKS_DIR = 'blocks';

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export async function pickWorkspace(): Promise<FsWorkspace> {
  if (!isFileSystemAccessSupported()) {
    throw new WorkspaceAccessError(
      'Ta przeglądarka nie obsługuje File System Access API. Użyj Chromium (Chrome, Edge, Opera).',
    );
  }
  const handle = await window.showDirectoryPicker({ id: 'str-blocks', mode: 'readwrite' });
  await set(HANDLE_KEY, handle);
  return new FsWorkspace(handle);
}

export async function loadRememberedWorkspace(): Promise<FsWorkspace | null> {
  const handle = (await get(HANDLE_KEY)) as FileSystemDirectoryHandle | undefined;
  return handle ? new FsWorkspace(handle) : null;
}

export async function forgetRememberedWorkspace(): Promise<void> {
  await del(HANDLE_KEY);
}

export class FsWorkspace implements Workspace {
  readonly name: string;

  constructor(private readonly root: FileSystemDirectoryHandle) {
    this.name = root.name;
  }

  async requestAccess(): Promise<boolean> {
    const descriptor = { mode: 'readwrite' as const };
    if ((await this.root.queryPermission(descriptor)) === 'granted') {
      return true;
    }
    return (await this.root.requestPermission(descriptor)) === 'granted';
  }

  async listBlocks(): Promise<WorkspaceListing> {
    await this.ensureAccess(false);
    const dir = await this.getBlocksDir(false);
    if (!dir) {
      return { blocks: [], issues: [] };
    }
    const blocks: Block[] = [];
    const issues: WorkspaceIssue[] = [];
    for await (const entry of dir.values()) {
      if (entry.kind !== 'file' || !parseBlockIdFromFileName(entry.name)) {
        continue;
      }
      try {
        const file = await (entry as FileSystemFileHandle).getFile();
        blocks.push(parseBlock(await file.text()));
      } catch (error) {
        issues.push({ fileName: entry.name, message: errorMessage(error) });
      }
    }
    return { blocks, issues };
  }

  async writeBlock(block: Block, previousId?: string): Promise<void> {
    const errors = validateBlockForSave(block);
    if (errors.length) {
      throw new Error(errors.join(' '));
    }
    await this.ensureAccess(true);
    const dir = await this.getBlocksDir(true);
    const fileName = blockFileName(block.id);
    if (block.id !== previousId && (await fileExists(dir, fileName))) {
      throw new WorkspaceConflictError(`Blok o id "${block.id}" już istnieje.`);
    }
    const fileHandle = await dir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(serializeBlock(block));
      await writable.close();
    } catch (error) {
      try {
        await writable.abort();
      } catch {
        // ignore abort errors, report the original failure
      }
      throw error;
    }
    if (previousId && previousId !== block.id) {
      await removeIfExists(dir, blockFileName(previousId));
    }
  }

  async deleteBlock(id: string): Promise<void> {
    await this.ensureAccess(true);
    const dir = await this.getBlocksDir(false);
    if (!dir) {
      return;
    }
    await removeIfExists(dir, blockFileName(id));
  }

  private async ensureAccess(interactive: boolean): Promise<void> {
    const descriptor = { mode: 'readwrite' as const };
    let state = await this.root.queryPermission(descriptor);
    if (state !== 'granted' && interactive) {
      state = await this.root.requestPermission(descriptor);
    }
    if (state !== 'granted') {
      throw new WorkspaceAccessError(`Brak dostępu do folderu "${this.name}".`);
    }
  }

  private async getBlocksDir(create: true): Promise<FileSystemDirectoryHandle>;
  private async getBlocksDir(create: false): Promise<FileSystemDirectoryHandle | null>;
  private async getBlocksDir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
    try {
      return await this.root.getDirectoryHandle(BLOCKS_DIR, { create });
    } catch (error) {
      if (!create && errorName(error) === 'NotFoundError') {
        return null;
      }
      throw error;
    }
  }
}

async function fileExists(dir: FileSystemDirectoryHandle, fileName: string): Promise<boolean> {
  try {
    await dir.getFileHandle(fileName);
    return true;
  } catch (error) {
    if (errorName(error) === 'NotFoundError') {
      return false;
    }
    throw error;
  }
}

async function removeIfExists(dir: FileSystemDirectoryHandle, fileName: string): Promise<void> {
  try {
    await dir.removeEntry(fileName);
  } catch (error) {
    if (errorName(error) !== 'NotFoundError') {
      throw error;
    }
  }
}
