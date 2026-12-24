# Video Playback & Navigation

Covers `useAppNavigation.ts`, `useNavigationHistory.ts`, `useMediaLibrary.ts` and `resolveStreamUrl.ts` (browsing, season/episode drill-down, playback URL resolution) and the player state under `src/context/video/`. Server counterpart: the stream-tokens skill in portalcast-server.

## Stream URLs come ready to use

Every stream URL the client receives is already routed through the server behind an opaque token (`/live.m3u8?t=...`, `/api/proxy?t=...`). The client never wraps, encodes or resolves a URL further. Reason: the server accepts no raw `url=` parameter, so a client-side wrapper only produces failing requests.

- Do not add client-side wrapping of stream URLs. `btoa(` appears only in the subtitle calls (`api/endpoints/subtitles.ts`, `useSubtitles.ts`); a `btoa(` or `/proxy?url=` anywhere else is a regression.
- Never play `item.cmd` or a resolved file's `.cmd` directly for movies or episodes. Only live channels carry an already-tokenized `cmd`. A movie or episode `cmd` from the listing API is the raw upstream URL: using it leaks that URL and the browser cannot play it. Always call `resolveStreamUrl()` (`src/hooks/resolveStreamUrl.ts`), which calls `getMovieUrl()` (`/api/v2/movie-link`) with `client=web`.

### `resolveStreamUrl(item, seriesNumber?, displayOverride?, identity?)`

- `displayOverride: { title?, category? }` is sent as `title`/`category` query params. The server stores them as the label and category in the admin Live Streams table. A resolved file's own `.title`/`.name` is often a quality or language descriptor, not the real title, so callers pass the real metadata:
  - Episode (`startPlayback`): `[series name, episode label].join(' - ')`, where the label is the episode's `title || name || "Episode N"`. Category comes from the series item, else the episode.
  - Movie: the grid item's `title || name`, category `genres_str || category_id`.
- `identity: { itemId, itemType: 'movie' | 'episode' }` is sent as `itemId`/`itemType` so the server's broken-stream tracker (and the 3-strikes movie auto-hide) keys on the list item id, not the file id. Movies: `catalogId` without the `movie_` prefix when present, else `undefined` when the item already carries a `cmd` (a resolved file), else the item's `id`. Episodes: the episode card's `id`.
- `startPlayback` lists `currentSeriesItem` in its `useCallback` deps; without it the label reads a stale series.
- The download filename is computed the same way (see `useDownloadActions.ts`), never taken from the upstream file name.

## Browsing data flow

### `useMediaLibrary.ts` `fetchData`

- `setContext(newContext)` runs synchronously at the top of `fetchData`, in all three branches (movie, series, tv), next to the loading and items resets. `MainContentGrid` picks the page (season list or episode list) from `context`, so a late `setContext` would render the old page against new empty state.
- Every call takes `const requestId = ++fetchRequestRef.current`. `isStale()` gates each `setItems`, `setTotalItemsCount`, `setChannelGroups` and error commit after every `await`, and the `finally` that clears `loading`. Only the latest request may touch state. `fetchVodCategories` has the same guard (`categoriesRequestRef`). Any new async fetch here needs one too.
- `fetchData` returns a `boolean` (success).
- `handlePageChange` (endless scroll) does nothing in the 500 ms after a frame was restored (`isRestoringFromHistory`); a page the viewer opens always loads.

### Initial load

The effect ("1. Initial Load of main content") runs when `providerKey` and `user` exist and keys on `user?.id`, not the `user` object (every `refreshProfile()` replaces the object and would cancel the in-flight first fetch).

- Missing `user.preferences` is normal (the server creates the record on the first save). The effect falls back to `{}` and per-field defaults (`preferredContentType || 'movie'`, `favorites || []`).
- `restoredForRef` latches only after `fetchData` succeeds. A failure retries once after 1500 ms.
- `providerKey` comes from `getProviderKey()` (`src/api/endpoints/provider.ts`, `GET /api/v2/provider-key`, any signed-in user). Do not read `/config` from non-admin code: it is admin-only. If the provider-key call fails there is no retry and the grid stays on loading.

