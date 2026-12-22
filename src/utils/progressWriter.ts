import type { MediaItem } from '@/types';
import type { ProgressRecord } from '@/api/types/user';
import {
  continueRowOf, episodeOfRow, episodeStates, findNextEpisode, isEnded, keepMarks, keptRow, removalOf, savedPosition, showRowAfter,
  type EpisodePage, type ProgressWrite,
} from './showProgress.ts';

/** The server, as the writer needs it (src/api/progress.ts; the tests have their own). */
export interface ProgressServer {
  /** The rows as today's rule reads them (currentRows). Every request ends by itself. */
  read: () => Promise<ProgressRecord[]>;
  /** The rows as they are stored. */
  stored: () => Promise<ProgressRecord[]>;
  /** `closing`: the page goes away, the request must outlive it. */
  write: (row: ProgressWrite, closing?: boolean) => Promise<unknown>;
  remove: (mediaId: string) => Promise<unknown>;
  /** The server will never take this row (not an outage). */
  refused: (error: unknown) => boolean;
  seasons: (seriesId: string, category: string) => Promise<MediaItem[]>;
  page: (seriesId: string, seasonId: string, page: number, category: string) => Promise<EpisodePage>;
  /** Rows kept on this device until they are stored: this viewer's. */
  kept: () => ProgressWrite[];
  keep: (rows: ProgressWrite[]) => void;
  wait: (ms: number) => Promise<void>;
  now: () => number;
}

export type NextLookup = { state: 'next'; row: ProgressRecord } | { state: 'finished'; row?: undefined } | { state: 'unknown'; row?: undefined };

const RETRY_MS = [1000, 3000, 10_000, 30_000];
/** Playback waits this long for the saved position, then starts without it. */
export const START_WAIT_MS = 5000;
/** Rows kept on the device at most, the newest. */
const MAX_KEPT = 50;

interface Playback {
  file: string;
  /** What was known when it started: the marks to send along (servers before 2026-12-22 drop them). */
  rows: ProgressRecord[];
  /** Its saved position is known, or the viewer chose one: it may be saved. */
  known: boolean;
  /** A saved position that came too late to start from: kept until playback has passed it. */
  place: number;
  position: Promise<number>;
}

/**
 * Writes the viewer's progress (what the rows say: showProgress.ts). Rows go out one at a time, the
 * newest of each only, so a save never lands after the finish that followed it; what ends an episode
 * is tried until it is stored, also after a restart. The TV app's DefaultProgressReporter does the
 * same; both run tests/shared-cases/finished-episode.json.
 */
