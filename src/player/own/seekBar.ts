// The seek bar: a mouse, a finger or keys move it; the film follows when it is let go. It writes its place straight to
// the page (`--slider-fill`, `--slider-progress`, the screen reader's values), never through a component update.
import { hasPointerEvents } from './browser.ts';
import { spokenTime } from './clock.ts';
import type { OwnPlayer } from './player.ts';

const STEP_S = 0.1;
const KEY_STEP_S = 5;
const SHIFT_TIMES = 2;
const DIRECTION: Record<string, number> = { Left: -1, ArrowLeft: -1, Down: -1, ArrowDown: -1, Right: 1, ArrowRight: 1, Up: 1, ArrowUp: 1 };
const clamp = (percent: number): number => Math.min(100, Math.max(0, percent));

export interface SeekBarTold {
  onDragStart?(): void;
  onDragEnd?(): void;
  onDragValueChange?(percent: number): void;
}

/** Where a key takes it, in percent; null: not a key of ours. */
export function keyTarget(key: string, isShift: boolean, percent: number, duration: number): number | null {
  if (key in DIRECTION) {
    const step = (KEY_STEP_S * (isShift ? SHIFT_TIMES : 1) / duration) * 100;
    return clamp(percent + DIRECTION[key] * (Number.isFinite(step) ? step : 1));
  }
  return null;
}
export function jumpTarget(key: string): number | null {
  if (key === 'Home' || key === 'PageUp') return 0;
  if (key === 'End' || key === 'PageDown') return 100;
  return /^[0-9]$/.test(key) ? Number(key) * 10 : null;
}

export function attachSeekBar(bar: HTMLElement, player: OwnPlayer, told: () => SeekBarTold): () => void {
  const { state } = player;
  /** Where it is held; null: it follows the film. */
  let held: number | null = null;
  let isByKeys = false;
  let lastKey = '';
  let undoDrag = () => {};
  const written: Record<string, string> = {};

  const place = (): number => {
    const { currentTime, duration } = state;
    if (!Number.isFinite(duration)) return 100;
    return duration > 0 ? clamp((currentTime / duration) * 100) : 0;
  };
  const write = (name: string, value: string) => {
    if (written[name] === value) return;
    written[name] = value;
    if (name.startsWith('--')) bar.style.setProperty(name, value);
    else bar.setAttribute(name, value);
  };
  const draw = () => {
    const percent = held ?? place();
    const { duration, bufferedEnd } = state;
    // A hundredth of a percent is less than a pixel.
    write('--slider-fill', `${percent.toFixed(2)}%`);
    write('--slider-progress', `${(Math.min(bufferedEnd / Math.max(duration, 1), 1) * 100 || 0).toFixed(2)}%`);
    write('aria-disabled', String(!state.canSeek));
    write('aria-valuenow', String(Math.round(percent)));
    write('aria-valuetext', Number.isFinite(duration) ? `${spokenTime((percent / 100) * duration)} out of ${spokenTime(duration)}` : 'live');
  };

  const move = (percent: number) => {
    held = percent;
    draw();
    told().onDragValueChange?.(percent);
  };
  const start = () => {
    if (held !== null) return;
    held = place();
    player.holdControls(true);
    player.drag();
    told().onDragStart?.();
  };
  const seek = (percent: number) => player.seekTo((percent / 100) * state.duration);
  /** Let go: `percent` null leaves the film where it is. */
  const end = (percent: number | null) => {
    undoDrag();
    undoDrag = () => {};
    isByKeys = false;
    if (held === null) return;
    held = null;
    if (percent === null) {
      player.release();
      draw();
    } else seek(percent); // it stays there: the film's time comes in a moment
    player.holdControls(false);
    told().onDragEnd?.();
  };

  const percentAt = (x: number): number => {
    const { left, width } = bar.getBoundingClientRect();
    const step = (STEP_S / state.duration) * 100;
    const percent = clamp(((x - left) / width) * 100);
    return clamp(Number.isFinite(step) ? Math.round(percent / step) * step : percent);
  };
  /** While it is held the whole page belongs to it. */
  const listen = (target: EventTarget, handlers: Record<string, (event: Event) => void>, options?: AddEventListenerOptions) => {
    for (const [type, handler] of Object.entries(handlers)) target.addEventListener(type, handler, options);
    return () => { for (const [type, handler] of Object.entries(handlers)) target.removeEventListener(type, handler, options); };
  };
  const grab = (x: number, isTouch: boolean) => {
    if (!state.canSeek) return;
    start();
    move(percentAt(x));
    const letGo = (event: Event, at: number) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      end(percentAt(at));
    };
    const stops = isTouch
      ? [
          listen(document, { touchmove: (e) => { e.preventDefault(); move(percentAt((e as TouchEvent).touches[0].clientX)); } }, { passive: false }),
          listen(document, { touchend: (e) => letGo(e, (e as TouchEvent).changedTouches[0].clientX), touchcancel: () => end(null) }, { capture: true }),
        ]
      : [
          listen(document, { pointerup: (e) => { if ((e as PointerEvent).button === 0) letGo(e, (e as PointerEvent).clientX); }, pointercancel: () => end(null) }, { capture: true }),
          listen(document, { pointermove: (e) => move(percentAt((e as PointerEvent).clientX)) }),
          // Else the page scrolls under the finger, and the browser takes the pointer away.
          listen(document, { touchmove: (e) => e.preventDefault() }, { passive: false }),
        ];
    undoDrag = () => stops.forEach((stop) => stop());
  };

  const stops = [
    listen(bar, hasPointerEvents
      ? { pointerdown: (e) => { if ((e as PointerEvent).button === 0) grab((e as PointerEvent).clientX, false); } }
      : { touchstart: (e) => grab((e as TouchEvent).touches[0].clientX, true) }, { passive: true }),
    listen(bar, {
      keydown: (event) => {
        const { key, shiftKey, metaKey } = event as KeyboardEvent;
        if (!state.canSeek) return;
        const jump = metaKey ? null : jumpTarget(key);
        if (jump !== null) return seek(jump);
        const target = keyTarget(key, shiftKey, held ?? place(), state.duration);
        if (target === null) return;
        event.preventDefault();
        event.stopPropagation();
        // Held down: it runs along, and the film follows once.
        if (key === lastKey) {
          isByKeys = true;
          start();
          move(target);
        }
        lastKey = key;
      },
      keyup: (event) => {
        const { key, shiftKey } = event as KeyboardEvent;
        lastKey = '';
        if (held !== null) return end(held);
        const target = state.canSeek ? keyTarget(key, shiftKey, place(), state.duration) : null;
        if (target !== null) seek(target);
      },
      // The key is let go elsewhere.
      blur: () => {
        lastKey = '';
        if (isByKeys) end(null);
      },
    }),
    ...(['currentTime', 'duration', 'bufferedEnd', 'canSeek'] as const).map((key) => state.watch(key, draw)),
  ];
  draw();
  return () => {
    stops.forEach((stop) => stop());
    end(null);
  };
}
