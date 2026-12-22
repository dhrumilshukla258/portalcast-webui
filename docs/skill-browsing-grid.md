# Portal-Native Browsing and Detail UI

Covers the screens of the portal-native (non-Discover, non-admin, non-auth) app: `MainContentGrid.tsx` and what it switches between (`MovieDetailPage.tsx`, `SeriesOverviewPage.tsx`, `SeasonEpisodesPage.tsx`, `ContinueWatching.tsx`), plus the shared primitives (`MediaCard.tsx`, `EpisodeAccordionRow.tsx`, `MediaInfoHeader.tsx`) and global search. The data layer these use (`fetchData`, `context`, request sequencing, history frames, playback resolution) is `useAppNavigation.ts` / `useMediaLibrary.ts`, covered in `skill-video-playback.md`.

All paths are under `src/components/` unless noted. Pages are in `organisms/browse/`, the card in `molecules/`, `MediaInfoHeader.tsx` in `organisms/video/`, the discover pieces in `organisms/discover/`.

## `MainContentGrid.tsx`: which page renders

Three booleans decide it (`MainContentGrid.tsx`, above `viewKey`):

```ts
const isMovieDetail = contentType === 'movie' && !!detailItem;
const isSeriesOverview = contentType === 'series' && !!context.movieId && !context.seasonId && !!currentSeriesItem;
const isSeasonEpisodes = contentType === 'series' && !!context.movieId && !!context.seasonId && !!currentSeriesItem;
```

`detailItem` is app-level state outside `context` and drives only the movie page. The series pages are keyed on `context` (`movieId` / `seasonId`). In a TV app (`isTizen`) the first two booleans render `TvMovieDetail` / `TvSeriesDetail` (`src/tv/`) instead.

`SeasonEpisodesPage` / `isSeasonEpisodes` is not reached in normal use. `SeriesOverviewPage` shows seasons as inline tabs and never calls its `onSelectSeason` prop. The only `fetchData` call that sets `seasonId` is the `item.is_season` branch of `handleItemClick`, and `context.movieId` and `currentSeriesItem` are always set together, so `isSeriesOverview` wins first. Before deleting the page or building on it, re-grep the `seasonId` setters and `is_season`.

`src/components/organisms/browse/main-content-grid/` holds the presentational pieces: `MediaGrid.tsx`, `GridFooter.tsx`, `CategorySidebar.tsx`, `MobileCategoryDrawer.tsx`. `MainContentGrid.tsx` owns the state and effects.

- The scroll-reset effect (`contentScrollRef`) depends on `[detailItem, context.movieId, context.seasonId]`. It does not depend on `category` or `search`. A new detail-like view keyed on another `context` field must be added there.
- `viewKey` is built from `context` fields only (`contentType`, `category`, `movieId`, `seasonId`, `search`), not `detailItem`. Opening a movie page does not remount the wrapper or replay `content-transition`; drilling into a series does. This asymmetry is intended.
- `enrichedItems` (episodes inherit description, director, actors, year and ratings from `currentSeriesItem`) applies only to the flat `isEpisodeList` grid path, not to `SeriesOverviewPage`'s own list.

## `SeriesOverviewPage.tsx` and `useSeasonEpisodes.ts`

The season tabs and episode list fetch through `hooks/useSeasonEpisodes.ts`, which calls `getSeries()` directly. There is no `fetchData`, no `context` change and no `fetchRequestRef`. Because `context.seasonId` stays unset, the hook stamps `season_id` on each episode so `startPlayback` resolves the right season.

