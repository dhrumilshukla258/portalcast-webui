// The CSS fallback for browsers without min(), max() and clamp() (Chromium 68, postcss/legacy-fallbacks.mjs).
import assert from 'node:assert/strict';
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
