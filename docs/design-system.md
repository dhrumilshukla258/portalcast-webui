# PortalCast design system

One design for the Android TV app and the web app. This file is the only copy; the TV app's repo
links here. Sizes are TV dp and web CSS px: the same numbers (a 1080p TV interface
and a desktop browser show them at about the same physical size). PortalCast keeps its own
logo and accent colour.

## Colours

| Token | Value | Use |
| --- | --- | --- |
| `background` | `#05080F` | Page background, behind everything: black with a blue cast, no pictures behind the UI; the web adds a faint blue light from the top |
| `surface` | `#121A2B` | Cards without art, rail, panels |
| `surfaceRaised` | `#1E293B` | Chips, buttons at rest, the active rail item |
| `surfaceHigh` | `#334155` | Hover / pressed |
| `primary` | `#38BDF8` | Accent: progress bars, active icon, links |
| `onPrimary` | `#082F49` | Text on primary |
| `text` | `#F1F5F9` | Main text |
| `textMuted` | `#94A3B8` | Meta lines, captions |
| `rating` | `#FBBF24` | The star before a rating |
| `focus` | `#FFFFFF` | Focus ring (TV) and keyboard focus (web) |
| `glass` | white 8 % / focused 18 %, border white 10 % | Buttons and panels over art |
| `error` | `#F87171` | Errors |

## Type

| Style | Size / weight | Use |
| --- | --- | --- |
| `display` | 40 / bold | Hero title when there is no logo art |
| `title` | 28 / bold | Detail page title, screen titles |
| `rowTitle` | 20 / semibold | Row headings ("Continue Watching"), with a 13 muted count after them ("1245 titles") |
| `body` | 14 / regular, line 1.5 | Overviews (hero: at most 3 lines, 560 wide; detail: 4 lines, 640 wide) |
| `meta` | 13 / medium | Meta lines: rating, year, age, runtime, genres |
| `caption` | 12 / medium | Card labels, cast roles |

## Spacing and shape

- Edge to edge: the header, the filter bar and panels run the full width or height of the screen; no small floating rounded boxes for them. TV filter lists are a full-height panel along the right edge; the phone's filters and category list fill the screen.

