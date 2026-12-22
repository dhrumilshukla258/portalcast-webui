# Discover

Covers the Discover surface: `useDiscover.ts`, `DiscoverView.tsx`, `DiscoverFilters.tsx`, `RecommendedRow.tsx`, `MediaCardRow.tsx`, `VariantPickerModal.tsx`, `useDiscoverNavigation.ts`, `PersonPage.tsx` and `api/endpoints/discover.ts`. Server counterpart: the `ContentMeta` catalog (facets, browse, rows, recommendations, variants, home).

## What Discover is

A browsing surface driven by the server's `ContentMeta` catalog, layered over the portal-native Movies/Series grids (`MainContentGrid.tsx`, `useMediaLibrary.ts`). Its cards carry `movie_` / `series_` prefixed ids, so they must be resolved before they can open a detail page or play (`openDiscoverItem`, below).

`useDiscover.ts` is separate from `useMediaLibrary.ts`: facets, browse and row state is its own concern, and `useMediaLibrary.ts` already has effect-ordering hazards of its own (`restoredForRef`, `fetchRequestRef`).

Discover never fills `useMediaLibrary`'s `items` / `context`. `useNavigationHistory.ts` `applyFrame` must exclude Discover frames from its empty-placeholder refetch (`!frame.showDiscover`), or every Back onto Discover refetches.

## Opening a card: `useDiscoverNavigation.ts`

Discover cards lack the `is_series` / `is_playable_movie` flags that `handleItemClick` needs, so they never go through it. `openDiscoverItem(item)` strips the prefix to get the portal id and calls `getMedia` / `getSeries` with `item.category` (falling back to `*`; an empty answer retries once with `*`). Then it opens the detail page. Rules in that code:

1. For a series, `res.data` is the season list and `res.data[0]` is a season. The series item is built from Discover's own `item` (`id` = raw id, `catalogId` = prefixed id, `is_series: 1`), never from the response.
2. For a movie, the resolved file's name is often a quality label. `res.data[0]` is spread over `item`, then the clean title, poster, `actors` and `director` from `item` win when the file's are empty, and `titleOwnFields(item)` (rating, IMDb id, backdrops, trailer key) is re-applied.
3. The file's `category_id` can differ from the category that resolved it. `resolveCategory` is stamped on afterwards.
4. `handleContentTypeChangeRaw` only takes effect next render, so the type is passed to `fetchData` explicitly.
5. `setShowDiscover(false)` is not called. `MainContentGrid` renders as an overlay over Discover (`absolute inset-0 z-40` in `App.tsx`), and Back drops it with Discover's rows untouched, no refetch.
6. On failure it shows the toast `Couldn't open "<title>"` (`DISCOVER.couldntOpen`).

`handleDiscoverItemClick` calls `getDiscoverVariants(item.id)` first. More than one variant opens `VariantPickerModal` (each version's label split by `utils/variantLabels.ts` into a large language part and small chips, the TV app's `VariantLabels` rule; cases in `tests/shared-cases/variant-labels.json`) after a `pushFrame()`; if the variants call fails or returns one, it opens the item directly. `onSelectVariant` calls `openDiscoverItem`, which clears the picker state after its own `pushFrame()`, so Back from the detail page reopens the picker. The variant label comes from `DiscoverVariant.variantLabel`.

## Rows: `useDiscover.ts`

