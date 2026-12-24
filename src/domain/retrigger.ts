export const RETRIGGER_MAX_TAIL_SECONDS = 8;
export const RETRIGGER_MAX_EVENTS = 64;
export const RETRIGGER_FADE_IN_SECONDS = 0.004;
export const RETRIGGER_MIN_HOLD_CYCLES = 1e-6;

const EPSILON = 1e-9;

export interface AudibleEvent {
  onset: number;
  gateEnd: number;
  audibleEnd: number;
}

export type EventPhase = 'upcoming' | 'active' | 'tail' | 'past';

export interface EventSliceState {
  phase: 'active' | 'tail';
  elapsedCycles: number;
  remainingGateCycles: number;
  remainingTailCycles: number;
  remainingCycles: number;
}

export interface ScrubTarget<T extends AudibleEvent> {
  event: T;
  position: number;
  mode: 'inside' | 'onset';
}

export interface SamplePositionInput {
  bufferDuration: number;
  elapsedSeconds: number;
  playbackRate: number;
  begin?: number;
  end?: number;
  loop?: boolean;
  loopBegin?: number;
  loopEnd?: number;
}

export interface SamplePosition {
  begin: number;
  ended: boolean;
}

export interface EnvelopeParams {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  gateSeconds: number;
}

function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

export function eventPhase(event: AudibleEvent, cycle: number): EventPhase {
  if (
    !Number.isFinite(event.onset) ||
    !Number.isFinite(event.gateEnd) ||
    !Number.isFinite(event.audibleEnd) ||
    !Number.isFinite(cycle)
  ) {
    return 'past';
  }
  if (cycle < event.onset) {
    return 'upcoming';
  }
  if (cycle < event.gateEnd) {
    return 'active';
  }
  if (cycle < event.audibleEnd) {
    return 'tail';
  }
  return 'past';
}

export function sliceStateAt(event: AudibleEvent, cycle: number): EventSliceState | null {
  const phase = eventPhase(event, cycle);
  if (phase !== 'active' && phase !== 'tail') {
    return null;
  }
  const elapsedCycles = Math.max(0, cycle - event.onset);
  const remainingGateCycles = phase === 'active' ? Math.max(0, event.gateEnd - cycle) : 0;
  const remainingTailCycles = Math.max(0, event.audibleEnd - Math.max(cycle, event.gateEnd));
  return {
    phase,
    elapsedCycles,
    remainingGateCycles,
    remainingTailCycles,
    remainingCycles: Math.max(0, event.audibleEnd - cycle),
  };
}

export function selectCatchUpEvents<T extends AudibleEvent>(
  events: readonly T[],
  cycle: number,
): T[] {
  if (!Number.isFinite(cycle)) {
    return [];
  }
  return events.filter(
    (event) =>
      Number.isFinite(event.onset) &&
      Number.isFinite(event.audibleEnd) &&
      event.onset < cycle - EPSILON &&
      event.audibleEnd > cycle + EPSILON,
  );
}

export function selectEventsCoveringCycle<T extends AudibleEvent>(
  events: readonly T[],
  cycle: number,
): T[] {
  if (!Number.isFinite(cycle)) {
    return [];
  }
  return events.filter(
    (event) =>
      Number.isFinite(event.onset) &&
      Number.isFinite(event.audibleEnd) &&
      event.onset <= cycle + EPSILON &&
      event.audibleEnd > cycle + EPSILON,
  );
}

export function selectLatestEventAt<T extends AudibleEvent>(
  events: readonly T[],
  cycle: number,
): T | null {
  const covering = selectEventsCoveringCycle(events, cycle);
  let selected: T | null = null;
  for (const event of covering) {
    if (selected === null || event.onset >= selected.onset) {
      selected = event;
    }
  }
  return selected;
}

export function selectScrubTarget<T extends AudibleEvent>(
  events: readonly T[],
  from: number,
  to: number,
): ScrubTarget<T> | null {
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return null;
  }
  const covering = selectEventsCoveringCycle(events, to);
  let inside: T | null = null;
  for (const event of covering) {
    if (inside === null || event.onset >= inside.onset) {
      inside = event;
    }
  }
  if (inside) {
    return { event: inside, position: to, mode: 'inside' };
  }
  if (from === to) {
    return null;
  }
  let onsetCandidate: T | null = null;
  if (to > from) {
    for (const event of events) {
      if (!Number.isFinite(event.onset)) {
        continue;
      }
      if (event.onset <= from || event.onset > to) {
        continue;
      }
      if (onsetCandidate === null || event.onset >= onsetCandidate.onset) {
        onsetCandidate = event;
      }
    }
  } else {
    for (const event of events) {
      if (!Number.isFinite(event.onset)) {
        continue;
      }
      if (event.onset >= from || event.onset < to) {
        continue;
      }
      if (onsetCandidate === null || event.onset <= onsetCandidate.onset) {
        onsetCandidate = event;
      }
    }
  }
  return onsetCandidate ? { event: onsetCandidate, position: onsetCandidate.onset, mode: 'onset' } : null;
}

