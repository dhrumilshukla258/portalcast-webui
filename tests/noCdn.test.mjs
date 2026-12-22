import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

// No script, stylesheet or font may come from a public CDN: hls.js is vendored (vendor/hls.js) and
// handed to vidstack as its `library`, whose own default is a jsdelivr address.
const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const CDN = /cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|esm\.sh|skypack\.dev/;

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (['.ts', '.tsx', '.css', '.mjs'].includes(extname(p))) out.push(p);
  }
  return out;
}

test('no CDN address in index.html or src', () => {
  const files = [join(root, 'index.html'), ...sources(join(root, 'src'))];
  const hits = files.filter((f) => CDN.test(readFileSync(f, 'utf8')));
  assert.deepEqual(hits, []);
});

test('vidstack gets our own hls.js file as its library', () => {
  const hook = readFileSync(join(root, 'src/context/video/useHlsRecovery.ts'), 'utf8');
  assert.match(hook, /provider\.library\s*=\s*hlsLibraryUrl/);
  const lib = readFileSync(join(root, 'src/context/video/hlsLibrary.ts'), 'utf8');
  assert.match(lib, /vendor\/hls\.js\/hls-[\d.]+\.min\.js\?url/);
});
