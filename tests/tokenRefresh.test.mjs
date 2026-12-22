import assert from 'node:assert/strict';
import test from 'node:test';
import { refreshTokens } from '../src/api/tokenRefresh.ts';

const access = (userId, n) => `h.${Buffer.from(JSON.stringify({ userId, n })).toString('base64url')}.s`;
const OLD = access(1, 0);

/** What the tabs share. */
function storage(start = { auth_token: OLD, refresh_token: 'r0' }) {
  const values = new Map(Object.entries(start));
  return { values, get: (k) => values.get(k) ?? null, set: (k, v) => values.set(k, v) };
}
const pair = (n) => ({ status: 200, data: { accessToken: access(1, n), refreshToken: `r${n}` } });

test('a refresh stores the new pair', async () => {
  const s = storage();
  assert.deepEqual(await refreshTokens(OLD, s, async () => pair(1)), { token: access(1, 1) });
  assert.deepEqual(Object.fromEntries(s.values), { auth_token: access(1, 1), refresh_token: 'r1' });
});

test('what another tab got already is used, without asking', async () => {
  const s = storage({ auth_token: access(1, 5), refresh_token: 'r5' });
  assert.deepEqual(await refreshTokens(OLD, s, async () => assert.fail('asked')), { token: access(1, 5) });
});

test('two tabs asking at once end up with one pair', async () => {
  const s = storage();
  const answers = [];
  const post = () => new Promise((resolve) => answers.push(resolve));
  const tabs = [refreshTokens(OLD, s, post), refreshTokens(OLD, s, post)];
  answers[0](pair(1));
  await tabs[0];
  answers[1](pair(2));
  assert.deepEqual(await tabs[1], { token: access(1, 1) });
  assert.equal(s.get('refresh_token'), 'r1');
});

test('refused, but another tab has a new pair: the session goes on', async () => {
  const s = storage();
  const result = await refreshTokens(OLD, s, async () => {
    s.set('auth_token', access(1, 1));
    s.set('refresh_token', 'r1');
    return { status: 401 };
  });
  assert.deepEqual(result, { token: access(1, 1) });
});

test('only 400 and 401 end the session', async () => {
  for (const status of [400, 401]) assert.deepEqual(await refreshTokens(OLD, storage(), async () => ({ status })), { token: null, ended: true });
  const s = storage();
  for (const status of [403, 404, 429, 500, 502, 503]) assert.deepEqual(await refreshTokens(OLD, s, async () => ({ status })), { token: null, ended: false });
  assert.deepEqual(await refreshTokens(OLD, s, async () => { throw new Error('timed out'); }), { token: null, ended: false });
  assert.equal(s.get('refresh_token'), 'r0');
  assert.deepEqual(await refreshTokens(null, storage({}), async () => assert.fail('asked')), { token: null, ended: true });
});

test('signed out meanwhile: nothing is stored', async () => {
  const s = storage();
  const result = await refreshTokens(OLD, s, async () => {
    s.values.clear();
    return pair(1);
  });
  assert.deepEqual(result, { token: null, ended: false });
  assert.equal(s.values.size, 0);
});

test("somebody else signed in meanwhile: their token is not used for the last viewer's request", async () => {
  const s = storage();
  const result = await refreshTokens(OLD, s, async () => {
    s.set('auth_token', access(2, 1));
    s.set('refresh_token', 'theirs');
    return pair(1);
  });
  assert.deepEqual(result, { token: null, ended: false });
  assert.equal(s.get('refresh_token'), 'theirs');
});
