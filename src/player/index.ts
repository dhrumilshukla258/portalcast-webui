// The one place the app takes its player from. Which one it is (choice.ts) is settled before the player page opens and
// stays so until the app is loaded again; each player is a file of its own, and only the chosen one is loaded.
import { playerChoice } from './choice.ts';
import type { PlayerKit } from './types.ts';

export type * from './types.ts';

// Set by loadPlayer, before anything that draws them is there.
export let MediaPlayer: PlayerKit['MediaPlayer'];
export let MediaProvider: PlayerKit['MediaProvider'];
export let Captions: PlayerKit['Captions'];
export let ControlsGroup: PlayerKit['ControlsGroup'];
export let TimeSlider: PlayerKit['TimeSlider'];
export let Time: PlayerKit['Time'];
export let FullscreenButton: PlayerKit['FullscreenButton'];
export let GoogleCastButton: PlayerKit['GoogleCastButton'];
export let useMediaPlayer: PlayerKit['useMediaPlayer'];
export let useMediaRemote: PlayerKit['useMediaRemote'];
export let useMediaState: PlayerKit['useMediaState'];
export let useVideoQualityOptions: PlayerKit['useVideoQualityOptions'];
export let useAudioOptions: PlayerKit['useAudioOptions'];
export let useCaptionOptions: PlayerKit['useCaptionOptions'];

/** Asked at the start: signing in or moving about may change the address. */
const choice = playerChoice();
let isSet = false;

export async function loadPlayer(): Promise<void> {
  if (isSet) return;
  const { kit } = choice === 'new' ? await import('./ownKit.ts') : await import('./libraryKit.ts');
  if (isSet) return;
  isSet = true;
  ({
    MediaPlayer, MediaProvider, Captions, ControlsGroup, TimeSlider, Time, FullscreenButton, GoogleCastButton,
    useMediaPlayer, useMediaRemote, useMediaState, useVideoQualityOptions, useAudioOptions, useCaptionOptions,
  } = kit);
}
