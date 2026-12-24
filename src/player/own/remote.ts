// What a button, a key or the system asks of the player. A press travels with the event it leads to (`event.request`),
// which is how the app tells the viewer's pause from the stream's.
import type { MediaRemote } from '../types.ts';
import { playerEvent } from './events.ts';
import type { OwnPlayer } from './player.ts';

/** Where muted sound comes back to when it was turned down to nothing. */
const HEARABLE = 0.25;

export class Remote implements MediaRemote {
  #player: () => OwnPlayer | null;
  constructor(player: () => OwnPlayer | null) { this.#player = player; }

  play = (): void => {
    const player = this.#player();
    if (player?.state.canPlay) player.play(playerEvent('media-play-request')).catch(() => {});
  };
  pause = (): void => {
    const player = this.#player();
    if (player?.state.canPlay) player.pause(playerEvent('media-pause-request')).catch(() => {});
  };
  togglePaused = (): void => (this.#player()?.state.paused ? this.play() : this.pause());

  toggleMuted = (): void => {
    const player = this.#player();
    if (!player) return;
    const { muted, volume } = player.state;
    player.engine?.setMuted(!muted);
    if (muted && volume === 0) player.engine?.setVolume(HEARABLE);
  };
  changeVolume = (volume: number): void => {
    const player = this.#player();
    if (!player || player.state.volume === volume) return;
    player.engine?.setVolume(volume);
    if (volume > 0 && player.state.muted) player.engine?.setMuted(false);
  };

  toggleFullscreen = (): void => {
    const player = this.#player();
    const change = player?.state.fullscreen ? player.fullscreen?.exit() : player?.fullscreen?.enter();
    change?.catch(() => {}); // the browser refused
  };

  seek = (seconds: number): void => { this.#player()?.seekTo(seconds); };

  cast = (): void => {
    const player = this.#player();
    if (player?.state.canGoogleCast) void import('./cast.ts').then(({ castFrom }) => castFrom(player)).catch(() => {});
  };
}
