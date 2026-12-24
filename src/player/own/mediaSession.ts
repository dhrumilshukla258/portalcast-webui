// The system's media keys and its "now playing" card.
import type { OwnPlayer } from './player.ts';

const SKIP_S = 10;

export function offerMediaSession(player: OwnPlayer): () => void {
  if (!('mediaSession' in navigator)) return () => {};
  const session = navigator.mediaSession;
  const { state, remote } = player;
  const tell = () => { session.playbackState = !state.canPlay ? 'none' : state.paused ? 'paused' : 'playing'; };
  const skip = (seconds: number) => remote.seek(state.currentTime + seconds);
  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    ['play', () => remote.play()],
    ['pause', () => remote.pause()],
    ['seekforward', (about) => skip(about.seekOffset ?? SKIP_S)],
    ['seekbackward', (about) => skip(-(about.seekOffset ?? SKIP_S))],
    ['seekto', (about) => { if (about.seekTime !== undefined) remote.seek(about.seekTime ?? 0); }],
  ];
  const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try { session.setActionHandler(action, handler); } catch { /* an action this browser does not know yet */ }
  };
  for (const [action, handler] of handlers) set(action, handler);
  tell();
  const stops = [state.watch('canPlay', tell), state.watch('paused', tell)];
  return () => {
    stops.forEach((stop) => stop());
    for (const [action] of handlers) set(action, null);
  };
}

export function nameMediaSession(title: string): void {
  if ('mediaSession' in navigator && 'MediaMetadata' in window) navigator.mediaSession.metadata = new MediaMetadata({ title });
}
