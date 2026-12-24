import { playbackClipBlocks, type TrackPlaybackPlan } from './track';

export const MIX_GAIN_MIN = 0;
export const MIX_GAIN_MAX = 2;
export const MIX_PAN_MIN = -1;
export const MIX_PAN_MAX = 1;
export const MIX_SEND_MIN = 0;
export const MIX_SEND_MAX = 1;

export interface MixOverrides {
  gain?: number;
  pan?: number;
  mute?: boolean;
  solo?: boolean;
  room?: number;
  delay?: number;
  extra?: Record<string, unknown>;
}

export interface MixerChannel {
  gain: number;
  pan?: number;
  mute: boolean;
  solo: boolean;
  room?: number;
  delay?: number;
  extra: Record<string, unknown>;
}

export interface TrackMixer {
  master: { gain: number; extra: Record<string, unknown> };
  channels: Record<string, MixerChannel>;
  extra: Record<string, unknown>;
}

export interface EffectiveMix {
  gain: number;
  pan?: number;
  mute: boolean;
  solo: boolean;
  room?: number;
  delay?: number;
  audible: boolean;
}

export interface ResolvedTrackMix {
  masterGain: number;
  occurrences: Record<string, EffectiveMix>;
  channels: Array<{ blockId: string; channel: MixerChannel }>;
}

const MIX_OVERRIDE_KEYS = new Set(['gain', 'pan', 'mute', 'solo', 'room', 'delay']);
const MIXER_KEYS = new Set(['master', 'channels']);
const MIXER_CHANNEL_KEYS = new Set(['gain', 'pan', 'mute', 'solo', 'room', 'delay']);

export function createDefaultMixer(): TrackMixer {
  return { master: { gain: 1, extra: {} }, channels: {}, extra: {} };
}

export function createDefaultOverrides(): MixOverrides {
  return {};
}

export function createDefaultChannel(): MixerChannel {
  return { gain: 1, mute: false, solo: false, extra: {} };
}

export function isEmptyOverrides(overrides: MixOverrides | undefined): boolean {
  if (!overrides) {
    return true;
  }
  return (
    overrides.gain === undefined &&
    overrides.pan === undefined &&
    overrides.mute === undefined &&
    overrides.solo === undefined &&
    overrides.room === undefined &&
    overrides.delay === undefined &&
    Object.keys(overrides.extra ?? {}).length === 0
  );
}

export function overridesFromUnknown(value: unknown): MixOverrides | string {
  if (value === undefined || value === null) {
    return {};
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return 'Pole "overrides" musi być obiektem.';
  }
  const raw = value as Record<string, unknown>;
  const overrides: MixOverrides = {};
  const checkNumber = (
    key: 'gain' | 'pan' | 'room' | 'delay',
    min: number,
    max: number,
  ): string | null => {
    const field = raw[key];
    if (field === undefined || field === null) {
      return null;
    }
    if (typeof field !== 'number' || !Number.isFinite(field) || field < min || field > max) {
      return `Pole overrides.${key} musi być liczbą z zakresu ${min}..${max}.`;
    }
    overrides[key] = field;
    return null;
  };
  for (const [key, min, max] of [
    ['gain', MIX_GAIN_MIN, MIX_GAIN_MAX],
    ['pan', MIX_PAN_MIN, MIX_PAN_MAX],
    ['room', MIX_SEND_MIN, MIX_SEND_MAX],
    ['delay', MIX_SEND_MIN, MIX_SEND_MAX],
  ] as const) {
    const error = checkNumber(key, min, max);
    if (error) {
      return error;
    }
  }
  for (const key of ['mute', 'solo'] as const) {
    const field = raw[key];
    if (field === undefined || field === null) {
      continue;
    }
    if (typeof field !== 'boolean') {
      return `Pole overrides.${key} musi być wartością true/false.`;
    }
    overrides[key] = field;
  }
  const extra: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (!MIX_OVERRIDE_KEYS.has(key)) {
      extra[key] = entry;
    }
  }
  if (Object.keys(extra).length > 0) {
    overrides.extra = extra;
  }
  return overrides;
}

