import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';

// Our own player (src/player/own) with an invented page, <video> and hls.js: what the app hears, in which order, and
// that an old source is silent once another one is there.

class FakeElement extends EventTarget {
  children = [];
  attributes = {};
  style = {};
  /** Listeners that are still there. */
  heard = 0;
  addEventListener(...args) { this.heard++; super.addEventListener(...args); }
  removeEventListener(...args) { this.heard--; super.removeEventListener(...args); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  remove() { const at = this.parent?.children.indexOf(this) ?? -1; if (at >= 0) this.parent.children.splice(at, 1); }
  querySelector() { return this.children.find((child) => 'data-vds' in child.attributes) ?? null; }
  querySelectorAll() { return []; }
  contains() { return false; }
  focus() {}
}
class FakeVideo extends FakeElement {
  paused = true; currentTime = 0; duration = 100; volume = 1; muted = false; playbackRate = 1; readyState = 4; ended = false; error = null;
  textTracks = new FakeElement();
  buffered = { length: 0 };
  refuses = false;
  did = [];
  get seekable() { const end = this.duration; return { length: 1, start: () => 0, end: () => end }; }
  canPlayType(type) { return type === 'video/mp4' ? 'maybe' : ''; }
  load() { this.did.push('load'); }
  say(...types) { for (const type of types) this.dispatchEvent(new Event(type)); }
  async play() {
    this.did.push('play');
    if (this.refuses) throw new Error('NotAllowedError');
    this.paused = false;
    this.say('play', 'playing');
  }
  pause() { this.paused = true; this.say('pause'); }
}
const doc = Object.assign(new FakeElement(), { head: new FakeElement(), hidden: false, activeElement: null, createElement: () => new FakeElement() });
let likesLessMotion = false;
Object.assign(globalThis, {
  window: globalThis, document: doc, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
  matchMedia: () => ({ matches: likesLessMotion }), MediaSource: { isTypeSupported: () => true }, HTMLElement: FakeElement, KeyboardEvent: class {},
});
const { OwnPlayer } = await import('../src/player/own/player.ts');
const { PlayerState } = await import('../src/player/own/state.ts');
const { keyTarget, jumpTarget } = await import('../src/player/own/seekBar.ts');
const { clockText, spokenTime } = await import('../src/player/own/clock.ts');

const sleep = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
const sounds = (volume = null, muted = null) => ({ getVolume: async () => volume, getMuted: async () => muted });
const FILM = { src: '/film', type: 'video/mp4' };
const HLS = { src: '/a.m3u8', type: 'application/x-mpegurl' };
const HEARD = ['can-play', 'play', 'playing', 'pause', 'waiting', 'ended', 'error', 'auto-play-fail'];

let open = [];
afterEach(() => {
  for (const player of open) player.detach();
  open = [];
  delete globalThis.Hls;
  likesLessMotion = false;
});
/** A player on the page, with what the app hears in `said`. */
function start(source, props = {}) {
  const player = new OwnPlayer();
  const video = new FakeVideo();
  const box = new FakeElement();
  const said = [];
  player.props = { src: source, autoplay: true, storage: null, streamType: 'on-demand', ...props };
  for (const type of HEARD) player.addEventListener(type, (event) => said.push(event.request ? `${type} (${event.request.type})` : type));
  player.attach(box);
  player.setVideo(video);
  player.setSource(source);
  open.push(player);
  return { player, video, box, said };
}
const ready = async (video) => {
  video.say('loadedmetadata', 'canplay');
  await sleep();
};

test('a changed value wakes only those who read it', () => {
  const state = new PlayerState();
  const woken = [];
  state.watch('paused', () => woken.push('paused'));
  const stop = state.watch('time', () => woken.push('time'));
  state.time = 5; state.changed();
  state.changed();
  stop();
  state.time = 6; state.paused = false; state.changed();
  assert.deepEqual(woken, ['time', 'paused']);
});

test('a film: it opens, plays by itself, is paused by the viewer, ends once', async () => {
  const { player, video, said } = start(FILM);
  await sleep();
  assert.equal(video.children[0].attributes.src, '/film');
  await ready(video);
  assert.deepEqual(said.splice(0), ['can-play', 'play', 'playing']);
  player.remote.togglePaused();
  assert.deepEqual(said.splice(0), ['pause (media-pause-request)']);
  player.remote.togglePaused();
  await sleep();
  assert.deepEqual(said.splice(0), ['play (media-play-request)', 'playing']);
  video.currentTime = 100;
  video.pause();
  video.ended = true;
  video.say('ended', 'ended');
  await sleep();
  assert.deepEqual(said, ['pause', 'ended']);
  assert.equal(player.state.currentTime, 100);
});

test('a short stop is not told, a long one is', async () => {
  const { player, video, said } = start(FILM);
  await sleep();
  await ready(video);
  said.length = 0;
  video.readyState = 2;
  video.say('waiting');
  await sleep(50);
  video.say('playing');
  await sleep(320);
  assert.deepEqual(said.splice(0), ['playing']);
  video.say('waiting');
  await sleep(320);
  assert.deepEqual(said, ['waiting']);
  assert.equal(player.state.waiting, true);
  assert.equal(player.state.playing, false);
});

test('autoplay is refused, by the browser or by a device that wants less motion', async () => {
  const refused = start(FILM);
  refused.video.refuses = true;
  await sleep();
  await ready(refused.video);
  assert.deepEqual(refused.said, ['can-play', 'auto-play-fail']);
  assert.equal(refused.player.state.paused, true);

  likesLessMotion = true;
  const calm = start(FILM);
  await sleep();
  await ready(calm.video);
  assert.deepEqual(calm.said.splice(0), ['can-play', 'auto-play-fail']);
  await calm.player.play(); // what the app does then
  assert.deepEqual(calm.said, ['play', 'playing']);
});

test('the kept place is sought before it plays; a late answer for an old source does nothing', async () => {
  const { video } = start(FILM, { storage: { getTime: async () => 42, ...sounds(0.4, true) } });
  await sleep();
  const order = [];
  video.play = async () => { order.push(`play at ${video.currentTime}`); };
  await ready(video);
  assert.deepEqual(order, ['play at 42']);
  assert.deepEqual([video.volume, video.muted], [0.4, true]);

  let answer;
  const late = start(FILM, { storage: { getTime: () => new Promise((resolve) => { answer = resolve; }), ...sounds() } });
  await sleep();
  await ready(late.video);
  late.player.setSource({ ...FILM, src: '/other' });
  await sleep();
  late.video.did.length = 0;
  answer(42);
  await sleep();
  assert.equal(late.video.currentTime, 0);
  assert.deepEqual(late.video.did, []);
});

test('what is set before it can play is done then; a seek stays inside the film', async () => {
  const { player, video } = start(FILM, { autoplay: false });
  player.currentTime = 30;
  player.playbackRate = 2;
  await sleep();
  assert.equal(video.currentTime, 0);
  await ready(video);
  assert.deepEqual([video.currentTime, video.playbackRate], [30, 2]);
  player.currentTime = 500;
  assert.equal(video.currentTime, 99.9);
});

/** An invented hls.js; `made`: its instances. */
function fakeHls() {
  const made = [];
  globalThis.Hls = class {
    static Events = Object.fromEntries(['ERROR', 'LEVEL_LOADED', 'LEVEL_SWITCHED', 'AUDIO_TRACK_SWITCHED', 'NON_NATIVE_TEXT_TRACKS_FOUND', 'CUES_PARSED'].map((name) => [name, name]));
    static isSupported() { return true; }
    did = []; listeners = {}; currentLevel = -1; subtitleTrack = -1; liveSyncPosition = 50;
    levels = [{ height: 720, bitrate: 2 }, { height: 1080, bitrate: 3 }];
    audioTracks = [{ id: 0, name: 'English', lang: 'en' }, { id: 1, name: 'Deutsch', lang: 'de' }];
    constructor(config) { this.config = config; made.push(this); }
    on(event, listener) { (this.listeners[event] ??= []).push(listener); }
    say(event, data) { for (const listener of this.listeners[event] ?? []) listener(event, data); }
    attachMedia() { this.did.push('attach'); }
    loadSource(src) { this.did.push(`load ${src}`); }
    recoverMediaError() { this.did.push('recover'); }
    destroy() { this.did.push('destroy'); }
  };
  return made;
}
/** The library's own file "arrives". */
const arrive = async () => { doc.head.children.at(-1).onload(); await sleep(); };
let file = 0;
const withLibrary = (more = {}) => ({
  onProviderChange: (engine) => { if (engine) Object.assign(engine, { library: `/hls-${++file}.js`, config: { enableWorker: true } }); more.onEngine?.(engine); },
});

test('HLS: the app hears of the instance before it loads, and of an error after the recovery was called', async () => {
  const made = fakeHls();
  const order = [];
  const { player, video, said } = start(HLS, withLibrary({
    onEngine: (engine) => engine?.onInstance((hls) => {
      order.push([...hls.did]);
      hls.on('ERROR', () => order.push([...hls.did]));
    }),
  }));
  await sleep();
  assert.equal(made.length, 0); // not before its file is there
  await arrive();
  const [hls] = made;
  assert.deepEqual(hls.did, ['attach', 'load /a.m3u8']);
  assert.equal(hls.config.enableWorker, true);
  hls.say('LEVEL_LOADED', { details: { totalduration: 100 } });
  await sleep();
  assert.equal(said[0], 'can-play');
  assert.deepEqual(player.qualities.items.map((one) => one.height), [720, 1080]);
  assert.equal(player.qualities.auto, true);
  player.audioTracks.items[1].selected = true;
  assert.equal(hls.audioTrack, 1);
  player.qualities.items[0].selected = true;
  assert.equal(hls.currentLevel, 0);
  assert.equal(player.qualities.auto, false);

  hls.say('ERROR', { fatal: true, type: 'mediaError' });
  assert.deepEqual(order, [[], ['attach', 'load /a.m3u8', 'recover']]);
  assert.ok(!said.includes('error'));
  hls.say('ERROR', { fatal: false, type: 'networkError' });
  hls.say('ERROR', { fatal: true, type: 'networkError', details: 'manifestLoadError' });
  assert.equal(said.filter((one) => one === 'error').length, 1);
  assert.equal(player.state.error.code, 1);
  assert.equal(video.children.length, 1);
});

test('HLS: another source, or none, while hls.js comes: nothing is opened; an old instance is silent', async () => {
  const made = fakeHls();
  const { player, said } = start(HLS, withLibrary());
  await sleep();
  const first = doc.head.children.at(-1);
  player.setSource({ ...HLS, src: '/b.m3u8' });
  await sleep();
  first.onload();
  await sleep();
  assert.equal(made.length, 0);
  await arrive();
  assert.deepEqual(made[0].did, ['attach', 'load /b.m3u8']);
  player.setSource('');
  assert.equal(made[0].did.at(-1), 'destroy');
  made[0].say('LEVEL_LOADED', { details: { totalduration: 100 } });
  made[0].say('ERROR', { fatal: true, type: 'networkError' });
  await sleep();
  assert.deepEqual(said, []);
});

test('whatever an old engine still says stays with it', async () => {
  const engines = [];
  const { player, video, said } = start(FILM, { onProviderChange: (engine) => { if (engine) engines.push(engine); } });
  await sleep();
  await ready(video);
  player.setSource({ ...FILM, src: '/other' });
  await sleep();
  said.length = 0;
  const { host } = engines[0];
  host.ready(); host.time(7); host.playing(); host.paused(); host.ended(); host.failed({ message: 'late', code: 2 });
  await sleep();
  assert.equal(engines.length, 2);
  assert.deepEqual(said, []);
  assert.deepEqual([player.state.canPlay, player.state.time, player.state.error], [false, 0, null]);
});

test('HLS: a library that does not load is an error of code 4', async () => {
  const { player, said } = start(HLS, withLibrary());
  await sleep();
  doc.head.children.at(-1).onerror();
  await sleep();
  assert.deepEqual(said, ['error']);
  assert.equal(player.state.error.code, 4);
});

test('live: it starts near the end, and the seek bar moves nothing', async () => {
  const made = fakeHls();
  const { player, video } = start(HLS, { ...withLibrary(), streamType: 'live' });
  await sleep();
  await arrive();
  assert.equal(made[0].config.backBufferLength, 8);
  video.say('loadedmetadata');
  made[0].say('LEVEL_LOADED', { details: { totalduration: 60 } });
  await sleep();
  assert.equal(video.currentTime, 50);
  player.seekTo(3);
  assert.equal(video.currentTime, 50);
});

test('subtitles inside HLS: hls.js loads the shown one, its cues reach that track', async () => {
  const made = fakeHls();
  const { player } = start(HLS, withLibrary());
  await sleep();
  await arrive();
  const [hls] = made;
  hls.say('NON_NATIVE_TEXT_TRACKS_FOUND', { tracks: [{ kind: 'subtitles', label: 'English' }, { kind: 'subtitles', label: 'Deutsch' }] });
  const [english, german] = player.textTracks.items;
  english.mode = 'showing';
  german.mode = 'showing';
  assert.equal(hls.subtitleTrack, 1);
  assert.equal(english.mode, 'disabled');
  hls.say('CUES_PARSED', { type: 'subtitles', cues: [{ id: '', startTime: 1, endTime: 2, text: 'Hallo' }] });
  assert.deepEqual([english.cues.length, german.cues.length], [0, 1]);
  german.mode = 'disabled';
  assert.equal(hls.subtitleTrack, -1);
});

test('nothing is left after it goes: listeners, the stream, a wait that was about to be told', async () => {
  const before = doc.heard;
  const { player, video, box, said } = start(FILM);
  await sleep();
  await ready(video);
  video.readyState = 2;
  video.say('waiting');
  said.length = 0;
  player.detach();
  await sleep(320);
  video.say('playing', 'ended', 'error');
  assert.deepEqual(said, []);
  assert.deepEqual([video.heard, box.heard, doc.heard - before, video.children.length], [0, 0, 0, 0]);
  assert.equal(video.did.at(-1), 'load');
});

test('the seek bar by keys, and its words', () => {
  assert.equal(keyTarget('ArrowRight', false, 50, 100), 55);
  assert.equal(keyTarget('ArrowLeft', true, 5, 100), 0);
  assert.equal(keyTarget('x', false, 50, 100), null);
  assert.deepEqual(['Home', 'End', '3', 'x'].map(jumpTarget), [0, 100, 30, null]);
  assert.deepEqual([clockText(65, 4000), clockText(3661, 4000), clockText(65, 125, true), clockText(5, Infinity)], ['1:05', '1:01:01', '-1:00', 'LIVE']);
  assert.equal(spokenTime(3725), '1 hour 2 min 5 sec');
  assert.equal(spokenTime(0), '0 sec');
});
