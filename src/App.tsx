import IptvOfflineBanner from '@/components/atoms/IptvOfflineBanner';
import LoadingSpinner from '@/components/atoms/LoadingSpinner';
import { lazyImport } from '@/utils/staleBuild';
import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { toast } from 'react-toastify';
import Toaster from '@/components/ui/Toaster';
import 'react-toastify/dist/ReactToastify.css';
import '@/App.css';
import { Redirect, navigate, usePage } from '@/router';
import { useAuth } from '@/context/AuthContext';
import { Loader2 } from '@/components/ui/icons';

import { Header } from '@/components/organisms/layout/Header';
import '@/tv/tv.css';
// The pages, the tabs and the TV apps' screens each have a file of their own (screens.ts).
import {
  CategoryBrowseView, DiscoverView, Home, Login, MainContentGrid, MyListView, PeopleView, SearchView, SportsView, openTab, TvHeader, TvLiveScreen, Verify, warmScreens,
} from '@/screens';
// Lazy — admin-only, rarely visited, and it's a large component tree
// (stats/users/content/settings/logs/API-reference tabs all live
// here). Eagerly bundling it meant every session paid its parse/download
// cost on first load even though most users never open it.
const Admin = React.lazy(lazyImport(() => import('@/components/organisms/admin/Admin')));
// Lazy — only needed once playback actually starts, and its tree pulls in
// the HLS/vidstack player stack, which is one of the heaviest dependencies
// in the app.
import { loadVideoPlayer } from '@/utils/loadVideoPlayer';
const VideoPlayer = React.lazy(lazyImport(loadVideoPlayer));
import ConfirmationModal from '@/components/molecules/ConfirmationModal';
import VariantPickerModal from '@/components/molecules/VariantPickerModal';
import TitlePageLayer from '@/components/organisms/browse/TitlePageLayer';
import ContinueWatching from '@/components/organisms/browse/ContinueWatching';
import TitleMenu from '@/components/organisms/TitleMenu';
import { TitleMenuContext, type TitleMenuExtra } from '@/context/TitleMenuContext';
import { clearResponseCache } from '@/api/responseCache';
import { useAnswersUpdated } from '@/hooks/useAnswersUpdated';
import { useAgedAnswer } from '@/hooks/useAgedAnswer';
import { loadHiddenTitles, clearHiddenTitles } from '@/utils/hiddenTitles';
import type { PeopleKind } from '@/api/endpoints/discover';
import SectionChips, { type HomeSection } from '@/components/molecules/SectionChips';
import ContinueHero from '@/components/organisms/browse/ContinueHero';
import { OpenGenreContext, OpenTitleContext, PersonPageContext } from '@/context/PersonPageContext';
import { pickSharedDiscoverFilters } from '@/utils/sharedDiscoverFilters';
// Lazy — only mounted when a cast or crew member is opened.
const PersonPage = React.lazy(lazyImport(() => import('@/components/organisms/person/PersonPage')));

import { useMediaLibrary, initialContext } from '@/hooks/useMediaLibrary';
import { useDiscover } from '@/hooks/useDiscover';
import { useAppNavigation } from '@/hooks/useAppNavigation';
import { useDiscoverNavigation } from '@/hooks/useDiscoverNavigation';
import { cleanRecentSearches } from '@/hooks/useSearchController';
import { useTVFocus } from '@/hooks/useTVFocus';
import { useCastReceiver } from '@/hooks/useCastReceiver';
import { isTvApp, exitTvApp } from './utils/helpers';
import type { MediaItem } from '@/types';
import { type DiscoverVariant } from '@/api/endpoints/discover';
import { usePart } from '@/themes/registry';
import { CAST } from '@/copy';

