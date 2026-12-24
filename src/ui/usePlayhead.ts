import { useEffect, useState } from 'react';
import type { PlaybackPosition } from '../domain/playback';

const DEFAULT_INTERVAL_MS = 33;

interface PlayheadState {
  sessionId: number;
  cycle: number | null;
}

export function usePlayhead(
  sessionId: number | null,
  getPosition: () => PlaybackPosition | null,
  intervalMs = DEFAULT_INTERVAL_MS,
): number | null {
  const [state, setState] = useState<PlayheadState | null>(null);

  useEffect(() => {
    if (sessionId === null) {
      return;
    }
    let frame = 0;
    let cancelled = false;
    let lastUpdate = Number.NEGATIVE_INFINITY;

    const tick = (time: number) => {
      if (cancelled) {
        return;
      }
      if (time - lastUpdate >= intervalMs) {
        lastUpdate = time;
        const position = getPosition();
        const nextCycle = position ? position.cycle : null;
        setState((current) => {
          if (current && current.sessionId === sessionId && current.cycle === nextCycle) {
            return current;
          }
          return { sessionId, cycle: nextCycle };
        });
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [sessionId, getPosition, intervalMs]);

  return sessionId !== null && state?.sessionId === sessionId ? state.cycle : null;
}
