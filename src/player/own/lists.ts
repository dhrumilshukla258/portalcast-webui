// The lists a viewer picks from: qualities and audio tracks. One entry is selected.
import { Emitter, playerEvent } from './events.ts';

export class List<T> extends Emitter {
  items: T[] = [];

  toArray(): T[] { return [...this.items]; }
  get length(): number { return this.items.length; }

  protected put(item: T): void {
    this.items.push(item);
    this.emit(playerEvent('add', { detail: item }));
  }

  protected drop(item: T): void {
    const at = this.items.indexOf(item);
    if (at < 0) return;
    this.items.splice(at, 1);
    this.emit(playerEvent('remove', { detail: item }));
  }
}

export class Selectable {
  #list: SelectList<Selectable>;
  constructor(list: SelectList<Selectable>) { this.#list = list; }
  get selected(): boolean { return this.#list.selected === this; }
  /** The viewer's choice, or the one kept for them; what plays by itself comes through `list.show`. */
  set selected(value: boolean) { if (value) this.#list.pick(this); }
}

export class SelectList<T extends Selectable> extends List<T> {
  selected: T | null = null;
  /** Hands a choice to what plays (hls.js, the browser). */
  onPick: ((index: number) => void) | null = null;

  get selectedIndex(): number { return this.selected ? this.items.indexOf(this.selected) : -1; }

  /** This one plays now. */
  show(item: T | undefined): void {
    if (!item || item === this.selected) return;
    this.selected = item;
    this.emit(playerEvent('change', { detail: item }));
  }

  pick(item: T): void {
    if (item === this.selected) return;
    this.show(item);
    this.onPick?.(this.items.indexOf(item));
  }

  clear(): void {
    this.selected = null;
    this.onPick = null;
    for (const item of this.toArray()) this.drop(item);
  }
}

export interface AudioTrack extends Selectable { id: string; label: string; language: string; kind: string }
export interface Quality extends Selectable { height: number; bitrate: number }

export class AudioTrackList extends SelectList<AudioTrack> {
  add(track: Pick<AudioTrack, 'id' | 'label' | 'language' | 'kind'>): AudioTrack {
    const item = Object.assign(new Selectable(this as unknown as SelectList<Selectable>), track);
    this.put(item);
    return item;
  }
}

export class QualityList extends SelectList<Quality> {
  /** hls.js chooses. */
  auto = false;

  add(quality: Pick<Quality, 'height' | 'bitrate'>): void {
    this.put(Object.assign(new Selectable(this as unknown as SelectList<Selectable>), quality));
  }

  pick(item: Quality): void {
    const wasAuto = this.auto;
    this.setAuto(false);
    // The one that plays is held from now on, so hls.js has to hear it as well.
    if (item === this.selected && wasAuto) this.onPick?.(this.items.indexOf(item));
    else super.pick(item);
  }

  setAuto(auto: boolean): void {
    if (this.auto === auto) return;
    this.auto = auto;
    this.emit(playerEvent('auto-change', { detail: auto }));
  }

  pickAuto(): void {
    if (this.auto || !this.onPick) return;
    this.onPick(-1);
    this.setAuto(true);
  }

  clear(): void {
    super.clear();
    this.setAuto(false);
  }
}