- `fetchGenreRows` loads all genre rows in one request, `getDiscoverRows` (`GET /v2/discover/rows?genres=a,b,c&type=`). If that fails (older server), `fetchGenreRowsOneByOne` loads them per genre with `GENRE_FETCH_CONCURRENCY = 2`. The cap keeps Discover from saturating the server's shared I/O pool and stalling playback.
- `DiscoverView` shows `TOP_GENRE_COUNT = 10` genre rows: the viewer's `genreOrder` first, then the rest by facet count.
- `fetchRecommendations` asks `GET /v2/home` (`getHome`). Its prepared rows render as `MediaCardRow`s, complete and unpaged; the first one is `size="large"`. While the page is looked at, Home and the Discover rows are asked for again once the server's last answer is over an hour old (`hooks/useAgedAnswer.ts`); what is shown stays until the new answer is there, and a row scrolled past page 1 stays unless its beginning changed. When the server does not answer, the rows on screen stay (another tab's give way to this one's last seen). On a 404 (older server) it falls back to one `RecommendedRow` from `getRecommendations` ("Because you watched <title>", else "Recommended for you"), with every title the server sent (no cap of its own, as on the TV app). The row titles are `DISCOVER` in `src/copy.ts`, the TV app's words: "What's new" for the paged row. The last Home answer is saved per user (`utils/startSnapshot.ts`) and shown at once on a cold start.
- Each title appears once on Home: `uniqueRows` drops titles already shown in a row above and hidden titles, in draw order (server rows, What's New, genre rows).
- `loadMoreWhatsNew` and `loadMoreGenreRow` read current state through mirrored refs (`whatsNewRef`, `genreRowsRef`), so they stay referentially stable.
- `beginGenreRefresh` sets each target genre's row to `loading` (skeleton) on a Movies/Series switch and drops genres that no longer apply.
- `DiscoverView.tsx` `filteredRequestRef` drops a slow answer for a filter or page the user has moved past; `handleLoadMore` also returns while `loadingFiltered`.
- Answer versions (`api/answerVersions.ts`) and `cachedGet` apply to the Discover calls; see `skill-api-client.md`.

## `MediaCardRow.tsx`: horizontal row

- The strip hides its scrollbar, so the left and right chevrons are the visible affordance. They hide at an exhausted end, but `canScrollRight` stays true while `hasMore`, so the arrow is not a dead end.
- Within `NEAR_END_PX = 400` of the right edge, or on a right-arrow click at the true end, it calls `onLoadMore`. That click fires no `scroll` event, so `scrollBy` runs `setTimeout(updateScrollButtons, 350)`.
- A short row keeps loading pages until it fills or runs out. Two rules keep that from throwing React error #185 ("Maximum update depth exceeded") when answers arrive from cache within a frame:
  - `updateScrollButtons` is permanently stable and reads `onLoadMore` / `hasMore` / `loadingMore` through `updateScrollButtonsRef`. Callers pass a new inline closure every render, so those must not be effect dependencies.
  - The `onLoadMore` call is deferred with `setTimeout(..., 0)` so a paint happens between steps. Do not make it synchronous.
- On a TV app (`TV`) there are no arrows; it only loads more near the end.

## Backdrop reporting

`DiscoverView.tsx` reports its on-screen items (`backdropItems`) through `onBackdropItemsChange`, debounced with a 400 ms timeout. Genre rows land one by one, so unthrottled reports would fire many times on mount; a window shorter than a frame brings error #185 back. `App.tsx` passes a no-op (`mergeBackdropItems`): no page backdrop is drawn now. `molecules/AmbientBackdrop.tsx` is not mounted anywhere; if it is used again, it only takes items with `backdrop_hd_path` unless `allowLowRes`, and rotates every `rotateMs` (45 s).

## Filters: `DiscoverFilters.tsx`

Six filters, in this order (`DIMENSION_ORDER`): Genre, Language, Country, Channel / Platform (`network`), Mood (`theme`), IMDb rating (`imdb`, sent as `minImdb`). The same selectors as the TV app.

- Genre is multi-pick. A press cycles required, then excluded ("Not X"), then off (`cycleGenre`); `genreParams` turns that into the `genre` (all required) and `notGenre` API parameters. The other filters take one value.
- `variant="row"` (default): a row of selectors, each opening its own list; a **Clear filters** button resets all. `variant="phone"`: a "Filters" button opening a full-screen panel (a side panel from `sm` up), with "Clear filters" and optional `links` under "Sources".
- Channel / Platform and IMDb rating show only when the server returns the `networks` / `imdbRatings` facets (`DiscoverFacets`; both optional).
- The line above filtered titles (`filterLine` in `utils/discoverFilterText.ts`) names everything set, in the same order, and the count: `Drama, not Horror · Hindi · IMDb 7+ (12)`; the TV app's is the same.
- Language names (same file) come from `Intl.DisplayNames` (older browsers load `utils/languageNames.ts` instead), with `LANGUAGE_NAME_OVERRIDES` for codes it cannot resolve (TMDB's `cn` reads as Cantonese).
- `network` also shows on cards as a `ChannelBadge` (logo, else the name).

## Person pages

`MediaInfoHeader` lists cast, creators, directors and writers from `GET /v2/discover/details` (`getTitleDetails`); people with an `id` open through `useOpenPerson()` (`context/PersonPageContext.tsx`, provided in `App.tsx`). That mounts the lazy `organisms/person/PersonPage.tsx` (`role="dialog"`, so `useTVFocus` keeps focus inside). It loads `GET /v2/people/{id}` (`getPerson`): photo, known for, birth/death, biography and the person's titles as Discover cards with roles. A title opens through `handleDiscoverItemClick` and the page closes. Escape, Backspace (outside a text field), the Samsung Back key (10009), the LG Back key (461) and the close button close it. It is not a history frame.

## Key files

- `src/api/endpoints/discover.ts`: `getFacets`, `getDiscoverBrowse`, `getDiscoverRows`, `getRecommendations`, `getHome`, `getDiscoverVariants`, `getPerson`, `getTitleDetails`
- `src/hooks/useDiscover.ts`, `src/hooks/useDiscoverNavigation.ts`
- `src/components/organisms/discover/DiscoverView.tsx`: filtered-grid vs. rows. `App.tsx` mounts it with `React.lazy` + `Suspense`, so a new required prop must be available wherever `showDiscover` turns true.
- `src/components/organisms/discover/DiscoverFilters.tsx`, `CategorySelector.tsx` (state in `hooks/useCategorySelector.ts`, pin overlay in `discover/category-selector/CategoryPinOverlay.tsx`)
- `src/components/organisms/browse/RecommendedRow.tsx`, `MediaCardRow.tsx`
- `src/components/molecules/VariantPickerModal.tsx`
- `src/hooks/useNavigationHistory.ts`: the Discover-frame exclusion above
