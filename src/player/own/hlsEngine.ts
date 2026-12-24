// HLS through our vendored hls.js. Its settings and what happens after an error belong to context/video/useHlsRecovery.ts:
// it sets `library` and `config` and gets the instance.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { isChrome } from './browser.ts';
import type { Cue } from './cues.ts';
import { MediaEngine, type EngineHost, type Source } from './mediaEngine.ts';
import { TextTrack } from './textTrack.ts';

const libraries = new Map<string, Promise<any>>();

/** The library is a file of its own that puts `Hls` on the page; it is loaded once. */
function loadLibrary(address: string): Promise<any> {
  let library = libraries.get(address);
  if (!library) {
    library = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = address;
      script.onload = () => {
        const Hls = (window as any).Hls;
        if (typeof Hls === 'function') resolve(Hls);
        else reject(new Error('hls.js did not load'));
      };
      script.onerror = () => {
        script.remove();
        reject(new Error('hls.js did not load'));
      };
      document.head.appendChild(script);
    });
    libraries.set(address, library);
    // The next try asks for the file again.
    library.catch(() => libraries.delete(address));
  }
  return library;
}

export class HlsEngine extends MediaEngine {
  library: unknown = '';
  config: Record<string, unknown> = {};
  #hls: any = null;
  #onInstance: ((hls: unknown) => void)[] = [];
  #isClosed = false;
  /** The subtitle track hls.js loads now. */
  #shown = -1;
  #ownTracks: TextTrack[] = [];
  readonly #load: (address: string) => Promise<any>;

  constructor(video: HTMLVideoElement, host: EngineHost, load = loadLibrary) {
    super(video, host);
    this.#load = load;
  }

  get type(): string { return 'hls'; }

  onInstance(callback: (hls: unknown) => void): void {
    if (this.#hls) callback(this.#hls);
    this.#onInstance.push(callback);
  }

  open(source: Source): void {
    this.listen(source);
    this.#load(String(this.library)).then(
      (Hls) => {
        if (this.#isClosed) return;
        if (Hls.isSupported()) this.#start(Hls, source);
        else this.host.failed({ message: 'hls.js cannot run in this browser', code: 4 });
      },
      (error: Error) => {
        if (!this.#isClosed) this.host.failed({ message: error.message, code: 4, error });
      },
    );
  }

  close(): void {
    this.#isClosed = true;
    this.#hls?.destroy();
    this.#hls = null;
    this.host.state.liveSync = null;
    for (const track of this.#ownTracks) this.host.textTracks.remove(track);
    super.close();
  }

  #start(Hls: any, source: Source): void {
    const { host } = this;
    const hls = new Hls({
      lowLatencyMode: false,
      backBufferLength: host.state.streamType === 'live' ? 8 : undefined,
      renderTextTracksNatively: false,
      ...this.config,
    });
    this.#hls = hls;
    const on = (event: string, listener: (data: any) => void) => hls.on(Hls.Events[event], (_name: string, data: any) => {
      if (!this.#isClosed) listener(data);
    });

    // Before anybody else listens: useHlsRecovery relies on the recovery having been called when it hears of the error.
    on('ERROR', (data) => {
      if (!data.fatal) return;
      if (data.type === 'mediaError') hls.recoverMediaError();
      else host.failed({ message: data.error?.message ?? String(data.details), code: 1, error: data.error });
    });
    for (const callback of this.#onInstance) callback(hls);
    hls.attachMedia(this.video);
    on('LEVEL_LOADED', (data) => this.#levelLoaded(data.details));
    on('LEVEL_SWITCHED', (data) => host.qualities.show(host.qualities.items[data.level]));
    on('AUDIO_TRACK_SWITCHED', (data) => host.audioTracks.show(host.audioTracks.items[data.id]));
    on('NON_NATIVE_TEXT_TRACKS_FOUND', (data) => this.#foundText(data.tracks));
    on('CUES_PARSED', (data) => this.#gotCues(data.type, data.cues));

    host.qualities.onPick = (index) => {
      hls.currentLevel = index;
      // Chrome shows the new quality at once only when it is told to look again.
      if (isChrome && index >= 0) this.seek(this.video.currentTime);
    };
    host.audioTracks.onPick = (index) => { hls.audioTrack = index; };
    host.state.liveSync = () => hls.liveSyncPosition;

    this.video.preload = 'metadata';
    this.appendSource(source);
    hls.loadSource(source.src);
  }

  /** The first playlist is there: the lists are known, and it can start. */
  #levelLoaded(details: { totalduration: number }): void {
    const { host } = this;
    const hls = this.#hls;
    if (host.state.canPlay) return;
    host.length(details.totalduration);
    if (hls.currentLevel === -1) host.qualities.setAuto(true);
    if (!host.audioTracks.length) {
      for (const track of hls.audioTracks) {
        host.audioTracks.add({ id: String(track.id), label: track.name, language: track.lang || '', kind: 'main' });
      }
    }
    if (!host.qualities.length) {
      for (const level of hls.levels) host.qualities.add({ height: level.height, bitrate: level.bitrate });
    }
    host.ready();
  }

  #foundText(tracks: any[]): void {
    tracks.forEach((found, index) => {
      const about = found.subtitleTrack ?? found.closedCaptions;
      const track = new TextTrack({
        id: `hls-${found.kind}-${index}`,
        kind: found.kind,
        label: found.label,
        language: about?.lang ?? '',
        src: about?.url,
        isDefault: found.default,
        isEmbedded: true,
      });
      track.onMode = (isShowing) => {
        if (isShowing) this.#shown = index;
        else if (this.#shown === index) this.#shown = -1;
        else return;
        if (this.#hls) this.#hls.subtitleTrack = this.#shown;
      };
      this.#ownTracks.push(track);
      this.host.textTracks.add(track);
    });
  }

  #gotCues(kind: string, cues: Cue[]): void {
    const track = this.host.textTracks.items.find((one) => one.id === `hls-${kind}-${this.#hls.subtitleTrack}`);
    for (const cue of cues) track?.addCue(cue);
  }
}
