// Events of the player and its lists. Not an EventTarget: Safari 12 cannot make one of its own.
type Listener = (event: PlayerEvent) => void;

export interface PlayerEvent extends Event {
  detail?: unknown;
  /** The viewer's press that led to it (a button, a key), if one did. */
  request?: Event;
}

export function playerEvent(type: string, more?: { detail?: unknown; request?: Event }): PlayerEvent {
  return Object.assign(new Event(type), more);
}

/** A listener that fails does not keep the event from the others; its error is reported as always. */
export function callSafely(listener: Listener, event: PlayerEvent): void {
  try {
    listener(event);
  } catch (error) {
    setTimeout(() => { throw error; });
  }
}

export class Emitter {
  #listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    const all = this.#listeners.get(type) ?? new Set();
    this.#listeners.set(type, all.add(listener));
  }

  removeEventListener(type: string, listener: Listener): void {
    this.#listeners.get(type)?.delete(listener);
  }

  protected emit(event: PlayerEvent): void {
    for (const listener of [...(this.#listeners.get(event.type) ?? [])]) callSafely(listener, event);
  }
}
