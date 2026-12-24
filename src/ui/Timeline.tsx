import {
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  activeClipIndices,
  clampStartCycle,
  normalizeCycle,
  type PlaybackPosition,
} from '../domain/playback';
import type { TrackDraft } from './trackDraft';
import { usePlayhead } from './usePlayhead';
import {
  assignTimelineLanes,
  TIMELINE_LANE_HEIGHT as LANE_HEIGHT,
  TIMELINE_PX_PER_CYCLE,
  TIMELINE_RULER_HEIGHT as RULER_HEIGHT,
  type TimelineClip,
} from './timelineLayout';

const MIN_CANVAS_CYCLES = 4;

function getNoPosition(): PlaybackPosition | null {
  return null;
}

interface DragState {
  index: number;
  mode: 'move' | 'resize';
  pointerId: number;
  startX: number;
  originStart: number;
  originLength: number;
}

interface TimelineProps {
  draft: TrackDraft;
  selectedIndex: number | null;
  onSelect: (index: number) => void;
  onChangeClip: (index: number, start: number, length: number) => void;
  playheadCycle?: number | null;
  playbackSessionId?: number | null;
  getTrackPosition?: () => PlaybackPosition | null;
  startCycle?: number;
  onSeek?: (cycle: number) => void;
  onSeekPreview?: (cycle: number) => void;
}