- Spacing steps: 4, 8, 12, 16, 24, 32, 48. Screen side padding 48 (web: 48 on desktop, 16 on a phone).
- Rows: 24 between rows, 12 between a row title and its cards, 16 between cards.
- Radius: cards 8 (the Android TV app's posters 14), buttons and chips 10 (pill for chips), panels 16, cast photos round.
- Side panels (Filters and a selector's values, the player's subtitles / audio / settings): full height along the right edge, 460 wide (the web's Filters 440; subtitles 540, the web's player 420; a phone's is the whole screen). Inner corners 16, a fill from `#111A2D` at the top to `background` at the bottom, a faint light along the inner edge instead of a border, and a shade over what is behind that darkens towards the panel. A header (title, an optional muted line), a 6 % divider, small upper-case section headings ("SOURCES"). Rows: radius 10, 48 high, a check when chosen, the label (and a muted second line), a value on the right, a chevron when it opens more; focused, the accent fill. Back (Escape) closes it on the first press.

## Navigation (top tabs)

- The same five tabs everywhere: Home, Live TV, Sports, Search, My List. Phone: the bottom bar (icon over label). PC and TV: text tabs across the top after the PortalCast logo, a Settings icon on the right (TV); the current tab in `text` with a 2 high `primary` underline.
- Home's sections, the same everywhere: a chips row Movies · Series under the tabs (compact chips from the left). Movies and Series are two switches over Home, which shows both: on Home both are on; choosing one narrows to it (its chip stays on, the other goes off); choosing the other then turns both on again (Home), as does choosing the only one on. Cast opens from the Cast row's title (the web also has a Cast button in the header). A chip that is on has one look, the light fill (white 15 %, a 40 % outline), never white or blue. It is the only row under the header on phone, PC and TV (never two rows at the top), with the page's Filters button on the right: a full-screen picker on a phone, a full-height side panel on PC and TV. The Filters follow the chips: Movies alone, the movie filters and its Sources (My library, IPTV categories); Series alone, the series ones; both, every filter (Channel / Platform too) and the Sources of both types ("My library · Movies", "· Series", "IPTV categories · Movies", "· Series"). Movies, Series and Cast count as Home (its tab stays underlined).
- TV: Up from the content reaches the chips row (on Home and its sections) and then the tabs, Down goes back in; resting on a tab for 350 ms shows its screen, Center at once (the last screen is remembered). Back goes to the tabs, then out of the app.
- Web on a phone (under 640 wide): Settings from the profile button. Under 768 wide, Discover's filters are one "Filters" button (Home: a full row; Movies / Series: beside the title) opening a full-screen picker: Show (Movies / Series, on Home) or "Browse by category" (Movies / Series pages), then the five selectors, then a selector's values; the phone's Back steps back a level, then closes it; the row of selectors is for wider screens.

## Cards

- Poster 2:3, width 130 (web: 150 on desktop, 112 on a phone; the Android TV app: from the free height, 96 to 150, 118.9 on a TV), radius 8 (the Android TV app 14), image cropped to fill.
- Focus / hover: scale 1.06, white ring 2 (the Android TV app: 1.08, ring 3); the title appears under the focused card in `caption` ("Lanterns · S1E3" for an episode).
- Continue Watching (web): the hero is the one landscape tile (the last title); the row under it (the other titles; the hero's is not repeated) is posters the size of the other rows', in one scrolling row like every other (never wrapping), a 3 high `primary` progress bar along the bottom and "Episode · 23 min left" under it. The TV keeps wide 16:9 cards (300 wide).
- Rows on a phone: left-aligned titles, posters only (the art carries the title), about 3.3 posters a screen; the first prepared row on Home has larger posters (about 2.3 a screen).
- Rating badge on posters in rows: top right, a dark pill (black 60 %) with the `rating` star and the rating ("★ 8.4"), `caption` size. Only for a real rating (`rating_best`).
- No art: `surface` tile with the title's first letter.
- Images at card size: w342 (web w500 at 2x); ambient backdrops w780; hero backdrops w1280 (TV: `util/ImageSizes.kt`; web: `src/utils/imageSize.ts`).

## Title menu

- Every title card opens one menu: hold Center on the TV, hold on a phone, right-click or the ⋯ button (on hover) on a PC. Items: Add to / Remove from My List, Mark as watched (leaves Continue Watching and suggestions, feeds Because you watched), Not interested (kept off that viewer's Home rows, so new things show), and on Continue Watching cards Remove from Continue Watching. Home's rows and Continue Watching refresh after an action.

## Hero (Home, Movies, Series)

- Height 52 % of the screen on the web TV apps, 42 % on the Android TV app (its rows get the rest, and their posters are sized to fit). The backdrop sits right, faded into `background` from the left (to 60 % width) and from the bottom.
- Left column, 48 from the edge, 560 wide (the Android TV app 620): the title (`display`; logo art may replace it when present), the episode line for something in progress ("S1 E3 · …And the Bag's in the River"), the year, the overview (3 lines), and for something in progress a 4 high progress bar with "30 min left".
- Follows the focused card (TV) or the hovered one (web), changing after 400 ms of rest so moving fast does not flicker.

## Detail page

- Full-screen backdrop, faded as the hero. Left column, 640 wide: logo art (or `title`), meta line (star + rating, outlined age badge, year, runtime, genres joined by " · "), overview (4 lines), "Directed by" in `textMuted`.
- Buttons in a row, 10 radius, 44 high: **Play** (white fill, dark text; series: "Resume S1E3 · 12:34" when there is progress; movie: the web "Resume · 12:34", the Android TV app "Resume from 12:34" with "Play from start" beside it), **Trailer** (glass; the web only, the Android TV app has none), **Add to List / In My List** (glass, check icon when in the list).
- Then rows: **Cast** (round photos 88, name in `caption` bold, role in `caption` muted, 2 lines; opens the person page), **More Like This** (posters), and for series the seasons and episodes.

## Motion

- Focus scale 120 ms; hero and backdrop crossfade 300 ms; a side panel slides in 48 and fades in 240 ms (its shade fades with it), and moving between its levels fades the content in place 140 ms; only transform and opacity animate (TV: graphicsLayer; web: CSS keyframes); nothing else animates while scrolling (TV hardware drops frames).

## Screens

| Screen | Layout |
| --- | --- |
| Home | Hero (the first Continue Watching title, else the focused card), Continue Watching (wide cards), the server's personal rows (`/api/v2/home`), What's new, genre rows in the viewer's order |
| Movies / Series | A header ("Movies", "N films"), then rows: Trending now, Top rated, the personal rows for this type, genre rows; a "Categories" chip opens the per-category browse |
| Detail | As above |
| My List | Grid of posters, newest added first |
| Cast | Home's third section: cast and crew as posters (photo 2:3, name, "Actor · 112"), most popular first, a chip per role (All, Actors, Actresses, Directors, Creators, Writers; Actors / Actresses once genders are known), a search box on the web (the TV searches people in Search); a person opens their page |
| Live TV | Categories (groups) on the left, the channel list with what is on now, a details pane with now/next and the guide |
| Search | Search box; titles (one result per title, versions in a picker), channels and people |
| Sports | The next 30 days of the sports and leagues each viewer chooses by day ("Today", "Tomorrow", "Sat 24 Oct"), a chip per sport; a row per game: time (or LIVE), the fixture and "League · City", then the channel the guide shows it on (plays it; several: pick one) or the broadcasters and "Find channel" (Search on Live TV). Credit line "Schedule: sporting-events.org". |
