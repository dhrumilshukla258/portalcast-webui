# CLAUDE.md

Start-here map for Claude Code in this repository. Read this, then only the area you touch.

## What this is

PortalCast Web: the React 19 + Vite + TypeScript + Tailwind 4 web app (PWA) of PortalCast. It talks
only to `portalcast-server`'s `/api/v2/*`. The same code runs on PC, phone and tablet, and as a TV
mode (`src/tv/`) inside the LG webOS launcher and the Samsung Tizen app (`platforms/`). The
Android TV app ([portalcast-tv-android](https://github.com/dhrumilshukla258/portalcast-tv-android))
is the sibling client: same features, same behaviour, separate code.

## Build and check

- `npm run dev` (port 5173, proxies the API to a local server), `npm run build` (`tsc -b`, `vite build`,
  then `scripts/sync-dist.mjs` copies `dist/` to `../portalcast-server/public`), `npm run tv-apps`,
  `npm run lint`, `npm run format:check`.
- Builds and checks run on kiln (`kiln.toml`), not on the dev machine: `check` day to day (types and tests),
  `linux` when the bundle is needed. `scripts/*-check.*` are small checks for one area; `tests/*.test.mjs` run with `node --test`.
- Browsers from 2018 must keep working (`SUPPORTED` in `vite.config.ts`: Chrome 68, Safari/iOS 12,
  Firefox 78, Edge 79). No newer CSS or JS without a fallback; `scripts/old-browser-css-check.mjs` guards CSS.
- A change is live only after the build is copied into the server's `public/` and the server is deployed:
  see `docs/skill-build-deploy.md`.

## Areas (each has a skill in `.claude/skills/<name>/SKILL.md`: gotchas; the doc: detail)

| Area | Doc |
|---|---|
| Browsing, playback URL resolution, `useAppNavigation`, `useMediaLibrary` | `docs/skill-video-playback.md` |
| Home and Discover (rows, filters, variants) | `docs/skill-discover.md` |
| Portal-native grid, detail pages, Continue Watching | `docs/skill-browsing-grid.md` |
| `src/api/` client, types, endpoints | `docs/skill-api-client.md` |
| Sign-in, tokens, TV device-code login | `docs/skill-auth.md` |
| Admin dashboard | `docs/skill-admin-panel.md` |
| Socket.IO, casting | `docs/skill-socket-casting.md` |
| TV remote focus (browse screens) | `docs/skill-tv-remote-navigation.md` |
| Build, PWA, deploy | `docs/skill-build-deploy.md` |
| Look and layout (shared with the TV app) | `docs/design-system.md` |
| Themes | `src/themes/README.md` |
| LG and Samsung apps | `platforms/README.md` |
| Logo kit | `brand/README.md` |
| Sibling repos | `.claude/skills/project-ecosystem/SKILL.md` |

## Rules that break things when ignored

- Never play `item.cmd` of a movie or episode: it is raw upstream data. Resolve through
  `resolveStreamUrl()` and `/api/v2/movie-link`. Only live channels arrive pre-tokenized. A `cmd` may
  be sealed (`sealed:...`): pass it back unchanged.
- No client-side wrapping of stream URLs (`btoa(`, `/proxy?url=`): the server accepts only its own tokens.
- No CDN for scripts, styles or fonts (`tests/noCdn.test.mjs`); hls.js is vendored in `vendor/`.
- Icons come from `src/components/ui/icons/`, one file each (licences in `vendor/`).
- Every async fetch in `useMediaLibrary` carries a request id; only the newest may commit state.
- Same behaviour as the Android TV app for progress rows (two rows per episode, `catalogId`),
  episode naming (`src/utils/episodeInfo.ts`), words shown (`src/copy.ts`; the TV app has `ui/Copy.kt`),
  and the design system. Change one app, mirror the other. Variant labels, episode order, the
  TV seek ramp and trying a stream again have one JSON file of cases, `tests/shared-cases/` (the same file in the TV repo's
  `app/src/test/resources/shared-cases/`), run by `tests/sharedCases.test.mjs`.
- New non-admin mutations on the server must sit under `/api/user/*` or they get 403.
- Every screen must work with the remote alone on TV (`data-focusable`, `useTVFocus`); no hover-only actions.
- The repo is public: no server addresses, provider names, accounts or tokens in code, docs or fixtures.
- Docs show how it works now; history goes to git. One fact, one home.
