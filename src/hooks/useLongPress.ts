import { useCallback, useRef } from 'react';

const HOLD_MS = 500;
const MOVE_PX = 10;

/**
 * Hold (touch, 0.5 s) or right-click (mouse) on a card: `onHold`. A hold swallows the click
 * that follows it, so the card does not also open. Moving the finger (scrolling) cancels.
 */
export function useLongPress(onHold: (() => void) | undefined) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const held = useRef(false);
  const cancel = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; start.current = null; };

  const press = useCallback((at: { clientX: number; clientY: number }) => {
    if (!onHold) return;
    held.current = false;
    start.current = { x: at.clientX, y: at.clientY };
    timer.current = setTimeout(() => { held.current = true; timer.current = null; onHold(); }, HOLD_MS);
  }, [onHold]);
  const move = useCallback((at: { clientX: number; clientY: number }) => {
    const s = start.current;
    if (s && Math.hypot(at.clientX - s.x, at.clientY - s.y) > MOVE_PX) cancel();
  }, []);
  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') press(e); // mouse: right-click instead
  }, [press]);
  const onPointerMove = useCallback((e: React.PointerEvent) => move(e), [move]);
  const onPointerUp = useCallback(() => cancel(), []);
  const onContextMenu = useCallback((e: React.MouseEvent) => {
    if (!onHold) return;
    e.preventDefault();
    if (!held.current) onHold(); // touch browsers also send contextmenu after a hold
  }, [onHold]);
  const onClickCapture = useCallback((e: React.MouseEvent) => {
    if (held.current) { e.stopPropagation(); e.preventDefault(); held.current = false; }
  }, []);

  if (onHold && !('PointerEvent' in window)) {
    // iOS 12.
    return {
      onTouchStart: (e: React.TouchEvent) => press(e.touches[0]),
      onTouchMove: (e: React.TouchEvent) => move(e.touches[0]),
      onTouchEnd: onPointerUp, onTouchCancel: onPointerUp, onContextMenu, onClickCapture,
    };
  }
  return onHold
    ? { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onPointerLeave: onPointerUp, onContextMenu, onClickCapture }
    : {};
}
