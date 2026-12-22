import assert from 'node:assert/strict';
import test from 'node:test';
import { createPreferenceChanger } from '../src/utils/preferenceChanger.ts';

/** An account on a server that replaces each list as a whole. */
function account(start) {
  const server = { stored: start, readable: true, sent: 0 };
  server.changer = createPreferenceChanger({
    read: async () => {
      if (!server.readable) throw new Error('no answer');
      return server.stored;
    },
    save: async (patch) => {
      server.sent += 1;
      server.stored = { ...server.stored, ...patch };
      return server.stored;
    },
  });
  return server;
}
const add = (id) => (now) => ({ favorites: [...(now.favorites ?? []), id] });

test('a list is not sent while the account could not be read, and is whole afterwards', async () => {
  const server = account({ favorites: ['1', '2'] });
  server.readable = false;
  assert.equal(await server.changer.change(add('3')), null);
  assert.equal(server.sent, 0);
  server.readable = true;
  assert.deepEqual((await server.changer.change(add('3'))).favorites, ['1', '2', '3']);
});

test('changes made at once build on each other', async () => {
  const server = account({ favorites: ['1'] });
  await Promise.all([server.changer.change(add('2')), server.changer.change(add('3'))]);
  assert.deepEqual(server.stored.favorites, ['1', '2', '3']);
});

test("the next viewer does not get the last one's list", async () => {
  const server = account({ favorites: ['1'] });
  await server.changer.change(add('2'));
  server.changer.forget();
  server.stored = { favorites: ['9'] };
  await server.changer.change(add('10'));
  assert.deepEqual(server.stored.favorites, ['9', '10']);
});

test('an answer asked for before a change does not undo it', async () => {
  const server = account({ favorites: ['1'] });
  const since = server.changer.turn();
  const old = server.stored;
  await server.changer.change(add('2'));
  server.changer.seen(old, since);
  await server.changer.change(add('3'));
  assert.deepEqual(server.stored.favorites, ['1', '2', '3']);
});
