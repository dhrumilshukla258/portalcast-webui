// Filter names on a browser without Intl.DisplayNames (Chromium 68): the same as on any other.
import assert from 'node:assert/strict';
import test from 'node:test';
import names from '../src/utils/languageNames.ts';

const { DisplayNames } = Intl;

test('the built-in language names are those of Intl.DisplayNames', () => {
  const intl = new DisplayNames(['en'], { type: 'language' });
  for (const [code, name] of Object.entries(names)) assert.equal(name, intl.of(code), code);
});

test('without Intl.DisplayNames the filters use the built-in names', async () => {
  Intl.DisplayNames = undefined;
  try {
    const { displayLabel, languageNamesReady } = await import('../src/utils/discoverFilterText.ts');
    await languageNamesReady;
    assert.equal(displayLabel('language', 'hi'), 'Hindi');
    assert.equal(displayLabel('language', 'cn'), 'Cantonese');
    assert.equal(displayLabel('language', 'qq'), 'QQ');
  } finally {
    Intl.DisplayNames = DisplayNames;
  }
});
