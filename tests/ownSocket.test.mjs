// The live connection (src/context/ownSocket.ts): Engine.IO 4 and Socket.IO 5 against a fake
// XMLHttpRequest, a fake WebSocket and fake timers.
import assert from 'node:assert/strict';
import test, { beforeEach, afterEach, mock } from 'node:test';
import { openSocket } from '../src/context/ownSocket.ts';

let requests, sockets, listeners;

class FakeXHR {
  open(method, url) { this.method = method; this.url = url; }
  setRequestHeader() {}
  send(body) { this.body = body; this.readyState = 1; requests.push(this); }
  abort() { this.isAborted = true; }
  answer(text = 'ok', status = 200) {
    assert.ok(!this.isAnswered, 'answered twice');
    this.isAnswered = true;
    this.readyState = 4;
    this.status = status;
    this.responseText = text;
    this.onreadystatechange?.();
  }
}

class FakeWebSocket {
  constructor(url) { this.url = url; this.sent = []; sockets.push(this); }
  send(data) { this.sent.push(data); }
  close() { this.isClosed = true; }
}

beforeEach(() => {
  requests = [];
  sockets = [];
  listeners = {};
  globalThis.XMLHttpRequest = FakeXHR;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.window = {
    location: { protocol: 'https:', host: 'media.example' },
    addEventListener: (name, fn) => (listeners[name] ??= new Set()).add(fn),
    removeEventListener: (name, fn) => listeners[name]?.delete(fn),
  };
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  mock.method(Math, 'random', () => 0); // no jitter
});
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

const waiting = (method) => requests.filter((r) => r.method === method && !r.isAnswered && !r.isAborted);
const one = (method) => {
  const found = waiting(method);
  assert.equal(found.length, 1, `one waiting ${method}, not ${found.length}`);
  return found[0];
};
const hello = (sid = 's1', upgrades = [], more = {}) => '0' + JSON.stringify({ sid, upgrades, pingInterval: 25000, pingTimeout: 20000, maxPayload: 1e6, ...more });
const sent = () => requests.filter((r) => r.method === 'POST').map((r) => r.body);

/** A socket with the events it told, in order. */
function watched(url = 'https://media.example') {
  const socket = openSocket(url);
  const seen = [];
  for (const name of ['connect', 'connect_error', 'disconnect', 'news']) socket.on(name, (...args) => seen.push([name, ...args.map((a) => (a instanceof Error ? a.message : a))]));
  return { socket, seen };
}

/** Handshake and join by polling; leaves one GET waiting. */
function join(upgrades = [], id = 'a', more = {}) {
  one('GET').answer(hello('s1', upgrades, more));
  one('POST').answer();
  one('GET').answer(`40{"sid":"${id}"}`);
}

test('connects by polling', () => {
  const { socket, seen } = watched('media.example');
  assert.match(one('GET').url, /^https:\/\/media\.example\/socket\.io\/\?EIO=4&transport=polling&t=\w+$/);
  one('GET').answer(hello());
  assert.equal(one('POST').body, '40');
  assert.equal(socket.connected, false);
  one('POST').answer();
  assert.match(one('GET').url, /&sid=s1&t=/);
  one('GET').answer('40{"sid":"a"}');
  assert.deepEqual([socket.connected, socket.id, seen], [true, 'a', [['connect']]]);
  assert.equal(sockets.length, 0);
});

test('two packets in one body, and a ping is answered', () => {
  const { seen } = watched();
  join();
  one('GET').answer('42["news",1]\x1e42["news",{"b":2}]\x1e2');
  assert.deepEqual(seen.slice(1), [['news', 1], ['news', { b: 2 }]]);
  assert.equal(one('POST').body, '3');
});

test('upgrades to WebSocket, losing and reordering nothing', () => {
  const { socket, seen } = watched();
  join(['websocket']);
  const [ws] = sockets;
  assert.equal(ws.url, 'wss://media.example/socket.io/?EIO=4&transport=websocket&sid=s1');
  ws.onopen();
  ws.onmessage({ data: '3probe' });
  socket.emit('during');
  assert.deepEqual(ws.sent, ['2probe']);
  one('GET').answer('6');
  assert.deepEqual(ws.sent, ['2probe', '5', '42["during"]']);
  assert.equal(waiting('GET').length, 0);
  ws.onmessage({ data: '42["news",3]' });
  ws.onmessage({ data: '2' });
  socket.emit('after', { x: 1 });
  assert.deepEqual(seen.at(-1), ['news', 3]);
  assert.deepEqual(ws.sent.slice(3), ['3', '42["after",{"x":1}]']);
  socket.disconnect();
  assert.equal(ws.sent.at(-1), '41');
  assert.equal(ws.isClosed, true);
});

