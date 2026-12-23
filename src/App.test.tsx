import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { MemoryWorkspace } from './storage/memory';

const engineMocks = vi.hoisted(() => ({
  preload: vi.fn(async () => undefined),
  play: vi.fn(),
  stop: vi.fn(),
}));

interface FakeRemembered {
  name: string;
  requestAccess: () => Promise<boolean>;
}

const fsMocks = vi.hoisted(() => ({
  supported: true,
  remembered: null as FakeRemembered | null,
  pickWorkspace: vi.fn(),
}));

vi.mock('./audio/engine', () => ({
  AudioEngine: class {
    preload = engineMocks.preload;
    play = engineMocks.play;
    stop = engineMocks.stop;
  },
}));

vi.mock('./storage/fsAccess', () => ({
  isFileSystemAccessSupported: () => fsMocks.supported,
  loadRememberedWorkspace: async () => fsMocks.remembered,
  pickWorkspace: () => fsMocks.pickWorkspace(),
}));

function makeSource(id: string, name: string, code = 'note("c3")') {
  return `---\nid: ${id}\nname: ${name}\n---\n\n\`\`\`js\n${code}\n\`\`\`\n`;
}

async function openWith(workspace: MemoryWorkspace, user: ReturnType<typeof userEvent.setup>) {
  fsMocks.pickWorkspace.mockResolvedValue(workspace);
  render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Wybierz folder' }));
}

beforeEach(() => {
  fsMocks.supported = true;
  fsMocks.remembered = null;
  fsMocks.pickWorkspace.mockReset();
  engineMocks.play.mockReset();
  engineMocks.play.mockResolvedValue({ ok: true });
  engineMocks.stop.mockReset();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('App', () => {
  it('pokazuje landing i otwiera wybrany folder', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', { 'bas.strudel.md': makeSource('bas', 'Bas') });

    await openWith(workspace, user);

    const list = screen.getByRole('list');
    expect(await within(list).findByText('Bas')).toBeInTheDocument();
    expect(await screen.findByLabelText('Nazwa')).toHaveValue('Bas');
    expect(screen.getByLabelText('Id (nazwa pliku)')).toHaveValue('bas');
  });

  it('wznawia ostatni folder po potwierdzeniu dostępu', async () => {
    const user = userEvent.setup();
    const workspace = Object.assign(new MemoryWorkspace('repo'), { requestAccess: vi.fn(async () => true) });
    workspace.setRawFile('a.strudel.md', makeSource('a', 'A'));
    fsMocks.remembered = workspace;

    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Otwórz folder: repo' }));

    expect(workspace.requestAccess).toHaveBeenCalledTimes(1);
    expect(await within(screen.getByRole('list')).findByText('A')).toBeInTheDocument();
  });

  it('tworzy nowy blok, zapisuje go i odtwarza', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo');
    await openWith(workspace, user);

    await user.click(await screen.findByRole('button', { name: '+ Nowy blok' }));
    const nameInput = await screen.findByLabelText('Nazwa');
    expect(nameInput).toHaveValue('Nowy blok');
    await user.clear(nameInput);
    await user.type(nameInput, 'Nowy Beat');
    const idInput = screen.getByLabelText('Id (nazwa pliku)');
    await user.clear(idInput);
    await user.type(idInput, 'nowy-beat');
    await user.type(screen.getByLabelText('BPM'), '120');
    await user.type(screen.getByLabelText('Tagi (oddzielone przecinkami)'), 'acid, loop');

    await user.click(screen.getByRole('button', { name: 'Zapisz' }));

    await waitFor(() => expect(workspace.getFile('nowy-beat')).toContain('id: nowy-beat'));
    const saved = workspace.getFile('nowy-beat')!;
    expect(saved).toContain('name: Nowy Beat');
    expect(saved).toContain('bpm_hint: 120');
    expect(saved).toContain('acid');
    expect(await screen.findByText('Zapisano')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '▶ Zagraj' }));

    await waitFor(() =>
      expect(engineMocks.play).toHaveBeenCalledWith(
        'note("c3 e3 g3")\n  .s("sawtooth")\n  .lpf(800)',
        { cpm: 30 },
      ),
    );
    expect(await screen.findByText(/Gra:/)).toBeInTheDocument();
  });

  it('używa CPM jako tempa odtwarzania i pozwala nadpisać BPM z konwersji', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', { 'bas.strudel.md': makeSource('bas', 'Bas') });
    await openWith(workspace, user);

    await user.type(await screen.findByLabelText('CPM'), '32');
    const bpmInput = screen.getByLabelText('BPM');
    expect(bpmInput).toHaveValue('128');

    await user.clear(bpmInput);
    await user.type(bpmInput, '130');
    await user.click(screen.getByRole('button', { name: 'Zapisz' }));

    await waitFor(() => expect(workspace.getFile('bas')).toContain('cpm: 32'));
    const saved = workspace.getFile('bas')!;
    expect(saved).toContain('bpm_hint: 130');

    await user.click(screen.getByRole('button', { name: '▶ Zagraj' }));
    await waitFor(() => expect(engineMocks.play).toHaveBeenCalledWith('note("c3")', { cpm: 32 }));

    await user.click(screen.getByRole('button', { name: 'Przywróć z CPM' }));
    expect(bpmInput).toHaveValue('128');
  });

  it('waliduje dane przed zapisem i pokazuje błąd odtwarzania', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', { 'bas.strudel.md': makeSource('bas', 'Bas') });
    await openWith(workspace, user);

    const nameInput = await screen.findByLabelText('Nazwa');
    await user.clear(nameInput);
    await user.click(screen.getByRole('button', { name: 'Zapisz' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Nazwa nie może być pusta.');
    expect(workspace.getFile('bas')).toContain('name: Bas');

    await user.click(screen.getByRole('button', { name: 'Porzuć zmiany' }));
    expect(screen.getByLabelText('Nazwa')).toHaveValue('Bas');

    engineMocks.play.mockResolvedValue({ ok: false, error: 'Unexpected token' });
    await user.click(screen.getByRole('button', { name: '▶ Zagraj' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Błąd odtwarzania: Unexpected token');
  });

  it('filtruje listę i usuwa blok', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'lead.strudel.md': makeSource('lead', 'Lead'),
    });
    await openWith(workspace, user);

    const list = screen.getByRole('list');
    expect(await within(list).findByText('Bas')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Szukaj bloków'), 'lead');
    expect(within(list).queryByText('Bas')).not.toBeInTheDocument();
    expect(within(list).getByText('Lead')).toBeInTheDocument();

    await user.click(within(list).getByText('Lead'));
    await user.click(screen.getByRole('button', { name: 'Usuń' }));

    await waitFor(() => expect(workspace.getFileNames()).toEqual(['bas.strudel.md']));
    expect(window.confirm).toHaveBeenCalled();
  });

  it('pokazuje komunikat przy braku wsparcia przeglądarki', async () => {
    fsMocks.supported = false;
    render(<App />);

    expect(await screen.findByRole('alert')).toHaveTextContent('File System Access API');
    expect(screen.getByRole('button', { name: 'Wybierz folder' })).toBeDisabled();
  });
});
