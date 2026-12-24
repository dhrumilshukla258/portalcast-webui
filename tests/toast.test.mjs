// The list behind the notifications (src/toast.ts): what is shown, in which order and for how long.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/toast.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { toast, toastStore } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
const texts = () => toastStore.items().map((t) => t.text);

test('oldest first, each with its kind and time, none dropped', () => {
  toastStore.clear();
  toast.success('a');
  toast.info('b', { autoClose: 8000 });
  toast.warn('c');
  for (let i = 0; i < 20; i++) toast.error('d');
  const items = toastStore.items();
  assert.equal(items.length, 23);
  assert.deepEqual(items.slice(0, 4).map((t) => [t.text, t.type, t.autoClose]), [['a', 'success', 4000], ['b', 'info', 8000], ['c', 'warning', 4000], ['d', 'error', 4000]]);
  assert.equal(new Set(items.map((t) => t.id)).size, 23);
});

test('an id is shown once until its card is gone', () => {
  toastStore.clear();
  toast.info('first', { toastId: 'back' });
  toast.info('second', { toastId: 'back' });
  toastStore.close('back');
  toast.info('third', { toastId: 'back' }); // still on its way out
  assert.deepEqual(texts(), ['first']);
  toastStore.remove('back');
  toast.info('fourth', { toastId: 'back' });
  assert.deepEqual(texts(), ['fourth']);
});

test('closing marks a card as leaving, once, and listeners hear every change', () => {
  toastStore.clear();
  let heard = 0;
  const stop = toastStore.subscribe(() => heard++);
  const id = toast.success('a');
  const before = toastStore.items();
  toastStore.close(id);
  toastStore.close(id);
  toastStore.close('unknown');
  assert.equal(toastStore.items()[0].leaving, true);
  assert.notEqual(toastStore.items(), before); // a new list, so it is drawn again
  assert.equal(heard, 2);
  stop();
  toastStore.clear();
  assert.equal(heard, 2);
  assert.deepEqual(texts(), []);
});

test('only text is shown', () => {
  toastStore.clear();
  for (const text of [undefined, null, { error: 'x' }]) toast.error(text);
  assert.deepEqual(texts(), []);
});