export function samplePlaybackRate(input: {
  speed?: number;
  transpose?: number;
  unit?: string;
  bufferDuration: number;
}): number {
  const speed = Number.isFinite(input.speed) ? Math.abs(input.speed ?? 1) : 1;
  const transpose = Number.isFinite(input.transpose) ? input.transpose ?? 0 : 0;
  const rate = speed * 2 ** (transpose / 12);
  if (input.unit === 'c' && Number.isFinite(input.bufferDuration) && input.bufferDuration > 0) {
    return Math.max(rate * input.bufferDuration, EPSILON);
  }
  return Math.max(rate, EPSILON);
}

export function samplePositionAt(input: SamplePositionInput): SamplePosition | null {
  if (
    !Number.isFinite(input.bufferDuration) ||
    input.bufferDuration <= 0 ||
    !Number.isFinite(input.elapsedSeconds) ||
    input.elapsedSeconds < 0 ||
    !Number.isFinite(input.playbackRate) ||
    input.playbackRate <= 0
  ) {
    return null;
  }
  const begin = Number.isFinite(input.begin) ? input.begin ?? 0 : 0;
  const end = Number.isFinite(input.end) ? input.end ?? 1 : 1;
  const loopBegin = Number.isFinite(input.loopBegin) ? input.loopBegin ?? 0 : 0;
  const loopEnd = Number.isFinite(input.loopEnd) ? input.loopEnd ?? 1 : 1;
  const advanced = (input.elapsedSeconds * input.playbackRate) / input.bufferDuration;
  let position = begin + advanced;

  if (input.loop && loopEnd > loopBegin + EPSILON) {
    const loopLength = loopEnd - loopBegin;
    if (position >= loopEnd) {
      position = loopBegin + mod(position - loopEnd, loopLength);
    }
    return { begin: position, ended: false };
  }

  const limit = Math.min(Math.max(end, 0), 1);
  if (position >= limit - EPSILON) {
    return { begin: limit, ended: true };
  }
  return { begin: Math.max(0, position), ended: false };
}

export function sampleSliceSeconds(input: {
  bufferDuration: number;
  playbackRate: number;
  begin?: number;
  end?: number;
}): number | null {
  if (
    !Number.isFinite(input.bufferDuration) ||
    input.bufferDuration <= 0 ||
    !Number.isFinite(input.playbackRate) ||
    input.playbackRate <= 0
  ) {
    return null;
  }
  const begin = Number.isFinite(input.begin) ? input.begin ?? 0 : 0;
  const end = Number.isFinite(input.end) ? input.end ?? 1 : 1;
  if (end <= begin) {
    return 0;
  }
  return ((end - begin) * input.bufferDuration) / input.playbackRate;
}

export function envelopeLevelAt(params: EnvelopeParams, elapsedSeconds: number): number {
  const attack = Math.max(0, Number.isFinite(params.attack) ? params.attack : 0);
  const decay = Math.max(0, Number.isFinite(params.decay) ? params.decay : 0);
  const sustain = Math.min(1, Math.max(0, Number.isFinite(params.sustain) ? params.sustain : 1));
  const release = Math.max(0, Number.isFinite(params.release) ? params.release : 0);
  const gate = Math.max(0, Number.isFinite(params.gateSeconds) ? params.gateSeconds : 0);
  const elapsed = Math.max(0, Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0);

  const valueAt = (time: number): number => {
    if (attack > 0 && time < attack) {
      return time / attack;
    }
    if (decay > 0 && time < attack + decay) {
      return 1 + (sustain - 1) * ((time - attack) / decay);
    }
    return sustain;
  };

  if (elapsed <= gate + EPSILON) {
    if (attack > 0 && elapsed < attack) {
      return Math.min(1, Math.max(0, elapsed / attack));
    }
    if (decay > 0 && elapsed < attack + decay) {
      return Math.min(1, Math.max(0, 1 + (sustain - 1) * ((elapsed - attack) / decay)));
    }
    return sustain;
  }
  if (release <= EPSILON) {
    return 0;
  }
  const gateLevel = valueAt(gate);
  const releaseProgress = (elapsed - gate) / release;
  if (releaseProgress >= 1) {
    return 0;
  }
  return Math.max(0, gateLevel * (1 - releaseProgress));
}
