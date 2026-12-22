// A channel's link dies when the server restarts; the list kept in the browser still has the old ones.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createChannelList } from '../src/utils/channelListStore.ts';
import { createPlayLink, errorWords, withTimes } from '../src/utils/playLink.ts';

const channel = (id, boot) => ({ id, name: `Channel ${id}`, cmd: `/live.m3u8?t=${boot}-${id}&id=${id}` });
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** The server answers when the test says so; the browser kept the list of the start before. */
function setUp({ kept = [channel(1, 'old'), channel(2, 'old')] } = {}) {
  const s = { answers: [], anew: [], kept: kept && JSON.stringify(kept), waits: [], changes: [] };
  s.list = createChannelList({
    stored: async () => s.kept,
    ask: (anew) => new Promise((resolve, reject) => { s.anew.push(anew); s.answers.push({ resolve, reject }); }),
    keep: (json) => { s.kept = json; },
    wait: () => new Promise((resolve) => s.waits.push(resolve)),
  });
  s.list.onChange((list) => s.changes.push(list));
  return s;
}
const fresh = (boot) => [channel(1, boot), channel(2, boot)];

test('the kept list shows at once and gives way to the server\'s', async () => {
  const s = setUp();
  assert.equal((await s.list.get())[0].cmd, channel(1, 'old').cmd);
  assert.equal(s.list.isReady(), false);
  s.answers[0].resolve(fresh('new'));
  await settle();
  assert.equal(s.changes.length, 1);
  assert.equal((await s.list.get())[0].cmd, channel(1, 'new').cmd);
  assert.deepEqual(JSON.parse(s.kept), fresh('new'));
  assert.equal(s.list.isReady(), true);
});

test('a channel chosen before the answer waits for its new link; one chosen after has it', async () => {
  const s = setUp();
  const [old] = await s.list.get();
  let played;
  void s.list.toPlay(old).then((c) => { played = c; });
  await settle();
  assert.equal(played, undefined);
  s.answers[0].resolve(fresh('new'));
  await settle();
  assert.equal(played.cmd, channel(1, 'new').cmd);
  // From a page that still shows the old list.
  assert.equal(s.list.newest(channel(2, 'old')).cmd, channel(2, 'new').cmd);
});

test('a slow server is not waited for longer than that', async () => {
  const s = setUp();
  const [old] = await s.list.get();
  const chosen = s.list.toPlay(old);
  await settle();
  s.waits[0]();
  assert.equal((await chosen).cmd, old.cmd);
});

test('a refused link: the list is asked for past every cache, and the next channel has its new link too', async () => {
  const s = setUp({ kept: null });
  const first = s.list.get();
  await settle();
  s.answers[0].resolve(fresh('a'));
  await first;
  const renewed = s.list.renew(1, channel(1, 'a').cmd);
  await settle();
  assert.deepEqual(s.anew, [false, true]);
  s.answers[1].resolve(fresh('b'));
  assert.equal(await renewed, channel(1, 'b').cmd);
  assert.equal(s.list.newest(channel(2, 'a')).cmd, channel(2, 'b').cmd);
  // A player that started with the old link needs no further request.
  assert.equal(await s.list.renew(2, channel(2, 'a').cmd), channel(2, 'b').cmd);
  assert.equal(s.anew.length, 2);
});

test('after a restart the links are checked before one is played; another viewer gets none of this', async () => {
  const s = setUp({ kept: null });
  const first = s.list.get();
  await settle();
  s.answers[0].resolve(fresh('a'));
  await first;
  s.list.restarted();
  assert.equal(s.list.isReady(), false);
  assert.equal(s.anew.length, 2);
  s.list.reset();
  s.answers[1].resolve(fresh('b'));
  await settle();
  assert.equal(s.changes.length, 1);
  void s.list.get();
  await settle();
  assert.equal(s.anew.length, 3);
});

test('one new link per start, then the message; another one after it has played', async () => {
  let time = 0;
  const link = createPlayLink(() => time);
  let n = 0;
  link.begin(async () => `/new-${(n += 1)}`);
  assert.deepEqual(await link.renew('/old'), { url: '/new-1' });
  assert.equal(await link.renew('/new-1'), 'refused');
  time += 60_000;
  assert.deepEqual(await link.renew('/new-1'), { url: '/new-2' });
  link.begin(async () => '/same');
  assert.equal(await link.renew('/same'), 'refused');
  link.begin(async () => { throw new Error('offline'); });
  assert.equal(await link.renew('/old'), 'refused');
});

test('something else started meanwhile: the new link is not used', async () => {
  const link = createPlayLink();
  let answer;
  link.begin(() => new Promise((resolve) => { answer = resolve; }));
  const renewed = link.renew('/old');
  link.begin(async () => '/other');
  answer('/new');
  assert.equal(await renewed, 'over');
});

test('catch-up keeps its times; an id in an address is not a status', () => {
  assert.equal(withTimes('/live.m3u8?t=b&id=1', '/live.m3u8?t=a&id=1&start_time=10&end_time=20'), '/live.m3u8?t=b&id=1&start_time=10&end_time=20');
  assert.equal(withTimes('/live.m3u8?t=b', '/live.m3u8?t=a'), '/live.m3u8?t=b');
  assert.doesNotMatch(errorWords({ message: 'A network error (status 0) occurred while loading url: https://tv.example/live.m3u8?id=401' }), /401/);
  assert.match(errorWords({ message: 'A network error (status 401) occurred while loading url: /live.m3u8?id=7' }), /\b401\b/);
});
