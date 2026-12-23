export const BEATS_PER_CYCLE = 4;

export function roundTempo(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export function isValidTempo(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

export function cpmToBpm(cpm: number): number {
  return roundTempo(cpm * BEATS_PER_CYCLE);
}

export function bpmToCpm(bpm: number): number {
  return roundTempo(bpm / BEATS_PER_CYCLE);
}

export function cpmToCps(cpm: number): number {
  return roundTempo(cpm / 60);
}

export function formatTempo(value: number): string {
  return String(roundTempo(value));
}
