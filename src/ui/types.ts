export type PlaySource = 'list' | 'editor';

export interface PlayingState {
  id: string;
  name: string;
  source: PlaySource;
}
