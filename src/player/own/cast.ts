// Google Cast, through Google's own script: the device plays, this page shows and steers. Loaded with the first press.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Engine, EngineHost, Source } from './mediaEngine.ts';
import type { OwnPlayer } from './player.ts';
import type { TextTrack } from './textTrack.ts';

const SCRIPT = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
const page = window as any;
let script: Promise<void> | null = null;
let remotePlayer: any = null;

function loadCast(): Promise<void> {
  if (page.cast?.framework) return Promise.resolve();
  script ??= new Promise<void>((resolve, reject) => {
    page.__onGCastApiAvailable = (isThere: boolean) => (isThere ? resolve() : reject(new Error('Google Cast is not there')));
    const element = document.createElement('script');
    element.src = SCRIPT;
    element.onerror = () => reject(new Error('Google Cast did not load'));
    document.head.appendChild(element);
  }).catch((error) => {
    script = null;
    throw error;
  });
  return script;
}

const context = () => page.cast.framework.CastContext.getInstance();

/** Asks for a device and hands the stream over. Closing the choice changes nothing. */
export async function castFrom(player: OwnPlayer): Promise<void> {
  const { state } = player;
  const back = () => ({ time: state.currentTime, paused: state.paused });
  const set = (remote: typeof state.remote) => {
    state.remote = remote;
    state.changed();
  };
  try {
    await loadCast();
    const { cast: { framework }, chrome } = page;
    if (!remotePlayer) {
      remotePlayer = new framework.RemotePlayer();
      new framework.RemotePlayerController(remotePlayer);
    }
    context().setOptions({
      language: 'en-US',
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
      receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
      resumeSavedSession: true,
      androidReceiverCompatible: true,
    });
    set('connecting');
    const refused = await context().requestSession();
    if (refused) throw new Error(refused);
  } catch {
    set(state.isCasting ? 'connected' : 'disconnected');
    return;
  }
  state.castDevice = context().getCurrentSession()?.getCastDevice().friendlyName ?? null;
  set('connected');
  if (state.isCasting) return;
  const from = back();
  player.castWith((host) => new CastEngine(host, String(player.props.title ?? ''), from, (resume) => {
    set('disconnected');
    player.castWith(null, resume);
  }), from);
}

class CastEngine implements Engine {
  readonly type = 'google-cast';
  #host: EngineHost;
  #title: string;
  #from: { time: number; paused: boolean };
  #left: (resume: { time: number; paused: boolean }) => void;
  #stops: (() => void)[] = [];
  #frame = 0;
  #time = 0;
  #sent: TextTrack[] = [];
  #source: Source | null = null;
  #isIdle = false;

  constructor(host: EngineHost, title: string, from: { time: number; paused: boolean }, left: (resume: { time: number; paused: boolean }) => void) {
    this.#host = host;
    this.#title = title;
    this.#from = from;
    this.#left = left;
  }

