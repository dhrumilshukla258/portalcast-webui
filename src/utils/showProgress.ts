/* eslint-disable @typescript-eslint/no-explicit-any */
import type { MediaItem } from '@/types';
import type { ProgressRecord } from '@/api/types/user';
import { episodeNumber, inEpisodeOrder } from './episodeInfo.ts';
import { seasonMatches } from './seasonIds.ts';
import { seasonNumberOf } from './seasonNumber.ts';

/**
 * A show's progress rows: what is written while an episode plays and when it ends, and how rows are
 * read. The TV app's ShowProgress.kt is the same rule; both run tests/shared-cases/finished-episode.json.
 *
 * - The file row (`mediaId` = the played file's id) says how far that episode is. Finished, it stays
 *   `completed`.
 * - The show row (`mediaId` = the series' id) says where the viewer is in the show: the episode
 *   playing, or, once that one is finished, the next unwatched one at 0 s ("not started"), or
 *   `completed` when there is none. While the next one could not be looked up it stays at the
 *   finished episode (`meta.ended`), to be looked up later. It alone decides the show's card.
 * - `meta.playbackFileId` is the file, or for a not-started episode the episode's own id: its file
 *   is looked up when it plays. `meta.episodeCardId` is always the episode's own id.
 * - A file with the series' own id shares the show row: `meta.alsoWatched` keeps its mark there.
 */

/** Up to here nothing counts as started (the resume rule's 2 s). */
const STARTED_SEC = 2;
/** How many later seasons are looked through for an unwatched episode. */
const MAX_SEASONS_AHEAD = 5;
/** How many lists one lookup may ask for. */
export const MAX_LOOKUP_REQUESTS = 20;

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());
const rawId = (id: unknown): string => text(id).replace(/^series_/, '');
const metaOf = (r: ProgressRecord): Record<string, any> => (r.meta && typeof r.meta === 'object' ? r.meta : {});
const positionOf = (r: ProgressRecord): number => Number(r.progress) || Number(metaOf(r).currentTime) || 0;
const titleOf = (r: ProgressRecord): string => text(metaOf(r).title).toLowerCase();

const isSeriesRow = (r: ProgressRecord): boolean => metaOf(r).type === 'series' || Number(metaOf(r).is_series) === 1;

/** When a row was last written: the server's clock, the same for every app; else the app's. */
const activityAt = (r: ProgressRecord): number => Date.parse(r.updatedAt || '') || Number(metaOf(r).timestamp) || 0;

/** The file (or not-started episode) a row is about. */
export const pointedId = (r: ProgressRecord): string => {
  const m = metaOf(r);
  return text(m.playbackFileId) || text(m.itemId) || text(m.id);
};

const episodeIdsOf = (r: ProgressRecord): string[] => [pointedId(r), text(metaOf(r).episodeCardId)].filter(Boolean);

/** The row's episode is chosen but not begun. */
export const isNotStarted = (r: ProgressRecord): boolean => !r.completed && positionOf(r) <= STARTED_SEC;

/** The show row is at a finished episode: the next one is still to be looked up. */
export const isEnded = (r: ProgressRecord): boolean => !r.completed && metaOf(r).ended === true;

const alsoWatchedOf = (r: ProgressRecord): string[] => {
  const ids = metaOf(r).alsoWatched;
  return Array.isArray(ids) ? ids.map(text).filter(Boolean) : [];
};

/**
 * Web apps before this rule finished an episode by writing "play the next one" into the finished
 * file's own row (and one under the next episode's id): `itemId` = finished, `playbackFileId` = next.
 */
const isHandOver = (r: ProgressRecord): boolean => {
  const m = metaOf(r);
  const next = text(m.playbackFileId);
  const finished = text(m.itemId);
  return isSeriesRow(r) && isNotStarted(r) && !!next && !!finished && next !== finished;
};

