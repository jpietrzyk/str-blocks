import { CodeEditor } from './CodeEditor';
import type { BlockDraft } from './draft';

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
            onChange={(event) => updateBlock({ name: event.target.value })}
          />
        </label>
        <label className="field">
          <span>Id (nazwa pliku)</span>
          <input
            type="text"
            className="mono"
            value={block.id}
            onChange={(event) => updateBlock({ id: event.target.value })}
          />
        </label>
        <label className="field">
          <span>Rola</span>
          <input
            type="text"
            placeholder="np. bass, drums"
            value={block.role ?? ''}
            onChange={(event) => updateBlock({ role: event.target.value || undefined })}
          />
        </label>
        <label className="field">
          <span>BPM</span>
          <input
            type="text"
            inputMode="decimal"
            placeholder="np. 132"
            value={draft.bpmText}
            onChange={(event) => onChange({ ...draft, bpmText: event.target.value })}
          />
        </label>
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
