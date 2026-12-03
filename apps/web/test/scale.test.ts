/** One type scale for the whole interface: every size of text in the stylesheet is one of its tokens, never a number of its own. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

test('the scale is five sizes: 12, 13, 14, 16 and 20 px (none smaller, none larger)', () => {
  const tokens = [...css.matchAll(/--t-(\d+):\s*(\d+)px/g)].map((m) => `${m[1]}=${m[2]}`);
  assert.deepEqual(tokens, ['12=12', '13=13', '14=14', '16=16', '20=20']);
});

test('every size of text is a token of the scale (or relative to its parent)', () => {
  const sizes = [...css.matchAll(/font-size:\s*([^;}]+)/g)].map((m) => m[1].trim());
  const shorthands = [...css.matchAll(/font:\s*(?:\d00\s+)?([^\s/;}]+)/g)].map((m) => m[1]);
  const off = [...sizes, ...shorthands].filter((v) => !/^(var\(--t-\d+\)|inherit|[\d.]+em|\d+%|var\(--\w[\w-]*\))$/.test(v));
  assert.deepEqual(off, [], 'a size outside the scale');
});
