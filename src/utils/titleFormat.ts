// Small labels shared by cards and detail pages (design-system.md, Cards and Detail page).

/**
 * The rating as the server wrote it ("8.4", "8"), else null (no badge): blank, "-" and a number
 * not above 0 show nothing. The TV app's Ratings.label (cases in tests/shared-cases/rating-label.json).
 */
export function ratingLabel(r: string | number | undefined | null): string | null {
  const s = String(r ?? '');
  if (s.trim() === '' || s === '-') return null;
  const n = Number(s);
  return Number.isNaN(n) || n > 0 ? s : null;
}

/** "23 min left", "1h 12m left"; undefined under a minute or when unknown. */
export function timeLeft(seconds: number): string | undefined {
  if (!Number.isFinite(seconds)) return undefined;
  const min = Math.floor(seconds / 60);
  if (min < 1) return undefined;
  return min < 60 ? `${min} min left` : `${Math.floor(min / 60)}h ${min % 60}m left`;
}

/** A catalog id the server's My List and More Like This accept ("movie_123", "series_45"). */
export const isContentId = (id: string) => /^(movie|series)_[\w.-]{1,120}$/.test(id);
