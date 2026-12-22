# API Client / Networking Layer

Covers the fetch-based client (`src/api/client.ts`), host resolution (`src/api/config.ts`), the storage abstraction (`src/api/platform.ts`), the public surface (`src/api/index.ts`), the caches (`responseCache.ts`, `answerVersions.ts`) and the per-domain `src/api/endpoints/*.ts` and `src/api/types/*.ts` files. Server counterpart: the REST API under `/api`, with `/auth/*` for tokens.

## `client.ts`: plain `fetch`

There is no axios. `request()` wraps the global `fetch`. `api.get/post/put/delete` all go through it, so auth header, base URL and 401 handling live in one place. `authFetch` is the escape hatch for call sites that need the raw `Response`.

## Base URL

`getBaseUrl()` returns `/api` when the host is `/`, else `<host>/api`. The host comes from `getServerUrl()` in `config.ts`: a stored `server_url_override` (set by `setServerUrl()`), else `VITE_API_HOST`, else `http://localhost:3000`. `.env.production` sets `VITE_API_HOST=/`, so a production build is same-origin. `URL_PATHS.HOST` is a live getter over `getServerUrl()`. There is no `BASE_URL` constant; read the host through `getBaseUrl()`, `getServerUrl()` or `URL_PATHS.HOST` so an override is honoured.

`request()` builds the URL with `new URL(fullUrl, window.location.origin)` when the host is empty or `/`, and `new URL(fullUrl)` otherwise. A relative path with no base throws, so keep both branches.

`config.ts` needs `setPlatformAdapter()` called once at startup (`main.tsx`) before `getServerUrl()` works.

## Token refresh

On a 401 for a non-`/auth/` request, `performTokenRefresh()` posts `/auth/refresh` with the stored refresh token (rules in `tokenRefresh.ts`); requests that get a 401 meanwhile wait for it and retry once. Tabs share the stored tokens: one tab asks at a time (`navigator.locks`, where the browser has it), a token another tab got is used without asking, and nothing is stored when the refresh token changed or went while asking. Without locks two tabs may send the same token; the server answers the one just rotated again for 30 s. The new token is announced with the `window` event `auth-refreshed`; `AuthContext` takes it over.

`request()` and `authFetch()` each hold their own copy of the retry logic and share the refresh state. A fix in one needs a check of the other.

`/auth/*` requests never start a refresh; their 401 is thrown to the caller (`request()` tests `path.startsWith('/auth/')`, `authFetch()` tests `url.includes('/auth/')`).

## `auth-expired` event

When the server refuses the refresh token (400 or 401; anything else is an outage and only fails the request), `client.ts` removes `auth_token`, `refresh_token` and `auth_user` and dispatches `window` event `auth-expired`. `AuthContext.tsx` is the only listener and logs out (see `skill-auth.md`). A DOM event is used because `client.ts` has no router or React context.

## Platform adapter

`client.ts` reads tokens through `platformAdapter.storage`, defaulting to `webPlatformAdapter` (localStorage) and swappable with `setClientPlatformAdapter()`. `clientType` (`web`, `tizen` or `webos`) is resolved once when the adapter is built, from `isTizenDevice()` / `isWebOSDevice()`, and sent to the server on login. `index.ts` states the rule that a native port depends only on `endpoints/` and `types/`.

## AbortSignal

List and browse endpoints (`getMedia`, `getSeries`, the category calls, Discover browse/facets) take an optional trailing `signal?: AbortSignal` so a caller can cancel a superseded fetch. One-shot mutations and the like do not. Add `signal` only when a caller needs to abort.

`getUserProgress()` (`endpoints/user.ts`) takes no signal. It shares one in-flight promise and caches the answer for 4 seconds (`PROGRESS_CACHE_TTL_MS`), because several unrelated mount points call it at once.

## `authFetch`

Use `authFetch` for any direct fetch that needs auth: it attaches the bearer token and does the refresh-and-retry-once flow. Current users: `endpoints/subtitles.ts`, `endpoints/epg.ts`, `utils/subtitleDownload.ts`, `context/video/useHlsRecovery.ts`.

## Caching layers

- `responseCache.ts` `cachedGet()`: memory cache, 10 minute TTL, 150 entries (LRU; the same as the TV app). Answers are also stored in IndexedDB (`utils/answerStore.ts`) per user and server. A stored answer is returned at once and revalidated in the background; a changed answer sends the `ANSWERS_UPDATED` window event. The cache is cleared on sign-out, on another provider profile (`config-changed`, sent by `utils/profileChanged.ts` after a random 0 to 5 s, to a page in the background once it is shown) and before and after any non-GET content request (`onApiMutation`, except `/user/*`, `/auth/*` and `/v2/*`, which is what a player reports). An answer asked for before a clearing is not kept. When the check of a stored answer fails, the next use asks again. A browser store that does not open within 2 s is not waited for (iOS 14). `onAnswersCleared` also empties the channel list, the Sports schedule and the 4 s progress cache. A `movieId` or `episodeId` lookup in `getMedia` skips the cache because it resolves a fresh stream link. The channel list is not in it: `utils/channelList.ts` is its one home for every page (memory, the stored copy, the server), because a channel's `cmd` dies when the server restarts. A stored list is only shown until the server's has come, and `onServerRestart` (`answerVersions.ts`) has it checked again.
- `answerVersions.ts`: the server sends `X-Catalog-Version` and `X-Home-Version`; `client.ts` adds `v=<version>` to catalog GETs and `/v2/home`, so the server can mark them cacheable for a long time. A version is taken only from an answer whose `Date` is not older than the last one taken. A title's own answer (`movieId`, `seasonId`, `episodeId`) never carries `v`, because it holds play links.
- Browser HTTP cache: stable reads come with `ETag`/`Cache-Control`, so a revisit costs no request or a bodyless 304 with no client code.
- `onApiHeaders(listener)` in `client.ts` passes every answer's headers to listeners. `utils/iptvHealth.ts` reads `X-IPTV` from them; it calls `GET /v2/health/iptv` only after 5 minutes without any answer, and not while the tab is hidden.

## Key files

- `src/api/client.ts`: `request()`, `api.*`, `authFetch`, refresh, `auth-expired`, header and mutation listeners
- `src/api/config.ts`: `getServerUrl`, `setServerUrl`, `getBaseUrl`, `URL_PATHS`
- `src/api/platform.ts`: `PlatformAdapter`, `webPlatformAdapter`
- `src/api/index.ts`: public surface
- `src/api/endpoints/*.ts`: one file per backend domain, thin wrappers over `api.*`
- `src/api/endpoints/provider.ts`: `getProviderKey()` calls `GET /v2/provider-key`, open to any logged-in user. `getConfig()` in `admin.ts` is admin-only and returns credentials, so keep it in admin code.
- `src/api/types/*.ts`: request and response types