/** The show's own row, not one of its episodes' (`mirrorOf`: the server's copy for another version). */
const isShowRow = (r: ProgressRecord): boolean => {
  const m = metaOf(r);
  const own = rawId(r.mediaId);
  return !!m.mirrorOf || !!m.markedWatched || !text(m.mediaId) || rawId(m.mediaId) === own ||
    text(m.catalogId) === `series_${own}`;
};

const catalogIdOf = (r: ProgressRecord): string => {
  const id = text(metaOf(r).catalogId);
  return id.startsWith('series_') ? id : '';
};

/** Every id a row gives its show. */
const showIdsOf = (r: ProgressRecord): string[] => {
  const m = metaOf(r);
  const own = rawId(r.mediaId);
  const catalog = rawId(catalogIdOf(r));
  const named = rawId(m.mediaId);
  const ids: string[] = [];
  if (catalog) ids.push(catalog);
  if (named && (!catalog || named === own)) ids.push(named);
  if (m.mirrorOf || ids.length === 0) ids.push(own);
  return ids;
};

/** Newest first; at the same moment unfinished before finished, own before mirrored, then list order. */
const newestFirst = (rows: ProgressRecord[]): ProgressRecord[] =>
  rows
    .map((r, i) => ({ r, i, at: activityAt(r) }))
    .sort((a, b) =>
      b.at - a.at ||
      Number(!!a.r.completed) - Number(!!b.r.completed) ||
      Number(!!metaOf(a.r).mirrorOf) - Number(!!metaOf(b.r).mirrorOf) ||
      a.i - b.i)
    .map((x) => x.r);

/** Which show each row belongs to. */
function indexShows(rows: ProgressRecord[]) {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let at = id;
    for (let up = parent.get(at); up !== undefined; up = parent.get(at)) at = up;
    return at;
  };
  const series = rows.filter((r) => isSeriesRow(r) && !isHandOver(r));
  for (const r of series) {
    const ids = showIdsOf(r);
    for (const id of ids) {
      const root = find(ids[0]);
      const other = find(id);
      if (other !== root) parent.set(other, root);
    }
  }
  const keyOf = (r: ProgressRecord): string => find(showIdsOf(r)[0]);

  const showRows = new Map<string, ProgressRecord[]>();
  const known = new Set<string>();
  const catalogIds = new Map<string, string>();
  const titles = new Map<string, Set<string>>();
  const titlesOf = new Map<string, Set<string>>();
  const episodes = new Map<string, Set<string>>();
  const put = (map: Map<string, Set<string>>, key: string, value: string) => {
    if (!key || !value) return;
    const set = map.get(key);
    if (set) set.add(value);
    else map.set(key, new Set([value]));
  };
  const learnTitle = (title: string, key: string) => {
    put(titles, title, key);
    put(titlesOf, key, title);
  };
  for (const r of newestFirst(series)) {
    const key = keyOf(r);
    known.add(key);
    learnTitle(titleOf(r), key);
    for (const id of episodeIdsOf(r)) put(episodes, id, key);
    if (catalogIdOf(r) && !catalogIds.has(key)) catalogIds.set(key, catalogIdOf(r));
    if (isShowRow(r)) showRows.set(key, (showRows.get(key) ?? []).concat(r));
    else put(episodes, text(r.mediaId), key);
  }

  // A hand-over row does not name its show: it is the one that played the same file, else the one
  // with the same title; never a guess between two (then `known` is false).
  const only = (keys: Set<string> | undefined): string => (keys && keys.size === 1 ? Array.from(keys)[0] : '');
  const showOfHandOver = (r: ProgressRecord): string => {
    if (catalogIdOf(r)) return find(rawId(catalogIdOf(r)));
    const title = titleOf(r);
    const titled = titles.get(title);
    for (const id of [text(metaOf(r).itemId), pointedId(r)]) {
      const key = only(episodes.get(id));
      if (key && (titled?.has(key) || !titlesOf.get(key)?.size)) return key;
    }
    return only(titled) || `title:${title || text(r.mediaId)}`;
  };
  const handOvers = newestFirst(rows.filter((r) => isHandOver(r) && !metaOf(r).mirrorOf)).map((row) => {
    const key = showOfHandOver(row);
    learnTitle(titleOf(row), key);
    for (const id of [text(metaOf(row).itemId), pointedId(row)]) put(episodes, id, key);
    return { row, key, known: known.has(key) };
  });
  return { find, keyOf, showRows, catalogIds, handOvers };
}

