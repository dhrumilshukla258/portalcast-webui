// Rules the web app shares with the Android TV app: one JSON file of cases (the same file is in
// portalcast-tv-android app/src/test/resources/shared-cases), taken from what the Android code does.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseVariantLabel } from '../src/utils/variantLabels.ts';
import { scrubStepMs } from '../src/utils/scrubSpeed.ts';
import { inEpisodeOrder } from '../src/utils/episodeInfo.ts';
import { continueItemsOf } from '../src/utils/continueItems.ts';
import { findResumeEpisode } from '../src/utils/resumeEpisode.ts';
import { createProgressWriter } from '../src/utils/progressWriter.ts';
import {
  continueRowOf, continueRows, currentRows, episodeStates, findNextEpisode, finishedRows, isEnded, playingRows, pointedId, savedPosition,
} from '../src/utils/showProgress.ts';
import { filterLine } from '../src/utils/discoverFilterText.ts';
import { ratingLabel } from '../src/utils/titleFormat.ts';
import { createStreamTries } from '../src/utils/streamTries.ts';
import { seasonNumberOrNull } from '../src/utils/seasonNumber.ts';

const load = (file) => JSON.parse(readFileSync(new URL(`./shared-cases/${file}`, import.meta.url), 'utf8'));
const cases = (file) => load(file).cases;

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

test('a stream that stops is tried again as on the TV apps', () => {
  for (const c of cases('stream-tries.json')) {
    const tries = createStreamTries();
    c.steps.forEach((s, i) => {
      const name = `${c.name}, step ${i + 1}`;
      if (s.do === 'fails') assert.equal(tries.failed(s.atMs, s.status), s.pauseMs, name);
      else if (s.do === 'plays') tries.plays(s.atMs);
      else if (s.do === 'refused') assert.equal(tries.mayAskAnew(s.atMs), s.asksAnew, name);
      else if (s.do === 'again') tries.reset();
      else assert.fail(`unknown step ${s.do}`);
    });
  }
});

test('episodes show in the TV app order', () => {
  for (const c of cases('episode-order.json')) {
    const episodes = c.episodes.map((e) => ({ id: e.name, name: e.name, episode_num: e.episodeNum }));
    assert.deepEqual(inEpisodeOrder(episodes).map((e) => e.name), c.order, c.name);
  }
});

/** Time that passes only when a test lets it. */
class Time {
  now = Date.parse('2026-01-01T00:00:00Z');
  timers = [];

  wait(ms) {
    return new Promise((done) => this.timers.push({ at: this.now + ms, done }));
  }

  /** Everything that happens in the next `ms`. */
  async run(ms) {
    const end = this.now + ms;
    for (;;) {
      await new Promise((resolve) => setImmediate(resolve));
      const next = this.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.timers.splice(this.timers.indexOf(next), 1);
      this.now = Math.max(this.now, next.at);
      next.done();
    }
    this.now = Math.max(this.now, end);
  }
}

/** One viewer's stored rows and the app's steps on them, for finished-episode.json. */
class Viewer {
  constructor(file, show, { oldServer = false, clockAheadSec = {} } = {}) {
    this.oldServer = oldServer;
    this.clockAheadSec = clockAheadSec;
    this.file = file;
    this.show = show;
    this.stored = new Map();
    this.time = new Time();
    this.fail = {};
    this.hang = {};
    this.slow = false;
    this.devices = new Map();
    this.kept = new Map();
    this.episodes = show.seasons.flatMap((season) => season.episodes.map((e) => ({ ...e, seasonId: season.id })));
  }

  episode(key) {
    return this.episodes.find((e) => e.key === key);
  }

  /** {series}, {title}, {1x2.id}...; `names` adds {ep.*}, {next.*} and {season}. */
  fill(json, names = {}) {
    const all = { ...Object.fromEntries(this.episodes.map((e) => [e.key, e])), ...names };
    return JSON.parse(JSON.stringify(json).replace(/\{([\w]+)(?:\.(\w+))?\}/g, (whole, name, field) => {
      if (name === 'series') return this.show.id;
      if (name === 'title') return this.show.title;
      if (name === 'season') return names.ep.seasonId;
      return all[name]?.[field] ?? whole;
    }));
  }

