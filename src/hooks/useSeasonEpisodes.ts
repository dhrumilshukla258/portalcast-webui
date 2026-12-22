import { useEffect, useMemo, useRef, useState } from 'react';
import { useAnswersUpdated } from '@/hooks/useAnswersUpdated';
import { getSeries } from '@/api/endpoints/series';
import { findResumeEpisode } from '@/utils/resumeEpisode';
import { continueRowOf, episodeStates, isEnded } from '@/utils/showProgress';
import { progressWriter } from '@/api/progress';
import { seasonMatches } from '@/utils/seasonIds';
import { inEpisodeOrder } from '@/utils/episodeInfo';
import { loadSeason, MAX_EPISODE_PAGES } from '@/utils/seasonPages';
import type { MediaItem } from '@/types';
import type { ProgressRecord } from '@/api/types/user';

/** The season's episode count from a page answer; the server sends it as a string ("22"). */
const totalOf = (res: { total_items?: unknown }): number | null => {
  const n = Number(res.total_items);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * A series page's seasons and episodes (the web page and the TV apps' page share it): the season
 * being watched is chosen first (else the first), its episodes load a page at a time, and the
 * episode being resumed is found (loading further pages, bounded) so the page can open on it.
 */
export function useSeasonEpisodes(seriesItem: MediaItem, seasons: MediaItem[], progressRecords: ProgressRecord[]) {
  const [selectedSeasonId, setSelectedSeasonId] = useState<string | null>(null);
  const [episodes, setEpisodes] = useState<MediaItem[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [loadingMoreEpisodes, setLoadingMoreEpisodes] = useState(false);
  const [episodePage, setEpisodePage] = useState(1);
  const [hasMoreEpisodes, setHasMoreEpisodes] = useState(false);
  // A stored copy of the episodes was shown and the server's differs: load them again.
  const episodesUpdated = useAnswersUpdated('/v2/series');
  const episodesUpdatedRef = useRef(0);

  // The show's progress row: the episode the viewer is in the middle of, or the next one.
  const storedRow = useMemo(() => continueRowOf(progressRecords, seriesItem.id), [progressRecords, seriesItem.id]);
  // The row is at a finished episode (the next one could not be looked up then): looked up below.
  const [looked, setLooked] = useState<{ from: ProgressRecord; row: ProgressRecord | null } | null>(null);
  const currentRow = looked && looked.from === storedRow ? looked.row : storedRow;
  const continueRecord = currentRow && !isEnded(currentRow) ? currentRow : null;

  // Open on the season being watched (else the first), rather than requiring a click
  // before any episodes show — the same as the TV app.
  useEffect(() => {
    if (selectedSeasonId || seasons.length === 0) return;
    const watching = currentRow?.meta?.seasonId;
    const match = watching ? seasons.find((s) => String(s.id) === String(watching)) ?? seasons.find((s) => seasonMatches(s.id, watching)) : undefined;
    setSelectedSeasonId((match ?? seasons[0]).id);
  }, [seasons, selectedSeasonId, currentRow]);

  const category = seriesItem.category_id ? String(seriesItem.category_id) : '*';

  // A season of up to MAX_EPISODE_PAGES pages loads whole (utils/seasonPages.ts); a longer one
  // shows its first page and loads more on demand (loadMore). Episodes are always in episode order.
  useEffect(() => {
    if (!selectedSeasonId) return;
    let cancelled = false;
    // A refresh (episodesUpdated) keeps the list on screen; a new season shows loading.
    const refreshing = episodesUpdatedRef.current !== episodesUpdated;
    episodesUpdatedRef.current = episodesUpdated;
    if (!refreshing) setLoadingEpisodes(true);
    listTurn.current += 1;
    loadingMoreRef.current = false;
    setLoadingMoreEpisodes(false);
    loadSeason(
      (page) => getSeries({ movieId: seriesItem.id, seasonId: selectedSeasonId, page, pageAtaTime: 1, category })
        .then((res) => ({ episodes: res.data || [], total: totalOf(res) })),
      { stopped: () => cancelled },
    )
      .then(({ episodes: pageData, pages, total }) => {
        if (cancelled) return;
        const whole = total !== null && pageData.length >= total;
        // Fetched here, not through the app's navigation, so context.seasonId is never set:
        // startPlayback reads the season from the episode itself.
        const withSeason = inEpisodeOrder(pageData).map((ep) => ({ ...ep, season_id: selectedSeasonId }));
        setEpisodes(withSeason);
        setEpisodePage(pages);
        setHasMoreEpisodes(pageData.length > 0 && !whole);
      })
      .catch(() => {
        // A failed refresh keeps the list on screen.
        if (!cancelled && !refreshing) {
          setEpisodes([]);
          setHasMoreEpisodes(false);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingEpisodes(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSeasonId, seriesItem.id, episodesUpdated]);

  const lookedUpRef = useRef<ProgressRecord | null>(null);
  useEffect(() => {
    if (!storedRow || !isEnded(storedRow) || lookedUpRef.current === storedRow || loadingEpisodes || episodes.length === 0) return;
    lookedUpRef.current = storedRow;
    const inSeason = seasonMatches(selectedSeasonId, storedRow.meta.seasonId);
    void progressWriter.lookUpNext(String(seriesItem.id), inSeason ? episodes : [], category).then((next) => {
      if (next.state === 'unknown') return;
      const row = next.state === 'next' ? next.row : null;
      setLooked({ from: storedRow, row });
      const season = row && seasons.find((s) => seasonMatches(s.id, row.meta.seasonId));
      // On to its season, unless the viewer picked another one meanwhile.
      if (season) setSelectedSeasonId((now) => (now === selectedSeasonId ? season.id : now));
    });
  }, [storedRow, loadingEpisodes, episodes, selectedSeasonId, seriesItem.id, seasons, category]);

  // Guards against a second request while one is in flight.
  const loadingMoreRef = useRef(false);
  // Another season was picked, or this one loads again: a page still on its way is not for the new list.
  const listTurn = useRef(0);
  const loadMore = useRef(async () => {});
  loadMore.current = async () => {
    if (loadingMoreRef.current || !hasMoreEpisodes || !selectedSeasonId) return;
    loadingMoreRef.current = true;
    setLoadingMoreEpisodes(true);
    const mine = listTurn.current;
    const nextPage = episodePage + 1;
    try {
      const res = await getSeries({ movieId: seriesItem.id, seasonId: selectedSeasonId, page: nextPage, pageAtaTime: 1, category });
      if (mine !== listTurn.current) return;
      const pageData = res.data || [];
      const withSeason = pageData.map((ep) => ({ ...ep, season_id: selectedSeasonId }));
      setEpisodes((prev) => inEpisodeOrder([...prev, ...withSeason]));
      setEpisodePage(nextPage);
      const total = totalOf(res);
      const newTotalLoaded = episodes.length + withSeason.length;
      setHasMoreEpisodes(pageData.length > 0 && (total === null || newTotalLoaded < total));
    } catch {
      if (mine === listTurn.current) setHasMoreEpisodes(false);
    } finally {
      if (mine === listTurn.current) {
        loadingMoreRef.current = false;
        setLoadingMoreEpisodes(false);
      }
    }
  };

  const stateByEpisode = useMemo(() => episodeStates(progressRecords), [progressRecords]);

  // The episode being resumed, once its page is loaded. Portals list newest first, so it is
  // often not on page 1: keep loading pages (bounded) until it shows up.
  const resumeEpisode = useMemo(
    // A row without a season (older web apps) is looked for in the season on screen.
    () => (continueRecord && (!continueRecord.meta?.seasonId || seasonMatches(selectedSeasonId, continueRecord.meta.seasonId)) ? findResumeEpisode(continueRecord, episodes) : null),
    [continueRecord, episodes, selectedSeasonId],
  );
  useEffect(() => {
    const wantsMore = continueRecord && !resumeEpisode && hasMoreEpisodes && !loadingEpisodes && !loadingMoreEpisodes &&
      seasonMatches(selectedSeasonId, continueRecord.meta?.seasonId) && episodePage < MAX_EPISODE_PAGES;
    if (wantsMore) void loadMore.current();
  }, [continueRecord, resumeEpisode, hasMoreEpisodes, loadingEpisodes, loadingMoreEpisodes, selectedSeasonId, episodePage]);

  return {
    selectedSeasonId,
    setSelectedSeasonId,
    episodes,
    loadingEpisodes,
    loadingMoreEpisodes,
    hasMoreEpisodes,
    loadMore: () => loadMore.current(),
    continueRecord,
    resumeEpisode,
    stateByEpisode,
  };
}
