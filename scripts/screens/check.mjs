// Screen test: opens the built web app (dist/) in headless Chrome and looks at every main screen at
// six sizes. Plain Node (built-in WebSocket and fetch), no package. See docs/skill-build-deploy.md.
//
//   node scripts/screens/check.mjs [--chrome PATH] [--dist dist] [--out screens] [--only a,b]
//                                  [--sizes 390x844,tv-1920x1080] [--jobs N] [--no-sandbox] [--budget-s 210: on a free machine, more on a slow one]
//
// Chrome: --chrome, else env PORTALCAST_CHROME / CHROME_PATH / CHROME_BIN / PORTALCAST_CHROME_DIR,
// else any env variable with "chrome" in its name, else PATH. Exit 1 on any problem.
//
// Browser calls used (all in Chrome 69 too, except where marked): Target.createBrowserContext /
// createTarget / closeTarget / disposeBrowserContext, Page.enable / navigate / reload /
// captureScreenshot / addScriptToEvaluateOnNewDocument, Runtime.enable / evaluate (awaitPromise,
// returnByValue) / exceptionThrown / consoleAPICalled, Log.entryAdded, Emulation.setDeviceMetricsOverride /
// setUserAgentOverride / setTouchEmulationEnabled, Fetch.enable / requestPaused / fulfillRequest /
// failRequest (Chrome 66+, experimental), Input.dispatchKeyEvent / dispatchMouseEvent.
// NOT in Chrome 69 (tried, failure ignored): Emulation.setEmulatedMedia with `features` (79+: reduced
// motion; the app's intro then runs, it only costs time). Not used because missing in 69: Target.attachToTarget
// with flatten (each page gets its own WebSocket instead) and captureBeyondViewport.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { route, ORIGIN, FAKE_TOKEN, FAKE_TOKEN_2, USER, DEVICE_CODE, SIGNS, serverOf, restartServer } from './fixtures.mjs';

