import { useHiddenTitles } from '@/utils/hiddenTitles';
import { X } from '@/components/ui/icons';
import { contentIdOf } from '@/utils/contentId';
import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import MediaCard from '@/components/molecules/MediaCard';
import MediaCardRow from '@/components/organisms/browse/MediaCardRow';
import RecommendedRow from '@/components/organisms/browse/RecommendedRow';
import RowGrid from '@/components/organisms/browse/RowGrid';
import PeopleRow from '@/components/organisms/people/PeopleRow';
import type { PeopleKind } from '@/api/endpoints/discover';
import { useBackLayer } from '@/hooks/useBackLayer';
import DiscoverFilters, { hasAnyActiveFilter, genreParams, type ActiveDiscoverFilters, type SingleFilterKey } from '@/components/organisms/discover/DiscoverFilters';
import { getDiscoverBrowse, type HomeRow } from '@/api/endpoints/discover';
import { onSharedDiscoverFiltersPicked, setSharedDiscoverFilters, sharedDiscoverFiltersFor } from '@/utils/sharedDiscoverFilters';
import { useDiscover } from '@/hooks/useDiscover';
import { useAnswersUpdated } from '@/hooks/useAnswersUpdated';
import { useAgedAnswer } from '@/hooks/useAgedAnswer';
import type { MediaItem } from '@/types';
import { isTvApp } from '@/utils/helpers';
import { DISCOVER } from '@/copy';
import { filterLine } from '@/utils/discoverFilterText';
// eslint-disable-next-line react-refresh/only-export-components
export { languageNamesReady } from '@/utils/discoverFilterText';
import TvHero from '@/tv/TvHero';
import { TvFocusedItemContext } from '@/tv/TvHeroContext';

const TV = isTvApp();

const TOP_GENRE_COUNT = 10;

interface DiscoverViewProps {
  onClick: (item: MediaItem) => void;
  recommendations: MediaItem[];
  recommendationsBasedOn: string | null;
  loadingRecommendations: boolean;
  // The server's prepared personal rows ("Because you watched X", "Top picks for you"...),
  // shown instead of the single Recommended row when the server has them.
  homeRows: HomeRow[];
  // The viewer's genres, most watched first: genre rows follow this order.
  genreOrder: string[];
  // Id of the card currently being resolved (variants check + resolve) —
  // shows a spinner on just that card so a slow click reads as "working" not
  // "broken." Owned by App.tsx since handleDiscoverItemClick lives there.
  loadingItemId?: string | null;
  // Reports the Movies/Series checkbox state up to App.tsx, whose own
  // useDiscover() instance owns "Because You Watched" — so that row can be
  // based on the most-recently-watched title of just the selected type
  // instead of always the most recent watch overall.
  onActiveTypeChange?: (type: 'movie' | 'series' | undefined) => void;
  // Reports this view's ambient-backdrop item pool up to App.tsx, which owns
  // the single shared AmbientBackdrop instance — see that component's own
  // comment for why one shared instance instead of one-per-view matters.
  // App.tsx only ever merges these reports into its running pool, never
  // replaces it — the backdrop is meant to be one continuous rotation no
  // section, filter, or remount ever resets (see the merge comment there).
  onBackdropItemsChange?: (items: MediaItem[]) => void;
  // The Movies / Series tabs (design-system.md, Screens): this view for one type, without the
  // type toggle; a Categories button opens the per-category browse.
  fixedType?: 'movie' | 'series';
  onOpenCategories?: (type: 'movie' | 'series') => void;
  // The Continue Watching row, first on Home (design-system.md): App owns progress and playback.
  continueWatching?: React.ReactNode;
  /** Movies / Series: the NAS library's titles of that type (App), from the filter picker. */
  onOpenMyLibrary?: (type: 'movie' | 'series') => void;
  /** The Movies · Series · People chips row (App), given this page's filter button: the one row under the header. */
  sectionChips?: (filterButton: React.ReactNode) => React.ReactNode;
  /** The People row's "See all": everyone of this page's kind (App: PeopleView). */
  onOpenPeople?: (kind: PeopleKind) => void;
  /** A title or person is open over this page: Back is theirs, not a row's "See all". */
  covered?: boolean;
}

