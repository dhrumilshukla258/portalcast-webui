// What shows only after a while: answers that come late, another viewer or provider, a server that is away.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// '@/x' and './x' are src/x.ts, as Vite reads them.
registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('@/')) return next(new URL(`../src/${name.slice(2)}.ts`, import.meta.url).href, context);
    if (/^\.\.?\//.test(name) && !/\.\w+$/.test(name)) return next(`${name}.ts`, context);
    return next(name, context);
  },
});

const page = Object.assign(new EventTarget(), { location: { origin: 'http://portalcast.test', reloads: 0, reload() { this.reloads += 1; } } });
const kept = new Map([['auth_token', 'a.b.c'], ['auth_user', '{"id":1}'], ['server_url_override', 'http://portalcast.test']]);
const localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
for (const [name, value] of Object.entries({ window: page, localStorage })) Object.defineProperty(globalThis, name, { value, configurable: true });

/** Requests wait until the test answers them. */
const asked = [];
globalThis.fetch = (url, init = {}) => new Promise((resolve) => {
  const { pathname } = new URL(url);
  asked.push({ path: pathname, method: init.method ?? 'GET', answer: (body, status = 200) => resolve(new Response(JSON.stringify(body), { status })) });
});
const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
/** The request now waiting for this path. */
const next = async (path) => {
  await settle();
  const at = asked.findIndex((r) => r.path === `/api${path}`);
  assert.notEqual(at, -1, `not asked: ${path} (waiting: ${asked.map((r) => r.path).join(' ') || 'none'})`);
  return asked.splice(at, 1)[0];
};

const { setPlatformAdapter } = await import('../src/api/config.ts');
setPlatformAdapter({ clientType: 'web', storage: { get: localStorage.getItem, set: localStorage.setItem, remove: localStorage.removeItem } });
const { api } = await import('../src/api/client.ts');
const { cachedGet, clearResponseCache } = await import('../src/api/responseCache.ts');
const { getUserProgress } = await import('../src/api/endpoints/user.ts');
const { fetchSports, peekSports } = await import('../src/utils/sportsCache.ts');
const { sameSchedule } = await import('../src/utils/sportsLayout.ts');
const { loadSeason } = await import('../src/utils/seasonPages.ts');
const { createPlayLink } = await import('../src/utils/playLink.ts');
const { entriesUnder } = await import('../src/utils/historyEntries.ts');
const { sameTrack, subtitlesOf } = await import('../src/utils/trackChoice.ts');

/** Asks for `path` and answers it. */
const load = async (path, body) => {
  const got = cachedGet(path);
  (await next(path)).answer(body);
  return got;
};
/** `path` is not kept: it is asked for again. */
const asksAgain = async (path) => {
  const got = cachedGet(path);
  (await next(path)).answer({ of: 'now' });
  assert.deepEqual(await got, { of: 'now' });
};

test('an answer asked for before signing out is not kept for the next viewer', async () => {
  const early = cachedGet('/v2/home');
  const request = await next('/v2/home');
  clearResponseCache();
  request.answer({ of: 'the last viewer' });
  await early;
  await asksAgain('/v2/home');
});

test('another provider profile: nothing kept is used', async () => {
  await load('/v2/movie-groups', { of: 'the old profile' });
  window.dispatchEvent(new Event('config-changed'));
  await asksAgain('/v2/movie-groups');
});

test('a player\'s report keeps the lists; what was read during an edit is not kept', async () => {
  await load('/v2/series-groups', { of: 'before' });
  const report = api.post('/v2/media-info', {});
  (await next('/v2/media-info')).answer({});
  await report;
  assert.deepEqual(await cachedGet('/v2/series-groups'), { of: 'before' });

  const edit = api.put('/admin/items/1', {});
  const editing = await next('/admin/items/1');
  await load('/v2/series-groups', { of: 'before' });
  editing.answer({});
  await edit;
  await asksAgain('/v2/series-groups');
});

test('the next viewer gets neither the progress nor the schedule of the last one', async () => {
  const progress = getUserProgress();
  (await next('/user/progress')).answer([]);
  await progress;
  const schedule = fetchSports(1);
  (await next('/v2/sports')).answer({ leagues: [], games: [], updatedAt: 1, loading: false });
  await schedule;
  const late = fetchSports(1);
  const lateRequest = await next('/v2/sports');

  clearResponseCache();
  lateRequest.answer({ leagues: [], games: [], updatedAt: 2, loading: false });
  await late;
  assert.equal(peekSports(2), undefined);
  void getUserProgress();
  (await next('/user/progress')).answer([]);
});

