// Rules the web app shares with the Android TV app: one JSON file of cases (the same file is in
// portalcast-tv-android app/src/test/resources/shared-cases), taken from what the Android code does.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseVariantLabel } from '../src/utils/variantLabels.ts';
import { scrubStepMs } from '../src/utils/scrubSpeed.ts';
import { inEpisodeOrder } from '../src/utils/episodeInfo.ts';

const cases = (file) => JSON.parse(readFileSync(new URL(`./shared-cases/${file}`, import.meta.url), 'utf8')).cases;

test('variant labels split as the TV app splits them', () => {
  for (const c of cases('variant-labels.json')) {
    const got = parseVariantLabel(c.label);
    assert.equal(got.primary, c.primary, `primary of ${JSON.stringify(c.label)}`);
    assert.deepEqual(got.chips.map((chip) => [chip.text, chip.kind]), c.chips, `chips of ${JSON.stringify(c.label)}`);
  }
});

test('a held seek key speeds up as on the TV app', () => {
  for (const c of cases('scrub-speed.json')) {
    assert.equal(scrubStepMs(c.heldMs, c.sinceLastMs, c.durationMs), c.stepMs, c.name);
  }
});

test('episodes show in the TV app order', () => {
  for (const c of cases('episode-order.json')) {
    const episodes = c.episodes.map((e) => ({ id: e.name, name: e.name, episode_num: e.episodeNum }));
    assert.deepEqual(inEpisodeOrder(episodes).map((e) => e.name), c.order, c.name);
  }
});
