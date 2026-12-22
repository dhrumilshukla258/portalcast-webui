// What finished-episode.json cannot say: two titles on their way at once, and what the device kept.
// The TV app's ProgressOutboxTest does the same.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createProgressWriter } from '../src/utils/progressWriter.ts';

const row = (mediaId, progress = 600) => ({ mediaId, progress, completed: false, meta: { mediaId, id: mediaId, type: 'movie', title: mediaId } });
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** A server that always fails on the row `bad`; waiting ends when the test says so. */
function setUp(kept = []) {
  const s = { stored: new Map(), timers: [], removed: [] };
  s.writer = createProgressWriter({
    read: async () => Array.from(s.stored.values()),
    stored: async () => Array.from(s.stored.values()),
    write: async (r) => {
      if (r.mediaId === 'bad') throw Object.assign(new Error('failed'), { response: { status: 500 } });
      s.stored.set(r.mediaId, { ...r, updatedAt: '2026-01-01T00:00:00Z' });
    },
    remove: async (id) => { s.removed.push(id); s.stored.delete(id); },
    seasons: async () => [],
    page: async () => ({ episodes: [], total: 0 }),
    kept: () => kept,
    keep: () => {},
    wait: (ms) => new Promise((resolve) => s.timers.push({ ms, resolve })),
    now: () => Date.parse('2026-01-02T00:00:00Z'),
  });
  return s;
}

test('a row the server always fails on holds up its own title only', async () => {
  const s = setUp();
  void s.writer.finish('bad', () => [row('bad')]);
  await settle();
  // Before the next try of the bad one.
  void s.writer.finish('good', () => [row('good')]);
  await settle();
  assert.deepEqual([...s.stored.keys()], ['good']);
  // Not 'unknown', which is what waiting for the bad one would give.
  assert.equal((await s.writer.lookUpNext('good')).state, 'finished');
  await s.writer.removeCard('good');
  assert.deepEqual(s.removed, ['good']);

  let refused = false;
  s.writer.removeCard('bad').catch(() => { refused = true; });
  s.timers.forEach((t) => t.resolve());
  await settle();
  assert.ok(refused);
});

test('what was kept in another shape is left out', async () => {
  const s = setUp([null, 'x', {}, { row: { mediaId: 'm' }, at: 1 }, { row: row('n') }, { row: row('good'), at: 1 }]);
  s.writer.resume();
  await settle();
  assert.deepEqual([...s.stored.keys()], ['good']);
  assert.doesNotThrow(() => setUp({ rows: [] }).writer.resume());
});
