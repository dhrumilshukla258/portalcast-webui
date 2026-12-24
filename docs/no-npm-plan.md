# Moving the web app off npm: plan (2026-12-22)

Status (24 Dec 2026): phases 1 and 2 are done, the others are a proposal. Sizes marked *measured* were read from the shipped bundle (webui `7a4bbb8`) on 2026-12-22. Sizes marked *estimate* are to be proven by the phase that names them.

## Recommendation

**Keep TypeScript. Drop npm. Do not move the web app to Rust/WebAssembly.**

1. Replace React with a copy of Preact 10 kept in this repo. The components stay almost as they are.
2. Replace the player library with our own thin layer over a copy of hls.js kept in this repo.
3. Write the small libraries ourselves (router, toasts, icons, socket client, service worker).
4. Build with pinned single binaries (esbuild, the TypeScript native compiler, Tailwind's standalone build for now) driven by one small Rust tool on kiln. No `package.json`, no lockfile, no `node_modules`.

The result is about 125 KB of gzipped JavaScript for the first load instead of 206 KB on a new browser, and about 135 KB instead of 255 KB on a 2018–2020 TV (*estimate*).

## Does going low level help here?

Not in the way it does on the server. Plainly:

- **WebAssembly would drop devices or need a special toolchain.** Today's Rust uses, by default, WebAssembly features that our oldest browsers lack:

  | Feature Rust turns on by default | Chrome from | Safari from |
  |---|---|---|
  | sign extension | 74 | 14.1 |
  | bulk memory, float conversion (Rust 1.87+) | 75 | 15 |
  | multi-value | 85 | 13.1 |
  | reference types | 96 | 15 |

  Our floor is Chrome 68 and iOS 12. A default build does not load there. Switching the features off means rebuilding Rust's standard library with a nightly compiler; kiln pins stable Rust.
- **It would start slower on those TVs.** Chrome's fast WebAssembly compiler came in Chrome 69, for Intel desktops only. A Chrome 68 TV compiles all of the module with the slow, optimising one.
- **It would not draw faster.** WebAssembly cannot touch the page. Every element, class, focus and event still goes through JavaScript, with text copied across. Our work is page work: cards, rows, focus.
- **The low-level parts already are.** The browser decodes video, scrolls and animates in native code.

The fast version of this app is less JavaScript, less CSS and fewer page updates.

## What "no npm" really gains

npm never runs on the server or in the browser. kiln already installs offline, from a vetted vault, with install scripts off. So the gain is narrower than it sounds, but real:

- **Fewer strangers in the build.** The lockfile has 714 entries (*measured*), 619 of them build and lint tools. Any of them could change the bundle. After: 3–4 binaries and 3 copied libraries (Preact, hls.js, a QR encoder), each pinned by hash.
- **Less code on the device**, because the replacements are smaller. That comes from the replacing, not from npm.
- **No Node in the build**, in line with the server plan.

It does not remove trust. We would still trust esbuild, the TypeScript compiler, Tailwind's binary (npm code packed in one file), Preact, hls.js and the Rust tool's crates.

**The bigger supply-chain hole is not npm.** The player library downloads hls.js in the browser, at play time, from a public CDN, as `hls.js@^1.5.0`: whatever version is newest, with no integrity check. The page's security policy allows it. That script runs with the viewer's session. It also means HLS (all live TV) fails on a network without internet, unless the browser plays HLS itself. Phase 1 closes this first, and it is worth shipping even if nothing else here is approved. The page also loads an icon font from Google that nothing uses.

## What we have today

33,664 lines in `src/` (*measured*): components 17.6k, hooks 6.2k, contexts 2.4k, API client 2.2k.

| File | Raw KB | Gzip KB | When it loads |
|---|---|---|---|
| main script | 673 | 206 | start |
| polyfills | 129 | 49 | start, old browsers only |
| main stylesheet | 414 | 36 | start |
| Minimal / Console stylesheet | 37 each | 4–5 | start, if picked |
| player | 405 | 123 | first play |
| hls.js 1.6 full build | 542 | not measured | first HLS play, from the CDN |
| admin | 150 | 37 | admin page |

What the main script holds, by slicing the shipped file (approximate, gzip): React and React DOM 61, socket.io client 12, QR code 10, router 8, toasts 8. That is about 98 of 206 KB. The rest is our code and icons.

How deep each library sits:

- **React:** `useState` appears 478 times, `useEffect` 292, `useCallback` 205 (text matches, imports included); 7 files with portals, one class component. No React 19 server or form features. One component takes `ref` as a plain prop (`ui/SearchField.tsx`).
- **vidstack:** 12 files. We use the player element, captions, time slider, a few buttons and 5 hooks. The recovery logic, remote control, gestures and settings menu are already ours.
- **Router:** done (24 Dec 2026): `src/router.tsx`, 6 pages, hash addresses. **Live connection:** done: `src/context/ownSocket.ts`; 12 events in, 9 out.
- **Icons, messages, QR code, ids:** done: `src/components/ui/icons/`, `src/toast.ts` with `ui/Toaster.tsx`, `src/utils/qrCode.ts`, `src/utils/uuid.ts`.
- **Focus:** `useTVFocus.ts` and `tv/remote.ts` work on the page itself (`data-focusable`), not on React. They carry over to any option that keeps the same markup.
- **CSS:** about 2,000 class names. 168 KB of the 414 KB is one repeated trick, `:not(#\#)`, that stands in for cascade layers on old browsers. Without it the file is 262 KB. The browser must parse and match all of it.
- **Tests:** two test files and a few check scripts. There is no screen or behaviour suite, so Phase 0 builds one.

## The options

Hours are one agent's working time: writing, checking and fixing. They leave out kiln queues, beta weeks and the owner's time on real TVs. They are estimates; re-plan at twice the number.

| | A. TypeScript, vendored Preact, own build (recommended) | B. Rust → WebAssembly | C. React, vendored and pruned | D. Hybrid |
|---|---|---|---|---|
| Old devices | Yes: Preact 10 goes back to IE 11 | No by default; nightly Rust and a rebuilt std to try | Yes, as today | Same problem as B, plus a JS fallback |
| First load on an old TV | ~135 KB gzip JS (*estimate*) | Largest: one module of 1 MB or more raw (*estimate*), slow compile, plus JS glue | ~185 KB (*estimate*) | A or C plus the module |
| Frame rate | Same page work, less library code; must be measured | Page calls cross a border each time | As today | No gain: no heavy loop to move |
| Memory | Less code and fewer internal objects; measured in Phase 4 | Module memory grows and is never given back | As today | More than A |
| Player and HLS | Own layer on hls.js | Still hls.js in JavaScript | vidstack stays, or own layer | As A |
| Accessibility | Same markup; own slider and menus need checking | All rebuilt | As today | As A |
| Work | ~12.5 h, about 6k lines new or changed | 30–50 h, all 33.6k lines plus every screen re-checked | ~8 h | A plus 3–5 h per module |
| Risk | Medium, in 8 steps that each ship | High, one long rewrite | Low | Medium, little to win |
| npm gone | Yes | Yes, but hundreds of crates instead (*estimate*) | Yes | Yes |

Notes:

- **B.** Leptos, Dioxus and Yew differ in size (one 2026 write-up's small dashboard: 86, 210 and 180 KB gzipped) but share the limits above. Hand-written `web-sys` is smaller, with the most code to write.
- **C** is the fallback if Preact fails its checks: everything else in the plan still holds.
- **D.** The heavy work (catalog, search, matching, guide) is on the server, in Rust. A good place to stay.
- **An own reactive layer instead of Preact** would mean rewriting every component to save about 10 KB gzip. Not worth it.
- **Preact 11 is too new.** Its floor without polyfills is Chrome 71 and Safari 12.1. We take the last 10.x.
- **A Rust bundler (swc or oxc crates)** pulls in far more crates than esbuild's one dependency. Rolldown and SWC are mainly shipped through npm. Bun does not lower code for old browsers.

### Tools without npm

| Job | Tool | Without npm? |
|---|---|---|
| Bundle, lower, minify JS | esbuild (Go) | Yes: one binary, one Go dependency, can be built from source. We already lower to Chrome 68 with it. No plugins in this form, none needed |
| Type check | TypeScript 7 native compiler | Yes: one 25 MB binary and its type files. Already in use here, through npm |
| Lower and minify CSS | Lightning CSS | Yes, as a Rust crate inside our tool |
| Utility classes | Tailwind standalone | Yes: one binary. Large and opaque, so Phase 7 removes it |
| Lint and format | Biome | Yes: one binary |

Known limits of esbuild: code splitting is marked "work in progress" with an import-order issue, and it does not add polyfills. We have a handful of lazy parts and keep a short polyfill file, so both are manageable.

## Rules every phase keeps

- One phase is one beta cycle or less. Each ships alone and can be undone alone.
- The markup, class names, `data-*` marks, addresses (`#/…`) and saved settings stay the same.
- All three themes, TV mode, phone, tablet and desktop pass before a merge.
- No phase may make first load, memory, frame times or focus speed worse than its baseline.
- Nothing newer than Chrome 68 / iOS 12 without a fallback.
- Copied libraries live in `vendor/<name>/` with their licence, version, source address and SHA-256. They are never edited. The tool checks the hash on every build. The pull-request guard covers `vendor/` and the tool list.

## Phases

### Phase 0: baseline and parity harness (~1.5 h)

- **Goal:** be able to prove "nothing changed".
- **Build:** a script that drives Chromium 69 and current Chrome over their debugging port, with recorded API answers and no server. It uses no npm package (today's checks use puppeteer and playwright). It covers every screen × 3 themes × 4 sizes, plus TV mode. Per screen it saves a picture, the page tree, the accessibility tree and the computed styles of marked elements.
- **Behaviour cases:** arrow-key walks per screen (which element has focus after each key), Back, open and close each dialog, login, search, filters, play, seek, subtitles, audio track, next episode, stream errors, cast, toasts.
- **Baseline to record** (five runs, middle value; the old TV itself where the owner can):

  | Number | How |
  |---|---|
  | KB per file, raw and gzip | from the build |
  | Start: first frame, first card, app ready | performance marks, Chromium 69 at 6× CPU slowdown, and a real TV |
  | Script parse and run, style time at start | browser trace |
  | JS heap: Home, after 10 screens, after 30 min of live TV | forced clean-up, then heap size |
  | Frame times p50 / p95, dropped frames | holding an arrow on Home; scrolling a long grid; opening a title |
  | Key press to focus drawn, p95 | trace |
  | Time to first video frame: live, movie | player events |

- **Done when:** two runs of the same build show no differences and the numbers are in this file.
- **Rollback:** nothing ships.

### Phase 1: no third-party scripts for playback or icons (~0.5 h)

- **Goal:** hls.js comes from our own server, at a fixed version.
- **Replaced:** the CDN download → `vendor/hls.js`, given to vidstack as its library. The unused Google icon font → removed.
- **Keep the full build of hls.js.** The light one leaves out alternate audio, subtitles, and HEVC and AC-3 in transport streams, which IPTV uses.
- **Left on purpose:** Google sign-in, Google Cast and YouTube trailers load from their owners, only when used.
- **Parity:** live, movie, audio track and subtitle cases, with the internet cut off.
- **Done when:** live TV plays on a network without internet, and a trace shows no request to a CDN.
- **Rollback:** previous webui build.

### Phase 2: small libraries (done 24 Dec 2026)

- `uuid`, `qrcode`, `lucide-react`, `react-icons`, `react-toastify`, `react-router-dom` and `socket.io-client` are replaced by our own files (listed above under "What we have today"). Copied shapes and code keep their licences in `vendor/`.
- Icons stay one file each: in one shared file, icons of lazy screens would land in the first load.
- **Checks:** a unit test per part; the QR code is the old one module for module; screen test flows `pages`, `message` and `old-build`.

### Phase 3: own player layer (written, off by default; not yet played in a real browser)

- **Goal:** drop `@vidstack/react` (with `media-captions` and `@floating-ui`).
- **Replaced with** `src/player/`, about 2,700 lines:
  - a `<video>` element and a small state store that only wakes the parts reading a value;
  - HLS through hls.js where the browser has Media Source, else the browser's own HLS (iPhones);
  - quality, audio and subtitle lists; autoplay, resume and fullscreen, with the iPhone's own fullscreen;
  - subtitles: WebVTT, SRT and SSA, with our delay setting and per-theme style;
  - time slider with mouse, touch and keys, and correct screen-reader values;
  - Google Cast through Google's own script, and AirPlay as Safari provides it.
- The time and progress bar are written straight to the page, not through component updates.
- `useHlsRecovery.ts` keeps its rules and its hls.js settings.
- **How it ships:** both players are in the build as separate lazy files (`libraryKit`, `ownKit`), and only the chosen one is loaded. The app takes every part from `@/player` (`index.ts`); `types.ts` is what both offer. The choice is per device, in one place (`choice.ts`): open the app once with `?player=new` (or `?player=old`) before the `#`; it is remembered. The default is old. Beta starts on old, then switches. The old one is deleted two releases later.
- **What the app uses of the library** (all that `src/player/own` does):

  | Part | Used |
  |---|---|
  | Components | player, provider with `<track>` children, captions, controls group, time slider, time, full screen button, Google Cast button |
  | Hooks | player, remote, state, options for quality, audio and captions |
  | State | `paused`, `playing`, `started`, `waiting`, `fullscreen`, `duration`, `currentTime`, `volume`, `muted`, `error` |
  | Remote | play/pause, mute, volume, full screen; a press comes back as `event.request` (`media-play-request`, `media-pause-request`) |
  | Events | provider change, can play, autoplay refused, volume, time, waiting, playing, pause, error, ended; listeners also for `play`, `pause`, `stalled` |
  | Player | `play()`, `pause()`, `currentTime`, `duration`, `volume`, `muted`, `playbackRate`, `textTracks`, `audioTracks` |
  | Provider | `type`, `library`, `config`, `onInstance`, `appendSource`, `removeSource` (`useHlsRecovery.ts`) |
  | Storage | the start position and saving it; no volume, language or quality |
  | Page marks | `data-started`, `data-autoplay-error`, `data-stream-type`, `data-controls`, `data-fullscreen`, `data-part="cue"`, `--slider-fill`, `--slider-progress` |
  | Not used | picture in picture, an AirPlay button, thumbnails, chapters, layouts, keyboard shortcuts, YouTube, Vimeo, DASH, audio gain, caption regions |

- **What differs on purpose:** the words of a subtitle go in as text, never as HTML; a quality picked while Auto already plays it is held; the player also starts in a hidden tab; Google Cast gets the full address of the stream; caption boxes are not placed by the file (neither are they with the old player, whose CSS for it is not loaded).
- **Known in both players:** the volume and mute kept for the account are set at can-play and then overwritten with full volume (vidstack does that because `playbackPositionStorage` names no volume; the new player does the same to stay equal). The fix is to let the storage answer with them.
- **Checks so far:** `tests/ownPlayer.test.mjs` (events and their order, old sources, clean-up, with an invented video and hls.js), `tests/cues.test.mjs`; every screen test that plays video also runs with the new player (`-new`).
- **Parity, still to do:** a recorded list of player events per case, old against new; real streams on LG, Samsung, iPhone, Android and desktop; 4 h of live TV without a stall that the old player does not have.
- **Done when:** time to first frame and heap are no worse, and the player file is under 40 KB gzip without hls.js (*estimate*, from 123).
- **Rollback:** the setting.

### Phase 4: Preact in place of React (~1.5 h)

- **Goal:** drop `react`, `react-dom`, `@types/react`, `@types/react-dom`. It comes after Phase 3 because vidstack is the last library that depends on React itself.
- **How:** copy Preact 10.29.x (MIT, no dependencies) into `vendor/preact` and point the names `react` and `react-dom` at its compatibility layer. Imports in our files do not change.
- **Known differences to fix first:**
  - Events do not pass from a portal to its React parent. Check the 7 files with portals.
  - Handlers sit on the elements, not on the root. Check the order against our 64 listener calls.
  - `SearchField` must use `forwardRef`.
  - Text boxes, focus events and update timing need the harness's focus walks in every dialog.
- **Parity:** full harness, then a week on beta.
- **Done when:** the main script is about 50 KB gzip smaller (*estimate*), and heap and frame times are no worse.
- **Rollback:** point the two names back at React. Its packages stay in the lockfile until Phase 6.

### Phase 5: polyfills and hot paths (~1 h)

- **Replaced:** `core-js`, through `@vitejs/plugin-legacy` → `src/polyfills.ts` with only what we call and the floor lacks (such as `structuredClone`, `flatMap`, `allSettled`, `AbortSignal.timeout`, and what hls.js and Preact need). Target under 8 KB gzip, from 49.
- A check in the build lists every newer browser feature the bundle uses, so none slips in.
- Fix the worst frames that the baseline shows: rows that re-render on focus, work off screen.
- **Done when:** Chromium 69 passes everything, an iOS 12 device starts and plays, and p95 frame time on an old TV is under 16.7 ms or better than the baseline.
- **Rollback:** previous webui build.

### Phase 6: the new build, npm gone (~2.5 h)

- **Goal:** delete `package.json`, `package-lock.json` and the npm vault input.
- **New:** `tools/webbuild`, a small Rust program with no `unsafe`. It runs the type check, esbuild and Tailwind; flattens and lowers the CSS; copies `public/`; hashes names; writes `index.html`, the service worker and its file list.
- **Service worker:** own `sw.js` (~150 lines), same address and rules as today: app files up front, posters first from cache with the same limits, API and streams never. It removes the old caches when it takes over.

| Package | Replacement |
|---|---|
| `vite`, `@vitejs/plugin-react`, `terser` | esbuild + `webbuild` |
| `@vitejs/plugin-legacy` | esbuild target + `polyfills.ts` |
| `vite-plugin-pwa` (Workbox) | own `sw.js` and manifest |
| `@vite-pwa/assets-generator` | nothing: the icons are already in `public/` |
| `tailwindcss`, `@tailwindcss/postcss` | Tailwind standalone binary, until Phase 7 |
| `postcss`, `@csstools/postcss-cascade-layers`, `browserslist` | `webbuild`; our two plugins (467 lines) are ported |
| `lightningcss` | the same library as a Rust crate |
| `typescript`, `@typescript/native` | the native compiler binary |
| `eslint`, `@eslint/js`, `typescript-eslint`, both eslint plugins, `eslint-config-prettier`, `globals`, `prettier`, `prettier-plugin-tailwindcss` | Biome |
| `@types/node` | not needed |

- **How it ships:** both builds run on kiln for one beta cycle and are compared: rule by rule for CSS, by harness for the rest. Then the server's `public/` takes the new one.
- **Cost:** saving a file reloads the page in development; Vite's in-place update is lost.
- **Parity:** install the app from the old build, update to the new one, go offline, and roll back again.
- **Done when:** a clean kiln job builds the app with no npm and no Node, and the output is no larger.
- **Rollback:** the old build files return from git. The npm vault input is kept for two releases.

### Phase 7: smaller CSS, no Tailwind binary (~1.5 h)

- **Goal:** `webbuild` writes the utility classes itself, only the ones we use, in the right order, without the `:not(#\#)` trick. The class names in components do not change.
- **Parity:** the computed style of every element on every screen, old against new, in both browsers.
- **Done when:** the main stylesheet is under 262 KB raw (from 414), style time at start is lower, and the only tools left are esbuild, the TypeScript compiler, Biome and `webbuild`.
- **Rollback:** the Tailwind step stays behind a build flag for two releases.

## Open questions

| Question | Recommended default |
|---|---|
| Ship Phase 1 on its own, now? | Yes. It is small and fixes a real risk |
| Copy sources into the repo, or keep them only in the kiln vault? | In the repo: visible in review, and other people can build it |
| esbuild from the published binary or from source? | Published binary, hash-pinned. From source later if kiln gets Go |
| How do outside contributors build without kiln? | `webbuild` fetches the same pinned binaries and checks their hashes |
| May tests still use Node? | Yes, as a plain pinned binary with no packages; the build itself uses none |
| Which old devices are real tests, not only Chromium 69? | One LG 2020, one Samsung 2019 or 2020, one iOS 12 phone. Without them, say "not tested" |
| Packaging the LG app needs LG's npm tool | Leave it in the release job for now. It never touches the web app |
| Store the session where scripts cannot read it? | A separate plan, after Phase 1 |
| Stop halfway? | Safe after any phase. Phases 1–5 give the smaller app; 6–7 remove npm |

## Checked and not checked

- **Checked 2026-12-22:** bundle sizes, line and use counts, the CDN address in the shipped player, the lockfile, and WebAssembly versions, Rust defaults, Preact floors, hls.js builds and esbuild limits from their own pages or data (Preact 11's floor from a news report).
- **Not checked:** start time, heap and frame times (Phase 0), any real TV, hls.js's gzip size, the size and hashes of Tailwind's binary, how many crates `webbuild` needs, and Biome's match with today's lint rules.

Sources: [Rust WebAssembly target](https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-unknown.html), [feature table](https://webassembly.org/features/), [V8 Liftoff](https://v8.dev/blog/liftoff), [esbuild](https://esbuild.github.io/getting-started/), [Preact differences](https://preactjs.com/guide/v10/differences-to-react/), [Preact 11](https://infoq.com/news/2026/12/preact-11-stable), [hls.js](https://github.com/video-dev/hls.js/), [Tailwind standalone](https://tailwindcss.com/blog/standalone-cli), [WebAssembly framework sizes](https://www.pistack.xyz/posts/2026-08-29-dioxus-vs-yew-vs-leptos-rust-wasm-frameworks-comparison/).
