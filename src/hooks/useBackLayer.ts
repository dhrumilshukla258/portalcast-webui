import { useCallback, useEffect, useRef } from 'react';

/**
 * Something opened over a page ("See all", People from a People row) that Back closes, the way
 * Filters, Browse by category and Choose sports do: while [open] it owns one history entry, so
 * Back (browser, TV remote, Escape) pops that entry and the popstate is caught here before the
 * app's own history sees it. A title or person opened over it pushes its own entries; closing
 * those lands back on ours, which is left alone. Use the returned function for on-screen back
 * buttons, so the entry goes too.
 */
export function useBackLayer(open: boolean, onClose: () => void, covered = false): () => void {
  const close = useRef(onClose);
  close.current = onClose;
  const coveredRef = useRef(covered);
  coveredRef.current = covered;
  const live = useRef(false);

  useEffect(() => {
    if (!open) return;
    const depth = (Number(window.history.state?.backLayer) || 0) + 1;
    window.history.pushState({ ...(window.history.state ?? {}), backLayer: depth }, '');
    live.current = true;
    const onPop = (e: PopStateEvent) => {
      // Ours only when the move lands below our entry.
      if (!live.current || (Number(e.state?.backLayer) || 0) >= depth) return;
      if (coveredRef.current) {
        // A person page over us keeps no entry and closes on this popstate itself (so it must
        // still reach it): we stay open, and our entry comes back.
        window.history.pushState({ ...(window.history.state ?? {}), backLayer: depth }, '');
        return;
      }
      e.stopImmediatePropagation();
      live.current = false;
      close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !live.current || coveredRef.current) return;
      e.preventDefault();
      window.history.back();
    };
    window.addEventListener('popstate', onPop, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop, true);
      window.removeEventListener('keydown', onKey);
      live.current = false;
    };
  }, [open]);

  return useCallback(() => {
    if (live.current) window.history.back();
    else close.current();
  }, []);
}