  /** PUT /api/user/progress, marks kept as the server keeps them (viewer_writes.rs keep_marks). */
  put(row) {
    this.time.now += 1000;
    const after = JSON.parse(JSON.stringify(row));
    const before = this.stored.get(row.mediaId);
    if (before && !this.oldServer) {
      const { itemId, playbackFileId, type } = before.meta;
      const handedOver = type === 'series' && before.progress <= 2 && itemId === row.mediaId && !!playbackFileId && playbackFileId !== itemId;
      const mark = before.completed || before.meta.watched === true || handedOver;
      if (mark && !after.completed) after.meta.watched = true;
      if (mark && before.meta.episodeCardId && !after.meta.episodeCardId && itemId && after.meta.itemId === itemId) after.meta.episodeCardId = before.meta.episodeCardId;
      const also = before.meta.alsoWatched ?? [];
      if (also.length > 0) after.meta.alsoWatched = [...new Set([...also, ...(after.meta.alsoWatched ?? [])])];
    }
    this.stored.set(row.mediaId, { ...after, updatedAt: new Date(this.time.now).toISOString() });
  }

  rows() {
    return currentRows(Array.from(this.stored.values()));
  }

  listed(seasonId) {
    return this.show.seasons.find((s) => s.id === seasonId).episodes.map((e) => ({ id: e.id, name: e.name, series_number: 1 }));
  }

  /** What the step says of the network: a request that fails, or never answers. */
  async request(kind) {
    if (this.hang[kind] > 0) {
      this.hang[kind] -= 1;
      await this.time.wait(15_000);
      throw new Error('timed out');
    }
    if (this.fail[kind] === true) throw new Error('no answer');
    if (this.fail[kind] > 0) {
      this.fail[kind] -= 1;
      throw new Error('no answer');
    }
  }

  /** One app's writer, on this viewer's server. An app that quit does nothing any more. */
  writer(device = 'a') {
    if (!this.devices.has(device)) {
      const app = { quit: false };
      const alive = (job) => async (...args) => {
        const gone = () => new Promise(() => {});
        if (app.quit) return gone();
        const result = await job(...args);
        return app.quit ? gone() : result;
      };
      app.writer = createProgressWriter({
        read: alive(async () => {
          await this.request('get');
          return this.rows();
        }),
        stored: alive(async () => {
          await this.request('get');
          return Array.from(this.stored.values());
        }),
        write: alive(async (row) => {
          await this.request('put');
          if (this.fail.status) throw Object.assign(new Error('turned away'), { response: { status: this.fail.status } });
          if (this.slow) {
            this.slow = false;
            await this.time.wait(5);
          }
          this.put(row);
        }),
        remove: alive(async (id) => this.stored.delete(id)),
        seasons: alive(async () => {
          await this.request('lookup');
          return this.show.seasons.map((x) => ({ id: x.id, name: '', season_number: x.number }));
        }),
        page: alive(async (_series, season, page) => {
          await this.request('lookup');
          const all = this.listed(season);
          return { episodes: all.slice((page - 1) * 2, page * 2), total: all.length };
        }),
        kept: () => this.kept.get(device) ?? [],
        keep: (rows) => { if (!app.quit) this.kept.set(device, JSON.parse(JSON.stringify(rows))); },
        wait: alive((ms) => this.time.wait(ms)),
        now: () => this.time.now,
      });
      this.devices.set(device, app);
    }
    return this.devices.get(device).writer;
  }

  playing(e) {
    return { seriesId: this.show.id, fileId: e.file, episodeId: e.id, seasonId: e.seasonId, title: this.show.title, episodeTitle: e.name };
  }

