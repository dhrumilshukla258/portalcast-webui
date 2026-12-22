import { getSeasonPage, getSeries } from '@/api/endpoints/series';
import { deleteUserProgress, getStoredProgress, getUserProgress, saveUserProgress } from '@/api/endpoints/user';
import { onApiHeaders } from '@/api/client';
import { createProgressWriter, type Unsent } from '@/utils/progressWriter';
import { readUnsent, saveUnsent } from '@/utils/startSnapshot';

let viewer: number | string | undefined;

/** How far the server's clock is ahead of this device's. A TV's can be hours off. */
let ahead = 0;
onApiHeaders((headers, path) => {
  // Not from other answers: a stored one has the date it was stored. Whole seconds, so rounded up.
  const date = path.startsWith('/user/progress') ? Date.parse(headers.get('date') ?? '') : NaN;
  if (date) ahead = date + 1000 - Date.now();
});

/** The app's one writer of progress rows. */
export const progressWriter = createProgressWriter({
  read: getUserProgress,
  stored: getStoredProgress,
  write: (row, closing) => saveUserProgress(row.mediaId, row.progress, row.completed, row.meta, closing),
  remove: deleteUserProgress,
  seasons: async (movieId, category) => (await getSeries({ movieId, category })).data || [],
  page: getSeasonPage,
  kept: () => readUnsent<Unsent>(viewer),
  keep: (rows) => saveUnsent(viewer, rows),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now() + ahead,
});

/** Signed in as this viewer: what the last visit could not store is stored now. */
export function progressViewer(id: number | string | undefined): void {
  if (id === viewer) return;
  viewer = id;
  progressWriter.resume();
}

/** The session ended. Signed out: what was not stored goes too; expired: it waits for the next sign-in. */
export function endProgress(signedOut: boolean): void {
  if (signedOut) saveUnsent(viewer, []);
  viewer = undefined;
  progressWriter.forget();
}

window.addEventListener('pagehide', () => progressWriter.flush());
