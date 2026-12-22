import type { MediaItem } from '@/types';
import type { ProgressRecord } from '@/api/types/user';
import {
  continueRowOf, episodeOfRow, episodeStates, findNextEpisode, finishedFileRow, isEnded, playingRows, removalOf, showRowAfter,
  type EpisodePage, type PlayingEpisode, type ProgressWrite,
} from './showProgress.ts';

/** The server, as the writer needs it (src/api/progress.ts; the tests have their own). */
export interface ProgressServer {
  /** The rows as today's rule reads them (currentRows). */
  read: () => Promise<ProgressRecord[]>;
  /** The rows as they are stored. */
  stored: () => Promise<ProgressRecord[]>;
  write: (row: ProgressWrite) => Promise<unknown>;
  remove: (mediaId: string) => Promise<unknown>;
  seasons: (seriesId: string, category: string) => Promise<MediaItem[]>;
  page: (seriesId: string, seasonId: string, page: number, category: string) => Promise<EpisodePage>;
  wait: (ms: number) => Promise<void>;
  now: () => number;
}

export type NextLookup = { state: 'next'; row: ProgressRecord } | { state: 'finished' } | { state: 'unknown' };

/** Waits before trying a read, and a write that must not be lost, again. */
const READ_RETRY_MS = [1000];
const WRITE_RETRY_MS = [1000, 3000, 10_000];

/**
 * Writes the viewer's progress (what the rows say: showProgress.ts). One thing at a time, in the
 * order asked for, so a save never lands after the finish that followed it. The TV app's
 * DefaultProgressReporter does the same; both run tests/shared-cases/finished-episode.json.
 */
export function createProgressWriter(server: ProgressServer) {
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(job: () => Promise<T>): Promise<T> => {
    const run = queue.then(job);
    queue = run.catch(() => {});
    return run;
  };

  /** Null: they could not be read. */
  let lastRead: ProgressRecord[] | null = null;
  const readRows = async (): Promise<ProgressRecord[] | null> => {
    for (let i = 0; ; i += 1) {
      try {
        lastRead = await server.read();
        return lastRead;
      } catch {
        if (i >= READ_RETRY_MS.length) return null;
        await server.wait(READ_RETRY_MS[i]);
      }
    }
  };

  /** False: it was not stored, after every retry. */
  const writeSurely = async (row: ProgressWrite): Promise<boolean> => {
    for (let i = 0; ; i += 1) {
      try {
        await server.write(row);
        return true;
      } catch {
        if (i >= WRITE_RETRY_MS.length) return false;
        await server.wait(WRITE_RETRY_MS[i]);
      }
    }
  };

  const nextAfter = (ep: PlayingEpisode, rows: ProgressRecord[] | null, loaded: MediaItem[], category: string) => {
    // Without the rows a watched episode could be taken for the next one.
    if (!rows) return Promise.resolve(undefined);
    const states = episodeStates(rows);
    return findNextEpisode({
      episodeId: ep.episodeId,
      episodeTitle: ep.episodeTitle,
      seasonId: String(ep.seasonId ?? ''),
      loaded,
      watched: (id) => !!states.get(id)?.watched,
      seasons: () => server.seasons(ep.seriesId, category),
      page: (seasonId, page) => server.page(ep.seriesId, seasonId, page, category),
    });
  };

  return {
    /** An episode in progress. The next save makes up for one that fails. */
    save: (ep: PlayingEpisode, position: number, duration: number): Promise<void> =>
      inOrder(async () => {
        const rows = await readRows();
        for (const row of playingRows(ep, position, duration, server.now(), rows)) await server.write(row);
      }),

    /** The page is closing: sent at once, with what was last read. */
    saveNow: (ep: PlayingEpisode, position: number, duration: number): void => {
      for (const row of playingRows(ep, position, duration, server.now(), lastRead)) server.write(row).catch(() => {});
    },

    /** An episode watched to its end. False: that could not be stored, and nothing else was. */
    finish: (ep: PlayingEpisode, duration: number, loaded: MediaItem[] = [], category = '*'): Promise<boolean> =>
      inOrder(async () => {
        lastRead = null;
        const fileRow = finishedFileRow(ep, duration, server.now());
        if (fileRow && !(await writeSurely(fileRow))) return false;
        const rows = await readRows();
        const next = await nextAfter(ep, rows, loaded, category);
        const showRow = showRowAfter(ep, duration, next, server.now(), rows);
        const stored = !!showRow && (await writeSurely(showRow));
        return !!fileRow || stored;
      }),

    /** The show's row is at a finished episode (`ended`): look up what comes next, and store it. */
    lookUpNext: (seriesId: string, loaded: MediaItem[] = [], category = '*'): Promise<NextLookup> =>
      inOrder(async (): Promise<NextLookup> => {
        const rows = await readRows();
        if (!rows) return { state: 'unknown' };
        const row = continueRowOf(rows, seriesId);
        if (!row) return { state: 'finished' };
        if (!isEnded(row)) return { state: 'next', row };
        const ep = episodeOfRow(row);
        const next = await nextAfter(ep, rows, loaded, category);
        if (next === undefined) return { state: 'unknown' };
        const showRow = showRowAfter(ep, Number(row.meta.duration) || row.progress, next, server.now(), rows);
        if (!showRow) return { state: 'unknown' };
        await writeSurely(showRow);
        return next ? { state: 'next', row: showRow } : { state: 'finished' };
      }),

    /** A movie in progress as the page closes. */
    movieNow: (rows: ProgressWrite[]): void => rows.forEach((row) => void server.write(row).catch(() => {})),

    /** A movie's rows: `surely` once it is finished. False: not stored. */
    movie: (rows: ProgressWrite[], surely: boolean): Promise<boolean> =>
      inOrder(async () => {
        let stored = true;
        for (const row of rows) {
          if (surely) stored = (await writeSurely(row)) && stored;
          else await server.write(row);
        }
        return stored;
      }),

    /** Takes a card off Continue Watching (its row's id); Watched marks stay. */
    removeCard: (cardRowId: string): Promise<void> =>
      inOrder(async () => {
        const { remove, write } = removalOf(await server.stored(), cardRowId);
        for (const id of remove) await server.remove(id);
        for (const row of write) await server.write(row);
      }),
  };
}