/**
 * The rows as this rule writes them, whichever app wrote them: an older web app's hand-over rows
 * become the finished episode's completed row and a show row at the next episode. Everything that
 * reads progress reads these (getUserProgress); nothing is written back.
 */
export function currentRows(rows: ProgressRecord[]): ProgressRecord[] {
  if (!rows.some(isHandOver)) return rows;
  const shows = indexShows(rows);
  const replaced = new Map<ProgressRecord, ProgressRecord>();
  const added: ProgressRecord[] = [];
  const done = new Set<string>();
  for (const { row, key, known } of shows.handOvers) {
    const m = metaOf(row);
    const own = shows.showRows.get(key) ?? [];
    const plain = own.filter((r) => !metaOf(r).markedWatched);
    const next = pointedId(row);
    const finished = text(m.itemId);
    const showId = rawId((plain.find((r) => !metaOf(r).mirrorOf) ?? plain[0])?.mediaId) || key;
    const show = { mediaId: showId, ...(known ? { catalogId: shows.catalogIds.get(key) ?? `series_${showId}` } : {}) };
    // The finished file's own row; the next one's too when it was watched before (`watched`: the server).
    const file = text(row.mediaId);
    if (file === finished || m.watched === true) {
      added.push({
        ...row,
        completed: true,
        meta: {
          type: 'series', is_series: 1, id: file, itemId: file, playbackFileId: file, ...show,
          // Kept by the server: the finished file's episode.
          ...(file === finished && m.episodeCardId ? { episodeCardId: m.episodeCardId } : {}),
          title: m.title, name: m.name, seasonId: m.seasonId, categoryId: m.categoryId, timestamp: m.timestamp,
        },
      });
    }
    if (done.has(key)) continue;
    done.add(key);
    // Only the show's newest says where the viewer is. The show's own row was completed for the same
    // episode right before it; else the show went on since, or was removed from Continue Watching.
    if (!plain.some((r) => r.completed && pointedId(r) === finished) || activityAt(own[0]) > activityAt(row)) continue;
    const pointer: ProgressRecord = {
      ...row,
      mediaId: showId,
      progress: 0,
      meta: { ...m, ...show, id: next, itemId: next, playbackFileId: next, episodeCardId: next, currentTime: 0 },
    };
    for (const r of plain) {
      const mirrorOf = metaOf(r).mirrorOf;
      replaced.set(r, { ...pointer, mediaId: r.mediaId, meta: mirrorOf ? { ...pointer.meta, mirrorOf } : pointer.meta });
    }
  }
  return rows.filter((r) => !isHandOver(r)).map((r) => replaced.get(r) ?? r).concat(added);
}

/** The unfinished show row of each show the viewer is in the middle of. */
function openShows(rows: ProgressRecord[]) {
  const shows = indexShows(rows);
  const open = new Map<string, ProgressRecord>();
  shows.showRows.forEach((own, key) => {
    if (!own[0].completed) open.set(key, own[0]);
  });
  return { shows, open };
}

