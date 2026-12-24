// What the app uses of a player: both players (libraryKit.ts, ownKit.ts) offer exactly this.
import type { ComponentType, HTMLAttributes, ReactNode, Ref, RefObject } from 'react';

export type PlayerSrc = '' | { src: string; type: 'application/x-mpegurl' | 'video/mp4' };

/** Where a film starts and where its place is kept (utils/playbackPosition.ts). */
export interface MediaStorage {
  getTime(): Promise<number | null>;
  setTime?(time: number, ended?: boolean): Promise<void>;
  getVolume(): Promise<number | null>;
  getMuted(): Promise<boolean | null>;
  getAudioGain(): Promise<number | null>;
  getPlaybackRate(): Promise<number | null>;
  getVideoQuality(): Promise<null>;
  getCaptions(): Promise<boolean | null>;
  getLang(): Promise<string | null>;
}

/** What opens a source. `library`, `config` and `onInstance` are there when `type` is 'hls'. */
export interface MediaProviderAdapter {
  readonly type: string;
  library?: unknown;
  config?: Record<string, unknown>;
  onInstance?(callback: (hls: unknown) => void): void;
}

export interface MediaRemote {
  togglePaused(): void;
  toggleMuted(): void;
  toggleFullscreen(): void;
  changeVolume(volume: number): void;
}

export interface MediaState {
  paused: boolean;
  fullscreen: boolean;
  duration: number;
  volume: number;
  muted: boolean;
  waiting: boolean;
}

/** The player object, as far as the shared components touch it with types. */
export interface PlayerLike {
  readonly state: { readonly started: boolean; readonly currentTime: number };
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface TrackChoice<T> {
  label: string;
  value: string;
  track: T;
  select(): void;
}
export interface NamedTrack { id: string; label: string; language: string; kind: string }

export interface MediaPlayerProps extends Pick<HTMLAttributes<HTMLElement>, 'className' | 'title' | 'onDoubleClick'> {
  children?: ReactNode;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ref?: Ref<any>;
  src: PlayerSrc;
  streamType: 'live' | 'on-demand';
  autoplay: boolean;
  storage: MediaStorage | null;
  onProviderChange?(provider: MediaProviderAdapter | null): void;
  onCanPlay?(): void;
  onAutoPlayFail?(): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onVolumeChange?(event: any): void;
  onTimeUpdate?(): void;
  onWaiting?(): void;
  onPlaying?(): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onPause?(event: any): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onError?(event: any): void;
  onEnded?(): void;
}

type Box = ComponentType<HTMLAttributes<HTMLDivElement>>;
type ButtonBox = ComponentType<HTMLAttributes<HTMLButtonElement>>;

export interface PlayerKit {
  MediaPlayer: ComponentType<MediaPlayerProps>;
  /** The `<video>`; its `<track>` children are the subtitles from outside the file. */
  MediaProvider: ComponentType<{ children?: ReactNode }>;
  Captions: ComponentType<{ className?: string }>;
  ControlsGroup: Box;
  TimeSlider: ComponentType<{
    className?: string;
    children?: ReactNode;
    tabIndex?: number;
    onDragStart?(): void;
    onDragEnd?(): void;
    /** In percent of the length. */
    onDragValueChange?(percent: number): void;
  }>;
  Time: ComponentType<{ type: 'current' | 'duration'; remainder?: boolean }>;
  FullscreenButton: ButtonBox;
  GoogleCastButton: ButtonBox;
  useMediaPlayer(): PlayerLike | null;
  useMediaRemote(player?: RefObject<unknown>): MediaRemote;
  useMediaState<K extends keyof MediaState>(key: K, player?: RefObject<unknown>): MediaState[K];
  useVideoQualityOptions(how: { auto: true; sort: 'ascending' }): { label: string; value: string; select(): void }[] & {
    selectedValue: string;
    selectedQuality: { height: number } | null;
  };
  useAudioOptions(): TrackChoice<NamedTrack>[] & { selectedValue: string | undefined };
  /** The first one is Off, with no track. */
  useCaptionOptions(): TrackChoice<NamedTrack | null>[] & { selectedValue: string };
}
