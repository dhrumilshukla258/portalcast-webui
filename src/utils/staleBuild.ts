// After a deploy, a page loaded from the previous build still asks for that build's lazily
// loaded files (DiscoverView-<old hash>.js), which no longer exist: "Failed to fetch
// dynamically imported module". The fix is to load the new build, so the page reloads
// itself once instead of showing the error screen. A second failure within a minute is a
// real error (offline, server down) and is shown as usual.

const KEY = 'pc-stale-build-reload';

export function isStaleBuildError(err: unknown): boolean {
  const msg = String((err as any)?.message ?? err ?? '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(msg);
}

/** Reloads the page once per minute at most; returns false when it already did. */
export function reloadForNewBuild(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // No sessionStorage (private mode): still reload; the browser's own cache rules apply.
  }
  window.location.reload();
  return true;
}

/** React.lazy loader that reloads into the new build instead of failing on a stale one. */
export function lazyImport<T>(load: () => Promise<T>): () => Promise<T> {
  return () =>
    load().catch((err) => {
      if (isStaleBuildError(err) && reloadForNewBuild()) return new Promise<T>(() => {});
      throw err;
    });
}

/** Vite's own signal for a failed preload of a lazy chunk. */
export function installStaleBuildHandler(): void {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadForNewBuild()) event.preventDefault();
  });
}

/**
 * The offline cache (service worker) serves the previous build first and installs a new one in
 * the background; without this the new build only showed on a later visit (the owner kept
 * seeing old screens after a deploy, cookies cleared or not). When a new worker takes over,
 * the page reloads into it, but never while the player is open, playing or paused, or a form is being filled in (it waits for that). New builds are
 * also looked for when the app comes back to the front and every 30 minutes.
 */
export function installServiceWorkerUpdates(): void {
  if (!('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  const hadController = !!sw.controller; // first install: nothing old on screen
  let pending = false;
  const playerOpen = () => !!document.querySelector('video');
  // Fields typed in or changed and still on the page (React keeps their defaultValue equal to their value).
  const FIELDS = ['INPUT', 'TEXTAREA', 'SELECT'];
  const edited = new Set<HTMLInputElement>();
  document.addEventListener('input', (event) => {
    edited.forEach((field) => { if (!field.isConnected) edited.delete(field); });
    const field = event.target as HTMLInputElement | null;
    if (field && FIELDS.includes(field.tagName)) edited.add(field);
  }, true);
  const formInUse = () =>
    FIELDS.includes(document.activeElement?.tagName ?? '')
    || Array.from(edited).some((field) => field.isConnected && (field.value !== '' || field.tagName === 'SELECT'));
  const reloadWhenIdle = () => {
    if (!playerOpen() && !formInUse()) { window.location.reload(); return; }
    setTimeout(reloadWhenIdle, 30_000);
  };
  sw.addEventListener('controllerchange', () => {
    if (!hadController || pending) return;
    pending = true;
    reloadWhenIdle();
  });
  const check = () => { sw.getRegistration().then((r) => r?.update()).catch(() => {}); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  setInterval(check, 30 * 60_000);
}
