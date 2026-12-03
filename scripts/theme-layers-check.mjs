// Themes load their stylesheet on their own (src/themes/*/style.ts), so postcss-cascade-layers
// flattens their @layer rules separately from the main one (src/index.css). Each layer must get
// the same specificity bump in both, or a theme's rule loses to (or beats) the wrong utility.
// This runs both through Vite's own CSS pipeline (the project's postcss.config.mjs, as a build
// does), with one probe rule per layer added in memory, and compares the :not(#\#) bumps.
//   Run: node scripts/theme-layers-check.mjs
import { readFileSync } from 'node:fs';
import { resolveConfig, preprocessCSS } from 'vite';

const config = await resolveConfig({ configFile: 'vite.config.ts', logLevel: 'error' }, 'build', 'production');
const LAYERS = ['theme', 'base', 'components', 'utilities'];
const probes = LAYERS.map((l) => `@layer ${l} { .pc-probe-${l} { --pc-probe: 1; } }`).join('\n') + '\n.pc-probe-unlayered { --pc-probe: 1; }\n';

async function bumps(file) {
  const { code } = await preprocessCSS(readFileSync(file, 'utf8') + '\n' + probes, file, config);
  return Object.fromEntries(
    [...LAYERS, 'unlayered'].map((l) => {
      const m = code.match(new RegExp(String.raw`\.pc-probe-${l}((?::not\(#\\#\))*)\s*[,{]`));
      return [l, m ? m[1].split(':not').length - 1 : 'missing'];
    }),
  );
}

const main = await bumps('src/index.css');
console.log('main stylesheet, bumps per layer:', JSON.stringify(main));
let ok = !Object.values(main).includes('missing');
for (const theme of ['minimal', 'console']) {
  const got = await bumps(`src/themes/${theme}/theme.css`);
  for (const k of Object.keys(main)) {
    if (main[k] !== got[k]) {
      ok = false;
      console.error(`${theme}: layer ${k} gets ${got[k]} bumps, the main stylesheet ${main[k]}`);
    }
  }
}
if (!ok) process.exit(1);
console.log('theme stylesheets: every layer flattens to the same specificity as in the main one');