function TVPortal({ onShowAdmin }: { onShowAdmin: () => void }) {
  const isTizen = isTvApp(); // Samsung or LG
  const ThemedHeader = usePart('Header', Header);
  const AppHeader = isTizen ? TvHeader : ThemedHeader;
  const AppHero = usePart('Hero', ContinueHero);
  const { user, changePreferences } = useAuth();
  useEffect(() => warmScreens(), []);
  // Cleaned for display too, so fragments saved by older builds disappear at once.
  const recentSearches = useMemo(() => cleanRecentSearches(user?.preferences?.recentSearches || []), [user?.preferences?.recentSearches]);
  const [detailItem, setDetailItem] = useState<MediaItem | null>(null);
  const [isCategoriesOpen, setIsCategoriesOpen] = useState(false);
  // Movies / Series tabs' "Browse by category" on a phone: open the category list, not just the last category.
  const [openCategoryDrawer, setOpenCategoryDrawer] = useState(false);
  const onCategoryDrawerOpened = useCallback(() => setOpenCategoryDrawer(false), []);
  // Home on load, always (owner: the old Movies / Live TV screen showed first).
  const [showDiscover, setShowDiscover] = useState(true);
  const [variantPickerItem, setVariantPickerItem] = useState<MediaItem | null>(null);
  const [variantPickerOptions, setVariantPickerOptions] = useState<DiscoverVariant[]>([]);
  // Track whether the detail modal pushed its own history entry
  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
    isDestructive: false,
  });

  const {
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
    handleContentTypeChange: handleContentTypeChangeRaw,
    setContentType,
    cycleSort,
    handlePageChange,
    toggleFavorite,
    fetchData,
    handleClearWatched,
    cwRefreshKey,
    setCwRefreshKey,
    isPortal,
    addToRecentChannels,

    setItems,
    setContext,
    isRestoringFromHistory,
    setTotalItemsCount,
    vodCategories,
    loadingCategories,
    progressRecords,
    providerKey,
  } = useMediaLibrary(!!detailItem);

  const { recommendations, recommendationsBasedOn, loadingRecommendations, fetchRecommendations, homeRows, genreOrder } = useDiscover();

  // Mirrors DiscoverView's own Movies/Series checkbox state (reported up via
  // onActiveTypeChange) so "Because You Watched" can be based on the
  // most-recently-watched title of just that type when the user has
  // filtered to one — undefined (both selected) keeps the old "most recent
  // watch overall" behavior.
  const [discoverActiveType, setDiscoverActiveType] = useState<'movie' | 'series' | undefined>(undefined);

  // Home's rows; again when a stored copy was shown and the server's differs.
  const homeUpdated = useAnswersUpdated('/v2/home');
  const homeAged = useAgedAnswer('/v2/home');
  useEffect(() => {
    if (user) fetchRecommendations(discoverActiveType);
  }, [user?.id, discoverActiveType, fetchRecommendations, homeUpdated, homeAged]);

  const {
    history,
    resetHistory,
    streamUrl,
    playbackType,
    rawStreamUrl,
    currentItem,
    currentSeriesItem,
    setCurrentSeriesItem,
    resumePlaybackState,
    handleItemClick,
    handleBack,
    closePlayer,
    previewChannel,
    handleNextChannel,
    handlePrevChannel,
    playCastedMedia,
    pushFrame,
    startPlayback,
    playChannel,
    renewLink,
    startChoice,
    focusedIndex,
    setFocusedIndex,
    episodeSnapshot,
    backTargets,
  } = useAppNavigation(
    context,
    items,
    contentType,
    totalItemsCount,
    fetchData,
    isPortal,
    addToRecentChannels,
    setItems,
    setContext,
    setTotalItemsCount,
    isRestoringFromHistory,
    detailItem,
    setDetailItem,
    setCwRefreshKey,
    showDiscover,
    setShowDiscover,
    variantPickerItem,
    variantPickerOptions,
    useCallback((item: MediaItem | null, options: MediaItem[]) => {
      setVariantPickerItem(item);
      setVariantPickerOptions(options as DiscoverVariant[]);
    }, []),
    setContentType
  );

  // No page backdrop any more (owner, 2026-10-22: a plain black-blue page). Views still
  // report their on-screen items; nothing uses them now.
  const mergeBackdropItems = useCallback<(items: MediaItem[]) => void>(() => {}, []);

  const onClearWatched = useCallback(
    () => handleClearWatched(setConfirmModal),
    [handleClearWatched]
  );

  useTVFocus({
    streamUrl,
    items,
    contentType,
    handleBack,
    handlePageChange,
    cycleSort,
    handleContentTypeChange: handleContentTypeChangeRaw,
    handleClearWatched: onClearWatched,
    isConfirmingDelete: confirmModal.isOpen,
    isDetailOpen: !!detailItem,
    isCategoriesOpen: isCategoriesOpen,
    focusedIndex,
    setFocusedIndex,
  });

  const handleContentTypeChange = useCallback(
    (type: 'movie' | 'series' | 'tv') => {
      // A tab (Live TV): a fresh Back history, Back goes Home (see resetHistory).
      resetHistory(true);
      setDetailItem(null);
      setShowDiscover(false);
      handleContentTypeChangeRaw(type);
    },
    [handleContentTypeChangeRaw, resetHistory]
  );

  const {
    discoverLoadingItemId,
    openDiscoverItem,
    handleDiscoverItemClick,
    onSelectVariant,
  } = useDiscoverNavigation({
    startChoice,
    pushFrame,
    fetchData,
    handleContentTypeChangeRaw,
    setCurrentSeriesItem,
    setVariantPickerItem,
    setVariantPickerOptions,
    setDetailItem,
  });

  // Global Search (the TV app's Search tab) lives on the same layer as Discover: a title
  // opened from it is shown over it, and Back returns to the results.
  const [overlayPage, setOverlayPage] = useState<'discover' | 'search' | 'mylist' | 'movies' | 'series' | 'sports' | 'people'>('discover');
  // Browse by category (Movies / Series tabs), the new-layout page over the tab.
  const [categoryType, setCategoryType] = useState<'movie' | 'series' | null>(null);
  // My library (the NAS files) instead of the IPTV categories list.
  const [categoryOnly, setCategoryOnly] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => { setCategoryType(null); }, [overlayPage]);
  const isPeoplePage = showDiscover && overlayPage === 'people';
  // People, opened from a People row (Home, Movies, Shows): whose people, and the page Back returns to.
  const [peopleOpen, setPeopleOpen] = useState<{ kind: PeopleKind; from: 'discover' | 'movies' | 'series' }>({ kind: 'all', from: 'discover' });
  // Sports (plan Phase 6.7) on the same layer; its "Find channel" opens Search on Live TV.
  const isSportsPage = showDiscover && overlayPage === 'sports';
  const [searchLiveQuery, setSearchLiveQuery] = useState<string | undefined>(undefined);
  const isSearchPage = showDiscover && overlayPage === 'search';
  // My List (design Phase 6) lives on the same layer as Discover and Search.
  const isMyListPage = showDiscover && overlayPage === 'mylist';
  // The Movies / Series tabs: Home's layout for one type (design Phase 6.3); their per-category
  // browse (the regular Movies/Series section) opens from its Categories button.
  const typedHome: 'movie' | 'series' | undefined = !showDiscover
    ? undefined
    : overlayPage === 'movies' ? 'movie' : overlayPage === 'series' ? 'series' : undefined;
  // Phones: Movies · Series · People are chips at the top of Home and those pages (the bottom
  // bar is Home, Live TV, Sports, Search, My List).
  const openSection = useCallback((sec: HomeSection) => {
    resetHistory(sec !== 'home');
    setDetailItem(null);
    setCurrentSeriesItem(null);
    setOverlayPage(sec === 'movie' ? 'movies' : sec === 'series' ? 'series' : sec === 'people' ? 'people' : 'discover');
    setShowDiscover(true);
  }, [setDetailItem, setCurrentSeriesItem, setShowDiscover, resetHistory]);
  const goHome = useCallback(() => {
    resetHistory(false);
    setDetailItem(null);
    // A series detail left open (currentSeriesItem) kept its dark tint over Home's rows.
    setCurrentSeriesItem(null);
    setOverlayPage('discover');
    setShowDiscover(true);
  }, [setDetailItem, setCurrentSeriesItem, setShowDiscover, resetHistory]);
  // Back with nothing open, as in the TV app: another tab goes Home; on Home a TV asks for a
  // second press within 2 s to exit (a browser leaves the page by itself).
  const isHome = showDiscover && overlayPage === 'discover';
  const lastRootBack = React.useRef(0);
  useEffect(() => {
    backTargets.current = {
      home: goHome,
      root: () => {
        if (!isHome) { goHome(); return; }
        if (!isTizen) return;
        const now = Date.now();
        if (now - lastRootBack.current < 2000) {
          exitTvApp();
          return;
        }
        lastRootBack.current = now;
        toast.info('Press Back again to exit', { autoClose: 2000, toastId: 'exit-back' });
      },
    };
  }, [backTargets, goHome, isHome, isTizen]);
  const activeSection: HomeSection = typedHome ?? (overlayPage === 'people' ? 'people' : 'home');
  const SectionRow = usePart('SectionRow', SectionChips);
  const sectionChips = (filterButton: React.ReactNode) => (
    <SectionRow
      active={activeSection}
      onSelect={(sec) => (sec === 'people' ? openTab('people', () => openSection(sec)) : openSection(sec))}
      trailing={filterButton}
    />
  );
  // Continue Watching on Home; the Movies / Series tabs show only that type's titles.
  const homeProgress = React.useMemo(
    () => (typedHome ? progressRecords.filter((r) => (Number(r.meta?.is_series) === 1) === (typedHome === 'series')) : progressRecords),
    [progressRecords, typedHome]
  );
  const searchOpenTitle = useCallback(
    (item: MediaItem, isSeries: boolean) => {
      openDiscoverItem({
        ...item,
        type: isSeries ? 'series' : 'movie',
        category: item.category_id != null ? String(item.category_id) : '*',
      } as MediaItem);
    },
    [openDiscoverItem]
  );
  const searchPickVersion = useCallback(
    (display: MediaItem, versions: MediaItem[], isSeries: boolean) => {
      const type = isSeries ? 'series' : 'movie';
      pushFrame();
      setVariantPickerItem({ ...display, type } as MediaItem);
      setVariantPickerOptions(
        versions.map((v) => ({
          ...v,
          type,
          category: v.category_id != null ? String(v.category_id) : '*',
          // version_label: the server's short label ("Hindi 1080p", "Local · Malayalam 4K").
          variantLabel: String(v.version_label || v.name || v.title || ''),
        })) as DiscoverVariant[]
      );
    },
    [pushFrame]
  );
  // A cast or crew member's page, over everything else (opened from a title's header).
  const [personId, setPersonId] = useState<number | null>(null);
  const closePerson = useCallback(() => setPersonId(null), []);
  // A title opened from a person's page: Back from it returns to that page, not past it.
  const [personReturn, setPersonReturn] = useState<number | null>(null);
  const openPersonTitle = useCallback(
    async (item: MediaItem) => {
      if (personId != null) setPersonReturn(personId);
      if (await handleDiscoverItemClick(item)) setPersonId(null);
    },
    [handleDiscoverItemClick, personId]
  );

  const titleOpen = !!detailItem || !!currentSeriesItem || !!variantPickerItem || !!streamUrl;
  const titleWasOpen = React.useRef(false);
  useEffect(() => {
    if (titleOpen) { titleWasOpen.current = true; return; }
    if (titleWasOpen.current && personReturn != null) {
      setPersonId(personReturn);
      setPersonReturn(null);
    }
    titleWasOpen.current = false;
  }, [titleOpen, personReturn]);
  // Leaving for another tab forgets the way back to the person.
  useEffect(() => { setPersonReturn(null); }, [overlayPage]);

  // The title menu (hold / right-click / ⋯ on a card): My List, watched, not interested.
  const [titleMenu, setTitleMenu] = useState<{ item: MediaItem; extra?: TitleMenuExtra } | null>(null);
  // The viewer's Not interested list, for Home's rows (utils/hiddenTitles.ts).
  useEffect(() => { if (user?.id) void loadHiddenTitles(); else clearHiddenTitles(); }, [user?.id]);
  const openTitleMenu = useCallback((item: MediaItem, extra?: TitleMenuExtra) => setTitleMenu({ item, extra }), []);
  // After an action: Home's rows and Continue Watching come again from the server.
  const onTitlesChanged = useCallback(() => {
    clearResponseCache();
    fetchRecommendations(discoverActiveType);
    setCwRefreshKey((k) => k + 1);
  }, [fetchRecommendations, discoverActiveType, setCwRefreshKey]);

  // More Like This on a detail page opens titles the way a person's page does. The playing
  // title is read through a ref: the context (and every card using it) stays the same object
  // while playback moves from title to title.
  const currentItemRef = React.useRef(currentItem);
  currentItemRef.current = currentItem;
  const openTitle = React.useMemo(
    () => ({
      open: (item: MediaItem) => void openPersonTitle(item),
      openPage: async (item: MediaItem) => { await openDiscoverItem(item); },
      // The player's Settings → Version: the variant's own file, from the same place.
      playVersion: (version: MediaItem, at: number) =>
        startPlayback(
          {
            ...version,
            id: String(version.id).replace(/^movie_/, ''),
            catalogId: String(version.id),
            category_id: version.category ?? '*',
            title: currentItemRef.current?.title || version.title,
            is_playable_movie: true,
          } as MediaItem,
          at
        ),
      loadingItemId: discoverLoadingItemId,
    }),
    [openPersonTitle, openDiscoverItem, startPlayback, discoverLoadingItemId]
  );

  const openSearchPage = useCallback(() => {
    resetHistory(true);
    setDetailItem(null);
    setCurrentSeriesItem(null);
    setSearchLiveQuery(undefined);
    setOverlayPage('search');
    setShowDiscover(true);
  }, [resetHistory, setDetailItem, setCurrentSeriesItem, setShowDiscover]);
  // Cmd+K (Ctrl+K elsewhere) opens Search from anywhere but the player, as in most apps.
  useEffect(() => {
    if (isTizen) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k' || streamUrl) return;
      e.preventDefault();
      openTab('search', openSearchPage);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isTizen, streamUrl, openSearchPage]);

  // A genre on a title's page: Movies (or Shows) filtered to it, the title's page closed.
  const openGenre = useCallback(
    (genre: string, type: 'movie' | 'series') => {
      pickSharedDiscoverFilters({ genre: [genre] });
      setPersonId(null);
      openSection(type);
    },
    [openSection]
  );

  const searchPlayChannel = useCallback((channel: MediaItem) => {
    // Sports, Search and My List can tune a channel from any browsing tab. The TV library loads
    // behind the player (next/previous channel need it) without saving Live TV as the preferred tab.
    if (playChannel(channel)) handleContentTypeChangeRaw('tv', false);
  }, [playChannel, handleContentTypeChangeRaw]);
  const setRecentSearches = useCallback(
    (change: (now: string[]) => string[]) =>
      void changePreferences((now) => ({ recentSearches: change(now.recentSearches || []) })),
    [changePreferences]
  );

  const scrollPositionRef = React.useRef(0);

  React.useEffect(() => {
    if (streamUrl) {
      scrollPositionRef.current = window.scrollY || document.documentElement.scrollTop;
    } else if (scrollPositionRef.current > 0) {
      const savedPosition = scrollPositionRef.current;
      setTimeout(() => {
        window.scrollTo(0, savedPosition);
      }, 100);
      scrollPositionRef.current = 0;
    }
  }, [streamUrl]);

  const { castStateOf } = useCastReceiver({
    playCastedMedia,
  });

  const currentTitle = React.useMemo(() => {
    if (streamUrl) return 'Now Playing';

    // Discover manages its own browsing state entirely separately from the
    // shared Movies/Series `context` (facets/whatsNew/genreRows live in
    // useDiscover, not here) — so without this check, the header just kept
    // showing whatever category title was last active on Movies/Series
    // (e.g. "HINDI | NEW RELEASE") the whole time Discover was open, since
    // nothing about switching to Discover ever touches `context`.
    const isDiscoverBrowsing =
      showDiscover && !detailItem && !(currentSeriesItem && contentType === 'series');
    if (isDiscoverBrowsing) {
      if (overlayPage === 'search') return 'Search';
      if (overlayPage === 'mylist') return 'My List';
      if (overlayPage === 'sports') return 'Sports';
      if (overlayPage === 'people') return CAST.title;
      if (overlayPage === 'movies') return 'Movies';
      if (overlayPage === 'series') return 'Series';
      return 'Discover';
    }

    // openDiscoverItem's series branch calls fetchData (updating
    // context.parentTitle correctly), but its movie branch never touches
    // context at all — only setDetailItem. Falling through to
    // context.parentTitle for an open movie detail then shows whatever was
    // last active on the regular Movies/Series context (stale category
    // title), not the movie actually open. detailItem's own title is always
    // right regardless of which path opened it (Discover or the regular
    // grid), so read it directly instead of going through context.
    if (detailItem) return detailItem.title || detailItem.name || 'Details';

    const isRoot =
      (!context.category || context.category === '*') &&
      !context.search &&
      !context.movieId &&
      !context.seasonId;

    if (isRoot) {
      return contentType === 'tv'
        ? 'TV'
        : contentType === 'series'
          ? 'Series'
          : 'Movies';
    }

    return context.parentTitle || 'Browse';
  }, [streamUrl, context, contentType, showDiscover, overlayPage, detailItem, currentSeriesItem]);

  const onSelectCategory = useCallback(
    (categoryId: string, categoryTitle: string) => {
      setDetailItem(null);
      const newContext = {
        ...initialContext,
        category: categoryId,
        parentTitle:
          categoryId === '*'
            ? contentType === 'movie'
              ? 'Movies'
              : 'Series'
            : categoryTitle,
        contentType,
      };
      fetchData(newContext);
    },
    [contentType, fetchData]
  );

  // The title pages and the per-category grid (one component: see MainContentGrid).
  // Its file comes right after the first screen's (screens.ts): the spinner is for whoever is quicker.
  const titleGrid = (
    <React.Suspense fallback={<div className="h-full min-h-[60vh]"><LoadingSpinner /></div>}>
    <MainContentGrid
      items={items}
      epgData={epgData}
      currentSeriesItem={currentSeriesItem}
      loading={loading}
      error={error}
      paginationError={paginationError}
      context={context}
      contentType={contentType}
      totalItemsCount={totalItemsCount}
      handleItemClick={handleItemClick}
      handlePageChange={handlePageChange}
      channelGroups={channelGroups}
      handleBack={handleBack}
      cwRefreshKey={cwRefreshKey}
      setCwRefreshKey={setCwRefreshKey}
      fetchData={fetchData}
      isRestoringFromHistory={isRestoringFromHistory.current}
      vodCategories={vodCategories}
      loadingCategories={loadingCategories}
      onSelectCategory={onSelectCategory}
      favorites={favorites}
      recentChannels={recentChannels}
      progressRecords={progressRecords}
      providerKey={providerKey}
      isCategoriesOpen={isCategoriesOpen}
      setIsCategoriesOpen={setIsCategoriesOpen}
      openCategoryDrawer={openCategoryDrawer}
      onCategoryDrawerOpened={onCategoryDrawerOpened}
      detailItem={detailItem}
      onCloseDetail={handleBack}
      onPlayDetailItem={startPlayback}
      hideCategorySidebar={showDiscover}
      onBackdropItemsChange={mergeBackdropItems}
    />
    </React.Suspense>
  );
  const titleOpenOnHome = showDiscover && (!!detailItem || (!!currentSeriesItem && contentType === 'series'));

  return (
    <PersonPageContext.Provider value={setPersonId}>
    <TitleMenuContext.Provider value={openTitleMenu}>
    <OpenTitleContext.Provider value={openTitle}>
    <OpenGenreContext.Provider value={openGenre}>
      {streamUrl ? (
        <React.Suspense
          fallback={
            <div className="flex h-screen w-full items-center justify-center bg-black">
              <Loader2 className="h-8 w-8 animate-spin text-white/60" />
            </div>
          }
        >
        <VideoPlayer
          key={playbackType}
          streamUrl={streamUrl}
          rawStreamUrl={rawStreamUrl}
          onBack={closePlayer}
          onLinkRefused={renewLink}
          itemId={currentItem?.id || null}
          seasonId={context.seasonId}
          categoryId={context.category}
          context={context}
          contentType={playbackType}
          mediaId={
            playbackType === 'movie' ? currentItem?.id ?? null
              : playbackType === 'series' ? currentSeriesItem?.id ?? context.movieId : null
          }
          item={currentItem}
          seriesItem={playbackType === 'series' ? currentSeriesItem : null}
          channels={playbackType === 'tv' ? items : undefined}
          episodes={playbackType === 'series' ? episodeSnapshot : undefined}
          channelInfo={playbackType === 'tv' ? currentItem : null}
          previewChannelInfo={playbackType === 'tv' ? previewChannel : null}
          onNextChannel={handleNextChannel}
          onPrevChannel={handlePrevChannel}
          onChannelSelect={handleItemClick}
          onEpisodeSelect={startPlayback}
          epgData={epgData}
          channelGroups={channelGroups}
          favorites={favorites}
          recentChannels={recentChannels}
          toggleFavorite={toggleFavorite}
          initialPlaybackState={
            resumePlaybackState || castStateOf(currentItem)
          }
        />
        </React.Suspense>
      ) : (
        <div className="flex h-screen flex-col overflow-hidden app-bg font-sans text-fg-soft">
          <div className="flex min-h-0 w-full flex-1 flex-col pb-16 sm:pb-0">
            {/* The TV's has a file of its own: the whole page waits for it (App's route). */}
            <AppHeader
              currentTitle={currentTitle}
              contentType={contentType}
              handleContentTypeChange={handleContentTypeChange}
              isDiscoverActive={showDiscover && overlayPage === 'discover'}
              isSearchActive={isSearchPage}
              isMyListActive={isMyListPage}
              typedHome={typedHome}
              onSelectTypedHome={(t) => {
                resetHistory(true);
                setDetailItem(null);
                setCurrentSeriesItem(null);
                setOverlayPage(t === 'movie' ? 'movies' : 'series');
                setShowDiscover(true);
              }}
              onSelectMyList={() => openTab('mylist', () => {
                resetHistory(true);
                setDetailItem(null);
                setCurrentSeriesItem(null);
                setOverlayPage('mylist');
                setShowDiscover(true);
              })}
              onSelectSearch={() => openTab('search', openSearchPage)}
              isPeopleActive={isPeoplePage}
              onSelectPeople={() => openTab('people', () => openSection('people'))}
              isSportsActive={isSportsPage}
              onSelectSports={() => openTab('sports', () => {
                resetHistory(true);
                setDetailItem(null);
                setCurrentSeriesItem(null);
                setOverlayPage('sports');
                setShowDiscover(true);
              })}
              onSelectDiscover={goHome}
              showAdmin={false}
              setShowAdmin={onShowAdmin}
              handleClearWatched={onClearWatched}
              streamUrl={streamUrl}
              historyLength={history.length}
              handleBack={handleBack}
            />

            <main className="relative min-h-0 flex-1">
              <IptvOfflineBanner />
              {/* No rotating backdrop any more (owner: a plain black-blue page reads better). */}
              {/* One for all four, and always here: with openTab the page shown stays until the next one is there. */}
              <React.Suspense fallback={null}>
              {isSearchPage && (
                <SearchView
                  // A new "Find channel" query starts a fresh search.
                  key={searchLiveQuery ?? 'search'}
                  liveQuery={searchLiveQuery}
                  recentSearches={recentSearches}
                  onRecentSearchesChange={setRecentSearches}
                  onOpenTitle={searchOpenTitle}
                  onPickVersion={searchPickVersion}
                  onPlayChannel={searchPlayChannel}
                  onOpenDiscoverTitle={handleDiscoverItemClick}
                  isTizen={isTizen}
                />
              )}
              {isPeoplePage && (
                <PeopleView
                  kind={peopleOpen.kind}
                  covered={personId != null || titleOpenOnHome}
                  onClose={() => setOverlayPage(peopleOpen.from)}
                />
              )}
              {isSportsPage && (
                <SportsView
                  onPlayChannel={searchPlayChannel}
                  onFindChannel={(q) => openTab('search', () => {
                    setSearchLiveQuery(q);
                    setOverlayPage('search');
                  })}
                />
              )}
              {isMyListPage && (
                <MyListView
                  onClick={handleDiscoverItemClick}
                  loadingItemId={discoverLoadingItemId}
                  active={!detailItem && !(currentSeriesItem && contentType === 'series')}
                  favorites={favorites}
                  toggleFavorite={toggleFavorite}
                  onPlayChannel={searchPlayChannel}
                  onChanged={onTitlesChanged}
                />
              )}
              </React.Suspense>
              <React.Suspense fallback={null}>
              {showDiscover && categoryType && (
                // IPTV categories and My library stay as they are: no title menu there (owner).
                <TitleMenuContext.Provider value={null}>
                <CategoryBrowseView
                  key={`${categoryType}:${categoryOnly?.id ?? 'list'}`}
                  type={categoryType}
                  only={categoryOnly ?? undefined}
                  onOpenTitle={searchOpenTitle}
                  onClose={() => { setCategoryType(null); setCategoryOnly(null); }}
                />
                </TitleMenuContext.Provider>
              )}
              </React.Suspense>
              {showDiscover && (overlayPage === 'discover' || !!typedHome) && (
                <React.Suspense fallback={null}>
                  <div className={categoryType ? 'hidden' : 'contents'}>
                  <DiscoverView
                    // A fresh view per tab: Home, Movies and Series each keep their own filters.
                    key={overlayPage}
                    fixedType={typedHome}
                    sectionChips={sectionChips}
                    continueWatching={
                      <>
                        {/* TV apps: the hero shows the title the remote is on (tv/TvHero), so the
                            last one watched is the row's first card, as in the Android TV app. */}
                        {!isTizen && <AppHero progressRecords={homeProgress} onResume={handleItemClick} />}
                        <ContinueWatching
                          onClick={handleItemClick}
                          skipFirst={!isTizen}
                          progressRecords={homeProgress}
                          onProgressChanged={() => setCwRefreshKey((prev) => prev + 1)}
                        />
                      </>
                    }
                    onOpenCategories={(t) => openTab('categories', () => { setCategoryOnly(null); setCategoryType(t); })}
                    onOpenMyLibrary={(t) => openTab('categories', () => { setCategoryOnly({ id: 'local', title: 'My library' }); setCategoryType(t); })}
                    onClick={handleDiscoverItemClick}
                    recommendations={recommendations}
                    recommendationsBasedOn={recommendationsBasedOn}
                    loadingRecommendations={loadingRecommendations}
                    homeRows={homeRows}
                    genreOrder={genreOrder}
                    loadingItemId={discoverLoadingItemId}
                    onActiveTypeChange={setDiscoverActiveType}
                    onBackdropItemsChange={mergeBackdropItems}
                    covered={personId != null || titleOpenOnHome}
                    onOpenPeople={(kind) => openTab('people', () => {
                      setPeopleOpen({ kind, from: overlayPage === 'movies' ? 'movies' : overlayPage === 'series' ? 'series' : 'discover' });
                      setOverlayPage('people');
                    })}
                  />
                  </div>
                </React.Suspense>
              )}
              {/* Discover keeps showDiscover=true when opening a title (see
                  openDiscoverItem) instead of switching sections — MainContentGrid
                  is reused as-is for the actual detail-page rendering (identical
                  behavior to the regular Movies/Series flow, zero duplicated logic),
                  just layered on top as an overlay instead of replacing Discover's
                  rows underneath. Closing the detail (Back) clears detailItem/
                  currentSeriesItem, this stops rendering, and Discover's rows are
                  revealed again exactly as they were — no remount, scroll position
                  preserved. */}
              {/* The wrapper below is fixed, not absolute — absolute only covered
                  main's own content box (inset below the header, inside the
                  page's padding), which left a hard-edged rectangle visible
                  against the full-viewport AmbientBackdrop around it — fixed
                  inset-0 on JUST the tint layer matches AmbientBackdrop's own
                  coverage exactly, so there's no seam. Solid near-opaque
                  tint, not backdrop-blur-sm — this is obscuring Discover's own
                  sharp poster cards behind it (not the ambient image), and a
                  plain opacity layer does that without the GPU cost/flicker
                  risk of a full-viewport blur filter. Split from the actual
                  content wrapper below on purpose — putting fixed inset-0 on
                  the content wrapper too (an earlier version of this) made
                  the detail card start at the literal top of the viewport
                  instead of below the header, since `fixed` ignores <main>'s
                  layout position entirely; the translucent header then showed
                  the card's content bleeding through it. */}
              {/* Gated on the SAME condition as the content wrapper below, not
                  just showDiscover — otherwise this tint stayed visible the
                  entire time Discover was open, even while just browsing its
                  rows with no detail open, darkening the whole page like it
                  was permanently behind a modal. */}
              {/* Phones and computers: the title's own page over everything (TitlePageLayer). */}
              {showDiscover && !isTizen && (
                <TitlePageLayer
                  open={titleOpenOnHome}
                  pageKey={detailItem ? `movie:${detailItem.id}` : `series:${currentSeriesItem?.id ?? ''}:${context.seasonId ?? ''}`}
                  onBack={handleBack}
                >
                  {titleOpenOnHome ? titleGrid : null}
                </TitlePageLayer>
              )}
              {isTizen && titleOpenOnHome && <div className="fixed inset-0 z-40 bg-black/90 animate-in fade-in duration-300" />}
              {/* The TV apps' Live TV (the Android TV app's screen): groups, channels, what's on. */}
              {isTizen && !showDiscover && contentType === 'tv' && (
                <React.Suspense fallback={null}>
                <TvLiveScreen
                  channels={items}
                  groups={channelGroups}
                  epg={epgData}
                  favorites={favorites}
                  recentChannels={recentChannels}
                  onPlay={handleItemClick}
                  onToggleFavorite={toggleFavorite}
                />
                </React.Suspense>
              )}
              {!(isTizen && !showDiscover && contentType === 'tv') && (!showDiscover || (isTizen && titleOpenOnHome)) && (
              <div className={showDiscover ? 'absolute inset-0 z-40' : 'h-full'} data-tv-layer={showDiscover ? '' : undefined}>
              {titleGrid}
              </div>
              )}
            </main>
          </div>
        </div>
      )}

      <ConfirmationModal
        isOpen={confirmModal.isOpen}
        title={confirmModal.title}
        message={confirmModal.message}
        onConfirm={confirmModal.onConfirm}
        onCancel={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
        isDestructive={confirmModal.isDestructive}
      />

      <VariantPickerModal
        isOpen={!!variantPickerItem}
        title={variantPickerItem?.title || variantPickerItem?.name || ''}
        variants={variantPickerOptions}
        onSelect={onSelectVariant}
        // Routes through handleBack (not a direct state clear) so the frame
        // pushed when the picker opened gets popped too — otherwise it'd sit
        // stale on the stack and a later, unrelated Back press would
        // incorrectly reopen this exact picker again.
        onClose={handleBack}
      />

      {personId != null && !streamUrl && (
        <React.Suspense fallback={null}>
          <PersonPage id={personId} onClose={closePerson} onOpenTitle={openPersonTitle} loadingItemId={discoverLoadingItemId} />
        </React.Suspense>
      )}
      {titleMenu && (
        <TitleMenu
          item={titleMenu.item}
          extra={titleMenu.extra}
          onClose={() => setTitleMenu(null)}
          onChanged={onTitlesChanged}
        />
      )}
    </OpenGenreContext.Provider>
    </OpenTitleContext.Provider>
    </TitleMenuContext.Provider>
    </PersonPageContext.Provider>
  );
}

