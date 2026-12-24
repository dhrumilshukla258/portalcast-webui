// Invented data for the screen test (scripts/screens/check.mjs): what a server would answer, with
// made-up titles, people and places only. `route()` answers one request or returns null (unknown:
// the test fails and names it). Shapes follow src/api/endpoints/*.ts and src/api/types/*.ts.

export const ORIGIN = 'http://portalcast.test';
export const DEVICE_CODE = 'WXYZ-2468';

const NOW_S = () => Math.floor(Date.now() / 1000);
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
// A token that looks like a JWT to api/tokenRefresh.ts (it only reads userId).
export const FAKE_TOKEN = `${b64url({ alg: 'none' })}.${b64url({ userId: 1 })}.x`;
// The token a refresh hands out (same viewer, another signature).
export const FAKE_TOKEN_2 = `${b64url({ alg: 'none' })}.${b64url({ userId: 1 })}.y`;

export const USER = {
  id: 1,
  email: 'viewer@example.test',
  name: 'Sample Viewer',
  role: 'admin',
  preferences: { volume: 0.4, muted: false },
};

const MOVIES = [
  ['101', 'Harbour Lights', 'Drama', '2021', '7.8'],
  ['102', 'Copper Canyon', 'Western', '2019', '6.9'],
  ['103', 'Night Ferry', 'Thriller', '2022', '7.2'],
  ['104', 'The Paper Orchard', 'Comedy', '2018', '6.4'],
  ['105', 'Quiet Meridian', 'Sci-Fi', '2023', '8.1'],
  ['106', 'Lantern Street', 'Romance', '2020', '7.0'],
  ['107', 'Salt and Signal', 'Drama', '2017', '6.6'],
  ['108', 'Velvet Harvest', 'Comedy', '2022', '7.4'],
  ['109', 'Ninth Bridge', 'Thriller', '2024', '7.9'],
  ['110', 'Glass Meadow', 'Drama', '2016', '6.2'],
];
const SERIES = [
  ['201', 'The Long Tide', 'Drama', '2022', '8.2'],
  ['202', 'Signal Hill', 'Mystery', '2021', '7.5'],
  ['203', 'Orchard Lane', 'Comedy', '2020', '7.1'],
  ['204', 'Northern Relay', 'Sci-Fi', '2023', '8.0'],
  ['205', 'Tin Roof Stories', 'Drama', '2019', '6.8'],
  ['206', 'Marble Court', 'Crime', '2024', '7.7'],
];

const DESCRIPTION = (title) =>
  `${title} is an invented story about a lighthouse-keeper, a quiet town and a letter that arrives a year late.`;

/** A Discover card (what /v2/home, /v2/discover/* and /user/list return). */
const card = (type, [id, title, genre, year, rating]) => ({
  id: `${type}_${id}`,
  type,
  category: type === 'movie' ? '1' : '2',
  title,
  name: title,
  clean_name: title,
  title_key: title.toLowerCase(),
  screenshot_uri: `/p/${id}.svg`,
  backdrop_path: `/b/${id}.svg`,
  backdrop_hd_path: `/b/${id}.svg`,
  year,
  rating_best: rating,
  rating_source: 'IMDb',
  rating_imdb: rating,
  description: DESCRIPTION(title),
  genres_str: genre,
  director: 'Ana Example',
  actors: 'Sam Sample, Kim Placeholder',
  country: 'Nowhere',
});
/** A catalog list entry (what /v2/movies and /v2/series list, e.g. in Search). */
const listed = (type, row) => {
  const c = card(type, row);
  return { ...c, id: row[0], is_series: type === 'series' ? 1 : 0, category_id: c.category, category: undefined };
};

