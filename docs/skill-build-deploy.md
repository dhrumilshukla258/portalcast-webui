# Build Config & Multi-Target Deployment — Skill Reference

Covers `kiln.toml`, `vite.config.ts`, `deploy.sh`, `scripts/sync-dist.mjs`, `scripts/tv-apps.mjs`, and how `VITE_API_HOST` drives the server-vs-Tizen build split. For the runtime behavior of `getBaseUrl()`/`getServerUrl()`/`webPlatformAdapter` (as opposed to how the build feeds them), see `skill-api-client.md`.

---

## Builds run on kiln, not locally

Every build, check and test runs on the kiln build server (`kiln submit`); `kiln.toml` defines it. Do not run `npm run build` or tests on a dev machine. Commit everything (including `package-lock.json` and `kiln.toml`) before submitting.

- Platform `check`, day to day: `npx tsc -b` and the tests, no bundle.
- Platform `linux`, when the bundle is needed (it goes into the server's `public/`): `npx tsc -b`, `npx vite build` (output `dist/**`), the same tests.
- The tests are the files in `tests/` that `kiln.toml` lists, all of them each time (few and small). `overTime.test.mjs` loads modules that import with `@/` (a resolve hook at its top) with an invented page and server. `noCdn.test.mjs`: no script, stylesheet or font may come from a public CDN; hls.js is vendored in `vendor/`. Not in the list: `playbackPosition.test.mjs`, `sportsLayout.test.mjs` and the self-checks in `scripts/` (`*-check.ts`, `old-browser-css-check.mjs`, `theme-layers-check.mjs`; each file's header gives its command).
- Platform `screens`, before a release (`kiln submit --test`): builds the bundle, then `node scripts/screens/check.mjs` opens it in Chrome for Testing (toolchain `chrome-for-testing`, path in env `PORTALCAST_CHROME_DIR`) and looks at sign-in, Home, Movies, a film, a series, Live TV, Sports, Search, My List, Filters, the player, Admin overview and Settings at 390x844, 820x1180, 1366x768, 1920x1080 and twice more (1920x1080 and 1280x720) with an LG user agent (TV mode, arrow keys move the focus). Pictures: `screens/<screen>-<size>.png` (outputs; fail_outputs when it fails). Exit 1 on a script error, a failed or unknown request, sideways overflow, or an important element missing, without size or sideways off screen, or text that may be cut off (overflow hidden with a line height under 1.2 times the type size, or real vertical overflow without a line clamp). In TV mode there is no Admin page: those two screens are skipped. On the TV sign-in the whole card with the code must fit the screen (1920x1080 and 1280x720) without scrolling.
  - How: no web server. Chrome starts headless with a throw-away profile; every request of every page is answered over DevTools (`Fetch.requestPaused`) from `dist/` or from invented data in `scripts/screens/fixtures.mjs` (add a route there when the app learns a new endpoint; an unknown request fails the run and is named). Pages run in parallel (about one per CPU, at most 12; screens first, flows after; every wait is scaled by the speed of a probe page at the start; a page not started in time is reported as a failure; one browser context each), waiting for signs on screen, not sleeping; budget 210 s. Everything that plays video runs a second time with the new player (`src/player/`, docs/no-npm-plan.md Phase 3): its results and pictures end in `-new` (`--only player-new`).
  - Flows (their own list in the table, 390x844, 1366x768 and tv-1920x1080 only, scripts/screens `FLOW_SESSIONS`): what the owner met, played through against an invented server that restarts (old `t=` links answer 401, new version stamp) or expires the sign-in (`ctx.srv` in `fixtures.mjs`). `restart` and `restart-reload`: a channel pressed after a server restart (page open; page reloaded with the old list kept) plays the new link without a reload and shows no error. `film-refused`: a 403 in the middle of a film goes on at the same place with a new link, also when the server is away the first time it is asked. `next-episode`: the next episode is offered and starts, Continue Watching holds one card of the show. On a TV a Continue Watching card without a link opens no page. `live-guide`: the guide shows for a channel, also when it failed or was empty at first. `sign-in-expired`: the sign-in is refreshed, the screen keeps its state; an account answer after the session ended is dropped, and the socket connects anew. `late-answer`: a film left before its link came does not open; two presses of the picture size are two saves; a turned phone keeps the player; the film's end leads back to its page. `profile-switch`: Home takes over another provider profile (also one switched while the connection was gone), is asked for again after two hours without a jump, and keeps its rows when the server fails. `after-a-cast` (TV only): the next film starts at its own place. `season-change` (not TV): a late page of one season stays out of another's list; loaded again there, one Back leaves Home. `tv-sign-in` (TV only): the TV's screens are fetched on the sign-in page and the first picture has its header. `slow-tab`: the page shown stays, with its focus, until the pressed tab's file is there. `old-build`: a page whose live connection's file is gone loads the new build by itself, once. Each fails without the fix it guards. Live "playing" means the invented server saw the playlist of the new link (the segment is held open), a film "plays" on a silent WAV.
  - Options: `--chrome PATH` (or env `PORTALCAST_CHROME`; a folder works, its `chrome` is searched for), `--only home,film`, `--sizes 390x844,tv-1920x1080`, `--jobs N`, `--no-sandbox` (used by itself on a second try if Chrome does not start). On a missing Chrome it prints every place it looked. An older Chromium works as long as it has the DevTools calls listed in the script's header (Fetch domain: Chrome 66+; only the reduced-motion emulation needs 79+ and is skipped without it).
  - The video is a minute of silence (WAV), so the player's controls are tested, not a picture. Reduced motion is requested so the intro is skipped.
- `VITE_API_HOST="/"` is set in `kiln.toml`, so the bundle uses relative `/api`. `.env.production` is not in git.
- Kiln installs with `npm ci --offline` from a vault of the lockfile's tarballs. A changed `package-lock.json` needs a new vault version before the build works.
- Kiln runs the `tsc`/`vite` steps directly, so the `postbuild` sync below does not run there.

---

## `npm run build` writes into a sibling git repo

`package.json`'s `postbuild` (`node scripts/sync-dist.mjs`) runs after every `npm run build`. It deletes `../portalcast-server/public/` and copies `dist/` into it, which is a different repository's working tree. There is no dry-run and no way to skip it other than not running `build`.

- `PORTALCAST_SERVER_PUBLIC_DIR` replaces the default target.
- It checks only that the target's parent exists; if not, it prints an error and exits 1 (`dist/` is still built).
- The delete is unconditional, so hand-edits in `portalcast-server/public/` are lost.
- It refuses to sync a bundle whose API host was mangled by Git Bash (next section), leaving `public/` untouched.
- On Windows the delete fails with `EPERM` (leaving `public/` half-deleted) if a server runs from that folder or a shell's cwd is inside it. Stop it, then re-run `node scripts/sync-dist.mjs`; `dist/` is still good.

---

## Windows + Git Bash: never set `VITE_API_HOST=/` inline

From Git Bash, `VITE_API_HOST="/" npm run build` makes MSYS rewrite the lone `/` into Git's install path, which is baked into the bundle. Every API and socket call then goes to a `file:///...` address and the app hangs on "loading". Nothing fails at build time. Build from PowerShell or cmd, or let `.env.production` supply the value. After deploying a bad bundle, clients must clear the service worker to drop it.

---

## `deploy.sh`'s two modes differ in `VITE_API_HOST` and destination

`deploy.sh` loads `.env` and `.env.production`. `SERVER_DIR` and `TIZEN_DIR` (destinations) come from there (see `.env.example`). Both modes run the identical `npm run build -- --mode production`; the build differs only in `VITE_API_HOST`, which is baked into the bundle at build time (Vite inlines `import.meta.env.*` — it is not read at runtime).

- **Default (server) mode**: forces `VITE_API_HOST="/"` and copies to `SERVER_DIR`. `src/api/config.ts`'s `getBaseUrl()` special-cases this: `host === '/' ? '/api' : ...` — i.e. `"/"` isn't treated as a literal host to prefix, it collapses to a relative `/api` path. This only works because the app is served from the same origin as the API (the Node server serves both `dist/` and `/api/*`).
- **`--tizen` mode**: uses the `VITE_API_HOST` from `.env`/`.env.production` (an absolute URL) and copies to `TIZEN_DIR` — because a Tizen app isn't served *from* the portalcast-server origin, there is no "same origin" to be relative to, so the host must be hardcoded into the build.
- This means **rebuilding for Tizen requires a real `VITE_API_HOST` in `.env`** — if it's unset, `buildDrivenHost()` in `config.ts` falls back to `http://localhost:3000`, which is wrong on a device. Nothing catches this at build time.
- A runtime override exists (`setServerUrl()` in `config.ts`, stored via `PlatformAdapter.storage`); `getServerUrl()` checks storage first, then the build-time value. `getBaseUrl()` is `/api` when the host is `"/"`, else `<host>/api`.
- `deploy.sh`'s destination-wipe safety check (`rm -rf "$DEST_DIR"/*`) only fires if `$DEST_DIR` contains `"public"` or `"stalker"`; otherwise it prints a warning and skips cleaning, so old files linger. For any other path you own the cleanup.

---

## PWA service worker: caches the shell, hls.js and images, never the API or streams

`vite.config.ts`'s `VitePWA` config has four `runtimeCaching` rules, first match wins:

1. `/assets/hls-*.js` -> `CacheFirst` (`hls-library`, 2 entries). hls.js is excluded from the precache (`globIgnores`) so it downloads only when an HLS source plays; its file name carries a hash.
2. `/api/images/*` -> `CacheFirst` (`poster-images`, 3000 entries, 60 days). Poster URLs are stable and not tokenized.
3. Any other image request (`request.destination === 'image'`) -> `CacheFirst` (`external-images`, 500 entries, 60 days, `cacheableResponse.statuses: [0, 200]`). It covers cross-origin artwork (Discover's TMDB images) that rule 2 does not match. Status 0 must be allowed because a cross-origin `<img>` response is opaque.
4. `/api`, `/proxy`, `/player`, or paths containing `.m3u8`, `.ts`, `.mp4` -> `NetworkOnly`. It must stay after rule 2, or its `/api` match would shadow the poster rule.

`vite dev` does not register the service worker, so test caching against a built `dist/` (`vite preview` or a deploy).

`navigateFallbackDenylist` (`/^\/api/`, `/^\/proxy/`, `/^\/live\.m3u8/`, `/^\/player/`) keeps the SPA-shell fallback from answering a direct navigation to an API or stream URL.

The precache is `**/*.{js,css,html,ico,png,svg,woff2}` minus hls. Nothing auth- or content-sensitive is cached. `registerType: 'autoUpdate'` with `skipWaiting` and `clientsClaim` means a new build takes over open tabs: the page loads itself again, but not while the player is open, a field has the focus or holds something typed (`utils/staleBuild.ts`, looked at every 30 s); don't add a confirm-before-update prompt without checking that is still intended.

---

## Browser targets

`vite.config.ts` compiles for `SUPPORTED` (Chrome 68, Android WebView 69, Safari/iOS 12, Firefox 78, Edge 79, Samsung 10) with `@vitejs/plugin-legacy` (modern chunks only, core-js polyfills, no legacy bundle) and Lightning CSS lowering. A small inline script in `index.html` loads the polyfills chunk only when the browser lacks newer features, and the app module starts after the intro's first frame (`window.__pcStartApp`). `scripts/old-browser-css-check.mjs` lists focus selectors Chrome 68 cannot read. No `#id` selector in `index.css`, `ui.css` or a theme (write `[id='...']`): one doubles the `:not(#\#)` weights behind every selector (`tests/legacyCss.test.mjs`).

---

## Code splitting

`App.tsx` loads `Admin`, `VideoPlayer` and `PersonPage` with `React.lazy(lazyImport(...))`. The pages, the tabs and `MainContentGrid` (title pages, Live TV's channel list, the per-category grid) have files of their own in `src/screens.ts`, fetched right after the first screen. `lazyImport` (`utils/staleBuild.ts`) reloads the page when a chunk of an older build is gone; while the server cannot be reached it asks again instead. `src/screens.ts` holds the other screens as `lazyPart`s (`utils/lazyPart.ts`), which can be fetched ahead and then draw in their first render, without the Suspense fallback: signed out Home and Login, and on a signed-in TV its own screens (`src/tv/`), are fetched before the first frame (`main.tsx` waits, 3 s at most); a signed-out TV fetches them while the sign-in page is shown; Discover starts at once; Search, My List, Sports, categories and People follow 2.5 s later while the app is idle. A tab whose file is not there yet is opened with `openTab`: the page shown stays until it is. A failed fetch ahead reloads nothing. Also on their own: the live connection (`context/socketClient.ts`, after the first render; `askUntilThere` asks again, and reloads at a quiet moment when it belongs to an older build), `utils/qrCode.ts` (the TV sign-in), the admin dialogs of a title's page, and Google's script (`utils/googleSignIn.ts`, only on the sign-in page of a server with Google sign-in). A type of such a package is imported with `import type`. Each has its own `Suspense` fallback at its call site. A new heavy feature tree not needed on first paint should follow the same pattern; a Vite chunk-size warning is the signal that something regressed.

---

## Path aliasing (`@/`) — plain alias, nothing surprising

Configured in exactly two places that must stay in sync: `vite.config.ts`'s `resolve.alias` (`'@': path.resolve(__dirname, './src')`) for the actual bundler/dev-server resolution, and `tsconfig.app.json`'s `paths` for TypeScript/editor resolution. Nothing dynamic or platform-conditional about it — if `@/` imports start failing to resolve after a `tsconfig` restructure, check that both files still point at `./src`, not just one.

---

## The `$WEBAPIS` script in `index.html`

`index.html` writes `<script src="$WEBAPIS/webapis/webapis.js">` only when `window.tizen` exists (a small inline script with `document.write`). `$WEBAPIS` is a Tizen-runtime macro, not a resolvable path, so keep it out of a normal `<script>` tag. The same `dist/` serves server and Tizen deploys, so don't strip it per target.

---

## LG and Samsung TV app folders

`npm run tv-apps` (`scripts/tv-apps.mjs`) builds `dist-tv/webos` and `dist-tv/tizen` from `platforms/launcher/` plus each TV's own `platforms/<tv>/` files. `PORTALCAST_VERSION=1.2.3` stamps the version into `appinfo.json` (webOS) and `config.xml` (Tizen). `.github/workflows/tv-apps.yml` runs it. Details: `platforms/README.md`.

---

## Key Files

- `kiln.toml` — build, test and install steps on kiln.
- `vite.config.ts` — dev proxy (`/proxy`, `/api`, `/live.m3u8`, `/player`, `/uploads` to `localhost:3000`), `VitePWA` config, browser targets, `@/` alias, `base: './'` (relative asset paths, since the same `dist/` is served from different mount points).
- `deploy.sh` — the only place `VITE_API_HOST` is overridden per target.
- `scripts/sync-dist.mjs` — postbuild sync into `portalcast-server/public/`.
- `scripts/tv-apps.mjs` — LG and Samsung app folders.
- `package.json` — `build` (`tsc -b && vite build`), `postbuild`, `tv-apps`, `lint`, `format`, `format:check`.
- `src/api/config.ts` — `getServerUrl()`, `setServerUrl()`, `getBaseUrl()`.
- `src/api/platform.ts` — `PlatformAdapter` and the `clientType` (`web`, `tizen`, `webos`).
- `index.html` — the Tizen `$WEBAPIS` script, theme bootstrap, intro.
- `tsconfig.app.json` — TS half of the `@/` alias.
