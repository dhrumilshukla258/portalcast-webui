import { useEffect, useRef } from 'react';

/**
 * A page inside a page (a row's "See all", People) that Back closes before the app's own Back
 * sees it: Escape, the TV remotes' Back (Samsung 10009, LG 461), Backspace outside a text field,
 * and the browser's Back button, as the person page does. Only while `active`: a title opened
 * over it takes Back first.
 */
export function useBackLayer(active: boolean, onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
      if (e.key === 'Escape' || e.keyCode === 10009 || e.keyCode === 461 || (e.keyCode === 8 && !typing)) {
        e.preventDefault();
        e.stopPropagation();
        close.current();
      }
    };
    const onPop = () => close.current();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('popstate', onPop);
    };
  }, [active]);
}
