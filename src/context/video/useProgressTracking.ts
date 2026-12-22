/* eslint-disable @typescript-eslint/no-explicit-any */
import { nextEpisodeWindowSeconds } from '@/utils/videoQuality';
import { episodeStates, findNextEpisode, finishedFileRow, playingRows, showRowAfter, type PlayingEpisode, type ProgressWrite } from '@/utils/showProgress';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { toast } from 'react-toastify';
import { getUserProgress, saveUserProgress } from '@/api/endpoints/user';
import { getSeasonEpisodes, getSeries } from '@/api/endpoints/series';
import { useEpisodeLookup, resolveAdjacentEpisode } from '@/context/video/useEpisodeLookup';

const writeRow = (row: ProgressWrite) => saveUserProgress(row.mediaId, row.progress, row.completed, row.meta);

interface UseProgressTrackingArgs {
  playerRef: RefObject<any>;
  contentType: 'movie' | 'series' | 'tv';
  mediaId?: string | null;
  itemId?: string | null;
  seasonId?: string | null;
  categoryId?: string | null;
  item?: any;
  seriesItem?: any;
  rawStreamUrl?: string | null;
  episodes?: any[];
  onEpisodeSelect?: (item: any) => void;
  onLoadMoreEpisodes?: () => Promise<void>;
  streamUrl?: string | null;
  resetRecoveryState: () => void;
}

