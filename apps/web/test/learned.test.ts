/** Explanations wait behind ⓘ unless the person wants them always in sight; a browser that keeps nothing folds them. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const store = new Map<string, string>();
const page = globalThis as { localStorage?: unknown };
page.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
const { setShowAlways, showAlways } = await import('../src/lib/learned.ts');

test('behind ⓘ by default; always in sight when asked, and back', () => {
  assert.equal(showAlways(), false, 'the default: folded');
  setShowAlways(true);
  assert.deepEqual([showAlways(), store.get('laru.explanations')], [true, 'always']);
  setShowAlways(false);
  assert.deepEqual([showAlways(), store.has('laru.explanations')], [false, false], 'nothing kept for the default');
});

test('a browser that keeps nothing (a private window) folds them, and choosing never breaks the page', () => {
  page.localStorage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  assert.equal(showAlways(), false);
  assert.doesNotThrow(() => setShowAlways(true));
});