  async step(s) {
    this.fail = { ...s.fail };
    this.hang = { ...s.hang };
    void this.run(s);
    await this.time.run(s.quits ? 10_000 : 60_000);
    if (s.quits) {
      const app = this.devices.get(s.device ?? 'a');
      app.writer.flush();
      await this.time.run(0);
      app.quit = true;
      this.devices.delete(s.device ?? 'a');
    }
    this.fail = {};
    this.hang = {};
  }

  /** Resolves once the app was told, not once it is stored. */
  async run(s) {
    const duration = this.file.durationSec;
    const e = s.episode && this.episode(s.episode);
    const writer = this.writer(s.device);
    const at = (duration * s.percent) / 100;
    const deviceTime = () => this.time.now + (this.clockAheadSec[s.device ?? 'a'] ?? 0) * 1000;
    const save = () => writer.save(e.file, at, (known) => playingRows(this.playing(e), at, duration, deviceTime(), known));
    if (s.do === 'watch') {
      writer.stop();
      await writer.start(e.file, s.chosen);
      save();
    } else if (s.do === 'on') {
      save();
    } else if (s.do === 'finish') {
      void writer.finish(e.file, (known) => finishedRows(this.playing(e), duration, deviceTime(), known), {
        seriesId: this.show.id, loaded: this.listed(e.seasonId).slice(0, 2), category: '*',
      });
    } else if (s.do === 'together') {
      this.slow = true;
      for (const x of s.steps) await this.run(x);
    } else if (s.do === 'lookUp') {
      void writer.lookUpNext(this.show.id);
    } else if (s.do === 'restart') {
      writer.resume();
    } else if (s.do === 'expired' || s.do === 'signOut') {
      // As endProgress (src/api/progress.ts).
      if (s.do === 'signOut') this.kept.delete(s.device ?? 'a');
      writer.forget();
    } else if (s.do === 'old') {
      this.fill(this.file.oldRows[s.rows], { ep: e, next: s.next && this.episode(s.next) }).forEach((r) => this.put(r));
    } else if (s.do === 'write') {
      this.fill(s.rows).forEach((r) => this.put(r));
    } else if (s.do === 'markWatched') {
      // The server's PUT /api/user/watched/<id> (portalcast-server rust/src/viewer_writes.rs mark_watched).
      const id = `series_${this.show.id}`;
      for (const r of Array.from(this.stored.values())) {
        const ids = r.meta.catalogId ? [r.meta.catalogId] : [`series_${r.mediaId}`];
        if (!r.completed && ids.includes(id)) this.put({ ...r, completed: true });
      }
      this.put({ mediaId: `watched:${id}`, progress: 0, completed: true, meta: { catalogId: id, type: 'series', title: this.show.title, markedWatched: true } });
    } else if (s.do === 'notWatched') {
      // DELETE /api/user/watched/<id> (mark_not_watched).
      const id = `series_${this.show.id}`;
      this.stored.delete(`watched:${id}`);
      for (const r of Array.from(this.stored.values())) {
        const ids = r.meta.catalogId ? [r.meta.catalogId] : [`series_${r.mediaId}`];
        if (ids.includes(id) || (r.meta.type === 'series' && r.meta.mediaId === this.show.id)) this.stored.delete(r.mediaId);
      }
    } else if (s.do === 'remove') {
      const card = continueItemsOf(this.rows())[0];
      void writer.removeCard(card.cw_row_id);
    } else {
      assert.fail(`unknown step ${s.do}`);
    }
  }
}

