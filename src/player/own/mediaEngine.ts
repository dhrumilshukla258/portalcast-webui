// The <video> element as the player hears it: its events in the order the app relies on, its time once per frame.
// The browser's own playback of files and HLS; hlsEngine.ts builds on it.
import { isHls, isSafari, isIos } from './browser.ts';
import { followNativeTracks } from './nativeTracks.ts';
import type { AudioTrackList, QualityList } from './lists.ts';
import type { PlayerState } from './state.ts';
import type { TextTrackList } from './textTrack.ts';

export interface Source { src: string; type: string }
export interface MediaFailure { message: string; code: number; error?: unknown }

/** What an engine tells the player (player.ts). */
export interface EngineHost {
  readonly state: PlayerState;
  readonly audioTracks: AudioTrackList;
  readonly qualities: QualityList;
  readonly textTracks: TextTrackList;
  ready(): void;
  played(): void;
  paused(): void;
  playing(): void;
  waiting(): void;
  stalled(): void;
  seeking(time: number): void;
  seeked(time: number): void;
  time(time: number): void;
  ended(): void;
  length(seconds: number): void;
  ranges(): void;
  volume(volume: number, muted: boolean): void;
  rate(rate: number): void;
  failed(failure: MediaFailure): void;
  request(type: string): void;
}

/** What plays a source: the browser, hls.js or a Google Cast device. */
export interface Engine {
  readonly type: string;
  open(source: Source): void;
  play(): Promise<void> | void;
  pause(): void;
  seek(time: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setRate(rate: number): void;
  ranges(): { buffered: PlayerState['buffered']; seekable: PlayerState['seekable'] };
  close(): void;
}

/** After a seek Safari shows the old place for a moment. */
const SAFARI_SETTLE_S = 0.35;
const decimals = (value: number): number => String(value).split('.')[1]?.length ?? 0;

export class MediaEngine implements Engine {
  readonly video: HTMLVideoElement;
  protected readonly host: EngineHost;
  /** Undone on `close`: listeners, handlers. */
  protected readonly undo: (() => void)[] = [];
  #frame = 0;
  #lastTime = 0;
  #seekedTo = -1;
  #isWaiting = false;
  /** The browser sends pause, waiting and the like for the empty element too; they count from here on. */
  #isLoaded = false;
  #source: Source | null = null;

  constructor(video: HTMLVideoElement, host: EngineHost) {
    this.video = video;
    this.host = host;
  }

  get type(): string { return 'video'; }

  open(source: Source): void {
    this.listen(source);
    this.appendSource(source);
    this.video.preload = 'metadata';
    this.video.load();
  }

  play(): Promise<void> | void { return this.video.play(); }
  pause(): void { this.video.pause(); }
  seek(time: number): void { this.video.currentTime = time; }
  setVolume(volume: number): void { this.video.volume = volume; }
  setMuted(muted: boolean): void { this.video.muted = muted; }
  setRate(rate: number): void { this.video.playbackRate = rate; }
  ranges() { return { buffered: this.video.buffered, seekable: this.video.seekable }; }

  /** The link inside the element: the browser's own playback, and AirPlay beside hls.js. */
  appendSource(source: Source): void {
    const before = this.video.querySelector('source[data-vds]');
    const element = before ?? document.createElement('source');
    element.setAttribute('src', source.src);
    element.setAttribute('type', source.type);
    element.setAttribute('data-vds', '');
    if (!before) this.video.appendChild(element);
  }
  removeSource(): void { this.video.querySelector('source[data-vds]')?.remove(); }

  close(): void {
    cancelAnimationFrame(this.#frame);
    this.undo.splice(0).forEach((undo) => undo());
    this.video.removeAttribute('src');
    this.removeSource();
    // Lets go of the connection and of what was loaded.
    this.video.load();
  }

  protected on(target: EventTarget, type: string, listener: (event: Event) => void): void {
    target.addEventListener(type, listener);
    this.undo.push(() => target.removeEventListener(type, listener));
  }

  protected listen(source: Source): void {
    this.#source = source;
    const { video, host } = this;
    const whenLoaded = (type: string, listener: () => void) => this.on(video, type, () => { if (this.#isLoaded) listener(); });

    this.on(video, 'loadedmetadata', () => this.#loaded());
    this.on(video, 'canplay', () => host.ready());
    this.on(video, 'durationchange', () => host.length(video.duration));
    this.on(video, 'progress', () => host.ranges());
    this.on(video, 'play', () => host.played());
    this.on(video, 'ratechange', () => host.rate(video.playbackRate));
    this.on(video, 'volumechange', () => host.volume(video.volume, video.muted));
    this.on(video, 'timeupdate', () => { if (host.state.paused || document.hidden) host.time(video.currentTime); });
    this.on(video, 'error', () => {
      if (video.error) host.failed({ message: video.error.message, code: video.error.code });
    });
    this.on(video, 'stalled', () => {
      host.stalled();
      this.#waits();
    });
    whenLoaded('waiting', () => this.#waits());
    whenLoaded('pause', () => {
      // An element that is only opening says pause as well.
      if (video.readyState === 1 && !this.#isWaiting) return;
      this.#isWaiting = false;
      cancelAnimationFrame(this.#frame);
      host.paused();
    });
    whenLoaded('playing', () => {
      if (video.paused) return;
      this.#isWaiting = false;
      host.playing();
      cancelAnimationFrame(this.#frame);
      this.#frame = requestAnimationFrame(this.#tick);
    });
    whenLoaded('seeking', () => host.seeking(video.currentTime));
    whenLoaded('seeked', () => this.#seeked());
    whenLoaded('ended', () => {
      cancelAnimationFrame(this.#frame);
      host.time(video.duration);
      host.ended();
    });
    // AirPlay: the television draws the subtitles.
    this.on(video, 'webkitcurrentplaybacktargetiswirelesschanged', () => {
      const isAway = !!(video as { webkitCurrentPlaybackTargetIsWireless?: boolean }).webkitCurrentPlaybackTargetIsWireless;
      host.state.remote = isAway ? 'connected' : 'disconnected';
      host.state.changed();
    });
    this.undo.push(followNativeTracks(video, host));
  }

  #loaded(): void {
    this.#isLoaded = true;
    this.#lastTime = 0;
    this.#seekedTo = -1;
    // Safari loads no further before somebody presses Play.
    if (isIos || (isSafari && this.#source && isHls(this.#source.type))) this.host.ready();
  }

  #waits(): void {
    if (this.video.readyState >= 3) return;
    this.#isWaiting = true;
    this.host.waiting();
  }

  /** `timeupdate` comes four times a second: too coarse for subtitles. */
  #tick = (): void => {
    this.#frame = requestAnimationFrame(this.#tick); // first: a fault while drawing must not stop the clock
    const time = this.video.currentTime;
    const isSettling = isSafari && time - this.#seekedTo < SAFARI_SETTLE_S;
    if (!isSettling && time !== this.#lastTime) {
      this.#lastTime = time;
      this.host.time(time);
    }
  };

  #seeked(): void {
    const { video, host } = this;
    this.#seekedTo = video.currentTime;
    host.time(video.currentTime);
    host.seeked(video.currentTime);
    // To the end, but short of it by a rounding: only playing on brings `ended`.
    const isAtEnd = Math.trunc(video.currentTime) === Math.trunc(video.duration) && decimals(video.duration) > decimals(video.currentTime);
    if (!isAtEnd) return;
    host.time(video.duration);
    if (!video.ended) host.request('media-play-request');
  }
}
