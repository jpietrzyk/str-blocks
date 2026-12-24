import type { PlaybackPosition } from '../domain/playback';
import { usePlayhead } from './usePlayhead';
import type { PlayingState } from './types';

interface PlayerBarProps {
  playing: PlayingState | null;
  busy: boolean;
  error: string | null;
  getTrackPosition: () => PlaybackPosition | null;
  onStop: () => void;
}

export function PlayerBar({
  playing,
  busy,
  error,
  getTrackPosition,
  onStop,
}: PlayerBarProps) {
  const trackInfo = playing?.kind === 'track' ? playing.track : undefined;
  const playhead = usePlayhead(trackInfo?.sessionId ?? null, getTrackPosition);
  let cycle: number | undefined;
  if (trackInfo) {
    cycle = Math.floor(playhead ?? trackInfo.startCycle);
  }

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
              {trackInfo && cycle !== undefined && (
                <span className="player-position" aria-label={`Pozycja ${cycle} z ${trackInfo.totalLength}`}>
                  cykl {cycle} / {trackInfo.totalLength}
                </span>
              )}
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