test('other leagues are a new schedule, also when the server had it loaded', () => {
  const answer = (...ids) => ({ updatedAt: 5, loading: false, games: [], leagues: ids.map((id) => ({ id })) });
  assert.equal(sameSchedule(answer('a'), answer('a')), true);
  assert.equal(sameSchedule(answer('a', 'b'), answer('a')), false);
});

/** A provider's season: `count` episodes, 14 on a page. */
const season = (count, failing) => {
  const pages = [];
  const page = async (n) => {
    pages.push(n);
    if (n === failing) throw new Error('away');
    return { total: count, episodes: Array.from({ length: Math.max(0, Math.min(14, count - (n - 1) * 14)) }, (_, i) => ({ id: (n - 1) * 14 + i + 1 })) };
  };
  return { page, pages };
};

test('Next works past the first page of a season', async () => {
  const { episodes } = await loadSeason(season(40).page, { upTo: '20' });
  assert.equal(episodes.length, 40);
});

test('a very long season is loaded up to the episode and one page more', async () => {
  const daily = season(1000);
  const { episodes } = await loadSeason(daily.page, { upTo: '20' });
  assert.ok(episodes.some((ep) => ep.id === 29) && daily.pages.length <= 5, daily.pages.join());
  const listed = season(1000);
  await loadSeason(listed.page);
  assert.deepEqual(listed.pages, [1]);
});

test('a page that fails leaves no gap', async () => {
  const { episodes, pages } = await loadSeason(season(56, 2).page);
  assert.equal(episodes.length, 14);
  assert.equal(pages, 1);
});

test('a server that is away is asked again; one that refuses is not', async () => {
  const link = createPlayLink();
  const answers = [new TypeError('Failed to fetch'), { response: { status: 502, data: {} } }, 'new'];
  link.begin(async () => {
    const answer = answers.shift();
    if (typeof answer === 'string') return answer;
    throw answer;
  });
  assert.equal(await link.renew('old'), 'away');
  assert.equal(await link.renew('old'), 'away');
  assert.deepEqual(await link.renew('old'), { url: 'new' });

  link.begin(async () => { throw { response: { status: 502, data: { error: 'The provider has no such title' } } }; });
  assert.equal(await link.renew('old'), 'refused');
  assert.equal(await link.renew('old'), 'refused');
});

test('when the server last answered is known; a browser store that never opens is not waited for', async (t) => {
  const { answeredAt } = await import('../src/api/responseCache.ts');
  await load('/v2/groups', { of: 'the server' });
  assert.ok(Date.now() - answeredAt('/v2/groups') < 1000);
  assert.equal(answeredAt('/v2/never-asked'), 0);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // An open that never answers (iOS 14): the app goes on without it.
  Object.defineProperty(globalThis, 'indexedDB', { value: { open: () => ({}) }, configurable: true });
  const { readAnswer } = await import('../src/utils/answerStore.ts?never-opens');
  const read = readAnswer('any');
  t.mock.timers.tick(2000);
  assert.equal(await read, undefined);
});

test('a browser store that opens after the viewer signed out is emptied first', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const request = {};
  let cleared = 0;
  const database = {
    objectStoreNames: { contains: () => true },
    transaction: () => {
      const tx = { objectStore: () => ({ clear: () => { cleared += 1; }, get: () => ({}) }) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    },
  };
  Object.defineProperty(globalThis, 'indexedDB', { value: { open: () => request }, configurable: true });
  const { readAnswer, clearAnswers } = await import('../src/utils/answerStore.ts?opens-late');
  const read = readAnswer('any');
  t.mock.timers.tick(2000);
  await read;
  await clearAnswers();
  assert.equal(cleared, 0);
  request.result = database;
  request.onsuccess();
  await settle();
  assert.equal(cleared, 1);
});

test('a server without a page has answered: it is not asked every minute', async () => {
  const { answeredAt } = await import('../src/api/responseCache.ts');
  const got = cachedGet('/v2/discover/facets');
  (await next('/v2/discover/facets')).answer({ error: 'Not found' }, 404);
  await assert.rejects(got);
  assert.ok(answeredAt('/v2/discover/facets') > 0);
});

test('a late answer is not saved for a viewer who signed out; unsent progress is', async () => {
  const { readSnapshot, saveSnapshot, readUnsent, saveUnsent } = await import('../src/utils/startSnapshot.ts');
  saveSnapshot(1, 'home:all', { rows: [1] });
  assert.deepEqual(readSnapshot(1, 'home:all'), { rows: [1] });
  const user = kept.get('auth_user');
  kept.delete('auth_user');
  saveSnapshot(1, 'home:movie', { rows: [2] });
  saveUnsent(1, [{ a: 1 }]);
  kept.set('auth_user', user);
  assert.equal(readSnapshot(1, 'home:movie'), null);
  assert.deepEqual(readUnsent(1), [{ a: 1 }]);
});

