/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { isHLSProvider, type MediaProviderAdapter } from '@vidstack/react';
import { PLAYER_ERRORS } from '@/copy';
import { errorWords } from '@/utils/playLink';
import { hlsLibraryUrl } from './hlsLibrary';

// The server cannot be reached for a new link: asked again this often, for this long.
const AWAY_RETRY_MS = 3000;
const AWAY_TRIES = 100;
/** A stream that played this long was a good one: the pauses between tries start small again. */
const STEADY_MS = 10_000;

// Owns the hls.js error-recovery/retry state machine — extracted from
// VideoContext.tsx. This is the logic behind the "channel keeps
// reconnecting" investigation: vidstack only auto-recovers fatal *media*
// errors itself; fatal *network* errors reach `handleError` with no attempt
// at recovery, so this tries hls.js's own in-place `startLoad()` first and
// only falls back to a full player remount (new `reloadTrigger`, which
// re-fetches the manifest as a brand-new session) as a last resort.
export function useHlsRecovery(
  contentType: 'movie' | 'series' | 'tv',
  streamUrl: string | null | undefined,
  playerRef: React.RefObject<any>,
  onLinkRefused?: (position?: number) => Promise<boolean | 'away'>
) {
  const hlsInstanceRef = useRef<any>(null);
  const mediaErrorRecoveryAttempted = useRef(false);
  const isRetrying = useRef(false);
  // The last 401, 403 or 429 a failure named: it picks the words when retries run out.
  const lastStatus = useRef<number | null>(null);

  const [retryCount, setRetryCount] = useState(0);
  const [reloadTrigger, setReloadTrigger] = useState(0);
  const [isRecovering, setIsRecovering] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);

  // A new link is being asked for: the old one's further errors say nothing.
  const renewing = useRef(false);
  // What plays now, null once the player is closed.
  const current = useRef<string | null | undefined>(streamUrl);
  useEffect(() => {
    current.current = streamUrl;
    renewing.current = false;
    return () => { current.current = null; };
  }, [streamUrl]);
  /** Tries since the stream last played for a while; one that ends at once keeps its count. */
  const tries = useRef(0);
  const playsSince = useRef<number | null>(null);
  const renew = useCallback(async (): Promise<boolean> => {
    renewing.current = true;
    setIsRecovering(true);
    const mine = streamUrl;
    const played = playsSince.current;
    try {
      const position = contentType === 'tv' ? undefined : Number(playerRef.current?.currentTime) || undefined;
      for (let asked = 1; ; asked += 1) {
        const renewed = (await onLinkRefused?.(position)) ?? false;
        if (renewed !== 'away' || asked >= AWAY_TRIES) return renewed === true;
        await new Promise((resolve) => setTimeout(resolve, AWAY_RETRY_MS));
        // Closed, something else plays, or this one goes on by itself.
        if (current.current !== mine || playsSince.current !== played) return true;
      }
    } finally {
      // A newer stream's errors are its own.
      if (current.current === mine || current.current === null) {
        renewing.current = false;
        setIsRecovering(false);
      }
    }
  }, [contentType, onLinkRefused, playerRef, streamUrl]);
  /** 401 or 403: a new link once, as in the TV apps, else the message; the same link never turns good. */
  const refused = useCallback(async (status: number) => {
    if (renewing.current) return;
    if (!(await renew())) toast.error(PLAYER_ERRORS.authExpired(status), { toastId: 'stream-refused' });
  }, [renew]);
  // hls.js keeps the listener it got at its start.
  const refusedRef = useRef(refused);
  refusedRef.current = refused;

  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(retryTimer.current), []);
  /** A new stream starts: nothing of the last one's recovery is left. */
  const resetRecoveryState = useCallback(() => {
    // A try still waiting was for what failed before.
    clearTimeout(retryTimer.current);
    tries.current = 0;
    playsSince.current = null;
    setIsRecovering(false);
    isRetrying.current = false;
    setRetryCount(0);
    mediaErrorRecoveryAttempted.current = false;
    lastStatus.current = null;
  }, []);

  /** The stream plays (canplay): not yet known for how long. */
  const notePlays = useCallback(() => {
    const count = tries.current;
    resetRecoveryState();
    tries.current = count;
    playsSince.current = Date.now();
  }, [resetRecoveryState]);

  const onProviderChange = useCallback(
    (provider: MediaProviderAdapter | null) => {
      hlsInstanceRef.current = null;
      if (provider && isHLSProvider(provider)) {
        provider.library = hlsLibraryUrl; // our own copy; vidstack's default is a CDN
        provider.config = {
          enableSoftwareAES: true,
          enableWorker: true,
          stretchShortVideoTrack: true,
          manifestLoadingTimeOut: 30000, // 30s
          manifestLoadingMaxRetry: 10,
          manifestLoadingRetryDelay: 1000,
          levelLoadingTimeOut: 30000, // 30s
          levelLoadingMaxRetry: 10,
          levelLoadingRetryDelay: 1000,
          fragLoadingTimeOut: 30000, // 30s
          fragLoadingMaxRetry: 10,
          fragLoadingRetryDelay: 1000,
        };

        // Listen for hls.js instances and attach error listeners
        (provider as any).onInstance?.((hlsInstance: any) => {
          hlsInstanceRef.current = hlsInstance;
          if (!hlsInstance) return;
          mediaErrorRecoveryAttempted.current = false;
          hlsInstance.on('hlsError', (_event: any, data: any) => {
            // Non-fatal errors (a single dropped fragment, a level load
            // hiccup, etc.) are already being retried internally by hls.js
            // per the fragLoadingMaxRetry/levelLoadingMaxRetry config above —
            // acting on them here (tearing down the whole player) just races
            // hls.js's own recovery and is what caused the "reconnecting" loop
            // even while segments were loading fine (VLC, hitting the same
            // proxy URL, never sees this because it has no such layer).
            if (!data.fatal) return;

            const status = data.response?.code ?? data.response?.status;
            if (status === 401 || status === 403) {
              void refusedRef.current(status);
              return;
            }

            const isNetwork404 =
              data.response?.status === 404 ||
              data.response?.code === 404 ||
              data.details?.includes('404') ||
              data.reason?.includes('404');

            if (isNetwork404) {
              if (contentType === 'tv') {
                setStreamError(PLAYER_ERRORS.channelUnavailable);
                setIsRecovering(false);
              }
              return;
            }

            // For other fatal errors, try hls.js's own in-place recovery
            // (recommended by hls.js docs) before falling back to the
            // destructive full-player remount in handleError — that remount
            // re-fetches the manifest as a brand-new session (new server
            // token) and is visibly disruptive, so it should be the last
            // resort, not the first response to a fatal error.
            if (data.type === 'networkError') {
              try {
                hlsInstance.startLoad();
                return;
              } catch (e) {
                console.error('[VideoPlayer] startLoad() failed, falling back to remount', e);
              }
            } else if (data.type === 'mediaError' && !mediaErrorRecoveryAttempted.current) {
              mediaErrorRecoveryAttempted.current = true;
              try {
                hlsInstance.recoverMediaError();
                return;
              } catch (e) {
                console.error('[VideoPlayer] recoverMediaError() failed, falling back to remount', e);
              }
            }
          });
        });
      }
    },
    [contentType]
  );

  const handleError = useCallback(
    async (event: any) => {
      if (isRetrying.current || renewing.current) return;
      const error = event?.detail || event?.error || playerRef.current?.error || playerRef.current?.state?.error;

      // The HTTP status the failure names, for the words the TV app uses for them.
      const words = errorWords(error);
      const named = /\b(401|403|429)\b/.exec(words);
      lastStatus.current = named ? Number(named[1]) : lastStatus.current;
      if (lastStatus.current === 429) toast.info(PLAYER_ERRORS.rateLimited, { toastId: 'stream-rate-limited' });
      if (named && named[1] !== '429') return refused(Number(named[1]));

      // The browser's own player (iOS, films) names no status: a link that fails may have been
      // refused, so a new one is tried once. Not when the picture cannot be decoded (3).
      if (!hlsInstanceRef.current && error?.code !== 3 && !/\b(404|429|5\d\d)\b/.test(words) && (await renew())) return;

      let is404 = false;
      if (
        error?.code === 4 ||
        words.includes('404')
      ) {
        is404 = true;
      }

      // vidstack's HLS provider only auto-recovers fatal *media* errors
      // (it calls hls.recoverMediaError() itself); fatal *network* errors go
      // straight to this handler with no attempt at recovery. hls.js's own
      // docs recommend hls.startLoad() as the cheap, in-place fix for those —
      // try it once before falling back to a full player remount, which tears
      // down and re-fetches everything as a brand-new session (visible
      // freeze, new server-side token) for what's often just a momentary
      // network blip that a live stream naturally recovers from on retry.
      if (!is404 && contentType === 'tv' && !mediaErrorRecoveryAttempted.current && hlsInstanceRef.current) {
        mediaErrorRecoveryAttempted.current = true;
        try {
          hlsInstanceRef.current.startLoad();
          return;
        } catch (e) {
          console.error('[VideoPlayer] startLoad() recovery failed, continuing to remount path', e);
        }
      }

      // Check stream URL status directly if we suspect a network/resource error
      if (!is404 && streamUrl && contentType === 'tv') {
        try {
          // Perform a fast HEAD request to check URL status
          const response = await fetch(streamUrl, { method: 'HEAD' });
          if (response.status === 401 || response.status === 403) return refused(response.status);
          if (response.status === 404) {
            is404 = true;
          }
        } catch {
          // Try with GET and a short timeout
          // Not AbortSignal.timeout(): Chrome 103, Safari 16.
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2000);
          try {
            const response = await fetch(streamUrl, { signal: controller.signal });
            if (response.status === 401 || response.status === 403) return refused(response.status);
            if (response.status === 404) {
              is404 = true;
            }
          } catch (err) {
            console.error('[VideoPlayer] Fetch check for 404 failed:', err);
          } finally {
            clearTimeout(timer);
          }
        }
      }

      if (is404) {
        if (contentType === 'tv') {
          setStreamError(PLAYER_ERRORS.channelUnavailable);
          setIsRecovering(false);
          return;
        }
      }

      if (
        error?.code === 4 ||
        words.includes('500')
      ) {
        toast.error(words.includes('500') ? PLAYER_ERRORS.providerFailed(500) : PLAYER_ERRORS.titleUnavailable);
        return;
      }

      if (playsSince.current !== null && Date.now() - playsSince.current >= STEADY_MS) tries.current = 0;
      playsSince.current = null;
      const tried = tries.current;
      if (tried < 10) {
        tries.current = tried + 1;
        isRetrying.current = true;
        setIsRecovering(true);
        clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(
          () => {
            setRetryCount(tried + 1);
            setReloadTrigger((prev) => prev + 1);
            setIsRecovering(false);
            // A remount (reloadTrigger) doesn't change streamUrl, so the
            // resetRecoveryState effect keyed on [streamUrl, rawStreamUrl]
            // never refires here — without this, if the freshly remounted
            // player fails again, handleError's isRetrying.current guard at
            // the top would silently swallow every subsequent error forever,
            // breaking the exponential-backoff retry chain after exactly one
            // attempt.
            isRetrying.current = false;
          },
          Math.min(1000 * Math.pow(2, tried), 5000)
        );
      } else {
        const status = lastStatus.current;
        toast.error(status === 401 || status === 403 ? PLAYER_ERRORS.authExpired(status) : PLAYER_ERRORS.network);
        setIsRecovering(false);
      }
    },
    [contentType, streamUrl, playerRef, refused, renew]
  );

  return {
    retryCount,
    reloadTrigger,
    isRecovering,
    streamError,
    setStreamError,
    setRetryCount,
    setReloadTrigger,
    resetRecoveryState,
    notePlays,
    onProviderChange,
    handleError,
  };
}