### History frames

`useNavigationHistory.ts` owns the frame stack (`pushFrame`, `popHistoryFrame`, `redoNextFrame`, `restorePreviousFrame`, `applyFrame`, `handleBack`).

- `applyFrame` restores a frame's cached `items` only when `items.length > 0`, then sets `isRestoringFromHistory` for 500 ms, so the restored scroll position loads no further page. An empty frame triggers `fetchData(frame.context)`. A frame can be pushed before anything was fetched, so empty means "needs fetching", not "confirmed empty".
- Discover frames are the exception (`!frame.showDiscover`): Discover owns its rows in `useDiscover`, so its frames always have empty `items` and must not refetch.
- Any "jump straight to X, push a frame for back" flow must either fill the pushed frame's `items` or rely on this rule.

### Loading again

Every history state counts the app's entries under it (`under`, and the levels of panels; `utils/historyEntries.ts`). The app always opens on Home, so a page loaded again further in goes down to Home's entry first, without that being taken as Back.

### One choice at a time

`startChoice()` (`useAppNavigation.ts`) starts a choice and returns `isNewest()`. Everything that opens something after an `await` (a film, an episode, a Continue Watching card, a waiting channel, a Discover title) asks it before it opens, and says nothing when it lost. Opening anything else, Back, Forward, closing the player and another tab (`onMove` in `useNavigationHistory.ts`) end the choice before. `playContinueWatching` changes the page behind the player only once it has the link.

### EPG window

`loadEpgData()` in `useMediaLibrary.ts` calls `getEPGWindow(6, etag)` (`src/api/endpoints/epg.ts`, `GET /api/v2/epg/window?hours=6`), not the whole guide. The player shows only now and next (`useEpgSync.ts`).

- Channels with nothing in the window are absent, so readers keep the `epgData[id] || []` fallback.
- The `ETag` is kept in a ref and sent as `If-None-Match`; a 304 keeps the current data without a state update. While `contentType === 'tv'` it refreshes when the last answer is older than 30 minutes (`EPG_REFRESH_MS`), looked at every minute and on tab focus, so a load that failed is tried again a minute later. An empty guide means "not yet": what is shown stays, and it is asked for again too.
- A 404 sets `epgWindowUnsupportedRef` and falls back to `getEPG()` for the session.
- `getEPGWindow()` uses `authFetch` rather than `api.get` because it needs the raw status and headers.

## Key Files

- `src/hooks/useAppNavigation.ts`: `startPlayback`, `playContinueWatching`, `handleItemClick`, channel switching (`debounceChannelChange`, `CHANNEL_SETTLE_MS`).
- `src/hooks/useNavigationHistory.ts`: history frames and browser back/forward depth.
- `src/hooks/resolveStreamUrl.ts`: URL resolution.
- `src/hooks/useMediaLibrary.ts`: `fetchData`, `fetchRequestRef`, `restoredForRef`, EPG, sort (`cycleSort`: latest, alphabetic, as the TV app).
- `src/hooks/useInfiniteScroll.ts`: fill-viewport and scroll-listener "load more".
- `src/components/organisms/video/VideoPlayer.tsx`: route-level entry, `React.lazy`-loaded from `App.tsx` so it is fetched only when playback starts.
- `src/components/organisms/video/VideoPlayerContent.tsx`: the `<MediaPlayer>` tree.
- `src/components/organisms/video/hooks/useTVRemoteNavigation.ts`, `useTouchGestures.ts`: in-player remote and touch input.
- `src/components/organisms/channels/TvChannelList.tsx`: the channel-switch overlay shown on the TV remote's channel-list key. Its two-column groups/channels state machine is `src/hooks/useChannelListNav.ts`.
- `src/context/video/VideoContext.tsx`: composition root and the memoized context value.

## `src/context/video/` hooks

`VideoContext.tsx` composes these slices; each has narrow inputs and outputs. If a player behaviour is not in `VideoContext.tsx`, look here first.