test('another profile: a page in the background waits until it is shown', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const document = Object.assign(new EventTarget(), { hidden: true });
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true });
  const { profileChanged } = await import('../src/utils/profileChanged.ts');
  let told = 0;
  window.addEventListener('config-changed', () => { told += 1; });
  profileChanged();
  profileChanged();
  t.mock.timers.tick(5000);
  assert.equal(told, 0);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(told, 1);
});

test('the audio and subtitles picked are found in the next episode', () => {
  const tracks = [{ label: 'Stereo', language: 'en' }, { label: 'Surround', language: 'en' }, { label: 'Track 3', language: 'de' }];
  assert.equal(sameTrack(tracks, { label: 'Surround', language: 'en' }), tracks[1]);
  assert.equal(sameTrack(tracks, { label: 'Other', language: 'de' }), tracks[2]);
  assert.equal(sameTrack(tracks, { label: 'Other', language: 'fr' }), undefined);
  assert.equal(sameTrack([{ label: 'A', language: 'und' }], { label: 'B', language: 'und' }), undefined);
});

test('subtitles: a new link keeps the added ones, the next episode starts with its own', () => {
  const shown = [{ id: 2 }, { id: 'sub_os:1' }, { id: 'local_a' }];
  assert.deepEqual(subtitlesOf(shown, true, null), shown);
  assert.deepEqual(subtitlesOf(shown, true, [{ id: 3 }]).map((t) => t.id), [3, 'sub_os:1', 'local_a']);
  assert.deepEqual(subtitlesOf(shown, false, null), []);
  assert.deepEqual(subtitlesOf(shown, false, [{ id: 3 }]), [{ id: 3 }]);
});

test('how many entries lie under a page: tabs, titles and panels', () => {
  assert.equal(entriesUnder(null), 0);
  assert.equal(entriesUnder({ depth: 0, homeBase: 1 }), 0);
  assert.equal(entriesUnder({ depth: 2, under: 3 }), 3);
  assert.equal(entriesUnder({ depth: 0, under: 1, filterSheet: 2 }), 3);
});

test('a new version waits while a film is paused', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { installServiceWorkerUpdates } = await import('../src/utils/staleBuild.ts');
  const serviceWorker = Object.assign(new EventTarget(), { controller: {}, getRegistration: async () => undefined });
  Object.defineProperty(globalThis, 'navigator', { value: { serviceWorker }, configurable: true });
  let video = { paused: true, ended: false };
  const document = Object.assign(new EventTarget(), { activeElement: null, querySelector: () => video });
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true });
  installServiceWorkerUpdates();
  serviceWorker.dispatchEvent(new Event('controllerchange'));
  t.mock.timers.tick(60_000);
  assert.equal(page.location.reloads, 0);
  // Then a form is filled in: also when its field no longer has the focus.
  video = null;
  const field = { tagName: 'INPUT', value: 'half a na', isConnected: true };
  const typed = new Event('input');
  Object.defineProperty(typed, 'target', { value: field });
  document.dispatchEvent(typed);
  t.mock.timers.tick(30_000);
  field.value = '';
  document.activeElement = field;
  t.mock.timers.tick(30_000);
  assert.equal(page.location.reloads, 0);
  document.activeElement = null;
  t.mock.timers.tick(30_000);
  assert.equal(page.location.reloads, 1);
});

test('a screen fetched ahead is there in its first render, without the fallback', async () => {
  const { createElement, Suspense } = await import('react');
  const { renderToString } = await import('react-dom/server');
  const { lazyPart } = await import('../src/utils/lazyPart.ts');
  const draw = (Part) => renderToString(createElement(Suspense, { fallback: 'waiting' }, createElement(Part)));
  let loads = 0;
  const make = () => lazyPart(async () => { loads += 1; return { default: () => 'the screen' }; });
  assert.match(draw(make().Part), /waiting/);
  const warmed = make();
  loads = 0;
  await warmed.warm();
  await warmed.warm();
  assert.match(draw(warmed.Part), /the screen/);
  assert.equal(loads, 1);
});

