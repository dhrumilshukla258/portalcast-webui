// The CSS fallback for browsers without min(), max() and clamp() (Chromium 68, postcss/legacy-fallbacks.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import postcss from 'postcss';
import legacyFallbacks, { withoutMath } from '../postcss/legacy-fallbacks.mjs';

test('min, max and clamp become one of their values', () => {
  assert.equal(withoutMath('min(100%, 380px)'), '380px');
  assert.equal(withoutMath('max(0.75rem,env(safe-area-inset-bottom))'), '0.75rem');
  assert.equal(withoutMath('clamp(1rem, 3.8vw, 4.25rem)'), '1rem');
  assert.equal(withoutMath('clamp(3rem, 5vw, 6rem) var(--pad)'), '3rem var(--pad)');
  assert.equal(withoutMath('max(100% - 2rem, 10px)'), 'calc(100% - 2rem)');
  assert.equal(withoutMath('repeat(auto-fill, minmax(7rem, 1fr))'), 'repeat(auto-fill, minmax(7rem, 1fr))');
});

test('only browsers without them get it', async () => {
  const { css } = await postcss([legacyFallbacks()]).process('.a { color: red; max-width: min(100%, 380px) }', { from: undefined });
  assert.match(css, /max-width: min\(100%, 380px\)/);
  assert.match(css, /@supports not \(width: min\(1px, 2px\)\)\s*{\s*\.a\s*{\s*max-width: 380px;?\s*}\s*}/);
});

// The layer flattening (postcss.config.mjs) writes (highest ID count + 1) x layer times :not(#\#) behind every
// selector: one #id doubles all of them (70 KB), and lifts the base reset above the flexbox gap fallback.
test('no ID selector in the stylesheets with layers', () => {
  for (const file of ['index.css', 'components/ui/ui.css', 'themes/minimal/theme.css', 'themes/console/theme.css']) {
    postcss.parse(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')).walkRules((rule) => {
      assert.doesNotMatch(rule.selector.replace(/\[[^\]]*\]/g, ''), /#/, `${file}: write [id='...']`);
    });
  }
});
