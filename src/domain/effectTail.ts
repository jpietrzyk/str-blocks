export const EFFECT_TAIL_MAX_SECONDS = 16;
export const EFFECT_TAIL_SOURCE_LOOKBACK_SECONDS = 8;
export const EFFECT_TAIL_MAX_EVENTS = 256;
export const EFFECT_TAIL_MAX_ORBITS = 4;
export const EFFECT_TAIL_DECAY_THRESHOLD = 0.001;
export const EFFECT_TAIL_FADE_IN_SECONDS = 0.004;
export const EFFECT_TAIL_FADE_OUT_SECONDS = 0.05;

const DEFAULT_DELAY_FEEDBACK = 0.5;
const DEFAULT_DELAY_SYNC = 3 / 16;
const DEFAULT_ROOM_SECONDS = 2;
const MAX_DELAY_FEEDBACK = 0.98;
const EPSILON = 1e-9;

export interface OrbitEffectProfile {
  orbit: number;
  hasDelay: boolean;
  delaySeconds: number;
  delayFeedback: number;
  hasRoom: boolean;
  reverbSeconds: number;
  roomDuration?: number;
  roomFade?: number;
  roomLp?: number;
  roomDim?: number;
  roomIrSpeed?: number;
  roomIrBegin?: number;
  customIr?: boolean;
  roomIrBuffer?: AudioBuffer;
}

export interface OrbitEffectWindow {
  orbit: number;
  historyStartCycle: number;
  historySeconds: number;
  tailSeconds: number;
}

export interface EffectHistoryEvent {
  at: number;
  durationCycles: number;
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function orbitNumber(value: unknown): number {
  const parsed = numberValue(value);
  return parsed === undefined ? 1 : Math.trunc(parsed);
}

export function delayEchoes(
  feedback: number,
  threshold: number = EFFECT_TAIL_DECAY_THRESHOLD,
): number {
  const clampedFeedback = clamp(Number.isFinite(feedback) ? feedback : 0, 0, MAX_DELAY_FEEDBACK);
  if (clampedFeedback <= 0) {
    return 0;
  }
  const normalizedThreshold =
    Number.isFinite(threshold) && threshold > 0 && threshold < 1
      ? threshold
      : EFFECT_TAIL_DECAY_THRESHOLD;
  return Math.ceil(Math.log(normalizedThreshold) / Math.log(clampedFeedback));
}

export function orbitEffectProfile(
  value: Record<string, unknown> | null | undefined,
  cps: number,
): OrbitEffectProfile | null {
  if (!value || typeof value !== 'object' || !Number.isFinite(cps) || cps <= 0) {
    return null;
  }
  const orbit = orbitNumber(value.orbit);
  if (!Number.isFinite(orbit)) {
    return null;
  }

  const delaySend = numberValue(value.delay) ?? 0;
  const feedback = clamp(
    numberValue(value.delayfeedback) ?? DEFAULT_DELAY_FEEDBACK,
    0,
    MAX_DELAY_FEEDBACK,
  );
  const explicitDelaySeconds = numberValue(value.delaytime);
  const delaySeconds =
    explicitDelaySeconds !== undefined && explicitDelaySeconds > 0
      ? explicitDelaySeconds
      : (numberValue(value.delaysync) ?? DEFAULT_DELAY_SYNC) / cps;
  const hasDelay = delaySend > 0 && delaySeconds > 0 && feedback > 0;

  const roomSend = numberValue(value.room) ?? 0;
  const hasRoom = roomSend > 0;
  if (!hasDelay && !hasRoom) {
    return null;
  }

  const rawRoomDuration = numberValue(value.roomsize);
  const roomDuration =
    rawRoomDuration !== undefined && rawRoomDuration > 0
      ? rawRoomDuration
      : DEFAULT_ROOM_SECONDS;
  const customIr =
    value.ir !== undefined &&
    value.ir !== null &&
    !(typeof value.ir === 'string' && value.ir.trim() === '');
  const reverbSeconds = hasRoom
    ? customIr
      ? EFFECT_TAIL_MAX_SECONDS
      : Math.min(EFFECT_TAIL_MAX_SECONDS, roomDuration * 1.5)
    : 0;

  return {
    orbit,
    hasDelay,
    delaySeconds: hasDelay ? delaySeconds : 0,
    delayFeedback: hasDelay ? feedback : 0,
    hasRoom,
    reverbSeconds,
    ...(hasRoom
      ? {
          roomDuration,
          roomFade: numberValue(value.roomfade),
          roomLp: numberValue(value.roomlp),
          roomDim: numberValue(value.roomdim),
          roomIrSpeed: numberValue(value.irspeed),
          roomIrBegin: numberValue(value.irbegin),
          customIr,
        }
      : {}),
  };
}

export function orbitEffectWindows(
  profiles: readonly OrbitEffectProfile[],
  atCycle: number,
  cps: number,
): OrbitEffectWindow[] {
  if (!Number.isFinite(atCycle) || atCycle < 0 || !Number.isFinite(cps) || cps <= 0) {
    return [];
  }
  const byOrbit = new Map<number, { historySeconds: number; tailSeconds: number }>();
  for (const profile of profiles) {
    if (!profile || !Number.isFinite(profile.orbit)) {
      continue;
    }
    const echoes =
      profile.hasDelay && profile.delaySeconds > 0 && profile.delayFeedback > 0
        ? delayEchoes(profile.delayFeedback)
        : 0;
    const delayHistory = echoes * Math.max(0, profile.delaySeconds);
    const delayTail = (echoes + 1) * Math.max(0, profile.delaySeconds);
    const reverbSeconds = profile.hasRoom ? Math.max(0, profile.reverbSeconds) : 0;
    const historySeconds = Math.min(
      EFFECT_TAIL_MAX_SECONDS,
      Math.max(delayHistory, reverbSeconds),
    );
    const tailSeconds = Math.min(
      EFFECT_TAIL_MAX_SECONDS,
      Math.max(echoes > 0 ? delayTail : 0, reverbSeconds),
    );
    if (historySeconds <= 0 && tailSeconds <= 0) {
      continue;
    }
    const current = byOrbit.get(profile.orbit);
    byOrbit.set(profile.orbit, {
      historySeconds: Math.max(current?.historySeconds ?? 0, historySeconds),
      tailSeconds: Math.max(current?.tailSeconds ?? 0, tailSeconds),
    });
  }
  return [...byOrbit.entries()]
    .sort(([left], [right]) => left - right)
    .map(([orbit, window]) => ({
      orbit,
      historyStartCycle: Math.max(0, atCycle - window.historySeconds * cps),
      historySeconds: window.historySeconds,
      tailSeconds: window.tailSeconds,
    }));
}

export function selectEffectHistoryEvents<T extends EffectHistoryEvent>(
  events: readonly T[],
  fromCycle: number,
  atCycle: number,
): T[] {
  if (!Number.isFinite(fromCycle) || !Number.isFinite(atCycle) || atCycle <= fromCycle) {
    return [];
  }
  return events
    .filter(
      (event) =>
        event &&
        Number.isFinite(event.at) &&
        Number.isFinite(event.durationCycles) &&
        event.durationCycles > 0 &&
        event.at < atCycle - EPSILON &&
        event.at + event.durationCycles > fromCycle - EPSILON,
    )
    .slice()
    .sort((left, right) => left.at - right.at);
}
