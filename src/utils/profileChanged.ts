/** Not every open page at once: the provider is just starting with the new profile. */
const SPREAD_MS = 5000;
let waiting = false;

/** Another provider profile: tells the page ('config-changed') a moment later, one in the background once it is shown. */
export function profileChanged(): void {
  if (waiting) return;
  waiting = true;
  setTimeout(() => {
    const tell = () => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', tell);
      waiting = false;
      window.dispatchEvent(new Event('config-changed'));
    };
    document.addEventListener('visibilitychange', tell);
    tell();
  }, Math.random() * SPREAD_MS);
}