test('a finished episode keeps its mark and the show goes on with the next one, as on the TV app', async () => {
  const file = load('finished-episode.json');
  for (const c of file.cases) {
    for (const show of file.shows.filter((x) => (c.shows ? c.shows.includes(x.id) : !x.only))) {
      const name = `${c.name} (${show.title})`;
      const viewer = new Viewer(file, show, c);
      for (const s of c.steps) await viewer.step(s);
      const rows = viewer.rows();

      const cards = continueItemsOf(rows);
      assert.deepEqual(
        cards.map((card) => [card.id, card.resumeTime]),
        c.cards.map((want) => {
          const e = want.episode && viewer.episode(want.episode);
          return [want.movie ?? want.other ?? (want.atSec > 0 ? e.file : e.id), want.atSec];
        }),
        `cards: ${name}`,
      );
      cards.forEach((card, i) => {
        const want = c.cards[i];
        if (!want.episode) return;
        assert.equal(card.series_id, show.id, `the card's show: ${name}`);
        assert.equal(card.cw_not_started, want.atSec === 0, `not started: ${name}`);
        assert.equal(card.cw_ended, !!want.ended, `next one to be looked up: ${name}`);
        // A next episode is played from its file's own row.
        if (want.atSec === 0) assert.equal(savedPosition(rows, viewer.episode(want.episode).file), want.playsAtSec ?? 0, `plays at: ${name}`);
      });
      for (const [key, sec] of Object.entries(c.positions ?? {})) {
        assert.equal(savedPosition(rows, viewer.episode(key).file), sec, `position of ${key}: ${name}`);
      }
      assert.equal(continueRows(rows).length, cards.length, name);

      const states = episodeStates(rows);
      const watched = viewer.episodes.filter((e) => states.get(c.byFile ? e.file : e.id)?.watched).map((e) => e.key);
      assert.deepEqual(watched.sort(), [...c.watched].sort(), `watched: ${name}`);

      const all = viewer.episodes.map((e) => ({ id: e.id, name: e.name }));
      const row = continueRowOf(rows, show.id);
      const offered = row && !isEnded(row) ? findResumeEpisode(row, all) : null;
      assert.equal(offered?.id ?? null, c.offered ? viewer.episode(c.offered).id : null, `offered: ${name}`);

      if (c.rows) {
        const stored = Array.from(viewer.stored.values()).map((r) => [r.mediaId, r.completed, pointedId(r)]);
        assert.deepEqual(stored.sort(), viewer.fill(c.rows).sort(), `rows: ${name}`);
      }
    }
  }
});

test('the line above filtered titles names everything that is set', () => {
  for (const c of cases('filter-line.json')) {
    const genre = [...(c.genres ?? []), ...(c.notGenres ?? []).map((g) => `-${g}`)];
    const filters = { genre, language: c.language, country: c.country, network: c.channel, theme: c.mood, imdb: c.imdb };
    assert.equal(filterLine(filters, c.total ?? undefined), c.line);
  }
});

test('a rating reads as the TV app reads it', () => {
  for (const c of cases('rating-label.json')) {
    assert.equal(ratingLabel(c.value), c.label, JSON.stringify(c.value));
  }
});

test('a season number is the real one or none', () => {
  for (const c of cases('season-number.json')) {
    const season = { name: c.name, season_number: c.seasonNumber ?? undefined, number: c.number ?? undefined };
    assert.equal(seasonNumberOrNull(season), c.result, c.name);
  }
});

test('the next episode in a long season is found within the request limit, or not told', async () => {
  const { longSeason } = load('finished-episode.json');
  for (const c of longSeason.cases) {
    const name = JSON.stringify(c);
    const all = Array.from({ length: longSeason.episodes }, (_, i) => ({ id: `e${i + 1}`, name: `Episode ${i + 1}. Day ${i + 1}` }));
    if (c.order === 'newest') all.reverse();
    let requests = 0;
    const next = await findNextEpisode({
      episodeId: `e${c.finished}`,
      seasonId: 'long',
      loaded: [],
      watched: (id) => c.watched.includes(Number(id.slice(1))),
      seasons: async () => {
        requests += 1;
        return [{ id: 'long', name: 'Season 1' }];
      },
      page: async (_season, page) => {
        requests += 1;
        return { episodes: all.slice((page - 1) * longSeason.pageSize, page * longSeason.pageSize), total: all.length };
      },
    });
    const want = c.next === 'unknown' ? undefined : c.next === null ? null : `e${c.next}`;
    assert.equal(next ? next.episode.id : next, want, name);
    assert.ok(requests <= longSeason.maxRequests, `${requests} requests: ${name}`);
  }
});