export function channelFromUnknown(value: unknown): MixerChannel | string {
  if (value === undefined || value === null) {
    return createDefaultChannel();
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return 'Kanał miksera musi być obiektem.';
  }
  const raw = value as Record<string, unknown>;
  const channel = createDefaultChannel();
  if (raw.gain !== undefined && raw.gain !== null) {
    if (
      typeof raw.gain !== 'number' ||
      !Number.isFinite(raw.gain) ||
      raw.gain < MIX_GAIN_MIN ||
      raw.gain > MIX_GAIN_MAX
    ) {
      return `Pole mixer.channels.gain musi być liczbą z zakresu ${MIX_GAIN_MIN}..${MIX_GAIN_MAX}.`;
    }
    channel.gain = raw.gain;
  }
  for (const key of ['pan', 'room', 'delay'] as const) {
    const field = raw[key];
    if (field === undefined || field === null) {
      continue;
    }
    const min = key === 'pan' ? MIX_PAN_MIN : MIX_SEND_MIN;
    const max = key === 'pan' ? MIX_PAN_MAX : MIX_SEND_MAX;
    if (typeof field !== 'number' || !Number.isFinite(field) || field < min || field > max) {
      return `Pole mixer.channels.${key} musi być liczbą z zakresu ${min}..${max}.`;
    }
    channel[key] = field;
  }
  for (const key of ['mute', 'solo'] as const) {
    const field = raw[key];
    if (field === undefined || field === null) {
      continue;
    }
    if (typeof field !== 'boolean') {
      return `Pole mixer.channels.${key} musi być wartością true/false.`;
    }
    channel[key] = field;
  }
  const extra: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (!MIXER_CHANNEL_KEYS.has(key)) {
      extra[key] = entry;
    }
  }
  channel.extra = extra;
  return channel;
}

export function mixerFromUnknown(value: unknown): TrackMixer | string {
  if (value === undefined || value === null) {
    return createDefaultMixer();
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return 'Pole "mixer" musi być obiektem.';
  }
  const raw = value as Record<string, unknown>;
  const mixer = createDefaultMixer();
  if (raw.master !== undefined && raw.master !== null) {
    if (typeof raw.master !== 'object' || Array.isArray(raw.master)) {
      return 'Pole "mixer.master" musi być obiektem.';
    }
    const master = raw.master as Record<string, unknown>;
    if (master.gain !== undefined && master.gain !== null) {
      if (
        typeof master.gain !== 'number' ||
        !Number.isFinite(master.gain) ||
        master.gain < MIX_GAIN_MIN ||
        master.gain > MIX_GAIN_MAX
      ) {
        return `Pole mixer.master.gain musi być liczbą z zakresu ${MIX_GAIN_MIN}..${MIX_GAIN_MAX}.`;
      }
      mixer.master.gain = master.gain;
    }
    for (const [key, entry] of Object.entries(master)) {
      if (key !== 'gain') {
        mixer.master.extra[key] = entry;
      }
    }
  }
  if (raw.channels !== undefined && raw.channels !== null) {
    if (typeof raw.channels !== 'object' || Array.isArray(raw.channels)) {
      return 'Pole "mixer.channels" musi być obiektem.';
    }
    for (const [blockId, entry] of Object.entries(raw.channels as Record<string, unknown>)) {
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(blockId)) {
        return `Pole mixer.channels zawiera niepoprawne id bloku "${blockId}".`;
      }
      const parsed = channelFromUnknown(entry);
      if (typeof parsed === 'string') {
        return parsed;
      }
      mixer.channels[blockId] = parsed;
    }
  }
  for (const [key, entry] of Object.entries(raw)) {
    if (!MIXER_KEYS.has(key)) {
      mixer.extra[key] = entry;
    }
  }
  return mixer;
}

export function resolveEffectiveMix(
  channel: MixerChannel | undefined,
  clip: MixOverrides | undefined,
  block: MixOverrides | undefined,
): EffectiveMix {
  const base = channel ?? createDefaultChannel();
  const gain = base.gain * (clip?.gain ?? 1) * (block?.gain ?? 1);
  const pick = <K extends 'pan' | 'room' | 'delay'>(key: K): number | undefined => {
    if (block?.[key] !== undefined) {
      return block[key];
    }
    if (clip?.[key] !== undefined) {
      return clip[key];
    }
    return base[key];
  };
  const pickBool = (key: 'mute' | 'solo'): boolean => {
    if (block?.[key] !== undefined) {
      return block[key] as boolean;
    }
    if (clip?.[key] !== undefined) {
      return clip[key] as boolean;
    }
    return base[key];
  };
  return {
    gain: Number.isFinite(gain) ? gain : 1,
    pan: pick('pan'),
    mute: pickBool('mute'),
    solo: pickBool('solo'),
    room: pick('room'),
    delay: pick('delay'),
    audible: true,
  };
}

