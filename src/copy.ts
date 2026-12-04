/**
 * Words the app shows, each defined once: change one here and every screen follows.
 * (The TV app has its own copy: portalcast-tv-android ui/Copy.kt.)
 */

/** The people in titles (actors, directors, writers): the row, its page, search. */
export const CAST = {
  title: 'Cast',
  movie: 'Movie cast',
  series: 'Show cast',
  search: 'Search cast',
  loadFailed: "Couldn't load the cast.",
  preparing: 'The cast is still being prepared on the server. Try again in a minute.',
} as const;