const T0 = Date.now();
const args = (() => {
  const a = { chrome: '', dist: 'dist', out: 'screens', only: '', sizes: '', jobs: 0, noSandbox: false, budget: 210 };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    const k = v[i];
    if (k === '--chrome') a.chrome = v[++i];
    else if (k === '--dist') a.dist = v[++i];
    else if (k === '--out') a.out = v[++i];
    else if (k === '--only') a.only = v[++i];
    else if (k === '--sizes') a.sizes = v[++i];
    else if (k === '--jobs') a.jobs = Number(v[++i]);
    else if (k === '--budget-s') a.budget = Number(v[++i]);
    else if (k === '--no-sandbox') a.noSandbox = true;
    else { console.error(`unknown argument ${k}`); process.exit(2); }
  }
  return a;
})();
// Waits follow the machine: a probe page at the start measures how slow it is (1 = as fast as a free one).
let SCALE = 1;
const scaled = (ms) => Math.round(ms * SCALE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s] ${m}`);

// ---- Finding Chrome -----------------------------------------------------------------------
const BIN_NAMES = ['chrome', 'chrome.exe', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome-for-testing', 'Google Chrome for Testing'];
function isFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
/** A binary named like Chrome inside `dir`, looking down a few levels (chrome-linux64/chrome). */
function binIn(dir, depth = 4) {
  const queue = [[dir, 0]];
  while (queue.length) {
    const [d, n] = queue.shift();
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) if (e.isFile() && BIN_NAMES.includes(e.name) && !e.name.endsWith('.sh')) return path.join(d, e.name);
    if (n < depth) for (const e of ents) if (e.isDirectory()) queue.push([path.join(d, e.name), n + 1]);
  }
  return null;
}
function findChrome() {
  const looked = [];
  const tryPath = (label, p) => {
    if (!p) { looked.push(`${label}: not set`); return null; }
    if (isFile(p)) { looked.push(`${label}: ${p} (file)`); return p; }
    if (isDir(p)) { const b = binIn(p); looked.push(`${label}: ${p} (folder, ${b ? 'found ' + b : 'no chrome inside'})`); return b; }
    looked.push(`${label}: ${p} (does not exist)`);
    return null;
  };
  const named = [['--chrome', args.chrome], ...['PORTALCAST_CHROME', 'CHROME_PATH', 'CHROME_BIN', 'GOOGLE_CHROME_BIN', 'PORTALCAST_CHROME_DIR'].map((k) => [`env ${k}`, process.env[k]])];
  for (const [l, p] of named) { const r = tryPath(l, p); if (r) return { bin: r, looked }; }
  for (const [k, v] of Object.entries(process.env)) {
    if (/chrome/i.test(k) && !named.some(([l]) => l === `env ${k}`)) { const r = tryPath(`env ${k}`, v); if (r) return { bin: r, looked }; }
  }
  const dirs = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    for (const n of BIN_NAMES) if (isFile(path.join(d, n))) { looked.push(`PATH: ${path.join(d, n)}`); return { bin: path.join(d, n), looked }; }
    if (/chrome|chromium/i.test(d)) { const r = tryPath('PATH folder', d); if (r) return { bin: r, looked }; }
  }
  looked.push(`PATH (${dirs.length} folders, none holds ${BIN_NAMES.slice(0, 5).join('/')}...): ${dirs.join(path.delimiter)}`);
  return { bin: null, looked };
}

// ---- DevTools client ------------------------------------------------------------------------
class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0; this.wait = new Map(); this.handlers = new Map(); this.closed = false;
    this.ready = new Promise((res, rej) => { this.ws.addEventListener('open', res); this.ws.addEventListener('error', () => rej(new Error(`cannot connect ${url}`))); });
    this.ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id) { const w = this.wait.get(m.id); if (w) { this.wait.delete(m.id); m.error ? w.rej(new Error(`${w.method}: ${m.error.message}`)) : w.res(m.result); } }
      else (this.handlers.get(m.method) || []).forEach((h) => h(m.params));
    });
    this.ws.addEventListener('close', () => { this.closed = true; for (const w of this.wait.values()) w.rej(new Error(`${w.method}: connection closed`)); this.wait.clear(); });
  }
  send(method, params = {}) {
    return new Promise((res, rej) => {
      if (this.closed) return rej(new Error(`${method}: connection closed`));
      const id = ++this.id; this.wait.set(id, { res, rej, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) { (this.handlers.get(method) || this.handlers.set(method, []).get(method)).push(fn); }
  close() { try { this.ws.close(); } catch { /* gone */ } }
}

// ---- What the page gets: helpers, run inside every page (plain old syntax: Chrome 69 reads it) ----
const PAGE_HELPERS = `(function () {
  if (window.__t) return;
  var T = window.__t = {};
  function seen(el) {
    var r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (var a = el; a && a.nodeType === 1; a = a.parentElement) {
      var s = getComputedStyle(a);
      if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.02) return false;
    }
    return true;
  }
  T.seen = seen;
  function label(el) { return String(el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim(); }
  // spec: string (exact label) or { sel, text, has (contains), all (also hidden ones) }
  T.find = function (spec) {
    if (typeof spec === 'string') spec = { text: spec };
    var list = [].slice.call(document.querySelectorAll(spec.sel || 'button,a,[role="button"],[role="tab"],[data-focusable],input,h1,h2,h3,label,span,p'));
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (spec.text != null) {
        var t = label(el);
        if (spec.has ? t.indexOf(spec.text) < 0 : t !== spec.text) continue;
      }
      if (!spec.all && !seen(el)) continue;
      out.push(el);
    }
    return out;
  };
  T.has = function (spec) { return T.find(spec).length > 0; };
  T.text = function (s) { return document.body.innerText.indexOf(s) >= 0; };
  T.click = function (spec) {
    var el = T.find(spec)[0];
    if (!el) return false;
    el.click();
    return true;
  };
  // A poster by its title: the card itself, or (TV posters) the box before the caption.
  T.card = function (title) {
    var cards = T.find({ sel: '[data-focusable]' }), i;
    for (i = 0; i < cards.length; i++) if ((cards[i].getAttribute('title') || '') === title || (cards[i].innerText || '').indexOf(title) >= 0) return cards[i];
    var caps = T.find({ sel: 'p', text: title });
    for (i = 0; i < caps.length; i++) {
      var prev = caps[i].previousElementSibling;
      if (prev && prev.hasAttribute('data-focusable')) return prev;
    }
    return null;
  };
  T.clickCard = function (title) { var c = T.card(title); if (!c) return false; c.click(); return true; };
  // Presses the innermost visible element that holds the text (the press reaches the row around it).
  T.clickDeep = function (text) {
    var all = document.body.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (/^(SCRIPT|STYLE)$/.test(el.tagName) || label(el).indexOf(text) < 0 || !seen(el)) continue;
      var deeper = false;
      for (var c = el.firstElementChild; c; c = c.nextElementSibling) if (label(c).indexOf(text) >= 0 && seen(c)) { deeper = true; break; }
      if (!deeper) { el.click(); return true; }
    }
    return false;
  };
  T.type = function (value, sel) {
    var inputs = T.find({ sel: sel || 'input[type="search"],input[type="text"],input:not([type])' });
    if (!inputs.length) return false;
    var el = inputs[0];
    var set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    el.focus();
    set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  };
  T.focused = function () {
    var el = document.querySelector('.focused');
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return { key: el.tagName + '|' + label(el).slice(0, 40) + '|' + Math.round(r.left) + ',' + Math.round(r.top), inside: r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight };
  };
  function desc(el) {
    var r = el.getBoundingClientRect();
    return el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(/\\s+/).slice(0, 2).join('.') : '') +
      ' "' + label(el).slice(0, 24) + '" x ' + Math.round(r.left) + '..' + Math.round(r.right);
  }
  function clipped(el, vw) {
    for (var a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflowX !== 'visible') {
        var r = a.getBoundingClientRect();
        if (r.right <= vw + 2 && r.left >= -2) return true;
      }
    }
    return false;
  }
  // Problems on screen now: sideways overflow, and the listed important elements.
  T.audit = function (must) {
    var vw = document.documentElement.clientWidth, vh = innerHeight, bad = [];
    var sw = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
    if (sw > vw + 1) bad.push('page is ' + (sw - vw) + 'px wider than the screen');
    var all = document.querySelectorAll('body *'), found = 0;
    for (var i = 0; i < all.length && found < 3; i++) {
      var el = all[i];
      if (!/^(BUTTON|A|INPUT|IMG|H1|H2|H3|H4|P|LABEL|SELECT|TEXTAREA)$/.test(el.tagName) && !el.hasAttribute('data-focusable')) continue;
      var r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || (r.right <= vw + 2 && r.left >= -2)) continue;
      if (!seen(el) || clipped(el, vw)) continue;
      bad.push('sticks out sideways: ' + desc(el)); found++;
    }
    var cut = 0, texts = document.querySelectorAll('body *');
    for (var j = 0; j < texts.length && cut < 3; j++) {
      var te = texts[j], ts = null, own = false;
      for (var k = 0; k < te.childNodes.length; k++) if (te.childNodes[k].nodeType === 3 && te.childNodes[k].nodeValue.trim().length > 1) { own = true; break; }
      if (!own) continue;
      ts = getComputedStyle(te);
      if (ts.overflowY !== 'hidden' && ts.overflowY !== 'clip') continue;
      if (!seen(te)) continue;
      var fs = parseFloat(ts.fontSize), lh = parseFloat(ts.lineHeight);
      var clamp = ts.webkitLineClamp && ts.webkitLineClamp !== 'none';
      if (lh === lh && lh < fs * 1.2) { bad.push('text may be cut (line height ' + lh + 'px for ' + fs + 'px type, overflow hidden): ' + desc(te)); cut++; }
      else if (!clamp && te.scrollHeight > te.clientHeight + 2) { bad.push('text cut off at the bottom: ' + desc(te)); cut++; }
    }
    (must || []).forEach(function (m) {
      var spec = m.spec; if (typeof spec === 'string') spec = { text: spec };
      var els = T.find(Object.assign({}, spec, { all: true }));
      if (!els.length) { bad.push('missing: ' + m.name); return; }
      var ok = els.filter(seen);
      if (!ok.length) { bad.push('no size or hidden: ' + m.name); return; }
      var r = ok[0].getBoundingClientRect(), e = 2;
      var inside = m.full ? (r.left >= -e && r.top >= -e && r.right <= vw + e && r.bottom <= vh + e)
        : (r.right > 0 && r.left >= -e && r.right <= vw + e);
      if (!inside) bad.push('outside the screen: ' + m.name + ' at ' + Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    });
    return bad;
  };
  T.waitUntil = function (src, ms) {
    return new Promise(function (resolve) {
      var f = new Function('return (' + src + ');'), t0 = Date.now();
      (function tick() {
        var ok = false;
        try { ok = !!f(); } catch (e) { ok = false; }
        if (ok) return resolve(true);
        if (Date.now() - t0 > ms) return resolve(false);
        setTimeout(tick, 40);
      })();
    });
  };
})();`;

const seedScript = (authed, player) => `(function () {
  try {
    if (location.origin !== ${JSON.stringify(ORIGIN)}) return;
    ${authed ? `localStorage.setItem('auth_token', ${JSON.stringify(FAKE_TOKEN)});
    localStorage.setItem('refresh_token', ${JSON.stringify(FAKE_TOKEN)});
    localStorage.setItem('auth_user', ${JSON.stringify(JSON.stringify(USER))});` : ''}
    localStorage.setItem('device_id', 'screen-test-device');
    ${player ? `localStorage.setItem('player', '${player}');` : ''}
  } catch (e) {}
})();`;

// ---- Static files of dist/ ------------------------------------------------------------------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wav': 'audio/wav', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain', '.map': 'application/json' };
const fileCache = new Map();
function staticFile(distDir, pathname) {
  const rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  if (rel.includes('..')) return null;
  if (fileCache.has(rel)) return fileCache.get(rel);
  const full = path.join(distDir, rel);
  let res = null;
  if (isFile(full)) res = { status: 200, type: TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream', body: fs.readFileSync(full) };
  fileCache.set(rel, res);
  return res;
}

// ---- One page -------------------------------------------------------------------------------
class Page {
  constructor(run, variant, session) {
    this.run = run; this.v = variant; this.session = session;
    this.cur = '(start)'; this.problems = []; this.ctx = {}; this.held = new Map();
    this.sentUnknown = new Set();
    this.reqLog = []; // the last requests, for a failed flow's words
  }
  problem(msg) {
    const key = `${this.cur}|${msg}`;
    if (this.seen?.has(key)) return;
    (this.seen ||= new Set()).add(key);
    this.problems.push({ screen: this.cur, msg });
  }
  async open(authed) {
    const v = this.v;
    const run = this.run;
    const bc = await run.browser.send('Target.createBrowserContext');
    this.contextId = bc.browserContextId;
    const t = await run.browser.send('Target.createTarget', { url: 'about:blank', width: v.w, height: v.h, browserContextId: this.contextId });
    this.targetId = t.targetId;
    this.cdp = new Cdp(`ws://127.0.0.1:${run.port}/devtools/page/${t.targetId}`);
    await this.cdp.ready;
    const c = this.cdp;
    c.on('Fetch.requestPaused', (p) => this.onRequest(p));
    c.on('Runtime.exceptionThrown', (p) => {
      const d = p.exceptionDetails || {};
      this.problem(`script error: ${(d.exception && (d.exception.description || d.exception.value)) || d.text} ${d.url ? '(' + d.url.split('/').pop() + ':' + d.lineNumber + ')' : ''}`.slice(0, 200));
    });
    c.on('Runtime.consoleAPICalled', (p) => {
      if (p.type !== 'error') return;
      const msg = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      if (/^API Error:|Failed to load resource/.test(msg)) return; // already counted as a request
      if (this.ctx.expectedError?.test(msg)) return; // the story takes the server away
      this.problem(`console.error: ${msg}`.slice(0, 200));
    });
    await Promise.all([c.send('Page.enable'), c.send('Runtime.enable'), c.send('Log.enable').catch(() => {})]);
    await c.send('Emulation.setDeviceMetricsOverride', { width: v.w, height: v.h, deviceScaleFactor: 1, mobile: !!v.mobile });
    if (v.mobile) await c.send('Emulation.setTouchEmulationEnabled', { enabled: true }).catch(() => {});
    if (v.ua) await c.send('Emulation.setUserAgentOverride', { userAgent: v.ua });
    await c.send('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }).catch(() => {});
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: seedScript(authed, this.player) });
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_HELPERS });
    await c.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  }
  async onRequest(p) {
    const { requestId, request } = p;
    const c = this.cdp;
    const fulfill = (r) => {
      const body = Buffer.isBuffer(r.body) ? r.body : Buffer.from(String(r.body ?? ''));
      const headers = [{ name: 'Content-Type', value: r.type || 'text/plain' }, { name: 'Cache-Control', value: 'no-store' }];
      for (const [k, val] of Object.entries(r.headers || {})) headers.push({ name: k, value: String(val) });
      return c.send('Fetch.fulfillRequest', { requestId, responseCode: r.status, responseHeaders: headers, body: body.toString('base64') }).catch(() => {});
    };
    try {
      const url = new URL(request.url);
      if (url.origin !== ORIGIN) {
        // The one outside file the app asks for by design (Google's sign-in button): an empty script.
        if (url.hostname === 'accounts.google.com') return void (await fulfill({ status: 200, type: 'text/javascript', body: '' }));
        this.problem(`outside request blocked: ${request.method} ${url.origin}${url.pathname}`);
        return void (await c.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {}));
      }
      this.reqLog.push(`${request.method} ${url.pathname}${url.search.slice(0, 40)}`);
      if (this.reqLog.length > 10) this.reqLog.shift();
      const query = Object.fromEntries(url.searchParams);
      const hdr = (n) => Object.entries(request.headers || {}).find(([k]) => k.toLowerCase() === n)?.[1];
      let body = request.postData;
      if (body && /json/.test(hdr('content-type') || '')) { try { body = JSON.parse(body); } catch { /* keep text */ } }
      const r = route({ method: request.method, path: url.pathname, query, body, range: hdr('range'), auth: hdr('authorization'), type: p.resourceType }, this.ctx);
      if (r?.hold) {
        if (this.ctx.pendingSio && r.name === 'sio') { const b = this.ctx.pendingSio; this.ctx.pendingSio = null; return void (await fulfill({ status: 200, type: 'text/plain; charset=UTF-8', body: b })); }
        this.held.set(r.name, fulfill); // a long poll: answered when something releases it, else open
        return;
      }
      if (r) {
        if (r.drop) { this.held.delete(r.drop); this.ctx.pendingSio = null; } // a new connection: the old one's poll is over
        if (r.release) {
          const f = this.held.get(r.release.name);
          if (f) { this.held.delete(r.release.name); await f({ status: 200, type: 'text/plain; charset=UTF-8', body: r.release.body }); }
          else this.ctx.pendingSio = r.release.body;
        }
        if (r.delayMs) await sleep(r.delayMs);
        if (r.status >= 400 && !r.expected) this.problem(`request answered ${r.status}: ${request.method} ${url.pathname}`);
        return void (await fulfill(r));
      }
      const s = request.method === 'GET' || request.method === 'HEAD' ? staticFile(this.run.dist, url.pathname) : null;
      if (s && request.method === 'GET') {
        const S = serverOf(this.ctx);
        S.files.push(url.pathname);
        if (S.goneFile?.(url.pathname)) return void (await fulfill({ status: 404, type: 'text/plain', body: 'gone' }));
        if (S.slowFile?.test(url.pathname)) await S.slowUntil;
      }
      if (s) return void (await fulfill(s));
      const isPage = request.method === 'GET' && !path.extname(url.pathname) && !url.pathname.startsWith('/api/');
      if (isPage) return void (await fulfill(staticFile(this.run.dist, '/')));
      this.problem(`unknown request (no fixture, no file): ${request.method} ${url.pathname}`);
      await fulfill({ status: 404, type: 'application/json', body: '{"error":"unknown in the screen test"}' });
    } catch (e) {
      this.problem(`interception failed: ${e.message}`);
      await c.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {});
    }
  }
  async ev(expr, awaitPromise = false) {
    const r = await this.cdp.send('Runtime.evaluate', { expression: expr, awaitPromise, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page script: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  }
  async go(hash) { await this.cdp.send('Page.navigate', { url: `${ORIGIN}/${hash}` }); }
  async waitFor(name, cond, ms = 5000) {
    ms = scaled(ms);
    const ok = await this.ev(`__t.waitUntil(${JSON.stringify(cond)}, ${ms})`, true).catch(() => false);
    if (!ok) throw new Error(`not shown within ${ms / 1000}s: ${name}`);
  }
  has(spec) { return this.ev(`__t.has(${JSON.stringify(spec)})`).catch(() => false); }
  async click(name, spec) {
    await this.waitFor(`${name} (to press)`, `__t.has(${JSON.stringify(spec)})`, 3000);
    if (!(await this.ev(`__t.click(${JSON.stringify(spec)})`))) throw new Error(`cannot press ${name}`);
  }
  async clickCard(title) {
    await this.waitFor(`poster "${title}"`, `__t.card(${JSON.stringify(title)})`, 4000);
    await this.ev(`__t.clickCard(${JSON.stringify(title)})`);
  }
  /** The server tells the page something over its socket (the waiting poll is answered). */
  async push(event, data) {
    await waitNode(() => this.ctx.sioAcked && this.held.has('sio'), 5000, 'the page listens on its socket');
    const answer = this.held.get('sio');
    this.held.delete('sio');
    await answer({ status: 200, type: 'text/plain; charset=UTF-8', body: `42${JSON.stringify([event, data])}` });
  }
  async key(key, code) {
    const base = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }
  async shot(name) {
    const r = await this.cdp.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(this.run.out, `${name}-${this.v.id}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  }
  async close() {
    this.cdp?.close();
    await this.run.browser.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
    await this.run.browser.send('Target.disposeBrowserContext', { browserContextId: this.contextId }).catch(() => {});
  }
}

const KEYS = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, Escape: 27 };
const NAV = { name: 'tab "Home"', spec: 'Home', full: true };

/** What the new player shows has names and pictures of its own. */
const nameOf = (p, name) => (p.player ? `${name}-${p.player}` : name);
/** The new player was asked for: it is the one that was loaded. */
function usedNewPlayer(p) {
  const last = p.results[p.results.length - 1];
  if (!last) return; // nothing to do at this size
  const { files } = serverOf(p.ctx);
  if (!files.some((f) => f.includes('/ownKit-'))) last.problems.push('the new player was not loaded');
  if (files.some((f) => f.includes('/libraryKit-'))) last.problems.push('the old player was loaded as well');
}

/** One screen: run `go`, wait for its sign, look at it, take the picture. Never throws. */
async function screen(p, name, go, sign, must = [], opts = {}) {
  name = nameOf(p, name);
  p.cur = name;
  const t0 = Date.now();
  const before = p.problems.length;
  try {
    await go();
    await p.waitFor(`sign of ${name}`, sign, opts.ms || 5000);
    for (const bad of await p.ev(`__t.audit(${JSON.stringify(must.filter((m) => !(p.v.tv && m.notTv)))})`)) p.problem(bad);
    if (p.v.tv && !opts.noFocus) await tvFocus(p);
  } catch (e) {
    let shows = '';
    if (/not shown within/.test(e.message)) shows = await p.ev(`(document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 140)`).then((t) => ` | on screen: "${t}"`, () => '');
    p.problem(e.message + shows);
  }
  try { await p.shot(name); } catch (e) { p.problem(`no picture: ${e.message}`); }
  p.results.push({ screen: name, ms: Date.now() - t0, problems: p.problems.slice(before).filter((x) => x.screen === name).map((x) => x.msg) });
}

/** TV mode: an arrow key moves the focus ring (class "focused") to another element on screen. */
async function tvFocus(p) {
  const first = await p.ev('__t.focused()');
  let last = first;
  for (const k of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
    await p.key(k, KEYS[k]);
    const cond = `(function(){var f=__t.focused();return !!f&&f.key!==${JSON.stringify(first ? first.key : '')};})()`;
    const moved = await p.ev(`__t.waitUntil(${JSON.stringify(cond)}, ${scaled(700)})`, true);
    last = await p.ev('__t.focused()');
    if (moved) break;
  }
  if (!last) p.problem('TV: no element has the focus ring after arrow keys');
  else if (first && last.key === first.key) p.problem('TV: arrow keys do not move the focus');
  else if (!last.inside) p.problem('TV: the focused element lies outside the screen');
}

// ---- The screens ----------------------------------------------------------------------------
const HOME_SIGN = `!!__t.card(${JSON.stringify(SIGNS.movie)})`;
const chipOn = (label) => `__t.has({sel:'[data-active="true"]',text:${JSON.stringify(label)}}) || __t.has({sel:'button[data-default-focus="true"]',text:${JSON.stringify(label)}})`;
// The TV page's button says Play (or Resume), and its label may carry more: match a part.
const playLabel = (p) => (p.v.tv ? { text: 'Play', has: true, sel: 'button,[data-focusable]' } : 'Play Movie');
const LIVE_SIGN = `(__t.text(${JSON.stringify(SIGNS.channel)}) || __t.text('Evening Bulletin'))`;
const BACK = { sel: '[aria-label="Back"]' };

async function toHome(p) {
  if (await p.has(BACK)) await p.ev(`__t.click(${JSON.stringify(BACK)})`);
  await p.click('tab "Home"', 'Home').catch(() => {});
  const ok = await p.ev(`__t.waitUntil(${JSON.stringify(HOME_SIGN)}, ${scaled(2500)})`, true).catch(() => false);
  if (!ok) { // stuck somewhere: start the page again
    await afterReload(p);
  }
}

const SESSIONS = {
  signin: async (p) => {
    await p.open(false);
    const tv = p.v.tv;
    await screen(p, 'signin', () => p.go('#/login'), tv ? `__t.text(${JSON.stringify(DEVICE_CODE)})` : `__t.has({sel:'input[type="email"]'})`,
      tv ? [{ name: 'authorization code (the card must fit, no scrolling)', spec: { sel: 'div,span,p,code', text: DEVICE_CODE }, full: true }] : [{ name: 'e-mail field', spec: { sel: 'input[type="email"]' } }, { name: 'password field', spec: { sel: 'input[type="password"]' } }, { name: 'submit button', spec: { sel: 'button[type="submit"]' } }],
      { noFocus: true });
  },
  browse: async (p) => {
    await p.open(true);
    await screen(p, 'home', () => p.go('#/'), HOME_SIGN, [NAV, { name: 'a poster', spec: { sel: '[data-focusable]', text: SIGNS.movie, has: true }, notTv: true }]);
    await screen(p, 'movies', async () => { await toHome(p); await p.click('Movies', 'Movies'); }, chipOn('Movies'), [NAV]);
    // The story is on the TV's start page too: there the cast says that the film's page is open.
    await screen(p, 'film', async () => { await p.clickCard(SIGNS.movie); }, p.v.tv ? `__t.text('Cast & crew')` : `__t.text(${JSON.stringify(SIGNS.movieStory)})`,
      [{ name: 'Back button', spec: BACK, full: true, notTv: true }, { name: 'Play button', spec: playLabel(p) }]);
    await screen(p, 'series', async () => { await toHome(p); await p.click('Series', 'Series'); await p.clickCard(SIGNS.series); },
      `__t.text(${JSON.stringify(SIGNS.episode)}) && __t.text('Season 1')`, [{ name: 'Back button', spec: BACK, full: true, notTv: true }, { name: 'Season 1 tab', spec: 'Season 1', has: true }]);
    await screen(p, 'live', async () => {
      await toHome(p); await p.click('Live TV', 'Live TV');
      // Phones show the categories first: open All Channels to see the channels.
      await p.waitFor('Live TV view', `${LIVE_SIGN} || __t.has({text:'All Channels',has:true})`);
      if (!(await p.ev(LIVE_SIGN))) await p.click('All Channels', { text: 'All Channels', has: true });
    }, `__t.text(${JSON.stringify(SIGNS.channel)}) || __t.text('Evening Bulletin')`, [NAV]);
    await screen(p, 'sports', async () => { await toHome(p); await p.click('Sports', 'Sports'); }, `__t.text(${JSON.stringify(SIGNS.game)})`, [NAV]);
    await screen(p, 'search', async () => {
      await toHome(p); await p.click('Search', 'Search');
      await p.waitFor('search box', `__t.type('harbour')`, 4000);
    }, `(__t.text(${JSON.stringify(SIGNS.movie)}) || !!__t.card(${JSON.stringify(SIGNS.movie)})) && !__t.has({sel:'[aria-label="Back"]'})`, [NAV, { name: 'search box', spec: { sel: 'input[type="search"],input[type="text"],input:not([type])' } }]);
    await screen(p, 'mylist', async () => { await toHome(p); await p.click('My List', 'My List'); },
      `__t.has({sel:'h2',text:'My List'}) && (__t.text(${JSON.stringify(SIGNS.listed)}) || !!__t.card(${JSON.stringify(SIGNS.listed)}))`, [NAV]);
    await screen(p, 'filters', async () => { await toHome(p); await p.click('Filters', { sel: 'button', text: 'Filters', has: true }); },
      `__t.has({sel:'[role="dialog"]'}) && __t.text('Genre')`, [{ name: 'filters panel', spec: { sel: '[role="dialog"]' }, full: true }]);
  },
  player: async (p) => {
    await p.open(true);
    await screen(p, 'player', async () => {
      await p.go('#/');
      await p.waitFor('Home', HOME_SIGN, 6000);
      await p.clickCard(SIGNS.movie);
      await p.click('Play button', playLabel(p));
      await p.waitFor('the player', `!!document.querySelector('[data-control="play-pause"]')`, 6000);
      // Controls show when the pointer moves (or a key is pressed on a TV).
      for (let i = 0; i < 2; i++) await p.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(p.v.w / 2) + i * 5, y: Math.round(p.v.h / 2) });
      if (p.v.tv) await p.key('ArrowUp', KEYS.ArrowUp);
    }, `__t.has({sel:'[data-control="play-pause"]'})`, [{ name: 'play/pause button', spec: { sel: '[data-control="play-pause"]' }, full: true }, { name: 'title', spec: { sel: 'h2', text: SIGNS.movie } }], { noFocus: true });
    const media = await p.ev(`(function(){var v=document.querySelector('video');return v?(v.error?'media error '+v.error.code:'ok'):'no video element';})()`).catch(() => 'unknown');
    if (media !== 'ok') { p.problem(`player: ${media}`); p.results[p.results.length - 1].problems.push(`player: ${media}`); }
  },
  admin: async (p) => {
    await p.open(true);
    if (p.v.tv) return; // no Admin page on a TV (the remote cannot use it)
    await screen(p, 'admin', () => p.go('#/admin'), `(__t.text('All good') || __t.text('Something needs a look')) && __t.text('Watching now')`, [{ name: 'Watching now', spec: { sel: 'h2', text: 'Watching now' } }]);
    // What only the owner can do comes first, each matter once: its duplicates are hidden, other trouble is not.
    await screen(p, 'admin-notices', async () => {
      p.ctx.ownerIsNeeded = true;
      await p.waitFor('the notices', `__t.text('Something needs a look') && document.body.innerText.includes('Ask the provider whether it is still valid.')`, 15000);
      const rows = await p.ev(`Array.from(document.querySelectorAll('section')).filter(function(s){var h=s.querySelector('h2');return h&&h.innerText==='Needs you';}).flatMap(function(s){return Array.from(s.querySelectorAll('li button'));}).map(function(b){return b.innerText;})`);
      p.ctx.ownerIsNeeded = false;
      const wanted = ['The provider does not accept', 'The nightly backup fails', 'The provider wants fewer requests', 'Sample job failed'];
      if (rows.length !== wanted.length || !wanted.every((text, i) => rows[i].startsWith(text))) throw new Error(`"Needs you" shows ${JSON.stringify(rows)}`);
    }, `__t.text('Watching now')`);
    await screen(p, 'settings', async () => {
      await p.click('Server', { sel: 'button', text: 'Server' });
      await p.click('Settings & jobs', { sel: 'button', text: 'Settings & jobs' });
    }, `__t.text(${JSON.stringify(SIGNS.setting)})`, [{ name: 'a setting', spec: { text: SIGNS.setting, has: true } }]);
    // A channel with a wrong TV guide gets another channel's: what is on in it is seen before it is saved.
    await screen(p, 'channel-guide', async () => {
      const box = 'input[aria-label="Search a channel by name"]';
      const press = (text) => p.click(text, { sel: 'button', text });
      await press('Content');
      await press('Categories & titles');
      await p.waitFor('the category', `__t.text('Sample Channels')`, 3000);
      await p.ev(`__t.clickDeep('Sample Channels')`);
      await press('Edit Demo One');
      await press("Another channel's");
      await p.waitFor('the search', `__t.has({sel:${JSON.stringify(box)}})`, 3000);
      await p.ev(`__t.type('two', ${JSON.stringify(box)})`);
      await p.click('the channel', { sel: 'button', text: 'Demo Two', has: true });
      await p.waitFor('what is on', `__t.text('On now: Evening Bulletin')`, 3000);
      await press('Save');
    }, `__t.text("TV guide: another channel's")`, [{ name: 'the channel', spec: { text: 'Demo One', has: true } }]);
  },
};
// ---- Flows: what the owner met, played through. Each fails without the fix that came with it. -------
const VIDEO = `document.querySelector('video')`;
const VIDEO_PLAYING = `(function(){var v=${VIDEO};return !!v&&!v.error&&v.readyState>=3&&v.currentTime>0.5;})()`;

/** What the video element says, for a failure's words. */
async function videoState(p) {
  const st = await p.ev(`(function(){var v=${VIDEO};return v?JSON.stringify({ready:v.readyState,net:v.networkState,t:v.currentTime,paused:v.paused,err:v.error?v.error.code:0,src:String(v.currentSrc||'').replace(/^.*\\//,'').slice(0,40)}):'no video element';})()`).catch(() => 'unknown');
  return st;
}
/** waitFor that adds the video's state and the media requests seen to the words of a failure. */
async function waitVideo(p, S, name, cond, ms) {
  try { await p.waitFor(name, cond, ms); } catch (e) {
    throw new Error(`${e.message} | video: ${await videoState(p)} | media asked: ${S.proxy.map((x) => `${x.t}@${x.from}`).join(' ') || 'none'}`);
  }
}
/** The account's volume (fixtures.mjs USER): each video starts with it, and nothing else is saved over it. */
async function soundIsKept(p, S) {
  await sleep(700); // a changed volume is saved after half a second
  const volume = await p.ev(`${VIDEO}.volume`);
  const saved = S.saved.filter((x) => x.volume !== undefined).map((x) => x.volume);
  if (volume !== USER.preferences.volume || saved.length) throw new Error(`the video plays at volume ${volume}, not the account's ${USER.preferences.volume}; saved: ${saved.join(', ') || 'none'}`);
}
/** One flow: its result row and picture, like a screen's. Never throws. */
async function flow(p, name, run) {
  name = nameOf(p, name);
  p.cur = name;
  const t0 = Date.now();
  const before = p.problems.length;
  try { await run(); } catch (e) {
    const toasts = await p.ev(`[].slice.call(document.querySelectorAll('.ui-toast')).map(function(t){return t.innerText.replace(/\\s+/g,' ').slice(0,60);}).join(' / ')`).catch(() => '');
    p.problem(`${e.message} | video: ${await videoState(p)} | toasts: ${toasts || 'none'} | last requests: ${p.reqLog.join(' ; ')}`);
  }
  try { await p.shot(name); } catch (e) { p.problem(`no picture: ${e.message}`); }
  p.results.push({ screen: name, ms: Date.now() - t0, problems: p.problems.slice(before).filter((x) => x.screen === name).map((x) => x.msg) });
}
/** Waits (in this script) for something the invented server saw. */
async function waitNode(cond, ms, what) {
  ms = scaled(ms);
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (cond()) return; await sleep(40); }
  throw new Error(`not seen within ${ms / 1000}s: ${what}`);
}
/** An error toast on screen fails the flow, with its words. */
async function noErrorToast(p) {
  const shown = await p.ev(`(function(){var e=__t.find({sel:'.ui-toast--error'})[0];return e?e.innerText.replace(/\\s+/g,' ').slice(0,100):'';})()`);
  if (shown) throw new Error(`an error is shown: "${shown}"`);
}
/** Live TV with its channels listed (phones: All Channels first), from wherever the page is. */
async function openChannels(p) {
  const seen = `${LIVE_SIGN} || __t.has({text:'All Chann',has:true})`;
  await p.click('Live TV', 'Live TV');
  // A slow page may have missed the press: once more.
  if (!(await p.ev(`__t.waitUntil(${JSON.stringify(seen)}, ${scaled(4000)})`, true))) await p.click('Live TV', 'Live TV');
  await p.waitFor('Live TV view', seen);
  // The first view names programmes (phones: categories); the channels' own names are under All Channels.
  // Always pressed: the list can show for a moment before the guide comes and What's On takes its place.
  if (!p.v.tv) await p.click('All Channels', { text: 'All Chann', has: true });
  await p.waitFor('the channel list', `__t.text(${JSON.stringify(SIGNS.channel)})`);
}
async function toLive(p) {
  await p.go('#/');
  await p.waitFor('Home', HOME_SIGN, 6000);
  await openChannels(p);
}
async function pressChannel(p, name) {
  await p.waitFor(`channel ${name} (to press)`, `__t.text(${JSON.stringify(name)})`, 3000);
  if (!(await p.ev(`__t.clickDeep(${JSON.stringify(name)})`))) throw new Error(`cannot press ${name}`);
}
/** The page starts anew (a reload swaps the frame under the connection): about:blank, then the address again; kept data (IndexedDB) stays. */
async function afterReload(p) {
  await p.cdp.send('Page.navigate', { url: 'about:blank' });
  await sleep(150);
  await p.cdp.send('Page.navigate', { url: `${ORIGIN}/#/` });
  const t0 = Date.now();
  for (;;) {
    try { await p.waitFor('Home after the reload', HOME_SIGN, 8000); return; } catch (e) {
      if (Date.now() - t0 > scaled(14000)) throw e;
      await sleep(200);
    }
  }
}
/** The channel plays on its NEW link: the server saw it, nothing is shown as an error, no reload. */
async function playsNewLink(p, S, token) {
  try {
    await waitNode(() => S.live.some((x) => x.ok && x.t === token), 10000, `the new link ${token} was asked for`);
  } catch (e) {
    const shown = await p.ev(`(function(){var e=__t.find({sel:'.ui-toast'})[0];return e?e.innerText.replace(/\\s+/g,' ').slice(0,80):'';})()`);
    throw new Error(`${e.message} (links asked: ${S.live.map((x) => `${x.t}${x.ok ? '' : ' refused'}`).join(', ') || 'none'}; shown: "${shown}")`);
  }
  await sleep(300); // an error would show now
  await noErrorToast(p);
  if (!(await p.ev('window.__still === 1'))) throw new Error('the page was reloaded');
}

/** The picture's size is changed twice, quickly: two saves. */
async function pictureSize(p, S) {
  S.saveDelay = 200;
  const size = { sel: 'button', text: 'Picture: ', has: true, all: true };
  await p.click('picture size', size);
  await sleep(60);
  await p.click('picture size', size);
  await sleep(1600);
  const saves = S.saved.filter((x) => x.videoFitMode).length;
  if (saves !== 2) throw new Error(`the picture's size was saved ${saves} times for 2 presses`);
}

const FLOW_SESSIONS = {
  // The page is open on Live TV, the server restarts (its old links answer 401), a channel is pressed:
  // it plays the new link, no reload, no error. With the code of 7257726 the old link played and the
  // 401 was shown as an error: nothing asked for a new one (no `g1c1` request, an error toast).
  'flow-restart': async (p) => {
    const S = serverOf(p.ctx); S.versioned = true;
    await p.open(true);
    await flow(p, 'restart', async () => {
      await toLive(p);
      await p.ev('window.__still = 1');
      restartServer(p.ctx);
      await pressChannel(p, SIGNS.channel);
      await playsNewLink(p, S, 'g1c1');
      await soundIsKept(p, S);
    });
  },
  // The same after a reload, with the old list still kept in the browser: the new list comes slowly
  // (1.5 s), the channel pressed meanwhile waits for it. With 7257726 the kept list's old link played.
  'flow-reload': async (p) => {
    const S = serverOf(p.ctx); S.versioned = true;
    await p.open(true);
    await flow(p, 'restart-reload', async () => {
      await toLive(p);
      await waitNode(() => S.channelAsks >= 1, 5000, 'the channel list was asked for');
      await sleep(400); // kept in the browser
      restartServer(p.ctx);
      S.channelDelay = 1500;
      await afterReload(p);
      await openChannels(p);
      await p.ev('window.__still = 1');
      await pressChannel(p, SIGNS.channel);
      await playsNewLink(p, S, 'g1c1');
    });
  },
  // A film plays; the server refuses the link in the middle (403): it goes on at the same place with a
  // new link, also when the server is away the first time that one is asked for. The invented server gives the first link 30 s, holds the next range (a jump to 40 s asks for it), and answers it 403.
  'flow-refused': async (p) => {
    const S = serverOf(p.ctx); S.limitMedia = true;
    await p.open(true);
    await flow(p, 'film-refused', async () => {
      await p.go('#/');
      await p.waitFor('Home', HOME_SIGN, 6000);
      await p.clickCard(SIGNS.movie);
      await p.click('Play button', playLabel(p));
      await waitVideo(p, S, 'the film plays', VIDEO_PLAYING, 10000);
      await waitNode(() => p.held.has('media'), 10000, 'the player asked for more of the film');
      await waitVideo(p, S, '3 s played', `${VIDEO}.currentTime >= 3`, 8000);
      // Jump past what the first link gave (30 s): the player needs the rest, which the server holds.
      // (Chrome keeps waiting on the request it has under way for a part this near, so that one is refused.)
      const refuse = p.held.get('media'); p.held.delete('media');
      await p.ev(`${VIDEO}.currentTime = 40`);
      const at = 40;
      S.linkDown = 1;
      await refuse({ status: 403, type: 'text/plain', body: 'link refused' });
      await waitNode(() => S.proxy.some((x) => x.t === 'demo-media-2'), 8000, 'the film was asked for with a new link');
      if (S.linkDown) throw new Error('the new link was not asked for while the server was away');
      await p.waitFor(`the film goes on at ${at} s`, `(function(){var v=${VIDEO};return !!v&&!v.error&&v.currentTime>=${at - 1};})()`, 3500);
      await noErrorToast(p);
    });
  },
  // An episode ends: the next one is offered (button in the last seconds) and starts by itself.
  // Home goes on with the show, once.
  'flow-next': async (p) => {
    const S = serverOf(p.ctx);
    await p.open(true);
    await flow(p, 'next-episode', async () => {
      await p.go('#/');
      await p.waitFor('Home', HOME_SIGN, 6000);
      await p.click('Series', 'Series');
      await p.clickCard(SIGNS.series);
      await p.waitFor('the episodes', `__t.text(${JSON.stringify(SIGNS.episode)})`, 6000);
      if (!(await p.ev(`__t.clickDeep(${JSON.stringify(SIGNS.episode)})`))) throw new Error('cannot press the first episode');
      if (!(await p.ev(`__t.waitUntil(${JSON.stringify(`!!${VIDEO}`)}, ${scaled(2500)})`, true))) await p.click('Play', { sel: 'button', text: 'Play', has: true });
      await waitVideo(p, S, 'the episode plays', VIDEO_PLAYING, 10000);
      await soundIsKept(p, S);
      await p.ev(`${VIDEO}.currentTime = 31`);
      await p.waitFor('the button for the next episode', `__t.has({sel:'button',text:'Next episode',has:true})`, 5000);
      await p.ev(`(function(){var v=${VIDEO};v.currentTime=v.duration-0.4;})()`);
      await p.waitFor('the next episode starts', `__t.has({sel:'.ui-toast',text:'Salt Wind',has:true})`, 8000);
      await afterReload(p);
      if (p.v.tv) {
        // Its card is pressed and there is no link: Home stays as it is, without a page more to go Back through.
        p.ctx.expectedError = /Request failed: 503/;
        await p.waitFor('the card of the next episode', `!!__t.card('Salt Wind')`, 6000);
        S.linkDown = 1;
        await p.ev(`__t.clickCard('Salt Wind')`);
        await p.waitFor('word of the failed link', `__t.has({sel:'.ui-toast--error'})`, 5000);
        if (await p.ev('(history.state || {}).depth > 0')) throw new Error('a page was opened though nothing plays');
      }
      // The one title being watched: Home's big picture, and the row under it starts with the second one. On a TV
      // the picture is of the title the remote is on, so there it is the row's only card.
      const row = `__t.find({sel:'h1,h2,h3,h4',text:'Continue Watching',has:true}).length`;
      if (p.v.tv) {
        await p.waitFor('Continue Watching with the show', `${row} === 1 && __t.has({sel:'[data-focusable]',text:'Salt Wind',has:true})`, 6000);
      } else {
        await p.waitFor('Home goes on with the second episode', `__t.has({sel:'h2',text:${JSON.stringify(SIGNS.series)}}) && __t.has({sel:'span',text:'Salt Wind',has:true})`, 6000);
        if (await p.ev(row)) throw new Error(`${SIGNS.series} is in Continue Watching twice: the big picture and the row`);
      }
    });
  },
  // A channel that is not there: asked for 5 times in 8 s, then the panel with "Try again" focused, which plays it once it is there.
  'flow-gone': async (p) => {
    const S = serverOf(p.ctx); S.liveGone = true;
    await p.open(true);
    await flow(p, 'channel-gone', async () => {
      await toLive(p);
      await pressChannel(p, SIGNS.channel);
      const button = `(function(){var e=document.activeElement;return !!e&&e.innerText==='Try again';})()`;
      await p.waitFor('the panel with its button focused', button, 15000);
      // Who asked says whose request it is: hls.js (XHR, Fetch) or the browser's own player (Media).
      const asked = () => `${S.live.length} times: ${S.live.map((x) => `${((x.at - S.live[0].at) / 1000).toFixed(1)} s ${x.by}`).join(', ')}`;
      if (S.live.length !== 5) throw new Error(`the channel was asked for ${asked()}`);
      await sleep(1500);
      if (S.live.length !== 5) throw new Error(`it is still asked for after giving up, ${asked()}`);
      S.liveGone = false;
      await p.key('Enter', KEYS.Enter);
      await waitNode(() => S.live.length > 5, 5000, 'the channel is asked for again');
      await p.waitFor('the panel goes', `!document.querySelector('[data-problem]')`, 3000);
    });
  },
  // The guide shows for a channel (what is on now).
  'flow-guide': async (p) => {
    await p.open(true);
    await flow(p, 'live-guide', async () => {
      // It fails at first (the network is not back yet): looking at the page again asks again.
      const S = serverOf(p.ctx);
      S.guideDown = true;
      await toLive(p);
      await sleep(300);
      // Then the server is there and has no guide yet: that is not taken for the guide.
      const look = `document.dispatchEvent(new Event('visibilitychange'))`;
      S.guideDown = false; S.guideEmpty = true;
      await p.ev(look);
      await sleep(300);
      S.guideEmpty = false;
      await p.ev(look);
      await p.waitFor('the guide of the first channel', `__t.text('Evening Bulletin 1')`, 6000);
    });
  },
  // The sign-in expires while the page is open: the next request gets a new one, the screen stays as it
  // is (same page, the typed words kept, results shown), no sign-in page.
  'flow-expired': async (p) => {
    const S = serverOf(p.ctx); S.validToken = FAKE_TOKEN;
    await p.open(true);
    await flow(p, 'sign-in-expired', async () => {
      await p.go('#/');
      await p.waitFor('Home', HOME_SIGN, 6000);
      await p.click('Search', 'Search');
      await p.waitFor('search box', `__t.type('harbour')`, 4000);
      await p.waitFor('first results', `__t.text(${JSON.stringify(SIGNS.movie)})`, 5000);
      S.validToken = FAKE_TOKEN_2; // the server no longer takes the old one
      await p.ev(`__t.type('copper')`);
      await p.waitFor('results after the refresh', `__t.text(${JSON.stringify(SIGNS.listed)})`, 6000);
      if (S.refreshes < 1) throw new Error('the sign-in was not refreshed');
      const st = JSON.parse(await p.ev(`JSON.stringify({ token: localStorage.getItem('auth_token'), hash: location.hash, login: !!document.querySelector('input[type="password"]'), typed: (__t.find({sel:'input[type="search"],input[type="text"],input:not([type])'})[0] || {}).value })`));
      if (st.token !== FAKE_TOKEN_2) throw new Error('the new sign-in was not kept');
      if (st.login || /login/.test(st.hash)) throw new Error(`sent to the sign-in page (${st.hash})`);
      if (st.typed !== 'copper') throw new Error(`the typed words were lost ("${st.typed}")`);
      await noErrorToast(p);
      // The session ends while the account is being read: that late answer must not sign the viewer in again.
      S.profileDelay = 700;
      const asks = S.profileAsks;
      const sockets = S.sockets;
      await p.ev(`window.dispatchEvent(new Event('focus'))`);
      await waitNode(() => S.profileAsks > asks, 3000, 'the account was asked for');
      await p.ev(`window.dispatchEvent(new Event('auth-expired'))`);
      await sleep(1000);
      if (await p.ev(`localStorage.getItem('auth_user')`)) throw new Error('the last viewer is stored again after the session ended');
      if (S.sockets <= sockets) throw new Error('the socket still belongs to the last viewer');
    });
  },
  // Play is pressed, the link is slow, the viewer goes Back: nothing opens by itself, and another film opened
  // meanwhile is the one that plays. Then the picture's size is changed twice, quickly: two saves, not an endless exchange.
  'flow-late': async (p) => {
    const S = serverOf(p.ctx);
    await p.open(true);
    await flow(p, 'late-answer', async () => {
      await p.go('#/');
      await p.waitFor('Home', HOME_SIGN, 6000);
      await p.clickCard(SIGNS.movie);
      S.linkDelay = 1500;
      await p.click('Play button', playLabel(p));
      await waitNode(() => S.movieLinks === 1, 5000, 'the first film was asked for');
      const pressed = Date.now();
      S.linkDelay = 0;
      await p.ev('window.history.back()');
      await sleep(300);
      await p.clickCard(SIGNS.listed);
      await p.waitFor('the second film', `__t.has(${JSON.stringify(playLabel(p))})`);
      await sleep(Math.max(0, pressed + 2000 - Date.now()));
      if (await p.ev(`!!${VIDEO}`)) throw new Error('the film left before it opened plays by itself');
      await p.click('Play button', playLabel(p));
      await waitVideo(p, S, 'the second film plays', VIDEO_PLAYING, 10000);
      if (p.v.mobile) {
        // Turned on its side and back: the same player goes on.
        await p.ev(`${VIDEO}.__mine = 1`);
        for (const [width, height] of [[p.v.h, p.v.w], [p.v.w, p.v.h]]) {
          await p.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
          await sleep(200);
          if (!(await p.ev(`${VIDEO} && ${VIDEO}.__mine === 1 && !${VIDEO}.paused`))) throw new Error(`the film stopped or began again at ${width}x${height}`);
          for (const bad of await p.ev('__t.audit([])')) p.problem(`turned to ${width}x${height}: ${bad}`);
        }
      }
      if (!p.v.tv && !p.v.mobile) await pictureSize(p, S); // the button is in a menu there
      // The film ends: back to its page, as in the TV app.
      await p.ev(`(function(){var v=${VIDEO};v.currentTime=v.duration-0.4;})()`);
      await p.waitFor('the film\'s page after its end', `!${VIDEO} && __t.has(${JSON.stringify(p.v.tv ? { sel: 'h1,h2', text: SIGNS.listed } : BACK)})`, 6000);
    });
  },
  // Another provider profile is switched on: Home shows its titles, also when another tab heard of it first
  // (the stored mark is shared). A Home that then fails to load leaves the rows on screen.
  'flow-profile': async (p) => {
    const S = serverOf(p.ctx);
    p.ctx.expectedError = /^Failed to load Home/;
    await p.open(true);
    await flow(p, 'profile-switch', async () => {
      await p.go('#/');
      await p.waitFor('Home', HOME_SIGN, 6000);
      await p.ev(`Math.random = function () { return 0; }; localStorage.setItem('config_hash', 'h2')`); // no wait of up to 5 s
      S.profile = 1;
      await p.push('config_changed', { hash: 'h2' });
      const has = (n) => `!!__t.card(${JSON.stringify(SIGNS.profiles[n - 1])})`;
      await p.waitFor('a title of the new profile', has(1), 5000);
      // Switched while the connection was gone (asleep): the page hears of nothing, and asks when it is back.
      S.profile = 2;
      await p.ev(`window.dispatchEvent(new Event('socket-reconnected'))`);
      await p.waitFor('a title of the profile switched to meanwhile', has(2), 5000);
      // Two hours later the page is looked at again: Home is asked for anew, and stays where it was scrolled to.
      S.profile = 3;
      const pane = `document.getElementById('app-content-scroll')`;
      // On a TV the remote does that: it is on the second row's first title, which then leaves the row.
      if (p.v.tv) {
        await p.key('ArrowDown', KEYS.ArrowDown);
        await p.waitFor('the second row at the top', `${pane}.scrollTop > 50`, 3000);
        await sleep(600);
      } else await p.ev(`${pane}.scrollTop = 150`);
      const at = await p.ev(`${pane}.scrollTop`);
      await p.ev(`(function(){var now=Date.now;Date.now=function(){return now.call(Date)+7200000;};document.dispatchEvent(new Event('visibilitychange'));})()`);
      await p.waitFor('a new title after two hours', has(3), 5000);
      await sleep(500); // a jump would be under way
      const now = await p.ev(`${pane}.scrollTop`);
      if (Math.abs(now - at) > 1) throw new Error(`Home jumped from ${at} to ${now}`);
      const shown = has(3);
      S.homeDown = true;
      const asks = S.homeAsks;
      await p.push('config_changed', { hash: 'h3' });
      await waitNode(() => S.homeAsks > asks, 5000, 'Home was asked for again');
      await sleep(500);
      if (!(await p.ev(shown))) throw new Error('Home lost its rows when the server did not answer');
    });
  },
  // A TV gets a film from a phone, from the middle; the film chosen after it starts at its own beginning.
  'flow-cast': async (p) => {
    if (!p.v.tv) return; // only a TV receives
    const S = serverOf(p.ctx);
    await p.open(true);
    await flow(p, 'after-a-cast', async () => {
      await p.go('#/');
      await p.waitFor('Home', HOME_SIGN, 6000);
      const link = `${ORIGIN}/api/proxy?t=cast`;
      await p.push('receive_cast_command', { command: 'play', from: 'Phone', payload: {
        media: { id: 'f103', title: 'Night Ferry', name: 'Night Ferry', is_playable_movie: true }, streamUrl: link, rawStreamUrl: link, contentType: 'movie',
        playbackInfo: { currentTime: 35, volume: 1, muted: false },
      } });
      await waitVideo(p, S, 'the cast plays from its place', `${VIDEO}.currentTime >= 35`, 10000);
      await p.ev('window.history.back()');
      await p.waitFor('Home after the cast', HOME_SIGN, 5000);
      await p.clickCard(SIGNS.movie);
      await p.click('Play button', playLabel(p));
      await waitVideo(p, S, 'the chosen film plays', `(${VIDEO_PLAYING}) && ${VIDEO}.currentSrc.indexOf('t=cast') < 0`, 10000);
      const at = await p.ev(`${VIDEO}.currentTime`);
      if (at > 20) throw new Error(`the film starts at ${Math.round(at)} s, the place of the cast before it`);
    });
  },
  // A TV that starts signed out: its own screens come while the sign-in page is read, and the app's first
  // picture after signing in has its header, with something for the remote to land on.
  'flow-tv-signin': async (p) => {
    if (!p.v.tv) return;
    const S = serverOf(p.ctx);
    await p.open(false);
    await flow(p, 'tv-sign-in', async () => {
      await p.go('#/login');
      await p.waitFor('the sign-in page', `__t.text(${JSON.stringify(DEVICE_CODE)})`);
      for (const name of ['TvHeader', 'TvLiveScreen', 'TvTitlePage', 'MainContentGrid']) await waitNode(() => S.files.some((f) => f.includes(`/${name}-`)), 6000, `${name} was fetched on the sign-in page`);
      await p.click('Credentials', 'Credentials');
      const fill = (type, value) => p.ev(`(function(){var el=document.querySelector('input[type="${type}"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await p.waitFor('the password field', `!!document.querySelector('input[type="password"]')`);
      await fill('email', 'demo@example.com');
      await fill('password', 'demo-password');
      // The first picture of the app, as the page draws it.
      await p.ev(`(function(){new MutationObserver(function(){if(window.__first===undefined&&document.querySelector('main'))window.__first=!!document.querySelector('header [data-tv-tab]');}).observe(document.body,{childList:true,subtree:true});})()`);
      await p.click('submit button', { sel: 'button[type="submit"]' });
      await p.waitFor('the app', 'window.__first !== undefined', 6000);
      if (!(await p.ev('window.__first'))) throw new Error('the first picture of the app has no header');
      await p.waitFor('the remote is on something', '!!__t.focused()', 3000);
      await p.waitFor('Home', HOME_SIGN, 6000);
      await tvFocus(p);
    });
  },
  // The pages by address (src/router.tsx): signed out to the front page, a sign-in on to the page it was asked
  // for, Admin's way back, the browser's Back and Forward between pages, an address nobody knows, signing out.
  'flow-pages': async (p) => {
    if (p.v.tv) return; // no Admin there
    await p.open(false);
    const at = (hash) => p.waitFor(`the address ${hash}`, `location.hash === ${JSON.stringify(hash)}`);
    await flow(p, 'pages', async () => {
      await p.go('#/admin');
      await at('#/home');
      await p.go('#/login?redirect=%2Fadmin');
      await p.waitFor('the password field', `!!document.querySelector('input[type="password"]')`);
      const fill = (type, value) => p.ev(`(function(){var el=document.querySelector('input[type="${type}"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await fill('email', 'demo@example.com');
      await fill('password', 'demo-password');
      await p.click('submit button', { sel: 'form button[type="submit"]' });
      await at('#/admin');
      await p.click('Back to TV', 'Back to TV');
      await at('#/');
      await p.waitFor('Home', HOME_SIGN, 6000);
      await p.ev('window.history.back()');
      await p.waitFor('Admin again', `location.hash === '#/admin' && __t.has('Log out')`);
      await p.ev('window.history.forward()');
      await p.waitFor('Home again', `location.hash === '#/' && (${HOME_SIGN})`, 6000);
      await p.go('#/Admin/');
      await p.waitFor('Admin, however it is written', `__t.has('Log out')`);
      await p.go('#/nobody-knows-this');
      await at('#/');
      await p.go('#/admin');
      await p.click('Log out', 'Log out');
      await at('#/home');
    });
  },
  // A message (src/toast.ts) goes away by itself, in every theme: its timer bar ends it, also where no bar is drawn.
  'flow-toast': async (p) => {
    if (p.v.tv) return; // signs in by code; the message is the same part
    await p.open(false);
    await flow(p, 'message', async () => {
      await p.go('#/login');
      for (const theme of ['classic', 'minimal', 'console']) {
        await p.ev(`localStorage.setItem('theme', '${theme}')`);
        await p.go(`?theme=${theme}#/login`); // another address each time: a new page, not a change of hash
        await p.waitFor(`the sign-in in ${theme}`, `document.documentElement.getAttribute('data-theme') === '${theme}' && !!document.querySelector('input[type="password"]')`, 6000);
        await p.ev(`document.querySelector('form').noValidate = true`);
        await p.click('submit button', { sel: 'form button[type="submit"]' });
        await p.waitFor(`the message in ${theme}`, `__t.has({sel:'.ui-toast--error'})`);
        await p.waitFor(`the message gone by itself in ${theme}`, `!document.querySelector('.ui-toast')`, 9000);
      }
    });
  },
  // Search is pressed before its file is there: Home stays until it is, and the pressed tab keeps the focus,
  // also when a new first row comes to Home meanwhile (a TV starts on the first row until the viewer chooses).
  'flow-slow-tab': async (p) => {
    const S = serverOf(p.ctx);
    let arrive;
    S.slowFile = /\/SearchView-/;
    S.slowUntil = new Promise((resolve) => { arrive = resolve; });
    await p.open(true);
    await flow(p, 'slow-tab', async () => {
      try {
        await p.go('#/');
        await p.waitFor('Home', HOME_SIGN, 6000);
        await p.waitFor('the tab Search', `__t.has('Search')`);
        await p.ev(`(function(){var el=__t.find('Search')[0];el.focus();window.__pressed=el;el.click();})()`);
        await waitNode(() => S.files.some((f) => /\/SearchView-/.test(f)), 5000, 'the file of Search was asked for');
        await p.ev(`(function(){var row=document.createElement('div');row.setAttribute('data-tv-group','row');row.innerHTML='<button data-focusable="true" tabindex="-1">A late row</button>';var main=document.querySelector('main');main.insertBefore(row,main.firstChild);window.__late=row;})()`);
        await sleep(500);
        await p.ev('window.__late.remove()');
        if (!(await p.ev(HOME_SIGN))) throw new Error('Home is gone while Search is on its way');
        if (!(await p.ev('window.__pressed.isConnected && document.activeElement === window.__pressed'))) throw new Error('the pressed tab lost the focus');
      } finally { arrive(); }
      await p.waitFor('the search box', `__t.has({sel:'input[type="search"],input[type="text"],input:not([type])'})`, 5000);
    });
  },
  // A deploy came between the page and its live connection's file: the page loads the new build by itself and is connected.
  'flow-old-build': async (p) => {
    const S = serverOf(p.ctx);
    const pages = () => S.files.filter((f) => f === '/').length;
    S.goneFile = (f) => /\/socketClient-/.test(f) && pages() < 2;
    await p.open(true);
    await flow(p, 'old-build', async () => {
      await p.go('#/');
      await waitNode(() => pages() === 2, 15000, 'the page loaded the new build');
      await waitNode(() => S.sockets >= 1, 10000, 'the live connection');
      await sleep(3000);
      if (pages() !== 2) throw new Error('the page was loaded again and again');
    });
  },
  // More episodes of a long season are on their way when another season is picked: they do not get into its list.
  'flow-season': async (p) => {
    if (p.v.tv) return; // the TV's page loads more only as the remote moves down
    const S = serverOf(p.ctx);
    await p.open(true);
    await flow(p, 'season-change', async () => {
      await p.go('#/');
      await p.waitFor('Home', HOME_SIGN, 6000);
      await p.click('Series', 'Series');
      await p.clickCard(SIGNS.longSeries);
      await p.waitFor('the long season', `__t.text('Chapter 1')`, 6000);
      // The end of the list comes into view (it lies below the screen).
      await p.ev(`[].forEach.call(document.querySelectorAll('[data-tv-layer]'), function (el) { el.scrollTop = el.scrollHeight; })`);
      await waitNode(() => S.longPages >= 1, 5000, 'more episodes were asked for');
      await p.click('Season 2', { sel: 'button', text: 'Season 2', has: true });
      await p.waitFor('the second season', `__t.text(${JSON.stringify(SIGNS.episode)})`, 5000);
      await sleep(1400);
      if (await p.ev(`__t.text('Chapter 3')`)) throw new Error('episodes of the first season are in the list of the second');
      // Loaded again on this page (two entries over Home's): the app is on Home, and one Back leaves it.
      await p.ev('void setTimeout(function(){location.reload();},0)');
      const t0 = Date.now();
      for (;;) {
        try { await p.waitFor('Home after loading again', `(history.state || {}).homeBase === 1 && (${HOME_SIGN}) && !__t.has(${JSON.stringify(BACK)})`, 4000); break; } catch (e) {
          if (Date.now() - t0 > scaled(12000)) throw e;
          await sleep(100);
        }
      }
      await p.ev('void setTimeout(function(){history.back();},0)');
      const left = Date.now();
      while ((await p.ev('location.href').catch(() => '')) !== 'about:blank') {
        if (Date.now() - left > scaled(3000)) throw new Error('Back on Home does nothing after loading again');
        await sleep(50);
      }
    });
  },
};
Object.assign(SESSIONS, FLOW_SESSIONS);

const SCREEN_NAMES = { signin: ['signin'], browse: ['home', 'movies', 'film', 'series', 'live', 'sports', 'search', 'mylist', 'filters'], player: ['player'], admin: ['admin', 'admin-notices', 'settings', 'channel-guide'],
  'flow-restart': ['restart'], 'flow-reload': ['restart-reload'], 'flow-refused': ['film-refused'], 'flow-next': ['next-episode'], 'flow-guide': ['live-guide'], 'flow-gone': ['channel-gone'], 'flow-expired': ['sign-in-expired'],
  'flow-late': ['late-answer'], 'flow-profile': ['profile-switch'], 'flow-cast': ['after-a-cast'], 'flow-season': ['season-change'], 'flow-pages': ['pages'], 'flow-toast': ['message'],
  'flow-tv-signin': ['tv-sign-in'], 'flow-slow-tab': ['slow-tab'], 'flow-old-build': ['old-build'] };
// All that plays video runs with both players (src/player): the new one's results are `<screen>-new`.
for (const session of ['player', 'flow-restart', 'flow-reload', 'flow-refused', 'flow-next', 'flow-gone', 'flow-late', 'flow-cast']) {
  SESSIONS[`${session}-new`] = async (p) => {
    p.player = 'new';
    await SESSIONS[session](p);
    usedNewPlayer(p);
  };
  SCREEN_NAMES[`${session}-new`] = SCREEN_NAMES[session].map((name) => `${name}-new`);
}
const FLOW_SIZES = ['390x844', '1366x768', 'tv-1920x1080'];
const isFlow = (session) => session.startsWith('flow-');

const LG_UA = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36 WebAppManager';
let VARIANTS = [
  { id: '390x844', w: 390, h: 844, mobile: true },
  { id: '820x1180', w: 820, h: 1180, mobile: true },
  { id: '1366x768', w: 1366, h: 768 },
  { id: '1920x1080', w: 1920, h: 1080 },
  { id: 'tv-1920x1080', w: 1920, h: 1080, tv: true, ua: LG_UA },
  { id: 'tv-1280x720', w: 1280, h: 720, tv: true, ua: LG_UA },
];
if (args.sizes) VARIANTS = VARIANTS.filter((v) => args.sizes.split(',').includes(v.id));

// ---- Browser start ----------------------------------------------------------------------------
async function startChrome(bin, noSandbox) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-screens-'));
  const flags = ['--headless', '--disable-gpu', '--mute-audio', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--disable-sync', '--disable-component-update', '--disable-dev-shm-usage', '--disable-breakpad', '--password-store=basic', '--use-mock-keychain',
    '--autoplay-policy=no-user-gesture-required', '--force-prefers-reduced-motion', '--remote-allow-origins=*', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'];
  if (noSandbox) flags.unshift('--no-sandbox');
  const env = { ...process.env, HOME: profile, XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: profile };
  const child = spawn(bin, flags, { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err = (err + d).slice(-1500); });
  let exited = null;
  child.on('exit', (c, s) => { exited = `exit ${c ?? s}`; });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !exited && !isFile(portFile); i++) await sleep(50);
  if (!isFile(portFile)) { try { child.kill('SIGKILL'); } catch { /* gone */ } return { fail: `${exited || 'no DevToolsActivePort in 10 s'}: ${err.trim().split('\n').slice(-6).join(' | ')}`, profile }; }
  const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
  return { child, profile, port };
}

// ---- Main -----------------------------------------------------------------------------------------
const results = []; // { variant, session, screen, ms, problems }
let chrome = null, finished = false;

function cleanup() {
  try { chrome?.child?.kill('SIGKILL'); } catch { /* gone */ }
  if (chrome?.profile) { try { fs.rmSync(chrome.profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* temp folder: the system cleans it */ } }
}

function report(extra = []) {
  const picked = (s) => !args.only || args.only.split(',').includes(s);
  const screens = Object.keys(SCREEN_NAMES).filter((k) => !isFlow(k)).flatMap((k) => SCREEN_NAMES[k]).filter(picked);
  const flows = Object.keys(SCREEN_NAMES).filter(isFlow).flatMap((k) => SCREEN_NAMES[k]).filter(picked);
  const cols = VARIANTS.map((v) => v.id);
  const flowCols = cols.filter((c) => FLOW_SIZES.includes(c));
  const cell = (s, v) => {
    const r = results.filter((x) => x.screen === s && x.variant === v);
    if (!r.length) return '-';
    const n = r.reduce((a, x) => a + x.problems.length, 0);
    return n ? `FAIL ${n}` : 'ok';
  };
  const w0 = Math.max(8, ...screens.map((s) => s.length), ...flows.map((s) => s.length));
  const line = (a, b) => a.padEnd(w0) + ' ' + b.map((c) => c.padEnd(13)).join('');
  console.log('\n' + line('screen', cols));
  for (const s of screens) console.log(line(s, cols.map((v) => cell(s, v))));
  if (flows.length) {
    console.log('\n' + line('flows', flowCols));
    for (const s of flows) console.log(line(s, flowCols.map((v) => cell(s, v))));
  }
  const lines = [];
  for (const r of results) for (const m of r.problems) lines.push(`${r.variant} ${r.screen}: ${m}`);
  for (const e of extra) lines.push(e);
  // The same problem on several sizes is printed once with the sizes.
  const grouped = new Map();
  for (const l of lines) {
    const [head, ...rest] = l.split(': ');
    const [variant, screenName] = head.split(' ');
    const key = `${screenName}: ${rest.join(': ')}`;
    grouped.set(key, [...(grouped.get(key) || []), variant]);
  }
  if (grouped.size) console.log('');
  [...grouped].slice(0, 60).forEach(([k, vs]) => console.log(`- ${k}${vs[0] ? `  [${[...new Set(vs)].join(', ')}]` : ''}`));
  if (grouped.size > 60) console.log(`- ... ${grouped.size - 60} more`);
  console.log(`\n${grouped.size ? 'FAILED' : 'passed'}: ${results.length} screens x sizes in ${((Date.now() - T0) / 1000).toFixed(1)} s, pictures in ${args.out}/`);
  return grouped.size === 0;
}

async function main() {
  const dist = path.resolve(args.dist);
  if (!isFile(path.join(dist, 'index.html'))) { console.error(`no ${path.join(dist, 'index.html')}: build first (npx vite build)`); return 2; }
  const { bin, looked } = findChrome();
  if (!bin) { console.error('Chrome not found. Looked at:\n  ' + looked.join('\n  ') + '\nGive it with --chrome PATH or env PORTALCAST_CHROME.'); return 2; }
  const out = path.resolve(args.out);
  fs.mkdirSync(out, { recursive: true });
  for (const f of fs.readdirSync(out)) if (f.endsWith('.png')) fs.rmSync(path.join(out, f));

  chrome = await startChrome(bin, args.noSandbox);
  if (chrome.fail && !args.noSandbox) { log(`Chrome did not start (${chrome.fail}); trying again with --no-sandbox`); cleanup(); chrome = await startChrome(bin, true); }
  if (chrome.fail) { console.error(`Chrome did not start: ${chrome.fail}\nbinary: ${bin}`); cleanup(); return 2; }
  const info = await (await fetch(`http://127.0.0.1:${chrome.port}/json/version`)).json();
  log(`${info.Browser} (${bin})`);
  const browser = new Cdp(info.webSocketDebuggerUrl);
  await browser.ready;
  const run = { browser, port: chrome.port, dist, out };

  // How slow is this machine? One page boots the app; its time sets the scale of every wait (1 to 6).
  {
    const probe = new Page(run, { id: 'probe', w: 1366, h: 768 }, 'probe');
    const t0 = Date.now();
    try {
      await probe.open(false);
      await probe.go('#/login');
      await probe.ev(`__t.waitUntil(${JSON.stringify(`__t.has({sel:'input[type="email"]'})`)}, 20000)`, true);
    } catch { /* the scale then stays what the time says */ }
    await probe.close();
    SCALE = Math.min(6, Math.max(1, (Date.now() - t0) / 1000));
    log(`this machine: first page ${Date.now() - t0} ms, waits x${SCALE.toFixed(1)}`);
  }
  const wanted = (s) => !args.only || SCREEN_NAMES[s].some((n) => args.only.split(',').includes(n));
  const jobs = [];
  for (const v of VARIANTS) for (const s of Object.keys(SESSIONS)) if (wanted(s) && (!isFlow(s) || FLOW_SIZES.includes(v.id))) jobs.push({ v, s });
  jobs.sort((a, b) => Number(isFlow(a.s)) - Number(isFlow(b.s))); // the flows run after the screens
  // About one page per CPU of the worker (at most 12): more only make every page slower.
  const limit = args.jobs || Math.min(12, Math.max(1, os.availableParallelism()));
  const extra = [];
  const pages = [];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { v, s } = jobs[next++];
      const p = new Page(run, v, s);
      p.results = [];
      pages.push(p);
      try { await SESSIONS[s](p); } catch (e) { p.cur = s; p.problem(`session stopped: ${e.message}`); p.results.push({ screen: SCREEN_NAMES[s][0], ms: 0, problems: [`session stopped: ${e.message}`] }); }
      for (const r of p.results) results.push({ ...r, variant: v.id, session: s });
      // Problems outside any screen (e.g. while starting) are kept.
      const named = new Set(p.results.map((r) => r.screen));
      for (const x of p.problems) if (!named.has(x.screen)) extra.push(` ${x.screen}: ${x.msg}`.replace(/^ /, `${v.id} `));
      await p.close();
    }
  };
  const budget = Math.round(args.budget * SCALE);
  const deadline = setTimeout(() => {
    if (finished) return;
    finished = true;
    console.error(`\nout of time (${budget} s): ${next} of ${jobs.length} pages started`);
    // A page that was not started is a failure and says so.
    for (const { v, s } of jobs.slice(next)) for (const name of SCREEN_NAMES[s]) results.push({ screen: name, ms: 0, problems: ['not started: out of time'], variant: v.id, session: s });
    const ok = report([...extra, `time: not finished within ${budget} s`]);
    cleanup();
    process.exit(ok ? 1 : 1);
  }, budget * 1000);
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  clearTimeout(deadline);
  finished = true;
  browser.close();
  const ok = report(extra);
  cleanup();
  return ok ? 0 : 1;
}

main().then((c) => process.exit(c), (e) => { console.error(e); cleanup(); process.exit(2); });
