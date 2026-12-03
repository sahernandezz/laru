/** A text still being fetched is copied with the clipboard asked for within the click, before any await. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeLater } from '../src/lib/clipboard.ts';

test('the clipboard is asked for before the text arrives; the fetch\'s error is the one said', async () => {
  const g = globalThis as { ClipboardItem?: unknown };
  g.ClipboardItem = class { items: Record<string, Promise<Blob>>; constructor(items: Record<string, Promise<Blob>>) { this.items = items; } };
  try {
    const asked: Array<Promise<Blob>> = [];
    const clipboard = { write: async (xs: Array<{ items: Record<string, Promise<Blob>> }>) => { asked.push(xs[0].items['text/plain']); await xs[0].items['text/plain']; }, writeText: async () => assert.fail('not with ClipboardItem') } as never;
    let arrive!: (t: string) => void;
    const done = writeLater(new Promise<string>((r) => { arrive = r; }), clipboard);
    assert.equal(asked.length, 1, 'within the click');
    arrive('## Goal');
    assert.equal(await done, true);
    assert.equal(await (await asked[0]).text(), '## Goal');
    await assert.rejects(writeLater(Promise.reject(new Error('no such Spec')), clipboard), /no such Spec/);
  } finally { delete g.ClipboardItem; }
  const copied: string[] = [];
  assert.equal(await writeLater(Promise.resolve('body'), { writeText: async (t: string) => { copied.push(t); } } as never), true);
  assert.deepEqual(copied, ['body'], 'without ClipboardItem, once it is there');
});
