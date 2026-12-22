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
  seasons: (seriesId: string, category: string) => Promise<MediaItem[]>;
  page: (seriesId: string, seasonId: string, page: number, category: string) => Promise<EpisodePage>;
  /** Rows kept on this device until they are stored: this viewer's. */
  kept: () => Unsent[];
  keep: (rows: Unsent[]) => void;
  wait: (ms: number) => Promise<void>;
  /** The server's time: what `updatedAt` is compared with. */
  now: () => number;
}

/** A row not stored yet, and when it was written (server time). */
export interface Unsent {
  row: ProgressWrite;
  at: number;
}

export type NextLookup = { state: 'next'; row: ProgressRecord } | { state: 'finished'; row?: undefined } | { state: 'unknown'; row?: undefined };

const RETRY_MS = [1000, 3000, 10_000, 30_000];
/** Playback waits this long for the saved position, then starts without it. */
export const START_WAIT_MS = 5000;
/** Rows kept on the device at most, the newest. */
const MAX_KEPT = 50;

/** What the device kept, unless an older app or something else wrote it. */
const isUnsent = (x: unknown): x is Unsent => {
  const { row, at } = (x ?? {}) as Partial<Unsent>;
  return typeof at === 'number' && typeof row?.mediaId === 'string' && typeof row.progress === 'number' && !!row.meta && typeof row.meta === 'object';
};

/** Rows of one show (a movie is its own) are stored in order. */
const showOf = ({ row }: Unsent): string => String(row.meta.mediaId || row.mediaId);

/** The server will never take this row. Any other answer, also a gateway's 403 or 404, is an outage. */
const isRefusal = (error: unknown): boolean =>
  [400, 413, 422].includes((error as { response?: { status?: number } } | null)?.response?.status ?? 0);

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
 * newest of each only, so a save never lands after the finish that followed it, and are tried until
 * they are stored, also after a restart; what another device wrote meanwhile wins. A show the server
 * fails on waits alone. The TV app's ProgressOutbox and DefaultProgressReporter do the same; both run
 * tests/shared-cases/finished-episode.json.
 */
export function createProgressWriter(server: ProgressServer) {
  /** Not stored yet, by id. */
  let outbox = new Map<string, Unsent>();
  /** Another device may have written since these were: compared with the server before they go out. */
  let stale = false;
  let sending = false;
  let waiting: { show: string; tell: (stored: boolean) => void }[] = [];
  /** Until the next try: the shows the server failed on, and whether it could not be read at all. */
  const failed = new Set<string>();
  let offline = false;
  let failures = 0;
  let retrying = false;
  let wake = () => {};
  let playback: Playback | null = null;
  /** When each row was last asked for: a lookup that took longer is out of date. */
  const asked = new Map<string, number>();
  let turn = 0;

  const keep = () => server.keep(Array.from(outbox.values()).slice(-MAX_KEPT));
  const unsent = () => Array.from(outbox.values());
  const next = () => (offline ? undefined : unsent().find((x) => !failed.has(showOf(x))));
  /** Those whose show is stored, or cannot be now. */
  const tell = () => {
    const all = waiting;
    waiting = [];
    for (const w of all) {
      if (!unsent().some((x) => showOf(x) === w.show)) w.tell(true);
      else if (offline || failed.has(w.show)) w.tell(false);
      else waiting.push(w);
    }
  };
  const again = () => {
    failed.clear();
    offline = false;
  };

  const sendOne = async (x: Unsent) => {
    if (stale) {
      const now = await server.stored().catch(() => null);
      offline = !now;
      if (!now) return;
      stale = false;
      if (outbox.size === 0) return;
      outbox.forEach((kept, id) => {
        const row = keptRow(kept, now);
        if (row) outbox.set(id, { row, at: kept.at });
        else outbox.delete(id);
      });
      keep();
      return;
    }
    const done = await server.write(x.row).then(() => true, isRefusal);
    if (done) {
      // Unless a newer one took its place.
      if (outbox.get(x.row.mediaId) === x && outbox.delete(x.row.mediaId)) keep();
      return;
    }
    stale = true;
    failed.add(showOf(x));
  };

  const tryLater = () => {
    if (retrying) return;
    retrying = true;
    void server.wait(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]).then(() => {
      retrying = false;
      again();
      wake();
    });
    failures += 1;
  };

  const send = async () => {
    if (sending) return wake();
    sending = true;
    while (outbox.size > 0) {
      const x = next();
      if (x) {
        await sendOne(x);
        tell();
      } else {
        tryLater();
        await new Promise<void>((resolve) => { wake = resolve; });
      }
    }
    sending = false;
    failures = 0;
    again();
    tell();
  };

  const put = (rows: ProgressWrite[]) => {
    for (const row of rows) {
      const old = outbox.get(row.mediaId);
      asked.set(row.mediaId, (turn += 1));
      outbox.set(row.mediaId, { row: old ? keepMarks(old.row, row) : row, at: server.now() });
    }
    keep();
    void send();
  };

  /** True once nothing of this show (or of the title with this row) is left to store; false when that fails now. */
  const stored = (id: string): Promise<boolean> => {
    const own = outbox.get(id);
    const show = own ? showOf(own) : id;
    if (!unsent().some((x) => showOf(x) === show)) return Promise.resolve(true);
    return new Promise((tellIt) => waiting.push({ show, tell: tellIt }));
  };

  /** The show's row is at a finished episode (`ended`): look up what comes next, and store it. */
  const lookUpNext = async (seriesId: string, loaded: MediaItem[] = [], category = '*'): Promise<NextLookup> => {
    const since = turn;
    const rows = (await stored(seriesId)) ? await server.read().catch(() => null) : null;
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
    put([showRow]);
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
      put(rowsOf(playback.rows));
    },

    /** Watched to its end. `show`: what to look up the next episode with. */
    finish: async (
      file: string,
      rowsOf: (known: ProgressRecord[]) => ProgressWrite[],
      show?: { seriesId: string; loaded: MediaItem[]; category: string },
    ): Promise<void> => {
      put(rowsOf(playback?.file === file ? playback.rows : []));
      if (!show) return;
      const since = turn;
      // However long that takes; the show stays at this episode until then.
      while (!(await stored(show.seriesId)));
      if ((asked.get(show.seriesId) ?? 0) <= since) await lookUpNext(show.seriesId, show.loaded, show.category);
    },

    lookUpNext,

    /** Takes a card off Continue Watching (its row's id); Watched marks stay. */
    removeCard: async (cardRowId: string): Promise<void> => {
      if (!(await stored(cardRowId))) throw new Error('Progress could not be stored');
      const { remove, write } = removalOf(await server.stored(), cardRowId);
      for (const id of remove) {
        asked.set(id, (turn += 1));
        await server.remove(id);
      }
      for (const row of write) await server.write(row);
    },

    /**
     * The page is closing: what is not stored goes out at once, and stays kept until it is known to be.
     * Not what must be compared first: it could undo what another device wrote; the next start does that.
     */
    flush: (): void => {
      if (!stale) outbox.forEach((x) => void server.write(x.row, true).catch(() => {}));
    },

    /** The app starts for a viewer: what the last run could not store. */
    resume: (): void => {
      const kept: unknown = server.kept();
      const rows = Array.isArray(kept) ? kept.filter(isUnsent) : [];
      outbox = new Map(rows.map((x): [string, Unsent] => [x.row.mediaId, x]));
      stale = outbox.size > 0;
      again();
      void send();
    },

    /** The session ended: nothing is sent any more. What is kept on the device stays. */
    forget: (): void => {
      outbox = new Map();
      playback = null;
    },
  };
}
