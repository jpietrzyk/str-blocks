import { describe, expect, it } from 'vitest';
import { createBlockTemplate } from '../domain/block';
import { createTrackTemplate, serializeTrack } from '../domain/track';
import { FsWorkspace } from './fsAccess';
import { WorkspaceAccessError, WorkspaceConflictError } from './workspace';

function domError(name: string): { name: string; message: string } {
  return { name, message: name };
}

class FakeFile {
  readonly kind = 'file';
  content = '';

  constructor(readonly name: string) {}

  async getFile() {
    return { text: async () => this.content };
  }

  async createWritable() {
    const chunks: string[] = [];
    return {
      write: async (data: string) => {
        chunks.push(data);
      },
      close: async () => {
        this.content = chunks.join('');
      },
    };
  }
}

class FakeDir {
  readonly kind = 'directory';
  permission: PermissionState = 'granted';
  readonly dirs = new Map<string, FakeDir>();
  readonly files = new Map<string, FakeFile>();

  constructor(readonly name = 'root') {}

  async queryPermission() {
    return this.permission;
  }

  async requestPermission() {
    this.permission = 'granted';
    return this.permission;
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    let dir = this.dirs.get(name);
    if (!dir) {
      if (!options?.create) {
        throw domError('NotFoundError');
      }
      dir = new FakeDir(name);
      this.dirs.set(name, dir);
    }
    return dir;
  }

  async getFileHandle(name: string, options?: { create?: boolean }) {
    let file = this.files.get(name);
    if (!file) {
      if (!options?.create) {
        throw domError('NotFoundError');
      }
      file = new FakeFile(name);
      this.files.set(name, file);
    }
    return file;
  }

  async removeEntry(name: string) {
    if (!this.files.delete(name) && !this.dirs.delete(name)) {
      throw domError('NotFoundError');
    }
  }

  async *values() {
    yield* this.files.values();
    yield* this.dirs.values();
  }
}

function asHandle(dir: FakeDir): FileSystemDirectoryHandle {
  return dir as unknown as FileSystemDirectoryHandle;
}

function source(id: string, name: string) {
  return `---\nid: ${id}\nname: ${name}\n---\n\n\`\`\`js\nnote("c3")\n\`\`\`\n`;
}

