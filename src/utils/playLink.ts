/** `url` with the catch-up window of `old` (start_time, end_time), when that has one. */
export function withTimes(url: string, old: string): string {
  const times = old.match(/[?&](?:start_time|end_time)=[^&#]*/g) ?? [];
  return times.reduce((all, t) => `${all}${all.includes('?') ? '&' : '?'}${t.slice(1)}`, url);
}

export type Renewed = { url: string } | 'refused' | 'over' | 'away';

/** The server was not there to answer (or only the proxy in front of it was): asking later can help. */
const isAway = (error: unknown): boolean => {
  const answer = (error as { response?: { status: number; data?: { error?: unknown } } } | null)?.response;
  return answer ? [502, 503, 504].includes(answer.status) && !answer.data?.error : error instanceof TypeError;
};

/** The link of what is playing: refused by the server (401, 403), it is asked for anew. How often: utils/streamTries.ts. */
export function createPlayLink() {
  let ask: ((refused: string) => Promise<string | undefined>) | null = null;
  let start = 0;
  return {
    begin: (how: (refused: string) => Promise<string | undefined>): void => {
      ask = how;
      start += 1;
    },
    /** 'over': something else was started meanwhile. 'away': not asked, the server is not there; it may be tried again. */
    renew: async (refused: string): Promise<Renewed> => {
      if (!ask) return 'refused';
      const mine = start;
      let away = false;
      const url = await ask(refused).catch((error: unknown) => {
        away = isAway(error);
        return undefined;
      });
      if (mine !== start) return 'over';
      if (away) return 'away';
      return url && url !== refused ? { url } : 'refused';
    },
  };
}

/** What a player's error says, without addresses: an id in one can read as a status. */
export const errorWords = (error: unknown): string =>
  String((error as { message?: unknown } | null)?.message ?? error ?? '').replace(/(?:https?:\/\/|\/)\S+/g, '');