export function useProgressTracking({
  playerRef,
  contentType,
  mediaId,
  itemId,
  seasonId,
  categoryId,
  item,
  seriesItem,
  rawStreamUrl,
  episodes,
  onEpisodeSelect,
  onLoadMoreEpisodes,
  streamUrl,
  resetRecoveryState,
}: UseProgressTrackingArgs) {
  const hasCompletedPlayback = useRef(false);
  const [showNextEpisodeButton, setShowNextEpisodeButton] = useState(false);
  const [pendingNextIndex, setPendingNextIndex] = useState<number | null>(null);

  const episodeLookup = useEpisodeLookup(episodes, item);

  useEffect(() => {
    resetRecoveryState();
    hasCompletedPlayback.current = false;
  }, [streamUrl, rawStreamUrl, resetRecoveryState]);

  // Files finished before (or in this session): their Watched mark stays while they play again.
  const watchedRef = useRef(new Map<string, boolean>());
  useEffect(() => {
    if (contentType !== 'series' || !itemId) return;
    const file = String(itemId);
    getUserProgress()
      .then((rows) => {
        if (episodeStates(rows).get(file)?.watched) watchedRef.current.set(file, true);
      })
      .catch(() => {});
  }, [contentType, itemId]);

  /** The playing episode as its progress rows need it (utils/showProgress.ts); null for a movie. */
  const playingEpisode = useCallback((): PlayingEpisode | null => {
    if (contentType !== 'series' || !mediaId) return null;
    const fileId = String(itemId || mediaId);
    const episodeId = String(item?._episodeCardId || fileId);
    const listed = episodes?.find((ep: any) => String(ep.id) === episodeId);
    return {
      seriesId: String(mediaId),
      fileId,
      episodeId,
      // Series pages load a season without navigating to it, so the episode knows its season best.
      seasonId: item?.season_id ?? listed?.season_id ?? seasonId,
      categoryId,
      catalogId: seriesItem?.catalogId || item?.catalogId,
      title: seriesItem?.name || seriesItem?.title || '',
      // The list's title: the item is a file ("1080p"), or a card with the show's name in it.
      episodeTitle: listed?.title || listed?.name || item?.cw_episode_title || item?.name || item?.title || '',
      image: seriesItem?.screenshot_uri || item?.screenshot_uri || '',
      cmd: item?.cmd || rawStreamUrl || '',
      seriesNumber: item?.series_number,
      watched: watchedRef.current.get(fileId),
    };
  }, [contentType, mediaId, itemId, seasonId, categoryId, seriesItem, item, episodes, rawStreamUrl]);

  const completePlayback = useCallback(async () => {
    if (!mediaId || contentType === 'tv' || hasCompletedPlayback.current) return;
    hasCompletedPlayback.current = true;
    const dur = playerRef.current?.duration || 0;
    const now = Date.now();

    const ep = playingEpisode();
    if (!ep) {
      await saveUserProgress(mediaId, dur, true, { mediaId, itemId, type: contentType, timestamp: now }).catch(() => {});
      return;
    }
    // The rule and its rows: utils/showProgress.ts.
    watchedRef.current.set(ep.fileId, true);
    const states = await getUserProgress().then(episodeStates, () => null);
    const fileRow = finishedFileRow(ep, dur, now);
    if (fileRow) await writeRow(fileRow).catch(() => {});
    const category = seriesItem?.category_id ? String(seriesItem.category_id) : '*';
    const next = await findNextEpisode({
      episodeId: ep.episodeId,
      seasonId: String(ep.seasonId ?? ''),
      loaded: episodes ?? [],
      watched: (id) => !!states?.get(id)?.watched,
      seasons: async () => (await getSeries({ movieId: ep.seriesId, category })).data || [],
      episodes: (season) => getSeasonEpisodes(ep.seriesId, season, category),
    });
    const showRow = showRowAfter(ep, dur, next, Date.now());
    if (showRow) await writeRow(showRow).catch(() => {});
  }, [contentType, mediaId, itemId, episodes, seriesItem, playerRef, playingEpisode]);

  const handleTimeUpdate = useCallback(() => {
    // Live TV has neither a saved position to restore nor an episode end to track.
    if (contentType === 'tv') return;
    const player = playerRef.current;
    if (!player) return;

    const time = player.currentTime;
    const dur = player.duration;

    // Last 5% of the episode, 30–90 s (was a flat 5 min: a quarter of a sitcom).
    if (dur > 0 && contentType === 'series' && (dur - time <= nextEpisodeWindowSeconds(dur))) {
      setShowNextEpisodeButton((prev) => (prev ? prev : true));
    } else {
      setShowNextEpisodeButton((prev) => (prev ? false : prev));
    }

    if (dur > 0 && time / dur >= 0.9 && mediaId) {
      completePlayback();
    }
  }, [contentType, mediaId, completePlayback, playerRef]);

  const lastSavedRef = useRef<{ mediaId: string; time: number } | null>(null);
  const saveProgress = useCallback(() => {
    if (contentType === 'tv') return;
    const player = playerRef.current;
    if (
      !player ||
      !mediaId ||
      !player.duration ||
      player.duration <= 0 ||
      player.currentTime <= 2
    )
      return;

    if (player.currentTime / player.duration >= 0.9) return;
    // Paused (or barely moved since the last save of this title): nothing new to send.
    const last = lastSavedRef.current;
    if (last && last.mediaId === mediaId && Math.abs(player.currentTime - last.time) < 5) return;

    // Rewound after its end and playing on: it can be finished once more.
    hasCompletedPlayback.current = false;

    const resolvedTitle =
      seriesItem?.name || seriesItem?.title || item?.name || item?.title || '';
    // Item/series metadata can still be mid-fetch on the very first tick after
    // playback starts (autoplay can beat the metadata request) — skip saving
    // rather than persist a blank title, which renders as a bare "??" in the
    // Continue Watching row (see MediaCard's initials fallback). A later tick
    // with the real title will upsert over any earlier save for this mediaId.
    if (!resolvedTitle) return;

    const ep = playingEpisode();
    if (ep) {
      lastSavedRef.current = { mediaId, time: player.currentTime };
      for (const row of playingRows({ ...ep, title: ep.title || resolvedTitle }, player.currentTime, player.duration, Date.now())) {
        writeRow(row).catch((err) => console.error('Failed to save progress to DB:', err));
      }
      return;
    }

    const targetKeyId = itemId && itemId !== mediaId ? itemId : mediaId;
    // ContentMeta's own id ("movie_{id}"/"series_{id}") for this title, when
    // known — preserved through openDiscoverItem (App.tsx) specifically so
    // recommendations can look this exact title back up in ContentMeta later.
    // mediaId/itemId are playback-file ids (the portal's own resolved file
    // id), which for Discover-opened titles are NOT valid ContentMeta lookup
    // keys — that mismatch was silently breaking "Because You Watched X"
    // (basedOnTitle came back null since the lookup found nothing).
    const catalogId = seriesItem?.catalogId || item?.catalogId || undefined;
    const progressData = {
      id: targetKeyId,
      playbackFileId: itemId || mediaId,
      mediaId,
      itemId,
      seasonId,
      categoryId,
      type: contentType,
      title: resolvedTitle,
      currentTime: player.currentTime,
      duration: player.duration,
      progressPercent: Math.round((player.currentTime / player.duration) * 100),
      timestamp: Date.now(),
      name: resolvedTitle,
      episodeTitle: item?.name || item?.title || '',
      screenshot_uri: seriesItem?.screenshot_uri || item?.screenshot_uri || '',
      is_series: seriesItem ? 1 : 0,
      cmd: item?.cmd || rawStreamUrl || '',
      series_number: item?.series_number,
      catalogId,
    };
    lastSavedRef.current = { mediaId, time: player.currentTime };
    saveUserProgress(targetKeyId, player.currentTime, false, progressData).catch((err) => {
      console.error('Failed to save progress to DB:', err);
    });
    if (targetKeyId !== mediaId) {
      saveUserProgress(mediaId, player.currentTime, false, progressData).catch(() => {});
    }
  }, [
    contentType,
    mediaId,
    itemId,
    seasonId,
    categoryId,
    seriesItem,
    item?.name,
    item?.title,
    item?.screenshot_uri,
    item?.cmd,
    item?.series_number,
    rawStreamUrl,
    playerRef,
    playingEpisode,
  ]);

  const handleEnded = useCallback(() => {
    completePlayback();

    if (episodes && episodes.length > 0 && item && onEpisodeSelect) {
      const { episode: nextEp, stepIndex } = resolveAdjacentEpisode(episodeLookup, episodes, 1);
      if (nextEp) {
        toast.info(`Playing Next Episode: ${nextEp.name || nextEp.title}`);
        onEpisodeSelect(nextEp);
      } else if (stepIndex === episodes.length && onLoadMoreEpisodes) {
        toast.info('Loading next episodes...');
        setPendingNextIndex(stepIndex);
        onLoadMoreEpisodes().catch((err) => {
          console.error('Failed to load more episodes:', err);
          setPendingNextIndex(null);
        });
      }
    }
  }, [episodes, item, onEpisodeSelect, onLoadMoreEpisodes, completePlayback, episodeLookup]);

  const playNextEpisode = useCallback(async () => {
    if (episodes && episodes.length > 0 && item && onEpisodeSelect) {
      const { episode: nextEp, stepIndex } = resolveAdjacentEpisode(episodeLookup, episodes, 1);
      if (nextEp) {
        // Only the end counts as watched; skipping on earlier keeps the place in this one.
        if (showNextEpisodeButton) void completePlayback();
        else saveProgress();
        toast.info(`Playing Next Episode: ${nextEp.name || nextEp.title}`);
        onEpisodeSelect(nextEp);
      } else if (stepIndex === episodes.length && onLoadMoreEpisodes) {
        toast.info('Loading next episodes...');
        setPendingNextIndex(stepIndex);
        onLoadMoreEpisodes().catch((err) => {
          console.error('Failed to load more episodes:', err);
          setPendingNextIndex(null);
        });
      }
    }
  }, [episodes, item, onEpisodeSelect, onLoadMoreEpisodes, completePlayback, saveProgress, showNextEpisodeButton, episodeLookup]);

  const playPrevEpisode = useCallback(() => {
    if (episodes && episodes.length > 0 && item && onEpisodeSelect) {
      const { episode: prevEp } = resolveAdjacentEpisode(episodeLookup, episodes, -1);
      if (prevEp) {
        saveProgress();
        toast.info(`Playing Previous Episode: ${prevEp.name || prevEp.title}`);
        onEpisodeSelect(prevEp);
      }
    }
  }, [episodes, item, onEpisodeSelect, saveProgress, episodeLookup]);

  const saveProgressRef = useRef(saveProgress);
  useEffect(() => {
    saveProgressRef.current = saveProgress;
  }, [saveProgress]);

  useEffect(() => {
    if (contentType === 'tv') return;
    const interval = setInterval(() => {
      saveProgressRef.current();
    }, 30000);
    const handleUnload = () => {
      saveProgressRef.current();
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      clearInterval(interval);
      window.removeEventListener('beforeunload', handleUnload);
      saveProgressRef.current();
    };
  }, [contentType]);

  // Autoplay next page of episodes once they finish loading (triggered by the
  // onLoadMoreEpisodes calls above).
  useEffect(() => {
    if (pendingNextIndex !== null && episodes && pendingNextIndex < episodes.length) {
      const nextEp = episodes[pendingNextIndex];
      setPendingNextIndex(null);
      if (nextEp && onEpisodeSelect) {
        toast.info(`Playing Next Episode: ${nextEp.name || nextEp.title}`);
        onEpisodeSelect(nextEp);
      }
    }
  }, [episodes, pendingNextIndex, onEpisodeSelect]);

  return {
    showNextEpisodeButton,
    setShowNextEpisodeButton,
    saveProgress,
    handleTimeUpdate,
    completePlayback,
    handleEnded,
    playNextEpisode,
    playPrevEpisode,
  };
}
