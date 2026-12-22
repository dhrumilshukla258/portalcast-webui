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
import {
  continueRowOf, continueRows, currentRows, episodeStates, findNextEpisode, finishedFileRow, playingRows, pointedId, rowsToRemove, showRowAfter,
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

  playing(e) {
    return {
      seriesId: this.show.id, fileId: e.file, episodeId: e.id, seasonId: e.seasonId, title: this.show.title, episodeTitle: e.name,
      watched: episodeStates(this.rows()).get(e.file)?.watched,
    };
  }

  async step(s) {
    const duration = this.file.durationSec;
    const e = s.episode && this.episode(s.episode);
    if (s.do === 'watch') {
      playingRows(this.playing(e), (duration * s.percent) / 100, duration, this.clock).forEach((r) => this.put(r));
    } else if (s.do === 'finish') {
      const ep = this.playing(e);
      const states = episodeStates(this.rows());
      this.put(finishedFileRow(ep, duration, this.clock));
      const next = await findNextEpisode({
        episodeId: e.id,
        seasonId: e.seasonId,
        loaded: this.listed(e.seasonId).slice(0, 2),
        watched: (id) => !!states.get(id)?.watched,
        seasons: async () => this.show.seasons.map((x) => ({ id: x.id, name: '', season_number: x.number })),
        episodes: async (id) => this.listed(id),
      });
      this.put(showRowAfter(ep, duration, next, this.clock));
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
      rowsToRemove(Array.from(this.stored.values()), card.cw_row_id).forEach((id) => this.stored.delete(id));
    } else {
      assert.fail(`unknown step ${s.do}`);
    }
  }
}

test('a finished episode keeps its mark and the show goes on with the next one, as on the TV app', async () => {
  const file = load('finished-episode.json');
  for (const c of file.cases) {
    for (const show of file.shows) {
      const name = `${c.name} (${show.title})`;
      const viewer = new Viewer(file, show);
      for (const s of c.steps) await viewer.step(s);
      const rows = viewer.rows();

      const cards = continueItemsOf(rows);
      assert.deepEqual(
        cards.map((card) => [card.id, card.resumeTime]),
        c.cards.map((want) => {
          const e = want.episode && viewer.episode(want.episode);
          return [want.movie ?? (want.atSec > 0 ? e.file : e.id), want.atSec];
        }),
        `cards: ${name}`,
      );
      for (const card of cards.filter((x) => x.is_episode)) {
        assert.equal(card.series_id, show.id, `the card's show: ${name}`);
        assert.equal(card.cw_not_started, card.resumeTime === 0, `not started: ${name}`);
      }
      assert.equal(continueRows(rows).length, cards.length, name);

      const states = episodeStates(rows);
      const watched = viewer.episodes.filter((e) => states.get(c.byFile ? e.file : e.id)?.watched).map((e) => e.key);
      assert.deepEqual(watched.sort(), [...c.watched].sort(), `watched: ${name}`);

      const all = viewer.episodes.map((e) => ({ id: e.id, name: e.name }));
      const offered = findResumeEpisode(continueRowOf(rows, show.id), all);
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
