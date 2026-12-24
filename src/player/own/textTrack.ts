// Subtitle tracks. A track from outside the file is fetched when it is first shown.
import { Emitter, playerEvent } from './events.ts';
import { parseCues, type Cue } from './cues.ts';
import { List } from './lists.ts';

type Mode = 'showing' | 'disabled';
/** As vidstack: the file's default track is switched on this long after the last one came (useTrackChoice.ts waits longer). */
const DEFAULT_TRACK_MS = 300;

interface Init {
  id: string;
  kind: string;
  label: string;
  language: string;
  src?: string;
  /** Of the file: vtt, srt, ssa; without it the answer's content type tells. */
  type?: string;
  isDefault?: boolean;
  /** Its cues come from the video itself, not from `src`. */
  isEmbedded?: boolean;
}

export class TextTrack extends Emitter {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly language: string;
  readonly src: string | undefined;
  readonly type: string | undefined;
  readonly isDefault: boolean;
  /** The browser draws it (its own HLS, iPhone). */
  isNative = false;
  /** Switches it in what plays. */
  onMode: ((isShowing: boolean) => void) | null = null;
  cues: Cue[] = [];
  #mode: Mode = 'disabled';
  #isAsked: boolean;

  constructor(init: Init) {
    super();
    this.id = init.id;
    this.kind = init.kind;
    this.label = init.label;
    this.language = init.language;
    this.src = init.src;
    this.type = init.type;
    this.isDefault = !!init.isDefault;
    this.#isAsked = !!init.isEmbedded || !init.src;
  }

  get isCaptions(): boolean { return this.kind === 'subtitles' || this.kind === 'captions'; }
  get mode(): Mode { return this.#mode; }
  set mode(mode: Mode) {
    if (mode === this.#mode) return;
    this.#mode = mode;
    if (mode === 'showing') void this.#load();
    this.emit(playerEvent('mode-change', { detail: this }));
    this.onMode?.(mode === 'showing');
  }

  addCue(cue: Cue): void {
    const at = this.cues.findIndex((other) => cue.endTime <= other.startTime);
    this.cues.splice(at < 0 ? this.cues.length : at, 0, cue);
    this.emit(playerEvent('cues'));
  }

  async #load(): Promise<void> {
    if (this.#isAsked || !this.src) return;
    this.#isAsked = true;
    try {
      const answer = await fetch(this.src);
      if (!answer.ok) throw new Error(`subtitles: ${answer.status}`);
      const contentType = answer.headers.get('content-type') ?? '';
      const charset = /charset=([^;]+)/.exec(contentType)?.[1];
      this.cues = await parseCues(decode(await answer.arrayBuffer(), charset), this.type ?? contentType);
      this.emit(playerEvent('cues'));
    } catch (error) {
      this.emit(playerEvent('error', { detail: error }));
    }
  }
}

function decode(bytes: ArrayBuffer, charset = 'utf-8'): string {
  try {
    return new TextDecoder(charset.trim().replace(/"/g, '')).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes); // a charset nobody knows
  }
}

export class TextTrackList extends List<TextTrack> {
  #timer: ReturnType<typeof setTimeout> | undefined;
  #onMode = (event: Event & { detail?: unknown }): void => {
    const track = event.detail as TextTrack;
    // One at a time.
    if (track.mode === 'showing') for (const other of this.items) if (other !== track) other.mode = 'disabled';
    this.emit(playerEvent('mode-change', { detail: track }));
  };

  get selected(): TextTrack | null { return this.items.find((track) => track.isCaptions && track.mode === 'showing') ?? null; }

  add(track: TextTrack): void {
    if (this.items.some((other) => other.id === track.id)) return;
    track.addEventListener('mode-change', this.#onMode);
    this.put(track);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      const first = this.items.find((other) => other.isDefault && other.isCaptions);
      if (first && !this.selected) first.mode = 'showing';
    }, DEFAULT_TRACK_MS);
  }

  remove(track: TextTrack): void {
    track.mode = 'disabled';
    track.onMode = null;
    track.removeEventListener('mode-change', this.#onMode);
    this.drop(track);
  }

  clear(): void {
    clearTimeout(this.#timer);
    for (const track of this.toArray()) this.remove(track);
  }
}
