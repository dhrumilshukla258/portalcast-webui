// Nobody touches the player for a while: the pointer goes (player.css), and the browser's own focus leaves the hidden
// button it was on, so that Enter does not press it unseen. The first key brings the focus back and does nothing else
// to the page.
import { hasPointerEvents } from './browser.ts';
import type { PlayerState } from './state.ts';

const IDLE_MS = 2000;

export class Idle {
  #box: HTMLElement;
  #state: PlayerState;
  #timer = 0;
  #isHeld = false;
  #focusBefore: HTMLElement | null = null;
  #stops: (() => void)[] = [];

  constructor(box: HTMLElement, state: PlayerState) {
    this.#box = box;
    this.#state = state;
    const isTouch = matchMedia('(pointer: coarse)').matches;
    const types = [isTouch || !hasPointerEvents ? 'touchend' : 'pointerup', 'keydown', ...(isTouch ? [] : ['pointermove'])];
    for (const type of types) {
      box.addEventListener(type, this.#touched);
      this.#stops.push(() => box.removeEventListener(type, this.#touched));
    }
  }

  /** The controls are in use (the seek bar is dragged). */
  hold(isHeld: boolean): void {
    this.#isHeld = isHeld;
    if (isHeld) this.show();
    else if (!this.#state.paused) this.#hideLater();
  }

  show(): void {
    clearTimeout(this.#timer);
    this.#set(true);
  }

  /** It plays from now on. */
  start(): void {
    this.show();
    if (!this.#isHeld) this.#hideLater();
  }

  close(): void {
    clearTimeout(this.#timer);
    this.#stops.splice(0).forEach((stop) => stop());
  }

  #touched = (event: Event): void => {
    if (this.#state.paused || this.#isHeld) return;
    if (event.type === 'pointermove' && !this.#state.started) return;
    if (event instanceof KeyboardEvent) {
      const back = this.#focusBefore;
      this.#focusBefore = null;
      if (event.key === 'Escape') this.#box.focus();
      else if (back) {
        event.preventDefault();
        requestAnimationFrame(() => back.focus());
      }
    }
    this.start();
  };

  #hideLater(): void {
    clearTimeout(this.#timer);
    this.#timer = window.setTimeout(() => this.#set(false), IDLE_MS);
  }

  #set(isVisible: boolean): void {
    if (this.#state.controlsVisible === isVisible) return;
    this.#state.controlsVisible = isVisible;
    const focused = document.activeElement;
    if (!isVisible && focused instanceof HTMLElement && this.#box.contains(focused)) {
      this.#focusBefore = focused;
      requestAnimationFrame(() => this.#box.focus({ preventScroll: true }));
    }
    this.#state.changed();
  }
}
