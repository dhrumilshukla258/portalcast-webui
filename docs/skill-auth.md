# Auth & Login

Covers session/token state (`src/context/AuthContext.tsx`) and the Login page's sign-in flows: credentials, Google, Jellyfin and the TV QR device code. Also password reset and first-start setup. Server counterpart: `/auth/*` (signup, login, jellyfin, google, forgot/reset-password, device code/poll, setup status).

## `AuthContext.tsx`

- Token, refresh token and user are read from `webPlatformAdapter.storage` synchronously in the `useState` initialisers, so the first render already knows whether a session exists. Storage keys: `auth_token`, `refresh_token`, `auth_user`.
- `loading` starts `true` and flips once `refreshProfile()` has finished (or there is no token). `ProtectedRoute` (`App.tsx`) waits on it. A stored token may be invalid server-side, so keep the gate.
- `ProtectedRoute` sends a logged-out visitor to `/login` in a TV app (`isTvApp()`), otherwise to `/home`. `adminOnly` routes send non-admins to `/`.
- `refreshProfile()` also runs when the tab becomes visible or the window gets focus, so preferences changed on another device show up.
- Preferences: `updatePreferences` saves single values. Lists and maps (favourites, recents, last selected, pins) go through `changePreferences`: the server replaces a list as a whole, so each change reads the account's own first, one change at a time, and nothing is sent when those cannot be read (`utils/preferenceChanger.ts`).
- An answer about the account that was asked for before the session ended is dropped (`session` in `AuthContext.tsx`).
- After signing out the socket connects anew: the old connection is the last viewer's (`SocketContext.tsx`).
- `logout()` clears state and storage, calls `clearResponseCache()` and `clearSnapshots()`, and navigates with `window.location.hash = '/home'`, which the pages (`src/router.tsx`) follow. The same function handles the `window` `auth-expired` event from the API client, which can fire outside any router context.
- `clientType` sent on login: Google sends `web` for a web client and `tv` otherwise; credentials and Jellyfin send `tv` only for Tizen.
- The Google Sign-In script (`accounts.google.com/gsi/client`) is fetched once by `utils/googleSignIn.ts`, when `Login.tsx` shows its web tab and the server has a Google client id; then the button is drawn.
- `value` is memoized because the provider wraps the whole app.

## `Login.tsx`

`Login.tsx` is the tab shell and JSX. The flows live in hooks:

- `src/hooks/useLoginForm.ts`: credentials login, signup, forgot-password and reset-password. They share one form state and the same "clear messages on input" behaviour. Signup and reset validate with `PASSWORD_REGEX`.
- `src/hooks/useTVDeviceFlow.ts`: QR device-code flow.
- `src/utils/passwordChecks.ts`: `PASSWORD_REGEX` and `getPasswordChecks()` (8+ characters, a capital, a digit, a special character), used by `useLoginForm.ts` and `PasswordStrengthChecklist.tsx`. One definition, so signup and reset cannot drift.

`Login.tsx` owns `activeTab` (`web` / `tv` / `forgot` / `reset`), the arrow-key focus effect, the Google button effect and the Jellyfin sign-in (`molecules/JellyfinSignIn.tsx`). It also loads the Google client id (`VITE_GOOGLE_CLIENT_ID`, else `GET /auth/google/client-id`) and `GET /auth/setup/status`; when `needsSetup` is true it shows `organisms/auth/FirstStartSetup.tsx` (minimum length from `minPasswordLength`).

Initial tab: `tv` in a TV app (`isTvApp()`), `web` otherwise. It is always `web` when `redirect` starts with `/verify`, because that visitor needs real credentials.

### TV QR device-code flow

`startTVDeviceFlow()` posts `/auth/device/code` and gets `deviceCode`, `userCode`, `verificationUrl`. The QR code is drawn locally with the `qrcode` package, never by a third-party service, because the link holds a live pairing code. The `userCode` is shown under it.

The hook polls `/auth/device/poll` every 4 seconds. On `authorized` it writes the tokens and user to `webPlatformAdapter.storage` and reloads the page, so `AuthProvider` initialises through its normal storage read. On `expired` it stops and offers "Generate new code" (the TV app's pairing words, `SIGN_IN` in `src/copy.ts`; a failed credentials sign-in says the TV app's sentences too, from `signInMessage` in `useLoginForm.ts`). Where Google sign-in is offered, every wrong sign-in also shows `SIGN_IN.googleHint`: the server's answer does not say whether the account exists or has a password.

The effect runs only while `activeTab === 'tv'` and the user is logged out; any other tab value clears the interval.

### Reset-password token

`Login.tsx` forces `activeTab` to `reset` when the URL has `?token=`. Both `/login` and `/reset-password` render `Login`. The same token is passed to `useLoginForm` as `resetToken`.

## Key files

- `src/context/AuthContext.tsx`: session state, `useAuth()`
- `src/components/pages/Login.tsx`: tab shell, arrow-key focus, Google button
- `src/hooks/useLoginForm.ts`, `src/hooks/useTVDeviceFlow.ts`
- `src/utils/passwordChecks.ts`, `src/components/molecules/PasswordStrengthChecklist.tsx`
- `src/components/organisms/auth/FirstStartSetup.tsx`, `src/components/molecules/JellyfinSignIn.tsx`
