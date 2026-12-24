import { memo, type CSSProperties, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTheme, type ThemeId } from '@/themes/theme';
import { toastStore, type ToastItem, type ToastType } from '@/toast';

// How a notification comes in, per theme. Kept here rather than read from CSS
// with getComputedStyle, which forced a full style recalculation on every App render.
type Motion = 'bounce' | 'slide';
const MOTION: Record<ThemeId, Motion> = { classic: 'bounce', minimal: 'slide', console: 'slide' };

/** A swipe this far (of the card's width) closes it. */
const SWIPE_CLOSE = 0.8;
const COLLAPSE_MS = 300;

// Icon and close shapes: react-toastify (MIT).
const ICONS: Record<ToastType, string> = {
  info: 'M12 0a12 12 0 1012 12A12.013 12.013 0 0012 0zm.25 5a1.5 1.5 0 11-1.5 1.5 1.5 1.5 0 011.5-1.5zm2.25 13.5h-4a1 1 0 010-2h.75a.25.25 0 00.25-.25v-4.5a.25.25 0 00-.25-.25h-.75a1 1 0 010-2h1a2 2 0 012 2v4.75a.25.25 0 00.25.25h.75a1 1 0 110 2z',
  warning: 'M23.32 17.191L15.438 2.184C14.728.833 13.416 0 11.996 0c-1.42 0-2.733.833-3.443 2.184L.533 17.448a4.744 4.744 0 000 4.368C1.243 23.167 2.555 24 3.975 24h16.05C22.22 24 24 22.044 24 19.632c0-.904-.251-1.746-.68-2.44zm-9.622 1.46c0 1.033-.724 1.823-1.698 1.823s-1.698-.79-1.698-1.822v-.043c0-1.028.724-1.822 1.698-1.822s1.698.79 1.698 1.822v.043zm.039-12.285l-.84 8.06c-.057.581-.408.943-.897.943-.49 0-.84-.367-.896-.942l-.84-8.065c-.057-.624.25-1.095.779-1.095h1.91c.528.005.84.476.784 1.1z',
  success: 'M12 0a12 12 0 1012 12A12.014 12.014 0 0012 0zm6.927 8.2l-6.845 9.289a1.011 1.011 0 01-1.43.188l-4.888-3.908a1 1 0 111.25-1.562l4.076 3.261 6.227-8.451a1 1 0 111.61 1.183z',
  error: 'M11.983 0a12.206 12.206 0 00-8.51 3.653A11.8 11.8 0 000 12.207 11.779 11.779 0 0011.8 24h.214A12.111 12.111 0 0024 11.791 11.766 11.766 0 0011.983 0zM10.5 16.542a1.476 1.476 0 011.449-1.53h.027a1.527 1.527 0 011.523 1.47 1.475 1.475 0 01-1.449 1.53h-.027a1.529 1.529 0 01-1.523-1.47zM11 12.5v-6a1 1 0 012 0v6a1 1 0 11-2 0z',
};
const CLOSE = 'M7.71 8.23l3.75 3.75-1.48 1.48-3.75-3.75-3.75 3.75L1 11.98l3.75-3.75L1 4.48 2.48 3l3.75 3.75L9.98 3l1.48 1.48-3.75 3.75z';

