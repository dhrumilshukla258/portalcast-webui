import { readSnapshot, saveSnapshot } from '@/utils/startSnapshot';
import { useState, useCallback, useRef, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import {
  getFacets,
  getDiscoverBrowse,
  getDiscoverRows,
  getRecommendations,
  getHome,
  type HomeRow,
} from '@/api/endpoints/discover';
import type { DiscoverFacets } from '@/api/endpoints/discover';
import type { MediaItem } from '@/types';

export interface DiscoverRowState {
  items: MediaItem[];
  page: number;
  /** How many titles the row has in all (What's new: the catalog's count for the type). */
  total?: number;
  hasMore: boolean;
  loadingMore: boolean;
  // True while this row's content is being replaced outright (a Movies/
  // Series toggle, a genre-list refresh) — distinct from loadingMore, which
  // is a "load more" fetch that keeps existing items on screen while it
  // runs. Lets a row show a skeleton in place of stale content instead of
  // either leaving the old type's items up or unmounting the row (see
  // MediaCardRow/beginGenreRefresh below), matching how Netflix/Prime swap
  // row content: clear to a placeholder immediately, fade in the real thing
  // once it's ready, rather than crossfading old content into new.
  loading?: boolean;
}

/** Page 1 came again: a row scrolled further stays as it is, unless its beginning changed. */
function withPageOne(shown: DiscoverRowState | undefined, first: DiscoverRowState): DiscoverRowState {
  const same = !!shown && shown.page > 1 && first.items.every((item, i) => shown.items[i]?.id === item.id);
  return same ? shown : first;
}

const EMPTY_ROW: DiscoverRowState = { items: [], page: 1, hasMore: false, loadingMore: false };

// Sibling to useMediaLibrary.ts rather than folded into it — Discover (facets/browse-by-
// filter/recommendations) is a separate concern from the core content-type/pagination
// state machine useMediaLibrary already manages, and that hook is large enough that adding
// more interdependent state to it risks the kind of effect-ordering bugs documented inline
// there (see restoredForRef comment).
export function useDiscover() {
  const userId = useAuth().user?.id;

  const [facets, setFacets] = useState<DiscoverFacets | null>(null);
  const [loadingFacets, setLoadingFacets] = useState(false);

  const [recommendations, setRecommendations] = useState<MediaItem[]>([]);
  const [recommendationsBasedOn, setRecommendationsBasedOn] = useState<string | null>(null);
  const [loadingRecommendations, setLoadingRecommendations] = useState(false);
  // The server's prepared personal rows (GET /api/v2/home) and the viewer's genre order; empty
  // with an older server, which gets the single recommendations row instead.
  const [homeRows, setHomeRows] = useState<HomeRow[]>([]);
  const [genreOrder, setGenreOrder] = useState<string[]>([]);

  const [whatsNew, setWhatsNew] = useState<DiscoverRowState>(EMPTY_ROW);
  const [loadingWhatsNew, setLoadingWhatsNew] = useState(false);

  const [genreRows, setGenreRows] = useState<Record<string, DiscoverRowState>>({});

  // Rows are appended to via loadMore*, which needs to read the CURRENT page/
  // hasMore/loadingMore at call time (e.g. from a scroll handler or arrow
  // click) without stale-closure issues — mirrored refs let the load-more
  // callbacks stay referentially stable (empty deps) while still reading
  // fresh state.
  const whatsNewRef = useRef(whatsNew);
  useEffect(() => { whatsNewRef.current = whatsNew; }, [whatsNew]);
  const genreRowsRef = useRef(genreRows);
  useEffect(() => { genreRowsRef.current = genreRows; }, [genreRows]);

  const fetchFacets = useCallback(async (type?: 'movie' | 'series') => {
    setLoadingFacets(true);
    try {
      const result = await getFacets(type);
      setFacets(result);
    } catch (err) {
      console.error('Failed to load discover facets', err);
    } finally {
      setLoadingFacets(false);
    }
  }, []);

  // Home and the Movies / Series tabs share the rows: only the newest tab's answer is shown.
  const homeTurn = useRef(0);
  /** Which tab's rows are on screen. */
  const homeShown = useRef('');
  const fetchRecommendations = useCallback(async (type?: 'movie' | 'series') => {
    if (userId == null) return;
    const mine = (homeTurn.current += 1);
    setLoadingRecommendations(true);
    const snapKey = `home:${type ?? 'all'}`;
    // Cold start: the last Home seen, at once, while the fresh one loads.
    const snap = readSnapshot<{ rows: HomeRow[]; genreOrder: string[] }>(userId, snapKey);
    if (snap?.rows?.length) {
      setHomeRows((cur) => (cur.length ? cur : snap.rows));
      setGenreOrder((cur) => (cur.length ? cur : snap.genreOrder ?? []));
    }
    try {
      try {
        const home = await getHome(type);
        saveSnapshot(userId, snapKey, home);
        if (mine !== homeTurn.current) return;
        homeShown.current = snapKey;
        setHomeRows(home.rows);
        setGenreOrder(home.genreOrder);
        setRecommendations([]);
        setRecommendationsBasedOn(null);
        return;
      } catch (err) {
        if (mine !== homeTurn.current) return;
        // Only an older server has no Home; one that is away now leaves the rows as they are.
        if ((err as { response?: { status?: number } } | null)?.response?.status !== 404) {
          console.error('Failed to load Home', err);
          if (homeShown.current && homeShown.current !== snapKey) {
            // Another tab's: this one's last seen.
            homeShown.current = snapKey;
            setHomeRows(snap?.rows ?? []);
            setGenreOrder(snap?.genreOrder ?? []);
          }
          return;
        }
        setHomeRows([]);
        setGenreOrder([]);
      }
      const { items, basedOnTitle } = await getRecommendations(type);
      if (mine !== homeTurn.current) return;
      setRecommendations(items);
      setRecommendationsBasedOn(basedOnTitle);
    } catch (err) {
      console.error('Failed to load recommendations', err);
    } finally {
      if (mine === homeTurn.current) setLoadingRecommendations(false);
    }
  }, [userId]);

  const fetchWhatsNew = useCallback(async (type?: 'movie' | 'series') => {
    // Asked again: what is shown stays until the answer is there.
    setLoadingWhatsNew(whatsNewRef.current.items.length === 0);
    try {
      const response = await getDiscoverBrowse({ type, page: 1 });
      setWhatsNew((shown) => withPageOne(shown, {
        items: response.data,
        page: 1,
        total: response.total_items,
        hasMore: response.data.length < response.total_items,
        loadingMore: false,
      }));
    } catch (err) {
      console.error('Failed to load what\'s new', err);
    } finally {
      setLoadingWhatsNew(false);
    }
  }, []);

  const loadMoreWhatsNew = useCallback((type?: 'movie' | 'series') => {
    const row = whatsNewRef.current;
    if (row.loadingMore || !row.hasMore) return;
    setWhatsNew((prev) => ({ ...prev, loadingMore: true }));
    const nextPage = row.page + 1;
    getDiscoverBrowse({ type, page: nextPage })
      .then((response) => {
        setWhatsNew((prev) => {
          const items = [...prev.items, ...response.data];
          return { items, page: nextPage, total: response.total_items, hasMore: items.length < response.total_items, loadingMore: false };
        });
      })
      .catch((err) => {
        console.error('Failed to load more of What\'s New', err);
        setWhatsNew((prev) => ({ ...prev, loadingMore: false }));
      });
  }, []);

  // Each genre fetched independently and merged into genreRows as soon as it
  // resolves, instead of batching all of them behind one Promise.all — a
  // single slow genre no longer blocks every other row from appearing, so
  // rows render progressively (fast ones first) rather than all-at-once
  // whenever the slowest one finally finishes.
  //
  // Capped to a small worker pool instead of firing all genres at once: the
  // server's sqlite3 driver runs queries on Node's libuv threadpool (default
  // size 4), shared with every other async I/O op on the process — opening
  // Discover previously fired ~11 concurrent queries (facets' 4 sub-queries +
  // What's New + up to 6 genres), enough to saturate that pool and stall
  // unrelated requests (including active stream playback) until they cleared.
  const GENRE_FETCH_CONCURRENCY = 2;
  const fetchGenreRows = useCallback((genres: string[], type?: 'movie' | 'series') => {
    // One request for every row (GET /discover/rows); one per row only when the server is
    // older and does not have it.
    getDiscoverRows(genres, type)
      .then((rows) => {
        setGenreRows((prev) => {
          const next = { ...prev };
          for (const r of rows) {
            next[r.genre] = withPageOne(prev[r.genre], { items: r.data, page: 1, hasMore: r.data.length < r.total_items, loadingMore: false, loading: false });
          }
          return next;
        });
      })
      .catch(() => fetchGenreRowsOneByOne(genres, type));
  }, []);

  const fetchGenreRowsOneByOne = (genres: string[], type?: 'movie' | 'series') => {
    let nextIndex = 0;
    const runNext = () => {
      const i = nextIndex++;
      if (i >= genres.length) return;
      const genre = genres[i];
      getDiscoverBrowse({ genre, type, page: 1 })
        .then((response) => {
          setGenreRows((prev) => ({
            ...prev,
            [genre]: {
              items: response.data,
              page: 1,
              hasMore: response.data.length < response.total_items,
              loadingMore: false,
              loading: false,
            },
          }));
        })
        .catch((err) => {
          console.error(`Failed to load genre row "${genre}"`, err);
        })
        .finally(runNext);
    };
    for (let w = 0; w < Math.min(GENRE_FETCH_CONCURRENCY, genres.length); w++) runNext();
  };

  // Marks every target genre's row as "loading" up front (see
  // DiscoverRowState.loading) instead of leaving stale-type items on screen
  // or unmounting the row — MediaCardRow shows a skeleton for these until
  // fetchGenreRows' per-genre resolution replaces each one with real
  // content. Replaces the whole genreRows object (not a per-key merge) so a
  // genre that no longer applies to the new type is dropped outright, same
  // as the old clearGenreRows did, but every row that's about to be
  // refetched flips to "loading" in this same pass instead of only doing so
  // per-genre as each fetch happens to kick off.
  const beginGenreRefresh = useCallback((genres: string[]) => {
    setGenreRows((shown) => {
      const next: Record<string, DiscoverRowState> = {};
      for (const genre of genres) {
        // The view is one type's: a row it has is only asked for again.
        next[genre] = shown[genre]?.items.length ? shown[genre] : { items: [], page: 1, hasMore: false, loadingMore: false, loading: true };
      }
      return next;
    });
  }, []);

  const loadMoreGenreRow = useCallback((genre: string, type?: 'movie' | 'series') => {
    const row = genreRowsRef.current[genre];
    if (!row || row.loadingMore || !row.hasMore) return;
    setGenreRows((prev) => ({ ...prev, [genre]: { ...prev[genre], loadingMore: true } }));
    const nextPage = row.page + 1;
    getDiscoverBrowse({ genre, type, page: nextPage })
      .then((response) => {
        setGenreRows((prev) => {
          const existing = prev[genre];
          if (!existing) return prev;
          const items = [...existing.items, ...response.data];
          return {
            ...prev,
            [genre]: { items, page: nextPage, hasMore: items.length < response.total_items, loadingMore: false },
          };
        });
      })
      .catch((err) => {
        console.error(`Failed to load more of genre row "${genre}"`, err);
        setGenreRows((prev) => (prev[genre] ? { ...prev, [genre]: { ...prev[genre], loadingMore: false } } : prev));
      });
  }, []);

  return {
    facets,
    loadingFacets,
    fetchFacets,
    recommendations,
    recommendationsBasedOn,
    loadingRecommendations,
    fetchRecommendations,
    homeRows,
    genreOrder,
    whatsNew,
    loadingWhatsNew,
    fetchWhatsNew,
    loadMoreWhatsNew,
    genreRows,
    fetchGenreRows,
    loadMoreGenreRow,
    beginGenreRefresh,
  };
}
