import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { MemoryWorkspace } from './storage/memory';

const engineMocks = vi.hoisted(() => ({
  preload: vi.fn(async () => undefined),
  play: vi.fn(),
  playTrack: vi.fn(),
  seekTrack: vi.fn(),
  beginScrub: vi.fn(),
  updateScrub: vi.fn(),
  endScrub: vi.fn(),
  getTrackPosition: vi.fn(),
  stop: vi.fn(),
  updateTrackTransform: vi.fn(),
  clearBufferCache: vi.fn(),
  getSampleRate: vi.fn(() => 48000),
  updateTrackMix: vi.fn(() => ({ bufferInvalidated: false })),
  cancelExport: vi.fn(),
  exportTrackAudio: vi.fn(),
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
    playTrack = engineMocks.playTrack;
    seekTrack = engineMocks.seekTrack;
    beginScrub = engineMocks.beginScrub;
    updateScrub = engineMocks.updateScrub;
    endScrub = engineMocks.endScrub;
    getTrackPosition = engineMocks.getTrackPosition;
    stop = engineMocks.stop;
    updateTrackTransform = engineMocks.updateTrackTransform;
    clearBufferCache = engineMocks.clearBufferCache;
    getSampleRate = engineMocks.getSampleRate;
    updateTrackMix = engineMocks.updateTrackMix;
    cancelExport = engineMocks.cancelExport;
    exportTrackAudio = engineMocks.exportTrackAudio;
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

function stubTimelineCanvas(left = 100) {
  const canvas = document.querySelector('.timeline-canvas') as HTMLElement;
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    x: left,
    y: 0,
    left,
    top: 0,
    right: left + 480,
    bottom: 100,
    width: 480,
    height: 100,
    toJSON: () => ({}),
  });
  return canvas;
}

function trackSource(id = 'set-1', name = 'Set 1') {
  return [
    `id: ${id}`,
    `name: ${name}`,
    'cpm: 30',
    'sections:',
    '  - name: Bass',
    '    start: 0',
    '    length: 4',
    '    blocks:',
    '      - bas',
    '',
  ].join('\n');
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
  engineMocks.playTrack.mockReset();
  engineMocks.playTrack.mockResolvedValue({ ok: true });
  engineMocks.seekTrack.mockReset();
  engineMocks.seekTrack.mockResolvedValue({ ok: true });
  engineMocks.beginScrub.mockReset();
  engineMocks.beginScrub.mockResolvedValue({ ok: true });
  engineMocks.updateScrub.mockReset();
  engineMocks.endScrub.mockReset();
  engineMocks.getTrackPosition.mockReset();
  engineMocks.getTrackPosition.mockReturnValue(null);
  engineMocks.stop.mockReset();
  engineMocks.updateTrackTransform.mockReset();
  engineMocks.clearBufferCache.mockReset();
  engineMocks.getSampleRate.mockReset();
  engineMocks.getSampleRate.mockReturnValue(48000);
  engineMocks.updateTrackMix.mockReset();
  engineMocks.updateTrackMix.mockReturnValue({ bufferInvalidated: false });
  engineMocks.cancelExport.mockReset();
  engineMocks.exportTrackAudio.mockReset();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('App', () => {
  it('pokazuje landing i otwiera wybrany folder', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', { 'bas.strudel.md': makeSource('bas', 'Bas') });

    await openWith(workspace, user);

    const list = screen.getByRole('list');
    const blockName = await within(list).findByText('Bas');
    expect(blockName).toBeInTheDocument();
    expect(screen.queryByLabelText('Nazwa')).not.toBeInTheDocument();
    await user.click(blockName);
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

  it('proponuje id bloku z nazwy i nadpisuje je przyciskiem', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', { 'bas.strudel.md': makeSource('bas', 'Bas') });
    await openWith(workspace, user);

    await user.click(await screen.findByRole('button', { name: '+ Nowy blok' }));
    const nameInput = await screen.findByLabelText('Nazwa');
    const idInput = screen.getByLabelText('Id (nazwa pliku)');
    await user.clear(nameInput);
    await user.type(nameInput, 'Slow Dream Piano');
    expect(idInput).toHaveValue('slow-dream-piano');

    await user.clear(idInput);
    await user.type(idInput, 'moje-id');
    await user.type(nameInput, ' Remix');
    expect(idInput).toHaveValue('moje-id');

    await user.click(screen.getByRole('button', { name: 'Utwórz ID na podstawie nazwy' }));
    expect(idInput).toHaveValue('slow-dream-piano-remix');
  });

  it('używa CPM jako tempa odtwarzania i pozwala nadpisać BPM z konwersji', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', { 'bas.strudel.md': makeSource('bas', 'Bas') });
    await openWith(workspace, user);

    await user.click(await within(screen.getByRole('list')).findByText('Bas'));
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

    await user.click(await within(screen.getByRole('list')).findByText('Bas'));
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

  it('gra blok z karty bez otwierania edytora', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', { 'bas.strudel.md': makeSource('bas', 'Bas') });
    await openWith(workspace, user);

    await user.click(await screen.findByRole('button', { name: 'Zagraj Bas' }));

    await waitFor(() => expect(engineMocks.play).toHaveBeenCalledWith('note("c3")', { cpm: undefined }));
    expect(screen.queryByLabelText('Nazwa')).not.toBeInTheDocument();
  });

  it('zwija kartę bez utraty szkicu i pilnuje niezapisanych zmian przy przełączaniu', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'lead.strudel.md': makeSource('lead', 'Lead'),
    });
    await openWith(workspace, user);

    await user.click(await within(screen.getByRole('list')).findByText('Bas'));
    const nameInput = await screen.findByLabelText('Nazwa');
    await user.clear(nameInput);
    await user.type(nameInput, 'Bas X');

    await user.click(screen.getByRole('button', { name: 'Zwiń wszystko' }));
    expect(screen.queryByLabelText('Nazwa')).not.toBeInTheDocument();
    expect(await within(screen.getByRole('list')).findByText('Bas X')).toBeInTheDocument();
    expect(screen.getByText('Niezapisane zmiany')).toBeInTheDocument();

    await user.click(within(screen.getByRole('list')).getByText('Bas X'));
    expect(await screen.findByLabelText('Nazwa')).toHaveValue('Bas X');

    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await user.click(within(screen.getByRole('list')).getByText('Lead'));
    expect(screen.getByLabelText('Nazwa')).toHaveValue('Bas X');

    await user.click(within(screen.getByRole('list')).getByText('Lead'));
    expect(window.confirm).toHaveBeenCalled();
    expect(await screen.findByLabelText('Nazwa')).toHaveValue('Lead');
  });

  it('pokazuje ukryty brudny szkic przy filtrze i pozwala go pokazać', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'lead.strudel.md': makeSource('lead', 'Lead'),
    });
    await openWith(workspace, user);

    await user.click(await within(screen.getByRole('list')).findByText('Bas'));
    const nameInput = await screen.findByLabelText('Nazwa');
    await user.clear(nameInput);
    await user.type(nameInput, 'Bas X');

    await user.type(screen.getByLabelText('Szukaj bloków'), 'lead');
    expect(within(screen.getByRole('list')).queryByText('Bas X')).not.toBeInTheDocument();
    expect(await screen.findByText(/ukryty przez filtr/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Pokaż' }));
    expect(screen.getByLabelText('Szukaj bloków')).toHaveValue('');
    expect(await within(screen.getByRole('list')).findByText('Bas X')).toBeInTheDocument();
    expect(await screen.findByLabelText('Nazwa')).toHaveValue('Bas X');
  });

  it('pokazuje kod jako podgląd i otwiera edytor tylko w modalu', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', { 'bas.strudel.md': makeSource('bas', 'Bas') });
    await openWith(workspace, user);

    await user.click(await within(screen.getByRole('list')).findByText('Bas'));
    expect(screen.getByRole('button', { name: 'Edytuj kod bloku Bas' })).toBeInTheDocument();
    expect(document.querySelector('.code-editor')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Edytuj kod bloku Bas' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edycja kodu: Bas' });
    expect(dialog).toBeInTheDocument();
    expect(document.querySelector('.code-editor')).not.toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Zastosuj' })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Anuluj' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edytuj kod bloku Bas' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('pokazuje błąd walidacji w modalu i nie zamyka go', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', { 'bas.strudel.md': makeSource('bas', 'Bas') });
    await openWith(workspace, user);

    await user.click(await within(screen.getByRole('list')).findByText('Bas'));
    const nameInput = await screen.findByLabelText('Nazwa');
    await user.clear(nameInput);
    await user.click(screen.getByRole('button', { name: /Edytuj kod bloku/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Edycja kodu: bas' });

    await user.click(within(dialog).getByRole('button', { name: 'Zapisz blok' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Nazwa nie może być pusta.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(workspace.getFile('bas')).toContain('name: Bas');
  });

  it('zapisuje blok z modalu kodu i zamyka modal', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', { 'bas.strudel.md': makeSource('bas', 'Bas') });
    await openWith(workspace, user);

    await user.click(await within(screen.getByRole('list')).findByText('Bas'));
    await user.click(screen.getByRole('button', { name: 'Edytuj kod bloku Bas' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edycja kodu: Bas' });
    await user.click(within(dialog).getByRole('button', { name: 'Zastosuj' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edytuj kod bloku Bas' }));
    const secondDialog = await screen.findByRole('dialog', { name: 'Edycja kodu: Bas' });
    await user.click(within(secondDialog).getByRole('button', { name: 'Zapisz blok' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Zapisano')).toBeInTheDocument();
  });

  it('pokazuje komunikat przy braku wsparcia przeglądarki', async () => {
    fsMocks.supported = false;
    render(<App />);

    expect(await screen.findByRole('alert')).toHaveTextContent('File System Access API');
    expect(screen.getByRole('button', { name: 'Wybierz folder' })).toBeDisabled();
  });

  it('tworzy track z blokiem, zapisuje go i odtwarza arrangement', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', { 'bas.strudel.md': makeSource('bas', 'Bas') });
    await openWith(workspace, user);

    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await user.click(await screen.findByRole('button', { name: '+ Nowy track' }));
    const nameInput = await screen.findByLabelText('Nazwa');
    await user.clear(nameInput);
    await user.type(nameInput, 'Set 1');
    const idInput = screen.getByLabelText('Id (nazwa pliku)');
    await user.clear(idInput);
    await user.type(idInput, 'set-1');

    await user.click(screen.getByRole('checkbox', { name: /Bas/ }));
    await user.click(screen.getByRole('button', { name: 'Zapisz' }));

    await waitFor(() => expect(workspace.getTrackFile('set-1')).toContain('id: set-1'));
    const saved = workspace.getTrackFile('set-1')!;
    expect(saved).toContain('name: Set 1');
    expect(saved).toContain('cpm: 30');
    expect(saved).toContain('start: 0');
    expect(saved).toContain('- bas');
    expect(await screen.findByText('Zapisano')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '▶ Zagraj' }));
    await waitFor(() =>
      expect(engineMocks.playTrack).toHaveBeenCalledWith(
        {
          cpm: 30,
          blocks: [{ id: 'bas', name: 'Bas', code: 'note("c3")' }],
          clips: [
            {
              start: 0,
              length: 4,
              offset: 0,
              overrides: {},
              blocks: [{ id: 'bas', offset: 0, overrides: {} }],
            },
          ],
          totalLength: 4,
          mixer: { master: { gain: 1, extra: {} }, channels: {}, extra: {} },
        },
        { startCycle: 0 },
      ),
    );
    expect(await screen.findByText(/Gra:/)).toBeInTheDocument();
    expect(engineMocks.playTrack).toHaveBeenCalledTimes(1);
  });

  it('edytuje sekcje tracka, ostrzega o brakujących blokach i usuwa track', async () => {
    const user = userEvent.setup();
    const trackSource = [
      'id: set-1',
      'name: Set 1',
      'cpm: 30',
      'sections:',
      '  - name: Intro',
      '    length: 4',
      '    blocks:',
      '      - bas',
      '      - ghost',
      '',
    ].join('\n');
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource,
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));

    expect(await screen.findByText(/Brakujące bloki:/)).toHaveTextContent('ghost');

    await user.click(screen.getByRole('button', { name: '▶ Zagraj' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Brak bloku o id "ghost".');
    expect(engineMocks.playTrack).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Duplikuj' }));
    expect(screen.getByLabelText('Nazwa sekcji 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Usuń sekcję 2' }));
    expect(screen.queryByLabelText('Nazwa sekcji 2')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Usuń' }));
    await waitFor(() => expect(workspace.getTrackFile('set-1')).toBeUndefined());
    expect(window.confirm).toHaveBeenCalled();
  });
  it('edytuje start i koniec klipów na timeline, zapisuje je i odtwarza nakładanie', async () => {
    const user = userEvent.setup();
    const trackSource = [
      'id: set-1',
      'name: Set 1',
      'cpm: 30',
      'sections:',
      '  - name: Bass',
      '    start: 0',
      '    length: 4',
      '    blocks:',
      '      - bas',
      '  - name: Lead',
      '    start: 4',
      '    length: 4',
      '    blocks:',
      '      - bas',
      '',
    ].join('\n');
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource,
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));

    expect(await screen.findByRole('region', { name: 'Timeline' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Klip Bass (start 0, długość 4)' })).toHaveStyle({
      left: '0px',
      width: '160px',
    });

    const startInput = screen.getByLabelText('Start sekcji 2 (cykle)');
    await user.clear(startInput);
    await user.type(startInput, '2');
    expect(screen.getByRole('button', { name: 'Klip Lead (start 2, długość 4)' })).toHaveStyle({
      left: '80px',
      top: '54px',
    });

    const stopInput = screen.getByLabelText('Koniec sekcji 1 (cykle)');
    await user.clear(stopInput);
    await user.type(stopInput, '6');
    expect(screen.getByLabelText('Długość sekcji 1 (cykle)')).toHaveValue('6');
    expect(screen.getByText('2 sekcji · 6 cykli (takty 4/4)')).toBeInTheDocument();

    const leadClip = screen.getByRole('button', { name: 'Klip Lead (start 2, długość 4)' });
    await user.click(leadClip);
    expect(screen.getByRole('region', { name: 'Sekcja 2' })).toHaveAttribute('aria-current', 'true');

    await user.click(screen.getByRole('button', { name: '▶ Zagraj' }));
    await waitFor(() =>
      expect(engineMocks.playTrack).toHaveBeenCalledWith(
        {
          cpm: 30,
          blocks: [{ id: 'bas', name: 'Bas', code: 'note("c3")' }],
          clips: [
            {
              start: 0,
              length: 6,
              offset: 0,
              overrides: {},
              blocks: [{ id: 'bas', offset: 0, overrides: {} }],
            },
            {
              start: 2,
              length: 4,
              offset: 0,
              overrides: {},
              blocks: [{ id: 'bas', offset: 0, overrides: {} }],
            },
          ],
          totalLength: 6,
          mixer: { master: { gain: 1, extra: {} }, channels: {}, extra: {} },
        },
        { startCycle: 0 },
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Zapisz' }));
    await waitFor(() => {
      const saved = workspace.getTrackFile('set-1')!;
      expect(saved).toContain('start: 0');
      expect(saved).toContain('start: 2');
      expect(saved).toContain('length: 6');
    });
  });

  it('startuje track od wybranego cyklu, pokazuje pozycję i seekuje w trakcie gry', async () => {
    const user = userEvent.setup();
    const trackSource = [
      'id: set-1',
      'name: Set 1',
      'cpm: 30',
      'sections:',
      '  - name: Bass',
      '    start: 0',
      '    length: 4',
      '    blocks:',
      '      - bas',
      '  - name: Lead',
      '    start: 2',
      '    length: 2',
      '    blocks:',
      '      - bas',
      '',
    ].join('\n');
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource,
    });
    let trackPosition: { cycle: number; totalLength: number } | null = {
      cycle: 2.4,
      totalLength: 4,
    };
    engineMocks.getTrackPosition.mockImplementation(() => trackPosition);
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));

    const startInput = await screen.findByLabelText('Start / szukaj (cykl)');
    await user.clear(startInput);
    await user.type(startInput, '2');
    await user.click(screen.getByRole('button', { name: '▶ Zagraj' }));

    await waitFor(() =>
      expect(engineMocks.playTrack).toHaveBeenCalledWith(
        expect.objectContaining({ totalLength: 4 }),
        { startCycle: 2 },
      ),
    );
    expect(await screen.findByText(/Gra:/)).toBeInTheDocument();
    expect(screen.getByText('cykl 2.4 / 4')).toBeInTheDocument();

    const bass = screen.getByRole('button', { name: 'Klip Bass (start 0, długość 4)' });
    const lead = screen.getByRole('button', { name: 'Klip Lead (start 2, długość 2)' });
    await waitFor(() => expect(bass).toHaveAttribute('aria-current', 'true'));
    expect(lead).toHaveAttribute('aria-current', 'true');

    const seekInput = screen.getByLabelText('Start / szukaj (cykl)');
    await user.clear(seekInput);
    await user.type(seekInput, '3');
    await user.click(screen.getByRole('button', { name: 'Przejdź' }));
    await waitFor(() => expect(engineMocks.seekTrack).toHaveBeenCalledWith(3));

    trackPosition = { cycle: 3.2, totalLength: 4 };
    await waitFor(() => expect(screen.getByText('cykl 3.2 / 4')).toBeInTheDocument());
    expect(lead).toHaveAttribute('aria-current', 'true');

    trackPosition = { cycle: 0.5, totalLength: 4 };
    await waitFor(() => expect(lead).not.toHaveAttribute('aria-current'));
    expect(bass).toHaveAttribute('aria-current', 'true');
  });

  it('pokazuje Uruchamianie podczas seeku i wraca do gry po odpowiedzi', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource(),
    });
    let finishSeek: (result: { ok: boolean; error?: string }) => void = () => {};
    engineMocks.seekTrack.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSeek = resolve;
        }),
    );
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await user.click(await screen.findByRole('button', { name: '▶ Zagraj' }));
    await screen.findByText(/Gra:/);

    const seekInput = screen.getByLabelText('Start / szukaj (cykl)');
    await user.clear(seekInput);
    await user.type(seekInput, '3');
    await user.click(screen.getByRole('button', { name: 'Przejdź' }));

    expect(await screen.findByText('Uruchamianie...')).toBeInTheDocument();
    const playerBar = document.querySelector('.player-bar') as HTMLElement;
    expect(within(playerBar).getByRole('button', { name: '■ Stop' })).toBeEnabled();

    finishSeek({ ok: true });
    await waitFor(() => expect(screen.getByText(/Gra:/)).toBeInTheDocument());
    expect(screen.getByText('cykl 3 / 4')).toBeInTheDocument();
  });

  it('waliduje cykl startu i blokuje odtwarzanie przy błędnej wartości', async () => {
    const user = userEvent.setup();
    const trackSource = [
      'id: set-1',
      'name: Set 1',
      'cpm: 30',
      'sections:',
      '  - name: Bass',
      '    start: 0',
      '    length: 4',
      '    blocks:',
      '      - bas',
      '',
    ].join('\n');
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource,
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));

    const startInput = await screen.findByLabelText('Start / szukaj (cykl)');
    const playButton = screen.getByRole('button', { name: '▶ Zagraj' });
    await user.clear(startInput);
    await user.type(startInput, '9');
    expect(screen.getByText('Cykl startu musi być liczbą z zakresu 0–3.999999.')).toBeInTheDocument();
    expect(playButton).toBeDisabled();

    await user.clear(startInput);
    await user.type(startInput, '-1');
    expect(screen.getByText('Cykl startu musi być liczbą z zakresu 0–3.999999.')).toBeInTheDocument();
    expect(playButton).toBeDisabled();

    await user.clear(startInput);
    await user.type(startInput, '2');
    expect(screen.queryByText('Cykl startu musi być liczbą z zakresu 0–3.999999.')).not.toBeInTheDocument();
    expect(playButton).toBeEnabled();
    await user.click(playButton);
    await waitFor(() =>
      expect(engineMocks.playTrack).toHaveBeenCalledWith(expect.anything(), { startCycle: 2 }),
    );
  });

  it('zatrzymuje grę przy zmianie planu, ale nie przy zmianie nazwy tracka', async () => {
    const user = userEvent.setup();
    const trackSource = [
      'id: set-1',
      'name: Set 1',
      'cpm: 30',
      'sections:',
      '  - name: Bass',
      '    start: 0',
      '    length: 4',
      '    blocks:',
      '      - bas',
      '',
    ].join('\n');
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource,
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await user.click(await screen.findByRole('button', { name: '▶ Zagraj' }));
    expect(await screen.findByText(/Gra:/)).toBeInTheDocument();
    engineMocks.stop.mockClear();

    const nameInput = screen.getByLabelText('Nazwa');
    await user.clear(nameInput);
    await user.type(nameInput, 'Set 2');
    expect(engineMocks.stop).not.toHaveBeenCalled();
    expect(screen.getByText(/Gra:/)).toBeInTheDocument();

    const startInput = screen.getByLabelText('Start sekcji 1 (cykle)');
    await user.clear(startInput);
    await user.type(startInput, '1');
    await waitFor(() => expect(engineMocks.stop).toHaveBeenCalled());
    expect(screen.queryByText(/Gra:/)).not.toBeInTheDocument();
  });

  it('gra track z listy od cyklu 0', async () => {
    const user = userEvent.setup();
    const trackSource = [
      'id: set-1',
      'name: Set 1',
      'cpm: 30',
      'sections:',
      '  - name: Bass',
      '    start: 0',
      '    length: 4',
      '    blocks:',
      '      - bas',
      '',
    ].join('\n');
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource,
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await user.click(await screen.findByRole('button', { name: 'Zagraj Set 1' }));

    await waitFor(() =>
      expect(engineMocks.playTrack).toHaveBeenCalledWith(expect.anything(), { startCycle: 0 }),
    );
  });

  it('resetuje cykl startu po przejściu z nowego tracka do istniejącego', async () => {
    const user = userEvent.setup();
    const trackSource = [
      'id: set-1',
      'name: Set 1',
      'cpm: 30',
      'sections:',
      '  - name: Bass',
      '    start: 0',
      '    length: 4',
      '    blocks:',
      '      - bas',
      '',
    ].join('\n');
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource,
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await screen.findByRole('region', { name: 'Timeline' });
    await user.click(screen.getByRole('button', { name: '+ Nowy track' }));
    const startInput = screen.getByLabelText('Start / szukaj (cykl)');
    await user.clear(startInput);
    await user.type(startInput, '2');
    expect(startInput).toHaveValue('2');

    const list = screen.getByRole('list');
    await user.click(within(list).getByText('Set 1'));
    await waitFor(() =>
      expect(screen.getByLabelText('Start / szukaj (cykl)')).toHaveValue('0'),
    );
  });

  it('ponownie waliduje cykl startu po zwiększeniu długości timeline', async () => {
    const user = userEvent.setup();
    const trackSource = [
      'id: set-1',
      'name: Set 1',
      'cpm: 30',
      'sections:',
      '  - name: Bass',
      '    start: 0',
      '    length: 4',
      '    blocks:',
      '      - bas',
      '',
    ].join('\n');
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource,
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));

    const startInput = await screen.findByLabelText('Start / szukaj (cykl)');
    await user.clear(startInput);
    await user.type(startInput, '9');
    expect(screen.getByText('Cykl startu musi być liczbą z zakresu 0–3.999999.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '▶ Zagraj' })).toBeDisabled();

    const stopInput = screen.getByLabelText('Koniec sekcji 1 (cykle)');
    await user.clear(stopInput);
    await user.type(stopInput, '12');

    expect(screen.queryByText(/Cykl startu musi być/)).not.toBeInTheDocument();
    expect(startInput).toHaveValue('9');
    const playButton = screen.getByRole('button', { name: '▶ Zagraj' });
    expect(playButton).toBeEnabled();
    await user.click(playButton);
    await waitFor(() =>
      expect(engineMocks.playTrack).toHaveBeenCalledWith(
        expect.objectContaining({ totalLength: 12 }),
        { startCycle: 9 },
      ),
    );
  });

  it('zachowuje sesję po edycji id grającego nowego tracka', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await user.click(await screen.findByRole('button', { name: '+ Nowy track' }));
    await user.click(screen.getByRole('checkbox', { name: /Bas/ }));
    await user.click(screen.getByRole('button', { name: '▶ Zagraj' }));
    expect(await screen.findByText(/Gra:/)).toBeInTheDocument();
    engineMocks.stop.mockClear();

    const idInput = screen.getByLabelText('Id (nazwa pliku)');
    await user.clear(idInput);
    await user.type(idInput, 'nowy-beat');

    expect(engineMocks.stop).not.toHaveBeenCalled();
    expect(screen.getByText(/Gra:/)).toBeInTheDocument();
    const editor = screen.getByRole('region', { name: 'Edytor tracka' });
    expect(within(editor).getByText('Gra')).toBeInTheDocument();
    expect(within(editor).getByRole('button', { name: '■ Stop' })).toBeInTheDocument();
    expect(editor.querySelector('.timeline-playhead')).not.toBeNull();
  });

  it('scrubuje zatrzymany track i po zwolnieniu ustawia zaokrąglony cel startu', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource(),
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await screen.findByRole('region', { name: 'Timeline' });
    const canvas = stubTimelineCanvas(100);
    const handle = document.querySelector('.timeline-scrub-handle') as HTMLElement;

    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 100 });
    expect(engineMocks.beginScrub).toHaveBeenCalledWith(
      expect.objectContaining({
        cpm: 30,
        totalLength: 4,
        blocks: [{ id: 'bas', name: 'Bas', code: 'note("c3")' }],
      }),
      0,
    );
    expect(await screen.findByText(/Scratch:/)).toBeInTheDocument();

    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 196 });
    await waitFor(() => expect(engineMocks.updateScrub).toHaveBeenCalledWith(2.4));
    await waitFor(() => expect(screen.getByText('cykl 2.4 / 4')).toBeInTheDocument());

    fireEvent.pointerUp(canvas, { pointerId: 1, button: 0, clientX: 196 });
    expect(engineMocks.endScrub).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByLabelText('Start / szukaj (cykl)')).toHaveValue('2.4'),
    );
    expect(engineMocks.seekTrack).not.toHaveBeenCalled();
    expect(screen.getByText('Nic nie gra')).toBeInTheDocument();
  });

  it('scrub w trakcie gry wznawia odtwarzanie od zaokrąglonej pozycji', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource(),
    });
    engineMocks.getTrackPosition.mockReturnValue({ cycle: 1.4, totalLength: 4 });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await user.click(await screen.findByRole('button', { name: '▶ Zagraj' }));
    await screen.findByText(/Gra:/);
    await waitFor(() => {
      const playhead = document.querySelector('.timeline-playhead') as HTMLElement | null;
      expect(playhead).not.toBeNull();
      expect(Number.parseFloat(playhead!.style.left)).toBeCloseTo(56);
    });
    const canvas = stubTimelineCanvas(100);
    const handle = document.querySelector('.timeline-scrub-handle') as HTMLElement;
    engineMocks.stop.mockClear();

    fireEvent.pointerDown(handle, { pointerId: 2, button: 0, clientX: 156 });
    expect(engineMocks.beginScrub).toHaveBeenCalled();
    expect(engineMocks.beginScrub.mock.calls[0]?.[1]).toBeCloseTo(1.4);
    expect(engineMocks.stop).not.toHaveBeenCalled();
    expect(await screen.findByText(/Scratch:/)).toBeInTheDocument();

    fireEvent.pointerMove(canvas, { pointerId: 2, clientX: 236 });
    await waitFor(() => expect(engineMocks.updateScrub).toHaveBeenCalledWith(3.4));
    engineMocks.getTrackPosition.mockReturnValue({ cycle: 3, totalLength: 4 });
    fireEvent.pointerUp(canvas, { pointerId: 2, button: 0, clientX: 236 });

    expect(engineMocks.endScrub).toHaveBeenCalled();
    await waitFor(() => expect(engineMocks.seekTrack).toHaveBeenCalledWith(3.4));
    await waitFor(() =>
      expect(screen.getByLabelText('Start / szukaj (cykl)')).toHaveValue('3.4'),
    );
    expect(screen.getByText(/Gra:/)).toBeInTheDocument();
  });

  it('anulowanie scrubu w trakcie gry wraca do pozycji sprzed gestu', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource(),
    });
    engineMocks.getTrackPosition.mockReturnValue({ cycle: 1.4, totalLength: 4 });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await user.click(await screen.findByRole('button', { name: '▶ Zagraj' }));
    await screen.findByText(/Gra:/);
    await waitFor(() => {
      const playhead = document.querySelector('.timeline-playhead') as HTMLElement | null;
      expect(playhead).not.toBeNull();
      expect(Number.parseFloat(playhead!.style.left)).toBeCloseTo(56);
    });
    const canvas = stubTimelineCanvas(100);
    const handle = document.querySelector('.timeline-scrub-handle') as HTMLElement;
    engineMocks.stop.mockClear();

    fireEvent.pointerDown(handle, { pointerId: 3, button: 0, clientX: 156 });
    await screen.findByText(/Scratch:/);
    fireEvent.pointerMove(canvas, { pointerId: 3, clientX: 236 });
    await waitFor(() => expect(engineMocks.updateScrub).toHaveBeenCalledWith(3.4));
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(engineMocks.endScrub).toHaveBeenCalled();
    await waitFor(() => expect(engineMocks.seekTrack).toHaveBeenCalledWith(1.4));
    expect(engineMocks.seekTrack).not.toHaveBeenCalledWith(3.4);
    expect(screen.getByLabelText('Start / szukaj (cykl)')).toHaveValue('0');
    expect(engineMocks.stop).not.toHaveBeenCalled();
    expect(screen.getByText(/Gra:/)).toBeInTheDocument();
  });

  it('Stop w trakcie scrubu czyści podgląd i zatrzymuje magistralę', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource(),
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await screen.findByRole('region', { name: 'Timeline' });
    stubTimelineCanvas(100);
    const handle = document.querySelector('.timeline-scrub-handle') as HTMLElement;

    fireEvent.pointerDown(handle, { pointerId: 4, button: 0, clientX: 100 });
    await screen.findByText(/Scratch:/);
    fireEvent.click(screen.getByRole('button', { name: '■ Stop' }));

    expect(engineMocks.stop).toHaveBeenCalled();
    expect(screen.getByText('Nic nie gra')).toBeInTheDocument();
    expect(engineMocks.seekTrack).not.toHaveBeenCalled();
  });

  it('pokazuje przygotowanie scrubu i błąd kompilacji bez wznowienia gry', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource(),
    });
    let finishScrub: (result: { ok: boolean; error?: string }) => void = () => {};
    engineMocks.beginScrub.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishScrub = resolve;
        }),
    );
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await screen.findByRole('region', { name: 'Timeline' });
    const canvas = stubTimelineCanvas(100);
    const handle = document.querySelector('.timeline-scrub-handle') as HTMLElement;

    fireEvent.pointerDown(handle, { pointerId: 5, button: 0, clientX: 100 });
    expect(await screen.findByText(/Przygotowuję odsłuch:/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '■ Stop' })).toBeEnabled();

    finishScrub({ ok: false, error: 'Blok "Bas" (bas): bad' });
    await waitFor(() =>
      expect(screen.getByText(/Błąd odtwarzania: Blok "Bas" \(bas\): bad/)).toBeInTheDocument(),
    );
    expect(screen.getByText('Nic nie gra')).toBeInTheDocument();
    fireEvent.pointerUp(canvas, { pointerId: 5, button: 0, clientX: 100 });
    expect(engineMocks.seekTrack).not.toHaveBeenCalled();
    expect(engineMocks.stop).toHaveBeenCalled();
  });

  it('włącza odsłuch z bufora dla całego tracka i pokazuje tryb w PlayerBar', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource(),
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await screen.findByRole('region', { name: 'Timeline' });
    await user.click(screen.getByText(/Odsłuch z bufora/));
    await user.click(screen.getByLabelText('Odsłuch z wyrenderowanego bufora'));
    await user.click(screen.getByRole('button', { name: '▶ Zagraj' }));

    await waitFor(() =>
      expect(engineMocks.playTrack).toHaveBeenCalledWith(expect.anything(), {
        startCycle: 0,
        buffer: {
          range: { fromCycle: 0, toCycle: 4 },
          transform: { mode: 'tape', rate: 1, reverse: false, grainMs: 60, density: 4 },
        },
      }),
    );
    expect(await screen.findByText(/bufor · taśma 1× w przód/)).toBeInTheDocument();
  });

  it('waliduje wycinek bufora, przycina start do zakresu i rysuje zakres na timeline', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource(),
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await screen.findByRole('region', { name: 'Timeline' });
    await user.click(screen.getByText(/Odsłuch z bufora/));
    await user.click(screen.getByLabelText('Odsłuch z wyrenderowanego bufora'));
    await user.selectOptions(screen.getByLabelText('Zakres bufora'), 'excerpt');
    const fromInput = screen.getByLabelText('Od cyklu');
    const toInput = screen.getByLabelText('Do cyklu (na wyłączność)');
    await user.clear(fromInput);
    await user.type(fromInput, '2');
    await user.clear(toInput);
    await user.type(toInput, '3');

    await waitFor(() => expect(screen.getByLabelText('Start / szukaj (cykl)')).toHaveValue('2'));
    expect(document.querySelector('.timeline-buffer-range')).not.toBeNull();

    await user.clear(toInput);
    await user.type(toInput, '1');
    expect(screen.getByRole('alert')).toHaveTextContent('Zakres bufora musi spełniać');
    expect(screen.getByRole('button', { name: '▶ Zagraj' })).toBeDisabled();
    expect(engineMocks.playTrack).not.toHaveBeenCalled();

    await user.clear(toInput);
    await user.type(toInput, '4');
    await user.click(screen.getByRole('button', { name: '▶ Zagraj' }));
    await waitFor(() =>
      expect(engineMocks.playTrack).toHaveBeenCalledWith(expect.anything(), {
        startCycle: 2,
        buffer: {
          range: { fromCycle: 2, toCycle: 4 },
          transform: { mode: 'tape', rate: 1, reverse: false, grainMs: 60, density: 4 },
        },
      }),
    );

    engineMocks.stop.mockClear();
    engineMocks.updateTrackTransform.mockClear();
    await user.selectOptions(screen.getByLabelText('Tryb'), 'stretch');
    expect(engineMocks.updateTrackTransform).toHaveBeenCalledWith({
      mode: 'stretch',
      rate: 1,
      reverse: false,
      grainMs: 60,
      density: 4,
    });
    expect(engineMocks.stop).not.toHaveBeenCalled();
    expect(await screen.findByText(/bufor · time-stretch 1× w przód/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Tryb'), 'granular');
    expect(engineMocks.updateTrackTransform).toHaveBeenLastCalledWith({
      mode: 'granular',
      rate: 1,
      reverse: false,
      grainMs: 60,
      density: 4,
    });
    expect(screen.getByLabelText(/Ziarno:/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Gęstość/)).toBeInTheDocument();

    engineMocks.clearBufferCache.mockClear();
    await user.selectOptions(screen.getByLabelText('Zakres bufora'), 'whole');
    expect(engineMocks.stop).toHaveBeenCalled();
    expect(engineMocks.clearBufferCache).toHaveBeenCalled();
  });

  it('pokazuje etykietę renderowania bufora i obsługuje błąd renderu', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource(),
    });
    let finishPlay: (result: { ok: boolean; error?: string }) => void = () => {};
    engineMocks.playTrack.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPlay = resolve;
        }),
    );
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await screen.findByRole('region', { name: 'Timeline' });
    await user.click(screen.getByText(/Odsłuch z bufora/));
    await user.click(screen.getByLabelText('Odsłuch z wyrenderowanego bufora'));
    await user.click(screen.getByRole('button', { name: '▶ Zagraj' }));

    expect(await screen.findByText('Renderuję bufor...')).toBeInTheDocument();
    finishPlay({ ok: false, error: 'Nie udało się wyrenderować bufora timeline\u2019u.' });
    await waitFor(() =>
      expect(screen.getByText(/Błąd odtwarzania: Nie udało się wyrenderować bufora/)).toBeInTheDocument(),
    );
    expect(screen.getByText('Nic nie gra')).toBeInTheDocument();
  });
  it('aktualizuje miks na żywo bez zatrzymywania i zapisuje overrides', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource(),
    });
    await openWith(workspace, user);
    await user.click(screen.getByRole('button', { name: 'Tracki' }));
    await user.click(await screen.findByRole('button', { name: '▶ Zagraj' }));
    await screen.findByText(/Gra:/);
    engineMocks.stop.mockClear();
    engineMocks.updateTrackMix.mockClear();

    await user.click(screen.getByText('Mikser'));
    const channel = screen.getByRole('region', { name: 'Kanał bas' });
    fireEvent.change(within(channel).getByLabelText('Gain'), { target: { value: '0.5' } });
    fireEvent.click(within(channel).getByRole('button', { name: 'Mute' }));

    await waitFor(() => expect(engineMocks.updateTrackMix).toHaveBeenCalled());
    expect(engineMocks.stop).not.toHaveBeenCalled();
    expect(engineMocks.playTrack).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Gra:/)).toBeInTheDocument();

    const clipOverrides = screen.getByRole('group', { name: 'Overrides klipu 1' });
    fireEvent.change(within(clipOverrides).getByLabelText('Gain (mnożnik)'), {
      target: { value: '0.8' },
    });
    const blockOffset = screen.getByLabelText('Offset bloku bas (cykle)');
    fireEvent.change(blockOffset, { target: { value: '0.25' } });
    await user.click(screen.getByRole('button', { name: 'Zapisz' }));

    await waitFor(() => expect(workspace.getTrackFile('set-1')).toContain('offset: 0.25'));
    const saved = workspace.getTrackFile('set-1')!;
    expect(saved).toContain('mixer:');
    expect(saved).toContain('mute: true');
    expect(saved).toContain('overrides:');
    expect(saved).toContain('gain: 0.8');
  });

  it('eksportuje WAV, pokazuje wynik i pobiera plik', async () => {
    const user = userEvent.setup();
    const workspace = new MemoryWorkspace('repo', {
      'bas.strudel.md': makeSource('bas', 'Bas'),
      'set-1.track.yaml': trackSource(),
    });
    const left = Float32Array.from([0.1, -0.2, 0.3, 0]);
    const right = Float32Array.from([0, 0.2, -0.1, 0]);
    engineMocks.exportTrackAudio.mockResolvedValue({
      ok: true,
      rendered: {
        buffer: {
          length: 4,
          numberOfChannels: 2,
          sampleRate: 48000,
          duration: 4 / 48000,
          getChannelData: (channel: number) => (channel === 0 ? left : right),
        },
        sampleRate: 48000,
        range: { fromCycle: 0, toCycle: 4 },
        cps: 0.5,
        sourceSeconds: 8,
        tailSeconds: 0,
        peak: 0.3,
        normalizedGain: 1,
        renderMs: 5,
      },
    });
    const createObjectURL = vi.fn(() => 'blob:test');
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    try {
      await openWith(workspace, user);
      await user.click(screen.getByRole('button', { name: 'Tracki' }));
      await screen.findByRole('region', { name: 'Timeline' });
      await user.click(screen.getByText('Eksport audio (WAV)'));
      await user.click(screen.getByRole('button', { name: 'Eksportuj WAV' }));

      await waitFor(() => expect(engineMocks.exportTrackAudio).toHaveBeenCalled());
      expect(engineMocks.exportTrackAudio).toHaveBeenCalledWith(
        expect.objectContaining({ cpm: 30, totalLength: 4 }),
        expect.objectContaining({
          range: { fromCycle: 0, toCycle: 4 },
          includeTail: true,
          normalize: false,
        }),
      );
      await waitFor(() =>
        expect(screen.getByText(/Zapisano set-1-0-4\.wav/)).toBeInTheDocument(),
      );
      expect(createObjectURL).toHaveBeenCalled();
      expect(revokeObjectURL).toHaveBeenCalled();
      expect(clickSpy).toHaveBeenCalled();
      expect(engineMocks.stop).toHaveBeenCalled();
    } finally {
      clickSpy.mockRestore();
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreate });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevoke });
    }
  });

});
