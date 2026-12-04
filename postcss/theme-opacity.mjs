// Translucent theme colours for browsers without color-mix() (Chrome < 111: the 2019-20 TVs).
// Tailwind writes bg-accent/10 twice: Classic's colour as a fixed hex (#00bcfe1a), then
// color-mix(in oklab, var(--color-accent) 10%, transparent) under @supports. An old TV only sees
// the hex, so Minimal and Console showed Classic's blue there. Two halves, one per stylesheet
// (the themes are separate, lazily loaded files):
//   main stylesheet  the hex becomes rgba(var(--pc-rgb-accent, 0,188,254), .1): Classic's colour
//                    when no theme is on, so Classic and modern browsers (which use the
//                    @supports copy) see exactly what they saw before.
//   theme stylesheet each rule that sets a colour token to a hex also sets its --pc-rgb-* twin
//                    (`245,245,247`), following var() aliases in the theme and in the base @theme.
// Only tokens a theme sets are rewritten, so the main stylesheet grows by little.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = (p) => readFileSync(fileURLToPath(new URL(`../src/${p}`, import.meta.url)), 'utf8');
const TOKEN = /(--color-[\w-]+)\s*:\s*([^;}]+)/g;
const tokensIn = (css) => [...css.matchAll(TOKEN)].map(([, k, v]) => [k, v.trim()]);
const aliasOf = (v) => /^var\((--color-[\w-]+)\)$/.exec(v)?.[1];

// Base aliases (--color-accent: var(--color-sky-400)): a theme that sets sky-400 changes accent.
const BASE_ALIASES = new Map(tokensIn(src('index.css')).filter(([, v]) => aliasOf(v)).map(([k, v]) => [k, aliasOf(v)]));
const THEME_FILES = ['themes/minimal/theme.css', 'themes/console/theme.css'];
const themed = new Set(THEME_FILES.flatMap((f) => tokensIn(src(f)).map(([k]) => k)));
for (let grew = true; grew; ) {
  grew = false;
  for (const [k, target] of BASE_ALIASES) if (themed.has(target) && !themed.has(k)) themed.add(k), (grew = true);
}
// ...and only those the code uses translucent (bg-accent/10, border-divider/40...), so a theme
// does not carry twins nobody reads.
const used = new Set();
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(tsx?|css)$/.test(e.name))
      for (const [, t] of readFileSync(p, 'utf8').matchAll(/-([a-z][\w-]*?)\/(?:\d|\[)/g)) used.add(`--color-${t}`);
  }
};
walk(fileURLToPath(new URL('../src', import.meta.url)));
for (const k of themed) if (!used.has(k)) themed.delete(k);

const rgbOf = (hex) => {
  const h = hex.slice(1);
  const full = h.length <= 4 ? [...h].map((c) => c + c).join('') : h;
  if (full.length !== 6 && full.length !== 8) return null;
  if (full.length === 8 && full.slice(6) !== 'ff') return null; // a colour with its own alpha
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)).join(',');
};
const rgbName = (token) => token.replace('--color-', '--pc-rgb-');
const MIX = /^color-mix\(in oklab,\s*var\((--color-[\w-]+)\)\s+([\d.]+)%,\s*transparent\)$/;

function mainSheet(root) {
  root.walkAtRules('supports', (at) => {
    if (!at.params.includes('color-mix')) return;
    const base = at.prev();
    if (base?.type !== 'rule') return;
    at.walkDecls((d) => {
      if (d.parent.selector !== base.selector) return;
      const mix = MIX.exec(d.value);
      if (!mix || !themed.has(mix[1])) return;
      const fallback = base.nodes.find((n) => n.type === 'decl' && n.prop === d.prop);
      if (!fallback || !/^#[\da-f]{8}$/i.test(fallback.value)) return;
      const rgb = [1, 3, 5].map((i) => parseInt(fallback.value.slice(i, i + 2), 16)).join(',');
      fallback.value = `rgba(var(${rgbName(mix[1])},${rgb}),${Number(mix[2]) / 100})`;
    });
  });
}

function themeSheet(root) {
  // The theme's own values, so `--color-blue-400: var(--color-accent)` resolves to accent's hex.
  const own = new Map();
  root.walkDecls(/^--color-/, (d) => own.set(d.prop, d.value.trim()));
  const resolve = (v, seen = 0) => {
    const a = aliasOf(v);
    if (!a) return v;
    return seen < 8 && own.has(a) ? resolve(own.get(a), seen + 1) : null;
  };
  root.walkRules((rule) => {
    const set = new Map();
    for (const d of rule.nodes) if (d.type === 'decl' && d.prop.startsWith('--color-')) set.set(d.prop, d.value.trim());
    if (!set.size) return;
    const out = new Map();
    for (const [k, v] of set) {
      const hex = resolve(v);
      const rgb = hex && /^#[\da-f]+$/i.test(hex) ? rgbOf(hex) : null;
      if (rgb) out.set(k, rgb);
    }
    // Base aliases the theme never sets but whose target this rule sets (accent follows sky-400).
    for (let grew = true; grew; ) {
      grew = false;
      for (const [k, target] of BASE_ALIASES) if (!own.has(k) && !out.has(k) && out.has(target)) out.set(k, out.get(target)), (grew = true);
    }
    for (const [k, rgb] of out) if (themed.has(k)) rule.append({ prop: rgbName(k), value: rgb });
  });
}

export default {
  postcssPlugin: 'portalcast-theme-opacity',
  OnceExit(root) {
    const file = (root.source?.input.file ?? '').replace(/\\/g, '/');
    if (/\/src\/themes\/[\w-]+\/theme\.css$/.test(file)) themeSheet(root);
    else if (/\/src\/index\.css$/.test(file)) mainSheet(root);
  },
};
