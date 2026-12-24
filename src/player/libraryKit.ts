// The library player (@vidstack/react), as the app takes it (types.ts). The only file that knows the library.
import {
  Captions,
  Controls,
  FullscreenButton,
  GoogleCastButton,
  MediaPlayer,
  MediaProvider,
  Time,
  TimeSlider,
  useAudioOptions,
  useCaptionOptions,
  useMediaPlayer,
  useMediaRemote,
  useMediaState,
  useVideoQualityOptions,
} from '@vidstack/react';
import '@vidstack/react/player/styles/base.css';
import { createElement, type ComponentProps } from 'react';
import type { MediaPlayerProps, PlayerKit } from './types.ts';

type LibraryProps = ComponentProps<typeof MediaPlayer>;
const cast = { autoJoinPolicy: 'origin_scoped', language: 'en-US' } as LibraryProps['googleCast'];

const Player = (props: MediaPlayerProps) =>
  createElement(MediaPlayer, { ...(props as unknown as LibraryProps), viewType: 'video', googleCast: cast, playsInline: true, load: 'eager', keyDisabled: true });

export const kit = {
  MediaPlayer: Player,
  MediaProvider,
  Captions,
  ControlsGroup: Controls.Group,
  TimeSlider: TimeSlider.Root,
  Time,
  FullscreenButton,
  GoogleCastButton,
  useMediaPlayer,
  useMediaRemote,
  useMediaState,
  useVideoQualityOptions,
  useAudioOptions,
  useCaptionOptions,
  // The library's own types are wider than what the app uses.
} as unknown as PlayerKit;