const PROFILE_TITLES = ['Second Shore', 'Third Harbour', 'Fourth Pier'];
const PROFILE_CARDS = PROFILE_TITLES.map((title, i) => card('movie', [`30${i + 1}`, title, 'Drama', '2023', '7.3']));
const MOVIE_CARDS = MOVIES.map((r) => card('movie', r));
const SERIES_CARDS = SERIES.map((r) => card('series', r));
const ALL_CARDS = [...MOVIE_CARDS, ...SERIES_CARDS];
const byType = (type) => (type === 'movie' ? MOVIE_CARDS : type === 'series' ? SERIES_CARDS : ALL_CARDS);

const CHANNEL_NAMES = ['Demo One', 'Demo News', 'Demo Sport', 'Demo Kids', 'Demo Music', 'Demo Cinema'];
/** A channel's link token: the first server's `demoN`; after the k-th restart `gKcN` (the old ones die). */
const linkToken = (gen, n) => (gen === 0 ? `demo${n}` : `g${gen}c${n}`);
const channelsOf = (gen) => CHANNEL_NAMES.map((name, i) => ({
  id: `c${i + 1}`,
  name,
  number: i + 1,
  tv_genre_id: i % 2 ? 'g2' : 'g1',
  cmd: `/live.m3u8?t=${linkToken(gen, i + 1)}`,
  logo: '',
}));
const CHANNELS = channelsOf(0);
/** The first season of Marble Court. */
const LONG_SEASON = '206_s1';
const GROUPS = [{ id: 'g1', title: 'General' }, { id: 'g2', title: 'Sports and news' }];

/**
 * The state of the invented server, one per page (`ctx.srv`): what a restart or an expiry changes.
 * gen: restarts so far (links of older ones answer 401); validToken: when set, only that access token
 * is taken (others get 401 until a refresh); versioned: answers carry the catalog version the app
 * watches (X-Catalog-Version: <start>.<n>, with a Date). The test reads the logs.
 * linkDown: that many film links answer 503 first (a proxy whose server is away); profile: the provider
 * profile (each has a title of its own on Home); homeDown: Home answers 503; *Delay: that answer takes so long;
 * liveGone: channels answer 404; files: the app's own files asked for; goneFile(path): that one answers 404; slowFile (a pattern) waits for slowUntil.
 */
export const serverOf = (ctx) => (ctx.srv ||= {
  gen: 0, versioned: false, validToken: null, limitMedia: false, channelDelay: 0,
  live: [], proxy: [], movieLinks: 0, channelAsks: 0, refreshes: 0, progress: [],
  guideDown: false, guideEmpty: false, sockets: 0, linkDown: 0, linkDelay: 0, profile: 0, homeDown: false, homeAsks: 0, profileDelay: 0, profileAsks: 0, saveDelay: 0, saved: [], longPages: 0,
  liveGone: false, files: [], goneFile: null, slowFile: null, slowUntil: null,
});
export const restartServer = (ctx) => { serverOf(ctx).gen += 1; };

const json = (body, status = 200, headers) => ({ status, type: 'application/json', body: JSON.stringify(body), headers });
const text = (body, status = 200) => ({ status, type: 'text/plain; charset=UTF-8', body });
const page = (data, query, total = data.length) => ({ data, page: Number(query.page) || 1, total_items: total });

// ---- Pictures and media -------------------------------------------------------------------
const hue = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const svg = (id) => ({
  status: 200,
  type: 'image/svg+xml',
  body: `<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513" viewBox="0 0 342 513"><rect width="342" height="513" fill="hsl(${hue(id)},45%,28%)"/><circle cx="171" cy="200" r="70" fill="hsl(${hue(id)},50%,45%)"/></svg>`,
});

const FIRST_CHUNK = 44 + 8000 * 30; // header and 30 seconds (a demuxer reads well past the header before it plays)
let wav = null;
/** A minute of silence (8 kHz, 8 bit, mono): the player has something to play, without a video codec. */
const silence = () => {
  if (wav) return wav;
  const rate = 8000, seconds = 60, n = rate * seconds;
  const b = Buffer.alloc(44 + n, 0x80);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28);
  b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  return (wav = b);
};

