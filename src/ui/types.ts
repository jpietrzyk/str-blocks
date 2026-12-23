export type PlaySource = 'list' | 'editor' | 'track-list' | 'track-editor';

export interface PlayingState {
  kind: 'block' | 'track';
  id: string;
  name: string;
  source: PlaySource;
}
