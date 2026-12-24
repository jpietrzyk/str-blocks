import {
  useEffect,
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
import type { BufferRenderRange } from '../domain/bufferPlayback';
import {
  maxStartCycle as getMaxStartCycle,
  roundCycle,
  snapCycle,
  TRACK_CYCLE_STEP,
  TRACK_GRID_FINE_STEP,
} from '../domain/cycles';
import { clampScrubCycle, SCRUB_DRAG_THRESHOLD_PX } from '../domain/scrub';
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

function formatCycle(value: number): string {
  return roundCycle(value).toFixed(6).replace(/0+$/, '').replace(/\.$/, '') || '0';
}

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

interface ScrubGesture {
  pointerId: number;
  mode: 'pending' | 'active' | 'cancelled';
  startX: number;
  grabOffset: number;
  initialCycle: number;
  rect: DOMRect;
  totalLength: number;
  lastSentCycle: number | null;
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
  onScrubStart?: (cycle: number) => void;
  onScrubMove?: (cycle: number) => void;
  onScrubEnd?: (cycle: number) => void;
  onScrubCancel?: () => void;
  bufferRange?: BufferRenderRange | null;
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
  onScrubStart,
  onScrubMove,
  onScrubEnd,
  onScrubCancel,
  bufferRange = null,
}: TimelineProps) {
  const dragRef = useRef<DragState | null>(null);
  const scrubGestureRef = useRef<ScrubGesture | null>(null);
  const pendingScrubCycleRef = useRef<number | null>(null);
  const scrubFrameRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);
  const cancelScrubRef = useRef<() => void>(() => {});
  const callbacksRef = useRef({
    onScrubStart,
    onScrubMove,
    onScrubEnd,
    onScrubCancel,
  });
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [scrubPreview, setScrubPreview] = useState<number | null>(null);
  const clips = assignTimelineLanes(draft.sections);
  const totalCycles = clips.reduce((max, clip) => Math.max(max, clip.start + clip.length), 0);
  const canvasCycles = Math.max(MIN_CANVAS_CYCLES, Math.ceil(totalCycles));
  const seekTotal = Number.isFinite(totalCycles) && totalCycles > 0 ? roundCycle(totalCycles) : 0;
  const maxCycle = getMaxStartCycle(seekTotal);
  const targetCycle = clampStartCycle(startCycle, seekTotal);
  const scrubbing = scrubPreview !== null && seekTotal > 0;
  const connectedPlayhead = usePlayhead(scrubbing ? null : playbackSessionId, getTrackPosition);
  const livePlayhead =
    playbackSessionId !== null ? (connectedPlayhead ?? targetCycle) : null;
  const effectivePlayheadCycle = playheadCycle === undefined ? livePlayhead : playheadCycle;
  const basePlaying = effectivePlayheadCycle !== null && seekTotal > 0;
  const basePlayhead = basePlaying
    ? normalizeCycle(effectivePlayheadCycle, seekTotal)
    : null;
  const displayPlayhead = scrubbing
    ? clampScrubCycle(scrubPreview, seekTotal)
    : basePlayhead;
  const markerPlaying = displayPlayhead !== null;
  const lanes = clips.reduce((max, clip) => Math.max(max, clip.lane + 1), 1);
  const ticks = Array.from({ length: canvasCycles + 1 }, (_, cycle) => cycle);
  const activeIndices = new Set<number>();
  if (displayPlayhead !== null) {
    for (const position of activeClipIndices(clips, displayPlayhead)) {
      const clip = clips[position];
      if (clip && !clip.invalid) {
        activeIndices.add(clip.index);
      }
    }
  }
  const startMarker = !markerPlaying && seekTotal > 0 ? targetCycle : null;
  const handleCycle = displayPlayhead ?? startMarker;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        cancelScrubRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (scrubFrameRef.current !== null) {
        cancelAnimationFrame(scrubFrameRef.current);
      }
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    callbacksRef.current = { onScrubStart, onScrubMove, onScrubEnd, onScrubCancel };
    // eslint-disable-next-line react-hooks/immutability
    cancelScrubRef.current = cancelScrubGesture;
  });

  function clearSuppressTimer() {
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
  }

  function suppressClickNow() {
    clearSuppressTimer();
    suppressClickRef.current = true;
  }

  function scheduleSuppressClear() {
    clearSuppressTimer();
    suppressTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false;
      suppressTimerRef.current = null;
    }, 0);
  }

  function stopScrubFrame() {
    if (scrubFrameRef.current !== null) {
      cancelAnimationFrame(scrubFrameRef.current);
      scrubFrameRef.current = null;
    }
    pendingScrubCycleRef.current = null;
  }

  function capturePointer(pointerId: number) {
    const canvas = canvasRef.current;
    if (!canvas || typeof canvas.setPointerCapture !== 'function') {
      return;
    }
    try {
      canvas.setPointerCapture(pointerId);
    } catch {
      void 0;
    }
  }

  function releasePointer(pointerId: number) {
    const canvas = canvasRef.current;
    if (!canvas || typeof canvas.releasePointerCapture !== 'function') {
      return;
    }
    try {
      if (typeof canvas.hasPointerCapture === 'function' && !canvas.hasPointerCapture(pointerId)) {
        return;
      }
      canvas.releasePointerCapture(pointerId);
    } catch {
      void 0;
    }
  }

  function cycleFromClientX(clientX: number, grabOffset: number, rect: DOMRect, total: number) {
    const raw = (clientX - rect.left - grabOffset) / TIMELINE_PX_PER_CYCLE;
    return clampScrubCycle(raw, total);
  }

  function flushScrubMove() {
    scrubFrameRef.current = null;
    const cycle = pendingScrubCycleRef.current;
    const gesture = scrubGestureRef.current;
    pendingScrubCycleRef.current = null;
    if (cycle === null || !gesture || gesture.mode !== 'active') {
      return;
    }
    gesture.lastSentCycle = cycle;
    setScrubPreview(cycle);
    callbacksRef.current.onScrubMove?.(cycle);
  }

  function scheduleScrubMove(cycle: number) {
    pendingScrubCycleRef.current = cycle;
    if (scrubFrameRef.current === null) {
      scrubFrameRef.current = requestAnimationFrame(flushScrubMove);
    }
  }

  function beginActiveScrub(
    gesture: ScrubGesture,
    initialCycle: number,
    currentCycle: number,
  ) {
    gesture.mode = 'active';
    gesture.lastSentCycle = initialCycle;
    capturePointer(gesture.pointerId);
    suppressClickNow();
    setScrubPreview(currentCycle);
    callbacksRef.current.onScrubStart?.(initialCycle);
    if (currentCycle !== initialCycle) {
      gesture.lastSentCycle = currentCycle;
      setScrubPreview(currentCycle);
      callbacksRef.current.onScrubMove?.(currentCycle);
    }
  }

  function clearCancelledGesture() {
    const existing = scrubGestureRef.current;
    if (existing?.mode === 'cancelled') {
      scrubGestureRef.current = null;
      releasePointer(existing.pointerId);
    }
  }

  function handleScrubHandlePointerDown(
    event: ReactPointerEvent<HTMLDivElement>,
    markerCycle: number,
  ) {
    if (seekTotal <= 0 || (event.button !== undefined && event.button !== 0)) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    clearCancelledGesture();
    clearSuppressTimer();
    suppressClickRef.current = false;
    const rect = canvas.getBoundingClientRect();
    const grabOffset =
      event.clientX - (rect.left + markerCycle * TIMELINE_PX_PER_CYCLE);
    const cycle = cycleFromClientX(event.clientX, grabOffset, rect, seekTotal);
    const gesture: ScrubGesture = {
      pointerId: event.pointerId,
      mode: 'pending',
      startX: event.clientX,
      grabOffset,
      initialCycle: cycle,
      rect,
      totalLength: seekTotal,
      lastSentCycle: null,
    };
    scrubGestureRef.current = gesture;
    beginActiveScrub(gesture, cycle, cycle);
  }

  function handleCanvasPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (seekTotal <= 0 || (event.button !== undefined && event.button !== 0)) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('.timeline-clip') || target?.closest('.timeline-scrub-handle')) {
      return;
    }
    clearCancelledGesture();
    clearSuppressTimer();
    suppressClickRef.current = false;
    const rect = event.currentTarget.getBoundingClientRect();
    const cycle = cycleFromClientX(event.clientX, 0, rect, seekTotal);
    scrubGestureRef.current = {
      pointerId: event.pointerId,
      mode: 'pending',
      startX: event.clientX,
      grabOffset: 0,
      initialCycle: cycle,
      rect,
      totalLength: seekTotal,
      lastSentCycle: null,
    };
  }

  function handleCanvasPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = scrubGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || gesture.mode === 'cancelled') {
      return;
    }
    if (gesture.mode === 'pending') {
      if (Math.abs(event.clientX - gesture.startX) < SCRUB_DRAG_THRESHOLD_PX) {
        return;
      }
      event.preventDefault();
      const cycle = cycleFromClientX(
        event.clientX,
        gesture.grabOffset,
        gesture.rect,
        gesture.totalLength,
      );
      beginActiveScrub(gesture, gesture.initialCycle, cycle);
      return;
    }
    scheduleScrubMove(
      cycleFromClientX(event.clientX, gesture.grabOffset, gesture.rect, gesture.totalLength),
    );
  }

  function handleCanvasPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = scrubGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    if (gesture.mode === 'pending') {
      scrubGestureRef.current = null;
      return;
    }
    if (gesture.mode === 'cancelled') {
      scrubGestureRef.current = null;
      scheduleSuppressClear();
      releasePointer(event.pointerId);
      return;
    }
    event.preventDefault();
    const cycle = cycleFromClientX(
      event.clientX,
      gesture.grabOffset,
      gesture.rect,
      gesture.totalLength,
    );
    stopScrubFrame();
    if (cycle !== gesture.lastSentCycle) {
      callbacksRef.current.onScrubMove?.(cycle);
    }
    callbacksRef.current.onScrubEnd?.(cycle);
    scrubGestureRef.current = null;
    setScrubPreview(null);
    scheduleSuppressClear();
    releasePointer(event.pointerId);
  }

  function cancelScrubGesture(immediate = false) {
    const gesture = scrubGestureRef.current;
    if (!gesture) {
      return;
    }
    if (gesture.mode === 'cancelled') {
      if (immediate) {
        scrubGestureRef.current = null;
        stopScrubFrame();
        clearSuppressTimer();
        suppressClickRef.current = false;
        releasePointer(gesture.pointerId);
      }
      return;
    }
    const active = gesture.mode === 'active';
    stopScrubFrame();
    if (!active) {
      scrubGestureRef.current = null;
      return;
    }
    setScrubPreview(null);
    callbacksRef.current.onScrubCancel?.();
    if (immediate) {
      scrubGestureRef.current = null;
      clearSuppressTimer();
      suppressClickRef.current = false;
      releasePointer(gesture.pointerId);
    } else {
      gesture.mode = 'cancelled';
    }
  }

  function handleCanvasPointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = scrubGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    cancelScrubGesture(true);
  }

  function handleLostPointerCapture(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = scrubGestureRef.current;
    if (gesture && gesture.pointerId === event.pointerId) {
      cancelScrubGesture(true);
    }
  }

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
        void 0;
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
    const step = event.altKey ? TRACK_GRID_FINE_STEP : TRACK_CYCLE_STEP;
    const delta = (event.clientX - drag.startX) / TIMELINE_PX_PER_CYCLE;
    if (drag.mode === 'move') {
      const start = snapCycle(drag.originStart + delta, step, 0);
      onChangeClip(drag.index, start, drag.originLength);
    } else {
      const end = snapCycle(
        drag.originStart + drag.originLength + delta,
        step,
        drag.originStart + TRACK_GRID_FINE_STEP,
      );
      const length = roundCycle(Math.max(TRACK_GRID_FINE_STEP, end - drag.originStart));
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
        void 0;
      }
    }
  }

  function handleCanvasClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      clearSuppressTimer();
      return;
    }
    if (seekTotal <= 0) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('.timeline-clip')) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const rawCycle = (event.clientX - rect.left) / TIMELINE_PX_PER_CYCLE;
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
    if (basePlaying) {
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
          {scrubbing && displayPlayhead !== null
            ? `Scratch: cykl ${formatCycle(displayPlayhead)} / ${formatCycle(seekTotal)}`
            : basePlaying && basePlayhead !== null
              ? `Pozycja: cykl ${formatCycle(basePlayhead)} / ${formatCycle(seekTotal)}`
              : seekTotal > 0
                ? `Start: cykl ${formatCycle(targetCycle)} / ${formatCycle(seekTotal)}`
                : 'Brak cykli'}
        </span>
        <span className="field-hint">Cykle · takt co 4 cykle · nakładające się klipy na osobnych torach</span>
      </div>
      <div className="timeline-scroll">
        <div
          ref={canvasRef}
          className={`timeline-canvas ${scrubbing ? 'scrubbing' : ''}`}
          style={{
            width: canvasCycles * TIMELINE_PX_PER_CYCLE,
            height: RULER_HEIGHT + lanes * LANE_HEIGHT + 8,
          }}
          onClick={handleCanvasClick}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerCancel}
          onLostPointerCapture={handleLostPointerCapture}
        >
          {bufferRange && (
            <div
              className="timeline-buffer-range"
              style={{
                left: bufferRange.fromCycle * TIMELINE_PX_PER_CYCLE,
                width: Math.max(0, bufferRange.toCycle - bufferRange.fromCycle) * TIMELINE_PX_PER_CYCLE,
                height: RULER_HEIGHT + lanes * LANE_HEIGHT,
              }}
              aria-hidden="true"
            />
          )}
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
            aria-valuetext={`Cykl ${formatCycle(rulerValue)} z ${formatCycle(maxCycle)}`}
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
                    title={`${label} · ${clip.start}–${clip.start + clip.length} · ${clip.section.blocks.map((block) => block.id).join(', ') || 'cisza'}`}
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
                      onChangeClip(clip.index, Math.max(0, roundCycle(clip.start + delta)), clip.length);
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
                        onChangeClip(
                          clip.index,
                          clip.start,
                          roundCycle(Math.max(TRACK_GRID_FINE_STEP, clip.length + delta)),
                        );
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
          {displayPlayhead !== null && (
            <div
              className={`timeline-playhead ${scrubbing ? 'scrubbing' : ''}`}
              style={{ left: displayPlayhead * TIMELINE_PX_PER_CYCLE }}
              aria-hidden="true"
            />
          )}
          {handleCycle !== null && (
            <div
              className={`timeline-scrub-handle ${scrubbing ? 'scrubbing' : ''}`}
              style={{ left: handleCycle * TIMELINE_PX_PER_CYCLE }}
              title="Przeciągnij, aby odsłuchać (scratch)"
              aria-hidden="true"
              onPointerDown={(event) => handleScrubHandlePointerDown(event, handleCycle)}
            />
          )}
        </div>
      </div>
    </section>
  );
}