// ---- The API ------------------------------------------------------------------------------
function api(method, p, q, body, ctx) {
  const get = method === 'GET';
  const S = serverOf(ctx);
  // Auth
  if (get && p === '/auth/google/client-id') return json({ clientId: null });
  if (get && p === '/auth/jellyfin/enabled') return json({ enabled: false });
  if (get && p === '/media/info') return json({ subtitles: [] });
  if (get && p === '/v2/health/iptv') return json({ iptv: 'online' });
  if (get && p === '/auth/setup/status') return json({ needsSetup: false, minPasswordLength: 8 });
  if (method === 'POST' && p === '/auth/refresh') { S.refreshes += 1; return json({ accessToken: FAKE_TOKEN_2, refreshToken: FAKE_TOKEN_2 }); }
  if (method === 'POST' && p === '/auth/login') return json({ accessToken: FAKE_TOKEN, refreshToken: FAKE_TOKEN, user: USER });
  if (method === 'POST' && p === '/auth/device/code') return json({ deviceCode: 'dev-demo', userCode: DEVICE_CODE, verificationUrl: `${ORIGIN}/#/verify`, expiresIn: 600 });
  if (method === 'POST' && p === '/auth/device/poll') return json({ status: 'pending' });
  // The viewer
  if (method === 'POST' && p === '/auth/logout') return json({ success: true });
  if (get && p === '/user/profile') { S.profileAsks += 1; return { ...json(USER), delayMs: S.profileDelay }; }
  if (method === 'PUT' && p === '/user/preferences') { S.saved.push(body || {}); return { ...json({ success: true, preferences: { ...USER.preferences, ...(body || {}) } }), delayMs: S.saveDelay }; }
  if (get && p === '/user/progress') return json(S.progress);
  if (method === 'PUT' && p === '/user/progress' && body && body.mediaId) {
    const row = { userId: 1, mediaId: String(body.mediaId), progress: body.progress, completed: !!body.completed, meta: body.meta || {}, updatedAt: new Date().toISOString() };
    const at = S.progress.findIndex((r) => r.mediaId === row.mediaId);
    if (at >= 0) S.progress[at] = row; else S.progress.push(row);
    return json({ success: true });
  }
  if (method === 'PUT' && p === '/user/progress') return json({ success: true });
  if (get && p === '/user/list') return json({ data: [MOVIE_CARDS[1], SERIES_CARDS[1]] });
  if (get && p === '/user/list/ids') return json({ ids: [MOVIE_CARDS[1].id, SERIES_CARDS[1].id] });
  if (get && p === '/user/hidden') return json({ ids: [] });
  if (get && p === '/user/hidden/cards') return json({ data: [] });
  if (get && p === '/user/watched') return json({ data: [] });
  if (get && p === '/user/opensubtitles') return json({ linked: false });
  // Provider and guide
  if (get && p === '/v2/provider-key') return json({ providerKey: `demo_portal${S.profile || ''}` });
  if (get && p === '/v2/expiry') return json({ success: true, expiry: null });
  if (get && p === '/v2/groups') return json(GROUPS);
  if (get && p === '/v2/channels') { S.channelAsks += 1; return { ...json(channelsOf(S.gen)), delayMs: S.channelDelay }; }
  if (get && p === '/v2/movie-groups') return json([{ id: '1', title: 'Drama' }, { id: '3', title: 'Comedy' }]);
  if (get && p === '/v2/series-groups') return json([{ id: '2', title: 'Drama' }, { id: '4', title: 'Mystery' }]);
  if (get && p === '/v2/epg/window') {
    if (S.guideDown) return { ...text('away', 503), expected: true };
    const now = NOW_S();
    const hour = 3600, start = now - (now % hour);
    const data = {};
    channelsOf(0).forEach((c, i) => {
      data[c.id] = [
        { start_timestamp: String(now - 1800), stop_timestamp: String(now + 1800), name: `Evening Bulletin ${i + 1}`, description: 'An invented programme.' },
        { start_timestamp: String(now + 1800), stop_timestamp: String(now + 5400), name: `Late Edition ${i + 1}`, description: 'Another invented programme.' },
      ];
    });
    return json({ timestamp: new Date().toISOString(), windowStart: start, windowEnd: start + 6 * hour, data: S.guideEmpty ? {} : data }, 200, { etag: '"demo-epg"' });
  }
  if (method === 'POST' && p === '/v2/media-info') return json({ ok: true });
  // Movies and series (catalog)
  if (get && (p === '/v2/movies' || p === '/v2/series')) {
    const isSeries = p === '/v2/series';
    const rows = isSeries ? SERIES : MOVIES;
    const type = isSeries ? 'series' : 'movie';
    if (q.episodeId) return json(page([{ id: `ef${q.episodeId}`, name: 'Episode file (1080p)', cmd: 'sealed:demo-episode', category_id: '2' }], q));
    if (q.movieId && q.seasonId) {
      const season = String(q.seasonId).slice(-1);
      if (String(q.seasonId) === LONG_SEASON) { // 40 episodes, 2 on a page: too many pages to load whole
        const n = Number(q.page) || 1;
        if (n > 1) S.longPages += 1;
        const two = [2 * n - 1, 2 * n].map((e) => ({ id: `long${e}`, name: `Episode ${e}. Chapter ${e}`, is_episode: 1, episode_num: e, series_number: e, series_id: String(q.movieId), season_id: LONG_SEASON, category_id: '2' }));
        return { ...json({ data: two, page: n, total_items: '40' }), delayMs: n > 1 ? 1200 : 0 };
      }
      const eps = [['Low Tide', 1], ['Salt Wind', 2], ['The Letter', 3], ['Slack Water', 4]].map(([name, n]) => ({
        id: `e${q.movieId}${season}${n}`, name: `Episode ${n}. ${name}`, is_episode: 1, episode_num: n, series_number: Number(season),
        series_id: String(q.movieId), season_id: String(q.seasonId), screenshot_uri: `/p/${q.movieId}.svg`, description: `Invented episode ${n}.`, category_id: '2',
      }));
      return json({ data: eps, page: 1, total_items: String(eps.length) });
    }
    if (q.movieId && isSeries) {
      const seasons = [1, 2].map((n) => ({
        id: `${q.movieId}_s${n}`, name: `Season ${n}`, is_season: true, season_number: n, series_id: String(q.movieId),
        screenshot_uri: `/p/${q.movieId}.svg`, category_id: '2',
      }));
      return json(page(seasons, q));
    }
    if (q.movieId) {
      const row = rows.find((r) => r[0] === String(q.movieId)) || rows[0];
      return json(page([{ id: `f${row[0]}`, name: `${row[1]} (1080p)`, cmd: 'sealed:demo-movie', category_id: '1', is_playable_movie: true, screenshot_uri: `/p/${row[0]}.svg` }], q));
    }
    const needle = String(q.search || '').toLowerCase();
    const list = rows.filter((r) => !needle || r[1].toLowerCase().includes(needle)).map((r) => listed(type, r));
    return json(page(list, q));
  }
  if (get && p === '/v2/movie-link') {
    if (S.linkDown > 0) { S.linkDown -= 1; return { ...text('away', 503), expected: true }; }
    S.movieLinks += 1;
    return { ...json({ cmd: `/api/proxy?t=${S.movieLinks === 1 ? 'demo-media' : `demo-media-${S.movieLinks}`}` }), delayMs: S.linkDelay };
  }
  if (get && p === '/v2/channel-link') return json({ cmd: '/live.m3u8?t=demo' });
  // Discover
  if (get && p === '/v2/home') {
    S.homeAsks += 1;
    if (S.homeDown) return { ...text('away', 503), expected: true };
    const type = q.type === 'movie' || q.type === 'series' ? q.type : undefined;
    return json({
      rows: [
        { key: 'popular', kind: 'popular', title: 'Popular this week', data: byType(type).slice(0, 8) },
        { key: 'picks', kind: 'picks', title: 'Picked for you', data: [...(S.profile ? [PROFILE_CARDS[S.profile - 1]] : []), ...byType(type).slice().reverse()].slice(0, 8) },
      ],
      genreOrder: ['Drama', 'Comedy'],
    });
  }
  if (get && p === '/v2/discover/facets') {
    return json({
      genres: [{ value: 'Drama', count: 5 }, { value: 'Comedy', count: 3 }, { value: 'Thriller', count: 2 }],
      countries: [{ value: 'Nowhere', count: 16 }],
      themes: [{ value: 'Cosy', count: 4 }],
      languages: [{ value: 'English', count: 16 }],
      networks: [{ value: 'Demo One', count: 3 }],
      imdbRatings: [{ value: '7', count: 9 }, { value: '8', count: 3 }],
    });
  }
  if (get && p === '/v2/discover/rows') {
    const genres = String(q.genres || '').split(',').filter(Boolean);
    return json({ rows: genres.map((genre) => ({ genre, data: byType(q.type).slice(0, 8), total_items: 8 })) });
  }
  if (get && p === '/v2/discover/browse') {
    const list = byType(q.type);
    return json(page(list, q));
  }
  if (get && p === '/v2/discover/recommendations') return json({ data: byType(q.type).slice(0, 8), basedOnTitle: 'Harbour Lights' });
  if (get && p === '/v2/discover/variants') return json({ variants: [] });
  if (get && p === '/v2/discover/similar') return json({ data: [] });
  if (get && p === '/v2/discover/details') {
    return json({
      tagline: 'A letter, late.', ageRating: 'PG', runtime: 104, studios: 'Example Pictures', collection: null, originalTitle: null,
      premiered: '2021-05-01', writers: 'Ana Example', logo: null,
      cast: [{ name: 'Sam Sample', role: 'Keeper', photo: null, id: null }],
      directors: [{ name: 'Ana Example', role: null, photo: null, id: null }], creators: [],
    });
  }
  if (get && p === '/v2/search/people') return json({ people: [], featured: null, ready: true });
  if (get && p === '/v2/people') return json({ data: [], page: 1, total_items: 0 });
  // Sports
  if (get && p === '/v2/sports/leagues') return json({ leagues: [{ id: 'l1', name: 'Sample League', sport: 'Football' }], chosen: ['l1'], defaults: ['l1'], max: 3 });
  if (get && p === '/v2/sports') {
    return json({
      source: { name: 'Sample Events', url: 'https://example.test' }, updatedAt: Date.now(), loading: false, guide: true,
      leagues: [{ id: 'l1', name: 'Sample League', sport: 'Football', url: 'https://example.test/l1' }],
      games: [{
        id: 'game1', league: 'l1', competition: 'Sample League', sport: 'Football', date: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
        start: Date.now() + 3600000, title: 'Harbour FC v Ridge United', home: 'Harbour FC', away: 'Ridge United', venue: 'Example Park',
        status: 'scheduled', broadcast: ['Demo Sport'], url: 'https://example.test/game1', live: false,
        channels: [{ channelId: 'c3', programme: 'Football Night' }],
      }],
    });
  }
  // Admin
  if (get && p === '/admin/overview') {
    return json({
      health: { iptv: 'online', iptvSince: new Date().toISOString(), uptimeSeconds: 93784, memoryMb: 212 },
      needs: {
        pendingUsers: 0, brokenStreams: 0, securityAlerts: 0, unmatchedLocal: 0, missingLocal: 0, failedJobs: [], iptvOffline: false,
        // Two matters for the owner, and the same two as the parts of the server say them.
        ...(ctx.ownerIsNeeded ? {
          notices: [
            { id: 'account', what: 'The provider does not accept this account', toDo: 'Ask the provider whether it is still valid.', since: '2026-12-20T10:00:00.000Z' },
            { id: 'backup', what: 'The nightly backup fails: not enough room', toDo: 'Make room in the backup folder.', since: '2026-12-21T10:00:00.000Z' },
          ],
          iptvOffline: true,
          providerNotes: ['Signing in to the provider waits 8 minutes: it refused the account', 'The provider wants fewer requests: background work pauses 2 minutes'],
          failedJobs: [{ name: 'backup', label: 'Back up the database', error: 'not enough room' }, { name: 'sample-job', label: 'Sample job', error: 'it broke off' }],
        } : {}),
      },
      watching: [{ user: 'Sample Viewer', title: 'Harbour Lights', kind: 'movie', category: 'Drama', startedAt: Date.now() - 600000 }],
      runningJobs: [],
      today: { activeUsers: 1, connectedDevices: 2, portalRequests: 120, portalErrors: 0, portalSince: new Date().toISOString(), outboundLastHour: 45 },
    });
  }
  if (get && p === '/admin/setup-guide') {
    return json({ dismissed: true, steps: { admin: true, provider: true, jellyfin: false, jellyfinSignIn: false, libraries: false, tmdb: true, subtitles: false, users: true } });
  }
  if (get && p === '/admin/settings') {
    return json({
      settings: [{
        key: 'sample.setting', group: 'General', label: 'Sample setting label', help: 'Invented help text.', type: 'string', env: null, secret: false,
        apply: 'live', envWins: false, min: null, max: null, options: null, source: 'default', value: 'demo', isSet: false,
      }],
      fixed: [],
    });
  }
  if (get && p === '/admin/libraries') return json({ scanning: false, roots: [], items: [] }); // the first page of Content
  if (get && p === '/admin/genres') return json([{ id: '9', title: 'Sample Channels', display_name: null, hidden: false, sort_order: null, count: 1 }]);
  if (p.startsWith('/admin/items')) {
    if (!get) return json({ success: true });
    return json([{ id: 'c1', name: 'Demo One', original_category_id: '9', display_name: null, hidden: false, target_category_id: null, sort_order: null, ...(ctx.guideOfC1 ? { guide: 'channel' } : {}) }]);
  }
  if (get && p === '/admin/channel-guides') return json({ items: [{ id: 'c2', name: 'Demo Two', group: 'Sample Channels' }], more: false });
  if (p.startsWith('/admin/channel-guides/')) {
    if (!get) {
      ctx.guideOfC1 = (body || {}).channel === 'c2';
      return json({ success: true });
    }
    const start = Math.floor(Date.now() / 1000) - 600;
    const programmes = p.endsWith('/c2') ? [{ name: 'Evening Bulletin', start, stop: start + 3600 }, { name: 'A quiet film', start: start + 3600, stop: start + 9000 }] : [];
    return json({ id: p.split('/').pop(), name: 'Demo', guide: 'own', channel: null, programmes });
  }
  if (get && p === '/admin/jobs') {
    return json({ items: [{ name: 'sample-job', label: 'Sample job', schedule: 'every night', running: false, queued: false, lastStart: null, lastEnd: null, lastResult: null, lastError: null, nextDue: new Date(Date.now() + 3600000).toISOString() }] });
  }
  return null;
}

