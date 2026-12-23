/** The same content keeps the object it had, so what is drawn from it is not drawn again. */
export function keepIfSame<T>(had: T, got: T): T {
  return had && JSON.stringify(had) === JSON.stringify(got) ? had : got;
}

/** `look` runs each time the page comes back to the front (another tab, a computer that slept). Returns the way to stop. */
export function onPageReturn(look: () => void): () => void {
  const shown = () => { if (!document.hidden) look(); };
  document.addEventListener('visibilitychange', shown);
  return () => document.removeEventListener('visibilitychange', shown);
}