- `useEpgSync.ts`: current and next programme plus progress percent for live TV, polled every 10 s.
- The player itself comes from `@/player` (`src/player/index.ts`), never from a library directly: vidstack (`libraryKit.ts`, the default) or our own (`ownKit.ts`, `own/`), chosen per device with `?player=new` / `?player=old` in the address (`choice.ts`). What is said of vidstack below holds for both; our own copies those behaviours, and `docs/no-npm-plan.md` Phase 3 lists where it differs. `own/player.ts` holds the events and their order, `own/mediaEngine.ts` the `<video>`, `own/hlsEngine.ts` hls.js.
- `hlsLibrary.ts`: our own hls.js copy (`vendor/hls.js/`, its README says how to update), handed to vidstack as `provider.library`. Without it vidstack would download hls.js from a public CDN. It loads only when an HLS source plays and is not precached (`vite.config.ts` `globIgnores`; a CacheFirst rule keeps it afterwards). `tests/noCdn.test.mjs` fails if a CDN address appears.
- `useHlsRecovery.ts`: what happens when a stream fails, ends (live) or stalls. When it is opened again is one rule, shared with the TV apps: `utils/streamTries.ts` (cases in `tests/shared-cases/stream-tries.json`): after 0, 1, 2, 5, 10, 20, 20 s, about a minute in all; before the first picture 0, 1, 2, 5, 10 s (404: 4 tries, counted on their own); anew after a minute of playing or "Try again".
  - hls.js retries parts and playlists 3 times by itself; without that it skips a live part and leaves the chosen quality. A fatal `hlsError` starts the rule. With levels loaded it goes on in place (`startLoad()`), at most 2 s apart while the picture plays on, and nothing is said over a playing picture; else the player is built anew (`reloadTrigger`).
  - vidstack calls `recoverMediaError()` on every fatal media error, without a pause. That is enough for one a minute; at the next hls.js is detached until the player is built anew.
  - vidstack also reports hls.js' fatal errors as `error` (code 1): ignored there. The browser's own player (films, iOS) names no status: a new link is tried once, then the rule; before the first picture an "unplayable" (4) gets two tries, a decoding error (3) and a missing codec (hls.js) none. The stream is never opened only to ask.
  - Whether it plays or is paused is asked of `utils/playState.ts`, not of vidstack: its `playing` stays true after a native error, and a stream that ends says `pause` first. "Played" starts at `playing`, not at `canplay` (HLS: the playlist came).
  - vidstack also puts the link in the video as a `<source>`, which a browser with HLS of its own (Chrome too) opens as a second connection. It is added only once hls.js holds the video and removed before hls.js lets go.
  - 30 s in which nothing more is loaded while it should play is a failure. That timer runs only while it waits.
  - While the player is replaced (`isReplaced`), play/pause (`togglePlay`, for every button and key) and seeks (`away`) count for the one that comes; it starts at that place (`takePlace`). A channel's past programme (`end_time`) may end.