  open(source: Source): void {
    this.#source = source;
    const { cast: { framework } } = page;
    const host = this.#host;
    const type = framework.RemotePlayerEventType;
    const on = (event: string, listener: () => void) => {
      remotePlayer.controller.addEventListener(event, listener);
      this.#stops.push(() => remotePlayer.controller.removeEventListener(event, listener));
    };
    const volume = () => { if (remotePlayer.isMediaLoaded) host.volume(remotePlayer.volumeLevel, remotePlayer.isMuted); };
    on(type.IS_MUTED_CHANGED, volume);
    on(type.VOLUME_LEVEL_CHANGED, volume);
    on(type.IS_PAUSED_CHANGED, () => (remotePlayer.isPaused ? host.paused() : host.played()));
    on(type.DURATION_CHANGED, () => host.ranges());
    on(type.PLAYER_STATE_CHANGED, () => this.#stateChanged());
    on(type.IS_CONNECTED_CHANGED, () => {
      if (!remotePlayer.isConnected) this.#left({ time: this.#time || this.#from.time, paused: host.state.paused });
    });
    const syncTracks = () => this.#showTracks();
    host.textTracks.addEventListener('mode-change', syncTracks);
    this.#stops.push(() => host.textTracks.removeEventListener('mode-change', syncTracks));
    void this.#load(this.#from);
  }

  play(): void {
    if (this.#isIdle) void this.#load({ time: 0, paused: false });
    else if (remotePlayer.isPaused) remotePlayer.controller.playOrPause();
  }
  pause(): void { if (!remotePlayer.isPaused) remotePlayer.controller.playOrPause(); }
  seek(time: number): void {
    this.#host.seeking(time);
    remotePlayer.currentTime = time;
    remotePlayer.controller.seek();
  }
  setVolume(volume: number): void {
    remotePlayer.volumeLevel = volume;
    remotePlayer.controller.setVolumeLevel();
  }
  setMuted(muted: boolean): void { if (muted !== remotePlayer.isMuted) remotePlayer.controller.muteOrUnmute(); }
  setRate(): void { /* the device plays at its own speed */ }
  ranges() {
    const end = remotePlayer.duration || 0;
    const all = { length: end ? 1 : 0, start: () => 0, end: () => end };
    return { buffered: all, seekable: all };
  }

  close(): void {
    this.#isClosed = true;
    cancelAnimationFrame(this.#frame);
    this.#stops.splice(0).forEach((stop) => stop());
    context().endCurrentSession(true);
  }

  async #load(from: { time: number; paused: boolean }): Promise<void> {
    const { chrome } = page;
    const { media } = chrome.cast;
    // The device has its own address on the network: it needs the whole link.
    const info = new media.MediaInfo(new URL(this.#source!.src, location.href).href, this.#source!.type);
    info.streamType = this.#host.state.streamType === 'live' ? media.StreamType.LIVE : media.StreamType.BUFFERED;
    info.metadata = new media.GenericMediaMetadata();
    info.metadata.title = this.#title;
    this.#sent = this.#host.textTracks.items.filter((track) => track.src && !track.id.startsWith('hls-'));
    info.tracks = this.#sent.map((track, index) => Object.assign(new media.Track(index, media.TrackType.TEXT), {
      name: track.label,
      trackContentId: new URL(track.src!, location.href).href,
      trackContentType: 'text/vtt',
      language: track.language,
      subtype: track.kind.toUpperCase(),
    }));
    const request = new media.LoadRequest(info);
    request.autoplay = !from.paused;
    request.currentTime = from.time;
    this.#isIdle = false;
    const refused = await context().getCurrentSession()?.loadMedia(request).catch((error: unknown) => error);
    if (this.#isClosed) return;
    if (refused) return this.#host.failed({ message: `Google Cast: ${String(refused)}`, code: 4 });
    this.#host.ready();
    this.#showTracks();
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(this.#tick);
  }

  #isClosed = false;

  #tick = (): void => {
    const time = remotePlayer.currentTime;
    if (time !== this.#time && remotePlayer.isMediaLoaded) {
      this.#time = time;
      this.#host.ranges();
      this.#host.time(time);
      if (this.#host.state.seeking) this.#host.seeked(time);
    }
    this.#frame = requestAnimationFrame(this.#tick);
  };

  #stateChanged(): void {
    const { PlayerState } = page.chrome.cast.media;
    const now = remotePlayer.playerState;
    this.#isIdle = now === PlayerState.IDLE;
    if (now === PlayerState.PLAYING) this.#host.playing();
    else if (now === PlayerState.BUFFERING) this.#host.waiting();
    else if (this.#isIdle && this.#host.state.canPlay) {
      cancelAnimationFrame(this.#frame);
      this.#host.paused();
      this.#host.ended();
    }
  }

  #showTracks(): void {
    const { EditTracksInfoRequest } = page.chrome.cast.media;
    const shown = this.#sent.map((track, index) => (track.mode === 'showing' ? index : -1)).filter((index) => index >= 0);
    context().getCurrentSession()?.getMediaSession()?.editTracksInfo(new EditTracksInfoRequest(shown), () => {}, () => {});
  }
}