/**
 * Answers one request. `ctx` is the page's own state (the socket handshake). Returns
 * { status, type, body, headers?, hold?, release? } or null when nothing here answers it.
 * hold: keep the request open (a long poll); release: also answer the held one of that name.
 */
export function route({ method, path, query, body, range, auth, type }, ctx) {
  const S = serverOf(ctx);
  if (path === '/socket.io/') {
    // Engine.IO 4 over polling, just enough for the app (src/context/ownSocket.ts) to connect and stay quiet.
    if (method === 'GET' && !query.sid) { S.sockets += 1; ctx.sioAcked = false; return { ...text('0{"sid":"demo-sid","upgrades":[],"pingInterval":3600000,"pingTimeout":3600000,"maxPayload":1000000}'), drop: 'sio' }; }
    if (method === 'POST') {
      const connecting = !ctx.sioAcked && String(body || '').startsWith('40');
      if (connecting) { ctx.sioAcked = true; return { ...text('ok'), release: { name: 'sio', body: '40{"sid":"demo-socket"}' } }; }
      return text('ok');
    }
    if (method === 'GET') return { hold: true, name: 'sio' };
  }
  if (path.startsWith('/api/images/')) return svg(path);
  if (path === '/api/proxy') {
    const all = silence();
    const m = /bytes=(\d*)-(\d*)/.exec(range || '');
    S.proxy.push({ t: query.t, from: m && m[1] ? Number(m[1]) : 0 });
    // limitMedia: the first link gives 30 seconds, then the next range waits (the test answers it 403).
    if (S.limitMedia && query.t === 'demo-media' && m) {
      const from = m[1] ? Number(m[1]) : 0;
      if (from >= FIRST_CHUNK) return { hold: true, name: 'media' };
      const to = Math.min(FIRST_CHUNK - 1, m[2] ? Number(m[2]) : FIRST_CHUNK - 1);
      return { status: 206, type: 'audio/wav', body: all.subarray(from, to + 1), headers: { 'content-range': `bytes ${from}-${to}/${all.length}`, 'accept-ranges': 'bytes' } };
    }
    if (!m) return { status: 200, type: 'audio/wav', body: all, headers: { 'accept-ranges': 'bytes' } };
    const from = m[1] ? Number(m[1]) : 0;
    const to = Math.min(all.length - 1, m[2] ? Number(m[2]) : all.length - 1);
    return { status: 206, type: 'audio/wav', body: all.subarray(from, to + 1), headers: { 'content-range': `bytes ${from}-${to}/${all.length}`, 'accept-ranges': 'bytes' } };
  }
  if (path === '/live.m3u8') {
    // A live playlist (one segment that never arrives: "playing" is this request, not a picture).
    // A link of an older server answers 401, as a restarted server does.
    const t = String(query.t);
    const ok = [1, 2, 3, 4, 5, 6].some((n) => t === linkToken(S.gen, n));
    S.live.push({ t, ok, at: Date.now(), by: type });
    if (S.liveGone) return { status: 404, type: 'text/plain', body: 'no such channel', expected: true };
    if (!ok) return { status: 401, type: 'text/plain', body: 'link expired', expected: true };
    return { status: 200, type: 'application/vnd.apple.mpegurl', body: '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:6,\n/live-seg/0.ts\n' };
  }
  if (path.startsWith('/live-seg/')) return { hold: true, name: 'seg' };
  if (path.startsWith('/api/')) {
    const p = path.slice(4);
    if (S.validToken && !p.startsWith('/auth/') && auth !== `Bearer ${S.validToken}`) return { ...json({ error: 'Unauthorized' }, 401), expected: true };
    const r = api(method, p, query, body, ctx);
    if (r && S.versioned) r.headers = { ...(r.headers || {}), 'x-catalog-version': `S${S.gen + 1}.1`, 'x-home-version': `S${S.gen + 1}.1`, date: new Date().toUTCString() };
    return r;
  }
  return null;
}

/** Titles other files of the test look for on screen. */
export const SIGNS = {
  movie: 'Harbour Lights',
  movieStory: 'lighthouse-keeper',
  series: 'The Long Tide',
  episode: 'Low Tide',
  channel: 'Demo One',
  game: 'Harbour FC',
  listed: 'Copper Canyon',
  profiles: PROFILE_TITLES,
  longSeries: 'Marble Court',
  setting: 'Sample setting label',
};
