import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioEngine } from './audio/engine';
import {
  createBlockTemplate,
  uniqueBlockId,
  validateBlockForSave,
  type Block,
} from './domain/block';
import {
  isFileSystemAccessSupported,
  loadRememberedWorkspace,
  pickWorkspace,
  type FsWorkspace,
} from './storage/fsAccess';
import type { Workspace, WorkspaceListing } from './storage/workspace';
import { BlockEditor } from './ui/BlockEditor';
import { BlockList } from './ui/BlockList';
import { Landing } from './ui/Landing';
import { PlayerBar } from './ui/PlayerBar';
import { buildDraftBlock, draftFromBlock, draftSignature, type BlockDraft } from './ui/draft';
import { collectTags, filterBlocks, sortBlocks } from './ui/listFilters';
import type { PlayingState, PlaySource } from './ui/types';
import { errorMessage, isAbortError } from './utils/errors';

const audioEngine = new AudioEngine();

interface EditorState {
  draft: BlockDraft | null;
  baseline: string | null;
}

function isDraftDirty(editor: EditorState): boolean {
  const { draft, baseline } = editor;
  if (!draft) {
    return false;
  }
  return draft.originalId === null || baseline === null || draftSignature(draft) !== baseline;
}

export default function App() {
  const [supported] = useState(() => isFileSystemAccessSupported());
  const [remembered, setRemembered] = useState<FsWorkspace | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [listing, setListing] = useState<WorkspaceListing | null>(null);
  const [opening, setOpening] = useState(false);
  const [loadingListing, setLoadingListing] = useState(false);
  const [landingError, setLandingError] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState>({ draft: null, baseline: null });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<PlayingState | null>(null);
  const [playBusy, setPlayBusy] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);
  const playRequestRef = useRef(0);

  const draft = editor.draft;
  const dirty = isDraftDirty(editor);

  useEffect(() => {
    void audioEngine.preload().catch(() => {});
    let cancelled = false;
    loadRememberedWorkspace()
      .then((handle) => {
        if (!cancelled) {
          setRemembered(handle);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      audioEngine.stop();
    };
  }, []);

  useEffect(() => {
    if (!dirty) {
      return;
    }
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const blocks = useMemo(() => listing?.blocks ?? [], [listing]);
  const tags = useMemo(() => collectTags(blocks), [blocks]);
  const effectiveActiveTag = activeTag && tags.includes(activeTag) ? activeTag : null;
  const filteredBlocks = useMemo(
    () => filterBlocks(blocks, query, effectiveActiveTag),
    [blocks, query, effectiveActiveTag],
  );

  const openWorkspace = useCallback(async (nextWorkspace: Workspace) => {
    audioEngine.stop();
    playRequestRef.current += 1;
    setPlaying(null);
    setPlayBusy(false);
    setPlayError(null);
    setWorkspace(nextWorkspace);
    setListing(null);
    setEditor({ draft: null, baseline: null });
    setSaveError(null);
    setQuery('');
    setActiveTag(null);
    setWorkspaceError(null);
    setLoadingListing(true);
    try {
      const nextListing = await nextWorkspace.listBlocks();
      setListing(nextListing);
      const first = sortBlocks(nextListing.blocks)[0];
      if (first) {
        const nextDraft = draftFromBlock(first);
        setEditor({ draft: nextDraft, baseline: draftSignature(nextDraft) });
      }
    } catch (error) {
      setWorkspaceError(errorMessage(error));
    } finally {
      setLoadingListing(false);
    }
  }, []);

  const selectBlockInternal = useCallback((block: Block) => {
    const nextDraft = draftFromBlock(block);
    setEditor({ draft: nextDraft, baseline: draftSignature(nextDraft) });
    setSaveError(null);
  }, []);

  function reconcileDraft(nextBlocks: Block[]) {
    setEditor((current) => {
      if (isDraftDirty(current)) {
        return current;
      }
      const sorted = sortBlocks(nextBlocks);
      const currentBlock = current.draft;
      const found = currentBlock?.originalId ? sorted.find((block) => block.id === currentBlock.originalId) : undefined;
      const nextBlock = found ?? sorted[0];
      if (!nextBlock) {
        return { draft: null, baseline: null };
      }
      const nextDraft = draftFromBlock(nextBlock);
      return { draft: nextDraft, baseline: draftSignature(nextDraft) };
    });
  }

  async function handlePickWorkspace() {
    setLandingError(null);
    setOpening(true);
    try {
      const nextWorkspace = await pickWorkspace();
      setRemembered(nextWorkspace);
      await openWorkspace(nextWorkspace);
    } catch (error) {
      if (!isAbortError(error)) {
        setLandingError(errorMessage(error));
      }
    } finally {
      setOpening(false);
    }
  }

  async function handleOpenRemembered() {
    if (!remembered) {
      return;
    }
    setLandingError(null);
    setOpening(true);
    try {
      const granted = await remembered.requestAccess();
      if (!granted) {
        setLandingError(`Brak zgody na dostęp do folderu "${remembered.name}".`);
        return;
      }
      await openWorkspace(remembered);
    } catch (error) {
      if (!isAbortError(error)) {
        setLandingError(errorMessage(error));
      }
    } finally {
      setOpening(false);
    }
  }

  async function handleChangeWorkspace() {
    if (dirty && !window.confirm('Masz niezapisane zmiany. Zmiana folderu je porzuci. Kontynuować?')) {
      return;
    }
    setWorkspaceError(null);
    setOpening(true);
    try {
      const nextWorkspace = await pickWorkspace();
      setRemembered(nextWorkspace);
      await openWorkspace(nextWorkspace);
    } catch (error) {
      if (!isAbortError(error)) {
        setWorkspaceError(errorMessage(error));
      }
    } finally {
      setOpening(false);
    }
  }

  async function handleRefresh() {
    if (!workspace) {
      return;
    }
    setWorkspaceError(null);
    setLoadingListing(true);
    try {
      const nextListing = await workspace.listBlocks();
      setListing(nextListing);
      reconcileDraft(nextListing.blocks);
    } catch (error) {
      setWorkspaceError(errorMessage(error));
    } finally {
      setLoadingListing(false);
    }
  }

  function handleSelect(block: Block) {
    if (block.id === editor.draft?.originalId) {
      return;
    }
    if (dirty && !window.confirm('Masz niezapisane zmiany. Porzucić je?')) {
      return;
    }
    selectBlockInternal(block);
  }

  function handleNewBlock() {
    if (dirty && !window.confirm('Masz niezapisane zmiany. Porzucić je?')) {
      return;
    }
    const existingIds = blocks.map((block) => block.id);
    const id = uniqueBlockId('nowy-blok', existingIds);
    const block = createBlockTemplate(id, 'Nowy blok');
    setEditor({ draft: draftFromBlock(block, null), baseline: null });
    setSaveError(null);
  }

  function handleDraftChange(nextDraft: BlockDraft) {
    setEditor((current) => ({ ...current, draft: nextDraft }));
    setSaveError(null);
  }

  async function handleSave() {
    if (!workspace || !draft || !dirty || saving) {
      return;
    }
    const block = buildDraftBlock(draft);
    const errors = validateBlockForSave(block);
    if (errors.length) {
      setSaveError(errors.join(' '));
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await workspace.writeBlock(block, draft.originalId ?? undefined);
    } catch (error) {
      setSaveError(errorMessage(error));
      setSaving(false);
      return;
    }
    const savedDraft: BlockDraft = { ...draft, block, originalId: block.id };
    setEditor({ draft: savedDraft, baseline: draftSignature(savedDraft) });
    setPlaying((current) =>
      current && (current.id === draft.originalId || current.id === block.id)
        ? { ...current, id: block.id, name: block.name }
        : current,
    );
    try {
      const nextListing = await workspace.listBlocks();
      setListing(nextListing);
    } catch (error) {
      setWorkspaceError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!workspace || !draft || draft.originalId === null) {
      return;
    }
    const id = draft.originalId;
    if (!window.confirm(`Usunąć blok "${draft.block.name}" (${id})? Plik zostanie usunięty z dysku.`)) {
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await workspace.deleteBlock(id);
    } catch (error) {
      setSaveError(errorMessage(error));
      setSaving(false);
      return;
    }
    if (playing && (playing.id === id || playing.id === draft.block.id)) {
      playRequestRef.current += 1;
      audioEngine.stop();
      setPlaying(null);
      setPlayBusy(false);
      setPlayError(null);
    }
    try {
      const nextListing = await workspace.listBlocks();
      setListing(nextListing);
      const nextBlock = sortBlocks(nextListing.blocks)[0];
      if (nextBlock) {
        const nextDraft = draftFromBlock(nextBlock);
        setEditor({ draft: nextDraft, baseline: draftSignature(nextDraft) });
      } else {
        setEditor({ draft: null, baseline: null });
      }
    } catch (error) {
      setWorkspaceError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  function handleDiscard() {
    if (!draft) {
      return;
    }
    const originalId = draft.originalId;
    const fallback = originalId ? blocks.find((block) => block.id === originalId) : undefined;
    const nextBlock = fallback ?? (originalId === null ? sortBlocks(blocks)[0] : undefined);
    if (nextBlock) {
      selectBlockInternal(nextBlock);
    } else {
      setEditor({ draft: null, baseline: null });
      setSaveError(null);
    }
  }

  async function playBlock(block: Block, source: PlaySource) {
    const requestId = ++playRequestRef.current;
    setPlayError(null);
    setPlayBusy(true);
    const bpm =
      block.bpmHint !== undefined && Number.isFinite(block.bpmHint) && block.bpmHint > 0
        ? block.bpmHint
        : undefined;
    const result = await audioEngine.play(block.code, { bpm });
    if (requestId !== playRequestRef.current) {
      return;
    }
    setPlayBusy(false);
    if (result.ok) {
      setPlaying({ id: block.id, name: block.name, source });
    } else {
      setPlaying(null);
      setPlayError(result.error);
    }
  }

  function handlePlayFromList(block: Block) {
    void playBlock(block, 'list');
  }

  function handlePlayFromEditor() {
    if (!draft) {
      return;
    }
    void playBlock(buildDraftBlock(draft), 'editor');
  }

  function handleStop() {
    playRequestRef.current += 1;
    audioEngine.stop();
    setPlaying(null);
    setPlayBusy(false);
    setPlayError(null);
  }

  if (!workspace) {
    return (
      <Landing
        supported={supported}
        rememberedName={remembered?.name ?? null}
        busy={opening}
        error={landingError}
        onPick={() => void handlePickWorkspace()}
        onOpenRemembered={() => void handleOpenRemembered()}
      />
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">str-blocks</span>
          <span className="workspace-name" title="Wybrany folder">
            {workspace.name}
          </span>
        </div>
        <div className="topbar-actions">
          <button type="button" onClick={() => void handleRefresh()} disabled={loadingListing}>
            Odśwież
          </button>
          <button type="button" onClick={() => void handleChangeWorkspace()} disabled={opening}>
            Zmień folder
          </button>
        </div>
      </header>

      <div className="workspace">
        <BlockList
          blocks={filteredBlocks}
          totalCount={blocks.length}
          query={query}
          onQueryChange={setQuery}
          tags={tags}
          activeTag={effectiveActiveTag}
          onActiveTagChange={setActiveTag}
          selectedId={draft?.originalId ?? null}
          playing={playing}
          busy={playBusy}
          issues={listing?.issues ?? []}
          onSelect={handleSelect}
          onPlay={handlePlayFromList}
          onStop={handleStop}
          onNew={handleNewBlock}
        />

        <main className="content">
          {workspaceError && (
            <div className="alert content-alert" role="alert">
              {workspaceError}{' '}
              <button type="button" onClick={() => void handleRefresh()}>
                Spróbuj ponownie
              </button>
            </div>
          )}
          {loadingListing && !listing ? (
            <p className="muted content-placeholder">Wczytywanie bloków...</p>
          ) : draft ? (
            <BlockEditor
              draft={draft}
              dirty={dirty}
              isNew={draft.originalId === null}
              saving={saving}
              busy={playBusy}
              playing={playing?.source === 'editor'}
              error={saveError}
              onChange={handleDraftChange}
              onSave={() => void handleSave()}
              onDelete={() => void handleDelete()}
              onDiscard={handleDiscard}
              onPlay={handlePlayFromEditor}
              onStop={handleStop}
            />
          ) : (
            <div className="content-placeholder">
              <p className="muted">
                {listing && listing.blocks.length === 0
                  ? 'Ten folder nie ma jeszcze bloków. Stwórz pierwszy po lewej.'
                  : 'Wybierz blok z listy albo stwórz nowy.'}
              </p>
            </div>
          )}
        </main>
      </div>

      <PlayerBar playing={playing} busy={playBusy} error={playError} onStop={handleStop} />
    </div>
  );
}
