import { useMemo, useState } from 'react';
import type { Block } from '../domain/block';
import type { BufferRenderRange } from '../domain/bufferPlayback';
import { clampStartCycle, type PlaybackPosition } from '../domain/playback';
import { snapScrubCycle } from '../domain/scrub';
import { validateTrackForSave } from '../domain/track';
import { BufferPanel } from './BufferPanel';
import { Timeline } from './Timeline';
import { clampCycleToBuffer, type BufferPlaybackUiState } from './bufferUi';
import type { TrackDraft, TrackSectionDraft } from './trackDraft';
import {
  addSectionDraft,
  applyTrackIdFromName,
  buildTrackFromDraft,
  draftTimelineLength,
  duplicateSection,
  parseLengthInput,
  removeSection,
  sectionLength,
  sectionStart,
  toggleSectionBlock,
  updateSection,
  updateTrackId,
  updateTrackName,
} from './trackDraft';

function parseStartCycleText(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : undefined;
}

function startCycleError(totalLength: number): string {
  if (totalLength <= 0) {
    return 'Track nie ma jeszcze żadnych cykli.';
  }
  return `Cykl startu musi być liczbą całkowitą z zakresu 0–${totalLength - 1}.`;
}

interface StartTargetState {
  identity: number;
  totalLength: number;
  text: string;
  cycle: number;
  error: string | null;
}

function normalizeStartTarget(
  state: StartTargetState,
  identity: number,
  totalLength: number,
): StartTargetState {
  let next =
    state.identity !== identity
      ? { ...state, identity, totalLength: 0, text: '0', cycle: 0, error: null }
      : state;
  if (next.totalLength !== totalLength) {
    const max = Math.max(totalLength - 1, 0);
    if (totalLength <= 0) {
      next = { ...next, identity, totalLength, text: '0', cycle: 0, error: null };
    } else if (next.cycle > max) {
      next = { ...next, identity, totalLength, text: String(max), cycle: max, error: null };
    } else {
      const parsed = parseStartCycleText(next.text);
      if (parsed === undefined) {
        next = {
          ...next,
          identity,
          totalLength,
          error: next.error ? startCycleError(totalLength) : null,
        };
      } else if (parsed > max) {
        next = { ...next, identity, totalLength, text: String(max), cycle: max, error: null };
      } else {
        next = { ...next, identity, totalLength, cycle: parsed, error: null };
      }
    }
  } else if (next.identity !== identity) {
    next = { ...next, identity };
  }
  return next;
}

interface TrackEditorProps {
  identity: number;
  draft: TrackDraft;
  blocks: Block[];
  dirty: boolean;
  isNew: boolean;
  saving: boolean;
  busy: boolean;
  playing: boolean;
  playbackSessionId: number | null;
  getTrackPosition: () => PlaybackPosition | null;
  error: string | null;
  bufferState: BufferPlaybackUiState;
  bufferRange: BufferRenderRange | null;
  bufferError: string | null;
  onBufferChange: (next: BufferPlaybackUiState) => void;
  onChange: (draft: TrackDraft) => void;
  onSave: () => void;
  onDelete: () => void;
  onDiscard: () => void;
  onPlay: (startCycle: number) => void;
  onSeek: (cycle: number) => void;
  onStop: () => void;
  onScrubStart: (cycle: number) => void;
  onScrubMove: (cycle: number) => void;
  onScrubEnd: (cycle: number) => void;
  onScrubCancel: () => void;
}

