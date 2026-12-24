import type { PlaybackPosition } from '../domain/playback';
import { roundCycle } from '../domain/cycles';
import { bufferTransformSummary } from './bufferUi';
import type { PlayingState, ScrubUiState } from './types';
import { usePlayhead } from './usePlayhead';

interface PlayerBarProps {
  playing: PlayingState | null;
  scrub: ScrubUiState | null;
  busy: boolean;
  busyLabel?: string | null;
  error: string | null;
  getTrackPosition: () => PlaybackPosition | null;
  onStop: () => void;
}

function formatCycle(value: number): string {
  return roundCycle(value).toFixed(6).replace(/0+$/, '').replace(/\.$/, '') || '0';
}

export function PlayerBar({
  playing,
  scrub,
  busy,
  busyLabel,
  error,
  getTrackPosition,
  onStop,
}: PlayerBarProps) {
  const trackInfo = playing?.kind === 'track' ? playing.track : undefined;
  const playhead = usePlayhead(trackInfo?.sessionId ?? null, getTrackPosition);
  let cycle: number | undefined;
  if (trackInfo) {
    cycle = roundCycle(playhead ?? trackInfo.startCycle);
  }
  const active = playing !== null || scrub !== null;

  return (
    <footer className="player-bar">
      <div className="player-row">
        <div className="player-status" role="status">
          <span
            className={`status-dot ${active ? 'on' : ''} ${scrub ? 'scrub' : ''}`}
            aria-hidden="true"
          />
          {scrub ? (
            scrub.preparing ? (
              <>
                Przygotowuję odsłuch: <strong>{scrub.name}</strong>
                <span
                  className="player-position"
                  aria-label={`Pozycja ${scrub.cycle} z ${scrub.totalLength}`}
                >
                  cykl {formatCycle(scrub.cycle)} / {formatCycle(scrub.totalLength)}
                </span>
              </>
            ) : (
              <>
                Scratch: <strong>{scrub.name}</strong>
                <span
                  className="player-position"
                  aria-label={`Pozycja ${scrub.cycle} z ${scrub.totalLength}`}
                >
                  cykl {formatCycle(scrub.cycle)} / {formatCycle(scrub.totalLength)}
                </span>
              </>
            )
          ) : busy ? (
            busyLabel || 'Uruchamianie...'
          ) : playing ? (
            <>
              Gra: <strong>{playing.name}</strong>
              {playing.kind === 'track' && <span className="badge">track</span>}
              {trackInfo?.buffer && (
                <span className="badge buffer-badge" title="Odsłuch z wyrenderowanego bufora">
                  bufor · {bufferTransformSummary(trackInfo.buffer.transform)}
                </span>
              )}
              {trackInfo && cycle !== undefined && (
                <span
                  className="player-position"
                  aria-label={`Pozycja ${cycle} z ${trackInfo.totalLength}`}
                >
                  cykl {formatCycle(cycle)} / {formatCycle(trackInfo.totalLength)}
                </span>
              )}
            </>
          ) : (
            'Nic nie gra'
          )}
        </div>
        <button type="button" onClick={onStop} disabled={!playing && !busy && !scrub}>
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
