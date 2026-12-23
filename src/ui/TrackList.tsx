import type { Track } from '../domain/track';
import type { WorkspaceIssue } from '../storage/workspace';
import type { PlayingState } from './types';

interface TrackListProps {
  tracks: Track[];
  totalCount: number;
  query: string;
  onQueryChange: (query: string) => void;
  selectedId: string | null;
  playing: PlayingState | null;
  busy: boolean;
  issues: WorkspaceIssue[];
  onSelect: (track: Track) => void;
  onPlay: (track: Track) => void;
  onStop: () => void;
  onNew: () => void;
}

export function TrackList({
  tracks,
  totalCount,
  query,
  onQueryChange,
  selectedId,
  playing,
  busy,
  issues,
  onSelect,
  onPlay,
  onStop,
  onNew,
}: TrackListProps) {
  return (
    <aside className="sidebar" aria-label="Lista tracków">
      <div className="sidebar-top">
        <button type="button" className="primary new-block-button" onClick={onNew}>
          + Nowy track
        </button>
        <input
          type="search"
          className="search-input"
          placeholder="Szukaj tracków..."
          aria-label="Szukaj tracków"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </div>

      <div className="block-list" role="list">
        {tracks.length === 0 ? (
          <p className="list-empty muted">
            {totalCount === 0 ? 'Brak tracków. Stwórz pierwszy track.' : 'Brak tracków pasujących do filtra.'}
          </p>
        ) : (
          tracks.map((track) => {
            const isPlaying = playing?.kind === 'track' && playing.source === 'track-list' && playing.id === track.id;
            const isSelected = selectedId === track.id;
            const totalLength = track.sections.reduce((sum, section) => sum + section.length, 0);
            return (
              <div key={track.id} className={`block-item ${isSelected ? 'selected' : ''}`} role="listitem">
                <button
                  type="button"
                  className="block-select"
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => onSelect(track)}
                >
                  <span className="block-name">{track.name}</span>
                  <span className="block-meta">
                    <code>{track.id}</code>
                    <span> · {track.sections.length} sekcji</span>
                    <span> · {totalLength} cykli</span>
                    <span> · {track.cpm} CPM</span>
                  </span>
                </button>
                <button
                  type="button"
                  className={`play-button ${isPlaying ? 'stop' : ''}`}
                  onClick={() => (isPlaying ? onStop() : onPlay(track))}
                  disabled={busy && !isPlaying}
                  aria-label={isPlaying ? `Zatrzymaj ${track.name}` : `Zagraj ${track.name}`}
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
          <strong>Problemy z plikami tracków ({issues.length}):</strong>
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
