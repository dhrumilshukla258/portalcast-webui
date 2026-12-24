// The screens that have a file of their own, and when each file is fetched: what the first screen
// needs at once, the other tabs when the app is idle (so a tab opens without a gap), the rest when used.
import { startTransition } from 'react';
import { webPlatformAdapter } from '@/api/platform';
import { isTvApp } from '@/utils/helpers';
import { lazyPart, type LazyPart } from '@/utils/lazyPart';

const home = lazyPart(() => import('@/components/pages/Home'));
const login = lazyPart(() => import('@/components/pages/Login'));
const verify = lazyPart(() => import('@/components/pages/Verify'));

const discover = lazyPart(async () => {
  const view = await import('@/components/organisms/discover/DiscoverView');
  await view.languageNamesReady;
  return view;
});
const search = lazyPart(() => import('@/components/organisms/search/SearchView'));
const sports = lazyPart(() => import('@/components/organisms/sports/SportsView'));
const myList = lazyPart(() => import('@/components/organisms/discover/MyListView'));
const people = lazyPart(() => import('@/components/organisms/people/PeopleView'));
const categories = lazyPart(() => import('@/components/organisms/browse/CategoryBrowseView'));
// The title pages, Live TV's channel list and the per-category grid: nothing of it is on the first screen.
const grid = lazyPart(() => import('@/components/organisms/browse/MainContentGrid'));

// The TV apps' own screens: a browser never fetches them.
const tvHeader = lazyPart(() => import('@/tv/TvHeader'));
const tvLive = lazyPart(() => import('@/tv/TvLiveScreen'));
const tvMovie = lazyPart(() => import('@/tv/TvTitlePage').then((m) => ({ default: m.TvMovieDetail })));
const tvSeries = lazyPart(() => import('@/tv/TvTitlePage').then((m) => ({ default: m.TvSeriesDetail })));
const TV_SCREENS: Pick<LazyPart<never>, 'warm'>[] = isTvApp() ? [tvHeader, tvLive, tvMovie, tvSeries, grid] : [];

const TABS = { search, sports, mylist: myList, people, categories };
/** Opens a tab (`go` sets the app's state): while its file is on its way the page shown stays, with its focus. */
export function openTab(tab: keyof typeof TABS, go: () => void): void {
  if (TABS[tab].ready()) go();
  else startTransition(go);
}

export const Home = home.Part;
export const Login = login.Part;
export const Verify = verify.Part;
export const DiscoverView = discover.Part;
export const SearchView = search.Part;
export const SportsView = sports.Part;
export const MyListView = myList.Part;
export const PeopleView = people.Part;
export const CategoryBrowseView = categories.Part;
export const MainContentGrid = grid.Part;
export const TvHeader = tvHeader.Part;
export const TvLiveScreen = tvLive.Part;
export const TvMovieDetail = tvMovie.Part;
export const TvSeriesDetail = tvSeries.Part;

const IDLE_AFTER_MS = 2500;

/** Their files, one after the other while the app has nothing to do. */
async function warmWhenIdle(screens: Pick<LazyPart<never>, 'warm'>[], stopped = () => false): Promise<void> {
  for (const screen of screens) {
    await new Promise<void>((resolve) => {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => resolve(), { timeout: 2000 });
      else setTimeout(resolve, 200); // Safari
    });
    if (stopped()) return;
    await screen.warm();
  }
}

/** What the first frame needs besides the main file (main.tsx waits for it, behind the intro). */
export const firstScreenReady: Promise<unknown> = (() => {
  if (!webPlatformAdapter.storage.get('auth_token')) {
    const first = isTvApp() ? login.warm() : Promise.all([home.warm(), login.warm()]);
    // What comes after signing in, while the sign-in page is read.
    void Promise.resolve(first).then(() => warmWhenIdle([...TV_SCREENS, discover, grid]));
    return first;
  }
  // Not waited for: the header comes first, as always. Right after Home the title pages, the next thing opened.
  void discover.warm().then(grid.warm);
  return Promise.all(TV_SCREENS.map((s) => s.warm()));
})();

/** The other tabs' files once the first screen has settled (the TV's own at once). Returns the way to stop. */
export function warmScreens(): () => void {
  let stopped = false;
  TV_SCREENS.forEach((s) => void s.warm()); // here already, unless signed in very quickly
  const timer = setTimeout(() => void warmWhenIdle([search, myList, sports, categories, people], () => stopped), IDLE_AFTER_MS);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
