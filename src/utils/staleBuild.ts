// After a deploy, a page loaded from the previous build still asks for that build's lazily
// loaded files (DiscoverView-<old hash>.js), which no longer exist: "Failed to fetch
// dynamically imported module". The fix is to load the new build, so the page reloads
// itself once instead of showing the error screen. While the server cannot be reached a reload
// would only end on the browser's own error page: the file is asked for again when it is back. A
// second failure within a minute with the server there is a real error and is shown as usual.

const KEY = 'pc-stale-build-reload';

export function isStaleBuildError(err: unknown): boolean {
  const msg = String((err as any)?.message ?? err ?? '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(msg);
}

let reloading = false;

/** Reloads the page once per minute (`every`) at most; returns false when it already did. */
export function reloadForNewBuild(every = 60_000): boolean {
  if (reloading) return true;
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < every) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // No sessionStorage (private mode): still reload; the browser's own cache rules apply.
  }
  reloading = true;
  window.location.reload();
  return true;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Whether the server answers now: the page's own address, its head only (the offline cache answers no HEAD). */
async function serverAnswers(): Promise<boolean> {
  if (navigator.onLine === false) return false;
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), 5000);
  try {
    const { status } = await fetch(new URL('./', window.location.href).href, { method: 'HEAD', cache: 'no-store', signal: limit.signal });
    return status < 500; // a proxy whose server is away answers 502 to 504
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** React.lazy loader that reloads into the new build instead of failing on a stale one; waits while the server is away. */
export function lazyImport<T>(load: () => Promise<T>): () => Promise<T> {
  return async () => {
    for (let wait = 2000; ; wait = Math.min(wait * 2, 15_000)) {
      try {
        return await load();
      } catch (err) {
        if (!isStaleBuildError(err)) throw err;
        if (await serverAnswers()) {
          if (reloadForNewBuild()) return new Promise<T>(() => {});
          throw err;
        }
      }
      await pause(wait);
    }
  };
}

/** Files being fetched ahead of need: a failure there is no reason to reload the page. */
let ahead = 0;

/** Fetches a lazily loaded file before it is needed; undefined when it could not be had (it is asked for again when used). */
export async function fetchAhead<T>(load: () => Promise<T>): Promise<T | undefined> {
  ahead += 1;
  try {
    return await load();
  } catch {
    return undefined;
  } finally {
    ahead -= 1;
  }
}

/**
 * A part the page works without for now (the live connection): asked for until it is there. Twice not
 * there while the server answers: it is an older build's, and the page reloads at a quiet moment.
 */
export async function askUntilThere<T>(load: () => Promise<T>, stopped: () => boolean): Promise<T | undefined> {
  let missing = 0;
  for (let wait = 2000; !stopped(); wait = Math.min(wait * 2, 30_000)) {
    const got = await fetchAhead(load);
    if (got) return got;
    missing = (await serverAnswers()) ? missing + 1 : 0;
    if (missing >= 2) {
      while (inUse() && !stopped()) await pause(QUIET_LOOK_MS);
      // Every 10 minutes at most: nobody asked for this one.
      if (!stopped() && reloadForNewBuild(10 * 60_000)) return undefined;
    }
    await pause(wait);
  }
  return undefined;
}

const QUIET_LOOK_MS = 30_000;
// Fields typed in or changed and still on the page (React keeps their defaultValue equal to their value).
const FIELDS = ['INPUT', 'TEXTAREA', 'SELECT'];
const edited = new Set<HTMLInputElement>();
function noteEdit(event: Event): void {
  edited.forEach((field) => { if (!field.isConnected) edited.delete(field); });
  const field = event.target as HTMLInputElement | null;
  if (field && FIELDS.includes(field.tagName)) edited.add(field);
}
const formInUse = () =>
  FIELDS.includes(document.activeElement?.tagName ?? '')
  || Array.from(edited).some((field) => field.isConnected && (field.value !== '' || field.tagName === 'SELECT'));
/** The player is open (playing or paused), or a form is being filled in: no reload by itself now. */
const inUse = () => !!document.querySelector('video') || formInUse();
const playing = () => Array.from(document.querySelectorAll('video')).some((v) => !v.paused && v.readyState > 2);

/** Vite's own signal for a failed preload of a lazy chunk; the error itself goes on to whoever asked. */
export function installStaleBuildHandler(): void {
  document.addEventListener('input', noteEdit, true); // the same listener in both: added once
  window.addEventListener('vite:preloadError', () => {
    if (ahead > 0) return; // whoever needs the file now has lazyImport, which reloads
    void serverAnswers().then((there) => { if (there && !playing()) reloadForNewBuild(); });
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
  document.addEventListener('input', noteEdit, true);
  const reloadWhenIdle = () => {
    if (!inUse()) { window.location.reload(); return; }
    setTimeout(reloadWhenIdle, QUIET_LOOK_MS);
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
