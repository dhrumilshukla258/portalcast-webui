// The pages by address (src/router.tsx): which page an address names and what its query says.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/router.tsx', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
  .outputText.replace(/^import .*'react';$/m, 'const createContext = () => ({});');
const { placeOf, pageName, navigate } = await import(`data:text/javascript,${encodeURIComponent(js)}`);

test('an address names its page and query', () => {
  assert.deepEqual(placeOf(''), { pathname: '/', search: '' });
  assert.deepEqual(placeOf('#/login'), { pathname: '/login', search: '' });
  assert.deepEqual(placeOf('#login'), { pathname: '/login', search: '' });
  assert.deepEqual(placeOf('#/reset-password?token=a%2Bb'), { pathname: '/reset-password', search: '?token=a%2Bb' });
});

test('a redirect kept inside a query comes back whole', () => {
  const { search } = placeOf(`#/login?redirect=${encodeURIComponent('/verify?code=AB-12')}`);
  assert.equal(new URLSearchParams(search).get('redirect'), '/verify?code=AB-12');
});

test('capitals and a slash at the end make no difference', () => {
  for (const path of ['/Admin', '/admin/', '/ADMIN//']) assert.equal(pageName(path), '/admin');
  assert.equal(pageName('/'), '/');
});

test('navigate stays on this site, whatever a link asks for', () => {
  const calls = [];
  globalThis.window = { history: { pushState: (_s, _t, to) => calls.push(['push', to]), replaceState: (_s, _t, to) => calls.push(['replace', to]) } };
  navigate('/admin');
  navigate('https://example.com/', { replace: true });
  assert.deepEqual(calls, [['push', '#/admin'], ['replace', '#https://example.com/']]);
  delete globalThis.window;
});
