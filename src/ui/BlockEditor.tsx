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
          <h2>{block.name.trim() || block.id.trim() || 'Nowy blok'}</h2>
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
        <label className="field">
          <span>Nazwa</span>
          <input
            type="text"
            value={block.name}
            onChange={(event) => onChange(updateBlockName(draft, event.target.value))}
          />
        </label>
        <div className="field">
          <div className="field-head">
            <label htmlFor="block-id">Id (nazwa pliku)</label>
            <button
              type="button"
              className="field-reset"
              onClick={() => onChange(applyBlockIdFromName(draft))}
            >
              Utwórz ID na podstawie nazwy
            </button>
          </div>
          <input
            id="block-id"
            type="text"
            className="mono"
            value={block.id}
            onChange={(event) => onChange(updateBlockId(draft, event.target.value))}
          />
        </div>
        <label className="field">
          <span>Rola</span>
          <input
            type="text"
            placeholder="np. bass, drums"
            value={block.role ?? ''}
            onChange={(event) => updateBlock({ role: event.target.value || undefined })}
          />
        </label>
        <div className="field">
          <label htmlFor="block-cpm">CPM</label>
          <input
            id="block-cpm"
            type="text"
            inputMode="decimal"
            placeholder="np. 32"
            value={draft.cpmText}
            onChange={(event) => onChange(updateCpmText(draft, event.target.value))}
          />
          <span className="field-hint">Cyki na minutę — źródło prawdy tempa (cps = cpm / 60).</span>
        </div>
        <div className="field">
          <div className="field-head">
            <label htmlFor="block-bpm">BPM</label>
            {draft.bpmOverridden ? (
              <button
                type="button"
                className="field-reset"
                onClick={() => onChange(resetBpmOverride(draft))}
                disabled={!isValidTempo(cpmValue)}
              >
                Przywróć z CPM
              </button>
            ) : (
              <span className="field-hint">z CPM</span>
            )}
          </div>
          <input
            id="block-bpm"
            type="text"
            inputMode="decimal"
            placeholder="np. 128"
            value={draft.bpmText}
            onChange={(event) => onChange(updateBpmText(draft, event.target.value))}
          />
          <span className="field-hint">Opis tempa. Możesz nadpisać wartość wyliczoną z CPM.</span>
        </div>
        <label className="field field-wide">
          <span>Tagi (oddzielone przecinkami)</span>
          <input
            type="text"
            placeholder="np. acid, loop"
            value={draft.tagsText}
            onChange={(event) => onChange({ ...draft, tagsText: event.target.value })}
          />
        </label>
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
