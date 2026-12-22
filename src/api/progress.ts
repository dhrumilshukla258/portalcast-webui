import { getSeasonPage, getSeries } from '@/api/endpoints/series';
import { deleteUserProgress, getStoredProgress, getUserProgress, saveUserProgress } from '@/api/endpoints/user';
import { createProgressWriter } from '@/utils/progressWriter';
import type { ProgressWrite } from '@/utils/showProgress';
import { readSnapshot, saveSnapshot } from '@/utils/startSnapshot';

let viewer: number | string | undefined;

/** The app's one writer of progress rows. */
export const progressWriter = createProgressWriter({
  read: getUserProgress,
  stored: getStoredProgress,
  write: (row, closing) => saveUserProgress(row.mediaId, row.progress, row.completed, row.meta, closing),
  remove: deleteUserProgress,
  refused: (error) => {
    const status = (error as { response?: { status?: number } } | null)?.response?.status ?? 0;
    return status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
  },
  seasons: async (movieId, category) => (await getSeries({ movieId, category })).data || [],
  page: getSeasonPage,
  // Per viewer and server, gone at sign-out (clearSnapshots).
  kept: () => readSnapshot<ProgressWrite[]>(viewer, 'unsent') ?? [],
  keep: (rows) => saveSnapshot(viewer, 'unsent', rows),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
});

/** Signed in as this viewer: what the last visit could not store is stored now. */
export function progressViewer(id: number | string | undefined): void {
  if (id === viewer) return;
  viewer = id;
  void progressWriter.resume();
}

window.addEventListener('pagehide', () => progressWriter.flush());
