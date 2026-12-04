/** Explanations seen once wait behind ⓘ: by their words, the newest kept, all of them whole again when asked. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
const { explanationKey, forgetSeen, learned, markSeen, seenCount, setShowAlways, showAlways } = await import('../src/lib/learned.ts');

test('an explanation is its words: the same legend with other counts, spaces or decimals is the same one', () => {
  assert.equal(explanationKey('23 pasos · 36 acciones'), explanationKey('7 pasos ·  1 acciones'));
  assert.equal(explanationKey('verde desde 80 %, ámbar desde 50,5 %'), 'verde desde # %, ámbar desde # %');
  assert.notEqual(explanationKey('El vídeo marca el reloj'), explanationKey('El temporizador marca el reloj'));
  assert.equal(explanationKey('x'.repeat(500)).length, 240, 'a long legend is known by its start');
});

test('seen once it folds from then on; never while all are wanted whole; and forgotten on demand', () => {
  store.clear();
  const k = explanationKey('llamada evento almacén');
  assert.equal(learned(k), false, 'the first time it shows whole');
  markSeen(k); markSeen(k);
  assert.deepEqual([learned(k), seenCount()], [true, 1], 'seen: folded next time, kept once');
  assert.equal(learned(''), false, 'nothing read is never learned');
  setShowAlways(true);
  assert.deepEqual([showAlways(), learned(k)], [true, false], 'always whole: none folds');
  setShowAlways(false);
  assert.deepEqual([showAlways(), learned(k)], [false, true]);
  forgetSeen();
  assert.deepEqual([learned(k), seenCount()], [false, 0], 'shown again, each whole once more');
});

test('the newest 500 are kept, and a broken store reads as nothing seen', () => {
  store.clear();
  for (let i = 0; i < 520; i++) markSeen(`k${String.fromCharCode(97 + (i % 26))}${i}`);
  assert.equal(seenCount(), 500);
  assert.equal(learned('ka0'), false, 'the oldest go first');
  assert.equal(learned(`k${String.fromCharCode(97 + (519 % 26))}519`), true, 'the newest stay');
  store.set('laru.explanations.seen', '{not json');
  assert.equal(seenCount(), 0);
  store.set('laru.explanations.seen', JSON.stringify(['a', 3, null]));
  assert.deepEqual([seenCount(), learned('a')], [1, true], 'only words count');
});
