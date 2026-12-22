/** Entries a page puts over the app's own, each counting its levels in the state it copies on. */
const LAYERS = ['categoryBrowse', 'filterSheet', 'chooseSports', 'backLayer'];

/** How many of the app's history entries lie under the one with this state, down to Home's. */
export function entriesUnder(state: unknown): number {
  const s = (state ?? {}) as Record<string, unknown>;
  return ['under', ...LAYERS].reduce((sum, key) => sum + (Number(s[key]) || 0), 0);
}
