import { describe, expect, it } from 'vitest';
import { createBlockTemplate } from '../domain/block';
import { MemoryWorkspace } from './memory';
import { WorkspaceConflictError } from './workspace';

describe('MemoryWorkspace', () => {
  it('zwraca bloki i raportuje problemy z plikami', async () => {
    const workspace = new MemoryWorkspace('test', {
      'good.strudel.md': '---\nid: good\nname: Dobry\n---\n```js\nnote("c3")\n```\n',
      'broken.strudel.md': '# to nie jest blok',
      'not-a-block.txt': 'ignore',
    });

    const listing = await workspace.listBlocks();

    expect(listing.blocks.map((block) => block.id)).toEqual(['good']);
    expect(listing.issues).toHaveLength(1);
    expect(listing.issues[0].fileName).toBe('broken.strudel.md');
  });

  it('zapisuje blok w formacie .strudel.md', async () => {
    const workspace = new MemoryWorkspace();
    const block = createBlockTemplate('Nowy Beat', 'Nowy Beat');

    await workspace.writeBlock(block);

    expect(workspace.getFileNames()).toEqual(['nowy-beat.strudel.md']);
    expect(workspace.getFile('nowy-beat')).toContain('id: nowy-beat');
    expect((await workspace.listBlocks()).blocks[0]).toEqual(block);
  });

  it('zmienia nazwę pliku przy zmianie id', async () => {
    const workspace = new MemoryWorkspace();
    const block = createBlockTemplate('stary', 'Stary');
    await workspace.writeBlock(block);

    await workspace.writeBlock({ ...block, id: 'nowy' }, 'stary');

    expect(workspace.getFileNames()).toEqual(['nowy.strudel.md']);
  });

  it('odrzuca konflikt id', async () => {
    const workspace = new MemoryWorkspace();
    await workspace.writeBlock(createBlockTemplate('beat', 'Beat'));
    await expect(workspace.writeBlock(createBlockTemplate('beat', 'Inny'))).rejects.toBeInstanceOf(
      WorkspaceConflictError,
    );
  });

  it('pozwala nadpisać ten sam blok', async () => {
    const workspace = new MemoryWorkspace();
    const block = createBlockTemplate('beat', 'Beat');
    await workspace.writeBlock(block);
    await workspace.writeBlock({ ...block, name: 'Beat 2' }, 'beat');

    const listing = await workspace.listBlocks();
    expect(listing.blocks[0].name).toBe('Beat 2');
  });

  it('usuwa blok', async () => {
    const workspace = new MemoryWorkspace();
    await workspace.writeBlock(createBlockTemplate('beat', 'Beat'));
    await workspace.deleteBlock('beat');
    expect((await workspace.listBlocks()).blocks).toEqual([]);
  });

  it('waliduje blok przed zapisem', async () => {
    const workspace = new MemoryWorkspace();
    await expect(workspace.writeBlock({ ...createBlockTemplate('beat', 'Beat'), name: ' ' })).rejects.toThrow(
      /Nazwa/,
    );
  });
});