/** While the sign-in state or a page's file is on its way. */
const PageLoading = () => (
  <div className="min-h-screen app-bg flex justify-center items-center font-sans text-fg-soft">
    <Loader2 className="w-8 h-8 animate-spin text-accent" />
  </div>
);

/** A page whose file may still be on its way. */
const page = (content: React.ReactNode) => <React.Suspense fallback={<PageLoading />}>{content}</React.Suspense>;

interface ProtectedRouteProps {
  children: React.ReactNode;
  adminOnly?: boolean;
}

function ProtectedRoute({ children, adminOnly = false }: ProtectedRouteProps) {
  const { isLoggedIn, user, loading } = useAuth();

  if (loading) return <PageLoading />;

  if (!isLoggedIn) {
    const dest = isTvApp() ? '/login' : '/home';
    return <Redirect to={dest} />;
  }

  if (adminOnly && user?.role !== 'admin') {
    return <Redirect to="/" />;
  }

  return <>{children}</>;
}

export default function App() {
  const address = usePage();

  return (
    <>
      {/* One place for every page: React keeps a page's state while only its query changes. */}
      {address === '/home' ? page(<Home />)
        : address === '/login' || address === '/reset-password' ? page(<Login />)
        : address === '/verify' ? page(<Verify />)
        : address === '/' ? (
          <ProtectedRoute>
            {page(<TVPortal onShowAdmin={() => navigate('/admin')} />)}
          </ProtectedRoute>
        ) : address === '/admin' ? (
          <ProtectedRoute adminOnly>
            <div className="min-h-screen app-bg pt-6 text-left font-sans text-fg-soft md:pt-10">
              <React.Suspense
                fallback={
                  <div className="flex h-screen w-full items-center justify-center">
                    <Loader2 className="h-8 w-8 animate-spin text-white/60" />
                  </div>
                }
              >
                <Admin onBack={() => navigate('/')} />
              </React.Suspense>
            </div>
          </ProtectedRoute>
        ) : <Redirect to="/" />}
      <Toaster />
    </>
  );
}
