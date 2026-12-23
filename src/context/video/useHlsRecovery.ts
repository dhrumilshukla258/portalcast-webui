/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { isHLSProvider, type MediaProviderAdapter } from '@vidstack/react';
import { PLAYER, PLAYER_ERRORS } from '@/copy';
import { onPageReturn } from '@/utils/pageReturn';
import { errorWords } from '@/utils/playLink';
import { createPlayState, isMissingCodec, UNBEGUN_TRIES } from '@/utils/playState';
import { createStreamRetry } from '@/utils/streamTries';
import { hlsLibraryUrl } from './hlsLibrary';

/** A media error this long after the last one is recovered at once, by vidstack, and nothing is said. */
const MEDIA_ERROR_MS = 60_000;

type ContentType = 'movie' | 'series' | 'tv';

/** What the panel says when it gives up after an answer of `status` (undefined: no answer). */
const wordsFor = (contentType: ContentType, status?: number): string => {
  if (status === 401 || status === 403) return PLAYER_ERRORS.authExpired(status);
  if (status === 404) return contentType === 'tv' ? PLAYER_ERRORS.channelUnavailable : PLAYER_ERRORS.titleUnavailable;
  if (status === 429) return PLAYER_ERRORS.tooManyRequests;
  return status && status >= 500 ? PLAYER_ERRORS.providerFailed(status) : PLAYER_ERRORS.network;
};

/**
 * What happens when the stream fails, ends (Live TV) or stalls. When and how often it is opened again is the rule
 * in utils/streamTries.ts; it begins where hls.js' few quiet retries end. hls.js goes on in place where it can, so
 * what is loaded plays on; otherwise the player is built anew (`reloadTrigger`).
 */