- `useTrackChoice.ts` (rules in `utils/trackChoice.ts`): the audio and subtitles picked in the settings menu go on in the next episode and when the file is opened again (same name and language, else same language; off stays off), until the player closes.
- `useSubtitles.ts`: the list is one title's: a new link for the same file keeps the added ones, the next episode starts with its own. Embedded-track probing, online subtitle search, manual `.srt`/`.vtt` add. Probing runs for progressive sources and for library files (`/api/local/` or `lib=1` in the URL), including library files that play as HLS. A source is progressive when neither `rawStreamUrl` nor `streamUrl` contains `m3u8` (stream URLs are opaque tokens with no file extension; the server tags HLS ones with `m3u8`). HLS segments are not one seekable file, so `ffprobe` can only inspect progressive ones.
- `useVideoSeek.ts`: seeking and its overlay. In the browser, repeated skips in the same direction within 1.5 s climb `SEEK_LEVELS = [10, 30, 60, 180]` seconds, then add 60 s per extra press; the offset counts from where the run started. Needs `showControlsAndCursor`/`setControlsVisible` from the parent, which owns controls visibility. On a TV app (`isTvApp()`) the remote seeks as the TV app does: a press jumps 10 s (`seekBy`); a held key (`e.repeat`) moves the bar without seeking (`scrubHeld`: 30x at first, easing over 3 s to a top speed of `max(120x, duration / 10 s)`, rule in `utils/scrubSpeed.ts`) and one seek is made when the key comes up (`scrubRelease`, from the keyup listener in `useTVRemoteNavigation.ts`; a 1 s timer does it if the key-up never arrives). The cases for that rule are `tests/shared-cases/scrub-speed.json`, the same file as in the TV repo.
- `useCasting.ts`: `handleCast` (see `docs/skill-socket-casting.md`).
- `useEpisodeLookup.ts`: memoized current-episode index and `Map<episodeNum, episode>`; `resolveAdjacentEpisode()` looks up by number first, then by list direction. The list is the season as `utils/seasonPages.ts` loads it (whole up to 15 pages; of a longer one up to the playing episode and a page more), in the category the series page used, so its pages come from the cache.
- `useProgressTracking.ts`: `saveProgress`, `handleTimeUpdate`, `completePlayback`, `handleEnded`, `playNextEpisode`, `playPrevEpisode`, the periodic and unload save, and the `hasCompletedPlayback` ref. Rules:
  - Saved every 30 s while playing, on `pagehide` and on unmount; skipped when `currentTime <= 2`, when at or past 90%, or when the position moved less than 5 s since the last save of the same title (`lastSavedRef`).
  - Ids: `mediaId` is the series' id (a movie's own id), `itemId` the playing file's id, `item._episodeCardId` the episode's id in the season list. The last two differ on some portals.
  - Playback completes at 90% of the duration, or with "Next episode" in the last seconds; "Next" earlier only saves the place. The rule and its rows are `utils/showProgress.ts`, the same as the TV app's `ShowProgress.kt` (cases in `tests/shared-cases/finished-episode.json`; row format in the TV repo's `docs/api-contract.md` 6.2): the file's row is completed and stays so; the show's row moves to the next unwatched episode, not started (`findNextEpisode`, also into later seasons, at most 20 lists), or is completed after the last. If that could not be looked up the show's row stays at the finished episode (`meta.ended`), and opening its card or series page looks again (`lookUpNext`).
  - Everything is written through `progressWriter` (`src/api/progress.ts`, logic in `utils/progressWriter.ts`): an outbox with the newest row of each id, sent one at a time and tried until stored (only 400, 413 and 422 are refusals). It is kept on the device meanwhile (`startSnapshot.ts`, 50 rows, per viewer and server; an expired session keeps it, signing out clears it) and `resume` sends it at the next start. After a failure or a restart the rows are first compared with the server's by server time (the `Date` header of progress answers): where another device wrote a newer one, only the marks go out; a closing page sends nothing that still has to be compared. A show the server fails on waits alone. Tabs share the token: signed in as somebody else in one, the others reload and send nothing more (`AuthContext`). The next episode is looked up outside the outbox and dropped when something newer of the show was saved.
  - `start` reads the rows once per playback: the saved position and the marks to send along (the server keeps marks by itself since 2026-12-22). Nothing is saved for a file until its position is known; one that comes after playback began (5 s) is kept until playback has passed it.
  - `pagehide` sends what is left with `keepalive`. Progress requests end after 15 s (`timeoutMs` in `src/api/client.ts`).
  - An episode watched again keeps its mark (`meta.watched`). Rewound after its end and saved, it can complete once more.
  - `getUserProgress()` returns `currentRows`: older apps' rows read as today's. Readers use `continueRows` (one card per show), `continueRowOf` (the series page's episode) and `episodeStates` (marks and bars, by episode or file id), never a lookup by `mediaId`.
  - A not-started Continue Watching card (`cw_not_started`) has the episode's id; `playContinueWatching` looks its file up before playing and passes no position: the player reads the file's own (`savedPosition`).
  - The next-episode button shows in the last `nextEpisodeWindowSeconds(duration)` = `clamp(duration / 20, 30, 90)` seconds (`utils/videoQuality.ts`), series only.
  - A save with a blank title is skipped (a blank title renders as `??` in the Continue Watching card); a later tick upserts the real one. The same guard covers the show's row at the next episode.
  - `saveProgress` adds `catalogId` (Discover's `ContentMeta` id, e.g. `movie_123`) when the item has one. For an episode it falls back to `series_<series id>`. `itemId` is a portal file id and not a valid lookup key for the "Because You Watched" row.
  - Live TV never saves.
  - At its end an episode goes on with the next one; a film, or the season's last episode, leaves the player for the page it was opened from, as in the TV app (`handleEnded`).
- `useDownloadActions.ts`: `handleCopyLink` and `handleDownload` (including the `<Series> S{season}E{episode}` filename).

Resume position: `utils/playbackPosition.ts` gives vidstack the saved position; positions of 2 s or less count as none.

Controls and cursor hide 4 s after the last interaction, 6 s while a button of the control row (not the seek bar) has the remote's focus (`OVERLAY_HIDE_MS`, `CONTROLS_ROW_HIDE_MS` in `VideoContext.tsx`; the TV app's `OVERLAY_HIDE_MS` and `CONTROLS_IDLE_MS`); controls stay while the settings panel is open.

Stream failures say what the TV app says (`PLAYER`, `PLAYER_ERRORS` in `src/copy.ts`): "Trying again…" meanwhile, and once it gave up a panel with the reason, "Try again" (focused) and "Back" (`[data-problem]`, whose buttons are then the only ones the remote reaches). A link refused with 401 or 403 is asked for anew once per attempt and played on, a film from its position (`renewLink` in `useAppNavigation.ts`, `utils/playLink.ts`); when the server cannot be reached for it (`'away'`: no connection, or a bare 502 to 504) it is asked for again by the same rule. The same item with a new link keeps its tries. Nobody is signed out for it.

The picture's size (`fitMode`) is saved only when the viewer changes it; the account's is taken over unless a save is under way. Never sync it both ways from effects: two values then chase each other.

`VideoContext.tsx`'s `value = useMemo(...)` lists every field individually in the object and in the deps array. A field added to a sub-hook's return and not to both places is `undefined` to consumers.

## `VideoPlayerContent.tsx` input hooks

- `useTVRemoteNavigation.ts` owns `navRef`, a synchronous ref mirror of `isSettingsOpen`, `isControlsVisible` and `isEpisodeListOpen` (kept by three small effects), `getVisibleFocusableElements()` (DOM query plus `getBoundingClientRect`, used by the keydown handler and two focus effects) and the keydown handler. `navRef` lets the listener read current state without re-binding on every render. If the hook is split, `navRef` and its sync effects must move with the handler; a stale ref makes the remote stick after fast clicks. Keys: Left/Right seek on VOD through `seekKey`: in browsers `handleSkipButtonClick(±10, true)` (quick repeats climb the seek levels); on a TV app a press is 10 s and a held key scrubs (see `useVideoSeek.ts`); Rewind/Fast Forward keys (412/417) seek 30 s on VOD in browsers (10 s and scrub on a TV app) and change channel on live; Channel Up/Down (and 427/428, 33/34, MediaTrackPrevious/Next) change channel on live and episode on series; Back closes the next-episode button, episode list, settings menu or fullscreen first; then it leaves the player at once on TV apps and on a second press within 2 s in browsers.
- `useTouchGestures.ts`: long-press for 2x speed, single and double tap zones on the gesture overlay. It shares nothing with the remote hook beyond `useVideoContext()`.

Both hooks call `useVideoContext()` themselves instead of taking props.

### Native `stalled` and `pause` listeners

`VideoPlayerContent.tsx` attaches native `pause` and `stalled` listeners that nudge `player.play()` (a TV-browser recovery, separate from `useHlsRecovery`). `handlePause` waits 1000 ms. `handleStalled` runs at most once per 3 s (`lastStallNudge`, a closure variable reset per effect run). Reason: `stalled` fires many times a second under network trouble, and an undebounced `play()` re-requests the same manifest in a tight loop that trips the server's per-IP rate limiter and blocks every stream from that client. Any new native media listener that calls `play()` or reloads the source needs a cooldown.