test('a blocked WebSocket leaves polling working', () => {
  const { socket, seen } = watched();
  join(['websocket']);
  sockets[0].onerror();
  socket.emit('still');
  assert.equal(one('POST').body, '42["still"]');
  assert.equal(waiting('GET').length, 1);
  assert.deepEqual(seen, [['connect']]);
});

test('a refused sign-in is told and not retried', () => {
  const { socket, seen } = watched();
  one('GET').answer(hello());
  one('POST').answer();
  one('GET').answer('44{"message":"not allowed"}');
  assert.deepEqual(seen, [['connect_error', 'not allowed']]);
  one('POST').answer();
  const count = requests.length;
  mock.timers.tick(100000);
  assert.equal(requests.length, count);
  assert.equal(socket.connected, false);
});

test('a refused handshake is retried with backoff up to 5 s', () => {
  const { seen } = watched();
  for (const wait of [1000, 2000, 4000, 5000, 5000]) {
    one('GET').answer('{"code":4}', 503);
    mock.timers.tick(wait - 1);
    assert.equal(waiting('GET').length, 0);
    mock.timers.tick(1);
  }
  assert.equal(waiting('GET').length, 1);
  assert.deepEqual(seen[0], ['connect_error', 'xhr poll error']);
});

test('silence after the heartbeat closes, then reconnects', () => {
  const { socket, seen } = watched();
  join();
  const hanging = one('GET');
  mock.timers.tick(44999);
  assert.equal(socket.connected, true);
  mock.timers.tick(1);
  assert.deepEqual(seen.at(-1), ['disconnect', 'ping timeout']);
  assert.equal(hanging.isAborted, true);
  assert.equal(one('POST').body, '1');
  one('POST').answer();
  mock.timers.tick(1000);
  join([], 'b');
  assert.equal(socket.id, 'b');
});

test('emits while disconnected are kept, and sent before connect is told', () => {
  const { socket } = watched();
  socket.emit('early', 1);
  socket.on('connect', () => socket.emit('register'));
  join();
  assert.deepEqual(sent(), ['40', '42["early",1]']);
  one('POST').answer();
  assert.equal(one('POST').body, '42["register"]');
});

test('a POST is no larger than the server takes', () => {
  const { socket } = watched();
  join([], 'a', { maxPayload: 30 });
  for (const n of [1, 2, 3]) socket.emit('n', 'é'.repeat(n));
  one('POST').answer();
  assert.equal(one('POST').body, '42["n","éé"]');
});

test('disconnect while connecting stops for good', () => {
  const { socket, seen } = watched();
  const handshake = one('GET');
  socket.disconnect();
  assert.equal(handshake.isAborted, true);
  mock.timers.tick(100000);
  assert.equal(requests.length, 1);
  assert.deepEqual(seen, []);
  assert.equal(listeners.offline.size + listeners.pagehide.size, 0);
});

test('disconnect then connect: the old session never reaches the new one', () => {
  const { socket, seen } = watched();
  join();
  const old = one('GET');
  socket.disconnect().connect();
  assert.deepEqual(seen.at(-1), ['disconnect', 'io client disconnect']);
  assert.equal(requests.filter((r) => r.body === '41').length, 1);
  old.answer('42["news","stale"]');
  assert.equal(seen.some(([name]) => name === 'news'), false);
  requests.find((r) => r.body === '41').answer();
  assert.equal(sent().at(-1), '1');
  waiting('GET').find((r) => !r.url.includes('sid=')).answer(hello('s2'));
  assert.equal(waiting('POST').filter((r) => r.body === '40').length, 1);
});

test('the server disconnects: no reconnect', () => {
  const { seen } = watched();
  join();
  one('GET').answer('41');
  assert.deepEqual(seen.at(-1), ['disconnect', 'io server disconnect']);
  const count = requests.filter((r) => r.method === 'GET').length;
  mock.timers.tick(100000);
  assert.equal(requests.filter((r) => r.method === 'GET').length, count);
});

test('offline closes and reconnects; a page going away drops its requests quietly', () => {
  const { seen } = watched();
  join();
  for (const fn of listeners.offline) fn();
  assert.deepEqual(seen.at(-1), ['disconnect', 'transport close']);
  mock.timers.tick(1000);
  const next = waiting('GET').at(-1);
  for (const fn of listeners.pagehide) fn();
  next.answer('', 0);
  assert.equal(seen.filter(([name]) => name === 'connect_error').length, 0);
});

test('off removes one listener or all of an event', () => {
  const { socket, seen } = watched();
  const extra = () => seen.push(['extra']);
  socket.on('news', extra).off('news', extra);
  join();
  one('GET').answer('42["news"]');
  socket.off('news');
  one('GET').answer('42["news"]');
  assert.deepEqual(seen.slice(1), [['news']]);
});
