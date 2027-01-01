import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioEngine } from './audio/engine';
import { encodeWav } from './audio/wav';
import type { BufferRenderRange, BufferTransform } from './domain/bufferPlayback';
import { roundCycle } from './domain/cycles';
import { exportFileName } from './domain/export';
import {
  createBlockTemplate,
  resolveBlockCpm,
  uniqueBlockId,
  validateBlockForSave,
  type Block,
} from './domain/block';
import {
  buildTrackPlayback,
  createTrackTemplate,
  trackPlaybackSignature,
  trackMixSignature,
  trackTimelineLength,
  uniqueTrackId,
  validateTrackForSave,
  type Track,
} from './domain/track';
import { clampScrubCycle } from './domain/scrub';
import {
  isFileSystemAccessSupported,
  loadRememberedWorkspace,
  pickWorkspace,
  type FsWorkspace,
} from './storage/fsAccess';
import type { TrackListing, Workspace, WorkspaceListing } from './storage/workspace';
import { BlockLibrary } from './ui/BlockLibrary';
import { BlockSidebar } from './ui/BlockSidebar';
import { CodeEditorModal } from './ui/CodeEditorModal';
import { Landing } from './ui/Landing';
import { PlayerBar } from './ui/PlayerBar';
import { TrackEditor } from './ui/TrackEditor';
import type { ExportRequest, ExportUiResult } from './ui/ExportPanel';
import { TrackList } from './ui/TrackList';
import {
  buildDraftBlock,
  draftFromBlock,
  draftSignature,
  parseTempoInput,
  type BlockDraft,
} from './ui/draft';
import { collectTags, filterBlocks, sortBlocks } from './ui/listFilters';
import {
  buildTrackFromDraft,
  draftFromTrack,
  draftTimelineLength,
  trackDraftSignature,
  type TrackDraft,
} from './ui/trackDraft';
import {
  clampCycleToBuffer,
  createDefaultBufferState,
  resolveBufferUiRange,
  type BufferPlaybackUiState,
} from './ui/bufferUi';
import type { PlayingState, PlaySource, ScrubUiState } from './ui/types';
import { errorMessage, isAbortError } from './utils/errors';

const audioEngine = new AudioEngine();
const NEW_BLOCK_KEY = '__new__';

type WorkspaceMode = 'blocks' | 'tracks';

interface EditorState {
  draft: BlockDraft | null;
  baseline: string | null;
}

interface TrackEditorState {
  draft: TrackDraft | null;
  baseline: string | null;
  identity: number;
}

interface ScrubSessionState {
  requestId: number;
  identity: number;
  totalLength: number;
  wasPlaying: boolean;
  resumeCycle: number | null;
}

let nextTrackEditorIdentity = 0;

function createTrackEditorState(draft: TrackDraft | null, baseline: string | null): TrackEditorState {
  return { draft, baseline, identity: ++nextTrackEditorIdentity };
}

function isDraftDirty(editor: EditorState): boolean {
  const { draft, baseline } = editor;
  if (!draft) {
    return false;
  }
  return draft.originalId === null || baseline === null || draftSignature(draft) !== baseline;
}

function isTrackDraftDirty(editor: TrackEditorState): boolean {
  const { draft, baseline } = editor;
  if (!draft) {
    return false;
  }
  return draft.originalId === null || baseline === null || trackDraftSignature(draft) !== baseline;
}

function sortTracks(tracks: Track[]): Track[] {
  return [...tracks].sort((a, b) => a.name.localeCompare(b.name));
}

