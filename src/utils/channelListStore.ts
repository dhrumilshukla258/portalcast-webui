/** What the list needs of a channel. */
interface ChannelLike {
  id: unknown;
  cmd?: string;
}

interface Source<T> {
  /** The copy kept in the browser, as JSON. */
  stored: () => Promise<string | null | undefined>;
  /** The server's list; `anew`: past the browser's cache too. */
  ask: (anew: boolean) => Promise<T[]>;
  keep: (json: string) => void;
  wait: (ms: number) => Promise<void>;
}

/** A list older than this is checked with the server when it is used. */
const TTL_MS = 10 * 60 * 1000;
/** A channel chosen while the list is being checked waits this long for its link. */
export const LINK_WAIT_MS = 3000;

/**
 * The one channel list (utils/channelList.ts connects it). A channel's `cmd` is a link that dies when
 * the server restarts, so a kept list is for showing only until the server's own has come.
 */
export function createChannelList<T extends ChannelLike>(source: Source<T>) {
  let list: T[] | null = null;
  let json = '';
  /** When the server last said it; 0: not since it was read from the browser or the server restarted. */
  let checkedAt = 0;
  let asking: { anew: boolean; done: Promise<T[]> } | null = null;
  let reading: Promise<T[]> | null = null;
  let useStored = true;
  /** Counts resets: an answer from before one belongs to another viewer or provider. */
  let life = 0;
  const listeners = new Set<(list: T[]) => void>();

  const find = (id: unknown): T | undefined => list?.find((c) => String(c.id) === String(id));

  const ask = (anew = false): Promise<T[]> => {
    if (asking && (asking.anew || !anew)) return asking.done;
    const mine = life;
    const one = { anew, done: Promise.resolve([] as T[]) };
    one.done = source.ask(anew).then(
      (next) => {
        // Reset, or asked anew meanwhile.
        if (mine !== life || asking !== one) return next;
        asking = null;
        checkedAt = Date.now();
        const text = JSON.stringify(next);
        if (list && text === json) return list;
        list = next;
        json = text;
        source.keep(text);
        listeners.forEach((f) => f(next));
        return next;
      },
      (error) => {
        if (asking === one) asking = null;
        throw error;
      },
    );
    asking = one;
    return one.done;
  };
  const check = (): void => { ask().catch(() => undefined); };

  const readStored = async (): Promise<T[]> => {
    const mine = life;
    const text = useStored ? await source.stored().catch(() => null) : null;
    if (mine !== life) return get();
    if (list) return list;
    try {
      const kept: unknown = text ? JSON.parse(text) : null;
      if (text && Array.isArray(kept)) {
        list = kept as T[];
        json = text;
        check();
        return list;
      }
    } catch {
      // Unreadable: the server's.
    }
    return ask();
  };

  /** The list to show: at once when there is one. */
  function get(): Promise<T[]> {
    if (list) {
      if (Date.now() - checkedAt > TTL_MS) check();
      return Promise.resolve(list);
    }
    if (!reading) {
      const one = readStored().finally(() => { if (reading === one) reading = null; });
      reading = one;
    }
    return reading;
  }

  /** This channel as the newest list has it. */
  const newest = (channel: T): T => {
    const now = find(channel.id);
    return now?.cmd ? now : channel;
  };

  return {
    get,
    newest,
    /** Its link is the running server's (or there is no list to wait for). */
    isReady: (): boolean => !list || checkedAt > 0,
    /** To play: waits for the check under way, not for ever. */
    toPlay: async (channel: T): Promise<T> => {
      if (list && !checkedAt) {
        await Promise.race([ask().then(() => undefined, () => undefined), source.wait(LINK_WAIT_MS)]);
      }
      return newest(channel);
    },
    /** The server refused `link`: this channel's new one. */
    renew: async (id: unknown, link: string): Promise<string | undefined> => {
      const now = find(id)?.cmd;
      if (checkedAt && now && !link.includes(now)) return now;
      const fresh = await ask(true);
      return fresh.find((c) => String(c.id) === String(id))?.cmd;
    },
    /** The server restarted: the links are dead, the names still show. */
    restarted: (): void => {
      if (!list) return;
      checkedAt = 0;
      check();
    },
    /** Another viewer or provider, or the list was edited: nothing kept is used. */
    reset: (): void => {
      life += 1;
      list = null;
      json = '';
      checkedAt = 0;
      asking = null;
      reading = null;
      useStored = false;
    },
    onChange: (listener: (list: T[]) => void): (() => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
