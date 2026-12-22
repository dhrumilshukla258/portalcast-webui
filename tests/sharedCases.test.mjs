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
  continueRowOf, continueRows, currentRows, episodeStates, findNextEpisode, isEnded, pointedId, savedPosition,
} from '../src/utils/showProgress.ts';
import { ratingLabel } from '../src/utils/titleFormat.ts';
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

test('episodes show in the TV app order', () => {
  for (const c of cases('episode-order.json')) {
    const episodes = c.episodes.map((e) => ({ id: e.name, name: e.name, episode_num: e.episodeNum }));
    assert.deepEqual(inEpisodeOrder(episodes).map((e) => e.name), c.order, c.name);
  }
});

/** One viewer's stored rows and the app's steps on them, for finished-episode.json. */
class Viewer {
  constructor(file, show) {
    this.file = file;
    this.show = show;
    this.stored = new Map();
    this.clock = Date.parse('2026-01-01T00:00:00Z');
    this.fail = {};
    this.slow = false;
    this.devices = new Map();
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

  /** PUT /api/user/progress. */
  put(row) {
    this.clock += 60_000;
    this.stored.set(row.mediaId, { ...JSON.parse(JSON.stringify(row)), updatedAt: new Date(this.clock).toISOString() });
  }

  rows() {
    return currentRows(Array.from(this.stored.values()));
  }

  listed(seasonId) {
    return this.show.seasons.find((s) => s.id === seasonId).episodes.map((e) => ({ id: e.id, name: e.name, series_number: 1 }));
  }

  /** One app's writer, on this viewer's server. */
  writer(device = 'a') {
    if (!this.devices.has(device)) {
      const lists = async (list) => {
        if (this.fail.lookup) throw new Error('no list');
        return list();
      };
      this.devices.set(device, createProgressWriter({
        read: async () => {
          if (this.fail.get > 0) {
            this.fail.get -= 1;
            throw new Error('no rows');
          }
          return this.rows();
        },
        stored: async () => Array.from(this.stored.values()),
        write: async (row) => {
          if (this.fail.put > 0) {
            this.fail.put -= 1;
            throw new Error('not stored');
          }
          if (this.slow) {
            this.slow = false;
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
          this.put(row);
        },
        remove: async (id) => this.stored.delete(id),
        seasons: () => lists(() => this.show.seasons.map((x) => ({ id: x.id, name: '', season_number: x.number }))),
        page: (_series, season, page) => lists(() => {
          const all = this.listed(season);
          return { episodes: all.slice((page - 1) * 2, page * 2), total: all.length };
        }),
        wait: async () => {},
        now: () => this.clock,
      }));
    }
    return this.devices.get(device);
  }

  playing(e) {
    return { seriesId: this.show.id, fileId: e.file, episodeId: e.id, seasonId: e.seasonId, title: this.show.title, episodeTitle: e.name };
  }

  async step(s) {
    if (s.fail) this.fail = { ...s.fail };
    await this.run(s);
    if (s.fail) this.fail = {};
  }

  async run(s) {
    const duration = this.file.durationSec;
    const e = s.episode && this.episode(s.episode);
    if (s.do === 'watch') {
      await this.writer(s.device).save(this.playing(e), (duration * s.percent) / 100, duration);
    } else if (s.do === 'finish') {
      await this.writer(s.device).finish(this.playing(e), duration, this.listed(e.seasonId).slice(0, 2));
    } else if (s.do === 'together') {
      this.slow = true;
      await Promise.all(s.steps.map((x) => this.run(x)));
    } else if (s.do === 'lookUp') {
      await this.writer().lookUpNext(this.show.id);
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
    } else if (s.do === 'remove') {
      const card = continueItemsOf(this.rows())[0];
      await this.writer().removeCard(card.cw_row_id);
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
      const viewer = new Viewer(file, show);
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