/** Shrinks a card that has left to nothing, so the others move up smoothly. Returns its cancel. */
function collapse(node: HTMLElement, done: () => void): () => void {
  const { style } = node;
  let timer = 0;
  let frame = requestAnimationFrame(() => {
    style.minHeight = 'initial';
    style.height = `${node.scrollHeight}px`;
    style.transition = `all ${COLLAPSE_MS}ms`;
    frame = requestAnimationFrame(() => {
      style.height = style.padding = style.margin = '0';
      timer = window.setTimeout(done, COLLAPSE_MS);
    });
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

const Toast = memo(function Toast({ item, motion }: { item: ToastItem; motion: Motion }) {
  const { id, type, text, autoClose, leaving } = item;
  const node = useRef<HTMLDivElement>(null);
  const drag = useRef({ start: 0, delta: 0, width: 0, moved: false, click: true, swiped: false, stop: () => {} });
  const [running, setRunning] = useState(false);
  const close = () => toastStore.close(id);

  // Coming in; the time starts once it has arrived.
  useLayoutEffect(() => {
    const el = node.current!;
    const names = ['ui-toast-move', `ui-toast--${motion}-in`];
    const arrived = (e: AnimationEvent) => {
      if (e.target !== el) return;
      setRunning(true);
      el.removeEventListener('animationend', arrived);
      el.removeEventListener('animationcancel', arrived);
      // Closed before it arrived: this can be the way out ending (Chrome 68 tells of no cancel), so
      // the classes stay.
      if (e.type === 'animationend' && !el.classList.contains(`ui-toast--${motion}-out`)) el.classList.remove(...names);
    };
    el.classList.add(...names);
    el.addEventListener('animationend', arrived);
    el.addEventListener('animationcancel', arrived);
    return () => {
      el.removeEventListener('animationend', arrived);
      el.removeEventListener('animationcancel', arrived);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as it arrives
  }, []);

  // Going out, then gone. A swiped card has left already.
  useEffect(() => {
    if (!leaving) return;
    const el = node.current!;
    let cancel = () => {};
    const gone = () => { cancel = collapse(el, () => toastStore.remove(id)); };
    const left = (e: AnimationEvent) => {
      if (e.target !== el) return;
      el.removeEventListener('animationend', left);
      gone();
    };
    if (drag.current.swiped) gone();
    else {
      el.addEventListener('animationend', left);
      el.classList.add('ui-toast-move', `ui-toast--${motion}-out`);
    }
    return () => {
      el.removeEventListener('animationend', left);
      cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a theme picked meanwhile does not restart it
  }, [leaving, id]);

  useEffect(() => {
    const play = () => setRunning(true);
    const pause = () => setRunning(false);
    window.addEventListener('focus', play);
    window.addEventListener('blur', pause);
    return () => {
      window.removeEventListener('focus', play);
      window.removeEventListener('blur', pause);
      drag.current.stop();
    };
  }, []);

  // Swipe sideways to close: the card fades as the finger or mouse moves away.
  const press = (e: React.PointerEvent) => {
    const el = node.current!;
    const d = drag.current;
    d.stop();
    Object.assign(d, { start: e.clientX, delta: 0, width: el.offsetWidth * SWIPE_CLOSE, moved: false, click: true });
    el.style.transition = 'none';
    const move = (to: PointerEvent) => {
      d.moved = true;
      setRunning(false);
      d.delta = to.clientX - d.start;
      if (d.delta !== 0) d.click = false;
      el.style.opacity = `${1 - Math.abs(d.delta / d.width)}`;
    };
    const back = () => {
      el.style.transition = 'opacity 0.2s';
      el.style.removeProperty('opacity');
    };
    const up = () => {
      d.stop();
      if (!d.moved) return;
      if (Math.abs(d.delta) > d.width) {
        d.swiped = true;
        close();
      } else back();
    };
    const cancel = () => {
      d.stop();
      back();
    };
    d.stop = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
  };
  // Released on the card: it waits while the pointer stays there.
  const release = (e: React.PointerEvent) => {
    const { left, right, top, bottom } = node.current!.getBoundingClientRect();
    setRunning(!(e.clientX >= left && e.clientX <= right && e.clientY >= top && e.clientY <= bottom));
  };

  return (
    <div
      ref={node}
      className={`ui-toast ui-toast--${type}`}
      onClick={() => { if (drag.current.click) close(); }}
      onMouseEnter={() => setRunning(false)}
      onMouseLeave={() => setRunning(true)}
      onPointerDown={press}
      onPointerUp={release}
    >
      <div className="ui-toast-body" role={leaving ? undefined : 'alert'}>
        <div className="ui-toast-icon">
          <svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true">
            <path d={ICONS[type]} />
          </svg>
        </div>
        <div>{text}</div>
      </div>
      <button type="button" className="ui-toast-close" aria-label="close" onClick={(e) => { e.stopPropagation(); close(); }}>
        <svg aria-hidden="true" viewBox="0 0 14 16">
          <path fillRule="evenodd" d={CLOSE} />
        </svg>
      </button>
      <div className="ui-toast-progress">
        <div className="ui-toast-progress-bg" />
        <div
          className="ui-toast-progress-bar"
          role="progressbar"
          aria-hidden="false"
          aria-label="notification timer"
          style={{ '--ui-toast-time': `${autoClose}ms`, animationPlayState: running ? 'running' : 'paused' } as CSSProperties}
          onAnimationEnd={close}
        />
      </div>
    </div>
  );
});

/**
 * Where notifications appear (`toast.success(...)` and the rest, from anywhere: @/toast), bottom
 * right, newest at the bottom. The card's look is the theme's (ui.css .ui-toast, --ui-toast-*
 * tokens); so is the way it comes in.
 */
function Toaster() {
  const motion = MOTION[useTheme()];
  const items = useSyncExternalStore(toastStore.subscribe, toastStore.items);
  // Taken off the page, its notifications are done with: they do not come back later.
  useEffect(() => toastStore.clear, []);
  if (!items.length) return null;
  return (
    <div className="ui-toaster">
      {items.map((item) => <Toast key={item.id} item={item} motion={motion} />)}
    </div>
  );
}

export default memo(Toaster);
