/** `url` with the catch-up window of `old` (start_time, end_time), when that has one. */
export function withTimes(url: string, old: string): string {
  const times = old.match(/[?&](?:start_time|end_time)=[^&#]*/g) ?? [];
  return times.reduce((all, t) => `${all}${all.includes('?') ? '&' : '?'}${t.slice(1)}`, url);
}

/** A new link that plays for this long and is then refused gets another one (the server restarted again). */
const AGAIN_AFTER_MS = 60_000;

export type Renewed = { url: string } | 'refused' | 'over';

/** The link of what is playing: refused by the server (401, 403), it is asked for anew, once per start. */
export function createPlayLink(now: () => number = Date.now) {
  let ask: ((refused: string) => Promise<string | undefined>) | null = null;
  let askedAt: number | null = null;
  let start = 0;
  return {
    begin: (how: (refused: string) => Promise<string | undefined>): void => {
      ask = how;
      askedAt = null;
      start += 1;
    },
    /** 'over': something else was started meanwhile. */
    renew: async (refused: string): Promise<Renewed> => {
      if (!ask || (askedAt !== null && now() - askedAt < AGAIN_AFTER_MS)) return 'refused';
      askedAt = now();
      const mine = start;
      const url = await ask(refused).catch(() => undefined);
      if (mine !== start) return 'over';
      return url && url !== refused ? { url } : 'refused';
    },
  };
}

/** What a player's error says, without addresses: an id in one can read as a status. */
export const errorWords = (error: unknown): string =>
  String((error as { message?: unknown } | null)?.message ?? error ?? '').replace(/(?:https?:\/\/|\/)\S+/g, '');
