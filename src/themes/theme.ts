// The look of the web app, picked in the profile menu (ThemePicker): saved with the account
// (preferences.theme, accountTheme.ts) and on this device (localStorage, for the first frame).
// `html[data-theme]` carries it to CSS (src/themes/*/theme.css); components that look
// different per theme read it with useTheme().
import { useSyncExternalStore } from 'react';
import { isTvApp } from '@/utils/helpers';
import type { ThemeParts } from './registry';

/** Every theme, in the order the picker (ThemePicker.tsx) shows them. `swatch`: the few
 *  colours its preview card is drawn with (page, panel, text, accent). */
export const THEMES = [
  {
    id: 'classic',
    label: 'Classic',
    description: 'Navy and blue, the original look.',
    swatch: { page: '#05080f', panel: '#121a2b', fg: '#ffffff', accent: '#00c6ff' },
  },
  {
    id: 'minimal',
    label: 'Minimal',
    description: 'Black and glass, Apple TV style.',
    swatch: { page: '#000000', panel: '#1c1c1e', fg: '#ffffff', accent: '#f5f5f7' },
  },
  {
    id: 'console',
    label: 'Console',
    description: 'Midnight blue with an ice-blue focus ring.',
    swatch: { page: '#071121', panel: '#14243c', fg: '#f4f7ff', accent: '#90caff' },
  },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

const KEY = 'theme';
const listeners = new Set<() => void>();
// The TV apps (Samsung, LG) draw their own screens (src/tv) with Classic's layout. There a
// theme gives only its colours and its focus (data-tv-theme, src/tv/tv.css): data-theme stays
// classic, so the web's page-wide rules (glass, squircles, springs) never reach an old TV browser.
const TV = isTvApp();

export const isThemeId = (v: unknown): v is ThemeId => THEMES.some((t) => t.id === v);

function stored(): ThemeId {
  try {
    const v = localStorage.getItem(KEY);
    return isThemeId(v) ? v : 'classic';
  } catch {
    return 'classic';
  }
}

function apply(id: ThemeId): void {
  document.documentElement.setAttribute('data-theme', TV ? 'classic' : id);
  if (TV) document.documentElement.setAttribute('data-tv-theme', id);
  // The browser's own bar (phones, the installed app) in the page's colour (Classic: the bar
  // colour it has always had).
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', id === 'classic' ? '#111827' : THEMES.find((t) => t.id === id)!.swatch.page);
}

// A theme's own files load only when it is picked: its stylesheet and, on the web, the parts it
// draws its own way (src/themes/*/parts.ts). Classic needs nothing, so Classic viewers and the
// TV apps (which take only a theme's colours) never download the rest.
const LOAD: Record<Exclude<ThemeId, 'classic'>, () => Promise<ThemeParts>> = TV
  ? {
      minimal: () => import('./minimal/style').then(() => ({})),
      console: () => import('./console/style').then(() => ({})),
    }
  : {
      minimal: () => import('./minimal/parts').then((m) => m.default),
      console: () => import('./console/parts').then((m) => m.default),
    };
const parts: Partial<Record<ThemeId, ThemeParts>> = { classic: {} };
const loading = new Map<ThemeId, Promise<void>>();

function load(id: ThemeId): Promise<void> {
  if (parts[id]) return Promise.resolve();
  let p = loading.get(id);
  if (!p) {
    p = LOAD[id as Exclude<ThemeId, 'classic'>]().then(
      (got) => {
        parts[id] = got;
      },
      (err) => {
        loading.delete(id); // offline or a stale build: try again next time
        throw err;
      },
    );
    loading.set(id, p);
  }
  return p;
}

/** The loaded theme's own parts (registry.ts usePart); undefined until its files are in. */
export const themeParts = (id: ThemeId): ThemeParts | undefined => parts[id];

function show(id: ThemeId): void {
  current = id;
  apply(id);
  listeners.forEach((l) => l());
}

// This device's last choice draws the first frame: main.tsx waits for `themeReady` (index.html
// already set the attribute, for the intro). The account's choice (accountTheme.ts) follows.
let current: ThemeId = 'classic';
let wanted: ThemeId = stored();
apply('classic');
export const themeReady: Promise<void> = load(wanted).then(
  () => {
    if (wanted !== 'classic') show(wanted);
  },
  () => {
    wanted = 'classic';
  },
);

/** Switches once the theme's files are in, so it never shows half-styled. */
export function setTheme(id: ThemeId): void {
  if (id === wanted) return;
  wanted = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* private mode: this visit only */
  }
  load(id).then(
    () => {
      if (wanted === id) show(id);
    },
    () => {
      /* could not load (offline): stay on the theme shown */
    },
  );
}

export const themeLabel = (id: ThemeId): string => THEMES.find((t) => t.id === id)?.label ?? id;

// Stable functions, so React does not unsubscribe and subscribe again on every render.
function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
const snapshot = (): ThemeId => current;

export function useTheme(): ThemeId {
  return useSyncExternalStore(subscribe, snapshot);
}
