// What the player knows. Values that follow from others are worked out when read; `changed()` then wakes only the
// readers whose own value is another one than before.
import type { AudioTrack, Quality } from './lists.ts';
import type { TextTrack } from './textTrack.ts';

export type Ranges = Pick<TimeRanges, 'length' | 'start' | 'end'>;

const endOf = (ranges: Ranges | null): number | null => (ranges?.length ? ranges.end(ranges.length - 1) : null);

/** Gone when another source comes. */
const perSource = () => ({
  canPlay: false,
  paused: true,
  playing: false,
  started: false,
  waiting: false,
  seeking: false,
  ended: false,
  error: null as unknown,
  autoPlayError: null as unknown,
  /** The video's own time; `currentTime` is the one to show. */
  time: 0,
  /** The length as the playlist or the file says it, for a video that has no seekable part yet. */
  length: Infinity,
  buffered: null as Ranges | null,
  seekable: null as Ranges | null,
});

const perPlayer = () => ({
  streamType: 'on-demand' as 'live' | 'on-demand',
  volume: 1,
  muted: false,
  playbackRate: 1,
  fullscreen: false,
  controlsVisible: false,
  canGoogleCast: false,
  /** Google Cast or AirPlay shows the picture. */
  remote: 'disconnected' as 'disconnected' | 'connecting' | 'connected',
  castDevice: null as string | null,
  isCasting: false,
  qualities: [] as Quality[],
  quality: null as Quality | null,
  autoQuality: false,
  audioTracks: [] as AudioTrack[],
  audioTrack: null as AudioTrack | null,
  textTracks: [] as TextTrack[],
  textTrack: null as TextTrack | null,
});

type Values = ReturnType<typeof perSource> & ReturnType<typeof perPlayer>;
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging, @typescript-eslint/no-empty-object-type
export interface PlayerState extends Values {}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class PlayerState {
  /** hls.js' place near the end of a live stream; it moves with the clock, so it is asked each time. */
  liveSync: (() => number | null) | null = null;
  #readers = new Map<keyof PlayerState, Map<() => void, unknown>>();

  constructor() {
    Object.assign(this, perPlayer(), perSource());
  }

  get seekableStart(): number { return this.seekable?.length ? this.seekable.start(0) : 0; }
  get seekableEnd(): number {
    if (this.streamType === 'live' && this.liveSync) {
      const at = this.liveSync() ?? Infinity;
      if (at > 0) return at;
    }
    if (!this.canPlay) return 0;
    return endOf(this.seekable) ?? (this.streamType === 'live' ? Infinity : this.length);
  }
  get duration(): number { return Math.max(0, this.seekableEnd - this.seekableStart); }
  get currentTime(): number { return this.ended ? this.duration : this.time; }
  get bufferedEnd(): number { return Math.min(this.seekableEnd, endOf(this.buffered) ?? 0); }
  get live(): boolean { return this.streamType === 'live' || !Number.isFinite(this.duration); }
  get canSeek(): boolean { return this.streamType !== 'live' && Number.isFinite(this.duration); }

  reset(): void {
    Object.assign(this, perSource());
    this.liveSync = null;
    this.changed();
  }

  /** Runs `reader` whenever the value under `key` is another one. */
  watch(key: keyof PlayerState, reader: () => void): () => void {
    const readers = this.#readers.get(key) ?? new Map<() => void, unknown>();
    this.#readers.set(key, readers);
    readers.set(reader, this[key]);
    return () => { readers.delete(reader); };
  }

  changed(): void {
    for (const [key, readers] of this.#readers) {
      if (!readers.size) continue;
      const value = this[key];
      for (const [reader, before] of [...readers]) {
        if (Object.is(before, value) || !readers.has(reader)) continue;
        readers.set(reader, value);
        reader();
      }
    }
  }
}
