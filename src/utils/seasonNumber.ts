import type { MediaItem } from '@/types';

const SEASON_WORD = /\bseason\s*:?\s*(\d{1,3})\b/i;
const SEASON_SHORT = /\bS(\d{1,2})(?:E\d{1,3})?\b/i;

/**
 * A season's number as the server means it: `season_number` (the provider's, or the one the
 * server works out when it merges a show the provider lists in parts; episode details are looked
 * up by it), else `number`, else "Season 7" or "S07" in its name; null when nothing says it.
 * Never the first number in the name: "24", "9-1-1", "The 100" and "1883" are show names.
 * The TV app's EpisodeInfo.seasonNumberOrNull (cases in tests/shared-cases/season-number.json).
 */
export function seasonNumberOrNull(season: Pick<MediaItem, 'season_number' | 'number' | 'title' | 'name'>): number | null {
  const raw = season.season_number;
  if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 0 && n < 1000) return n;
  }
  if (typeof season.number === 'number' && season.number > 0) return season.number;
  const text = `${season.title ?? ''} ${season.name ?? ''}`;
  const m = SEASON_WORD.exec(text) ?? SEASON_SHORT.exec(text);
  return m ? Number(m[1]) : null;
}

/** The season's number, else its place in the list (1-based). */
export function seasonNumberOf(season: Pick<MediaItem, 'season_number' | 'number' | 'title' | 'name'>, index: number): number {
  return seasonNumberOrNull(season) ?? index + 1;
}

/** "Season 3"; season 0 is TMDB's "Specials". */
export const seasonLabel = (n: number): string => (n === 0 ? 'Specials' : `Season ${n}`);