describe('FsWorkspace', () => {
  it('zwraca puste listowanie, gdy nie ma jeszcze katalogu blocks', async () => {
    const root = new FakeDir('repo');
    const workspace = new FsWorkspace(asHandle(root));

    expect(await workspace.listBlocks()).toEqual({ blocks: [], issues: [] });
  });

  it('listuje pliki .strudel.md i raportuje błędne pliki', async () => {
    const root = new FakeDir('repo');
    const blocksDir = new FakeDir('blocks');
    blocksDir.files.set('good.strudel.md', Object.assign(new FakeFile('good.strudel.md'), { content: source('good', 'Dobry') }));
    blocksDir.files.set('broken.strudel.md', Object.assign(new FakeFile('broken.strudel.md'), { content: 'brak frontmattera' }));
    blocksDir.files.set('notes.txt', Object.assign(new FakeFile('notes.txt'), { content: 'ignorowane' }));
    root.dirs.set('blocks', blocksDir);

    const workspace = new FsWorkspace(asHandle(root));
    const listing = await workspace.listBlocks();

    expect(listing.blocks.map((block) => block.id)).toEqual(['good']);
    expect(listing.issues).toEqual([{ fileName: 'broken.strudel.md', message: expect.stringContaining('frontmattera') }]);
  });

  it('zapisuje blok, tworząc katalog blocks', async () => {
    const root = new FakeDir('repo');
    const workspace = new FsWorkspace(asHandle(root));

    await workspace.writeBlock(createBlockTemplate('beat', 'Beat'));

    const saved = root.dirs.get('blocks')?.files.get('beat.strudel.md');
    expect(saved?.content).toContain('id: beat');
    expect(saved?.content).toContain('```js');
  });

  it('wykrywa konflikt id i pozwala nadpisać własny blok', async () => {
    const root = new FakeDir('repo');
    const workspace = new FsWorkspace(asHandle(root));
    const block = createBlockTemplate('beat', 'Beat');
    await workspace.writeBlock(block);

    await expect(workspace.writeBlock(createBlockTemplate('beat', 'Inny'))).rejects.toBeInstanceOf(
      WorkspaceConflictError,
    );
    await expect(workspace.writeBlock({ ...block, name: 'Beat 2' }, 'beat')).resolves.toBeUndefined();
  });

  it('zmienia nazwę pliku przy zmianie id', async () => {
    const root = new FakeDir('repo');
    const workspace = new FsWorkspace(asHandle(root));
    const block = createBlockTemplate('stary', 'Stary');
    await workspace.writeBlock(block);

    await workspace.writeBlock({ ...block, id: 'nowy' }, 'stary');

    const names = [...(root.dirs.get('blocks')?.files.keys() ?? [])];
    expect(names).toEqual(['nowy.strudel.md']);
  });

  it('usuwa blok i ignoruje brakujący plik lub katalog', async () => {
    const root = new FakeDir('repo');
    const workspace = new FsWorkspace(asHandle(root));

    await expect(workspace.deleteBlock('brak')).resolves.toBeUndefined();

    await workspace.writeBlock(createBlockTemplate('beat', 'Beat'));
    await workspace.deleteBlock('beat');
    expect(root.dirs.get('blocks')?.files.size).toBe(0);
  });

  it('wymaga uprawnień do odczytu i pozwala je odzyskać', async () => {
    const root = new FakeDir('repo');
    root.permission = 'prompt';
    const workspace = new FsWorkspace(asHandle(root));

    await expect(workspace.listBlocks()).rejects.toBeInstanceOf(WorkspaceAccessError);
    expect(await workspace.requestAccess()).toBe(true);
    await expect(workspace.listBlocks()).resolves.toEqual({ blocks: [], issues: [] });
  });

  it('zapisuje tracki w katalogu tracks i zmienia nazwę pliku przy zmianie id', async () => {
    const root = new FakeDir('repo');
    const workspace = new FsWorkspace(asHandle(root));
    const track = {
      ...createTrackTemplate('set', 'Set'),
      sections: [{ name: 'Intro', start: 0, length: 4, offset: 0, overrides: {}, blocks: [{ id: 'beat', offset: 0, overrides: {}, extra: {} }], extra: {} }],
    };

    await workspace.writeTrack(track);
    expect(root.dirs.get('tracks')?.files.get('set.track.yaml')?.content).toBe(serializeTrack(track));
    expect((await workspace.listTracks()).tracks).toEqual([track]);

    await workspace.writeTrack({ ...track, id: 'set-2' }, 'set');
    expect([...(root.dirs.get('tracks')?.files.keys() ?? [])]).toEqual(['set-2.track.yaml']);
    await expect(workspace.writeTrack({ ...track, id: 'set-2', name: 'Inny' })).rejects.toBeInstanceOf(
      WorkspaceConflictError,
    );

    await workspace.deleteTrack('set-2');
    expect(root.dirs.get('tracks')?.files.size).toBe(0);
    expect(await workspace.listTracks()).toEqual({ tracks: [], issues: [] });
  });

  it('raportuje błędne pliki w katalogu tracks', async () => {
    const root = new FakeDir('repo');
    const tracksDir = new FakeDir('tracks');
    tracksDir.files.set('broken.track.yaml', Object.assign(new FakeFile('broken.track.yaml'), { content: 'zepsuty' }));
    tracksDir.files.set('notes.txt', Object.assign(new FakeFile('notes.txt'), { content: 'ignorowane' }));
    root.dirs.set('tracks', tracksDir);

    const workspace = new FsWorkspace(asHandle(root));
    const listing = await workspace.listTracks();

    expect(listing.tracks).toEqual([]);
    expect(listing.issues).toEqual([{ fileName: 'broken.track.yaml', message: expect.any(String) }]);
  });
});
