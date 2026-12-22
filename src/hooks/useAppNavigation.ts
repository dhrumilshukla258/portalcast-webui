/* eslint-disable @typescript-eslint/no-explicit-any */

import { useState, useCallback, useRef, useEffect } from 'react';
import { toast } from 'react-toastify';
import { useAuth } from '@/context/AuthContext';
import { getMedia } from '@/api/endpoints/movies';
import { getMovieUrl } from '@/api/endpoints/movies';
import { getSeasonPage } from '@/api/endpoints/series';
import { getUserProgress } from '@/api/endpoints/user';
import { URL_PATHS } from '@/api/config';
import type { MediaItem, ContextType } from '@/types';
import { initialContext } from './useMediaLibrary';
import { resolveStreamUrl } from './resolveStreamUrl';
import { useNavigationHistory } from './useNavigationHistory';
import { warmVideoPlayer } from '@/utils/loadVideoPlayer';
import { continueItemsOf } from '@/utils/continueItems';
import { progressWriter } from '@/api/progress';
import { CONTINUE } from '@/copy';
import { channelList } from '@/utils/channelList';
import { loadSeason } from '@/utils/seasonPages';
import { createPlayLink, withTimes } from '@/utils/playLink';

// Next/previous channel tunes this long after the last press (a held key skips the ones between).
// Each channel that settles opens a stream on the provider, so flipping at a normal pace must not
// open every channel on the way. The Android TV app waits as long.
const CHANNEL_SETTLE_MS = 800;

/** A season's episodes, each saying its season and show: "next episode" starts from these alone. */
const withSeason = (episodes: MediaItem[], seriesId: string, seasonId: string): MediaItem[] =>
  episodes.map((ep) => ({ ...ep, series_id: ep.series_id || seriesId, season_id: ep.season_id || seasonId }));

/** A channel's link (`cmd` is a full /live.m3u8?t=<token>... of our server) as an address to play. */
const channelAddress = (cmd: string): string =>
  cmd.startsWith('/') && URL_PATHS.HOST !== '/' ? `${URL_PATHS.HOST}${cmd}` : cmd;

function getResumeTime(): number | undefined {
  return undefined;
}

