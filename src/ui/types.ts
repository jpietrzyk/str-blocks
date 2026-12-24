export type PlaySource = 'list' | 'editor' | 'track-list' | 'track-editor';

export interface TrackPlaybackInfo {
  totalLength: number;
  planSignature: string;
  startCycle: number;
  sessionId: number;
  draftIdentity?: number;
}

export interface PlayingState {
  kind: 'block' | 'track';
  id: string;
  name: string;
  source: PlaySource;
  track?: TrackPlaybackInfo;
}

export interface ScrubUiState {
  identity: number;
  name: string;
  totalLength: number;
  cycle: number;
  preparing: boolean;
  wasPlaying: boolean;
}
