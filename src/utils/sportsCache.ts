import { getSports, type SportsAnswer } from '@/api/endpoints/sports';
import { onAnswersCleared } from '@/api/responseCache';
import { readSnapshot, saveSnapshot } from '@/utils/startSnapshot';

// The Sports schedule, fetched at start (useMediaLibrary's warm-up) and kept: in memory for
// this page load and in this browser for the next start (startSnapshot), so Sports draws at
// once and only refreshes (owner 2026-12-03: Sports took a while to show).

let last: SportsAnswer | null | undefined;
let inflight: Promise<SportsAnswer | null> | null = null;
/** Counts clearings (signed out): an answer from before one is the last viewer's. */
let life = 0;
onAnswersCleared(() => {
  life += 1;
  last = undefined;
  inflight = null;
});

/** What there is now: this load's answer, else the one saved at the last start (undefined: none). */
export function peekSports(userId: number | string | undefined): SportsAnswer | null | undefined {
  if (last !== undefined) return last;
  return readSnapshot<SportsAnswer>(userId, 'sports') ?? undefined;
}

/** A fresh answer (one request at a time; fresh: past the 2-minute HTTP cache). */
export function fetchSports(userId: number | string | undefined, fresh = false): Promise<SportsAnswer | null> {
  if (!fresh && inflight) return inflight;
  const mine = life;
  const p = getSports(30, fresh).then((a) => {
    if (mine !== life) return a;
    last = a;
    // Not a "still loading" answer: the next start would show an empty page from it.
    if (a && !a.loading) saveSnapshot(userId, 'sports', a);
    return a;
  });
  if (!fresh) {
    inflight = p;
    const clear = () => { if (inflight === p) inflight = null; };
    p.then(clear, clear);
  }
  return p;
}
