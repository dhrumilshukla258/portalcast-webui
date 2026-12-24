// The app's few pages by address (#/login?redirect=...): what the app used of react-router, in one small file.
// The part after # is the page's path and query. Entries the app adds itself (history.pushState with
// no address: title pages, dialogs, the player) keep the address, so nothing is drawn again for them.
import React, { createContext, startTransition, useContext, useEffect, useMemo, useState } from 'react';

interface Place { pathname: string; search: string }

/** "#/login?redirect=%2F" -> { pathname: "/login", search: "?redirect=%2F" }; no address is "/". */
export function placeOf(hash: string): Place {
  const address = hash.replace(/^#/, '');
  const query = address.indexOf('?');
  const path = query < 0 ? address : address.slice(0, query);
  return { pathname: path.startsWith('/') ? path : `/${path}`, search: query < 0 ? '' : address.slice(query) };
}

/** The page a path names: capitals and a slash at the end make no difference. */
export const pageName = (pathname: string): string => pathname.toLowerCase().replace(/\/+$/, '') || '/';

const here = () => placeOf(window.location.hash);
const PlaceContext = createContext<Place>({ pathname: '/', search: '' });
const moved = new Set<() => void>();

/** Goes to a page; `replace` leaves no entry to come Back to. */
export function navigate(to: string, { replace = false }: { replace?: boolean } = {}): void {
  if (replace) window.history.replaceState(null, '', `#${to}`);
  else window.history.pushState(null, '', `#${to}`);
  moved.forEach((tell) => tell());
}

export const useNavigate = () => navigate;

export function Router({ children }: { children: React.ReactNode }) {
  const [place, setPlace] = useState(here);
  useEffect(() => {
    // The same address keeps the same object: no render. A transition: the page shown stays until the next one's file is there.
    const look = () => startTransition(() => setPlace((was) => {
      const now = here();
      return now.pathname === was.pathname && now.search === was.search ? was : now;
    }));
    look(); // an address changed between the first render and now
    moved.add(look);
    window.addEventListener('popstate', look);
    window.addEventListener('hashchange', look);
    return () => {
      moved.delete(look);
      window.removeEventListener('popstate', look);
      window.removeEventListener('hashchange', look);
    };
  }, []);
  return <PlaceContext.Provider value={place}>{children}</PlaceContext.Provider>;
}

/** The page shown (pageName). */
export const usePage = (): string => pageName(useContext(PlaceContext).pathname);

export function useSearchParams(): [URLSearchParams] {
  const { search } = useContext(PlaceContext);
  return useMemo(() => [new URLSearchParams(search)], [search]);
}

/** Goes to another page as soon as it is drawn, in place of this one. */
export function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to]);
  return null;
}
