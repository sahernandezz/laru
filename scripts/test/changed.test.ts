import { strict as assert } from 'node:assert';
import { copyFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { changes } from '../changed.ts';
import { repo } from './repo.ts';

test('the change against the merge base: added lines with their number, removed lines, deleted and untracked files', (t) => {
  const r = repo({ 'packages/a/src/x.ts': 'one\nold\nthree\n', 'notes.md': 'gone\n' });
  t.after(r.rm);
  r.write({ 'packages/a/src/x.ts': 'one\nnew\nthree\nfour\n', 'packages/a/src/fresh.ts': 'a\nb\n' });
  unlinkSync(join(r.dir, 'notes.md'));
  const byFile = new Map(changes('origin/main', r.dir).map((c) => [c.file, c]));
  assert.deepEqual(byFile.get('packages/a/src/x.ts'), {
    file: 'packages/a/src/x.ts',
    deleted: false,
    added: [
      { line: 2, text: 'new' },
      { line: 4, text: 'four' },
    ],
    removed: ['old'],
  });
  assert.deepEqual(byFile.get('notes.md'), { file: 'notes.md', deleted: true, added: [], removed: ['gone'] });
  assert.deepEqual(byFile.get('packages/a/src/fresh.ts')?.added, [
    { line: 1, text: 'a' },
    { line: 2, text: 'b' },
  ]);
  // a commit on the branch is still part of the change
  r.git('add', '-A');
  r.git('commit', '-q', '-m', 'work');
  assert.deepEqual(
    changes('origin/main', r.dir)
      .map((c) => c.file)
      .sort(),
    ['notes.md', 'packages/a/src/fresh.ts', 'packages/a/src/x.ts'],
  );
  assert.throws(() => changes('origin/nope', r.dir));
});

test('as a command: prints the changed files, runs a command with them (a --base after it included), nothing when none', (t) => {
  const r = repo({ 'a.ts': 'a\n', 'b.ts': 'b\n' });
  t.after(r.rm);
  assert.deepEqual(r.run('changed.ts', '--', 'echo', 'files:'), {
    code: 0,
    out: 'changed: nothing changed against origin/main, echo not run\n',
  });
  r.write({ 'b.ts': 'b2\n' });
  assert.deepEqual(r.run('changed.ts'), { code: 0, out: 'b.ts\n' });
  assert.deepEqual(r.run('changed.ts', '--', 'echo', 'files:', '--base', 'origin/main'), {
    code: 0,
    out: 'files: b.ts\n',
  });
  assert.equal(r.run('changed.ts', '--base', 'origin/nope').code, 2);
});

test('--tests: the tests that import the change, and every test of a package it touches', (t) => {
  const r = repo({
    'packages/a/src/x.ts': 'export const x = 1;\n',
    'packages/a/test/x.test.ts': "import { x } from '../src/x.ts';\nx;\n",
    'packages/b/src/y.ts': "import { x } from '../../a/src/x.ts';\nexport const y = x;\n",
    'packages/b/test/y.test.ts': "import { y } from '../src/y.ts';\ny;\n",
    'packages/b/src/z.ts': 'export const z = 1;\n',
    'packages/c/test/c.test.ts': 'export {};\n',
    'apps/.keep': '',
  });
  t.after(r.rm);
  copyFileSync(new URL('../../.dependency-cruiser.cjs', import.meta.url), join(r.dir, '.dependency-cruiser.cjs'));
  r.git('add', '-A');
  r.git('commit', '-q', '-m', 'config');
  r.write({ 'packages/a/src/x.ts': 'export const x = 2;\n' });
  assert.deepEqual(r.run('changed.ts', '--tests'), {
    code: 0,
    out: 'packages/a/test/x.test.ts\npackages/b/test/y.test.ts\n',
  });
  r.write({ 'packages/a/src/x.ts': 'export const x = 1;\n', 'packages/b/src/z.ts': 'export const z = 2;\n' });
  assert.deepEqual(r.run('changed.ts', '--tests'), { code: 0, out: 'packages/b/test/y.test.ts\n' });
});
