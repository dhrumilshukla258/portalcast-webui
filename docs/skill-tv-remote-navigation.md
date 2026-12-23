# TV Remote / D-pad Browsing Navigation

Covers focus navigation on browsing screens (content grid, category strip, search box, header). There are four separate remote-navigation systems; pick by where the key is pressed:

| System | File | Applies to |
|---|---|---|
| TV apps (Samsung, LG) browsing | `src/tv/remote.ts` via `src/tv/useTvRemote.ts` | every browsing screen when `isTvApp()` is true |
| Browser keyboard browsing | `src/hooks/useTVFocus.ts` | desktop and phone browsers |
| In-player controls | `src/components/organisms/video/hooks/useTVRemoteNavigation.ts` | while a stream is open |
| Channel-switch overlay | `src/hooks/useChannelListNav.ts` | the overlay inside the player |

Both browsing systems stand down while a stream is open (`streamUrl` set). Both mark elements with `data-focusable="true"`.

## TV apps: `tv/remote.ts`

`useTVFocus` starts `TvRemote` through `useTvRemote(isTvApp(), ...)`. It adds the `tv` class to `<html>`, listens for `keydown`/`keyup`, and follows the Android TV app's behaviour (see `docs/design-system.md`, Navigation).

- When a row comes anew without the focused card, the focus takes the card now in its place, so the page does not move; only without that row it goes to where the screen starts. Rows key their cards by title (`MediaCardRow.tsx`), so a card that only moved keeps the focus.
- Arrows go to the nearest focusable element in that direction on screen (distance along the direction plus misalignment across it). A held arrow moves at most once per 70 ms.
- Optional markup:
  - `data-tv-group`: a row, the tabs or the chips. Entering it from outside lands on the element last focused in it, else its `data-active="true"` element, else the nearest (the chips row starts at its first chip).
  - `data-tv-tab`: opened after 350 ms of focus unless `data-active`.
  - `data-tv-layer`: a full-screen layer. Focus stays inside it.
  - `data-tv-scroll="rows"` on a scroll box: the focused row is brought to its top.
  - `data-default-focus="true"`: where a screen or layer starts.
- Layers are `[role="dialog"]`, `[data-tv-layer]`, `.detail-modal-container` and `.categories-modal-container`. Focus belongs to the last open layer. When a layer opens, focus lands in it; when it closes, focus returns to the element focused before it opened.
- A screen or layer starts on its `data-default-focus` element, else the first element in a row or `.grid` outside the header, tabs and chips.
- Up from the content stops at the chips row before the tabs.
- OK activates on key release. Holding OK for 550 ms dispatches `contextmenu` (the title menu). A text box is focused for real only on OK; Up/Down leave it, Back/OK close the keyboard.
- Back (keyCodes 8, 27, 461, 10009): with a layer open it sends Escape to the layer and, if the layer is still open 80 ms later, calls the app's Back. On a screen with nothing open it goes to the active tab first, then the app's Back.
- Moving Down or Right into the last row of a `.grid` calls `onNearEnd`, which loads the next page (not for live TV).
- `mouseover` focuses the element under LG's pointer without scrolling.

## Browser: `useTVFocus.ts`

Its keydown handler, modal save/restore and focus-application effects all return early on TV apps.

**Flat index.** `getFocusableElements()` queries `[data-focusable="true"]` scoped to the open modal (`[role="dialog"]`, then `.detail-modal-container`, then `.categories-modal-container`), else the whole document. `focusedIndex` is a position in that array. Left/right move by 1; DOM order puts the category strip and header before the grid.

**Up/down.** A grid wraps into rows the flat array does not show, so up/down read the column count from `grid-template-columns` and jump by that many. If the jump leaves the current `.grid`/`.channel-list`, going up lands on the `[data-selected="true"]` element inside `[data-focus-group="categories"]`; going down lands on the element after the grid's last focusable, or calls `handlePageChange(1)` if none is left. Other `[data-focus-group]` regions use first/last-element checks.

A new region needs `data-focusable="true"` on every interactive element and, to count as a block, the `.grid`/`.channel-list` class or a `[data-focus-group]` wrapper. Without it, arrowing in works but arrowing out falls back to a plain move by 1.

**Initial landing.** `getFirstContentIndex()` prefers `data-default-focus="true"`, else the first focusable outside `<header>`. This keeps the glow off a layout-only Back button.

**Modal save/restore.** When `isDetailOpen`, `isConfirmingDelete` or `isCategoriesOpen` turns on, the hook saves the index and the focused element, then after 50 ms (the modal's children are not in the DOM in the same tick) focuses the modal's default element. When all three are off it restores by element identity, falling back to the saved index. `focusedIndex` is app state, not `document.activeElement`, and indexes a different array while a modal is open, so it must be restored explicitly.

**Pagination.** `checkAndFetchNextPage` runs after right and down moves. It calls `handlePageChange(1)` once the new index is within one row of the loaded items' end, and never for `contentType === 'tv'`. Arrow traversal is the only way a D-pad user reaches the end, so this is separate from the scroll listeners in `useInfiniteScroll.ts`. `handlePageChange` (`useMediaLibrary.ts`) guards against overlapping calls with `isFetchingMore`.

**Search box.** Enter on the search input starts typing; Down leaves it for the first content element; Enter or Escape stop typing.

**Ring.** The `.focused` class is shown only after a key press (not after a pointer press) in browsers.

**Uncached queries.** The focusable list, column count and modal checks re-run on every keypress. Grid contents change from several sources (pagination, category switch, modal open/close), and a cache that misses one produces navigation into stale elements.

## Tizen key registration

`useTVFocus` registers `MediaPlay`, `MediaPause`, `MediaPlayPause`, `MediaStop`, `MediaFastForward`, `MediaRewind`, `ChannelUp`, `ChannelDown` and the four color keys (`ColorF0Red` to `ColorF3Blue`) with `tizen.tvinputdevice.registerKey()` on mount and unregisters them on unmount. Unregistered keys produce no `keydown` at all on Tizen hardware, so a new dedicated remote button must be added to `keysToRegister` first. This cannot be seen in a desktop browser.

The browser handler maps keyCodes 403 to 406 (clear watched, movie, sort, tv), but that handler does not run on TV apps.

## Key Files

- `src/tv/remote.ts`, `src/tv/useTvRemote.ts`: the TV apps' remote.
- `src/hooks/useTVFocus.ts`: browser handler, modal save/restore, Tizen registration, `checkAndFetchNextPage`, focus application.
- `src/App.tsx`: calls `useTVFocus`; owns `focusedIndex`/`setFocusedIndex` and the modal flags.
- `src/components/organisms/browse/MainContentGrid.tsx`: `data-focusable` on cards and the `.grid` container.
- `src/components/organisms/discover/CategorySelector.tsx`: `data-focus-group="categories"` with `data-selected="true"` on the active button. (`DraggableCategoryList.tsx` only sets `data-selected`.)
- `src/hooks/useMediaLibrary.ts`, `src/hooks/useInfiniteScroll.ts`: `handlePageChange` and the scroll-driven pagination.
