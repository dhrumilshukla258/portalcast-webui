/**
 * Changes to lists and maps in the account's preferences. The server replaces a list as a whole, so
 * each change is made from the account's own as the server has it now (another device may have changed
 * it), and not sent at all when that cannot be read. One change at a time.
 */
export function createPreferenceChanger<P extends object>(server: {
  read: () => Promise<P>;
  save: (patch: Partial<P>) => Promise<P>;
}) {
  let session = 0;
  let queue: Promise<unknown> = Promise.resolve();
  return {
    /** Signed out: what is still waiting was the last viewer's. */
    forget: (): void => { session += 1; },
    /** The account's preferences after it; null when nothing was saved (`failed` hears why). */
    change: (make: (now: P) => Partial<P>, failed?: (error: unknown) => void): Promise<P | null> => {
      const mine = session;
      const none = (error: unknown) => {
        failed?.(error);
        return null;
      };
      const run = queue.then(async () => {
        if (mine !== session) return null;
        const now = await server.read().catch(none);
        if (!now || mine !== session) return null;
        return server.save(make(now)).catch(none);
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}
