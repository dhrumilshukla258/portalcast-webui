/**
 * Changes to lists and maps in the account's preferences. The server replaces a list as a whole, so
 * one made from a copy that was never read would wipe the account's: such a change is made from what
 * the server last said (read first when it has not yet), and not sent at all when that cannot be
 * read. One change at a time, each from the result of the one before.
 */
export function createPreferenceChanger<P extends object>(server: {
  read: () => Promise<P>;
  save: (patch: Partial<P>) => Promise<P>;
}) {
  let known: P | null = null;
  let session = 0;
  /** Counts the starts and ends of changes: an answer asked for before one is old. */
  let turn = 0;
  let queue: Promise<unknown> = Promise.resolve();
  return {
    turn: (): number => turn,
    /** What the server said when asked at `since` (a turn). */
    seen: (preferences: P, since: number): void => { if (since === turn) known = preferences; },
    /** Signed out: the next viewer's are read first. */
    forget: (): void => { known = null; session += 1; turn += 1; },
    /** The account's preferences after it; null when nothing was saved. */
    change: (make: (now: P) => Partial<P>): Promise<P | null> => {
      const mine = session;
      const run = queue.then(async () => {
        if (mine !== session) return null;
        const now = known ?? (await server.read().catch(() => null));
        if (!now || mine !== session) return null;
        known = now;
        turn += 1;
        const saved = await server.save(make(now)).catch(() => null);
        turn += 1;
        if (saved && mine === session) known = saved;
        return saved;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}
