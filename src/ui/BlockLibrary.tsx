import type { Block } from '../domain/block';
import type { PlayingState } from './types';
import type { BlockDraft } from './draft';
import { BlockCard } from './BlockCard';

interface BlockLibraryProps {
  blocks: Block[];
  totalCount: number;
  loading: boolean;
  hasListing: boolean;
  workspaceError: string | null;
  onRetry: () => void;
  expandedId: string | null;
  newBlockKey: string;
  draft: BlockDraft | null;
  dirty: boolean;
  saving: boolean;
  busy: boolean;
  playing: PlayingState | null;
  saveError: string | null;
  hiddenDirty: boolean;
  onShowHidden: () => void;
  onCollapseHidden: () => void;
  onToggleBlock: (block: Block) => void;
  onToggleNew: () => void;
  onPlayBlock: (block: Block) => void;
  onPlayDraft: () => void;
  onStop: () => void;
  onOpenCode: () => void;
  onChange: (draft: BlockDraft) => void;
  onSave: () => void;
  onDiscard: () => void;
  onDelete: () => void;
}

function matchesPlaying(playing: PlayingState | null, block: Block): boolean {
  return Boolean(playing && playing.kind === 'block' && playing.id === block.id);
}

export function BlockLibrary({
  blocks,
  totalCount,
  loading,
  hasListing,
  workspaceError,
  onRetry,
  expandedId,
  newBlockKey,
  draft,
  dirty,
  saving,
  busy,
  playing,
  saveError,
  hiddenDirty,
  onShowHidden,
  onCollapseHidden,
  onToggleBlock,
  onToggleNew,
  onPlayBlock,
  onPlayDraft,
  onStop,
  onOpenCode,
  onChange,
  onSave,
  onDiscard,
  onDelete,
}: BlockLibraryProps) {
  const newDraft = draft && draft.originalId === null ? draft : null;
  const newExpanded = newDraft !== null && expandedId === newBlockKey;

  return (
    <main className="block-library" aria-label="Biblioteka bloków">
      <div className="library-head">
        <h2>Bloki</h2>
        <span className="library-summary muted">
          {totalCount === 1 ? '1 blok' : `${totalCount} bloków`}
          {blocks.length !== totalCount ? ` · widoczne ${blocks.length}` : ''}
        </span>
      </div>

      {workspaceError && (
        <div className="alert content-alert" role="alert">
          {workspaceError}{' '}
          <button type="button" onClick={onRetry}>
            Spróbuj ponownie
          </button>
        </div>
      )}

      {hiddenDirty && draft && (
        <div className="hidden-draft-bar" role="status" aria-live="polite">
          <span>
            Edytujesz: <strong>{draft.block.name || draft.block.id}</strong> (ukryty przez filtr)
          </span>
          <span className="hidden-draft-actions">
            <button type="button" onClick={onShowHidden}>
              Pokaż
            </button>
            <button type="button" onClick={onCollapseHidden}>
              Zwiń
            </button>
          </span>
        </div>
      )}

      {loading && !hasListing ? (
        <p className="muted content-placeholder">Wczytywanie bloków...</p>
      ) : (
        <div className="block-library-list" role="list">
          {newDraft && (
            <BlockCard
              key={newBlockKey}
              block={newDraft.block}
              isExpanded={newExpanded}
              isNew
              isDirty={dirty}
              isPlaying={matchesPlaying(playing, newDraft.block)}
              busy={busy}
              saving={saving}
              error={newExpanded ? saveError : null}
              draft={newExpanded ? newDraft : null}
              onToggle={onToggleNew}
              onPlay={() => {
                if (matchesPlaying(playing, newDraft.block)) {
                  onStop();
                } else {
                  onPlayDraft();
                }
              }}
              onStop={onStop}
              onOpenCode={onOpenCode}
              onChange={onChange}
              onSave={onSave}
              onDiscard={onDiscard}
              onDelete={onDelete}
            />
          )}

          {blocks.map((block) => {
            const isExpanded = expandedId === block.id;
            const hasDraft = draft !== null && draft.originalId === block.id;
            const isDirty = hasDraft && dirty;
            const displayBlock = hasDraft && draft ? draft.block : block;
            const isPlaying = matchesPlaying(playing, block);
            return (
              <BlockCard
                key={block.id}
                block={displayBlock}
                isExpanded={isExpanded}
                isNew={false}
                isDirty={isDirty}
                isPlaying={isPlaying}
                busy={busy}
                saving={saving}
                error={isExpanded ? saveError : null}
                draft={isExpanded && hasDraft ? draft : null}
                onToggle={() => onToggleBlock(block)}
                onPlay={() => {
                  if (isPlaying) {
                    onStop();
                  } else if (isExpanded && hasDraft) {
                    onPlayDraft();
                  } else {
                    onPlayBlock(block);
                  }
                }}
                onStop={onStop}
                onOpenCode={onOpenCode}
                onChange={onChange}
                onSave={onSave}
                onDiscard={onDiscard}
                onDelete={onDelete}
              />
            );
          })}

          {blocks.length === 0 && !newDraft && (
            <p className="list-empty muted">
              {totalCount === 0
                ? 'Brak bloków. Stwórz pierwszy blok po lewej.'
                : 'Brak bloków pasujących do filtra.'}
            </p>
          )}
        </div>
      )}
    </main>
  );
}