/** staleBuild.ts anew (it reloads a page once), on a page with these videos. */
let copies = 0;
const freshStaleBuild = async (videos = []) => {
  const document = Object.assign(new EventTarget(), { hidden: false, activeElement: null, querySelector: () => videos[0] ?? null, querySelectorAll: () => videos });
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true });
  page.location.href = 'http://portalcast.test/#/';
  asked.length = 0;
  globalThis.sessionStorage?.clear(); // when it reloaded last
  copies += 1;
  return import(`../src/utils/staleBuild.ts?copy=${copies}`);
};
const online = (value) => Object.defineProperty(globalThis, 'navigator', { value: { onLine: value }, configurable: true });
const gone = async () => { throw new Error('Failed to fetch dynamically imported module: /assets/SearchView-old.js'); };
/** The next look at whether the server is there. */
const serverSays = async (status) => {
  await settle();
  const at = asked.findIndex((r) => r.method === 'HEAD');
  assert.notEqual(at, -1, 'the server was not asked');
  asked.splice(at, 1)[0].answer(null, status);
  await settle();
};

test('a screen whose file is gone loads the new build; one fetched ahead reloads nothing', async () => {
  online(true);
  const { lazyImport, fetchAhead } = await freshStaleBuild();
  const reloads = page.location.reloads;
  assert.equal(await fetchAhead(gone), undefined);
  assert.equal(page.location.reloads, reloads);
  void lazyImport(gone)();
  await serverSays(200);
  assert.equal(page.location.reloads, reloads + 1);
});

test('no reload while the network or the server is away: the file is asked for again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  online(false);
  const { lazyImport } = await freshStaleBuild();
  const reloads = page.location.reloads;
  let there = false;
  let tries = 0;
  const got = lazyImport(async () => { tries += 1; return there ? 'the screen' : gone(); })();
  await settle();
  assert.equal(asked.length, 0);
  online(true);
  t.mock.timers.tick(2000);
  await serverSays(503);
  assert.equal(tries, 2);
  assert.equal(page.location.reloads, reloads);
  there = true;
  t.mock.timers.tick(4000);
  assert.equal(await got, 'the screen');
  assert.equal(page.location.reloads, reloads);
});

test('the live connection of an older build: the page reloads by itself, not while the player is open', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  online(true);
  const videos = [{ paused: false, readyState: 4 }];
  const { askUntilThere } = await freshStaleBuild(videos);
  const reloads = page.location.reloads;
  void askUntilThere(gone, () => false);
  await serverSays(200);
  t.mock.timers.tick(2000);
  await serverSays(200);
  assert.equal(page.location.reloads, reloads);
  videos.pop();
  t.mock.timers.tick(30_000);
  await settle();
  assert.equal(page.location.reloads, reloads + 1);
});

test('back on the page: the same account keeps its object, a clock looks at the time again', async () => {
  await freshStaleBuild();
  const { keepIfSame, onPageReturn } = await import('../src/utils/pageReturn.ts');
  const had = { id: 1, preferences: { theme: 'minimal' } };
  assert.equal(keepIfSame(had, structuredClone(had)), had);
  const changed = { id: 1, preferences: { theme: 'classic' } };
  assert.equal(keepIfSame(had, changed), changed);
  assert.equal(keepIfSame(null, had), had);
  let looks = 0;
  const stop = onPageReturn(() => { looks += 1; });
  document.dispatchEvent(new Event('visibilitychange'));
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  stop();
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(looks, 1);
});

/** The player's tries (utils/streamTries.ts) with what they led to. */
const streamRetry = async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { createStreamRetry } = await import('../src/utils/streamTries.ts');
  const seen = [];
  const stream = { loaded: 0 };
  const retry = createStreamRetry({
    loaded: () => stream.loaded,
    waiting: () => {}, opened: () => {}, plays: () => {}, again: () => seen.push('again'), giveUp: (words) => seen.push(words), stalled: () => seen.push('stalled'),
  });
  return { retry, seen, stream, pass: (ms) => t.mock.timers.tick(ms) };
};

test('a stream that opens and stops each time is opened 7 times more in a minute, then it is said', async (t) => {
  const { retry, seen, pass } = await streamRetry(t);
  retry.begin(false);
  retry.playing();
  const start = Date.now();
  while (seen.at(-1) !== 'over' && seen.length < 100) {
    const pause = retry.failed('over');
    // hls.js and the video element can both tell of it: counted once.
    if (pause !== null) assert.equal(retry.failed('over'), undefined);
    pass(pause ?? 0);
  }
  assert.deepEqual(seen, [...Array(7).fill('again'), 'over']);
  assert.equal(Date.now() - start, 58_000);
});

