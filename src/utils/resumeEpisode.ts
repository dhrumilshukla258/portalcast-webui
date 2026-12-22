import type { MediaItem } from '@/types';
import type { ProgressRecord } from '@/api/types/user';

/**
 * The episode a series' progress row points at, among `episodes`: by the episode's id, then its
 * playback ids, then its title. Same rule as the TV app's SeriesProgress.findEpisode.
 */
export function findResumeEpisode(record: ProgressRecord | null | undefined, episodes: MediaItem[]): MediaItem | null {
  const meta = record?.meta;
  if (!meta) return null;
  const ids = new Set([meta.id, meta.itemId, meta.playbackFileId].filter((v) => v != null && String(v).trim()).map(String));
  const card = String(meta.episodeCardId ?? '');
  const byId = episodes.find((ep) => String(ep.id) === card) ?? episodes.find((ep) => ids.has(String(ep.id)));
  if (byId) return byId;
  const title = String(meta.episodeTitle || '').trim().toLowerCase();
  if (!title) return null;
  return episodes.find((ep) => String(ep.title || ep.name || '').trim().toLowerCase() === title) ?? null;
}