/** A row opened with "See all": its name and where its titles come from. */
type Expanded = { key: string; title: string };

const DiscoverView: React.FC<DiscoverViewProps> = ({
  onClick,
  recommendations,
  recommendationsBasedOn,
  loadingRecommendations,
  homeRows,
  genreOrder,
  loadingItemId,
  onActiveTypeChange,
  onBackdropItemsChange,
  fixedType,
  onOpenCategories,
  continueWatching,
  sectionChips,
  onOpenMyLibrary,
  onOpenPeople,
  covered = false,
}) => {
  const [expanded, setExpanded] = useState<Expanded | null>(null);
  const closeExpanded = useBackLayer(!!expanded, () => setExpanded(null), covered);
  const {
    facets,
    fetchFacets,
    whatsNew,
    loadingWhatsNew,
    fetchWhatsNew,
    loadMoreWhatsNew,
    genreRows,
    fetchGenreRows,
    loadMoreGenreRow,
    beginGenreRefresh,
  } = useDiscover();

  // The type shown: Home shows both; the Movies / Series chips (SectionChips) open one type
  // alone (owner 2026-11-13: the chips are the switch; Home's Filters no longer has its own
  // Show Movies / Series).
  const activeType = fixedType;

  // Starts from the filters set last on Home, Movies or Series (utils/sharedDiscoverFilters.ts).
  const [activeFilters, setActiveFilters] = useState<ActiveDiscoverFilters>(() => sharedDiscoverFiltersFor(fixedType));
  // The viewer's Not interested titles are left out of every row here (utils/hiddenTitles.ts).
  const hiddenTitles = useHiddenTitles();
  const notHidden = (item: MediaItem) => {
    const id = contentIdOf(item);
    return !id || !hiddenTitles.has(id);
  };

  const [loadingFiltered, setLoadingFiltered] = useState(false);

  const hasActiveFilter = hasAnyActiveFilter(activeFilters);

  // Results are cached per filter-combo (+ type), not just held as a single
  // "current" array — so switching Action -> Comedy -> back to Action
  // re-renders the already-fetched Action pages instantly from memory
  // instead of re-hitting the server for pages it already has. Session-only
  // (component state, not persisted) — a stale entry just means one extra
  // fetch next session, not wrong data shown. Genre list is sorted+joined so
  // selecting Comedy then Drama hits the same cache entry as Drama then
  // Comedy (same combo, different click order).
  const filterCacheKeyOf = useCallback(
    (filters: ActiveDiscoverFilters) =>
      `${activeType ?? 'all'}:${[...(filters.genre || [])].sort().join('+')}:${filters.country || ''}:${filters.language || ''}:${filters.network || ''}:${filters.theme || ''}:${filters.imdb || ''}`,
    [activeType]
  );
  const [filteredCache, setFilteredCache] = useState<
    Record<string, { items: MediaItem[]; total: number; page: number }>
  >({});
  // LRU order of cache keys (most-recently-used last) — free-scrolling
  // through every genre/country/language combo in one sitting would
  // otherwise grow filteredCache unbounded for the length of the session.
  // Bumped on every cache write (new key or a "load more" page append to an
  // existing key); a new key past the cap evicts the least-recently-used one.
  const filteredCacheOrderRef = useRef<string[]>([]);
  const FILTERED_CACHE_MAX_ENTRIES = 20;
  const activeFilterKey = filterCacheKeyOf(activeFilters);
  const filteredEntry = filteredCache[activeFilterKey];
  const filteredItems = filteredEntry?.items ?? [];
  const filteredTotal = filteredEntry?.total ?? 0;
  const filteredPage = filteredEntry?.page ?? 1;

  // Same stale-response guard pattern as useMediaLibrary's fetchRequestRef /
  // useDiscover's browseRequestRef — without it, a slower response for a
  // filter/page the user has already moved on from can land after a faster
  // later one and overwrite it with stale data, or a double "Load More"
  // click can append the same page twice.
  const filteredRequestRef = useRef(0);

  useEffect(() => {
    fetchFacets(activeType);
    fetchWhatsNew(activeType);
  }, [activeType, fetchFacets, fetchWhatsNew]);

  // A stored answer was shown and the server's differs: the same rows again, in place (the fresh
  // answers are in memory by now, so no request and no skeleton).
  const discoverUpdated = useAnswersUpdated('/v2/discover');
  const discoverAged = useAgedAnswer('/v2/discover/facets');
  useEffect(() => {
    if (!discoverUpdated && !discoverAged) return;
    fetchFacets(activeType);
    fetchWhatsNew(activeType);
    const genres = Object.keys(genreRows);
    if (genres.length) fetchGenreRows(genres, activeType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discoverUpdated, discoverAged]);

  useEffect(() => {
    onActiveTypeChange?.(activeType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeType]);

  useEffect(() => {
    if (!facets || facets.genres.length === 0) return;
    // The viewer's genres first (most watched first, from the server), then the biggest.
    const byCount = facets.genres.map((g) => g.value);
    const known = new Set(byCount);
    const targetGenres = [...new Set([...genreOrder.filter((g) => known.has(g)), ...byCount])].slice(0, TOP_GENRE_COUNT);
    beginGenreRefresh(targetGenres);
    fetchGenreRows(targetGenres, activeType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facets, fetchGenreRows, genreOrder.join('|')]);

  const runFilteredBrowse = useCallback(
    async (filters: ActiveDiscoverFilters, page: number, opts?: { force?: boolean }) => {
      const cacheKey = filterCacheKeyOf(filters);
      // Page 1 of a filter-combo already sitting in the cache (e.g. the user
      // switched back to a genre they already browsed) renders instantly
      // without hitting the server at all — force it anyway when the
      // Movie/Series toggle changed underneath an already-cached entry, since
      // that invalidates it.
      if (page === 1 && !opts?.force && filteredCache[cacheKey]) return;
      const requestId = ++filteredRequestRef.current;
      setLoadingFiltered(true);
      try {
        // genre is an array client-side (multi-select) but the API takes one
        // comma-separated value, same convention as the AND-intersection the
        // server already does across genre/country/theme (see
        // routes/discover/index.ts's tagFilters).
        const response = await getDiscoverBrowse({
          // Required genres and "not" genres ("-Horror" client-side).
          ...genreParams(filters.genre),
          country: filters.country,
          language: filters.language,
          theme: filters.theme,
          network: filters.network,
          minImdb: filters.imdb,
          type: activeType,
          page,
        });
        if (filteredRequestRef.current !== requestId) return; // a newer request already superseded this one
        // Touch this key as most-recently-used, then evict the LRU entry if
        // adding a brand-new key pushed us past the cap.
        const order = filteredCacheOrderRef.current.filter((k) => k !== cacheKey);
        order.push(cacheKey);
        let evictKey: string | undefined;
        if (order.length > FILTERED_CACHE_MAX_ENTRIES) evictKey = order.shift();
        filteredCacheOrderRef.current = order;
        setFilteredCache((prev) => {
          const prevItems = page === 1 ? [] : prev[cacheKey]?.items ?? [];
          const next = {
            ...prev,
            [cacheKey]: { items: [...prevItems, ...response.data], total: response.total_items, page },
          };
          if (evictKey) delete next[evictKey];
          return next;
        });
      } catch (err) {
        console.error('Failed to load filtered discover results', err);
      } finally {
        if (filteredRequestRef.current === requestId) setLoadingFiltered(false);
      }
    },
    [activeType, filterCacheKeyOf, filteredCache]
  );

  // Shared by both handlers below — same "did this leave any filter still
  // active" branch (fetch vs. just invalidate any in-flight stale request).
  const applyNextFilters = useCallback(
    (next: ActiveDiscoverFilters) => {
      setActiveFilters(next);
      setSharedDiscoverFilters(next);
      const anyActive = hasAnyActiveFilter(next);
      if (anyActive) {
        runFilteredBrowse(next, 1);
      } else {
        // Invalidate any still-in-flight request for the filter(s) just
        // cleared so its response can't land later and repopulate the
        // filtered grid after it's already been hidden. The cache itself is
        // left alone — clearing filters doesn't mean forgetting what was
        // already fetched, so re-selecting the same combo later still hits
        // the cache.
        filteredRequestRef.current++;
      }
    },
    [runFilteredBrowse]
  );

  // Filters picked elsewhere (a genre on a title's page): this tab takes them, from the top.
  useEffect(
    () =>
      onSharedDiscoverFiltersPicked(() => {
        applyNextFilters(sharedDiscoverFiltersFor(fixedType));
        document.getElementById('app-content-scroll')?.scrollTo({ top: 0 });
      }),
    [applyNextFilters, fixedType]
  );

  const handleFilterChange = useCallback(
    (key: SingleFilterKey, value: string | undefined) => {
      applyNextFilters({ ...activeFilters, [key]: value });
    },
    [activeFilters, applyNextFilters]
  );

  const handleGenresChange = useCallback(
    (values: string[]) => {
      applyNextFilters({ ...activeFilters, genre: values });
    },
    [activeFilters, applyNextFilters]
  );

  const handleLoadMore = useCallback(() => {
    if (loadingFiltered) return; // avoid a double-click firing a duplicate page fetch
    runFilteredBrowse(activeFilters, filteredPage + 1);
  }, [activeFilters, filteredPage, loadingFiltered, runFilteredBrowse]);

  // Auto-loads the next page on scroll instead of requiring a manual "Load
  // More" click — same pattern MainContentGrid/useMediaLibrary already use
  // for the regular Movies/Series grid (scroll-near-bottom on the shared
  // #app-content-scroll pane triggers the next page), so filtered Discover
  // browsing behaves consistently with everywhere else in the app.
  useEffect(() => {
    if (!hasActiveFilter) return;
    const pane = document.getElementById('app-content-scroll');
    if (!pane) return;
    const handleScroll = () => {
      const buffer = 200;
      const isNearBottom = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - buffer;
      if (isNearBottom && !loadingFiltered && filteredItems.length < filteredTotal) {
        handleLoadMore();
      }
    };
    pane.addEventListener('scroll', handleScroll);
    return () => pane.removeEventListener('scroll', handleScroll);
  }, [hasActiveFilter, loadingFiltered, filteredItems.length, filteredTotal, handleLoadMore]);

  // Re-run the active genre/country/etc. filter against the new type when the
  // Movie/Series toggle changes while the filtered grid is showing — without
  // this, switching types would leave stale results from the other type on
  // screen until the user touched a filter again.
  useEffect(() => {
    if (!hasActiveFilter) return;
    runFilteredBrowse(activeFilters, 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeType]);

  // Item pool for the ambient backdrop — whatever's actually on screen right
  // now: the filtered grid when a filter's active, otherwise a mix of
  // Recommended/What's New/genre-row items so the backdrop isn't always
  // anchored to just one row.
  // A title shows once on Home (owner, 2026-10-22): each row keeps only what no row above it has,
  // in the order they are drawn (the server's rows, What's New, then the genre rows).
  const uniqueRows = useMemo(() => {
    const seen = new Set<string>();
    const uniq = (items: MediaItem[]) => items.filter((m) => {
      const id = contentIdOf(m) ?? String(m.id);
      if ((contentIdOf(m) && hiddenTitles.has(id)) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    const home = homeRows.map((r) => ({ ...r, data: uniq(r.data) }));
    const rec = homeRows.length ? [] : uniq(recommendations);
    const news = uniq(whatsNew.items);
    const genres = new Map(Object.entries(genreRows).map(([g, row]) => [g, uniq(row.items)] as const));
    return { home, rec, news, genres };
  }, [homeRows, recommendations, whatsNew.items, genreRows, hiddenTitles]);

  // TV apps: the hero shows the title the remote rests on (400 ms of rest, so moving fast does not
  // flicker), the first title of the first row until then.
  const [tvHero, setTvHero] = useState<MediaItem | null>(null);
  const tvHeroTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTvFocusItem = useCallback((item: MediaItem) => {
    if (tvHeroTimer.current) clearTimeout(tvHeroTimer.current);
    tvHeroTimer.current = setTimeout(() => { tvHeroTimer.current = null; setTvHero(item); }, 400);
  }, []);
  useEffect(() => () => { if (tvHeroTimer.current) clearTimeout(tvHeroTimer.current); }, []);
  const tvDefaultHero = uniqueRows.home.find((r) => r.data.length)?.data[0] ?? uniqueRows.rec[0] ?? uniqueRows.news[0] ?? null;

  const backdropItems = useMemo(() => {
    if (hasActiveFilter) return filteredItems;
    return [
      ...recommendations,
      ...homeRows.flatMap((r) => r.data),
      ...whatsNew.items,
      ...Object.values(genreRows).flatMap((row) => row.items),
    ];
  }, [hasActiveFilter, filteredItems, recommendations, homeRows, whatsNew.items, genreRows]);

  // Debounced instead of reporting synchronously on every `backdropItems`
  // change: each of the ~9 genre rows resolves its own fetch independently
  // and updates genreRows separately, so a fresh Discover mount recomputes
  // backdropItems ~9+ times in quick succession as each one lands. A single
  // rAF only coalesces updates landing within the same frame — genre rows
  // typically resolve a few ms to a few hundred ms apart (separate network
  // responses), each one still slipping through as its own report and
  // re-triggering AmbientBackdrop's reveal crossfade, which read as the
  // backdrop flickering through several images right after opening Discover.
  // A short timeout window collapses that whole initial burst into one
  // report instead. (A too-short window here reintroduces the original
  // "Maximum update depth exceeded" #185 crash this used to guard against —
  // keep it above a single frame.)
  const backdropReportTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (backdropReportTimer.current !== null) clearTimeout(backdropReportTimer.current);
    backdropReportTimer.current = setTimeout(() => {
      backdropReportTimer.current = null;
      onBackdropItemsChange?.(backdropItems);
    }, 400);
    return () => {
      if (backdropReportTimer.current !== null) clearTimeout(backdropReportTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backdropItems]);

  // Keyed on activeType + hasActiveFilter so switching Movies/Series or
  // clearing a filter re-triggers content-transition's fade+scale instead of
  // rows instantly swapping content in place — same fade MainContentGrid
  // already uses when switching the Movies/Series section itself.
  const contentKey = `${activeType ?? 'all'}_${hasActiveFilter}_${expanded?.key ?? ''}`;
  const peopleRow = onOpenPeople ? <PeopleRow kind={activeType ?? 'all'} onSeeAll={() => onOpenPeople(activeType ?? 'all')} /> : null;
  const contentNode = hasActiveFilter ? (
    <>
      <p className="mb-3 px-2 text-left text-sm text-fg-muted sm:px-0">{filterLine(activeFilters, filteredEntry?.total)}</p>
      {/* A genuinely new filter combo (nothing cached for it yet) shows a
          skeleton grid instead of switching straight from "Action's real
          tiles" to "zero tiles, spinner below" — same empty-then-pop the
          genre rows had before beginGenreRefresh, just here it's a filter
          pick (Action -> Comedy) rather than a Movies/Series toggle. Real
          tiles fade in over it once this combo's page 1 resolves (see
          row-content-fade-in). A combo already in filteredCache (revisiting
          a genre browsed earlier this session) skips straight to real
          tiles — nothing to skeleton, they're already there. */}
      {filteredItems.length > 0 && (
        <div className="row-content-fade-in grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-4 md:grid-cols-5 md:gap-6 lg:grid-cols-6 xl:grid-cols-7">
          {filteredItems.filter(notHidden).map((item, index) => (
            <MediaCard key={`${item.id}-${index}`} item={item} onClick={onClick} isLoading={loadingItemId === item.id} />
          ))}
        </div>
      )}
      {loadingFiltered && filteredItems.length === 0 && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-4 md:grid-cols-5 md:gap-6 lg:grid-cols-6 xl:grid-cols-7">
          {Array.from({ length: 14 }).map((_, i) => (
            <div key={i} className="aspect-2/3 animate-pulse rounded-xl bg-white/5" />
          ))}
        </div>
      )}
      {!loadingFiltered && filteredItems.length === 0 && (
        <p className="mt-10 text-center text-fg-muted">{DISCOVER.noMatch}</p>
      )}
      {/* Loading indicator only for a "load more" fetch (items already on
          screen) — the next page loads automatically on scroll (see the
          scroll listener effect above), same as the regular Movies/Series
          grid, no manual "Load More" click needed. */}
      {loadingFiltered && filteredItems.length > 0 && (
        <div className="flex w-full justify-center py-8">
          <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-t-2 border-accent"></div>
        </div>
      )}
    </>
  ) : (
    <>
      {continueWatching}
      {homeRows.length > 0 ? (
        // Complete as served (prepared on the server): no paging.
        // The first prepared row gets bigger posters, so Home is not one even grid of rows.
        uniqueRows.home.map((row, i) => (
          <React.Fragment key={row.key}>
            <MediaCardRow
              title={row.title}
              onClick={onClick}
              items={row.data}
              loading={false}
              loadingItemId={loadingItemId}
              size={i === 0 ? 'large' : 'normal'}
              onSeeAll={() => setExpanded({ key: `home:${row.key}`, title: row.title })}
            />
            {/* People in the middle of the page, after the first two rows. */}
            {i === 1 && peopleRow}
          </React.Fragment>
        ))
      ) : (
        <RecommendedRow
          onClick={onClick}
          items={uniqueRows.rec}
          loading={loadingRecommendations}
          basedOnTitle={recommendationsBasedOn}
          loadingItemId={loadingItemId}
        />
      )}
      <MediaCardRow
        title={DISCOVER.whatsNew}
        onClick={onClick}
        items={uniqueRows.news}
        loading={loadingWhatsNew}
        loadingItemId={loadingItemId}
        hasMore={whatsNew.hasMore}
        loadingMore={whatsNew.loadingMore}
        onLoadMore={() => loadMoreWhatsNew(activeType)}
        onSeeAll={() => setExpanded({ key: 'news', title: DISCOVER.whatsNew })}
      />
      {/* No prepared rows (an older server): People after What's New. */}
      {homeRows.length < 2 && peopleRow}
      {/* Each genre row renders as soon as its own fetch resolves (see
          fetchGenreRows) — rows appear progressively instead of all
          waiting on the slowest one. Grows via scroll/arrow instead of
          being capped to one page (see MediaCardRow's onLoadMore).
          `loading={row.loading}` is what puts a row into its skeleton state
          the instant a Movies/Series switch invalidates it (see
          beginGenreRefresh) — the row stays mounted throughout, it's just
          showing a placeholder until this genre's fetch for the new type
          resolves. */}
      {Object.entries(genreRows).map(([genre, row]) => (
        <MediaCardRow
          key={genre}
          title={genre}
          onClick={onClick}
          items={uniqueRows.genres.get(genre) ?? []}
          loading={!!row.loading}
          loadingItemId={loadingItemId}
          hasMore={row.hasMore}
          loadingMore={row.loadingMore}
          onLoadMore={() => loadMoreGenreRow(genre, activeType)}
          onSeeAll={() => {
            // The row's title adds its genre to Filters; the results start at the top.
            handleGenresChange([...new Set([...(activeFilters.genre ?? []), genre])]);
            document.getElementById('app-content-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      ))}
    </>
  );

  // My library (the NAS files) and IPTV categories (the provider's lists), from Filters: for this
  // page's type on Movies / Series, for both on Home.
  const sourceTypes = fixedType ? [fixedType] : (['movie', 'series'] as const);
  const typeName = (t: 'movie' | 'series') => (fixedType ? '' : ` · ${t === 'movie' ? 'Movies' : 'Series'}`);
  const libraryLinks = [
    ...(onOpenMyLibrary ? sourceTypes.map((t) => ({ label: `My library${typeName(t)}`, note: 'Only the files on your NAS', onClick: () => onOpenMyLibrary(t) })) : []),
    ...(onOpenCategories ? sourceTypes.map((t) => ({ label: `IPTV categories${typeName(t)}`, note: "The provider's own lists", onClick: () => onOpenCategories(t) })) : []),
  ];

  // Filters, and while any is set, a Clear beside it (one press, every filter).
  const filterButton = (
    <div className="flex items-center gap-2">
      {hasActiveFilter && (
        <button
          type="button"
          data-focusable="true"
          onClick={() => {
            applyNextFilters({});
            document.getElementById('app-content-scroll')?.scrollTo({ top: 0 });
          }}
          aria-label="Clear filters"
          title="Clear filters"
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-semibold text-fg-soft transition-colors hover:bg-interaction hover:text-fg"
        >
          <X className="h-4 w-4" />
          Clear
        </button>
      )}
      <DiscoverFilters
        variant="phone"
        iconOnly
        facets={facets}
        activeFilters={activeFilters}
        onFilterChange={handleFilterChange}
        onGenresChange={handleGenresChange}
        links={libraryLinks}
      />
    </div>
  );

  // A row's "See all" (not while filters show their own grid): its titles as a grid.
  const expandedItems = !expanded ? null
    : expanded.key === 'news' ? uniqueRows.news
    : homeRows.find((r) => `home:${r.key}` === expanded.key)?.data ?? [];
  const shownNode = expanded && !hasActiveFilter && expandedItems ? (
    <RowGrid
      title={expanded.title}
      items={expandedItems}
      onClick={onClick}
      loadingItemId={loadingItemId}
      hasMore={expanded.key === 'news' ? whatsNew.hasMore : false}
      loadingMore={expanded.key === 'news' ? whatsNew.loadingMore : false}
      onLoadMore={expanded.key === 'news' ? () => loadMoreWhatsNew(activeType) : undefined}
      onClose={closeExpanded}
    />
  ) : contentNode;

  if (TV) {
    // The Android TV app's Home: the hero over the top half (chips row on it), the rows below;
    // the focused row is brought to the top of the rows (tv/remote.ts, data-tv-scroll="rows").
    return (
      <TvFocusedItemContext.Provider value={onTvFocusItem}>
        <div className="flex h-full min-h-0 flex-1 flex-col">
          <div className="relative h-[52%] shrink-0">
            <TvHero item={tvHero ?? tvDefaultHero}>
              <div className="pt-4">{sectionChips?.(filterButton)}</div>
            </TvHero>
          </div>
          <div id="app-content-scroll" data-tv-scroll="rows" className="hide-scrollbar min-h-0 flex-1 overflow-y-auto px-12 pt-2">
            <div key={contentKey}>{shownNode}</div>
            {/* Room under the last row, so it can come to the top too. */}
            <div className="h-[360px]" aria-hidden="true" />
          </div>
        </div>
      </TvFocusedItemContext.Provider>
    );
  }

  return (
    <div id="app-content-scroll" className="custom-scrollbar h-full min-h-0 flex-1 overflow-y-auto content-transition px-3 sm:px-6">
      {/* No backdrop-blur-sm anywhere in this bar (or its buttons) on purpose —
          AmbientBackdrop now blurs its image at the source (filter:blur() on
          the <img> itself, a one-time cost), so a foreground panel doesn't
          need its own backdrop-filter to look right against it. This also
          eliminates Chromium's nested-backdrop-filter compositing bug that
          caused the sticky-bar flicker — there's no backdrop-filter left
          here to nest. */}
      <div className="sticky top-0 z-30 -mx-3 mb-4 border-b border-white/5 bg-surface-2 px-3 py-2 empty:hidden sm:-mx-6 sm:px-6">
        {sectionChips?.(filterButton)}
      </div>

      <div key={contentKey} className="content-transition">
        {shownNode}
      </div>
    </div>
  );
};

export default DiscoverView;
