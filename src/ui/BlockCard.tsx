import { useId } from 'react';
import type { Block } from '../domain/block';
import { BlockMetaForm } from './BlockMetaForm';
import { CodePreview } from './CodePreview';
import type { BlockDraft } from './draft';

interface BlockCardProps {
  block: Block;
  isExpanded: boolean;
  isNew: boolean;
  isDirty: boolean;
  isPlaying: boolean;
  busy: boolean;
  saving: boolean;
  error: string | null;
  draft: BlockDraft | null;
  onToggle: () => void;
  onPlay: () => void;
  onStop: () => void;
  onOpenCode: () => void;
  onChange: (draft: BlockDraft) => void;
  onSave: () => void;
  onDiscard: () => void;
  onDelete: () => void;
}

function codeSnippet(code: string): string {
  const lines = code.split('\n');
  const snippet = lines.slice(0, 3).join('\n');
  if (lines.length > 3) {
    return `${snippet}\n…`;
  }
  return snippet;
}

export function BlockCard({
  block,
  isExpanded,
  isNew,
  isDirty,
  isPlaying,
  busy,
  saving,
  error,
  draft,
  onToggle,
  onPlay,
  onStop,
  onOpenCode,
  onChange,
  onSave,
  onDiscard,
  onDelete,
}: BlockCardProps) {
  const bodyId = useId();
  const displayBlock = draft?.block ?? block;
  const lineCount = displayBlock.code ? displayBlock.code.split('\n').length : 0;

  return (
    <article
      className={`block-card ${isExpanded ? 'expanded' : ''} ${isDirty ? 'dirty' : ''}`}
      role="listitem"
      aria-label={displayBlock.name || displayBlock.id || 'Blok'}
    >
      <div className="block-card-head">
        <button
          type="button"
          className="block-card-toggle"
          aria-expanded={isExpanded}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          <span className="block-card-chevron" aria-hidden="true">
            {isExpanded ? '▾' : '▸'}
          </span>
          <span className="block-card-summary">
            <span className="block-card-title-row">
              <span className="block-name">{displayBlock.name || '(bez nazwy)'}</span>
              {isNew && <span className="badge new">Nowy</span>}
              {isDirty && <span className="badge dirty">Niezapisane zmiany</span>}
              {isPlaying && <span className="badge playing">Gra</span>}
            </span>
            <span className="block-meta">
              <code>{displayBlock.id || '(brak id)'}</code>
              {displayBlock.role && <span> · {displayBlock.role}</span>}
              {displayBlock.cpm !== undefined && <span> · {displayBlock.cpm} CPM</span>}
              {displayBlock.bpmHint !== undefined && <span> · {displayBlock.bpmHint} BPM</span>}
              {!isExpanded && lineCount > 0 && <span> · {lineCount} linii kodu</span>}
            </span>
            {displayBlock.tags.length > 0 && (
              <span className="block-tags">
                {displayBlock.tags.map((tag) => (
                  <span key={tag} className="tag">
                    {tag}
                  </span>
                ))}
              </span>
            )}
            {!isExpanded && displayBlock.code.trim() && (
              <code className="block-card-snippet">{codeSnippet(displayBlock.code)}</code>
            )}
          </span>
        </button>
        <div className="block-card-actions">
          <button
            type="button"
            className={`play-button ${isPlaying ? 'stop' : ''}`}
            onClick={() => (isPlaying ? onStop() : onPlay())}
            disabled={busy && !isPlaying}
            aria-label={isPlaying ? `Zatrzymaj ${displayBlock.name}` : `Zagraj ${displayBlock.name}`}
            title={isPlaying ? 'Stop' : 'Zagraj'}
          >
            {isPlaying ? '■' : '▶'}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="block-card-body" id={bodyId}>
          {draft && (
            <>
              <BlockMetaForm
                draft={draft}
                dirty={isDirty}
                isNew={isNew}
                saving={saving}
                busy={busy}
                playing={isPlaying}
                error={error}
                onChange={onChange}
                onSave={onSave}
                onDelete={onDelete}
                onDiscard={onDiscard}
                onPlay={onPlay}
                onStop={onStop}
              />
              <CodePreview
                code={draft.block.code}
                blockName={displayBlock.name || displayBlock.id}
                onEdit={onOpenCode}
              />
            </>
          )}
        </div>
      )}
    </article>
  );
}
