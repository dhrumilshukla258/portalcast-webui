/* eslint-disable @typescript-eslint/no-explicit-any */
import { nextEpisodeWindowSeconds } from '@/utils/videoQuality';
import { finishedRows, playingRows, type PlayingEpisode } from '@/utils/showProgress';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { toast } from 'react-toastify';
import { progressWriter } from '@/api/progress';
import { useEpisodeLookup, resolveAdjacentEpisode } from '@/context/video/useEpisodeLookup';
import { EPISODES } from '@/copy';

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
  /** The viewer said where to start (a Continue Watching card, a cast). */
  positionChosen: boolean;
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
  positionChosen,
}: UseProgressTrackingArgs) {
  const hasCompletedPlayback = useRef(false);
  // What is playing, for its progress: the file's id (a movie's own).
  const fileId = String(itemId || mediaId || '');
  const [showNextEpisodeButton, setShowNextEpisodeButton] = useState(false);
  const [pendingNextIndex, setPendingNextIndex] = useState<number | null>(null);

  const episodeLookup = useEpisodeLookup(episodes, item);

  useEffect(() => {
    resetRecoveryState();
    hasCompletedPlayback.current = false;
  }, [streamUrl, rawStreamUrl, resetRecoveryState]);

  useEffect(() => {
    if (contentType !== 'tv' && fileId) void progressWriter.start(fileId, positionChosen);
  }, [contentType, fileId, positionChosen]);

  /** The playing episode as its progress rows need it (utils/showProgress.ts); null for a movie. */
  const playingEpisode = useCallback((): PlayingEpisode | null => {
    if (contentType !== 'series' || !mediaId) return null;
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
    };
  }, [contentType, mediaId, fileId, seasonId, categoryId, seriesItem, item, episodes, rawStreamUrl]);

  const completePlayback = useCallback(() => {
    if (!mediaId || contentType === 'tv' || hasCompletedPlayback.current) return;
    hasCompletedPlayback.current = true;
    const dur = playerRef.current?.duration || 0;
    const now = Date.now();

    // The rule and its rows: utils/showProgress.ts; how they are stored: utils/progressWriter.ts.
    const ep = playingEpisode();
    if (ep) {
      const category = seriesItem?.category_id ? String(seriesItem.category_id) : '*';
      void progressWriter.finish(fileId, (known) => finishedRows(ep, dur, now, known), { seriesId: ep.seriesId, loaded: episodes ?? [], category });
    } else {
      void progressWriter.finish(fileId, () => [{ mediaId, progress: dur, completed: true, meta: { mediaId, itemId, type: contentType, timestamp: now } }]);
    }
  }, [contentType, mediaId, itemId, fileId, episodes, seriesItem, playerRef, playingEpisode]);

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

    lastSavedRef.current = { mediaId, time: player.currentTime };
    const ep = playingEpisode();
    if (ep) {
      const titled = { ...ep, title: ep.title || resolvedTitle };
      const { currentTime, duration } = player;
      progressWriter.save(fileId, currentTime, (known) => playingRows(titled, currentTime, duration, Date.now(), known));
      return;
    }

    // A movie: one row, under its file's id. `catalogId` is ContentMeta's own ("movie_123"), kept from
    // where it was opened: the file's id finds nothing there ("Because You Watched").
    const { currentTime, duration } = player;
    const meta = {
      id: mediaId,
      playbackFileId: mediaId,
      mediaId,
      itemId,
      seasonId,
      categoryId,
      type: contentType,
      title: resolvedTitle,
      currentTime,
      duration,
      progressPercent: Math.round((currentTime / duration) * 100),
      timestamp: Date.now(),
      name: resolvedTitle,
      episodeTitle: item?.name || item?.title || '',
      screenshot_uri: item?.screenshot_uri || '',
      is_series: 0,
      cmd: item?.cmd || rawStreamUrl || '',
      series_number: item?.series_number,
      catalogId: item?.catalogId,
    };
    progressWriter.save(fileId, currentTime, () => [{ mediaId, progress: currentTime, completed: false, meta }]);
  }, [
    contentType,
    mediaId,
    itemId,
    fileId,
    seasonId,
    categoryId,
    seriesItem,
    item,
    rawStreamUrl,
    playerRef,
    playingEpisode,
  ]);

  const handleEnded = useCallback(() => {
    completePlayback();

    if (episodes && episodes.length > 0 && item && onEpisodeSelect) {
      const { episode: nextEp, stepIndex } = resolveAdjacentEpisode(episodeLookup, episodes, 1);
      if (nextEp) {
        toast.info(EPISODES.playingNext(nextEp.name || nextEp.title || ''));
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
        if (showNextEpisodeButton) completePlayback();
        else saveProgress();
        toast.info(EPISODES.playingNext(nextEp.name || nextEp.title || ''));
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
        toast.info(EPISODES.playingPrevious(prevEp.name || prevEp.title || ''));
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
    // pagehide: the last thing a page is told, on phones and TVs too.
    const handleClosing = () => {
      saveProgressRef.current();
      progressWriter.flush();
    };
    window.addEventListener('pagehide', handleClosing);
    return () => {
      clearInterval(interval);
      window.removeEventListener('pagehide', handleClosing);
      saveProgressRef.current();
      progressWriter.stop();
    };
  }, [contentType]);

  // Autoplay next page of episodes once they finish loading (triggered by the
  // onLoadMoreEpisodes calls above).
  useEffect(() => {
    if (pendingNextIndex !== null && episodes && pendingNextIndex < episodes.length) {
      const nextEp = episodes[pendingNextIndex];
      setPendingNextIndex(null);
      if (nextEp && onEpisodeSelect) {
        toast.info(EPISODES.playingNext(nextEp.name || nextEp.title || ''));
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
