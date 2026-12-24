// The sign-in QR code (src/utils/qrCode.ts) has the same modules and pixels as qrcode 1.5.4 gave.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/utils/qrCode.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { qrMatrix, qrPixels } = await import(`data:text/javascript,${encodeURIComponent(js)}`);

// From qrcode 1.5.4: side in modules, and the first 16 hex digits of the SHA-256 of modules and RGBA bytes.
const FROM_PACKAGE = [
  {"text":"http://192.0.2.1/#/v","size":25,"modules":"d076ebd3606551e3","picture":"407a7bb2bff76b7c","width":200},
  {"text":"http://192.0.2.10:3000/#/verify?code=ABCD-1234","size":29,"modules":"ed6a6903e5d1fd38","picture":"bc7a61d6237985dd","width":200},
  {"text":"https://tv.example.com/#/verify?code=WXYZ-9876","size":33,"modules":"f3af274718fd4a56","picture":"57160f622b57c97c","width":200},
  {"text":"https://media.example.org:8443/portalcast/#/verify?code=QQQQ-0000","size":37,"modules":"2e3e904a1f72435f","picture":"adea4d0d64993566","width":200},
  {"text":"HTTP://EXAMPLE.COM/12345678901234567890","size":25,"modules":"5780fc027b5b8cae","picture":"0dcfb087adfb01e2","width":200},
  {"text":"https://a-rather-long-host-name.subdomain.example.net:65535/some/deeper/path/#/verify?code=MNPQ-4567&from=living-room-television","size":49,"modules":"8b64ff58cdb90ac5","picture":"edbf8edae4aabc7d","width":200},
  {"text":"https://example.com/path-segment-42/path-segment-42/path-segment-42/path-segment-42/path-segment-42/path-segment-42/path-segment-42/path-segment-42/path-segment-42/path-segment-42/path-segment-42/path-segment-42/path-segment-42/path-segment-42/#/verify?code=ZZZZ-1111","size":65,"modules":"9d6b736cc57e1559","picture":"68844f1a07c178d5","width":200},
  {"text":"https://bücher.example/#/verify?code=ÄÖ-12","size":33,"modules":"5fec0b196223e3de","picture":"ae67ac122eed5a3b","width":200},
];
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16);

test('same modules and picture as the package', () => {
  for (const { text, size, modules, picture, width } of FROM_PACKAGE) {
    const matrix = qrMatrix(text);
    assert.equal(matrix.size, size, text);
    assert.equal(sha(matrix.data), modules, text);
    const drawn = qrPixels(matrix, { width: 200, margin: 1, color: { dark: '#ffffffff', light: '#0f172aff' } });
    assert.equal(drawn.width, width, text);
    assert.equal(sha(drawn.pixels), picture, text);
  }
});

test('too much text is refused', () => {
  assert.throws(() => qrMatrix('a'.repeat(3000)), /too big/);
});
