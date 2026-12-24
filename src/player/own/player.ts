// The player: one <video>, what it knows (state.ts) and the events the app listens to, in the order the app relies on.
// How a source is played is the engine's business (mediaEngine.ts, hlsEngine.ts, cast.ts). Everything an engine says
// after it was replaced is dropped here, in `#hostFor`.
import type { MediaPlayerProps, MediaProviderAdapter, PlayerLike } from '../types.ts';
import { canUseHlsJs, isChrome, isHls, isIos, wantsLessMotion } from './browser.ts';
import { callSafely, Emitter, playerEvent, type PlayerEvent } from './events.ts';
import { Fullscreen } from './fullscreen.ts';
import { HlsEngine } from './hlsEngine.ts';
import { Idle } from './idle.ts';
import { AudioTrackList, QualityList } from './lists.ts';
import { MediaEngine, type Engine, type EngineHost, type Source } from './mediaEngine.ts';
import { offerMediaSession } from './mediaSession.ts';
import { Remote } from './remote.ts';
import { PlayerState } from './state.ts';
import { TextTrackList } from './textTrack.ts';

/** A stop shorter than this is not shown or told. */
const WAITING_MS = 300;
/** Seeking to the very first or last moment lands inside the video by this much. */
const EDGE_S = 0.1;
/** Where a live stream without a place of hls.js' starts, before its end. */
const LIVE_EDGE_S = 2;

type Told = Pick<MediaPlayerProps, 'autoplay' | 'storage' | 'streamType' | 'src'> & Record<string, unknown>;
type Setting = 'volume' | 'muted' | 'currentTime' | 'playbackRate';
interface Resume { time: number; paused: boolean }

/** `time-update` → `onTimeUpdate` */
const propOf = (type: string): string => `on-${type}`.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());

export class OwnPlayer extends Emitter implements PlayerLike {
  readonly state = new PlayerState();
  readonly audioTracks = new AudioTrackList();
  readonly qualities = new QualityList();
  readonly textTracks = new TextTrackList();
  readonly remote = new Remote(() => this);
  props: Told = { src: '', autoplay: false, storage: null, streamType: 'on-demand' };
  engine: Engine | null = null;
  fullscreen: Fullscreen | null = null;

  #box: HTMLElement | null = null;
  #video: HTMLVideoElement | null = null;
  #source: Source | null = null;
  #idle: Idle | null = null;
  #stops: (() => void)[] = [];
  #engineStop: (() => void) | null = null;
  #opening: ReturnType<typeof setTimeout> | undefined;
  #waiting: ReturnType<typeof setTimeout> | undefined;
  #ending: ReturnType<typeof setTimeout> | undefined;
  /** Set before it can play: done as soon as it can. */
  #settings = new Map<Setting, number | boolean>();
  #playRequest: Event | undefined;
  #pauseRequest: Event | undefined;
  #isAutoplaying = false;
  #isDragging = false;
  /** Where another engine goes on: to Google Cast and back. */
  #resume: Resume | null = null;
  #castEngine: ((host: EngineHost) => Engine) | null = null;

  constructor() {
    super();
    const { state } = this;
    const lists = () => {
      state.qualities = this.qualities.toArray();
      state.audioTracks = this.audioTracks.toArray();
      state.textTracks = this.textTracks.toArray();
      picked();
    };
    const picked = () => {
      state.quality = this.qualities.selected;
      state.autoQuality = this.qualities.auto;
      state.audioTrack = this.audioTracks.selected;
      state.textTrack = this.textTracks.selected;
      state.changed();
    };
    for (const list of [this.qualities, this.audioTracks, this.textTracks]) {
      for (const type of ['add', 'remove']) list.addEventListener(type, lists);
      for (const type of ['change', 'auto-change', 'mode-change']) list.addEventListener(type, picked);
    }
  }

  // ---- What the app reads and sets ----