export function useAppNavigation(
  context: ContextType,
  items: MediaItem[],
  contentType: 'movie' | 'series' | 'tv',
  totalItemsCount: number,
  fetchData: (
    context: ContextType,
    typeOverride?: 'movie' | 'series' | 'tv'
  ) => void,
  isPortal: boolean,
  addToRecentChannels: (item: MediaItem) => void,
  setItems: React.Dispatch<React.SetStateAction<MediaItem[]>>,
  setContext: React.Dispatch<React.SetStateAction<ContextType>>,
  setTotalItemsCount: React.Dispatch<React.SetStateAction<number>>,
  isRestoringFromHistory: React.MutableRefObject<boolean>,
  detailItem: MediaItem | null,
  onOpenDetail?: (item: MediaItem | null) => void,
  setCwRefreshKey?: React.Dispatch<React.SetStateAction<number>>,
  showDiscover: boolean = false,
  onSetShowDiscover?: (value: boolean) => void,
  variantPickerItem: MediaItem | null = null,
  variantPickerOptions: MediaItem[] = [],
  onSetVariantPicker?: (item: MediaItem | null, options: MediaItem[]) => void,
  onSetContentType?: (type: 'movie' | 'series' | 'tv') => void
) {
  const { changePreferences } = useAuth();

  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  // What is playing, which is not always the open library tab: Home, Continue Watching,
  // Search, Sports, My List and casting can start a title or a channel from any tab.
  const [playbackType, setPlaybackType] = useState<ContextType['contentType']>('movie');
  const [rawStreamUrl, setRawStreamUrl] = useState<string | null>(null);
  const [currentItem, setCurrentItem] = useState<MediaItem | null>(null);
  const [currentSeriesItem, setCurrentSeriesItem] = useState<MediaItem | null>(
    null
  );
  const [resumePlaybackState, setResumePlaybackState] = useState<
    { currentTime: number } | undefined
  >(undefined);
  const [previewChannel, setPreviewChannel] = useState<MediaItem | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);

  // Dedicated episode list for "Next/Prev Episode" — NOT the shared `items`
  // grid state. `episodes={items}` used to be reactive to `items`, but
  // `items` is also mutated by completely unrelated fetchData() calls (e.g.
  // anything that loads a season list for the same series) that can fire
  // after playback starts and silently overwrite it with the wrong data —
  // confirmed via real reproduction: even a direct Series → Episode click
  // ended up with a 1-item "seasons" list instead of the season's episodes.
  // Fetched directly here (bypassing fetchData/items entirely) and frozen
  // for the duration of this playback session, so nothing else can clobber it.
  const [episodeSnapshot, setEpisodeSnapshot] = useState<
    MediaItem[] | undefined
  >(undefined);

  useEffect(() => {
    if (!streamUrl) setEpisodeSnapshot(undefined);
  }, [streamUrl]);

  const channelChangeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A pending channel change is dropped when the player closes or something else starts.
  useEffect(() => () => {
    if (channelChangeTimer.current) clearTimeout(channelChangeTimer.current);
    channelChangeTimer.current = null;
  }, [streamUrl]);

  /** Counts what the viewer chose or left: an answer still on its way for an earlier choice gives way. */
  const choice = useRef(0);
  /** A new choice; the answer says whether it is still the newest. */
  const startChoice = useCallback(() => {
    const mine = (choice.current += 1);
    return () => choice.current === mine;
  }, []);

  const {
    history,
    setHistory,
    resetHistory,
    isFromContinueWatching,
    pushFrame,
    handleBack,
    backTargets,
  } = useNavigationHistory({
    context,
    items,
    focusedIndex,
    currentSeriesItem,
    totalItemsCount,
    detailItem,
    showDiscover,
    variantPickerItem,
    variantPickerOptions,
    streamUrl,
    contentType,
    setFocusedIndex,
    setCurrentSeriesItem,
    setContext,
    setTotalItemsCount,
    setItems,
    isRestoringFromHistory,
    onOpenDetail,
    onSetShowDiscover,
    onSetVariantPicker,
    onSetContentType,
    fetchData,
    setStreamUrl,
    setRawStreamUrl,
    setCurrentItem,
    setResumePlaybackState,
    setCwRefreshKey,
    onMove: startChoice,
  });

  // The playing link, asked for anew when the server refuses it (it dies when the server restarts).
  const [playLink] = useState(createPlayLink);
  const playing = useRef<string | null>(null);
  playing.current = streamUrl;

  const openPlayer = useCallback(
    // askAgain: the same thing's link once more (playLink.ts).
    (type: ContextType['contentType'], item: MediaItem, raw: string, proxied: string, askAgain: (refused: string) => Promise<string | undefined>, resumeTime?: number) => {
      playLink.begin(askAgain);
      setPlaybackType(type);
      setCurrentItem(item);
      setRawStreamUrl(raw);
      setStreamUrl(proxied);
      setResumePlaybackState(
        resumeTime !== undefined ? { currentTime: resumeTime } : undefined
      );
    },
    [playLink]
  );

  /** The player's link was refused: plays on with a new one, a film from `position`. False: there is none. */
  const renewLink = useCallback(async (position?: number): Promise<boolean | 'away'> => {
    const refused = playing.current;
    if (!refused) return true;
    const renewed = await playLink.renew(refused);
    // Closed, or something else plays: nothing to say about this one.
    if (renewed === 'over' || playing.current !== refused) return true;
    // Next or previous channel was pressed: that one starts in a moment.
    if (channelChangeTimer.current) return true;
    if (renewed === 'refused') return false;
    if (renewed === 'away') return 'away';
    if (position && position > 2) setResumePlaybackState({ currentTime: position });
    setRawStreamUrl(renewed.url);
    setStreamUrl(renewed.url);
    return true;
  }, [playLink]);

  /** The season of the playing episode, for Next, Previous and the list in the player. */
  const loadEpisodes = useCallback((seriesId: string, seasonId: string, category: string, episodeId: unknown, isNewest: () => boolean) => {
    loadSeason((page) => getSeasonPage(seriesId, seasonId, page, category), { upTo: String(episodeId), stopped: () => !isNewest() })
      .then(({ episodes }) => { if (isNewest()) setEpisodeSnapshot(withSeason(episodes, seriesId, seasonId)); })
      .catch((e) => console.error('Failed to load episode list for Next/Prev Episode:', e));
  }, []);

  const playContinueWatching = useCallback(
    async (clicked: MediaItem) => {
      const isNewest = startChoice();
      let item = clicked;
      if ((item as any).cw_ended) {
        const next = await progressWriter.lookUpNext(String(item.series_id));
        if (!isNewest()) return;
        if (next.state !== 'next') {
          if (next.state === 'finished') toast.info(CONTINUE.allWatched);
          else toast.error(CONTINUE.nextNotFound);
          setCwRefreshKey?.((key) => key + 1);
          return;
        }
        item = continueItemsOf([next.row])[0] ?? item;
      }
      warmVideoPlayer();
      let savedResumeTime = item.resumeTime;
      try {
        const records = await getUserProgress();
        // A show's position is its card's; a movie's is the row under its id.
        const card = item.is_episode ? continueItemsOf(records).find((c) => String(c.id) === String(item.id)) : undefined;
        if (card) savedResumeTime = card.resumeTime;
        const record = item.is_episode ? undefined : records.find(r => String(r.mediaId) === String(item.id));
        if (record) {
          savedResumeTime = record.completed ? 0 : Number(record.progress) || Number(record.meta?.currentTime) || 0;
          if (record.meta?.playbackFileId)
            (item as any).playbackFileId = record.meta.playbackFileId;
        }
      } catch {
        /* ignore */
      }
      // A next episode may have been begun earlier: the player reads its file's own position.
      if ((item as any).cw_not_started) savedResumeTime = undefined;

      // The next episode, not started: its card has the episode's id, and its file (which the
      // progress is kept under) is looked up as the series page does.
      let episodeFile: MediaItem | undefined;
      if ((item as any).cw_not_started) {
        episodeFile = await getMedia({
          movieId: (item as any).series_id,
          seasonId: item.season_id,
          episodeId: item.id,
          category: '*',
        }).then((res) => res.data?.[0], () => undefined);
      }

      const playbackId =
        episodeFile?.id ||
        (item as any).playbackFileId ||
        (item as any).stream_id ||
        (item as any).episode_id ||
        (item as any).video_id ||
        item.id;
      const mainSeriesId =
        (item as any).series_id ||
        (item as any).show_id ||
        (item as any).movie_id ||
        item.id;
      const activeSeasonId =
        (item as any).season_id || (item as any).season || 1;

      const isEpisodeCWT =
        item.is_episode == 1 ||
        item.is_episode === true ||
        (item as any).season_id !== undefined ||
        (item as any).series_id !== undefined;

      // Done once the link is there: without one the page stays as it is.
      let openSeries = () => {};
      if (isEpisodeCWT && mainSeriesId) {
        // item.title/.name are the CW card's composite "Series – Episode"
        // display string (see ContinueWatching.tsx) — using them here as the
        // series' own name would feed that composite string back into
        // saveProgress()'s title resolution on this play, and the next time
        // this entry surfaces in Continue Watching it gets composed *again*,
        // doubling the episode-quality suffix. series_name/series_name_alt
        // carry the pre-composition series name instead; only CW items ever
        // set them, so falling back to item.title/.name below still covers
        // any other caller of playContinueWatching.
        const seriesObj = {
          ...item,
          id: mainSeriesId,
          is_series: 1,
          title: (item as any).series_name || item.title,
          name: (item as any).series_name_alt || item.name,
          category_id: item.category_id || (item as any).cw_category_id,
          // Same catalogId stamping as the direct series-click path — a
          // resumed-from-Continue-Watching series needs it too, not just a
          // freshly-clicked one, for "Because You Watched" to resolve.
          catalogId: item.catalogId || `series_${mainSeriesId}`,
        } as MediaItem;

        openSeries = () => {
          setCurrentSeriesItem(seriesObj);

          // Only the real previous page goes on the stack — no synthetic
          // Series/Season frame, since the user never actually visited one.
          const homeState = {
            context,
            items,
            focusedIndex,
            currentSeriesItem: null,
            totalItemsCount,
            detailItem,
            showDiscover,
            variantPickerItem,
            variantPickerOptions,
            contentType,
          };
          setHistory((prev) => [...prev, homeState]);
          isFromContinueWatching.current = true;

          // Fetched directly (not via fetchData/items) into the dedicated
          // episodeSnapshot so Next/Prev Episode has the real season list —
          // see episodeSnapshot's own comment for why this can't go through
          // the shared fetchData/items path (a background page context, not
          // pushed to history, still shares `items` with everything else the
          // app does, and something else calling fetchData afterward silently
          // overwrote it before this fix).
          const cwCategory = item.category_id ? String(item.category_id) : ((item as any).cw_category_id ? String((item as any).cw_category_id) : '*');
          loadEpisodes(String(mainSeriesId), String(activeSeasonId), cwCategory, (resumeItem as any)._episodeCardId, isNewest);
        };
      }

      const resumeItem = {
        ...item,
        id: episodeFile?.id || item.id,
        title: item.title || item.name,
        name: item.name || item.title,
        // Same catalogId stamping as the direct movie-click path and the
        // series branch above — a movie resumed from Continue Watching
        // (isEpisodeCWT false, so seriesObj/catalogId above never runs) was
        // the one remaining play path that left this unset, so its
        // "Because You Watched" title still came back blank.
        catalogId: item.catalogId || (isEpisodeCWT ? undefined : `movie_${item.id}`),
        // useEpisodeLookup matches episodes against `_episodeCardId`, not the
        // Continue Watching item's `cw_episode_card_id`. Without this, resuming
        // from Continue Watching always misses in the episode list lookup
        // (falls back to the CW item's own id), so autoplay/"next episode"
        // can't resolve an adjacent episode until the user manually picks one.
        _episodeCardId: (item as any)._episodeCardId || (item as any).cw_episode_card_id || item.id,
      } as MediaItem;

      const urlParams: Record<string, any> = { id: playbackId };
      if (item.series_number !== undefined) {
        urlParams.series = item.series_number;
      } else if (isEpisodeCWT) {
        urlParams.series = 1;
      }
      const streamTitle = item.title || item.name;
      if (streamTitle) urlParams.title = streamTitle;
      const streamCategory = item.genres_str || item.tv_genre_id || item.category_id;
      if (streamCategory) urlParams.category = String(streamCategory);
      // Which title it is, as the other play paths say: `id` can be a file of it.
      const titleId = isEpisodeCWT ? (item as any)._episodeCardId || (item as any).cw_episode_card_id : item.id;
      if (titleId) {
        urlParams.itemId = titleId;
        urlParams.itemType = isEpisodeCWT ? 'episode' : 'movie';
      }

      const askLink = async (): Promise<string> => {
        const linkData = (await getMovieUrl(urlParams)) as Record<string, any>;
        const freshCmd = linkData?.js?.cmd || linkData?.cmd;
        if (typeof freshCmd !== 'string')
          throw new Error('Fresh stream URL not found.');
        return freshCmd;
      };
      const link = await askLink().catch((error) => {
        if (isNewest()) throw error;
        return null;
      });
      if (link === null || !isNewest()) return;

      openSeries();
      openPlayer(isEpisodeCWT ? 'series' : 'movie', resumeItem, link, link, askLink, savedResumeTime);
    },
    [contentType, context, fetchData, focusedIndex, items, totalItemsCount, detailItem, showDiscover, variantPickerItem, variantPickerOptions, setHistory, isFromContinueWatching, openPlayer, setCwRefreshKey, startChoice, loadEpisodes]
  );

  /** A channel's link anew, with the catch-up times of the refused one. */
  const renewChannel = useCallback((id: unknown) => async (refused: string) => {
    const cmd = await channelList.renew(id, refused);
    return cmd ? withTimes(channelAddress(cmd), refused) : undefined;
  }, []);

  // A live channel, from whichever tab it was picked (Live TV, Search, Sports, My List).
  const playChannel = useCallback(
    (item: MediaItem, startTime?: number, endTime?: number) => {
      if (!item.cmd) {
        toast.error('Channel has no command to play.');
        return false;
      }
      const start = (channel: MediaItem) => {
        const live = channelAddress(channel.cmd || '');
        const url = startTime && endTime ? `${live}&start_time=${startTime}&end_time=${endTime}` : live;
        void changePreferences((now) => ({
          lastSelectedCategory: { ...(now.lastSelectedCategory || {}), lastPlayedTvChannelId: item.id.toString() },
        }));
        addToRecentChannels(item);
        openPlayer('tv', channel, url, url, renewChannel(item.id));
      };
      const isNewest = startChoice();
      // Search, Sports or an older page may hold a link from before the server's restart.
      if (channelList.isReady()) start(channelList.newest(item));
      else {
        warmVideoPlayer();
        void channelList.toPlay(item).then((channel) => { if (isNewest()) start(channel); });
      }
      return true;
    },
    [addToRecentChannels, openPlayer, changePreferences, renewChannel, startChoice]
  );

  // A title (episode or movie). Channels go through playChannel.
  const startPlayback = useCallback(
    // resumeAt: a movie starts there (another version of the one playing, from the same place).
    async (item: MediaItem, resumeAt?: number) => {
      warmVideoPlayer();
      const isNewest = startChoice();
      if (item.is_episode) {
        try {
          // Prefer the episode's own series/season ids over the ambient
          // navigation context — the series overview page's season tabs
          // fetch episodes directly (bypassing fetchData/context so tab
          // switches don't push history frames), so context.seasonId is
          // never populated there. Falling back to context keeps the old
          // season-page flow (which does set it) working unchanged.
          const res = await getMedia({
            movieId: item.series_id || context.movieId,
            seasonId: item.season_id || context.seasonId,
            episodeId: item.id,
            category: '*',
          });
          const episodeFiles = res.data;

          if (!episodeFiles?.length)
            throw new Error('No episode files returned.');

          const episodeFile = episodeFiles[0];
          const enrichedItem = {
            ...episodeFile,
            _episodeCardId: item.id,
            // The season it is in, for its progress rows.
            season_id: item.season_id || context.seasonId || undefined,
            series_number: item.series_number,
          };

          // episodeFile is a resolved file/quality variant (its name is often
          // just "Hindi / Excellent quality (1080)", not the episode title) —
          // build the display title from the real episode entry + series name.
          const seriesName = currentSeriesItem?.title || currentSeriesItem?.name;
          const episodeLabel =
            item.title || item.name || (item.episode_num ? `Episode ${item.episode_num}` : undefined);
          const displayTitle = [seriesName, episodeLabel].filter(Boolean).join(' - ') || undefined;
          const displayCategory = currentSeriesItem?.genres_str
            || currentSeriesItem?.category_id
            || item.genres_str
            || item.category_id;

          const askLink = () => resolveStreamUrl(
            episodeFile,
            item.series_number,
            { title: displayTitle, category: displayCategory ? String(displayCategory) : undefined },
            { itemId: item.id, itemType: 'episode' }
          );
          const { raw, proxied } = await askLink();
          if (!isNewest()) return;

          // Fetched directly (not via fetchData/items — see episodeSnapshot's
          // own comment above) so Next/Prev Episode has the real season list
          // regardless of whatever the shared browse grid state does after
          // playback starts.
          const seasonMovieId = item.series_id || context.movieId;
          const seasonId = item.season_id || context.seasonId;
          if (seasonMovieId && seasonId) {
            const category = currentSeriesItem?.category_id ? String(currentSeriesItem.category_id) : '*';
            loadEpisodes(String(seasonMovieId), String(seasonId), category, item.id, isNewest);
          }

          openPlayer('series', enrichedItem as any, raw, proxied, async () => (await askLink()).proxied, getResumeTime());
        } catch (err) {
          console.error(err);
          if (isNewest()) toast.error('Could not fetch stream URL.');
        }
        return;
      }

      const isInsideMovieCategory =
        contentType === 'movie' && context.category !== null;

      if (isInsideMovieCategory || item.is_playable_movie || item.type === 'movie') {
        try {
          // item.cmd already present means this item was already resolved to
          // a specific playable file — e.g. Discover's openDiscoverItem
          // already did a getMedia() lookup to build detailItem, and its .id
          // (item.id here) is that FILE's own id, not a catalog movieId. This
          // second getMedia lookup was re-querying the category-LISTING
          // endpoint with that file id, which was never a valid lookup key
          // there (confirmed via real traffic — it came back empty/wrong
          // regardless of which category was tried). resolveStreamUrl always
          // calls movie-link with the item's own id regardless (no item.cmd
          // shortcut, see its own top comment) — for an already-resolved
          // item that's exactly what's needed, so skip straight to it instead
          // of re-deriving the same file via a lookup that doesn't work for
          // file-level ids. Only bare listing-grid clicks (no cmd yet) still
          // need this lookup at all.
          let movieFile = item;
          if (!item.cmd) {
            const res = await getMedia({
              movieId: item.id,
              category: item.category_id ? String(item.category_id) : (context.category || '*'),
            });
            if (!res.data?.length) throw new Error('No movie files returned.');
            movieFile = res.data[0];
          }

          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { id, cmd, ...filteredItem } = item;
          // ContentMeta's own id for this title ("movie_{id}") — same
          // convention Discover's own click flow (App.tsx openDiscoverItem)
          // already stamps on, needed so "Because You Watched" can look this
          // title back up later (see VideoContext.tsx's saveProgress). Without
          // this, only Discover-originated plays carried a catalogId, so
          // whenever the most recently watched title was played from the
          // regular Movies grid instead, recommendations' title lookup missed
          // and fell back to a blank "Because You Watched".
          const finalMovieItem = { ...movieFile, ...filteredItem, catalogId: item.catalogId || `movie_${id}` };

          // movieFile is a resolved file/quality variant, same issue as the
          // episode case above — use the real movie item's title, not the
          // variant's own name (often just a quality/language descriptor).
          const movieTitle = item.title || item.name;
          const movieCategory = item.genres_str || item.category_id;
          // The catalog (list) id for broken-stream tracking: an already-
          // resolved item's own id is a FILE id, so prefer its catalogId.
          const listItemId = item.catalogId
            ? String(item.catalogId).replace(/^movie_/, '')
            : item.cmd
              ? undefined
              : item.id;
          const askLink = () => resolveStreamUrl(
            movieFile,
            undefined,
            {
              title: movieTitle,
              category: movieCategory ? String(movieCategory) : undefined,
            },
            { itemId: listItemId, itemType: 'movie' }
          );
          const { raw, proxied } = await askLink();
          if (!isNewest()) return;
          openPlayer('movie', finalMovieItem, raw, proxied, async () => (await askLink()).proxied, resumeAt ?? getResumeTime());
        } catch (err) {
          console.error(err);
          if (isNewest()) toast.error('Could not fetch stream details.');
        }
        return;
      }
    },
    [
      contentType,
      isPortal,
      openPlayer,
      context,
      currentSeriesItem,
      startChoice,
      loadEpisodes,
    ]
  );

  const handleItemClick = useCallback(
    async (item: MediaItem) => {
      if (channelChangeTimer.current) {
        clearTimeout(channelChangeTimer.current);
        channelChangeTimer.current = null;
      }
      setPreviewChannel(null);

      const displayTitle = item.title || item.name || '';

      if (item.is_continue_watching) {
        try {
          await playContinueWatching(item);
        } catch (err) {
          console.error(err);
          toast.error('Link expired or server busy.');
        }
        return;
      }

      // A channel in the Live TV list; the one already playing stays as it is.
      if (contentType === 'tv' && !item.is_episode && !item.is_playable_movie && !item.is_series && !item.is_season && item.type !== 'movie') {
        if (!(streamUrl && playbackType === 'tv' && currentItem?.id === item.id)) playChannel(item);
        return;
      }

      const isInsideMovieCategory =
        contentType === 'movie' && context.category !== null;

      if (item.is_series == 1) {
        pushFrame();
        // Same catalogId stamping as the movie branch above ("series_{id}",
        // Discover's own convention) — regular series browsing never set
        // this before, so a series watched from here (not Discover) never
        // resolved a title for "Because You Watched".
        setCurrentSeriesItem({ ...item, catalogId: item.catalogId || `series_${item.id}` });
        setResumePlaybackState(undefined);
        fetchData({
          ...initialContext,
          category: '*',
          movieId: item.id,
          parentTitle: displayTitle,
          contentType,
        });
        return;
      }

      if (!isInsideMovieCategory && contentType === 'movie') {
        pushFrame();
        fetchData({
          ...initialContext,
          category: item.id.toString(),
          parentTitle: displayTitle,
          contentType,
        });
        return;
      }

      if (item.is_season) {
        pushFrame();
        fetchData({
          ...initialContext,
          category: context.category,
          movieId: context.movieId,
          seasonId: item.id,
          parentTitle: displayTitle,
          contentType,
        });
        return;
      }

      const isPlayable =
        item.is_episode ||
        isInsideMovieCategory ||
        item.is_playable_movie ||
        item.type === 'movie';
      if (isPlayable) {
        // Episodes are selected from the expandable episode row inside the series page
        // (which already shows their details) — pressing Play there should go straight
        // to the player, not through a separate detail step.
        if (item.is_episode) {
          await startPlayback(item);
          return;
        }
        if (onOpenDetail && contentType !== 'tv') {
          const enrichedItem = {
            ...item,
            description: item.description || currentSeriesItem?.description,
            director: item.director || currentSeriesItem?.director,
            actors: item.actors || currentSeriesItem?.actors,
            year: item.year || currentSeriesItem?.year,
            rating_imdb: item.rating_imdb || currentSeriesItem?.rating_imdb,
            rating_best: item.rating_best || currentSeriesItem?.rating_best,
            rating_source: item.rating_source || currentSeriesItem?.rating_source,
            imdb_id: item.imdb_id || currentSeriesItem?.imdb_id,
            rt_rating: item.rt_rating || currentSeriesItem?.rt_rating,
            metascore: item.metascore || currentSeriesItem?.metascore,
            rating_kinopoisk:
              item.rating_kinopoisk || currentSeriesItem?.rating_kinopoisk,
            rating_mpaa: item.rating_mpaa || currentSeriesItem?.rating_mpaa,
            age: item.age || currentSeriesItem?.age,
            country: item.country || currentSeriesItem?.country,
            genres_str: item.genres_str || currentSeriesItem?.genres_str,
            screenshot_uri:
              item.screenshot_uri || currentSeriesItem?.screenshot_uri,
          };
          // Without a pushed frame here, opening the detail modal never
          // touched browser history — Back would skip right past it to
          // whatever the last *real* navigation was, and there was nothing
          // for Forward to ever restore.
          pushFrame();
          onOpenDetail(enrichedItem);
          return;
        }
        await startPlayback(item);
        return;
      }

      pushFrame();
      fetchData({
        ...initialContext,
        category: item.id,
        parentTitle: displayTitle,
        contentType,
      });
    },
    [
      contentType,
      context,
      currentItem,
      currentSeriesItem,
      playbackType,
      playChannel,
      fetchData,
      playContinueWatching,
      pushFrame,
      streamUrl,
      onOpenDetail,
      startPlayback,
    ]
  );

  const closePlayer = useCallback(() => {
    startChoice();
    if (channelChangeTimer.current) {
      clearTimeout(channelChangeTimer.current);
      channelChangeTimer.current = null;
      setPreviewChannel(null);
      return;
    }
    window.history.back();
  }, [startChoice]);

  const playCastedMedia = useCallback(
    (
      media: MediaItem,
      castStreamUrl?: string,
      castRawStreamUrl?: string,
      castContentType?: 'movie' | 'series' | 'tv'
    ) => {
      const type = castContentType ?? (media.is_episode || media.type === 'series' ? 'series'
        : media.is_playable_movie || media.type === 'movie' ? 'movie' : media.tv_genre_id != null ? 'tv' : 'movie');
      startChoice();
      playLink.begin(type === 'tv' ? renewChannel(media.id)
        : async () => (await resolveStreamUrl(media, media.series_number)).proxied);
      setPlaybackType(type);
      // Its place comes with the cast (useCastReceiver), not from what played before.
      setResumePlaybackState(undefined);
      setCurrentItem(media);
      // The cast's own link, never the one left from the last thing played here.
      setRawStreamUrl(castRawStreamUrl ?? castStreamUrl ?? null);
      if (castContentType) {
        setContext((prev) => ({ ...prev, contentType: castContentType }));
      }
      setStreamUrl(castStreamUrl ?? castRawStreamUrl ?? null);
    },
    [setContext, playLink, renewChannel, startChoice]
  );

  const debounceChannelChange = useCallback(
    (direction: 'next' | 'prev') => {
      const activeChannel = previewChannel || currentItem;
      if (!activeChannel) return;

      const currentIndex = items.findIndex((i) => i.id === activeChannel.id);
      if (currentIndex === -1) return;

      const newIndex =
        direction === 'next'
          ? Math.min(currentIndex + 1, items.length - 1)
          : Math.max(currentIndex - 1, 0);

      if (newIndex === currentIndex) return;

      // Only a real move restarts the wait (at the end of the list the pending change stands).
      if (channelChangeTimer.current) clearTimeout(channelChangeTimer.current);
      const nextChannel = items[newIndex];
      setPreviewChannel(nextChannel);

      channelChangeTimer.current = setTimeout(() => {
        handleItemClick(nextChannel);
        setPreviewChannel(null);
        channelChangeTimer.current = null;
      }, CHANNEL_SETTLE_MS);
    },
    [currentItem, handleItemClick, items, previewChannel]
  );

  const handleNextChannel = useCallback(
    () => debounceChannelChange('next'),
    [debounceChannelChange]
  );
  const handlePrevChannel = useCallback(
    () => debounceChannelChange('prev'),
    [debounceChannelChange]
  );

  useEffect(() => {
    if (isRestoringFromHistory.current) {
      return;
    }
    setFocusedIndex(null);
  }, [context.category, context.movieId, context.seasonId, context.search, contentType, isRestoringFromHistory]);

  return {
    history,
    resetHistory,
    streamUrl,
    playbackType,
    rawStreamUrl,
    currentItem,
    currentSeriesItem,
    setCurrentSeriesItem,
    resumePlaybackState,
    previewChannel,
    focusedIndex,
    setFocusedIndex,
    handleItemClick,
    handleBack,
    closePlayer,
    handleNextChannel,
    handlePrevChannel,
    playCastedMedia,
    pushFrame,
    startPlayback,
    playChannel,
    renewLink,
    startChoice,
    episodeSnapshot,
    backTargets,
  };
}