/** Continue Watching: one row per show and per movie, newest activity first. Takes currentRows. */
export function continueRows(rows: ProgressRecord[]): ProgressRecord[] {
  const open = new Set<ProgressRecord>();
  openShows(rows).open.forEach((r) => open.add(r));
  const done = new Set(rows.filter((r) => r.completed && !isSeriesRow(r)).map((r) => text(r.mediaId)));
  const seen = new Set<string>();
  return newestFirst(rows).filter((r) => {
    if (isSeriesRow(r)) return open.has(r);
    const m = metaOf(r);
    if (r.completed || m.type === 'tv') return false;
    const id = text(m.id) || text(m.itemId) || text(m.mediaId) || text(r.mediaId);
    if (!id || done.has(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Where the viewer is in this show: its row while there is an episode to go on with, else null. */
export function continueRowOf(rows: ProgressRecord[], seriesId: unknown): ProgressRecord | null {
  const { shows, open } = openShows(rows);
  return open.get(shows.find(rawId(seriesId))) ?? null;
}

export interface EpisodeState {
  watched: boolean;
  /** How far an episode in progress is (0-100). */
  percent?: number;
}

/** Watched marks and progress bars, by episode id and by file id. Once finished stays watched. */
export function episodeStates(rows: ProgressRecord[]): Map<string, EpisodeState> {
  const out = new Map<string, EpisodeState>();
  for (const r of newestFirst(rows).reverse()) {
    const m = metaOf(r);
    if (m.markedWatched || (!isSeriesRow(r) && m.type) || isHandOver(r)) continue;
    const showRow = isSeriesRow(r) && isShowRow(r);
    for (const id of alsoWatchedOf(r)) out.set(id, { watched: true });
    // A show marked watched before its next episode was begun says nothing about that episode.
    if (showRow && r.completed && positionOf(r) <= STARTED_SEC) continue;
    const ids = new Set(episodeIdsOf(r));
    if (!showRow) ids.add(text(r.mediaId));
    const percent = Number(m.progressPercent) || (Number(m.duration) > 0 ? (positionOf(r) / Number(m.duration)) * 100 : 0);
    const finished = r.completed || isEnded(r);
    ids.forEach((id) => {
      out.set(id, {
        // On the show's row the server's `watched` is about the show, not this episode.
        watched: finished || (!showRow && m.watched === true) || !!out.get(id)?.watched,
        percent: finished || !percent ? undefined : percent,
      });
    });
  }
  return out;
}

/** Where a file starts: what its row says. 0 = from the start. */
export function savedPosition(rows: ProgressRecord[], fileId: unknown): number {
  const file = text(fileId);
  const row = rows.find((r) => text(r.mediaId) === file && (!isSeriesRow(r) || pointedId(r) === file));
  return row && !row.completed && !isEnded(row) && positionOf(row) > STARTED_SEC ? positionOf(row) : 0;
}

export interface Removal {
  /** Rows to delete, in this order: the show's own first, for without one no other makes a card. */
  remove: string[];
  /** Rows to write back finished: they hold a Watched mark. */
  write: ProgressWrite[];
}

/** What to do with the stored rows when the viewer removes a Continue Watching card (its row's id). */
export function removalOf(stored: ProgressRecord[], cardRowId: string): Removal {
  const card = continueRows(currentRows(stored)).find((r) => text(r.mediaId) === cardRowId);
  if (!card) return { remove: [], write: [] };
  const target = isSeriesRow(card) ? pointedId(card) : text(metaOf(card).id) || cardRowId;
  if (!isSeriesRow(card)) {
    // A movie's rows only: a series can have the same id.
    const refers = (r: ProgressRecord) => [r.mediaId, metaOf(r).id, metaOf(r).itemId, metaOf(r).mediaId].some((id) => text(id) === target);
    return { remove: stored.filter((r) => !isSeriesRow(r) && (text(r.mediaId) === cardRowId || refers(r))).map((r) => r.mediaId), write: [] };
  }
  const shows = indexShows(stored);
  const key = shows.keyOf(card);
  const handedOver = shows.handOvers.some((h) => h.key === key);
  const inProgress = !isNotStarted(card) && !isEnded(card);
  const own: string[] = [];
  const files: string[] = [];
  const write: ProgressWrite[] = [];
  for (const r of stored) {
    const m = metaOf(r);
    if (!isSeriesRow(r) || isHandOver(r) || m.markedWatched || shows.keyOf(r) !== key) continue;
    if (isShowRow(r)) {
      if (r.completed && !handedOver) continue;
      if (alsoWatchedOf(r).length > 0) write.push({ mediaId: r.mediaId, progress: 0, completed: true, meta: { ...m, currentTime: 0, ended: false } });
      else own.push(r.mediaId);
    } else if (inProgress && !r.completed && (text(r.mediaId) === target || pointedId(r) === target)) {
      const { watched, ...rest } = m;
      if (watched) write.push({ mediaId: r.mediaId, progress: Number(m.duration) || r.progress, completed: true, meta: rest });
      else files.push(r.mediaId);
    }
  }
  return { remove: own.concat(files), write };
}

// ── writing ─────────────────────────────────────────────────────────────────

export interface PlayingEpisode {
  seriesId: string;
  /** The playing file's id. */
  fileId: string;
  /** The episode's own id in the season's list (often the file's id, not always). */
  episodeId: string;
  seasonId?: string | null;
  categoryId?: string | null;
  catalogId?: string;
  /** The show's title. Without one nothing "to continue" is written (it would show as "??"). */
  title: string;
  episodeTitle?: string;
  image?: string;
  cmd?: string;
  seriesNumber?: number;
}

export interface NextEpisode {
  episode: MediaItem;
  seasonId: string;
}

export type ProgressWrite = Pick<ProgressRecord, 'mediaId' | 'progress' | 'completed' | 'meta'>;

const episodeMeta = (ep: PlayingEpisode, position: number, duration: number, now: number) => ({
  id: ep.fileId,
  playbackFileId: ep.fileId,
  mediaId: ep.seriesId,
  itemId: ep.fileId,
  episodeCardId: ep.episodeId || ep.fileId,
  seasonId: ep.seasonId,
  categoryId: ep.categoryId,
  type: 'series',
  title: ep.title,
  currentTime: position,
  duration,
  progressPercent: duration > 0 ? Math.round((position / duration) * 100) : 0,
  timestamp: now,
  name: ep.title,
  episodeTitle: ep.episodeTitle || '',
  screenshot_uri: ep.image || '',
  is_series: 1,
  cmd: ep.cmd || '',
  series_number: ep.seriesNumber,
  catalogId: ep.catalogId || `series_${rawId(ep.seriesId)}`,
});

/** `meta.alsoWatched` of the show's row, which every write of it carries on. */
const carried = (rows: ProgressRecord[], seriesId: string, more: string[] = []): { alsoWatched?: string[] } => {
  const row = rows.find((r) => isSeriesRow(r) && text(r.mediaId) === seriesId);
  const ids = Array.from(new Set((row ? alsoWatchedOf(row) : []).concat(more)));
  return ids.length > 0 ? { alsoWatched: ids } : {};
};

/** `after` with the marks of the row it replaces, as the server keeps them (viewer_writes.rs keep_marks). */
export function keepMarks(before: ProgressWrite, after: ProgressWrite): ProgressWrite {
  const mark = !isShowRow(after) && (before.completed || before.meta.watched === true);
  const watched = mark && !after.completed;
  // The episode the mark belongs to, when the newer row is about the same file and does not say.
  const card = mark && !after.meta.episodeCardId && text(after.meta.itemId) === text(before.meta.itemId) ? text(before.meta.episodeCardId) : '';
  const also = Array.from(new Set(alsoWatchedOf(before).concat(alsoWatchedOf(after))));
  if (!watched && !card && also.length === 0) return after;
  return { ...after, meta: { ...after.meta, ...(watched ? { watched: true } : {}), ...(card ? { episodeCardId: card } : {}), ...(also.length > 0 ? { alsoWatched: also } : {}) } };
}

/**
 * What to send for a row this device could not store at `at` (server time): the row itself, or, when
 * another device wrote a newer one since, that one with this one's marks; null when it has them.
 */
export function keptRow({ row, at }: { row: ProgressWrite; at: number }, stored: ProgressRecord[]): ProgressWrite | null {
  const now = stored.find((r) => r.mediaId === row.mediaId && !metaOf(r).mirrorOf);
  if (!now || activityAt(now) <= at) return row;
  const merged = keepMarks(row, { mediaId: now.mediaId, progress: now.progress, completed: now.completed, meta: metaOf(now) });
  const same = merged.meta.watched === metaOf(now).watched && merged.meta.episodeCardId === metaOf(now).episodeCardId && alsoWatchedOf(merged).length === alsoWatchedOf(now).length;
  return same ? null : merged;
}

/** An episode in progress: its file's row, which says so when it was finished before, and the show's. */
export function playingRows(ep: PlayingEpisode, position: number, duration: number, now: number, rows: ProgressRecord[]): ProgressWrite[] {
  const meta = episodeMeta(ep, position, duration, now);
  const watched = !!episodeStates(rows).get(ep.fileId)?.watched;
  const show = { mediaId: ep.seriesId, progress: position, completed: false, meta: { ...meta, ...carried(rows, ep.seriesId) } };
  if (ep.fileId === ep.seriesId) return [show];
  return [{ mediaId: ep.fileId, progress: position, completed: false, meta: { ...meta, ...(watched ? { watched } : {}) } }, show];
}

/**
 * An episode watched to its end: its file's row (none when the file has the show's id), then the
 * show's, at the finished episode until the next one is looked up.
 */
export function finishedRows(ep: PlayingEpisode, duration: number, now: number, rows: ProgressRecord[]): ProgressWrite[] {
  const meta = episodeMeta(ep, duration, duration, now);
  const own = ep.fileId === ep.seriesId;
  const out: ProgressWrite[] = own ? [] : [{ mediaId: ep.fileId, progress: duration, completed: true, meta }];
  const also = carried(rows, ep.seriesId, own ? [ep.fileId, ep.episodeId] : []);
  // Without a title its card would read "??".
  if (ep.title) out.push({ mediaId: ep.seriesId, progress: duration, completed: false, meta: { ...meta, ...also, ended: true } });
  return out;
}

/** The show's row once the next episode is known: at it, not started; completed after the last (null). */
export function showRowAfter(ep: PlayingEpisode, duration: number, next: NextEpisode | null, now: number, rows: ProgressRecord[]): ProgressWrite {
  const also = carried(rows, ep.seriesId);
  if (!next) return { mediaId: ep.seriesId, progress: duration, completed: true, meta: { ...episodeMeta(ep, duration, duration, now), ...also } };
  const e = next.episode;
  const id = String(e.id);
  const meta = {
    ...episodeMeta({ ...ep, fileId: id, episodeId: id, seasonId: next.seasonId, cmd: '', seriesNumber: e.series_number }, 0, 0, now),
    ...also,
    episodeTitle: text(e.title) || text(e.name) || (e.episode_num ? `Episode ${e.episode_num}` : ''),
    screenshot_uri: ep.image || e.screenshot_uri || '',
  };
  return { mediaId: ep.seriesId, progress: 0, completed: false, meta };
}

/** The episode a show row is at, as playing it would describe it (to look the next one up later). */
export function episodeOfRow(row: ProgressRecord): PlayingEpisode {
  const m = metaOf(row);
  return {
    seriesId: text(m.mediaId) || row.mediaId,
    fileId: pointedId(row),
    episodeId: text(m.episodeCardId) || pointedId(row),
    seasonId: m.seasonId,
    categoryId: m.categoryId,
    catalogId: catalogIdOf(row) || undefined,
    title: text(m.title),
    episodeTitle: text(m.episodeTitle),
    image: text(m.screenshot_uri),
    seriesNumber: m.series_number,
  };
}

/** A page of a season's list, and how many episodes the season has when the server says. */
export interface EpisodePage {
  episodes: MediaItem[];
  total: number | null;
}

/** The first episode after `afterId` (all of them when null) the viewer has not watched. */
function firstUnwatched(episodes: MediaItem[], afterId: string | null, watched: (id: string) => boolean): MediaItem | null {
  const ordered = inEpisodeOrder(episodes);
  const from = afterId === null ? 0 : ordered.findIndex((e) => String(e.id) === afterId) + 1;
  if (afterId !== null && from === 0) return null;
  return ordered.slice(from).find((e) => !watched(String(e.id))) ?? null;
}

const listedNewestFirst = (list: MediaItem[]): boolean =>
  list.length > 1 && episodeNumber(list[0], 0) > episodeNumber(list[list.length - 1], list.length - 1);

/** The list holds the season's beginning: episode 1, and what follows it. */
const beginsAtFirst = (list: MediaItem[]): boolean =>
  list.length > 0 && !listedNewestFirst(list) && episodeNumber(inEpisodeOrder(list)[0], 0) === 1;

/** The finished episode's id in a list: its own, else (rows that only name its file) by its title. */
function idIn(list: MediaItem[], episodeId: string, title: string): string | null {
  if (list.some((e) => String(e.id) === episodeId)) return episodeId;
  const wanted = title.trim().toLowerCase();
  const same = wanted ? list.filter((e) => (text(e.title) || text(e.name)).toLowerCase() === wanted) : [];
  return same.length === 1 ? String(same[0].id) : null;
}

/**
 * The episode the show goes on with after `episodeId`: the next one not watched yet, in this season,
 * else in the seasons after it (Specials never follow a season). Null after the last; undefined when
 * it cannot be told: a list did not load, the episode is not in its season's list, or finding out
 * takes more than MAX_LOOKUP_REQUESTS lists. Lists are read a page at a time, only as far as needed.
 */
export async function findNextEpisode(from: {
  episodeId: string;
  episodeTitle?: string;
  seasonId: string;
  /** The season's episodes at hand, perhaps only some. */
  loaded: MediaItem[];
  watched: (id: string) => boolean;
  seasons: () => Promise<MediaItem[]>;
  page: (seasonId: string, page: number) => Promise<EpisodePage>;
}): Promise<NextEpisode | null | undefined> {
  const { seasonId, watched } = from;
  const find = (list: MediaItem[]) => idIn(list, from.episodeId, from.episodeTitle ?? '');
  const here = find(from.loaded);
  const near = here && firstUnwatched(from.loaded, here, watched);
  if (near) return { episode: near, seasonId };
  if (!seasonId) return undefined;

  let left = MAX_LOOKUP_REQUESTS;
  /** The season's first unwatched episode (`after`: after the finished one); null: none. */
  const search = async (season: string, after: boolean): Promise<MediaItem | null | undefined> => {
    let all: MediaItem[] = [];
    const seen = new Set<string>();
    for (let n = 1; left > 0; n += 1) {
      left -= 1;
      const { episodes, total } = await from.page(season, n);
      const fresh = episodes.filter((e) => !seen.has(String(e.id)));
      fresh.forEach((e) => seen.add(String(e.id)));
      all = all.concat(fresh);
      const whole = fresh.length === 0 || (!!total && all.length >= total);
      const at = after ? find(all) : null;
      if (after && at === null) {
        if (whole) return undefined;
        continue;
      }
      const found = firstUnwatched(all, at, watched);
      if (found && (after || whole || beginsAtFirst(all))) return found;
      // Newest first, everything after the finished one was listed before it.
      if (!found && (whole || (after && listedNewestFirst(all)))) return null;
    }
    return undefined;
  };

  try {
    const following = await search(seasonId, true);
    if (following) return { episode: following, seasonId };
    if (following === undefined || left <= 0) return undefined;
    left -= 1;
    const seasons = (await from.seasons()).map((season, i) => ({ id: String(season.id), n: seasonNumberOf(season, i) }));
    const current = seasons.find((s) => s.id === seasonId) ?? seasons.find((s) => seasonMatches(s.id, seasonId));
    if (!current) return undefined;
    const later = seasons.filter((s) => s.n > current.n).sort((a, b) => a.n - b.n).slice(0, MAX_SEASONS_AHEAD);
    for (const season of later) {
      const first = await search(season.id, false);
      if (first) return { episode: first, seasonId: season.id };
      if (first === undefined) return undefined;
    }
    return null;
  } catch {
    return undefined;
  }
}
