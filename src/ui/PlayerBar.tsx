import type { PlayingState } from './types';

interface PlayerBarProps {
  playing: PlayingState | null;
  busy: boolean;
  error: string | null;
  onStop: () => void;
}

export function PlayerBar({ playing, busy, error, onStop }: PlayerBarProps) {
  return (
    <footer className="player-bar">
      <div className="player-row">
        <div className="player-status" role="status">
          <span className={`status-dot ${playing ? 'on' : ''}`} aria-hidden="true" />
          {busy ? (
            'Uruchamianie...'
          ) : playing ? (
            <>
              Gra: <strong>{playing.name}</strong>
              {playing.kind === 'track' && <span className="badge">track</span>}
            </>
          ) : (
            'Nic nie gra'
          )}
        </div>
        <button type="button" onClick={onStop} disabled={!playing && !busy}>
          ■ Stop
        </button>
      </div>
      {error && (
        <div className="player-error" role="alert">
          Błąd odtwarzania: {error}
        </div>
      )}
    </footer>
  );
}
