import { readSnapshot, saveSnapshot } from '@/utils/startSnapshot';
import { useState, useCallback, useRef, useEffect } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { toast } from 'react-toastify';
import { fetchSports } from '@/utils/sportsCache';
import { useAuth } from '@/context/AuthContext';
import { getProviderKey } from '@/api/endpoints/provider';
import { getChannelGroups } from '@/api/endpoints/channels';
import { channelList } from '@/utils/channelList';
import { getMedia, getMovieCategories } from '@/api/endpoints/movies';
import { getSeries, getSeriesCategories } from '@/api/endpoints/series';
import { getEPG, getEPGWindow } from '@/api/endpoints/epg';
import { clearUserProgress, getUserProgress } from '@/api/endpoints/user';
import { progressViewer } from '@/api/progress';
import { FAVORITES } from '@/copy';
import { errorReason } from '@/utils/errorReason';
import { profileChanged } from '@/utils/profileChanged';
import type { ProgressRecord } from '@/api/types/user';
import type { MediaItem, ContextType, EPG_List, ChannelGroup } from '@/types';
import type { PaginatedResponse } from '@/api/types/channels';
import { useInfiniteScroll } from './useInfiniteScroll';

const EPG_WINDOW_HOURS = 6;
const EPG_REFRESH_MS = 30 * 60 * 1000;
const EPG_RETRY_MS = 60 * 1000;

export const getInitialState = (): {
  initialType: 'movie' | 'series' | 'tv';
  initialTitle: string;
  initialCategory: string | null;
} => {
  return {
    initialType: 'movie',
    initialTitle: 'Movies',
    initialCategory: '*',
  };
};

const { initialType, initialTitle, initialCategory } = getInitialState();

export const initialContext: ContextType = {
  page: 1,
  pageAtaTime: 1,
  search: '',
  category: initialCategory,
  movieId: null,
  seasonId: null,
  parentTitle: initialTitle,
  focusedIndex: null,
  contentType: initialType,
  sort: 'latest',
};

// Infinite-scroll append caps out here instead of growing without bound —
// each "load more" page keeps getting appended to `items` for as long as the
// user keeps scrolling a single category, and nothing ever trimmed it. A
// true windowed/virtualized grid would be the complete fix, but this app's
// Smart TV remote navigation (useTVFocus.ts) walks the actual DOM to find
// focusable elements, so unmounting off-screen items would silently break
// remote-control navigation for anything scrolled out of view. Capping the
// retained list is the safe middle ground: it bounds memory for pathological
// long-scroll sessions without touching what's actually mounted/focusable.
// The cap is generous — far more items than a typical browse session loads —
// so it only kicks in for genuinely long scrolling, and trims from the
// front (oldest-loaded) so the just-loaded page a "load more" scroll is
// chasing always stays.
const MAX_RETAINED_ITEMS = 600;

function appendPageCapped(prev: MediaItem[], uniqueNew: MediaItem[]): MediaItem[] {
  const combined = [...prev, ...uniqueNew];
  return combined.length > MAX_RETAINED_ITEMS
    ? combined.slice(combined.length - MAX_RETAINED_ITEMS)
    : combined;
}

// Was duplicated identically in the movie and series branches of fetchData's
// pagination handling — same page-1-replaces-all-else-dedup-and-append logic
// for both.
function mergePageResults(
  prev: MediaItem[],
  page: number,
  responseData: MediaItem[],
  setTotalItemsCount: React.Dispatch<React.SetStateAction<number>>
): MediaItem[] {
  if (page === 1) return responseData;

  const existingIds = new Set(prev.map((item) => item.id));
  const uniqueNew = responseData.filter((item) => !existingIds.has(item.id));

  if (uniqueNew.length === 0) {
    setTimeout(() => setTotalItemsCount(prev.length), 0);
  }
  return appendPageCapped(prev || [], uniqueNew);
}

/** The channels a Live TV search names; all without one. */
const channelsNamed = (list: MediaItem[], search: string | null | undefined): MediaItem[] =>
  search ? list.filter((c) => c.name?.toLowerCase().includes(search.toLowerCase())) : list;

