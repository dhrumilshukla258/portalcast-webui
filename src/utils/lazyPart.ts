import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { fetchAhead, lazyImport } from './staleBuild';

type Loaded<P> = { default: ComponentType<P> };
export interface LazyPart<P> {
  Part: LazyExoticComponent<ComponentType<P>>;
  /** Fetches its file now. Never fails: a file that did not come is asked for again when the part is drawn. */
  warm: () => Promise<void>;
  /** Its file is here: it draws in its first render. */
  ready: () => boolean;
}

/**
 * React.lazy for a part that can be fetched before it is drawn. React.lazy alone shows its Suspense
 * fallback once even when the file is there (a promise answers a moment later, and React holds a
 * fallback for up to 0.3 s): an empty flash, and nothing for the TV remote to land on. A warmed
 * part is there in the first render.
 */
export function lazyPart<P>(load: () => Promise<Loaded<P>>): LazyPart<P> {
  let loaded: Loaded<P> | undefined;
  const get = async () => (loaded = await load());
  const fromNetwork = lazyImport(get);
  // React reads the answer right after then() (its lazyInitializer), so one given at once counts.
  const atOnce = (part: Loaded<P>) => ({ then: (ok: (m: Loaded<P>) => void) => ok(part) }) as unknown as Promise<Loaded<P>>;
  return {
    Part: lazy(() => (loaded ? atOnce(loaded) : fromNetwork())),
    warm: async () => {
      if (!loaded) await fetchAhead(get);
    },
    ready: () => !!loaded,
  };
}
