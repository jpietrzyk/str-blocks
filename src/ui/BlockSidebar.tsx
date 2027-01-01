import type { WorkspaceIssue } from '../storage/workspace';

interface BlockSidebarProps {
  totalCount: number;
  visibleCount: number;
  query: string;
  onQueryChange: (query: string) => void;
  tags: string[];
  activeTag: string | null;
  onActiveTagChange: (tag: string | null) => void;
  issues: WorkspaceIssue[];
  canCollapse: boolean;
  onNew: () => void;
  onCollapse: () => void;
}

export function BlockSidebar({
  totalCount,
  visibleCount,
  query,
  onQueryChange,
  tags,
  activeTag,
  onActiveTagChange,
  issues,
  canCollapse,
  onNew,
  onCollapse,
}: BlockSidebarProps) {
  const filtered = visibleCount !== totalCount || query.trim() !== '' || activeTag !== null;
  return (
    <aside className="sidebar block-sidebar" aria-label="Sterowanie biblioteką bloków">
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
        <div className="library-counts muted" role="status" aria-live="polite">
          {filtered
            ? `Widoczne ${visibleCount} z ${totalCount} bloków`
            : `${totalCount} ${totalCount === 1 ? 'blok' : 'bloków'}`}
        </div>
        <button type="button" onClick={onCollapse} disabled={!canCollapse}>
          Zwiń wszystko
        </button>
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