export function resolveTrackMix(plan: TrackPlaybackPlan): ResolvedTrackMix {
  const occurrences: Record<string, EffectiveMix> = {};
  const channelsById = new Map<string, MixerChannel>();
  for (const block of plan.blocks) {
    const channel = plan.mixer?.channels?.[block.id] ?? createDefaultChannel();
    channelsById.set(block.id, channel);
  }
  const channelList: Array<{ blockId: string; channel: MixerChannel }> = [];
  plan.blocks.forEach((block) => {
    channelList.push({ blockId: block.id, channel: channelsById.get(block.id)! });
  });
  plan.clips.forEach((clip, clipIndex) => {
    playbackClipBlocks(clip).forEach((block) => {
      const occurrenceId = `${clipIndex}:${block.id}`;
      const channel = channelsById.get(block.id) ?? plan.mixer?.channels?.[block.id];
      occurrences[occurrenceId] = resolveEffectiveMix(channel, clip.overrides, block.overrides);
    });
  });
  const soloActive = Object.values(occurrences).some((mix) => mix.solo && !mix.mute);
  for (const mix of Object.values(occurrences)) {
    mix.audible = !mix.mute && (!soloActive || mix.solo);
  }
  return {
    masterGain: plan.mixer?.master?.gain ?? 1,
    occurrences,
    channels: channelList,
  };
}

export function isNeutralMix(mix: EffectiveMix): boolean {
  return (
    mix.audible &&
    mix.gain === 1 &&
    mix.pan === undefined &&
    mix.room === undefined &&
    mix.delay === undefined
  );
}

export function applyMixToValue(
  value: Record<string, unknown>,
  mix: EffectiveMix,
): Record<string, unknown> | null {
  if (!mix.audible) {
    return null;
  }
  const next: Record<string, unknown> = { ...value };
  const existingGain =
    typeof next.gain === 'number' && Number.isFinite(next.gain) ? next.gain : 1;
  next.gain = existingGain * mix.gain;
  if (!Number.isFinite(next.gain)) {
    next.gain = 1;
  }
  if (mix.pan !== undefined) {
    next.pan = mix.pan;
  }
  if (mix.room !== undefined) {
    next.room = mix.room;
  }
  if (mix.delay !== undefined) {
    next.delay = mix.delay;
  }
  return next;
}

export function overridesEqual(left: MixOverrides | undefined, right: MixOverrides | undefined): boolean {
  return JSON.stringify(normalizeOverridesForKey(left)) === JSON.stringify(normalizeOverridesForKey(right));
}

export function normalizeOverridesForKey(overrides: MixOverrides | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!overrides) {
    return out;
  }
  for (const key of ['gain', 'pan', 'mute', 'solo', 'room', 'delay'] as const) {
    if (overrides[key] !== undefined) {
      out[key] = overrides[key];
    }
  }
  if (overrides.extra && Object.keys(overrides.extra).length > 0) {
    out.extra = sortRecord(overrides.extra);
  }
  return out;
}

export function sortRecord(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const value = record[key];
    out[key] = value && typeof value === 'object' && !Array.isArray(value)
      ? sortRecord(value as Record<string, unknown>)
      : value;
  }
  return out;
}

export function normalizeMixerForKey(mixer: TrackMixer | undefined): Record<string, unknown> {
  if (!mixer) {
    return {};
  }
  const channels: Record<string, unknown> = {};
  for (const blockId of Object.keys(mixer.channels).sort()) {
    const channel = mixer.channels[blockId];
    const out: Record<string, unknown> = {
      gain: channel.gain,
      mute: channel.mute,
      solo: channel.solo,
    };
    if (channel.pan !== undefined) out.pan = channel.pan;
    if (channel.room !== undefined) out.room = channel.room;
    if (channel.delay !== undefined) out.delay = channel.delay;
    if (Object.keys(channel.extra ?? {}).length > 0) out.extra = sortRecord(channel.extra);
    channels[blockId] = out;
  }
  const master: Record<string, unknown> = { gain: mixer.master.gain };
  if (Object.keys(mixer.master.extra ?? {}).length > 0) {
    master.extra = sortRecord(mixer.master.extra);
  }
  const out: Record<string, unknown> = { master, channels };
  if (Object.keys(mixer.extra ?? {}).length > 0) {
    out.extra = sortRecord(mixer.extra);
  }
  return out;
}
