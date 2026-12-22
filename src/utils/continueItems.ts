/* eslint-disable @typescript-eslint/no-explicit-any */
import type { MediaItem } from '@/types';
import type { ProgressRecord } from '@/api/types/user';
import { continueRows, isEnded, isNotStarted, pointedId } from './showProgress.ts';
import { timeLeft } from './titleFormat.ts';

export interface ProgressEntry {
  id?: string;
  mediaId: string;
  itemId?: string;
  type: string;
  title: string;
  name?: string;
  episodeTitle?: string;
  screenshot_uri?: string;
  is_series?: number;
  cmd?: string;
  series_number?: number;
  catalogId?: string;
  currentTime: number;
  duration: number;
  progressPercent: number;
  timestamp: number;
}

/**
 * Continue Watching cards from the viewer's progress records (currentRows), newest activity first:
 * one per show and per movie, as utils/showProgress.ts picks them. Shared by the row and the Home hero.
 */
export function continueItemsOf(progressRecords: ProgressRecord[]): MediaItem[] {
  const items: MediaItem[] = [];

  for (const record of continueRows(progressRecords.filter((r) => r.meta))) {
    try {
      const entry = record.meta as ProgressEntry;
      const isSeries = (entry.is_series ?? 0) === 1 || entry.type === 'series';
      // A show's card is about the file (or not-started episode) its row points at.
      const displayId = (isSeries && pointedId(record)) || entry.id || entry.itemId || entry.mediaId || record.mediaId;
      if (!displayId) continue;

      // catalogId carries the series' id ("series_<id>"); rows from before it existed only have mediaId.
      const seriesIdFromCatalog = entry.catalogId?.startsWith('series_')
        ? entry.catalogId.slice('series_'.length)
        : undefined;

      items.push({
        id: displayId.toString(),
        series_id: isSeries ? (seriesIdFromCatalog || entry.mediaId) : undefined,
        season_id: isSeries ? (entry as any).seasonId || undefined : undefined,

        title: isSeries
          ? `${entry.title}${entry.episodeTitle ? ' – ' + entry.episodeTitle : ''}`
          : entry.title,
        name: isSeries
          ? `${entry.name || entry.title}${entry.episodeTitle ? ' – ' + entry.episodeTitle : ''}`
          : entry.name || entry.title,
        // Pure series name, kept separate from the composite "Series –
        // Episode" display string above — playContinueWatching uses this
        // (not .title/.name) when it re-derives currentSeriesItem, so a
        // second play from this Continue Watching card doesn't save the
        // already-composed display string as if it were the series' own
        // name, which would double the episode-quality suffix on every
        // subsequent resume (title → "Series – Quality – Quality" → …).
        series_name: isSeries ? entry.title : undefined,
        series_name_alt: isSeries ? (entry.name || entry.title) : undefined,

        screenshot_uri: entry.screenshot_uri,

        is_series: 0,
        is_season: 0,
        is_episode: isSeries ? 1 : 0,
        is_playable_movie: !isSeries,
        is_continue_watching: true,
        resumeTime: Number(record.progress) || Number(entry.currentTime) || 0,
        cmd: entry.cmd,
        series_number: entry.series_number,
        progressPercent: entry.progressPercent,
        catalogId: entry.catalogId,

        playbackFileId: (entry as any).playbackFileId || entry.itemId || entry.mediaId,

        cw_content_type: entry.type,
        cw_category_id: (entry as any).categoryId || null,

        // The next episode of a show, chosen but not begun: `id` is the episode's, not a file's.
        cw_not_started: isSeries && isNotStarted(record),
        // The show is at a finished episode: the next one is looked up when the card opens.
        cw_ended: isSeries && isEnded(record),
        // The stored row behind the card (removing the card).
        cw_row_id: record.mediaId,
        cw_episode_title: isSeries ? entry.episodeTitle || '' : undefined,
        cw_episode_card_id: (entry as any).episodeCardId || entry.itemId || null,

        // The wide card (design-system.md): the title's backdrop from the server, and
        // "S1·Episode title · 23 min left" under the title.
        cw_backdrop: (record as any).backdrop_path || undefined,
        cw_show_title: entry.title,
        // "S1·Pilot · 23 min left", as on the TV app (DiscoverViewModel.toContinueEntry).
        cw_detail: [
          isSeries ? [entry.series_number != null ? `S${entry.series_number}` : undefined, entry.episodeTitle?.trim() ? entry.episodeTitle : undefined].filter(Boolean).join('·') : undefined,
          timeLeft(entry.duration - entry.currentTime),
        ].filter(Boolean).join(' · ') || undefined,
      } as any);
    } catch (err) {
      console.error(`Failed to parse CW entry for record`, record, err);
    }
  }
  return items;
}
