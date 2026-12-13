import { useEffect, useState, type RefObject } from 'react';
import { toast } from 'react-toastify';
import { getBaseUrl } from '@/api/config';
import { probeStreamSubtitles } from '@/api/endpoints/subtitles';
import { dolbyTrack, libraryFile, type AudioTrack } from '@/utils/browserAudio';

type Playback = { url: string | null | undefined; media?: MediaSource; onError?: () => void };
type Options = {
  source: string | null | undefined;
  key: string;
  enabled: boolean;
  tracks?: AudioTrack[];
  container: RefObject<HTMLDivElement | null>;
  resumeAt?: number;
};

/** The original URL stays in VideoContext for casting, subtitles and downloads.
 * Only the browser's video element sees the temporary MediaSource URL. */
export function useBrowserAudio({ source, key, enabled, tracks, container, resumeAt }: Options): Playback {
  const [playback, setPlayback] = useState<Playback & { key: string }>();
  const file = enabled && source && typeof MediaSource !== 'undefined' &&
    typeof MediaSource.isTypeSupported === 'function' && typeof WritableStream !== 'undefined'
    ? libraryFile(source, new URL(getBaseUrl(), location.href).href) : null;
  const { token, url, jellyfin } = file ?? {};
  const listed = tracks?.length ? dolbyTrack(tracks) : undefined;
  const candidate = !!token && listed !== null;

  useEffect(() => {
    if (!candidate || !source || !url || !token) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    const stop = () => {
      controller.abort();
      clearTimeout(timer);
    };
    const original = () => {
      if (signal.aborted) return;
      stop();
      setPlayback({ key, url: source });
    };
    const fail = () => {
      if (signal.aborted) return;
      if (!jellyfin) toast.info('Audio conversion failed. Try Settings → Open in…');
      original();
    };

    async function select(source: string, token: string, url: string) {
      // Continue Watching may have no catalog tracks. On Jellyfin only prefer
      // the original over the server transcode for HEVC we can actually play.
      const info = listed === undefined || jellyfin
        ? await probeStreamSubtitles(source, token).catch(() => null) : null;
      if (signal.aborted) return;
      const codec = listed ?? dolbyTrack(info?.audio);
      if (!codec || document.createElement('video').canPlayType(`audio/mp4; codecs="${codec}"`) ||
        (jellyfin && (info?.videoCodec !== 'hevc' || !MediaSource.isTypeSupported('video/mp4; codecs="hvc1.2.4.L153.B0"')))) {
        return original();
      }
      clearTimeout(timer);
      timer = window.setTimeout(fail, 30000);
      const { playDolby } = await import('@/utils/dolbyPlayback');
      if (signal.aborted) return;
      const media = new MediaSource();
      media.addEventListener('sourceopen', () => {
        const video = container.current?.querySelector('video');
        if (!video) return fail();
        if (video.currentSrc.startsWith('blob:')) URL.revokeObjectURL(video.currentSrc);
        video.addEventListener('loadeddata', () => clearTimeout(timer), { once: true, signal });
        void playDolby(url, media, video, signal, fail, resumeAt).catch(fail);
      }, { once: true, signal });
      // Hand Vidstack the object. A pre-created blob URL would be opened twice:
      // by React's <source> and again when the provider calls video.load().
      setPlayback({ key, url: source, media, onError: fail });
    }

    // Slow or unavailable metadata must never block the normal player.
    timer = window.setTimeout(original, 3000);
    void select(source, token, url).catch(fail);
    return stop;
  }, [candidate, source, url, token, jellyfin, key, listed, container, resumeAt]);

  if (!candidate) return { url: source };
  return playback?.key === key ? playback : { url: '' };
}
