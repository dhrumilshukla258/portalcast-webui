/** One page of a season's episodes and how many the season has, as the provider says it. */
interface Page<T> {
  episodes: T[];
  total: number | null;
}

/** A season of up to this many pages loads whole; the same limit as the TV app (SeriesDetailViewModel.MAX_EPISODE_PAGES). */
export const MAX_EPISODE_PAGES = 15;
/** Further pages at once: each can reach the IPTV provider, which is never sent a burst. */
const PAGE_BATCH = 2;

/**
 * A season's episodes in the provider's order: whole up to MAX_EPISODE_PAGES pages. Of a longer one
 * (a daily show) only page 1, or with `upTo` the pages up to that episode and one more, for its
 * neighbours. A page that fails or comes back empty ends it, so what is loaded has no gap.
 * `pages`: how many were loaded.
 */
export async function loadSeason<T extends { id?: unknown }>(
  page: (n: number) => Promise<Page<T>>,
  opts: { upTo?: string; stopped?: () => boolean } = {},
): Promise<{ episodes: T[]; pages: number; total: number | null }> {
  const { episodes: first, total } = await page(1);
  let episodes = first;
  let pages = 1;
  const wanted = total !== null && first.length > 0 ? Math.ceil(total / first.length) : 1;
  const whole = wanted <= MAX_EPISODE_PAGES;
  const last = whole ? wanted : opts.upTo === undefined ? 1 : MAX_EPISODE_PAGES;
  let foundOn = 0;
  const enough = () => {
    if (whole) return false;
    if (!foundOn && episodes.some((ep) => String(ep.id) === opts.upTo)) foundOn = pages;
    return foundOn > 0 && pages > foundOn;
  };
  while (pages < last && !enough() && !opts.stopped?.()) {
    const batch = Array.from({ length: Math.min(PAGE_BATCH, last - pages) }, (_, i) => pages + 1 + i);
    const got = await Promise.all(batch.map((n) => page(n).then((p) => p.episodes, () => [] as T[])));
    for (const more of got) {
      if (more.length === 0) return { episodes, pages, total };
      episodes = episodes.concat(more);
      pages += 1;
    }
  }
  return { episodes, pages, total };
}
