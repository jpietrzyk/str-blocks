import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { TrackDraft } from './trackDraft';
import {
  assignTimelineLanes,
  TIMELINE_LANE_HEIGHT as LANE_HEIGHT,
  TIMELINE_PX_PER_CYCLE,
  TIMELINE_RULER_HEIGHT as RULER_HEIGHT,
  type TimelineClip,
} from './timelineLayout';

const MIN_CANVAS_CYCLES = 4;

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
}

export function Timeline({ draft, selectedIndex, onSelect, onChangeClip }: TimelineProps) {
  const dragRef = useRef<DragState | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const clips = assignTimelineLanes(draft.sections);
  const totalCycles = clips.reduce((max, clip) => Math.max(max, clip.start + clip.length), 0);
  const canvasCycles = Math.max(MIN_CANVAS_CYCLES, Math.ceil(totalCycles));
  const lanes = clips.reduce((max, clip) => Math.max(max, clip.lane + 1), 1);
  const ticks = Array.from({ length: canvasCycles + 1 }, (_, cycle) => cycle);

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

  return (
    <section className="timeline" aria-label="Timeline">
      <div className="timeline-head">
        <h3>Timeline</h3>
        <span className="field-hint">Cykle · takt co 4 cykle · nakładające się klipy na osobnych torach</span>
      </div>
      <div className="timeline-scroll">
        <div
          className="timeline-canvas"
          style={{
            width: canvasCycles * TIMELINE_PX_PER_CYCLE,
            height: RULER_HEIGHT + lanes * LANE_HEIGHT + 8,
          }}
        >
          <div className="timeline-ruler" style={{ height: RULER_HEIGHT }}>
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
                return (
                  <button
                    key={clip.index}
                    type="button"
                    className={`timeline-clip ${selected ? 'selected' : ''} ${clip.invalid ? 'invalid' : ''} ${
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
        </div>
      </div>
    </section>
  );
}
