/* eslint-disable @typescript-eslint/no-explicit-any */
import type { MediaItem } from '@/types';
import { api } from '@/api/client';
import { onAnswersCleared } from '@/api/responseCache';
import type { ProgressRecord } from '@/api/types/user';
import { currentRows } from '@/utils/showProgress';

// getUserProgress() is called independently from several unrelated places
// (media library mount, Continue Watching load, video playback resume,
// "play continue-watching" click) with no shared cache — opening the app and
// starting a video could fire 3+ near-simultaneous full-progress-list
// fetches for the same data. De-duping in-flight requests and caching the
// result briefly fixes that at the source without every caller needing to
// coordinate. The TTL is short specifically because progress changes during
// playback (saveUserProgress) — this must never serve a resume position
// that's more than a few seconds stale.
const PROGRESS_CACHE_TTL_MS = 4000;
let progressCache: { data: ProgressRecord[]; timestamp: number } | null = null;
let progressInFlight: Promise<ProgressRecord[]> | null = null;

// A read that began before a write must not be taken (or kept) for one after it.
let progressVersion = 0;

function invalidateProgressCache() {
  progressCache = null;
  progressInFlight = null;
  progressVersion += 1;
}
// Signed out: these are the last viewer's.
onAnswersCleared(invalidateProgressCache);

/** Progress requests end by themselves: the writer (utils/progressWriter.ts) sends one at a time. */
const PROGRESS_TIMEOUT_MS = 15_000;

/** The viewer's progress rows as they are stored. */
export const getStoredProgress = async (): Promise<ProgressRecord[]> =>
  (await api.get<ProgressRecord[]>('/user/progress', { timeoutMs: PROGRESS_TIMEOUT_MS })).data || [];

/** The viewer's progress rows, older apps' rows read as today's (utils/showProgress.ts currentRows). */
export const getUserProgress = async (): Promise<ProgressRecord[]> => {
  if (progressInFlight) return progressInFlight;
  if (progressCache && Date.now() - progressCache.timestamp < PROGRESS_CACHE_TTL_MS) {
    return progressCache.data;
  }

  const version = progressVersion;
  const read = (async () => {
    try {
      const data = currentRows(await getStoredProgress());
      if (version === progressVersion) progressCache = { data, timestamp: Date.now() };
      return data;
    } finally {
      if (version === progressVersion) progressInFlight = null;
    }
  })();
  progressInFlight = read;

  return read;
};

export const saveUserProgress = async (
  mediaId: string,
  progress: number,
  completed: boolean,
  meta?: Record<string, any>,
  closing = false
): Promise<{ success: boolean }> => {
  const response = await api.put<{ success: boolean }>('/user/progress', {
    mediaId,
    progress,
    completed,
    meta,
  }, { timeoutMs: PROGRESS_TIMEOUT_MS, keepalive: closing });
  invalidateProgressCache();
  return response.data;
};

export const deleteUserProgress = async (
  mediaId: string
): Promise<{ success: boolean }> => {
  const response = await api.delete<{ success: boolean }>(`/user/progress/${encodeURIComponent(mediaId)}`, { timeoutMs: PROGRESS_TIMEOUT_MS });
  invalidateProgressCache();
  return response.data;
};

/** The title menu: mark a title (content id, "movie_123") watched or not (servers from 2026-10-22). */
export const setWatched = async (contentId: string, watched: boolean): Promise<void> => {
  const path = `/user/watched/${encodeURIComponent(contentId)}`;
  if (watched) await api.put(path);
  else await api.delete(path);
  invalidateProgressCache();
};

/** My List > Watched: titles finished or marked watched, newest first, as cards. */
export const getWatchedTitles = async (): Promise<MediaItem[]> =>
  (await api.get<{ data: MediaItem[] }>('/user/watched')).data?.data ?? [];

/** My List > Not interested, as cards. */
export const getHiddenCards = async (): Promise<MediaItem[]> =>
  (await api.get<{ data: MediaItem[] }>('/user/hidden/cards')).data?.data ?? [];

/** The viewer's Not interested titles (content ids). */
export const getHiddenTitles = async (): Promise<string[]> =>
  (await api.get<{ ids: string[] }>('/user/hidden')).data?.ids ?? [];

/** The title menu: Not interested (kept off this viewer's Home rows), or undo. */
export const setNotInterested = async (contentId: string, hidden: boolean): Promise<void> => {
  const path = `/user/hidden/${encodeURIComponent(contentId)}`;
  if (hidden) await api.put(path);
  else await api.delete(path);
};

export const clearUserProgress = async (): Promise<{ success: boolean }> => {
  const response = await api.post<{ success: boolean }>('/user/clear-history');
  invalidateProgressCache();
  return response.data;
};

export interface OpenSubtitlesLinkStatus {
  linked: boolean;
  username: string | null;
  /** Servers from 2026-10-19: whose API keys are used (keys themselves are never returned). */
  hasOwnApiKey?: boolean;
  serverHasApiKey?: boolean;
  subdl?: { hasOwnApiKey: boolean; serverHasApiKey: boolean };
}

export const getOpenSubtitlesStatus = async (): Promise<OpenSubtitlesLinkStatus> =>
  (await api.get<OpenSubtitlesLinkStatus>('/user/opensubtitles')).data;

/** Username+password and/or the user's own API key; the server verifies before saving. */
export const linkOpenSubtitles = async (
  username: string,
  password: string,
  apiKey?: string
): Promise<void> => {
  await api.put('/user/opensubtitles', {
    ...(username ? { username, password } : {}),
    ...(apiKey ? { apiKey } : {}),
  });
};

export const setSubdlKey = async (apiKey: string): Promise<void> => {
  await api.put('/user/subdl', { apiKey });
};

export const removeSubdlKey = async (): Promise<void> => {
  await api.delete('/user/subdl');
};

export const unlinkOpenSubtitles = async (): Promise<void> => {
  await api.delete('/user/opensubtitles');
};