export function useMediaLibrary(isDetailOpen: boolean = false) {
  const { user, updatePreferences, changePreferences } = useAuth();
  const [context, setContext] = useState<ContextType>(initialContext);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paginationError, setPaginationError] = useState<string | null>(null);
  const [totalItemsCount, setTotalItemsCount] = useState<number>(0);
  const [contentType, setContentType] = useState<'movie' | 'series' | 'tv'>(
    initialType
  );
  const [isPortal, setIsPortal] = useState(false);
  const [epgData, setEpgData] = useState<Record<string, EPG_List[]>>({});
  const [channelGroups, setChannelGroups] = useState<ChannelGroup[]>([]);
  const [cwRefreshKey, setCwRefreshKey] = useState(0);

  const [vodCategories, setVodCategories] = useState<ChannelGroup[]>([]);
  const [loadingCategories, setLoadingCategories] = useState<boolean>(false);
  const [providerKey, setProviderKey] = useState<string>('');

  // Uses the non-admin /v2/provider-key, not /config: /config is admin-only
  // server-side, so for regular users this used to 403, providerKey stayed
  // empty, and the initial-load effect below never fired (blank grid until a
  // tab switch called fetchData directly).
  const fetchProviderKey = useCallback(async () => {
    try {
      setProviderKey(await getProviderKey());
    } catch (err) {
      console.error('Failed to load active provider key:', err);
    }
  }, []);

  const fetchVodCategories = useCallback(async (type: 'movie' | 'series') => {
    // Same stale-response guard as fetchData's fetchRequestRef (see its own
    // comment) — without it, a Movies fetch and a lingering Series fetch
    // (e.g. still in flight from just before switching sections) can land
    // out of order, and the later-arriving Series response silently
    // overwrites vodCategories back to Series' category ids while
    // contentType is already 'movie'. Clicking a category during that
    // window then sends a Series category id under contentType='movie',
    // which the server can't match to a real movie category.
    const requestId = ++categoriesRequestRef.current;
    setLoadingCategories(true);
    try {
      const response =
        type === 'movie'
          ? await getMovieCategories()
          : await getSeriesCategories();
      if (categoriesRequestRef.current !== requestId) return;
      const allItem: ChannelGroup = { id: '*', title: 'ALL' };
      setVodCategories([allItem, ...response.data]);
    } catch (err) {
      console.error('Failed to load categories', err);
    } finally {
      if (categoriesRequestRef.current === requestId) setLoadingCategories(false);
    }
  }, []);

  const [favorites, setFavorites] = useState<string[]>([]);
  const [recentChannels, setRecentChannels] = useState<string[]>([]);

  // Restoring the user's last-browsed category/content-type used to be a
  // separate effect from the one that actually fetches the initial content
  // — it only set `contentType`/`context` state, it never called
  // fetchData(). If that effect's resolution of `preferredContentType`
  // differed from whatever the (also separate) initial-fetch effect had
  // resolved moments earlier — e.g. the initial fetch fired before
  // `user.preferences` was fully attached and fell back to 'movie', then
  // this one corrected the label to the user's real 'tv' preference — the
  // two would disagree: the header/nav would show "TV" while `items` still
  // held whatever the fallback fetch loaded (movies), because nothing ever
  // re-fetched to match the corrected label. See the merged effect below
  // (search "Initial Load"), which now sets state AND fetches atomically —
  // there's no window where they can show different content types anymore.
  const restoredForRef = useRef<string | null>(null);

  const [progressRecords, setInProgressRecords] = useState<ProgressRecord[]>([]);

  const fetchProgress = useCallback(async () => {
    try {
      const records = await getUserProgress();
      setInProgressRecords(records);
      saveSnapshot(user?.id, 'progress', records);
    } catch (err) {
      console.error('Failed to load user progress:', err);
    }
  }, [user?.id]);

  // What the last visit could not store, as this viewer.
  useEffect(() => progressViewer(user?.id), [user?.id]);

  // Cold start: Continue Watching and the resume hero from the last visit, at once.
  useEffect(() => {
    const snap = readSnapshot<ProgressRecord[]>(user?.id, 'progress');
    if (snap?.length) setInProgressRecords((cur) => (cur.length ? cur : snap));
  }, [user?.id]);

  useEffect(() => {
    if (user) {
      fetchProgress();
    }
  }, [user?.id, fetchProgress, cwRefreshKey]);

  const isFetchingMore = useRef(false);
  const isRestoringFromHistory = useRef(false);
  // Guards against out-of-order network responses: if the user switches
  // category/page fast enough, an older request can resolve *after* a newer
  // one and clobber its state with stale data (e.g. a "4K Hindi" response
  // landing after a "4K English" click, showing Hindi titles under the
  // English category). Every fetchData call stamps its own id; only the
  // call whose id is still the latest by the time its response lands is
  // allowed to commit state.
  const fetchRequestRef = useRef(0);
  // Guards fetchVodCategories the same way — see its own comment.
  const categoriesRequestRef = useRef(0);

  // EPG: the server's /v2/epg/window (programmes overlapping the next 6 h, a few hundred KB)
  // instead of the whole guide (/v2/epg, ~50 MB of JSON on a 10k-channel portal). Revalidated
  // with If-None-Match, so tab switches and the 30-min refresh below are usually a 304. Older
  // servers without the endpoint (404) fall back to the whole guide for the session.
  const epgEtagRef = useRef<string | null>(null);
  const epgWindowUnsupportedRef = useRef(false);
  /** When the guide last came (0: not yet). */
  const epgLoadedAt = useRef(0);
  const loadEpgData = useCallback(async (opts?: { silent?: boolean }) => {
    try {
      if (!epgWindowUnsupportedRef.current) {
        const res = await getEPGWindow(EPG_WINDOW_HOURS, epgEtagRef.current);
        if (res.status === 'ok') {
          // Empty: the server has no guide yet. What is shown stays, and it is asked again in a minute.
          if (!Object.keys(res.body.data ?? {}).length) return;
          epgEtagRef.current = res.etag;
          setEpgData(res.body.data);
          epgLoadedAt.current = Date.now();
          return;
        }
        if (res.status === 'not-modified') {
          epgLoadedAt.current = Date.now();
          return;
        }
        epgWindowUnsupportedRef.current = true;
      }
      const response = await getEPG();
      if (Object.keys(response.data?.data ?? {}).length) {
        setEpgData(response.data.data);
        epgLoadedAt.current = Date.now();
      }
    } catch {
      if (!opts?.silent) toast.warn('Could not load program guide.');
    }
  }, []);

  // Keep the guide current while on the Live tab (the window only reaches ~6 h ahead). A tab
  // in the background asks nothing; coming back refreshes it when the last load is too old. One
  // that failed (the network is not back yet after sleep) is asked for again a minute later.
  useEffect(() => {
    if (contentType !== 'tv' || !providerKey) return;
    const refresh = () => {
      if (document.hidden || Date.now() - epgLoadedAt.current < EPG_REFRESH_MS) return;
      void loadEpgData({ silent: true });
    };
    const timer = setInterval(refresh, EPG_RETRY_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [contentType, providerKey, loadEpgData]);

  const fetchData = useCallback(
    async (
      newContext: ContextType,
      typeOverride?: 'movie' | 'series' | 'tv'
    ) => {
      const requestId = ++fetchRequestRef.current;
      const isStale = () => fetchRequestRef.current !== requestId;

      const currentContentType = typeOverride || contentType;
      setLoading(true);
      setError(null);
      setPaginationError(null);

      if (newContext.page === 1) {
        setItems([]);
        setTotalItemsCount(0);
      }

      // Set context immediately, not after the fetch resolves — components
      // like MainContentGrid decide which page to render (e.g. season list vs
      // episode list) based on context fields (seasonId, movieId, etc.), so a
      // late setContext left the tree rendering the *previous* page's data
      // against the *new* loading/items state for the whole fetch duration,
      // flashing an empty/wrong view until the response landed.
      setContext(newContext);

      // Safety net against a request that never resolves or rejects (a
      // hung/unresponsive backend endpoint) — without this, `loading` would
      // stay true forever and the UI would show a permanent spinner with no
      // way out. This doesn't fix a slow/stuck backend, it just guarantees
      // the failure becomes visible (an error + retry option) instead of an
      // infinite spinner.
      const timeoutController = new AbortController();
      const timeoutId = setTimeout(() => timeoutController.abort(), 20000);

      try {
        let response: PaginatedResponse<MediaItem>;

        if (currentContentType === 'movie') {
          const params = {
            page: newContext.page,
            search: newContext.search,
            pageAtaTime: 1,
            category: newContext.category,
            movieId: newContext.movieId,
            seasonId: newContext.seasonId,
            sort: newContext.sort,
          };
          response = await getMedia(params, timeoutController.signal);
          if (isStale()) return true;
          const responseData = response.data || [];
          setItems((prev) => mergePageResults(prev, newContext.page, responseData, setTotalItemsCount));
          if (responseData.length > 0 && response.total_items) {
            setTotalItemsCount(response.total_items);
          } else if (newContext.page === 1) {
            setTotalItemsCount(0);
          }
          if (response.isPortal !== undefined) setIsPortal(response.isPortal);
        } else if (currentContentType === 'series') {
          if (newContext.seasonId && newContext.movieId) {
            response = await getSeries({
              movieId: newContext.movieId,
              seasonId: newContext.seasonId,
              page: newContext.page,
              pageAtaTime: 1,
              category: newContext.category || undefined,
            }, timeoutController.signal);
          }
          // 2. SECOND Priority: Check if movieId exists (Load Seasons)
          else if (newContext.movieId) {
            response = await getSeries({
              movieId: newContext.movieId,
              category: newContext.category || undefined,
            }, timeoutController.signal);
          }
          // 3. LAST Priority: Load main series list
          else {
            response = await getSeries({
              page: newContext.page,
              search: newContext.search,
              pageAtaTime: 1,
              category: newContext.category,
              sort: newContext.sort,
            }, timeoutController.signal);
          }
          if (isStale()) return true;
          const responseData = response.data || [];
          setItems((prev) => mergePageResults(prev, newContext.page, responseData, setTotalItemsCount));
          if (responseData.length > 0 && response.total_items) {
            setTotalItemsCount(response.total_items);
          } else if (newContext.page === 1) {
            setTotalItemsCount(0);
          }
        } else {
          const [allChannels, groupResponse] = await Promise.all([
            channelList.get(),
            getChannelGroups(),
          ]);
          // Stalker/Xtream-style portals commonly include their own
          // "all channels" genre in the groups list (id '*'/'0', titled
          // "All"/"ALL"), on top of the synthetic "All Channels" pseudo-group
          // we always prepend below — without filtering it out here, the
          // sidebar showed two "all" entries, and the API's own one was
          // always empty (real channels never carry that placeholder id as
          // their tv_genre_id, so TvChannelList's filter matched nothing).
          const providerGroups = (groupResponse.data || []).filter(
            (g) => g.id !== '*' && g.id !== '0' && g.title?.trim().toLowerCase() !== 'all'
          );

          if (isStale()) return true;
          const filteredChannels = channelsNamed(allChannels, newContext.search);

          setItems(filteredChannels);
          setTotalItemsCount(filteredChannels.length);
          setChannelGroups([
            { id: 'recent', title: 'Recent Channels' },
            { id: 'fav', title: FAVORITES.title },
            { id: 'all', title: 'All Channels' },
            ...providerGroups,
          ]);
        }
        return true;
      } catch {
        if (isStale()) return true;
        if (newContext.page > 1)
          setPaginationError('Could not load more content.');
        else setError('Could not load content. Please try again later.');
        return false;
      } finally {
        clearTimeout(timeoutId);
        // A stale request finishing after a newer one must not clear the
        // newer request's own loading state.
        if (!isStale()) {
          setLoading(false);
          isFetchingMore.current = false;
        }
      }
    },
    [contentType, providerKey]
  );

  useEffect(() => {
    fetchProviderKey();
  }, [fetchProviderKey]);

  // 1. Initial Load of main content (runs once providerKey is ready and a
  // user is known) — this is the single place that resolves "what content
  // type/category should we open on" and immediately fetches it, so the
  // displayed contentType/context and the actual loaded items can never
  // disagree. Used to also require user?.preferences to be truthy, on the
  // assumption that was just a "profile fetch hasn't landed yet" proxy — but
  // the backend only creates a preferences record the first time something
  // actually saves one (e.g. handleContentTypeChange's updatePreferences
  // call). An account that has never saved a preference has preferences
  // null/undefined *permanently*, not just briefly, so gating on it left
  // such accounts (typically newer/regular users, vs. admin accounts that
  // have already saved real preferences) with this effect never firing at
  // all — stuck until an unrelated tab switch created the record as a side
  // effect. Missing preferences now just falls back to defaults instead of
  // blocking. Keyed off user id + providerKey (not the whole `user` object)
  // so it re-fires on a genuine identity/provider change but not on every
  // incidental preference save elsewhere in the app (updatePreferences
  // replaces `user.preferences` wholesale on every write).
  useEffect(() => {
    if (!providerKey || !user) return;
    const restoreKey = `${user.id ?? ''}_${providerKey}`;
    if (restoredForRef.current === restoreKey) return;

    let cancelled = false;
    const prefs = user.preferences || {};

    setFavorites(prefs.favorites || []);
    setRecentChannels(prefs.recentChannels || []);

    const savedType = prefs.preferredContentType || 'movie';
    const key = `${providerKey}_${savedType}`;
    const lastCategory = prefs.lastSelectedCategory?.[key] || '*';
    const lastCategoryTitle = prefs.lastSelectedCategoryTitle?.[key];
    const newTitle = savedType === 'series' ? 'Series' : savedType === 'tv' ? 'TV' : 'Movies';

    setContentType(savedType);
    const initialCtx = {
      ...initialContext,
      contentType: savedType,
      category: savedType === 'tv' ? null : lastCategory,
      parentTitle: savedType === 'tv' ? 'TV' : (lastCategory === '*' ? newTitle : (lastCategoryTitle || newTitle)),
    };

    // Only latch restoredForRef once the fetch actually lands — this used to
    // be marked "done" before fetchData even started, so a single failed or
    // out-of-order first attempt (e.g. a request racing the token/provider
    // still settling right after login) left the page stuck empty for the
    // rest of the session, since nothing else ever re-triggered this effect.
    // Regular users hit this far more than admins simply because their
    // session goes through more async setup before this can land cleanly,
    // not because of any role-specific gating. On failure, retry once after
    // a short delay instead of requiring the user to switch tabs to recover.
    fetchData(initialCtx, savedType).then((success) => {
      if (cancelled) return;
      if (success) {
        restoredForRef.current = restoreKey;
      } else {
        setTimeout(() => {
          if (!cancelled) fetchData(initialCtx, savedType).then((retrySuccess) => {
            if (!cancelled && retrySuccess) restoredForRef.current = restoreKey;
          });
        }, 1500);
      }
    });

    return () => {
      cancelled = true;
    };
    // Keyed on user.id, not the `user` object (see the comment above): every
    // refreshProfile() replaces the object, and that used to cancel this
    // effect's in-flight first fetch. `user` is only read for its initial
    // preferences here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerKey, user?.id, fetchData]);

  // 2. Fetch ancillary items (categories, epg) when contentType or providerKey changes
  useEffect(() => {
    if (!providerKey) return;
    if (contentType !== 'tv') {
      fetchVodCategories(contentType as 'movie' | 'series');
    } else {
      // The TV apps open Live TV on its channel list, as the Android TV app does (they used to
      // start the last channel at once).
      loadEpgData();
    }
  }, [contentType, providerKey, fetchVodCategories, loadEpgData]);

  // Sports and Live TV's guide, a few seconds after start whatever tab is open (owner
  // 2026-12-03: both took a while to show): the schedule is kept for Sports (utils/sportsCache)
  // and the 6-hour guide window is in epgData before Live TV opens (then a 304 when it does).
  useEffect(() => {
    if (!providerKey) return;
    const timer = setTimeout(() => {
      void fetchSports(user?.id).catch(() => {});
      if (contentType !== 'tv') void loadEpgData({ silent: true });
    }, 3000);
    return () => clearTimeout(timer);
    // Once per provider: contentType and user are read when it fires.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerKey, loadEpgData]);

  // Fetches the channel list in the background while the user is browsing Movies/Series, so the
  // first switch to Live TV shows it at once. Delayed so it doesn't compete with the grid's own
  // categories/EPG requests firing right after login.
  useEffect(() => {
    if (!providerKey || contentType === 'tv') return;
    const timer = setTimeout(() => {
      // A failure is ignored: Live TV asks again.
      Promise.all([channelList.get(), getChannelGroups()]).catch(() => undefined);
    }, 3000);
    return () => clearTimeout(timer);
  }, [providerKey, contentType]);

  // The server's list came after the kept one was shown, or after a restart: only the channels are
  // replaced, so the open category, the place and the focus stay (rows are keyed by channel).
  const shown = useRef({ contentType, search: context.search });
  shown.current = { contentType, search: context.search };
  useEffect(() => channelList.onChange((list) => {
    if (shown.current.contentType !== 'tv') return;
    const channels = channelsNamed(list, shown.current.search);
    setItems(channels);
    setTotalItemsCount(channels.length);
  }), []);

  const handlePageChange = useCallback(
    (direction: number) => {
      const newPage = context.page + direction;
      if (newPage > 1 && (!items || items.length === 0)) {
        return;
      }
      if (
        // Back just put the page as it was: its scrolling asks for nothing.
        isRestoringFromHistory.current ||
        isFetchingMore.current ||
        loading ||
        (totalItemsCount > 0 && (items?.length || 0) >= totalItemsCount)
      )
        return;

      isFetchingMore.current = true;
      fetchData({ ...context, page: newPage });
    },
    [loading, totalItemsCount, items, context, fetchData]
  );

  const favoriteTurn = useRef(0);
  const toggleFavorite = useCallback(
    (item: MediaItem) => {
      if (!item?.id) return;
      const wasFavorite = favorites.includes(item.id);
      const turned = (ids: string[], on: boolean) => {
        const others = ids.filter((id) => id !== item.id);
        return on ? [...others, item.id] : others;
      };

      const mine = (favoriteTurn.current += 1);
      setFavorites((ids) => turned(ids, !wasFavorite));
      let reason: string | undefined;
      void changePreferences(
        (now) => ({ favorites: turned(now.favorites || [], !wasFavorite) }),
        (error) => { reason = errorReason(error); }
      ).then((saved) => {
        if (saved) {
          // Not under a later click.
          if (favoriteTurn.current === mine) setFavorites(saved.favorites || []);
          return;
        }
        setFavorites((ids) => turned(ids, wasFavorite));
        toast.error(FAVORITES.notSaved(reason));
      });
    },
    [favorites, changePreferences]
  );

  const handleContentTypeChange = useCallback(
    (type: 'movie' | 'series' | 'tv', rememberPreference = true) => {
      if (type === contentType) return;
      
      const key = `${providerKey}_${type}`;
      const lastCategory = type === 'tv' ? null : (user?.preferences?.lastSelectedCategory?.[key] || '*');
      const lastCategoryTitle = type === 'tv' ? 'TV' : (user?.preferences?.lastSelectedCategoryTitle?.[key] || (type === 'movie' ? 'Movies' : 'Series'));

      const newContext = {
        ...initialContext,
        parentTitle: lastCategory === '*' ? (type === 'movie' ? 'Movies' : 'Series') : lastCategoryTitle,
        category: lastCategory,
        contentType: type,
      };

      // A tab chosen on purpose loads at once: the 500 ms "restoring a Back frame" block
      // (useNavigationHistory) would otherwise drop this fetch and leave Live TV empty.
      isRestoringFromHistory.current = false;
      if (type === 'tv') setChannelGroups([]);
      setContentType(type);
      if (rememberPreference) updatePreferences({ preferredContentType: type });
      setContext(newContext);
      fetchData(newContext, type);
      // The contentType/providerKey effect (2. above) loads the categories or the guide, once.
    },
    [contentType, fetchData, user, updatePreferences, providerKey]
  );

  const cycleSort = useCallback(() => {
    // The TV app's two; a Stalker portal answers any other as 'latest'.
    const sortOptions = ['latest', 'alphabetic'];
    const currentSort = context.sort || 'latest';
    const nextSort =
      sortOptions[(sortOptions.indexOf(currentSort) + 1) % sortOptions.length];
    fetchData({ ...context, sort: nextSort, page: 1 });
  }, [context, fetchData]);

  const handleSearch = useCallback(
    (search: string) => {
      const newTitle = search
        ? `Results for "${search}"`
        : contentType === 'movie'
          ? 'Movies'
          : contentType === 'series'
            ? 'Series'
            : 'TV';
      fetchData({
        ...initialContext,
        search,
        category: search ? '*' : null,
        parentTitle: newTitle,
        contentType,
      });
    },
    [contentType, fetchData]
  );

  const handleClearWatched = useCallback(
    (
      setConfirmModal: Dispatch<
        SetStateAction<{
          isOpen: boolean;
          title: string;
          message: string;
          onConfirm: () => void;
          isDestructive: boolean;
        }>
      >
    ) => {
      setConfirmModal({
        isOpen: true,
        title: 'Clear History',
        message:
          'Are you sure you want to clear all watched and in-progress statuses?',
        isDestructive: true,
        onConfirm: async () => {
          setConfirmModal((prev) => ({ ...prev, isOpen: false }));
          try {
            await clearUserProgress();
            setInProgressRecords([]);
            toast.success(
              'All watched and in-progress statuses have been cleared.'
            );
            fetchData(initialContext, contentType);
          } catch (err) {
            console.error('Failed to clear history:', err);
            toast.error('Failed to clear history.');
          }
        },
      });
    },
    [contentType, fetchData]
  );

  const addToRecentChannels = useCallback((item: MediaItem) => {
    if (!item?.id) return;
    const withFirst = (ids: string[]) => [item.id, ...ids.filter((id) => id !== item.id)].slice(0, 20);
    setRecentChannels(withFirst);
    void changePreferences((now) => ({ recentChannels: withFirst(now.recentChannels || []) })).then((saved) => {
      if (saved) setRecentChannels(saved.recentChannels || []);
    });
  }, [changePreferences]);

  useInfiniteScroll({
    items,
    loading,
    contentType,
    totalItemsCount,
    handlePageChange,
    isDetailOpen,
    isRestoringFromHistory,
    isFetchingMore,
  });

  useEffect(() => {
    const handleConfigChange = async () => {
      channelList.reset();
      // The old provider's guide does not stand for the new one's.
      setEpgData({});
      epgEtagRef.current = null;
      epgLoadedAt.current = 0;
      setItems([]);
      setTotalItemsCount(0);
      
      // Re-fetch provider config to get new providerKey
      let freshProviderKey = providerKey;
      try {
        freshProviderKey = await getProviderKey();
        setProviderKey(freshProviderKey);
      } catch (err) {
        console.error('Failed to reload active provider config:', err);
      }

      const key = `${freshProviderKey}_${contentType}`;
      const lastCategory = contentType === 'tv' ? null : (user?.preferences?.lastSelectedCategory?.[key] || '*');
      const lastCategoryTitle = contentType === 'tv' ? 'TV' : (user?.preferences?.lastSelectedCategoryTitle?.[key] || (contentType === 'movie' ? 'Movies' : 'Series'));
      const initCtx = {
        ...initialContext,
        category: lastCategory,
        parentTitle: lastCategory === '*' ? (contentType === 'movie' ? 'Movies' : 'Series') : lastCategoryTitle,
        contentType,
      };
      setContext(initCtx);
      fetchData(initCtx, contentType);
      if (contentType !== 'tv') {
        fetchVodCategories(contentType as 'movie' | 'series');
      } else {
        loadEpgData();
      }
      toast.info('Configuration updated, content reloaded.', {
        autoClose: 3000,
      });
    };

    // The connection was gone (asleep, offline): the profile may have been switched meanwhile.
    const handleReconnected = async () => {
      const now = await getProviderKey().catch(() => null);
      if (now && providerKey && now !== providerKey) profileChanged();
    };

    window.addEventListener('config-changed', handleConfigChange);
    window.addEventListener('socket-reconnected', handleReconnected);
    return () => {
      window.removeEventListener('config-changed', handleConfigChange);
      window.removeEventListener('socket-reconnected', handleReconnected);
    };
  }, [fetchData, contentType, loadEpgData, fetchVodCategories, user?.id, providerKey, fetchProviderKey]);

  return {
    context,
    items,
    loading,
    error,
    paginationError,
    totalItemsCount,
    contentType,
    epgData,
    channelGroups,
    favorites,
    recentChannels,
    isPortal,
    cwRefreshKey,
    fetchData,
    handlePageChange,
    toggleFavorite,
    handleContentTypeChange,
    // Raw setter, distinct from handleContentTypeChange — the nav-history
    // frame restore (see useNavigationHistory's NavFrame.contentType) needs
    // to silently put contentType back to whatever it was before a
    // Discover-opened detail page switched it, without handleContentTypeChange's
    // side effects (preference save, category refetch, toast) firing
    // as if the user had deliberately picked a different tab.
    setContentType,
    cycleSort,
    handleSearch,
    handleClearWatched,
    setCwRefreshKey,
    addToRecentChannels,
    vodCategories,
    loadingCategories,
    fetchVodCategories,
    setLoading,
    setItems,
    setContext,
    isRestoringFromHistory,
    setTotalItemsCount,
    progressRecords,
    providerKey,
  };
}
