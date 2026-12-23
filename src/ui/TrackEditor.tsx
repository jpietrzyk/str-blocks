import type { Block } from '../domain/block';
import type { TrackDraft } from './trackDraft';
import {
  addSectionDraft,
  duplicateSection,
  moveSection,
  removeSection,
  toggleSectionBlock,
  updateSection,
} from './trackDraft';

interface TrackEditorProps {
  draft: TrackDraft;
  blocks: Block[];
  dirty: boolean;
  isNew: boolean;
  saving: boolean;
  busy: boolean;
  playing: boolean;
  error: string | null;
  onChange: (draft: TrackDraft) => void;
  onSave: () => void;
  onDelete: () => void;
  onDiscard: () => void;
  onPlay: () => void;
  onStop: () => void;
}

export function TrackEditor({
  draft,
  blocks,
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
}: TrackEditorProps) {
  const blockIds = new Set(blocks.map((block) => block.id));
  const missingBlocks = [
    ...new Set(draft.sections.flatMap((section) => section.blocks).filter((id) => !blockIds.has(id))),
  ];
  const totalLength = draft.sections.reduce((sum, section) => {
    const value = Number(section.lengthText.trim().replace(',', '.'));
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);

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
          <button type="button" onClick={onPlay} disabled={busy}>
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
            onChange={(event) => onChange({ ...draft, name: event.target.value })}
          />
        </label>
        <label className="field">
          <span>Id (nazwa pliku)</span>
          <input
            type="text"
            className="mono"
            value={draft.id}
            onChange={(event) => onChange({ ...draft, id: event.target.value })}
          />
        </label>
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

      <div className="sections-section">
        <div className="sections-header">
          <h3>Sekcje</h3>
          <button type="button" onClick={() => onChange(addSectionDraft(draft))}>
            + Dodaj sekcję
          </button>
        </div>

        {draft.sections.length === 0 ? (
          <p className="muted">Brak sekcji. Dodaj pierwszą sekcję.</p>
        ) : (
          <div className="sections-list">
            {draft.sections.map((section, index) => (
              <section key={index} className="section-card" aria-label={`Sekcja ${index + 1}`}>
                <div className="section-card-head">
                  <strong>Sekcja {index + 1}</strong>
                  <div className="section-actions">
                    <button
                      type="button"
                      onClick={() => onChange(moveSection(draft, index, -1))}
                      disabled={index === 0}
                      aria-label={`Przesuń sekcję ${index + 1} w górę`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => onChange(moveSection(draft, index, 1))}
                      disabled={index === draft.sections.length - 1}
                      aria-label={`Przesuń sekcję ${index + 1} w dół`}
                    >
                      ↓
                    </button>
                    <button type="button" onClick={() => onChange(duplicateSection(draft, index))}>
                      Duplikuj
                    </button>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => onChange(removeSection(draft, index))}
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
                    <span>Długość sekcji {index + 1} (cykle)</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={section.lengthText}
                      onChange={(event) => onChange(updateSection(draft, index, { lengthText: event.target.value }))}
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
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