export function createProgressWriter(server: ProgressServer) {
  /** Not stored yet, by id. `sure`: must not be lost. */
  let outbox = new Map<string, { row: ProgressWrite; sure: boolean }>();
  /** Kept from the last run, not in the outbox yet. */
  let held: ProgressWrite[] = [];
  let sending = false;
  let waiting: ((stored: boolean) => void)[] = [];
  let playback: Playback | null = null;
  /** When each row was last asked for: a lookup that took longer is out of date. */
  const asked = new Map<string, number>();
  let turn = 0;

  const keep = () => {
    const rows = held.slice();
    outbox.forEach((x) => { if (x.sure) rows.push(x.row); });
    server.keep(rows.slice(-MAX_KEPT));
  };
  const tell = (stored: boolean) => {
    const all = waiting;
    waiting = [];
    all.forEach((f) => f(stored));
  };

  const send = async () => {
    if (sending) return;
    sending = true;
    for (let failures = 0; outbox.size > 0; ) {
      const [id, next] = Array.from(outbox)[0];
      const done = await server.write(next.row).then(() => true, server.refused);
      if (!done && next.sure) {
        tell(false);
        await server.wait(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
        failures += 1;
        continue;
      }
      failures = 0;
      // Unless a newer one took its place. A plain save that failed: the next one makes up for it.
      if (outbox.get(id) === next) {
        outbox.delete(id);
        if (next.sure) keep();
      }
    }
    sending = false;
    tell(true);
  };

  const put = (rows: ProgressWrite[], sure: boolean) => {
    for (const row of rows) {
      const old = outbox.get(row.mediaId);
      asked.set(row.mediaId, (turn += 1));
      outbox.set(row.mediaId, { row: old ? keepMarks(old.row, row) : row, sure: sure || !!old?.sure });
    }
    if (rows.some((r) => outbox.get(r.mediaId)?.sure)) keep();
    void send();
  };

  /** True once nothing is left to store; false when the server cannot be reached now. */
  const stored = (): Promise<boolean> => (outbox.size === 0 ? Promise.resolve(true) : new Promise((resolve) => waiting.push(resolve)));

  /** The show's row is at a finished episode (`ended`): look up what comes next, and store it. */
  const lookUpNext = async (seriesId: string, loaded: MediaItem[] = [], category = '*'): Promise<NextLookup> => {
    const since = turn;
    const rows = (await stored()) ? await server.read().catch(() => null) : null;
    if (!rows) return { state: 'unknown' };
    if (playback) playback.rows = rows;
    const row = continueRowOf(rows, seriesId);
    if (!row) return { state: 'finished' };
    if (!isEnded(row)) return { state: 'next', row };
    const ep = episodeOfRow(row);
    const states = episodeStates(rows);
    const next = await findNextEpisode({
      episodeId: ep.episodeId,
      episodeTitle: ep.episodeTitle,
      seasonId: String(ep.seasonId ?? ''),
      loaded,
      watched: (id) => !!states.get(id)?.watched,
      seasons: () => server.seasons(ep.seriesId, category),
      page: (seasonId, page) => server.page(ep.seriesId, seasonId, page, category),
    });
    // Something else of this show was saved meanwhile: that is newer.
    if (next === undefined || (asked.get(ep.seriesId) ?? 0) > since) return { state: 'unknown' };
    const showRow = showRowAfter(ep, Number(row.meta.duration) || row.progress, next, server.now(), rows);
    put([showRow], true);
    return next ? { state: 'next', row: showRow } : { state: 'finished' };
  };

  return {
    /**
     * A file starts to play: its saved position, once (0 when it takes too long; it is asked for on).
     * `chosen`: the viewer said where. Nothing is saved for the file until its position is known.
     */
    start: (file: string, chosen = false): Promise<number> => {
      if (playback?.file === file) return playback.position;
      const p: Playback = { file, rows: [], known: chosen, place: 0, position: Promise.resolve(0) };
      playback = p;
      let started = chosen;
      p.position = new Promise((resolve) => {
        const begin = (at: number) => { started = true; resolve(at); };
        if (!chosen) void server.wait(START_WAIT_MS).then(() => begin(0));
        void (async () => {
          for (let i = 0; playback === p; i += 1) {
            const rows = await server.read().catch(() => null);
            if (rows) {
              const saved = savedPosition(rows, file);
              if (started && !chosen) p.place = saved;
              p.rows = rows;
              p.known = true;
              begin(chosen ? 0 : saved);
              return;
            }
            await server.wait(RETRY_MS[Math.min(i, RETRY_MS.length - 1)]);
          }
        })();
        if (chosen) begin(0);
      });
      return p.position;
    },
    stop: () => { playback = null; },

    /** The playing file at `position`; `rowsOf` gets the rows known at its start. */
    save: (file: string, position: number, rowsOf: (known: ProgressRecord[]) => ProgressWrite[]): void => {
      if (playback?.file !== file || !playback.known || position < playback.place) return;
      playback.place = 0;
      put(rowsOf(playback.rows), false);
    },

    /** Watched to its end. `show`: what to look up the next episode with. */
    finish: async (
      file: string,
      rowsOf: (known: ProgressRecord[]) => ProgressWrite[],
      show?: { seriesId: string; loaded: MediaItem[]; category: string },
    ): Promise<void> => {
      put(rowsOf(playback?.file === file ? playback.rows : []), true);
      if (!show) return;
      const since = turn;
      // However long that takes; the show stays at this episode until then.
      while (!(await stored()));
      if ((asked.get(show.seriesId) ?? 0) <= since) await lookUpNext(show.seriesId, show.loaded, show.category);
    },

    lookUpNext,

    /** Takes a card off Continue Watching (its row's id); Watched marks stay. */
    removeCard: async (cardRowId: string): Promise<void> => {
      if (!(await stored())) throw new Error('Progress could not be stored');
      const { remove, write } = removalOf(await server.stored(), cardRowId);
      for (const id of remove) {
        asked.set(id, (turn += 1));
        await server.remove(id);
      }
      for (const row of write) await server.write(row);
    },

    /** The page is closing: what is not stored goes out at once. What must not be lost stays kept. */
    flush: (): void => {
      outbox.forEach((x) => void server.write(x.row, true).catch(() => {}));
      outbox.forEach((x, id) => { if (!x.sure) outbox.delete(id); });
    },

    /** The app starts for a viewer: what the last run could not store. */
    resume: async (): Promise<void> => {
      outbox = new Map();
      const rows = (held = server.kept());
      for (let i = 0; held === rows && rows.length > 0; i += 1) {
        const now = await server.stored().catch(() => null);
        if (held !== rows) return;
        if (now) {
          held = [];
          put(rows.map((row) => keptRow(row, now)).filter((row): row is ProgressWrite => !!row), true);
          keep();
          return;
        }
        await server.wait(RETRY_MS[Math.min(i, RETRY_MS.length - 1)]);
      }
    },

    /** Signed out: nothing of this viewer is sent any more. */
    forget: (): void => {
      outbox = new Map();
      held = [];
      playback = null;
      server.keep([]);
    },
  };
}
