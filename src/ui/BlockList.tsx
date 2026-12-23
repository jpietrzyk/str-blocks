import type { Block } from '../domain/block';
import type { WorkspaceIssue } from '../storage/workspace';
import type { PlayingState } from './types';

interface BlockListProps {
  blocks: Block[];
  totalCount: number;
  query: string;
  onQueryChange: (query: string) => void;
  tags: string[];
  activeTag: string | null;
  onActiveTagChange: (tag: string | null) => void;
  selectedId: string | null;
  playing: PlayingState | null;
  busy: boolean;
  issues: WorkspaceIssue[];
  onSelect: (block: Block) => void;
  onPlay: (block: Block) => void;
  onStop: () => void;
  onNew: () => void;
}

export function BlockList({
  blocks,
  totalCount,
  query,
  onQueryChange,
  tags,
  activeTag,
  onActiveTagChange,
  selectedId,
  playing,
  busy,
  issues,
  onSelect,
  onPlay,
  onStop,
  onNew,
}: BlockListProps) {
  return (
    <aside className="sidebar" aria-label="Biblioteka bloków">
      <div className="sidebar-top">
        <button type="button" className="primary new-block-button" onClick={onNew}>
          + Nowy blok
        </button>
        <input
          type="search"
          className="search-input"
          placeholder="Szukaj bloków..."
          aria-label="Szukaj bloków"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
        {tags.length > 0 && (
          <div className="tag-filter" role="group" aria-label="Filtruj po tagach">
            {tags.map((tag) => (
              <button
                key={tag}
                type="button"
                className={`tag-chip ${activeTag === tag ? 'active' : ''}`}
                aria-pressed={activeTag === tag}
                onClick={() => onActiveTagChange(activeTag === tag ? null : tag)}
              >
                {tag}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="block-list" role="list">
        {blocks.length === 0 ? (
          <p className="list-empty muted">
            {totalCount === 0 ? 'Brak bloków. Stwórz pierwszy blok.' : 'Brak bloków pasujących do filtra.'}
          </p>
        ) : (
          blocks.map((block) => {
            const isPlaying = playing?.kind === 'block' && playing.source === 'list' && playing.id === block.id;
            const isSelected = selectedId === block.id;
            return (
              <div key={block.id} className={`block-item ${isSelected ? 'selected' : ''}`} role="listitem">
                <button
                  type="button"
                  className="block-select"
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => onSelect(block)}
                >
                  <span className="block-name">{block.name}</span>
                  <span className="block-meta">
                    <code>{block.id}</code>
                    {block.role && <span> · {block.role}</span>}
                    {block.cpm !== undefined && <span> · {block.cpm} CPM</span>}
                    {block.bpmHint !== undefined && <span> · {block.bpmHint} BPM</span>}
                  </span>
                  {block.tags.length > 0 && (
                    <span className="block-tags">
                      {block.tags.map((tag) => (
                        <span key={tag} className="tag">
                          {tag}
                        </span>
                      ))}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className={`play-button ${isPlaying ? 'stop' : ''}`}
                  onClick={() => (isPlaying ? onStop() : onPlay(block))}
                  disabled={busy && !isPlaying}
                  aria-label={isPlaying ? `Zatrzymaj ${block.name}` : `Zagraj ${block.name}`}
                  title={isPlaying ? 'Stop' : 'Zagraj'}
                >
                  {isPlaying ? '■' : '▶'}
                </button>
              </div>
            );
          })
        )}
      </div>

      {issues.length > 0 && (
        <div className="issues" role="status">
          <strong>Problemy z plikami ({issues.length}):</strong>
          <ul>
            {issues.map((issue) => (
              <li key={issue.fileName}>
                <code>{issue.fileName}</code>: {issue.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}
