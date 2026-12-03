// The TVs from 2019-20 run Chrome 68, which drops a whole rule when one selector in it is
// unknown: :focus-visible, :is(), :where(), :has(), :not() with a list or a combinator, or
// :-webkit-any() with a combinator. For a rule that draws the remote's focus (.focused) that
// means no focus ring on the TV. This runs each stylesheet through the build's own pipeline
// (Vite's postcss, then Lightning CSS lowering for vite.config.ts SUPPORTED, as a build does) and
// lists every .focused selector Chrome 68 cannot read, unless a readable copy of it exists.
//   Run: node scripts/old-browser-css-check.mjs        (--all: every rule, not only focus; what
//   it lists then beyond focus is RTL :lang() copies and <optgroup>, which the TVs do not need)
import { readFileSync } from 'node:fs';
import { resolveConfig, preprocessCSS } from 'vite';
import { transform } from 'lightningcss';
import postcss from 'postcss';
import { lowerSelector } from '../postcss/legacy-fallbacks.mjs';

const config = await resolveConfig({ configFile: 'vite.config.ts', logLevel: 'error' }, 'build', 'production');
const targets = config.css.lightningcss.targets;

const norm = (sel) => sel.replace(/:not\(#\\#\)/g, '').replace(/'/g, '"').replace(/\s+/g, ' ').replace(/\s*([>+~])\s*/g, ' $1 ').trim();
const ungate = (sel) => sel.replace(/^\.no-where /, '').replace(/^html\.no-where/, 'html');
const ALL = process.argv.includes('--all');
const UNREADABLE = /:focus-visible|:is\(|:where\(|:has\(|:-webkit-any\(|:-moz-any\(/;
const readableSel = (sel) => !UNREADABLE.test(sel) && !/:not\([^)]*[\s>+~,(]/.test(sel.replace(/:not\(#\\#\)/g, ''));

let bad = 0;
for (const file of ['src/index.css', 'src/themes/minimal/theme.css', 'src/themes/console/theme.css']) {
  const { code: pre } = await preprocessCSS(readFileSync(file, 'utf8'), file, config);
  const { code } = transform({ filename: file, code: Buffer.from(pre), targets, minify: false });
  const root = postcss.parse(code.toString());
  const readable = new Set();
  const wanted = [];
  root.walkRules((r) => {
    if (r.selectors.every(readableSel)) r.selectors.forEach((x) => readable.add(norm(ungate(x))));
    else for (const x of r.selectors) if ((ALL || x.includes('.focused')) && !/^(\.|html\.)no-/.test(x)) wanted.push(x);
  });
  for (const x of wanted) {
    // What Chrome 68 must get for it (the plugin's own lowering, applied to the source form).
    const plain = norm(x).replace(/:-(?:webkit|moz)-any\(/g, ':is(');
    const need = lowerSelector(plain);
    const missing = need === false ? [plain] : need.map(norm).filter((n) => !readable.has(n));
    if (!missing.length) continue;
    bad++;
    console.error(`${file}: ${plain}
    Chrome 68 needs: ${missing.join(' , ')}`);
  }
}
if (bad) { console.error(`${bad} selector(s) Chrome 68 drops`); process.exit(1); }
console.log('every .focused rule has a selector Chrome 68 reads');
