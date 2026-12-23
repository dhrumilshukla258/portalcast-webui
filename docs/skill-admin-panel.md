# Admin Panel — Skill Reference

Covers the React admin dashboard (`/admin` route) — `Admin.tsx` and its tab components. Backend counterpart: portalcast-server's `skill-admin-dashboard.md` and `skill-stream-tokens.md`.

---

## Deploying changes made here

This repo has no backend. `portalcast-server` serves the built output from its own `public/` folder. A change here is not live until the build is copied there and the server image is rebuilt; see [[skill-build-deploy]]. A stale deployed build is the usual cause of "I fixed it but it's still broken".

---

## Structure

All admin components live under `src/components/organisms/admin/`.

`Admin.tsx` is five sections with pages: a side menu on wide screens, chips on narrow ones, page links underlined under the section. The last section/page is remembered (`localStorage` `portalcast.admin.place`). Calm by default: Overview is the front page; charts, feeds and tables are one level deeper.

| Section | Page | Component |
|---------|------|-----------|
| Overview | — | `AdminOverview.tsx`: one health line, "Needs you" (only when something does: first the server's own notices with what to do, `needs.notices`, which hide their duplicates among the rest; then pending users, broken streams, security alerts today, failed jobs, missing/unmatched local titles, IPTV offline, stored-data problems, in-memory catalog answers that differed from the database; each row opens the right page), watching now, one line of today's numbers. One request, `GET /api/admin/overview`, every 10 s while visible |
| People | Users | `UserManager.tsx` |
| Content | Local libraries · Categories & titles | `LibrariesTab.tsx` · `ContentManager.tsx` |
| IPTV | Provider · Profiles · Activity · Broken streams | `ConfigTab.tsx` · `ProfileManager.tsx` (IPTV accounts) · `AdminStats.tsx` · `BrokenStreams.tsx` |
| Server | Settings & jobs · Security · Logs · API | `SettingsTab.tsx` · `SecurityTab.tsx` · `LogsTab.tsx` · `ApiReference.tsx` |

Activity (`AdminStats.tsx`): streaming now, IPTV portal requests as one line + thin bars + timeline, the per-request feed opt-in (socket subscription only while shown), recent sign-ins. Polls go through `hooks/useVisiblePoll.ts`: nothing is fetched while the browser tab is hidden.

Style: no bordered cards (`bg-white/[0.03]` panels or plain dividers), one accent (sky) for the current place, status colours only for status, zero values hidden, relative times.

`Admin.tsx` is only the section shell and navigation; each page is its own component. Dialogs used by the pages: `SetupGuide.tsx` (on Overview), `EditImagesDialog.tsx`, `FixMatchDialog.tsx`, `MergeTitleDialog.tsx`, `ImportUrlModal.tsx`.

`LogsTab.tsx` sends `start_logging` with `{ token }` (the admin JWT). The server ignores a join without a valid token and sends no error, so if Logs shows "No incoming logs..." forever, check that `useAuth()`'s `token` is set before the tab mounts.

Route guard: `App.tsx`'s `ProtectedRoute adminOnly` — redirects non-admins to `/`. Nav entry: `Header.tsx`'s user-avatar dropdown, gated on `user.role === 'admin'`.

---

## `ContentManager.tsx` — categories and titles

Uses the same backend endpoints as the server's legacy `/contentmanager` page (`/api/admin/genres`, `/api/admin/items`; see portalcast-server's `skill-content-manager.md`), from inside the normal app shell with no separate login.

Deliberate differences from the legacy page:
- Items are reordered with up/down buttons, not drag-and-drop. The buttons are disabled while a search filter is active, because reordering a filtered subset would corrupt the real order.
- No bulk multi-select move.

Race guard: `loadCategories` and `loadItems` use a request-sequence ref (`catsRequestRef`, `itemsRequestRef`); a response is applied only if it is still the latest request. Use the same pattern for any new async list load here.

State and handlers live in `src/hooks/useContentManager.ts`; `ContentManager.tsx` composes `admin/content-manager/CategoriesPanel.tsx` and `ItemsPanel.tsx`, which are driven by props.

A channel's edit row has the TV guide it shows (`content-manager/ChannelGuidePicker.tsx`): its own, that of another channel (searched by name on the server), or none, with what is on now in the picked one before it is saved. It is saved with the row's Save (`guideDraft` in the hook). The list says of each channel when it does not show its own guide, and when the channel chosen for it is gone. A server without `/api/admin/channel-guides` (404) shows no picker. Rules: the server's `docs/skill-profiles-epg.md`, "Another channel's guide, or none".

---

## `AdminStats.tsx` — Stats tab

- Polls `GET /api/admin/stats` once on mount, `GET /api/admin/streams` on a user-set interval (seconds input, default 5, minimum 1, stored in `localStorage` as `admin_stream_refresh_ms`), and `GET /api/admin/portal-metrics`. A live per-request feed (`start_portal_metrics` with `{ token }`) runs only while its toggle is on. Changing the interval only reschedules polls; shown data is replaced atomically.
- The Live Streams table has an All/Live/Movie/Series filter (`displayKind()` falls back to the transport `type` when `kind` is null).
- Title and Category columns show what the frontend sent when the stream started, not anything resolved server-side; see `skill-video-playback.md`, "Title/category display metadata".
- "Connected now" prefers the socket's `activeUserCount` (from `useSocket()`) over the REST `stats.connectedDevices`.

---

## Hook plus presentational split

Each of these pages keeps network calls, form state and handlers in a hook in `src/hooks/`, and the component is JSX composing smaller pieces. If a handler is not in the page's `.tsx`, look in the hook.

- **Activity**: `useAdminStats.ts` (polling, socket, and the exported `Stats`, `StreamSession`, `PortalMetrics`, `CATEGORY_ORDER`, `categoryColor`, `displayKind`). JSX uses `molecules/StatCard.tsx` and `molecules/PortalTimelineChart.tsx`.
- **Provider**: `useConfigTabActions.ts` (`Config`/`Group` types, load/save, import, the four provider-refresh actions, the destructive confirm flows). JSX: `ConnectionForm.tsx`, `LibrarySettingsForm.tsx`, `ImportUrlModal.tsx`.
- **Categories & titles**: `useContentManager.ts`, see above.
- **Profiles**: `useProfileManager.ts` (list, activate/enable/delete/duplicate/create, shared `ConfirmationModal` state). JSX: `admin/profile-manager/ProfileCard.tsx`, `CreateProfileModal.tsx`, `TitleWordsModal.tsx`.
- **Users**: `useUserManager.ts`. JSX: `ActiveSessionsPanel.tsx`, `AddUserModal.tsx`, `EditUserModal.tsx`.

---

## Key Files

- `Admin.tsx` — section shell; `AdminOverview.tsx` — front page; endpoints in `src/api/endpoints/admin.ts`
- `AdminStats.tsx`, `BrokenStreams.tsx`, `ConfigTab.tsx`, `ProfileManager.tsx`, `UserManager.tsx`, `ContentManager.tsx`, `LibrariesTab.tsx`
- `SettingsTab.tsx` — server settings and background jobs (`getSettings`, `saveSetting`, `resetSetting`, `sendTestEmail`, `getJobs`, `runJob`); a row shows the answer's `notice` after a save (a new address emptied its password or key)
- `SecurityTab.tsx`, `LogsTab.tsx`, `ApiReference.tsx`
- `src/hooks/useVisiblePoll.ts` — poll that pauses while the tab is hidden
- `src/context/useSocket.ts` — `activeUserCount`/`activeDevices`