export function TrackEditor({
  identity,
  draft,
  blocks,
  dirty,
  isNew,
  saving,
  busy,
  playing,
  playbackSessionId,
  getTrackPosition,
  error,
  bufferState,
  bufferRange,
  bufferError,
  onBufferChange,
  onChange,
  onSave,
  onDelete,
  onDiscard,
  onPlay,
  onSeek,
  onStop,
  onScrubStart,
  onScrubMove,
  onScrubEnd,
  onScrubCancel,
}: TrackEditorProps) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [startTarget, setStartTarget] = useState<StartTargetState>({
    identity,
    totalLength: 0,
    text: '0',
    cycle: 0,
    error: null,
  });
  const blockIds = new Set(blocks.map((block) => block.id));
  const missingBlocks = [
    ...new Set(draft.sections.flatMap((section) => section.blocks).filter((id) => !blockIds.has(id))),
  ];
  const totalLength = draftTimelineLength(draft);
  const cycleTotal = Number.isFinite(totalLength) && totalLength > 0 ? Math.floor(totalLength) : 0;
  const maxStartCycle = Math.max(cycleTotal - 1, 0);
  const currentStart = normalizeStartTarget(startTarget, identity, cycleTotal);
  const bufferedStartCycle = bufferRange
    ? clampCycleToBuffer(currentStart.cycle, bufferRange)
    : currentStart.cycle;
  const startText =
    bufferedStartCycle !== currentStart.cycle
      ? String(bufferedStartCycle)
      : currentStart.text;
  const startCycle = bufferedStartCycle;
  const startError = currentStart.error;
  const validationErrors = useMemo(
    () => validateTrackForSave(buildTrackFromDraft(draft)),
    [draft],
  );
  const minStartCycle = bufferRange?.fromCycle ?? 0;
  const maxBufferedStartCycle = bufferRange
    ? Math.max(bufferRange.fromCycle, bufferRange.toCycle - 1)
    : maxStartCycle;

  function updateStartTarget(patch: Partial<Pick<StartTargetState, 'text' | 'cycle' | 'error'>>) {
    setStartTarget({
      ...currentStart,
      identity,
      totalLength: cycleTotal,
      ...patch,
    });
  }

  function startRangeError(): string {
    if (cycleTotal <= 0) {
      return startCycleError(cycleTotal);
    }
    if (bufferRange) {
      return `Cykl startu musi należeć do zakresu bufora ${bufferRange.fromCycle}–${
        bufferRange.toCycle - 1
      }.`;
    }
    return startCycleError(cycleTotal);
  }

  function sanitizeStartCycle(cycle: number): number {
    const base = clampStartCycle(cycle, cycleTotal);
    return bufferRange ? clampCycleToBuffer(base, bufferRange) : base;
  }

  function handleStartTextChange(text: string) {
    const parsed = parseStartCycleText(text);
    if (
      cycleTotal <= 0 ||
      parsed === undefined ||
      parsed > maxStartCycle ||
      parsed < minStartCycle ||
      parsed > maxBufferedStartCycle
    ) {
      updateStartTarget({ text, error: startRangeError() });
      return;
    }
    updateStartTarget({ text, cycle: parsed, error: null });
  }

  function commitStartCycle(cycle: number, seek: boolean) {
    const clamped = sanitizeStartCycle(cycle);
    updateStartTarget({ text: String(clamped), cycle: clamped, error: null });
    if (seek && playing) {
      onSeek(clamped);
    }
  }

  function handleCommitSeek() {
    const parsed = parseStartCycleText(startText);
    if (
      cycleTotal <= 0 ||
      parsed === undefined ||
      parsed > maxStartCycle ||
      parsed < minStartCycle ||
      parsed > maxBufferedStartCycle
    ) {
      updateStartTarget({ error: startRangeError() });
      return;
    }
    commitStartCycle(parsed, true);
  }

  function handlePlayClick() {
    if (startError || bufferError) {
      return;
    }
    onPlay(startCycle);
  }

  function handleAddSection() {
    const next = addSectionDraft(draft);
    onChange(next);
    setSelectedIndex(next.sections.length - 1);
  }

  function handleDuplicateSection(index: number) {
    onChange(duplicateSection(draft, index));
    setSelectedIndex(index + 1);
  }

  function handleRemoveSection(index: number) {
    onChange(removeSection(draft, index));
    setSelectedIndex((current) => {
      if (current === null) {
        return null;
      }
      if (current === index) {
        return null;
      }
      return current > index ? current - 1 : current;
    });
  }

  function handleStopChange(section: TrackSectionDraft, index: number, stopText: string) {
    const stop = parseLengthInput(stopText);
    const start = sectionStart(section) ?? 0;
    const lengthText = stop === undefined ? '' : String(stop - start);
    onChange(updateSection(draft, index, { lengthText }));
  }

  function handleClipChange(index: number, start: number, length: number) {
    onChange(updateSection(draft, index, { startText: String(start), lengthText: String(length) }));
  }

  return (
    <section className="editor" aria-label="Edytor tracka">
      <form
        className="editor-toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <div className="editor-title">
          <h2>{draft.name.trim() || draft.id.trim() || 'Nowy track'}</h2>
          <div className="editor-badges">
            {dirty ? (
              <span className="badge dirty">Niezapisane zmiany</span>
            ) : (
              <span className="badge saved">Zapisano</span>
            )}
            {playing && <span className="badge playing">Gra</span>}
          </div>
        </div>
        <div className="editor-actions">
          <label className="field track-start-field">
            <span>Start / szukaj (cykl)</span>
            <input
              type="text"
              inputMode="numeric"
              value={startText}
              aria-invalid={startError ? true : undefined}
              onChange={(event) => handleStartTextChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  handleCommitSeek();
                }
              }}
            />
            {startError && (
              <span className="field-error" role="alert">
                {startError}
              </span>
            )}
          </label>
          {playing && (
            <button type="button" onClick={handleCommitSeek} disabled={startError !== null}>
              Przejdź
            </button>
          )}
          <button
            type="button"
            onClick={handlePlayClick}
            disabled={busy || startError !== null || bufferError !== null}
          >
            ▶ Zagraj
          </button>
          {playing && (
            <button type="button" onClick={onStop}>
              ■ Stop
            </button>
          )}
          <button type="submit" className="primary" disabled={!dirty || saving}>
            {saving ? 'Zapisywanie...' : 'Zapisz'}
          </button>
          <button type="button" onClick={onDiscard} disabled={!dirty || saving}>
            Porzuć zmiany
          </button>
          {!isNew && (
            <button type="button" className="danger" onClick={onDelete} disabled={saving}>
              Usuń
            </button>
          )}
        </div>
      </form>

      {error && (
        <p className="alert editor-alert" role="alert">
          {error}
        </p>
      )}

      {missingBlocks.length > 0 && (
        <p className="track-warning" role="status">
          Brakujące bloki: {missingBlocks.map((id) => <code key={id}>{id}</code>)}
        </p>
      )}

      <div className="metadata-grid">
        <label className="field">
          <span>Nazwa</span>
          <input
            type="text"
            value={draft.name}
            onChange={(event) => onChange(updateTrackName(draft, event.target.value))}
          />
        </label>
        <div className="field">
          <div className="field-head">
            <label htmlFor="track-id">Id (nazwa pliku)</label>
            <button
              type="button"
              className="field-reset"
              onClick={() => onChange(applyTrackIdFromName(draft))}
            >
              Utwórz ID na podstawie nazwy
            </button>
          </div>
          <input
            id="track-id"
            type="text"
            className="mono"
            value={draft.id}
            onChange={(event) => onChange(updateTrackId(draft, event.target.value))}
          />
        </div>
        <div className="field">
          <label htmlFor="track-cpm">CPM</label>
          <input
            id="track-cpm"
            type="text"
            inputMode="decimal"
            placeholder="np. 30"
            value={draft.cpmText}
            onChange={(event) => onChange({ ...draft, cpmText: event.target.value })}
          />
          <span className="field-hint">Tempo całego tracka — nadpisuje tempo bloków.</span>
        </div>
        <div className="field">
          <span>Podsumowanie</span>
          <span className="track-summary">
            {draft.sections.length} sekcji · {totalLength} cykli (takty 4/4)
          </span>
        </div>
      </div>

      <Timeline
        draft={draft}
        selectedIndex={selectedIndex}
        onSelect={setSelectedIndex}
        onChangeClip={handleClipChange}
        playbackSessionId={playbackSessionId}
        getTrackPosition={getTrackPosition}
        startCycle={startCycle}
        onSeek={(cycle) => commitStartCycle(cycle, true)}
        onSeekPreview={(cycle) => commitStartCycle(cycle, false)}
        onScrubStart={onScrubStart}
        onScrubMove={onScrubMove}
        onScrubEnd={(cycle) => {
          commitStartCycle(snapScrubCycle(cycle, cycleTotal), false);
          onScrubEnd(cycle);
        }}
        onScrubCancel={onScrubCancel}
        bufferRange={bufferRange}
      />

      <BufferPanel
        state={bufferState}
        totalLength={cycleTotal}
        error={bufferError}
        onChange={onBufferChange}
      />

      {validationErrors.length > 0 && (
        <div className="track-warning track-validation" role="status">
          {validationErrors.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      )}

      <div className="sections-section">
        <div className="sections-header">
          <h3>Klipy / sekcje</h3>
          <button type="button" onClick={handleAddSection}>
            + Dodaj sekcję
          </button>
        </div>

        {draft.sections.length === 0 ? (
          <p className="muted">Brak sekcji. Dodaj pierwszą sekcję.</p>
        ) : (
          <div className="sections-list">
            {draft.sections.map((section, index) => {
              const start = sectionStart(section);
              const length = sectionLength(section);
              const stop = start !== undefined && length !== undefined ? start + length : undefined;
              const selected = selectedIndex === index;
              return (
                <section
                  key={index}
                  className={`section-card ${selected ? 'selected' : ''}`}
                  aria-label={`Sekcja ${index + 1}`}
                  aria-current={selected ? 'true' : undefined}
                >
                  <div className="section-card-head">
                    <strong>Sekcja {index + 1}</strong>
                    <div className="section-actions">
                      <button type="button" onClick={() => handleDuplicateSection(index)}>
                        Duplikuj
                      </button>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => handleRemoveSection(index)}
                        aria-label={`Usuń sekcję ${index + 1}`}
                      >
                        Usuń
                      </button>
                    </div>
                  </div>

                  <div className="section-fields">
                    <label className="field">
                      <span>Nazwa sekcji {index + 1}</span>
                      <input
                        type="text"
                        placeholder={`Sekcja ${index + 1}`}
                        value={section.name}
                        onChange={(event) => onChange(updateSection(draft, index, { name: event.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>Start sekcji {index + 1} (cykle)</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={section.startText}
                        onChange={(event) =>
                          onChange(updateSection(draft, index, { startText: event.target.value }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Długość sekcji {index + 1} (cykle)</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={section.lengthText}
                        onChange={(event) =>
                          onChange(updateSection(draft, index, { lengthText: event.target.value }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Koniec sekcji {index + 1} (cykle)</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={stop === undefined ? '' : String(stop)}
                        onChange={(event) => handleStopChange(section, index, event.target.value)}
                      />
                    </label>
                  </div>

                  <div className="section-blocks">
                    <span className="field-hint">Bloki w tej sekcji (grają równocześnie):</span>
                    {blocks.length === 0 ? (
                      <p className="muted">Brak dostępnych bloków w bibliotece.</p>
                    ) : (
                      <div className="block-picker">
                        {blocks.map((block) => (
                          <label key={block.id} className="block-option">
                            <input
                              type="checkbox"
                              checked={section.blocks.includes(block.id)}
                              onChange={() => onChange(toggleSectionBlock(draft, index, block.id))}
                            />
                            <span>{block.name}</span>
                            <code>{block.id}</code>
                          </label>
                        ))}
                      </div>
                    )}
                    {section.blocks.some((id) => !blockIds.has(id)) && (
                      <div className="missing-blocks">
                        {section.blocks
                          .filter((id) => !blockIds.has(id))
                          .map((id) => (
                            <span key={id} className="missing-block">
                              Brak: <code>{id}</code>
                              <button
                                type="button"
                                aria-label={`Usuń brakujący blok ${id}`}
                                onClick={() =>
                                  onChange(
                                    updateSection(draft, index, {
                                      blocks: section.blocks.filter((blockId) => blockId !== id),
                                    }),
                                  )
                                }
                              >
                                ×
                              </button>
                            </span>
                          ))}
                      </div>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