export function useHlsRecovery(
  contentType: ContentType,
  streamUrl: string | null | undefined,
  itemId: string | null | undefined,
  playerRef: React.RefObject<any>,
  onLinkRefused?: (position?: number) => Promise<boolean | 'away'>
) {
  const hlsInstanceRef = useRef<any>(null);
  const [reloadTrigger, setReloadTrigger] = useState(0);
  /** What is said while it is opened again. */
  const [recovering, setRecovering] = useState<string | null>(null);
  /** Set once it gave up: the panel with "Try again". */
  const [streamError, setStreamError] = useState<string | null>(null);
  /** The viewer had it paused when it failed: it waits for them. */
  const [startsPaused, setStartsPaused] = useState(false);
  const [play] = useState(() => createPlayState(() => playerRef.current?.state));
  const willStartPaused = useCallback((value: boolean) => {
    play.choose(value);
    setStartsPaused(value);
  }, [play]);
  /** The player on the page is dead or not open yet: play, pause and seek are kept for the one that comes. */
  const [isReplaced, setIsReplaced] = useState(false);
  /** Where the film was, or the viewer moved to since, while it is replaced (seconds). */
  const away = useRef<{ at: number; duration: number } | null>(null);
  /** The place the last player was opened at: it may fail before it got there. */
  const lastPlace = useRef(0);
  const mediaErrorAt = useRef(-Infinity);
  /** It gave up while the picture plays on from what is loaded: said when that is used up. */
  const heldMessage = useRef<string | null>(null);
  /** A picture came, so it is there and this browser can play it. */
  const hasPlayed = useRef(false);
  /** How often the browser's own player called it unplayable before that. */
  const unbegun = useRef(0);
  /** A new link is asked for, or it gave up: further errors of the old player say nothing. */
  const deaf = useRef(false);

  const { isPaused, isPlaying } = play;
  const setReplaced = useCallback((value: boolean, ended = false) => {
    if (value) {
      play.replace(ended);
      setStartsPaused(play.startsPaused());
      const state = playerRef.current?.state;
      if (contentType !== 'tv' && !away.current) {
        const at = Number(state?.currentTime) || lastPlace.current;
        if (at > 0) away.current = { at, duration: Number(state?.duration) || 0 };
      }
    } else play.keep();
    setIsReplaced(value);
  }, [contentType, play, playerRef]);
  /** For the player that comes (utils/playbackPosition.ts): where it starts. */
  const takePlace = useCallback((): number | null => {
    if (!away.current) return null;
    lastPlace.current = away.current.at;
    away.current = null;
    return lastPlace.current;
  }, []);
  const giveUp = useRef<(message: string) => void>(() => {});
  const stalled = useRef(() => {});
  const [retry] = useState(() => createStreamRetry({
    waiting: ({ stopped, inPlace, isHeld }) => {
      // The picture goes on from what is loaded, or is paused: nothing to say yet.
      if (isHeld || (inPlace && isPaused())) return;
      if (!inPlace) setReplaced(true, stopped);
      setRecovering(contentType === 'tv' && stopped ? PLAYER.reopening : PLAYER.tryingAgain);
    },
    again: () => setReloadTrigger((n) => n + 1),
    opened: () => {
      setRecovering(null);
      if (play.isReplaced()) setReplaced(false);
    },
    plays: () => {
      hasPlayed.current = true;
      setRecovering(null);
      if (play.isReplaced()) setReplaced(false);
      // The place was taken, or is not needed as the old player went on.
      away.current = null;
    },
    giveUp: (message) => giveUp.current(message),
    stalled: () => stalled.current(),
    loaded: () => Number(playerRef.current?.state?.bufferedEnd) || 0,
  }));
  stalled.current = () => {
    if (!deaf.current && !isPaused()) retry.failed(PLAYER_ERRORS.network);
  };
  giveUp.current = (message) => {
    deaf.current = true;
    // Whatever starts next is the viewer's choice.
    retry.stop();
    retry.reset();
    setRecovering(null);
    if (isPlaying()) {
      heldMessage.current = message;
      return;
    }
    setStreamError(message);
  };
  useEffect(() => () => retry.stop(), [retry]);

  // What plays now, null once the player is closed.
  const current = useRef<string | null | undefined>(streamUrl);
  useEffect(() => {
    current.current = streamUrl;
    return () => { current.current = null; };
  }, [streamUrl]);

  const itemRef = useRef(itemId);
  itemRef.current = itemId;
  /** What a new link is being asked for. */
  const askingFor = useRef<{ itemId: string | null | undefined } | null>(null);
  /** Another link plays: of something else, or a new one of the same, which goes on with the tries it had. */
  const resetRecoveryState = useCallback(() => {
    const same = askingFor.current !== null && askingFor.current.itemId === itemRef.current;
    askingFor.current = null;
    deaf.current = false;
    heldMessage.current = null;
    if (!same) {
      play.begin();
      setStartsPaused(false);
      hasPlayed.current = false;
      unbegun.current = 0;
      away.current = null;
      lastPlace.current = 0;
      mediaErrorAt.current = -Infinity;
      setReplaced(false);
    }
    setRecovering(null);
    setStreamError(null);
    retry.begin(same);
  }, [play, retry, setReplaced]);

  /** The viewer's "Try again". */
  const tryAgain = useCallback(() => {
    deaf.current = false;
    heldMessage.current = null;
    setStreamError(null);
    setReplaced(true);
    willStartPaused(false);
    unbegun.current = 0;
    retry.reset();
    retry.begin(true);
    setReloadTrigger((n) => n + 1);
  }, [retry, setReplaced, willStartPaused]);

  /** Play or pause, from whichever button or key. While the player is replaced it counts for the one that comes. */
  const togglePlay = useCallback((remote: { togglePaused: () => void }) => {
    if (!play.isReplaced()) return remote.togglePaused();
    if (!play.startsPaused()) return willStartPaused(true);
    willStartPaused(false);
    // As on the TV apps: Play does not wait for the pause to end.
    if (!deaf.current) tryAgain();
  }, [play, tryAgain, willStartPaused]);

  /** The picture stands still, so what was held back is said. False: there was nothing. */
  const sayHeld = useCallback((): boolean => {
    if (!heldMessage.current) return false;
    setStreamError(heldMessage.current);
    heldMessage.current = null;
    return true;
  }, []);
  const handleWaiting = useCallback(() => { if (!sayHeld()) retry.waits(); }, [retry, sayHeld]);
  const handlePlaying = useCallback(() => {
    retry.playing();
    play.plays();
  }, [play, retry]);
  const handlePause = useCallback((event: any) => {
    play.paused(event?.request?.type === 'media-pause-request');
    retry.quiet();
  }, [play, retry]);
  const handleOpened = useCallback(() => retry.opened(isPaused()), [isPaused, retry]);

  // Back on the page (sleep, another app): tries made before say nothing about now.
  const failedRef = useRef(false);
  failedRef.current = streamError !== null;
  useEffect(() => onPageReturn(() => {
    retry.reset();
    if (failedRef.current) tryAgain();
  }), [retry, tryAgain]);

  const askAgain = useRef<() => Promise<void>>(async () => {});
  /** A new link for what plays, a film from its position. False: there is none. */
  const askAnew = useCallback(async (): Promise<boolean> => {
    const mine = streamUrl;
    deaf.current = true;
    askingFor.current = { itemId: itemRef.current };
    // What is loaded plays on meanwhile.
    if (!isPlaying()) {
      setReplaced(true);
      setRecovering(PLAYER.reauthorizing);
    }
    const position = contentType === 'tv' ? undefined : away.current?.at ?? (Number(playerRef.current?.currentTime) || undefined);
    const renewed = (await onLinkRefused?.(position)) ?? false;
    // Closed, or something else plays.
    if (current.current !== mine) return true;
    if (renewed === true) {
      // From where the picture is by now.
      if (!play.isReplaced()) setReplaced(true);
      return true;
    }
    if (renewed === 'away') {
      // The server is not there (a restart, the network): it may be in a moment.
      retry.failed(PLAYER_ERRORS.network, { inPlace: () => void askAgain.current(), isHeld: isPlaying() });
      return true;
    }
    deaf.current = false;
    askingFor.current = null;
    setRecovering(null);
    return false;
  }, [contentType, isPlaying, onLinkRefused, play, playerRef, retry, setReplaced, streamUrl]);
  askAgain.current = async () => {
    if (!(await askAnew())) giveUp.current(wordsFor(contentType, 401));
  };

  /** The stream failed. 401, 403: a new link, once. */
  const failed = useCallback(async (status?: number, inPlace?: () => void, message?: string): Promise<void> => {
    if (status === 401 || status === 403) {
      if (!retry.mayAskAnew() || !(await askAnew())) giveUp.current(wordsFor(contentType, status));
      return;
    }
    if (status === 429) toast.info(PLAYER_ERRORS.rateLimited, { toastId: 'stream-rate-limited' });
    retry.failed(message ?? wordsFor(contentType, status), { status, inPlace, isHeld: !!inPlace && isPlaying() });
  }, [askAnew, contentType, isPlaying, retry]);
  // hls.js keeps the listener it got at its start.
  const failedNow = useRef(failed);
  failedNow.current = failed;

  const onProviderChange = useCallback((provider: MediaProviderAdapter | null) => {
    hlsInstanceRef.current = null;
    if (!provider || !isHLSProvider(provider)) return;
    provider.library = hlsLibraryUrl; // our own copy; vidstack's default is a CDN
    provider.config = {
      enableSoftwareAES: true,
      enableWorker: true,
      stretchShortVideoTrack: true,
      manifestLoadingTimeOut: 30000,
      levelLoadingTimeOut: 30000,
      fragLoadingTimeOut: 30000,
      // A hiccup is hls.js' own business (after 1, 2, 4 s): without a retry it skips a live part and leaves the
      // quality that was chosen. What lasts longer comes here, and utils/streamTries.ts says when to go on.
      manifestLoadingMaxRetry: 0,
      levelLoadingMaxRetry: 3,
      levelLoadingRetryDelay: 1000,
      fragLoadingMaxRetry: 3,
      fragLoadingRetryDelay: 1000,
    };
    // vidstack adds the link to the video as a <source> too (for AirPlay). While hls.js has no hold of the video, a
    // browser that plays HLS itself (Chrome too, by now) opens it as well: a second connection at the provider.
    const source = provider as unknown as { appendSource: (...args: unknown[]) => void; removeSource: () => void };
    const append = source.appendSource.bind(provider);
    source.appendSource = (...args) => { if (hlsInstanceRef.current) append(...args); };
    (provider as any).onInstance?.((hls: any) => {
      hlsInstanceRef.current = hls;
      // Letting go of the video makes the browser look for a source again.
      for (const event of ['hlsMediaDetaching', 'hlsDestroying']) hls?.on(event, () => source.removeSource());
      hls?.on('hlsError', (_event: any, data: any) => {
        // What is not fatal hls.js settles itself (another quality, a gap).
        if (!data.fatal || deaf.current) return;
        if (isMissingCodec(data.details)) {
          // No try helps. Nor does vidstack's recoverMediaError().
          setReplaced(true);
          giveUp.current(PLAYER_ERRORS.unsupported);
          hls.stopLoad();
          hls.detachMedia();
          return;
        }
        if (data.type === 'mediaError') {
          // vidstack has just called recoverMediaError(), and does so each time without a pause. That is all it
          // takes for one now and then.
          const now = Date.now();
          const isRare = now - mediaErrorAt.current >= MEDIA_ERROR_MS;
          mediaErrorAt.current = now;
          if (isRare) return;
          // Soon again: hls.js is silenced until the player is built anew.
          setReplaced(true);
          retry.failed(PLAYER_ERRORS.network);
          hls.stopLoad();
          hls.detachMedia();
          return;
        }
        const status = Number(data.response?.code ?? data.response?.status) || undefined;
        // Not without its first playlist, nor from a live part that is gone once the picture stands still.
        const isGone = status === 404 && contentType === 'tv' && !isPlaying();
        const canGoOn = data.type === 'networkError' && hls.levels?.length > 0 && !isGone;
        void failedNow.current(status, canGoOn ? () => hls.startLoad() : undefined);
      });
    });
  }, [contentType, isPlaying, retry, setReplaced]);

  /** The player's own error: a film, iOS, or hls.js' file that did not load. */
  const handleError = useCallback(async (event: any) => {
    const error = event?.detail || event?.error || playerRef.current?.error || playerRef.current?.state?.error;
    // A fatal hls.js error comes here too (code 1); its own listener knows more about it.
    if (hlsInstanceRef.current && error?.code === 1) return;
    play.fails();
    if (sayHeld() || deaf.current) return;
    if (error?.code === 3 && !hasPlayed.current) return giveUp.current(PLAYER_ERRORS.unsupported);
    const status = Number(/\b(401|403|404|429|5\d\d)\b/.exec(errorWords(error))?.[1]) || undefined;
    if (status || hlsInstanceRef.current || error?.code === 3) return failed(status);
    // The browser's own player names no status: the link may have been refused, so a new one is tried, once.
    if (retry.mayAskAnew() && (await askAnew())) return;
    if (error?.code !== 4 || hasPlayed.current) return failed();
    // It never began: not there, or in a format this browser cannot play. More tries would not tell.
    unbegun.current += 1;
    if (unbegun.current > UNBEGUN_TRIES) return giveUp.current(wordsFor(contentType, 404));
    await failed(undefined, undefined, wordsFor(contentType, 404));
  }, [askAnew, contentType, failed, play, playerRef, retry, sayHeld]);

  /** Live TV ended by itself. */
  const handleLiveEnded = useCallback(() => {
    if (!sayHeld() && !deaf.current) retry.failed(PLAYER_ERRORS.keepsStopping, { stopped: true });
  }, [retry, sayHeld]);

  return {
    reloadTrigger,
    setReloadTrigger,
    recovering,
    startsPaused,
    isReplaced,
    away,
    takePlace,
    togglePlay,
    handleWaiting,
    handlePlaying,
    handlePause,
    handleOpened,
    isPlaying,
    streamError,
    tryAgain,
    resetRecoveryState,
    retry,
    onProviderChange,
    handleError,
    handleLiveEnded,
  };
}
