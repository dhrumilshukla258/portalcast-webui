import { getSeasonPage, getSeries } from '@/api/endpoints/series';
import { deleteUserProgress, getStoredProgress, getUserProgress, saveUserProgress } from '@/api/endpoints/user';
import { createProgressWriter } from '@/utils/progressWriter';

/** The app's one writer of progress rows: everything goes through its queue. */
export const progressWriter = createProgressWriter({
  read: getUserProgress,
  stored: getStoredProgress,
  write: (row) => saveUserProgress(row.mediaId, row.progress, row.completed, row.meta),
  remove: deleteUserProgress,
  seasons: async (movieId, category) => (await getSeries({ movieId, category })).data || [],
  page: getSeasonPage,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
});
