/**
 * Words the app shows, each defined once: change one here and every screen follows.
 * (The TV app has its own copy: portalcast-tv-android ui/Copy.kt.)
 */

/** The people in titles (actors, directors, writers): the row, its page, search. */
export const CAST = {
  title: 'Cast',
  /** On a title's page: writers and directors too. */
  crew: 'Cast & crew',
  movie: 'Movie cast',
  series: 'Show cast',
  search: 'Search cast',
  loadFailed: "Couldn't load the cast.",
  noneYet: 'No cast to show yet.',
  noneFound: 'No cast found.',
} as const;

// Words that match the TV app's (ui/Copy.kt): the TV app is the reference, so a sentence changes there first.
// (In CAST above, movie, series and search exist on the web only; the TV app's old-server line has no web counterpart, as the server serves this app.)

/** Stream and playback failures shown over the player. */
export const PLAYER_ERRORS = {
  channelUnavailable: "This channel isn't available from your provider right now.",
  titleUnavailable: "This title isn't available from your provider right now.",
  network: 'Network error while streaming',
  rateLimited: 'Server is rate limiting, retrying…',
  /** The same once it gave up. */
  tooManyRequests: 'The server is getting too many requests. Try again in a minute.',
  /** A codec or container this browser does not have (the Apple TV app has its own words for its player). */
  unsupported: "This browser can't play this format.",
  keepsStopping: 'This channel keeps stopping. Try again later.',
  authExpired: (status: number) => `Stream authorization expired (HTTP ${status})`,
  /** The provider could not start the stream; `status` is its HTTP code when known. */
  providerFailed: (status?: number) =>
    status ? `Your provider couldn't start this stream (error ${status}). Try again later.` : "Your provider couldn't start this stream. Try again later.",
} as const;

/** The player while it opens a stream again, and its panel once it gave up. */
export const PLAYER = {
  reauthorizing: 'Re-authorizing stream…',
  reopening: 'The channel stopped. Trying again…',
  tryingAgain: 'Trying again…',
  problem: 'Playback problem',
  tryAgain: 'Try again',
  back: 'Back',
} as const;

/** Discover rows and filters. */
export const DISCOVER = {
  recommended: 'Recommended for you',
  whatsNew: "What's new",
  becauseYouWatched: (title: string) => `Because you watched ${title}`,
  clearFilters: 'Clear filters',
  noMatch: 'Nothing matches these filters.',
  noLanguage: 'No language',
  imdbAtLeast: (rating: string) => `IMDb ${rating}+`,
  availableVersions: (count: number) => `Available in ${count} versions. Pick one:`,
  couldntOpen: (title: string) => `Couldn't open "${title}"`,
} as const;

/** Favourite channels. */
export const FAVORITES = {
  title: 'Favourites',
  add: 'Add to favourites',
  remove: 'Remove from favourites',
  /** What one presses: with a remote, else in the player. */
  empty: 'No favourites yet. Play a channel and press the heart to add it.',
  emptyTv: 'No favourites yet. Hold OK on a channel to add it.',
  notSaved: (reason?: string) => (reason ? `Couldn't update favourites: ${reason}` : "Couldn't update favourites"),
} as const;

/** The player's episode buttons and messages. */
export const EPISODES = {
  next: 'Next episode',
  playingNext: (name: string) => `Playing next episode: ${name}`,
  playingPrevious: (name: string) => `Playing previous episode: ${name}`,
} as const;

/** Continue Watching: opening a show whose next episode was not known yet. */
export const CONTINUE = {
  allWatched: "You've watched every episode.",
  nextNotFound: "Couldn't find the next episode. Try again later.",
} as const;

/** Sign-in and TV pairing. */
export const SIGN_IN = {
  enterBoth: 'Enter your email and password.',
  wrongLogin: 'Wrong email or password',
  /** After any failed sign-in where Google is offered: it says nothing about the account. */
  googleHint: 'If you signed up with Google, use the Google button.',
  cantSignIn: "Your account can't sign in right now.",
  tooManyAttempts: 'Too many attempts, wait 5 minutes',
  cantReachServer: "Can't reach the server. Check the address, the network, and that the server is running.",
  generatingCode: 'Generating code…',
  waitingForApproval: 'Waiting for approval…',
  codeExpired: 'This code has expired.',
  generateNewCode: 'Generate new code',
  signOut: 'Sign out',
} as const;