export function Timeline({
  draft,
  selectedIndex,
  onSelect,
  onChangeClip,
  playheadCycle,
  playbackSessionId = null,
  getTrackPosition = getNoPosition,
  startCycle = 0,
  onSeek,
  onSeekPreview,
}: TimelineProps) {
  const dragRef = useRef<DragState | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const clips = assignTimelineLanes(draft.sections);
  const totalCycles = clips.reduce((max, clip) => Math.max(max, clip.start + clip.length), 0);
  const canvasCycles = Math.max(MIN_CANVAS_CYCLES, Math.ceil(totalCycles));
  const seekTotal = Number.isFinite(totalCycles) && totalCycles > 0 ? Math.floor(totalCycles) : 0;
  const maxCycle = Math.max(seekTotal - 1, 0);
  const targetCycle = clampStartCycle(startCycle, seekTotal);
  const connectedPlayhead = usePlayhead(playbackSessionId, getTrackPosition);
  const livePlayhead =
    playbackSessionId !== null ? (connectedPlayhead ?? targetCycle) : null;
  const effectivePlayheadCycle = playheadCycle === undefined ? livePlayhead : playheadCycle;
  const lanes = clips.reduce((max, clip) => Math.max(max, clip.lane + 1), 1);
  const ticks = Array.from({ length: canvasCycles + 1 }, (_, cycle) => cycle);
  const playing = effectivePlayheadCycle !== null && seekTotal > 0;
  const playhead = playing ? normalizeCycle(effectivePlayheadCycle, seekTotal) : null;
  const activeIndices = new Set<number>();
  if (playhead !== null) {
    for (const position of activeClipIndices(clips, playhead)) {
      const clip = clips[position];
      if (clip && !clip.invalid) {
        activeIndices.add(clip.index);
      }
    }
  }
  const startMarker = !playing && seekTotal > 0 ? targetCycle : null;

  function startDrag(event: ReactPointerEvent<HTMLElement>, clip: TimelineClip, mode: DragState['mode']) {
    if (event.button !== undefined && event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const button = (event.currentTarget.closest('button') ?? event.currentTarget) as HTMLElement;
    if (typeof button.setPointerCapture === 'function') {
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is unavailable in some environments; bubbling still handles the drag.
      }
    }
    dragRef.current = {
      index: clip.index,
      mode,
      pointerId: event.pointerId,
      startX: event.clientX,
      originStart: clip.start,
      originLength: clip.length,
    };
    setDraggingIndex(clip.index);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    const delta = Math.round((event.clientX - drag.startX) / TIMELINE_PX_PER_CYCLE);
    if (drag.mode === 'move') {
      const start = Math.max(0, drag.originStart + delta);
      onChangeClip(drag.index, start, drag.originLength);
    } else {
      const length = Math.max(1, drag.originLength + delta);
      onChangeClip(drag.index, drag.originStart, length);
    }
  }

  function finishDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    dragRef.current = null;
    setDraggingIndex(null);
    if (typeof event.currentTarget.releasePointerCapture === 'function') {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore release failures after a cancelled or unsupported pointer capture.
      }
    }
  }

  function handleCanvasClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (seekTotal <= 0) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('.timeline-clip')) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const rawCycle = Math.floor((event.clientX - rect.left) / TIMELINE_PX_PER_CYCLE);
    const cycle = clampStartCycle(rawCycle, seekTotal);
    onSeek?.(cycle);
  }

  function handleRulerKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (seekTotal <= 0) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSeek?.(targetCycle);
      return;
    }
    let next: number;
    if (event.key === 'ArrowLeft') {
      next = targetCycle - (event.shiftKey ? 4 : 1);
    } else if (event.key === 'ArrowRight') {
      next = targetCycle + (event.shiftKey ? 4 : 1);
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = maxCycle;
    } else {
      return;
    }
    event.preventDefault();
    const cycle = clampStartCycle(next, seekTotal);
    if (playing) {
      onSeekPreview?.(cycle);
    } else {
      onSeek?.(cycle);
    }
  }

  const rulerValue = targetCycle;

  return (
    <section className="timeline" aria-label="Timeline">
      <div className="timeline-head">
        <h3>Timeline</h3>
        <span className="timeline-position">
          {playing && playhead !== null
            ? `Pozycja: cykl ${Math.floor(playhead)} / ${seekTotal}`
            : seekTotal > 0
              ? `Start: cykl ${targetCycle} / ${seekTotal}`
              : 'Brak cykli'}
        </span>
        <span className="field-hint">Cykle · takt co 4 cykle · nakładające się klipy na osobnych torach</span>
      </div>
      <div className="timeline-scroll">
        <div
          className="timeline-canvas"
          style={{
            width: canvasCycles * TIMELINE_PX_PER_CYCLE,
            height: RULER_HEIGHT + lanes * LANE_HEIGHT + 8,
          }}
          onClick={handleCanvasClick}
        >
          <div
            className="timeline-ruler"
            style={{ height: RULER_HEIGHT }}
            tabIndex={0}
            role="slider"
            aria-label="Cel startu / pozycja seek"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={maxCycle}
            aria-valuenow={rulerValue}
            aria-valuetext={`Cykl ${rulerValue} z ${Math.max(seekTotal - 1, 0)}`}
            onKeyDown={handleRulerKeyDown}
          >
            {ticks.map((cycle) => (
              <div
                key={cycle}
                className={`timeline-tick ${cycle % 4 === 0 ? 'bar' : ''}`}
                style={{ left: cycle * TIMELINE_PX_PER_CYCLE }}
              >
                <span>{cycle}</span>
              </div>
            ))}
          </div>
          <div className="timeline-lanes" style={{ height: lanes * LANE_HEIGHT }}>
            {clips.length === 0 ? (
              <p className="timeline-empty muted">Brak klipów na timeline.</p>
            ) : (
              clips.map((clip) => {
                const label = clip.section.name.trim() || `Sekcja ${clip.index + 1}`;
                const selected = selectedIndex === clip.index;
                const active = activeIndices.has(clip.index);
                const silent = clip.section.blocks.length === 0;
                return (
                  <button
                    key={clip.index}
                    type="button"
                    className={`timeline-clip ${selected ? 'selected' : ''} ${active ? 'active' : ''} ${
                      silent ? 'silent' : ''
                    } ${clip.invalid ? 'invalid' : ''} ${
                      draggingIndex === clip.index ? 'dragging' : ''
                    }`}
                    style={{
                      left: clip.start * TIMELINE_PX_PER_CYCLE,
                      width: Math.max(clip.length * TIMELINE_PX_PER_CYCLE, 0),
                      top: clip.lane * LANE_HEIGHT + 6,
                      height: LANE_HEIGHT - 12,
                    }}
                    aria-label={`Klip ${label} (start ${clip.start}, długość ${clip.length})`}
                    aria-pressed={selected}
                    aria-current={active ? 'true' : undefined}
                    title={`${label} · ${clip.start}–${clip.start + clip.length} · ${clip.section.blocks.join(', ') || 'cisza'}`}
                    onClick={() => onSelect(clip.index)}
                    onPointerDown={(event) => startDrag(event, clip, 'move')}
                    onPointerMove={handlePointerMove}
                    onPointerUp={finishDrag}
                    onPointerCancel={finishDrag}
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
                        return;
                      }
                      event.preventDefault();
                      const delta = event.key === 'ArrowLeft' ? -1 : 1;
                      onChangeClip(clip.index, Math.max(0, clip.start + delta), clip.length);
                    }}
                  >
                    <span className="timeline-clip-name">{label}</span>
                    <span className="timeline-clip-meta">
                      {clip.start}–{clip.start + clip.length}
                    </span>
                    <span
                      className="timeline-clip-resize"
                      role="slider"
                      tabIndex={0}
                      aria-label={`Zmień długość klipu ${label}`}
                      aria-valuenow={clip.length}
                      title="Przeciągnij lub użyj strzałek, aby zmienić długość"
                      onPointerDown={(event) => startDrag(event, clip, 'resize')}
                      onKeyDown={(event) => {
                        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
                          return;
                        }
                        event.preventDefault();
                        event.stopPropagation();
                        const delta = event.key === 'ArrowLeft' ? -1 : 1;
                        onChangeClip(clip.index, clip.start, Math.max(1, clip.length + delta));
                      }}
                    />
                  </button>
                );
              })
            )}
          </div>
          {startMarker !== null && (
            <div
              className="timeline-start-marker"
              style={{ left: startMarker * TIMELINE_PX_PER_CYCLE }}
              aria-hidden="true"
            />
          )}
          {playhead !== null && (
            <div
              className="timeline-playhead"
              style={{ left: playhead * TIMELINE_PX_PER_CYCLE }}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
    </section>
  );
}