test('a stream that sends nothing for 30 s has failed; one that plays or is paused has not', async (t) => {
  const { retry, seen, pass } = await streamRetry(t);
  retry.begin(false);
  pass(29_000);
  retry.playing();
  pass(60_000);
  retry.waits();
  retry.quiet();
  pass(60_000);
  assert.deepEqual(seen, []);
  retry.waits();
  pass(30_000);
  assert.deepEqual(seen, ['stalled']);
});

test('a slow stream of which something comes is left alone', async (t) => {
  const { retry, seen, stream, pass } = await streamRetry(t);
  retry.begin(false);
  for (let i = 0; i < 5; i += 1) {
    stream.loaded += 1;
    pass(30_000);
  }
  assert.deepEqual(seen, []);
  pass(30_000);
  assert.deepEqual(seen, ['stalled']);
});

test('while the picture plays on: soon again, never given up; then the usual pauses', async (t) => {
  const { retry, seen, pass } = await streamRetry(t);
  retry.begin(false);
  retry.playing();
  const go = { inPlace: () => {}, isHeld: true, status: 404 };
  const pauses = [];
  for (let i = 0; i < 20; i += 1) {
    const pause = retry.failed('over', go);
    pauses.push(pause);
    pass(pause);
    retry.plays();
  }
  assert.deepEqual(pauses, [0, 1000, ...Array(18).fill(2000)]);
  assert.equal(retry.failed('over', { ...go, isHeld: false }), 2000);
  assert.deepEqual(seen, []);
});

test('what cannot go on in place after all is opened anew', async (t) => {
  const { retry, seen, pass } = await streamRetry(t);
  retry.failed('over', { inPlace: () => seen.push('in place') });
  retry.failed('over');
  pass(0);
  assert.deepEqual(seen, ['again']);
});

test('a stream that goes on by itself is not replaced; one that goes on in place keeps its try', async (t) => {
  const { retry, seen, pass } = await streamRetry(t);
  retry.failed('over');
  pass(0);
  retry.failed('over');
  retry.plays(); // the old picture's last word
  retry.playing();
  pass(5_000);
  assert.deepEqual(seen, ['again']);
  retry.failed('over', { inPlace: () => seen.push('in place') });
  retry.plays();
  pass(2_000);
  assert.deepEqual(seen, ['again', 'in place']);
  retry.stop();
  pass(60_000);
  assert.equal(seen.length, 2);
});

test('a stream that only opens has not played: given up sooner; opened and paused for hours costs no try', async (t) => {
  const { retry, seen, pass } = await streamRetry(t);
  retry.begin(false);
  const pauses = [];
  while (pauses.at(-1) !== null && pauses.length < 20) {
    retry.opened(false);
    pauses.push(retry.failed('over'));
    pass(pauses.at(-1) ?? 0);
  }
  assert.deepEqual(pauses, [0, 1000, 2000, 5000, 10_000, null]);
  assert.equal(seen.at(-1), 'over');

  retry.begin(false);
  assert.equal(retry.failed('over'), 0);
  pass(0);
  retry.opened(true);
  pass(3 * 3_600_000);
  retry.playing();
  pass(5000);
  retry.plays();
  assert.equal(retry.failed('over'), 1000);
});

test('a channel that ends says pause first: it goes on playing, unless the viewer had paused it', async () => {
  const { createPlayState } = await import('../src/utils/playState.ts');
  const says = { started: true, paused: false, playing: true };
  const play = createPlayState(() => says);
  play.plays();
  Object.assign(says, { paused: true, playing: false });
  play.paused(false);
  play.replace(true);
  assert.equal(play.isPaused(), false);
  // The next player, not started yet, ends too; the viewer's choice meanwhile counts.
  says.started = false;
  play.replace(true);
  assert.equal(play.isPaused(), false);
  play.choose(true);
  play.replace();
  assert.equal(play.isPaused(), true);

  play.begin();
  says.started = true;
  play.plays();
  play.paused(true);
  play.replace(true);
  assert.equal(play.isPaused(), true);
});

test('a player that gave an error does not play, whatever vidstack says; the next one does', async () => {
  const { createPlayState, isMissingCodec } = await import('../src/utils/playState.ts');
  const play = createPlayState(() => ({ started: true, paused: false, playing: true }));
  play.plays();
  assert.equal(play.isPlaying(), true);
  play.fails();
  assert.equal(play.isPlaying(), false);
  play.replace();
  play.keep();
  assert.equal(play.isPlaying(), false);
  play.plays();
  assert.equal(play.isPlaying(), true);
  assert.ok(isMissingCodec('manifestIncompatibleCodecsError') && isMissingCodec('bufferIncompatibleCodecsError'));
  assert.ok(!isMissingCodec('bufferAppendError'));
});
