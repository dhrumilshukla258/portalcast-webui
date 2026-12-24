# Socket.IO Connectivity & Device Casting

Covers `SocketContext.tsx`, `useSocket.ts` and `SocketContextTypes.ts` (the single app-wide Socket.IO connection and device registry) and cast-to-device: `useCasting.ts` (sender) and `useCastReceiver.ts` (receiver). The server side is its socket/device-registry service (`register`, `cast_command`, `receivers_*` and `active_devices_*` broadcasts).

## One socket, one identity, two roles

There is one web app, no separate receiver build. `getIsReceiver()` in `SocketContext.tsx` decides the role: TV app shells (`isTvApp()`, Tizen or webOS) are always receivers; any other tab is a receiver only with `?device=receiver` in its URL. `isReceiver` is recomputed on every provider render (not memoized); its inputs do not change during a tab's life.

`device_id` is a `uuidv4()` (`utils/uuid.ts`) kept in `localStorage`. It survives reloads and logout/login, because the registry is per device, not per account. The receiver list excludes the device's own id (`handleListUpdate`).

The socket is our own client (`ownSocket.ts`, Engine.IO 4 / Socket.IO 5) with only what the app uses: JSON events, no acks, binary or handshake auth. It works against both the Node and the Rust server.

- Long polling first; WebSocket takes over where the handshake offers it and a probe gets through, else polling stays.
- Silent for `pingInterval + pingTimeout`, the browser offline, or a failed request: reconnect after 1 s, doubling to 5 s, with 50% jitter, without limit. No handshake within 20 s counts as a failure.
- `emit` while disconnected is kept and sent on the next connection, before `connect` fires.
- `disconnect()`, a disconnect from the server, or a refusal (`connect_error`) stops it until `connect()`.
- Tests: `tests/ownSocket.test.mjs` (fake XHR, WebSocket and timers).

## Registration fires twice

- On `connect` the socket emits `register` with a generic name (`TV (a1b2)` or `Controller (a1b2)`: role plus the first 4 characters of the device id), then `get_receivers` and `get_active_devices`. This runs before auth resolves.
- An effect keyed on `[socket, isConnected, user?.name, user?.email, isReceiver]` emits `register` again with `user.name || user.email` as the display name.

So a device first shows a generic name, then its user name. The server must treat a repeat `register` for the same id as an update.

## Reconnection

`connect` fires again on every reconnect, so the same handler re-registers and re-requests both lists. The auth-aware register effect also re-runs, because `isConnected` flips false then true.

`receivers` and `activeDevices` are not cleared on `disconnect`. They keep the last broadcast until the next update, so a "Cast to..." list during a drop can show devices that have since left.

## User room

When connected with a token, the provider emits `join_user_room` with the newest one, and again after each refresh (`auth-refreshed`). Connected again after a break it also calls `refreshProfile()`, which refreshes an expired token. On `preferences_changed` it calls `refreshProfile()`, so a preference saved on one device reaches the user's other devices.

## Sender: `castTo` and `handleCast`

`castTo(targetDeviceId, content, playbackInfo)` in `SocketContext.tsx` emits `cast_command` with `{ targetDeviceId, command: 'play', payload: { ...content, playbackInfo } }`. It is fire-and-forget: no ack, no timeout, and it returns silently when there is no socket.

`handleCast` in `useCasting.ts`:
- `media` is `item || previewChannelInfo || channelInfo`, plus `contentType`.
- `streamUrl` and `rawStreamUrl` go through `formatUrl()`, which makes relative paths absolute against `URL_PATHS.HOST || window.location.origin`. The receiver is another device and cannot resolve a relative path.
- `playbackInfo` is the player's `currentTime`, `volume` and `muted`. `subtitleTrackIndex` and `audioTrackIndex` exist in the `PlaybackInfo` type but the sender does not set them.
- It shows `toast.success('Casting started...')` unconditionally, even when `castTo` is missing. The toast only means the emit was attempted. When debugging "cast does nothing", check the receiver's console and socket state.

## Receiver: `useCastReceiver.ts`

The `receive_cast_command` listener is bound only when `isReceiver` is true. It handles only `command === 'play'`; any other command is ignored, so pause or seek commands need a new branch.

On `play` it shows `Casting from <sender>...`, calls `playCastedMedia(media, streamUrl, rawStreamUrl, contentType)`, and keeps `playbackInfo` with the item cast. The player is not mounted yet when the event arrives, so `App.tsx` passes `resumePlaybackState || castStateOf(currentItem)` to the player later; for anything but the item cast that is nothing, so a title chosen afterwards starts at its own place. If a cast ignores the sender's position, check that this consumer applies it after the player mounts.

## Key Files

- `src/context/SocketContext.tsx`: connection lifecycle, register and re-register, `receivers`/`activeDevices`/`activeUserCount` state, `castTo`, `refreshReceivers`, user room.
- `src/context/useSocket.ts`: `useSocket()` and the context definition; `LiveSocketContext` holds only the connection, for `useCastReceiver` (drawn by the whole app, so not with every device that comes or goes).
- `src/context/ownSocket.ts`: the socket client. `socketClient.ts` puts it in a file of its own, fetched after the first render; `socket` is null until then.
- `src/context/SocketContextTypes.ts`: `Device`, `PlaybackInfo`, `SocketContextProps`.
- `src/context/video/useCasting.ts`: sender-side `handleCast`.
- `src/hooks/useCastReceiver.ts`: receiver-side listener and `castStateOf`.
- `src/components/organisms/admin/ActiveSessionsPanel.tsx`, `UserManager.tsx`, `src/components/organisms/layout/Header.tsx`, `src/hooks/useAdminStats.ts`: consume `activeUserCount` and `activeDevices`.