function triggerWavDownload(bytes: Uint8Array, fileName: string): void {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('Przeglądarka nie pozwala na pobranie pliku WAV.');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

function draftBelongsToPlayingTrack(
  playing: PlayingState | null,
  draft: TrackDraft | null,
  identity: number,
): boolean {
  if (!playing || playing.kind !== 'track' || !draft) {
    return false;
  }
  if (playing.track?.draftIdentity === identity) {
    return true;
  }
  const draftId = draft.id.trim();
  return draft.originalId === playing.id || (draftId !== '' && draftId === playing.id);
}

export default function App() {
  const [supported] = useState(() => isFileSystemAccessSupported());
  const [remembered, setRemembered] = useState<FsWorkspace | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [listing, setListing] = useState<WorkspaceListing | null>(null);
  const [trackListing, setTrackListing] = useState<TrackListing | null>(null);
  const [mode, setMode] = useState<WorkspaceMode>('blocks');
  const [opening, setOpening] = useState(false);
  const [loadingListing, setLoadingListing] = useState(false);
  const [landingError, setLandingError] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [trackQuery, setTrackQuery] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState>({ draft: null, baseline: null });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [codeModal, setCodeModal] = useState<{ initialCode: string } | null>(null);
  const [trackEditor, setTrackEditor] = useState<TrackEditorState>(() =>
    createTrackEditorState(null, null),
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [trackSaving, setTrackSaving] = useState(false);
  const [trackSaveError, setTrackSaveError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<PlayingState | null>(null);
  const [scrub, setScrub] = useState<ScrubUiState | null>(null);
  const [playBusy, setPlayBusy] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);
  const [bufferUi, setBufferUi] = useState<BufferPlaybackUiState>(() => createDefaultBufferState());
  const [bufferRendering, setBufferRendering] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportUiResult | null>(null);
  const exportRequestRef = useRef(0);
  const playRequestRef = useRef(0);
  const playSessionRef = useRef(0);
  const scrubRequestRef = useRef(0);
  const scrubSessionRef = useRef<ScrubSessionState | null>(null);
  const scrubFloorRef = useRef<number | null>(null);

  const draft = editor.draft;
  const dirty = isDraftDirty(editor);
  const trackDraft = trackEditor.draft;
  const trackDirty = isTrackDraftDirty(trackEditor);
  const getTrackPosition = useCallback(() => audioEngine.getTrackPosition(), []);

  function cancelExportRequest(showMessage = false) {
    exportRequestRef.current += 1;
    audioEngine.cancelExport();
    setExporting(false);
    if (showMessage) {
      setExportError('Eksport został anulowany.');
    }
  }
  const trackPlaybackSessionId =
    playing?.kind === 'track' && playing.track ? playing.track.sessionId : null;
  const trackCpm = trackDraft ? (parseTempoInput(trackDraft.cpmText) ?? 0) : 0;
  const trackTotalLength = trackDraft
    ? Math.max(0, roundCycle(draftTimelineLength(trackDraft)))
    : 0;
  const bufferResolution = useMemo(
    () => resolveBufferUiRange(bufferUi, trackTotalLength, trackCpm),
    [bufferUi, trackTotalLength, trackCpm],
  );
  const bufferError =
    bufferUi.enabled && !bufferResolution.ok ? bufferResolution.error : null;
  const bufferRange: BufferRenderRange | null =
    bufferUi.enabled && bufferResolution.ok ? bufferResolution.range : null;

  const editorTrackPlaying = useMemo(() => {
    if (
      playing?.kind !== 'track' ||
      playing.track === undefined ||
      trackDraft === null ||
      !draftBelongsToPlayingTrack(playing, trackDraft, trackEditor.identity)
    ) {
      return false;
    }
    return trackPlaybackSignature(buildTrackFromDraft(trackDraft)) === playing.track.planSignature;
  }, [playing, trackDraft, trackEditor.identity]);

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
    if (!dirty && !trackDirty) {
      return;
    }
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty, trackDirty]);

  const blocks = useMemo(() => listing?.blocks ?? [], [listing]);
  const tags = useMemo(() => collectTags(blocks), [blocks]);
  const effectiveActiveTag = activeTag && tags.includes(activeTag) ? activeTag : null;
  const filteredBlocks = useMemo(
    () => filterBlocks(blocks, query, effectiveActiveTag),
    [blocks, query, effectiveActiveTag],
  );
  const tracks = useMemo(() => trackListing?.tracks ?? [], [trackListing]);
  const filteredTracks = useMemo(() => {
    const needle = trackQuery.trim().toLowerCase();
    if (!needle) {
      return tracks;
    }
    return tracks.filter(
      (track) => track.name.toLowerCase().includes(needle) || track.id.toLowerCase().includes(needle),
    );
  }, [tracks, trackQuery]);

  const clearScrubState = useCallback(() => {
    scrubRequestRef.current += 1;
    scrubSessionRef.current = null;
    scrubFloorRef.current = null;
    setScrub(null);
  }, []);

  const openWorkspace = useCallback(async (nextWorkspace: Workspace) => {
    clearScrubState();
    audioEngine.stop();
    playRequestRef.current += 1;
    setPlaying(null);
    setPlayBusy(false);
    setPlayError(null);
    setBufferRendering(false);
    setBufferUi(createDefaultBufferState());
    audioEngine.clearBufferCache();
    setWorkspace(nextWorkspace);
    setListing(null);
    setTrackListing(null);
    setMode('blocks');
    setEditor({ draft: null, baseline: null });
    setExpandedId(null);
    setCodeModal(null);
    setTrackEditor(createTrackEditorState(null, null));
    setSaveError(null);
    setTrackSaveError(null);
    setQuery('');
    setTrackQuery('');
    setActiveTag(null);
    setWorkspaceError(null);
    setLoadingListing(true);
    try {
      const [nextListing, nextTrackListing] = await Promise.all([
        nextWorkspace.listBlocks(),
        nextWorkspace.listTracks(),
      ]);
      setListing(nextListing);
      setTrackListing(nextTrackListing);
      const firstTrack = sortTracks(nextTrackListing.tracks)[0];
      if (firstTrack) {
        const nextTrackDraft = draftFromTrack(firstTrack);
        setTrackEditor(
          createTrackEditorState(nextTrackDraft, trackDraftSignature(nextTrackDraft)),
        );
      }
    } catch (error) {
      setWorkspaceError(errorMessage(error));
    } finally {
      setLoadingListing(false);
    }
  }, [clearScrubState]);

  const selectBlockInternal = useCallback((block: Block) => {
    const nextDraft = draftFromBlock(block);
    setEditor({ draft: nextDraft, baseline: draftSignature(nextDraft) });
    setSaveError(null);
  }, []);

  const selectTrackInternal = useCallback((track: Track) => {
    const nextDraft = draftFromTrack(track);
    setTrackEditor(createTrackEditorState(nextDraft, trackDraftSignature(nextDraft)));
    setBufferUi(createDefaultBufferState());
    setBufferRendering(false);
    cancelExportRequest(false);
    setExportError(null);
    setExportResult(null);
    audioEngine.clearBufferCache();
    setTrackSaveError(null);
  }, []);

  function reconcileDraft(nextBlocks: Block[]) {
    if (isDraftDirty(editor)) {
      return;
    }
    if (expandedId === NEW_BLOCK_KEY) {
      return;
    }
    if (expandedId !== null) {
      const found = nextBlocks.find((block) => block.id === expandedId);
      if (found) {
        const nextDraft = draftFromBlock(found);
        setEditor({ draft: nextDraft, baseline: draftSignature(nextDraft) });
      } else {
        setEditor({ draft: null, baseline: null });
        setExpandedId(null);
      }
      return;
    }
    const currentId = editor.draft?.originalId;
    if (!currentId) {
      if (editor.draft !== null) {
        setEditor({ draft: null, baseline: null });
      }
      return;
    }
    const found = nextBlocks.find((block) => block.id === currentId);
    if (found) {
      const nextDraft = draftFromBlock(found);
      setEditor({ draft: nextDraft, baseline: draftSignature(nextDraft) });
    } else {
      setEditor({ draft: null, baseline: null });
    }
  }

  function reconcileTrackDraft(nextTracks: Track[]) {
    setTrackEditor((current) => {
      if (isTrackDraftDirty(current)) {
        return current;
      }
      const sorted = sortTracks(nextTracks);
      const currentTrack = current.draft;
      const found = currentTrack?.originalId
        ? sorted.find((track) => track.id === currentTrack.originalId)
        : undefined;
      const nextTrack = found ?? sorted[0];
      if (!nextTrack) {
        return createTrackEditorState(null, null);
      }
      const nextDraft = draftFromTrack(nextTrack);
      if (found && currentTrack?.originalId === nextTrack.id) {
        return { ...current, draft: nextDraft, baseline: trackDraftSignature(nextDraft) };
      }
      return createTrackEditorState(nextDraft, trackDraftSignature(nextDraft));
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
    if ((dirty || trackDirty) && !window.confirm('Masz niezapisane zmiany. Zmiana folderu je porzuci. Kontynuować?')) {
      return;
    }
    cancelExportRequest(false);
    setExportError(null);
    setExportResult(null);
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
    if (scrubSessionRef.current) {
      handleScrubCancel();
    }
    setWorkspaceError(null);
    setLoadingListing(true);
    try {
      const [nextListing, nextTrackListing] = await Promise.all([
        workspace.listBlocks(),
        workspace.listTracks(),
      ]);
      setListing(nextListing);
      setTrackListing(nextTrackListing);
      reconcileDraft(nextListing.blocks);
      reconcileTrackDraft(nextTrackListing.tracks);
    } catch (error) {
      setWorkspaceError(errorMessage(error));
    } finally {
      setLoadingListing(false);
    }
  }

  function handleToggleBlock(block: Block) {
    if (expandedId === block.id) {
      setExpandedId(null);
      return;
    }
    const currentBelongsToBlock = editor.draft?.originalId === block.id;
    if (isDraftDirty(editor) && !currentBelongsToBlock) {
      if (!window.confirm('Masz niezapisane zmiany. Porzucić je?')) {
        return;
      }
    }
    if (currentBelongsToBlock && editor.draft) {
      setExpandedId(block.id);
      setSaveError(null);
      return;
    }
    selectBlockInternal(block);
    setExpandedId(block.id);
  }

  function handleToggleNew() {
    if (editor.draft?.originalId !== null || editor.draft === null) {
      return;
    }
    setExpandedId((current) => (current === NEW_BLOCK_KEY ? null : NEW_BLOCK_KEY));
  }

  function handleNewBlock() {
    if (dirty && !window.confirm('Masz niezapisane zmiany. Porzucić je?')) {
      return;
    }
    const existingIds = blocks.map((block) => block.id);
    const id = uniqueBlockId('nowy-blok', existingIds);
    const block = createBlockTemplate(id, 'Nowy blok');
    setEditor({ draft: draftFromBlock(block, null), baseline: null });
    setExpandedId(NEW_BLOCK_KEY);
    setCodeModal(null);
    setSaveError(null);
  }

  function handleDraftChange(nextDraft: BlockDraft) {
    setEditor((current) => ({ ...current, draft: nextDraft }));
    setSaveError(null);
  }

  async function persistDraft(candidate: BlockDraft): Promise<boolean> {
    if (!workspace || saving) {
      return false;
    }
    const block = buildDraftBlock(candidate);
    const errors = validateBlockForSave(block);
    if (errors.length) {
      setSaveError(errors.join(' '));
      return false;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await workspace.writeBlock(block, candidate.originalId ?? undefined);
    } catch (error) {
      setSaveError(errorMessage(error));
      setSaving(false);
      return false;
    }
    const savedDraft: BlockDraft = { ...candidate, block, originalId: block.id };
    setEditor({ draft: savedDraft, baseline: draftSignature(savedDraft) });
    setExpandedId((current) =>
      current === NEW_BLOCK_KEY || current === candidate.originalId ? block.id : current,
    );
    setPlaying((current) =>
      current &&
      current.kind === 'block' &&
      (current.id === candidate.originalId || current.id === block.id)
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
    return true;
  }

  async function handleSave() {
    if (!workspace || !draft || !dirty || saving) {
      return;
    }
    await persistDraft(draft);
  }

  function handleOpenCode() {
    if (!draft) {
      return;
    }
    setSaveError(null);
    setCodeModal({ initialCode: draft.block.code });
  }

  function handleApplyCode(code: string) {
    if (!draft) {
      return;
    }
    handleDraftChange({ ...draft, block: { ...draft.block, code } });
    setCodeModal(null);
  }

  async function handleSaveCode(code: string) {
    if (!draft || saving) {
      return;
    }
    const nextDraft: BlockDraft = { ...draft, block: { ...draft.block, code } };
    setEditor((current) => ({ ...current, draft: nextDraft }));
    setSaveError(null);
    const saved = await persistDraft(nextDraft);
    if (saved) {
      setCodeModal(null);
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
    if (playing && playing.kind === 'block' && (playing.id === id || playing.id === draft.block.id)) {
      playRequestRef.current += 1;
      clearScrubState();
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
        setExpandedId(nextBlock.id);
      } else {
        setEditor({ draft: null, baseline: null });
        setExpandedId(null);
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
    if (originalId === null) {
      setEditor({ draft: null, baseline: null });
      setExpandedId(null);
      setSaveError(null);
      return;
    }
    const fallback = blocks.find((block) => block.id === originalId);
    if (fallback) {
      selectBlockInternal(fallback);
      setExpandedId(originalId);
    } else {
      setEditor({ draft: null, baseline: null });
      setExpandedId(null);
      setSaveError(null);
    }
  }

  function handleSelectTrack(track: Track) {
    if (track.id === trackEditor.draft?.originalId) {
      return;
    }
    if (trackDirty && !window.confirm('Masz niezapisane zmiany tracka. Porzucić je?')) {
      return;
    }
    if (scrubSessionRef.current) {
      handleScrubCancel();
    }
    if (exporting) {
      cancelExportRequest(false);
      setExportResult(null);
    }
    selectTrackInternal(track);
  }

  function handleNewTrack() {
    if (trackDirty && !window.confirm('Masz niezapisane zmiany tracka. Porzucić je?')) {
      return;
    }
    if (scrubSessionRef.current) {
      handleScrubCancel();
    }
    const existingIds = tracks.map((track) => track.id);
    const id = uniqueTrackId('nowy-track', existingIds);
    const track = createTrackTemplate(id, 'Nowy track');
    setTrackEditor(createTrackEditorState(draftFromTrack(track, null), null));
    setBufferUi(createDefaultBufferState());
    setBufferRendering(false);
    cancelExportRequest(false);
    setExportError(null);
    setExportResult(null);
    audioEngine.clearBufferCache();
    setTrackSaveError(null);
  }

  function handleTrackDraftChange(nextDraft: TrackDraft) {
    if (scrubSessionRef.current) {
      handleStop();
    }
    if (exporting) {
      cancelExportRequest(false);
      setExportResult(null);
    }
    const previousTrack = trackDraft ? buildTrackFromDraft(trackDraft) : null;
    const nextTrack = buildTrackFromDraft(nextDraft);
    const previousArrangement =
      previousTrack !== null ? trackPlaybackSignature(previousTrack) : null;
    const nextArrangement = trackPlaybackSignature(nextTrack);
    const arrangementChanged =
      previousArrangement !== null && nextArrangement !== previousArrangement;
    const mixChanged =
      previousTrack !== null && trackMixSignature(previousTrack) !== trackMixSignature(nextTrack);
    const belongsToPlaying =
      playing?.kind === 'track' &&
      playing.track !== undefined &&
      trackDraft !== null &&
      draftBelongsToPlayingTrack(playing, trackDraft, trackEditor.identity);

    const bufferPendingOrActive =
      bufferRendering || (belongsToPlaying && Boolean(playing?.track?.buffer));
    if (bufferPendingOrActive && (arrangementChanged || mixChanged)) {
      handleStop();
    } else if (belongsToPlaying && arrangementChanged) {
      handleStop();
    } else if (belongsToPlaying && mixChanged) {
      const playback = buildTrackPlayback(nextTrack, blocks);
      if (playback.ok) {
        audioEngine.updateTrackMix(playback.plan);
      } else {
        handleStop();
      }
    } else if (!belongsToPlaying && mixChanged) {
      const playback = buildTrackPlayback(nextTrack, blocks);
      if (playback.ok) {
        audioEngine.updateTrackMix(playback.plan);
      }
    }
    if (arrangementChanged || mixChanged) {
      audioEngine.clearBufferCache();
    }
    setTrackEditor((current) => ({ ...current, draft: nextDraft }));
    setTrackSaveError(null);
  }

  function handleBufferChange(next: BufferPlaybackUiState) {
    const structural =
      next.enabled !== bufferUi.enabled ||
      next.scope !== bufferUi.scope ||
      next.fromText !== bufferUi.fromText ||
      next.toText !== bufferUi.toText;
    const transformChanged =
      next.transform.mode !== bufferUi.transform.mode ||
      next.transform.rate !== bufferUi.transform.rate ||
      next.transform.reverse !== bufferUi.transform.reverse ||
      next.transform.grainMs !== bufferUi.transform.grainMs ||
      next.transform.density !== bufferUi.transform.density;
    setBufferUi(next);
    if (structural || (transformChanged && bufferRendering)) {
      audioEngine.clearBufferCache();
      if (
        bufferRendering ||
        editorTrackPlaying ||
        (playing?.kind === 'track' && playing.track?.buffer)
      ) {
        handleStop();
      }
      return;
    }
    if (
      transformChanged &&
      playing?.kind === 'track' &&
      playing.track?.buffer !== undefined
    ) {
      audioEngine.updateTrackTransform(next.transform);
      setPlaying((current) =>
        current &&
        current.kind === 'track' &&
        current.track?.buffer !== undefined
          ? {
              ...current,
              track: {
                ...current.track,
                buffer: { ...current.track.buffer, transform: next.transform },
              },
            }
          : current,
      );
    }
  }

  async function handleSaveTrack() {
    if (!workspace || !trackDraft || !trackDirty || trackSaving) {
      return;
    }
    const track = buildTrackFromDraft(trackDraft);
    const errors = validateTrackForSave(track);
    if (errors.length) {
      setTrackSaveError(errors.join(' '));
      return;
    }
    setTrackSaving(true);
    setTrackSaveError(null);
    try {
      await workspace.writeTrack(track, trackDraft.originalId ?? undefined);
    } catch (error) {
      setTrackSaveError(errorMessage(error));
      setTrackSaving(false);
      return;
    }
    const savedDraft: TrackDraft = { ...trackDraft, id: track.id, name: track.name, originalId: track.id };
    setTrackEditor((current) => ({
      ...current,
      draft: savedDraft,
      baseline: trackDraftSignature(savedDraft),
    }));
    setPlaying((current) =>
      current &&
      current.kind === 'track' &&
      (current.id === trackDraft.originalId ||
        current.id === track.id ||
        current.track?.draftIdentity === trackEditor.identity)
        ? { ...current, id: track.id, name: track.name }
        : current,
    );
    try {
      const nextTrackListing = await workspace.listTracks();
      setTrackListing(nextTrackListing);
    } catch (error) {
      setWorkspaceError(errorMessage(error));
    } finally {
      setTrackSaving(false);
    }
  }

  async function handleDeleteTrack() {
    if (!workspace || !trackDraft || trackDraft.originalId === null) {
      return;
    }
    const id = trackDraft.originalId;
    if (!window.confirm(`Usunąć track "${trackDraft.name}" (${id})? Plik zostanie usunięty z dysku.`)) {
      return;
    }
    if (exporting) {
      cancelExportRequest(false);
      setExportResult(null);
    }
    setTrackSaving(true);
    setTrackSaveError(null);
    try {
      await workspace.deleteTrack(id);
    } catch (error) {
      setTrackSaveError(errorMessage(error));
      setTrackSaving(false);
      return;
    }
    if (playing && playing.kind === 'track' && (playing.id === id || playing.id === trackDraft.id)) {
      playRequestRef.current += 1;
      clearScrubState();
      audioEngine.stop();
      setPlaying(null);
      setPlayBusy(false);
      setPlayError(null);
      setBufferRendering(false);
    }
    audioEngine.clearBufferCache();
    setBufferUi(createDefaultBufferState());
    try {
      const nextTrackListing = await workspace.listTracks();
      setTrackListing(nextTrackListing);
      const nextTrack = sortTracks(nextTrackListing.tracks)[0];
      if (nextTrack) {
        const nextDraft = draftFromTrack(nextTrack);
        setTrackEditor(createTrackEditorState(nextDraft, trackDraftSignature(nextDraft)));
      } else {
        setTrackEditor(createTrackEditorState(null, null));
      }
    } catch (error) {
      setWorkspaceError(errorMessage(error));
    } finally {
      setTrackSaving(false);
    }
  }

  function handleDiscardTrack() {
    if (!trackDraft) {
      return;
    }
    if (scrubSessionRef.current) {
      handleScrubCancel();
    }
    if (exporting) {
      cancelExportRequest(false);
      setExportResult(null);
    }
    const originalId = trackDraft.originalId;
    const fallback = originalId ? tracks.find((track) => track.id === originalId) : undefined;
    const nextTrack = fallback ?? (originalId === null ? sortTracks(tracks)[0] : undefined);
    if (nextTrack) {
      selectTrackInternal(nextTrack);
    } else {
      setTrackEditor(createTrackEditorState(null, null));
      setBufferUi(createDefaultBufferState());
      setBufferRendering(false);
      audioEngine.clearBufferCache();
      setTrackSaveError(null);
    }
  }

  async function playBlock(block: Block, source: PlaySource) {
    if (exporting) {
      cancelExportRequest(false);
    }
    clearScrubState();
    const requestId = ++playRequestRef.current;
    setPlayError(null);
    setBufferRendering(false);
    setPlayBusy(true);
    const cpm = resolveBlockCpm(block);
    const result = await audioEngine.play(block.code, { cpm });
    if (requestId !== playRequestRef.current) {
      return;
    }
    setPlayBusy(false);
    if (result.ok) {
      setPlaying({ kind: 'block', id: block.id, name: block.name, source });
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

  async function playTrack(
    track: Track,
    source: PlaySource,
    startCycle = 0,
    draftIdentity?: number,
    useBuffer = false,
  ) {
    if (exporting) {
      cancelExportRequest(false);
    }
    clearScrubState();
    const requestId = ++playRequestRef.current;
    setPlayError(null);
    const playback = buildTrackPlayback(track, blocks);
    if (!playback.ok) {
      audioEngine.stop();
      setPlaying(null);
      setPlayBusy(false);
      setBufferRendering(false);
      setPlayError(playback.errors.join(' '));
      return;
    }
    let bufferConfig: { range: BufferRenderRange; transform: BufferTransform } | undefined;
    let effectiveStartCycle = startCycle;
    if (useBuffer && bufferUi.enabled) {
      const resolution = resolveBufferUiRange(bufferUi, playback.plan.totalLength, playback.plan.cpm);
      if (!resolution.ok) {
        audioEngine.stop();
        setPlaying(null);
        setPlayBusy(false);
        setBufferRendering(false);
        setPlayError(resolution.error);
        return;
      }
      bufferConfig = {
        range: resolution.range,
        transform: bufferUi.transform,
      };
      effectiveStartCycle = clampCycleToBuffer(startCycle, resolution.range);
    }
    const planSignature = trackPlaybackSignature(track);
    setPlayBusy(true);
    setBufferRendering(bufferConfig !== undefined);
    const result = await audioEngine.playTrack(playback.plan, {
      startCycle: effectiveStartCycle,
      ...(bufferConfig ? { buffer: bufferConfig } : {}),
    });
    if (requestId !== playRequestRef.current) {
      return;
    }
    setPlayBusy(false);
    setBufferRendering(false);
    if (result.ok) {
      setPlaying({
        kind: 'track',
        id: track.id,
        name: track.name,
        source,
        track: {
          totalLength: playback.plan.totalLength,
          planSignature,
          startCycle: effectiveStartCycle,
          sessionId: ++playSessionRef.current,
          ...(draftIdentity !== undefined ? { draftIdentity } : {}),
          ...(bufferConfig ? { buffer: bufferConfig } : {}),
        },
      });
    } else {
      audioEngine.stop();
      setPlaying(null);
      setPlayError(result.error);
    }
  }

  function handlePlayTrackFromList(track: Track) {
    void playTrack(track, 'track-list', 0);
  }

  function handlePlayTrackFromEditor(startCycle: number) {
    if (!trackDraft) {
      return;
    }
    void playTrack(
      buildTrackFromDraft(trackDraft),
      'track-editor',
      startCycle,
      trackEditor.identity,
      true,
    );
  }

  async function handleSeekTrack(cycle: number) {
    if (playing?.kind !== 'track' || !playing.track) {
      return;
    }
    if (exporting) {
      cancelExportRequest(false);
    }
    const requestId = ++playRequestRef.current;
    setPlayError(null);
    setPlayBusy(true);
    const currentTrack = playing?.kind === 'track' ? playing.track : undefined;
    const targetCycle = currentTrack?.buffer
      ? clampCycleToBuffer(cycle, currentTrack.buffer.range)
      : cycle;
    const result = await audioEngine.seekTrack(targetCycle);
    if (requestId !== playRequestRef.current) {
      return;
    }
    setPlayBusy(false);
    if (result.ok) {
      setPlaying((current) =>
        current && current.kind === 'track' && current.track
          ? { ...current, track: { ...current.track, startCycle: targetCycle } }
          : current,
      );
    } else {
      audioEngine.stop();
      setPlaying(null);
      setPlayError(result.error);
    }
  }

  function handleScrubStart(cycle: number) {
    if (!trackDraft) {
      return;
    }
    const identity = trackEditor.identity;
    const track = buildTrackFromDraft(trackDraft);
    const playback = buildTrackPlayback(track, blocks);
    const totalLength = playback.ok ? playback.plan.totalLength : trackTimelineLength(track);
    const safeTotal = Number.isFinite(totalLength) && totalLength > 0 ? roundCycle(totalLength) : 0;
    if (safeTotal <= 0) {
      return;
    }
    if (exporting) {
      cancelExportRequest(false);
    }
    const matching =
      editorTrackPlaying && playing?.kind === 'track' && playing.track !== undefined;
    const wasPlaying = matching && playback.ok;
    const position = wasPlaying ? audioEngine.getTrackPosition() : null;
    const resumeCycle = wasPlaying
      ? roundCycle(clampScrubCycle(position?.cycle ?? playing?.track?.startCycle ?? 0, safeTotal))
      : null;
    playRequestRef.current += 1;
    setBufferRendering(false);
    if (!wasPlaying) {
      audioEngine.stop();
      setPlaying(null);
    }
    setPlayBusy(false);
    const requestId = ++scrubRequestRef.current;
    const session: ScrubSessionState = {
      requestId,
      identity,
      totalLength: safeTotal,
      wasPlaying,
      resumeCycle,
    };
    scrubSessionRef.current = session;
    const initial = roundCycle(clampScrubCycle(cycle, safeTotal));
    scrubFloorRef.current = initial;
    setScrub({
      identity,
      name: track.name.trim() || track.id.trim() || 'Nowy track',
      totalLength: safeTotal,
      cycle: initial,
      preparing: playback.ok,
      wasPlaying,
    });
    setPlayError(null);
    if (!playback.ok) {
      return;
    }
    void audioEngine
      .beginScrub(playback.plan, initial)
      .then((result) => {
        if (scrubRequestRef.current !== requestId || scrubSessionRef.current !== session) {
          return;
        }
        if (result.ok) {
          setScrub((current) =>
            current && current.identity === identity ? { ...current, preparing: false } : current,
          );
          return;
        }
        scrubSessionRef.current = null;
        scrubRequestRef.current += 1;
        scrubFloorRef.current = null;
        audioEngine.stop();
        setScrub(null);
        setPlaying(null);
        setPlayBusy(false);
        setPlayError(result.error);
      })
      .catch((error) => {
        if (scrubRequestRef.current !== requestId || scrubSessionRef.current !== session) {
          return;
        }
        scrubSessionRef.current = null;
        scrubRequestRef.current += 1;
        scrubFloorRef.current = null;
        audioEngine.stop();
        setScrub(null);
        setPlaying(null);
        setPlayBusy(false);
        setPlayError(errorMessage(error));
      });
  }

  function handleScrubMove(cycle: number) {
    const session = scrubSessionRef.current;
    if (!session) {
      return;
    }
    audioEngine.updateScrub(cycle);
    const clamped = roundCycle(clampScrubCycle(cycle, session.totalLength));
    if (scrubFloorRef.current === clamped) {
      return;
    }
    scrubFloorRef.current = clamped;
    setScrub((current) =>
      current && current.identity === session.identity ? { ...current, cycle: clamped } : current,
    );
  }

  function handleScrubEnd(cycle: number) {
    const session = scrubSessionRef.current;
    scrubSessionRef.current = null;
    scrubFloorRef.current = null;
    scrubRequestRef.current += 1;
    audioEngine.endScrub();
    setScrub(null);
    if (!session) {
      return;
    }
    const snapped = roundCycle(clampScrubCycle(cycle, session.totalLength));
    if (session.wasPlaying) {
      void resumeTrackPlayback(snapped);
    }
  }

  function handleScrubCancel() {
    const session = scrubSessionRef.current;
    scrubSessionRef.current = null;
    scrubFloorRef.current = null;
    scrubRequestRef.current += 1;
    audioEngine.endScrub();
    setScrub(null);
    if (session?.wasPlaying && session.resumeCycle !== null) {
      void resumeTrackPlayback(session.resumeCycle);
    }
  }

  async function resumeTrackPlayback(cycle: number) {
    const requestId = ++playRequestRef.current;
    setPlayError(null);
    setPlayBusy(true);
    const currentTrack = playing?.kind === 'track' ? playing.track : undefined;
    const targetCycle = currentTrack?.buffer
      ? clampCycleToBuffer(cycle, currentTrack.buffer.range)
      : cycle;
    const result = await audioEngine.seekTrack(targetCycle);
    if (requestId !== playRequestRef.current) {
      return;
    }
    setPlayBusy(false);
    if (result.ok) {
      setPlaying((current) =>
        current && current.kind === 'track' && current.track
          ? { ...current, track: { ...current.track, startCycle: targetCycle } }
          : current,
      );
    } else {
      audioEngine.stop();
      setPlaying(null);
      setPlayError(result.error);
    }
  }

  async function handleExport(request: ExportRequest) {
    if (!trackDraft) {
      return;
    }
    const requestId = ++exportRequestRef.current;
    setExporting(true);
    setExportError(null);
    setExportResult(null);
    clearScrubState();
    playRequestRef.current += 1;
    audioEngine.stop();
    setPlaying(null);
    setPlayBusy(false);
    setBufferRendering(false);
    const track = buildTrackFromDraft(trackDraft);
    const playback = buildTrackPlayback(track, blocks);
    if (!playback.ok) {
      setExporting(false);
      setExportError(playback.errors.join(' '));
      return;
    }
    const result = await audioEngine.exportTrackAudio(playback.plan, {
      range: request.range,
      includeTail: request.includeTail,
      normalize: request.normalize,
      isCancelled: () => exportRequestRef.current !== requestId,
    });
    if (exportRequestRef.current !== requestId) {
      return;
    }
    setExporting(false);
    if (!result.ok) {
      setExportError(result.error);
      return;
    }
    try {
      const rendered = result.rendered;
      const left = rendered.buffer.getChannelData(0);
      const right = rendered.buffer.numberOfChannels > 1
        ? rendered.buffer.getChannelData(1)
        : left;
      const encoded = encodeWav([left, right], {
        sampleRate: rendered.sampleRate,
        encoding: request.encoding,
      });
      const fileName = exportFileName(track.id, rendered.range);
      triggerWavDownload(encoded.bytes, fileName);
      setExportResult({
        fileName,
        peak: encoded.peak,
        clipped: encoded.clipped,
        normalizedGain: rendered.normalizedGain,
        durationSeconds: rendered.sourceSeconds + rendered.tailSeconds,
      });
    } catch (error) {
      setExportError(errorMessage(error));
    }
  }

  function handleCancelExport() {
    cancelExportRequest(true);
  }

  function handleStop() {
    clearScrubState();
    playRequestRef.current += 1;
    if (exporting) {
      cancelExportRequest(false);
    }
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

  const hiddenDirty = Boolean(
    draft &&
      dirty &&
      draft.originalId !== null &&
      blocks.some((block) => block.id === draft.originalId) &&
      !filteredBlocks.some((block) => block.id === draft.originalId),
  );

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">str-blocks</span>
          <span className="workspace-name" title="Wybrany folder">
            {workspace.name}
          </span>
        </div>
        <div className="mode-switch" role="group" aria-label="Tryb pracy">
          <button
            type="button"
            className={mode === 'blocks' ? 'active' : ''}
            aria-pressed={mode === 'blocks'}
            onClick={() => setMode('blocks')}
          >
            Bloki
          </button>
          <button
            type="button"
            className={mode === 'tracks' ? 'active' : ''}
            aria-pressed={mode === 'tracks'}
            onClick={() => setMode('tracks')}
          >
            Tracki
          </button>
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

      {mode === 'blocks' ? (
        <div className="workspace workspace--blocks">
          <BlockSidebar
            totalCount={blocks.length}
            visibleCount={filteredBlocks.length}
            query={query}
            onQueryChange={setQuery}
            tags={tags}
            activeTag={effectiveActiveTag}
            onActiveTagChange={setActiveTag}
            issues={listing?.issues ?? []}
            canCollapse={expandedId !== null}
            onNew={handleNewBlock}
            onCollapse={() => setExpandedId(null)}
          />
          <BlockLibrary
            blocks={filteredBlocks}
            totalCount={blocks.length}
            loading={loadingListing}
            hasListing={listing !== null}
            workspaceError={workspaceError}
            onRetry={() => void handleRefresh()}
            expandedId={expandedId}
            newBlockKey={NEW_BLOCK_KEY}
            draft={draft}
            dirty={dirty}
            saving={saving}
            busy={playBusy}
            playing={playing}
            saveError={saveError}
            hiddenDirty={hiddenDirty}
            onShowHidden={() => {
              setQuery('');
              setActiveTag(null);
            }}
            onCollapseHidden={() => setExpandedId(null)}
            onToggleBlock={handleToggleBlock}
            onToggleNew={handleToggleNew}
            onPlayBlock={handlePlayFromList}
            onPlayDraft={handlePlayFromEditor}
            onStop={handleStop}
            onOpenCode={handleOpenCode}
            onChange={handleDraftChange}
            onSave={() => void handleSave()}
            onDiscard={handleDiscard}
            onDelete={() => void handleDelete()}
          />
        </div>
      ) : (
        <div className="workspace">
          <TrackList
            tracks={filteredTracks}
            totalCount={tracks.length}
            query={trackQuery}
            onQueryChange={setTrackQuery}
            selectedId={trackDraft?.originalId ?? null}
            playing={playing}
            busy={playBusy}
            issues={trackListing?.issues ?? []}
            onSelect={handleSelectTrack}
            onPlay={handlePlayTrackFromList}
            onStop={handleStop}
            onNew={handleNewTrack}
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
            {loadingListing && !trackListing ? (
              <p className="muted content-placeholder">Wczytywanie tracków...</p>
            ) : trackDraft ? (
              <TrackEditor
                identity={trackEditor.identity}
                draft={trackDraft}
                blocks={blocks}
                dirty={trackDirty}
                isNew={trackDraft.originalId === null}
                saving={trackSaving}
                busy={playBusy}
                playing={editorTrackPlaying}
                playbackSessionId={editorTrackPlaying ? trackPlaybackSessionId : null}
                getTrackPosition={getTrackPosition}
                error={trackSaveError}
                bufferState={bufferUi}
                bufferRange={bufferRange}
                bufferError={bufferError}
                onBufferChange={handleBufferChange}
                onChange={handleTrackDraftChange}
                onSave={() => void handleSaveTrack()}
                onDelete={() => void handleDeleteTrack()}
                onDiscard={handleDiscardTrack}
                onPlay={handlePlayTrackFromEditor}
                onSeek={(cycle) => void handleSeekTrack(cycle)}
                onStop={handleStop}
                onScrubStart={handleScrubStart}
                onScrubMove={handleScrubMove}
                onScrubEnd={handleScrubEnd}
                onScrubCancel={handleScrubCancel}
                sampleRate={audioEngine.getSampleRate()}
                exporting={exporting}
                exportError={exportError}
                exportResult={exportResult}
                onExport={(request) => void handleExport(request)}
                onCancelExport={handleCancelExport}
              />
            ) : (
              <div className="content-placeholder">
                <p className="muted">
                  {trackListing && trackListing.tracks.length === 0
                    ? 'Ten folder nie ma jeszcze tracków. Stwórz pierwszy po lewej.'
                    : 'Wybierz track z listy albo stwórz nowy.'}
                </p>
              </div>
            )}
          </main>
        </div>
      )}

      <PlayerBar
        playing={playing}
        scrub={scrub}
        busy={playBusy}
        busyLabel={bufferRendering ? 'Renderuję bufor...' : null}
        error={playError}
        getTrackPosition={getTrackPosition}
        onStop={handleStop}
      />

      {codeModal && draft && (
        <CodeEditorModal
          blockName={draft.block.name || draft.block.id}
          initialCode={codeModal.initialCode}
          saving={saving}
          error={saveError}
          onApply={handleApplyCode}
          onSave={(code) => void handleSaveCode(code)}
          onClose={() => setCodeModal(null)}
        />
      )}
    </div>
  );
}
