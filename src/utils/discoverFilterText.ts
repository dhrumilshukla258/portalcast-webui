import type { ActiveDiscoverFilters, DiscoverFilterKey } from '@/components/organisms/discover/DiscoverFilters';
import { DISCOVER } from '../copy.ts';

// Same selectors, same order as the TV app (Letterboxd's "Browse by" line).
export const DIMENSION_ORDER: DiscoverFilterKey[] = ['genre', 'language', 'country', 'network', 'theme', 'imdb'];

// TMDB's originalLanguage is an ISO 639-1 code (e.g. "hi", "ta") — display the
// full name instead of the raw code. Only holds overrides Intl.DisplayNames
// can't resolve correctly (non-standard/placeholder codes) — every real
// ISO 639-1 code is resolved generically below instead of hand-maintaining
// a list that will always be missing whatever code the catalog turns up next.
const LANGUAGE_NAME_OVERRIDES: Record<string, string> = {
  cn: 'Cantonese', // TMDB's own code for Cantonese (Mandarin/Chinese is zh)
  xx: DISCOVER.noLanguage,
  // Real ISO 639-1 codes that Intl.DisplayNames still fails to resolve on at
  // least one real runtime (confirmed via the deployed TV app) — likely a
  // reduced/small-icu ICU data build lacking full CLDR coverage for less
  // common languages, common on embedded/TV WebKit. Explicit overrides avoid
  // depending on runtime ICU completeness for these specific codes.
  ab: 'Abkhazian',
  cr: 'Cree',
  dz: 'Dzongkha',
  os: 'Ossetian',
  bo: 'Tibetan',
  ik: 'Inupiaq',
  ks: 'Kashmiri',
};

let languageDisplayNames: Intl.DisplayNames | undefined;
try {
  languageDisplayNames = new Intl.DisplayNames(['en'], { type: 'language' });
} catch {
  // Older browsers have none: languageNames.ts instead.
}
let builtInNames: Record<string, string> = {};
/** Awaited before Discover is first drawn (App.tsx). A failed load leaves the codes. */
export const languageNamesReady: Promise<void> = languageDisplayNames
  ? Promise.resolve()
  : import('./languageNames.ts').then((m) => { builtInNames = m.default; }, () => undefined);

function languageName(code: string): string {
  const lower = code.toLowerCase();
  if (LANGUAGE_NAME_OVERRIDES[lower]) return LANGUAGE_NAME_OVERRIDES[lower];
  try {
    const name = languageDisplayNames?.of(lower);
    if (name && name.toLowerCase() !== lower) return name;
  } catch {
    // Intl.DisplayNames throws on a code it doesn't recognize as valid at all.
  }
  return builtInNames[lower] ?? code.toUpperCase();
}

export function displayLabel(dimension: DiscoverFilterKey, value: string): string {
  if (dimension === 'imdb') return `${value}+`;
  return dimension === 'language' ? languageName(value) : value;
}

/** "-Horror" (left out) reads "not Horror". */
export const genreLabel = (v: string) => (v.startsWith('-') ? `not ${v.slice(1)}` : v);

/**
 * The line above filtered titles: what is set, in the panel's order, and how many (undefined: not
 * known yet). The TV app's is the same (tests/shared-cases/filter-line.json).
 */
export function filterLine(filters: ActiveDiscoverFilters, total?: number): string {
  const set = DIMENSION_ORDER.map((dimension) => {
    if (dimension === 'genre') {
      const genres = filters.genre ?? [];
      return [...genres.filter((v) => !v.startsWith('-')), ...genres.filter((v) => v.startsWith('-'))].map(genreLabel).join(', ');
    }
    const value = filters[dimension];
    if (!value) return '';
    // A bare "7+" says nothing without the panel's label beside it.
    return dimension === 'imdb' ? DISCOVER.imdbAtLeast(value) : displayLabel(dimension, value);
  }).filter(Boolean).join(' · ');
  return total === undefined ? set : `${set} (${total})`;
}