  get currentTime(): number { return this.state.currentTime; }
  set currentTime(seconds: number) { this.#set('currentTime', seconds); }
  get duration(): number { return this.state.duration; }
  get paused(): boolean { return this.state.paused; }
  get volume(): number { return this.state.volume; }
  set volume(volume: number) { this.#set('volume', Math.min(1, Math.max(0, volume))); }
  get muted(): boolean { return this.state.muted; }
  set muted(muted: boolean) { this.#set('muted', muted); }
  get playbackRate(): number { return this.state.playbackRate; }
  set playbackRate(rate: number) { this.#set('playbackRate', rate); }

  /** `request`: the press that asks for it. Fails when the browser refuses. */
  async play(request?: Event): Promise<void> {
    const { engine, state } = this;
    if (!state.paused) return;
    this.#playRequest = request;
    const isAuto = this.#isAutoplaying;
    try {
      if (!engine || !state.canPlay) throw new Error('nothing to play yet');
      // The app then starts it itself, as somebody pressed Play for it (VideoPlayerContent).
      if (isAuto && wantsLessMotion()) throw new Error('no autoplay: the device asks for less motion');
      await engine.play();
    } catch (error) {
      if (this.engine === engine) this.#refused(error, isAuto);
      throw error;
    }
  }

  async pause(request?: Event): Promise<void> {
    if (this.state.paused) return;
    if (!this.engine || !this.state.canPlay) throw new Error('nothing to pause yet');
    this.#pauseRequest = request;
    this.engine.pause();
  }

  /** A press on the seek bar or a media key: not on a channel. */
  seekTo(seconds: number): void {
    this.#isDragging = false;
    if (!this.state.canPlay || !this.state.canSeek) return;
    this.engine?.seek(this.#within(seconds));
  }

  /** The seek bar is held: the picture stays, and what it says meanwhile does not count. */
  drag(): void {
    this.#isDragging = true;
    this.state.seeking = true;
    this.state.changed();
  }

  /** Let go without a new place. */
  release(): void {
    this.#isDragging = false;
    this.state.seeking = false;
    this.state.changed();
  }

  holdControls(isHeld: boolean): void { this.#idle?.hold(isHeld); }

  // ---- On the page, and off it ----

  attach(box: HTMLElement): void {
    this.#box = box;
    this.fullscreen = new Fullscreen(box, () => this.#video, this.#fullscreenChanged);
    this.#idle = new Idle(box, this.state);
    this.#stops.push(offerMediaSession(this));
  }

  detach(): void {
    this.setSource('');
    this.textTracks.clear();
    this.#stops.splice(0).forEach((stop) => stop());
    this.#idle?.close();
    this.fullscreen?.close();
    this.#idle = this.fullscreen = this.#box = null;
    this.#settings.clear();
  }

  /** The element to play in; null: it goes away. */
  setVideo(video: HTMLVideoElement | null): void {
    if (!video && this.engine && !this.state.isCasting) this.#close();
    this.#video = video;
    if (video) this.#openSoon();
  }

  setSource(source: MediaPlayerProps['src']): void {
    const next = source || null;
    if (next?.src === this.#source?.src && next?.type === this.#source?.type) return;
    clearTimeout(this.#opening);
    this.#resume = null;
    this.#close();
    this.#source = next;
    this.state.streamType = this.props.streamType;
    this.state.canGoogleCast = isChrome && !isIos && !!next;
    this.state.changed();
    this.#tell('source-change', { detail: next });
    if (next) this.#openSoon();
  }

  /** Google Cast plays from now on (null: this page again), from the same place. */
  castWith(engine: ((host: EngineHost) => Engine) | null, resume: Resume): void {
    if (!this.#source) return;
    this.#close();
    this.#resume = resume;
    this.#castEngine = engine;
    this.state.isCasting = !!engine;
    // The page takes the video away, or brings it back and calls `setVideo`.
    this.state.changed();
    this.#openSoon();
  }

  // ---- A source ----

  /** Not in the same turn: the app's own listeners come first. */
  #openSoon(): void {
    clearTimeout(this.#opening);
    this.#opening = setTimeout(() => this.#open());
  }

  #open(): void {
    const source = this.#source;
    if (!source || this.engine) return;
    const { host, belongTo } = this.#hostFor();
    let engine: Engine | null = null;
    if (this.#castEngine) engine = this.#castEngine(host);
    else if (!this.#video) return;
    else if (isHls(source.type) && canUseHlsJs()) engine = new HlsEngine(this.#video, host);
    else if (this.#video.canPlayType(source.type)) engine = new MediaEngine(this.#video, host);
    if (!engine) return this.#failed({ message: 'this browser cannot play this kind of stream', code: 4 });
    belongTo(engine);
    this.engine = engine;
    if (this.#video) this.#engineStop = Fullscreen.followVideo(this.#video, this.textTracks, this.#fullscreenChanged);
    this.#tell('provider-change', { detail: engine as MediaProviderAdapter });
    // The app may have closed it just now.
    if (this.engine === engine) engine.open(source);
  }

  #close(): void {
    const { engine } = this;
    this.engine = null;
    this.#engineStop?.();
    this.#engineStop = null;
    engine?.close();
    this.#forget();
    clearTimeout(this.#ending);
    this.#isAutoplaying = this.#isDragging = false;
    this.#playRequest = this.#pauseRequest = undefined;
    this.audioTracks.clear();
    this.qualities.clear();
    this.state.reset();
    this.#box?.setAttribute('aria-busy', 'true');
    if (engine) this.#tell('provider-change', { detail: null });
  }

  /** The player as one engine sees it: deaf once another one has taken over. */
  #hostFor(): { host: EngineHost; belongTo: (engine: Engine) => void } {
    let mine: Engine | null = null;
    const heard = <A extends unknown[]>(act: (...args: A) => void) => (...args: A): void => {
      if (mine && this.engine === mine) act(...args);
    };
    const host: EngineHost = {
      state: this.state,
      audioTracks: this.audioTracks,
      qualities: this.qualities,
      textTracks: this.textTracks,
      ready: heard(() => void this.#ready()),
      played: heard(() => this.#played()),
      paused: heard(() => this.#paused()),
      playing: heard(() => this.#playing()),
      waiting: heard(() => this.#waits()),
      stalled: heard(() => this.#tell('stalled')),
      seeking: heard((time) => this.#seeking(time)),
      seeked: heard((time) => this.#seeked(time)),
      time: heard((time) => this.#time(time)),
      ended: heard(() => this.#ended()),
      length: heard((seconds) => {
        if (Number.isNaN(seconds)) return;
        this.state.length = seconds;
        this.state.changed();
      }),
      ranges: heard(() => {
        Object.assign(this.state, this.engine?.ranges());
        this.state.changed();
      }),
      volume: heard((volume, muted) => {
        this.state.volume = volume;
        this.state.muted = muted || volume === 0;
        this.state.changed();
        this.#tell('volume-change', { detail: { volume, muted } });
      }),
      rate: heard((rate) => {
        this.state.playbackRate = rate;
        this.state.changed();
      }),
      failed: heard((failure) => this.#failed(failure)),
      request: heard((type) => void this.play(playerEvent(type)).catch(() => {})),
    };
    return { host, belongTo: (engine) => { mine = engine; } };
  }

  // ---- What happens ----

  /** Tells the app: the component's `on…` first, then the listeners. The words come as vidstack gives them. */
  #tell(type: string, more?: Parameters<typeof playerEvent>[1]): void {
    const event = playerEvent(type, more);
    const listener = this.props[propOf(type)];
    if (typeof listener === 'function') {
      callSafely((e: PlayerEvent) => (e.detail === undefined ? listener(e) : listener(e.detail, e)), event);
    }
    this.emit(event);
  }

  async #ready(): Promise<void> {
    const { engine, state } = this;
    if (!engine || state.canPlay) return;
    Object.assign(state, engine.ranges());
    state.canPlay = true;
    this.#box?.setAttribute('aria-busy', 'false');
    state.changed();
    this.#idle?.show();
    this.#tell('can-play');
    if (this.engine !== engine) return;
    for (const [name, value] of [...this.#settings]) this.#apply(name, value);
    this.#settings.clear();

    const resume = this.#resume;
    this.#resume = null;
    const kept = resume ? resume.time : await this.props.storage?.getTime();
    const volume = await this.props.storage?.getVolume();
    const muted = await this.props.storage?.getMuted();
    // Another source by now, or it was closed.
    if (this.engine !== engine) return;
    if (!state.isCasting) {
      engine.setVolume(volume ?? 1);
      engine.setMuted(!!muted);
      if (kept && kept > 0) engine.seek(kept);
    }
    if (resume ? !resume.paused : !state.started && this.props.autoplay) {
      this.#isAutoplaying = !resume;
      await this.play().catch(() => {});
    } else if (kept && kept > 0) {
      state.started = true;
      state.changed();
    }
  }

  #played(): void {
    const { state } = this;
    // From the start again when it stands at its end.
    if (state.ended || state.time < state.seekableStart || Math.abs(state.currentTime - state.duration) < EDGE_S) this.seekTo(state.seekableStart);
    if (!state.paused) return;
    const request = this.#playRequest;
    this.#playRequest = undefined;
    this.#isAutoplaying = false;
    Object.assign(state, { paused: false, autoPlayError: null, ended: false });
    state.changed();
    this.#idle?.start();
    this.#tell('play', request && { request });
  }

  #refused(error: unknown, isAuto: boolean): void {
    this.#playRequest = undefined;
    this.#isAutoplaying = false;
    this.#forget();
    const detail = { muted: this.state.muted, error };
    Object.assign(this.state, { paused: true, playing: false });
    if (isAuto) this.state.autoPlayError = detail;
    this.state.changed();
    if (!isAuto) return;
    this.#idle?.show();
    this.#tell('auto-play-fail', { detail });
  }

  #playing(): void {
    const { engine, state } = this;
    this.#pauseRequest = undefined;
    this.#forget();
    Object.assign(state, { paused: false, playing: true, seeking: false, ended: false });
    if (state.live && !state.started && state.currentTime === 0) {
      const edge = state.liveSync?.() ?? state.seekableEnd - LIVE_EDGE_S;
      if (Number.isFinite(edge)) engine?.seek(edge);
    }
    state.started = true;
    state.changed();
    this.#tell('playing');
  }

  #paused(): void {
    const request = this.#pauseRequest;
    this.#pauseRequest = undefined;
    clearTimeout(this.#waiting);
    Object.assign(this.state, { paused: true, playing: false, waiting: false });
    this.state.changed();
    this.#idle?.show();
    this.#tell('pause', request && { request });
  }

  /** No longer waiting, nor about to. */
  #forget(): void {
    clearTimeout(this.#waiting);
    if (!this.state.waiting) return;
    this.state.waiting = false;
    this.state.changed();
  }

  #waits(): void {
    if (this.#isDragging) return;
    clearTimeout(this.#waiting);
    this.#waiting = setTimeout(() => {
      Object.assign(this.state, { waiting: true, playing: false });
      this.state.changed();
      this.#tell('waiting');
    }, WAITING_MS);
  }

  #time(time: number): void {
    const { state } = this;
    const now = Math.min(time, state.seekableEnd);
    if (!Number.isFinite(now)) return;
    state.time = now;
    state.waiting = false;
    state.changed();
    if (state.canPlay) void this.props.storage?.setTime?.(now);
    this.#tell('time-update', { detail: { currentTime: state.currentTime } });
  }

  #seeking(time: number): void {
    const { state } = this;
    state.seeking = true;
    state.time = time;
    state.changed();
    if (state.paused) this.#waits();
  }

  #seeked(time: number): void {
    const { state } = this;
    if (!this.#isDragging && state.seeking) {
      if (state.paused) this.#forget();
      state.seeking = false;
      state.time = time;
    }
    if (!state.live) {
      if (Math.floor(state.currentTime) === Math.floor(state.seekableEnd)) this.#ended();
      else state.ended = false;
    }
    state.changed();
  }

  #ended(): void {
    const { engine, state } = this;
    if (state.ended) return;
    clearTimeout(this.#ending);
    this.#ending = setTimeout(() => {
      if (this.engine !== engine || state.ended) return;
      this.#time(state.duration);
      if (!state.paused) this.#paused();
      state.seeking = false;
      state.ended = true;
      this.#forget();
      state.changed();
      if (Number.isFinite(state.duration)) void this.props.storage?.setTime?.(state.duration, true);
      this.#tell('ended');
    });
  }

  #failed(failure: { message: string; code: number; error?: unknown }): void {
    this.state.error = failure;
    this.state.changed();
    this.#tell('error', { detail: failure });
  }

  #fullscreenChanged = (isFull: boolean): void => {
    this.state.fullscreen = isFull;
    this.state.changed();
  };

  // ---- Settings and places ----

  #set(name: Setting, value: number | boolean): void {
    if (this.engine && this.state.canPlay) this.#apply(name, value);
    else this.#settings.set(name, value);
  }

  #apply(name: Setting, value: number | boolean): void {
    const { engine } = this;
    if (name === 'volume') engine?.setVolume(value as number);
    else if (name === 'muted') engine?.setMuted(value as boolean);
    else if (name === 'playbackRate') engine?.setRate(value as number);
    else if (value !== this.state.currentTime) {
      const at = this.#within(value as number);
      if (Number.isFinite(at)) engine?.seek(at);
    }
  }

  #within(seconds: number): number {
    const { seekableStart: start, seekableEnd: end } = this.state;
    if (Math.floor(seconds) === Math.floor(start)) return start;
    if (Math.floor(seconds) === Math.floor(end)) return end;
    return Math.min(Math.max(start + EDGE_S, seconds), end - EDGE_S);
  }
}