- Seasons sort with Season 1 first and Specials (season 0) last (`seasonNumberOf` in `utils/seasonNumber.ts`: `season_number`, else `number`, else "Season N" / "SN" in the name, else list position; never the first number in the name).
- The page opens on the season being watched (from the series' progress row), else the first season.
- A season of up to `MAX_EPISODE_PAGES = 15` pages (the TV app's limit) loads whole, 2 pages at a time (`utils/seasonPages.ts`). A failed refresh keeps the list, and a page still on its way when another season is picked is dropped. Episodes are always in episode order (`inEpisodeOrder`: the number in the name, else `episode_num`, else the place in the list; the TV app's `sortEpisodes`; cases in `tests/shared-cases/episode-order.json`), also after more pages load. A longer season loads page 1 and pages more on scroll (`IntersectionObserver` sentinel, `rootMargin: '400px'`).
- The resumed episode is found by `findResumeEpisode` (`utils/resumeEpisode.ts`: the episode's id, playback ids, then title). The hook loads more pages (up to `MAX_EPISODE_PAGES`) until it appears; the page scrolls to it, marks it and focuses it.
- Every `getSeries()` call passes `category` (`seriesItem.category_id` or `*`). Without it the API returns no episodes. A new call site must pass it too.
- Season switches are guarded by a `cancelled` flag in the effect. `loadMore` is not: a load-more still in flight when the user switches seasons appends the old season's page to the new list.

## Images

Image URLs are `item.screenshot_uri` when it starts with `http`, else `${baseUrl}/api/images${item.screenshot_uri}`. The server rewrites upstream images to its signed proxy (`/api/images/proxy?...`) or a relative `/api/images/...` path and strips provider URL fields from catalog items, so an absolute value is that proxy or the TMDB image host. Never put a provider URL in a client-facing field.

## `MediaCard.tsx`

- Two layouts: a TV-app poster (art, rating top right, caption under it) and the web card with hover scale, an optional "More" button (title menu) and `ChannelBadge` for `network`. A theme can replace the web card (`usePart('Card', ...)`); TV apps always use the classic one.
- Fallback when there is no poster or it fails (`imageError`, reset when `screenshot_uri` changes): initials (`displayTitle.substring(0, 2).toUpperCase()`, `??` for a blank title) on a gradient tile. The poster uses native `loading="lazy"`; there is no backdrop layer.
- Top right: a `Local` / `Local · 4K` badge for local-library items, else the rating (`ratingLabel(item.rating_best)`: the server's text as it is, "8" or "8.4", as the TV app shows it), hidden once completed (a green dot shows instead).
- IPTV offline (`utils/iptvHealth.ts`): cards of IPTV titles dim to 35% opacity; local items stay bright.
- `isLoading` (Discover's "resolving this click" spinner) also gates the click handler, so a second click cannot start a second resolve.

## `ContinueWatching.tsx`

It never fetches its list. It takes `progressRecords` from the app-level cache (`useMediaLibrary`) and derives items with `continueItemsOf`. "Refresh" means the parent re-renders it with new records (`cwRefreshKey` in `MainContentGrid` props, incremented by `onProgressChanged`).

Its one fetch is `handleDismiss`: `progressWriter.removeCard` (which rows: `removalOf` in `utils/showProgress.ts`; finished episodes keep their marks, a movie's card touches no series row). This runs only on an explicit remove. The × opens a confirm dialog ("Remove it from Continue Watching?") with Cancel focused; the title menu's "Remove from Continue Watching" removes at once. `skipFirst` drops the first item when the Home hero (`ContinueHero`) already shows it. The card text comes from `cw_*` fields built in `utils/continueItems.ts`, kept apart from the composed `title` so a resume does not re-derive a series name from the display string.

## `MediaInfoHeader.tsx`

One component renders both detail pages. `MovieDetailPage` passes `onPlay`; `SeriesOverviewPage` passes `trailerKey`, `metaExtra` (season count) and `creditLabel="Created by"`, but no `onPlay`, since a series has per-episode play buttons in `children`. The Play / Trailer block renders when either exists, and `data-default-focus` moves to the Trailer button when `onPlay` is absent. `SeasonEpisodesPage` has its own smaller header instead.

## Global search: `organisms/search/SearchView.tsx`

The header's first tab. One query (400 ms debounce, 2+ characters) runs `getMedia` and `getSeries` with `category: '*'`, searches people, and matches live channels from the channel list locally (`MAX_CHANNELS = 60`). Tabs: All, Movies, Series, People, Live TV (the chosen tab is saved in localStorage). Results group a title's versions by the server's `title_key` and show its `clean_name`; one version opens directly, several open `VariantPickerModal`, and a group card shows "N versions". Recent searches are kept in user preferences; only an explicit choice (Enter, a result, a recent search) is saved. It renders on the same layer as Discover (`overlayPage` in `App.tsx`), so a title opens over it and Back returns to the results.

## Episode rows: `molecules/EpisodeAccordionRow.tsx`

Number, a 16:9 still when there is one (else the show's dimmed backdrop or poster), the title with number prefix and air date removed (`utils/episodeInfo.ts`, the same rules as the TV app's `EpisodeInfo.kt`), a line of "Continue watching" / air date / runtime / "Watched", and a two-line description. An episode with no still and no description is one text line.

## Key files

- `organisms/browse/MainContentGrid.tsx`, `organisms/browse/main-content-grid/*`
- `organisms/browse/MovieDetailPage.tsx`, `SeriesOverviewPage.tsx`, `SeasonEpisodesPage.tsx` (not reached)
- `organisms/browse/ContinueWatching.tsx`, `continueCard.ts`, `ContinueHero.tsx`
- `organisms/search/SearchView.tsx`
- `molecules/MediaCard.tsx`, `molecules/EpisodeAccordionRow.tsx`
- `organisms/video/MediaInfoHeader.tsx`
- `src/hooks/useSeasonEpisodes.ts`, `src/utils/seasonNumber.ts`, `src/utils/resumeEpisode.ts`, `src/utils/episodeInfo.ts`
