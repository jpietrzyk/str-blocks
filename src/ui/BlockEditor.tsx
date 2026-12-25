import { isValidTempo } from '../domain/tempo';
import { CodeEditor } from './CodeEditor';
import {
  applyBlockIdFromName,
  parseCpmInput,
  resetBpmOverride,
  updateBlockId,
  updateBlockName,
  updateBpmText,
  updateCpmText,
  type BlockDraft,
} from './draft';

interface BlockEditorProps {
  draft: BlockDraft;
  dirty: boolean;
  isNew: boolean;
  saving: boolean;
  busy: boolean;
  playing: boolean;
  error: string | null;
  onChange: (draft: BlockDraft) => void;
  onSave: () => void;
  onDelete: () => void;
  onDiscard: () => void;
  onPlay: () => void;
  onStop: () => void;
}

export function BlockEditor({
  draft,
  dirty,
  isNew,
  saving,
  busy,
  playing,
  error,
  onChange,
  onSave,
  onDelete,
  onDiscard,
  onPlay,
  onStop,
}: BlockEditorProps) {
  const block = draft.block;
  const cpmValue = parseCpmInput(draft.cpmText);
  const updateBlock = (patch: Partial<BlockDraft['block']>) => {
    onChange({ ...draft, block: { ...block, ...patch } });
  };

  return (
    <section className="editor" aria-label="Edytor bloku">
      <form
        className="editor-toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <div className="editor-title">
          <div className="identity-row">
            <div className="field field-inline identity-name">
              <input
                type="text"
                aria-label="Nazwa"
                value={block.name}
                onChange={(event) => onChange(updateBlockName(draft, event.target.value))}
              />
            </div>
            <div className="field field-inline identity-id">
              <input
                id="block-id"
                type="text"
                className="mono"
                aria-label="Id (nazwa pliku)"
                value={block.id}
                onChange={(event) => onChange(updateBlockId(draft, event.target.value))}
              />
              <button
                type="button"
                className="field-reset"
                title="Utwórz ID na podstawie nazwy"
                aria-label="Utwórz ID na podstawie nazwy"
                onClick={() => onChange(applyBlockIdFromName(draft))}
              >
                Utwórz ID
              </button>
            </div>
            <div className="field field-inline identity-cpm">
              <label htmlFor="block-cpm">CPM</label>
              <input
                id="block-cpm"
                type="text"
                inputMode="decimal"
                placeholder="np. 32"
                title="Cyki na minutę — źródło prawdy tempa (cps = cpm / 60)."
                value={draft.cpmText}
                onChange={(event) => onChange(updateCpmText(draft, event.target.value))}
              />
            </div>
            <div className="field field-inline identity-bpm">
              <label htmlFor="block-bpm">BPM</label>
              <input
                id="block-bpm"
                type="text"
                inputMode="decimal"
                placeholder="np. 128"
                title="Opis tempa. Możesz nadpisać wartość wyliczoną z CPM."
                value={draft.bpmText}
                onChange={(event) => onChange(updateBpmText(draft, event.target.value))}
              />
              {draft.bpmOverridden && (
                <button
                  type="button"
                  className="field-reset"
                  title="Przywróć z CPM"
                  aria-label="Przywróć z CPM"
                  onClick={() => onChange(resetBpmOverride(draft))}
                  disabled={!isValidTempo(cpmValue)}
                >
                  ↺
                </button>
              )}
            </div>
          </div>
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
          <button type="button" onClick={onPlay} disabled={busy || !block.code.trim()}>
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

      <div className="metadata-grid">
        <div className="details-row">
          <label className="field field-inline details-role">
            <span>Rola</span>
            <input
              type="text"
              placeholder="np. bass, drums"
              value={block.role ?? ''}
              onChange={(event) => updateBlock({ role: event.target.value || undefined })}
            />
          </label>
          <label className="field field-inline">
            <span>Tagi</span>
            <input
              type="text"
              aria-label="Tagi (oddzielone przecinkami)"
              placeholder="np. acid, loop"
              value={draft.tagsText}
              onChange={(event) => onChange({ ...draft, tagsText: event.target.value })}
            />
          </label>
        </div>
        <label className="field field-wide">
          <span>Notatki</span>
          <textarea
            rows={2}
            value={block.notes ?? ''}
            onChange={(event) => updateBlock({ notes: event.target.value || undefined })}
          />
        </label>
      </div>

      <div className="code-section">
        <div className="code-header">
          <span>Kod Strudel</span>
          <span className="hint">
            Wyrażenie zwracające pattern — bez <code>.play()</code> i <code>setcps()</code>.
          </span>
        </div>
        <CodeEditor
          value={block.code}
          onChange={(code) => updateBlock({ code })}
          ariaLabel="Kod bloku Strudel"
        />
      </div>
    </section>
  );
}
