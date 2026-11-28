import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { repo } from './repo.ts';

// DA lines of an lcov: line → hits
const lcov = (files: Record<string, Record<number, number>>) =>
  Object.entries(files)
    .map(
      ([f, da]) =>
        `TN:\nSF:${f}\n${Object.entries(da)
          .map(([n, h]) => `DA:${n},${h}`)
          .join('\n')}\nend_of_record`,
    )
    .join('\n') + '\n';

test('the share of the lines the change adds that the lcov covers, against a minimum', (t) => {
  const r = repo({ 'packages/a/src/x.ts': '1\n2\n', 'packages/a/src/same.ts': '1\n' });
  t.after(r.rm);
  r.write({
    'packages/a/src/x.ts': '1\n2\n3\n4\n5\n6\n',
    'packages/a/src/fresh.ts': '1\n2\n', // untracked: new lines too
    'packages/a/src/unloaded.ts': '1\n', // not in the lcov: diff-cover leaves it out
    'coverage/lcov.info': lcov({
      'packages/a/src/x.ts': { 1: 1, 2: 1, 3: 4, 4: 0, 5: 0, 6: 1 },
      'packages/a/src/fresh.ts': { 1: 1, 2: 1 },
      'packages/a/src/same.ts': { 1: 0 },
    }),
  });
  assert.deepEqual(r.run('coverage-diff.ts', 'coverage/lcov.info', '--min=60'), {
    code: 0,
    out: 'coverage-diff: 4/6 new lines covered (66.7 %, minimum 60 %) against origin/main; not covered:\n  packages/a/src/x.ts: 4-5\n',
  });
  const strict = r.run('coverage-diff.ts', 'coverage/lcov.info');
  assert.equal(strict.code, 1);
  assert.match(strict.out, /4\/6 new lines covered \(66\.7 %, minimum 90 %\)/);
});

test('the code that runs in the runner, out of the test run\'s process, is named and not counted (E5)', (t) => {
  const r = repo({ 'packages/trace/src/flow.ts': '1\n', 'packages/a/src/x.ts': '1\n' });
  t.after(r.rm);
  r.write({
    'packages/trace/src/flow.ts': '1\n2\n3\n',
    'packages/a/src/x.ts': '1\n2\n',
    'coverage/lcov.info': lcov({ 'packages/trace/src/flow.ts': { 1: 1, 2: 0, 3: 0 }, 'packages/a/src/x.ts': { 1: 1, 2: 1 } }),
  });
  assert.deepEqual(r.run('coverage-diff.ts', 'coverage/lcov.info'), {
    code: 0,
    out: 'coverage-diff: 1/1 new lines covered (100.0 %, minimum 90 %) against origin/main\ncoverage-diff: runs in another process, not measured here (CONSTRAINTS.md, E5): packages/trace/src/flow.ts\n',
  });
});

test('nothing measured passes; no lcov or no merge base is a 2', (t) => {
  const r = repo({ 'a.md': 'a\n' });
  t.after(r.rm);
  r.write({ 'a.md': 'b\n', 'lcov.info': lcov({ 'packages/a/src/x.ts': { 1: 0 } }) });
  assert.deepEqual(r.run('coverage-diff.ts', 'lcov.info'), {
    code: 0,
    out: 'coverage-diff: no new line the lcov measures, against origin/main\n',
  });
  assert.equal(r.run('coverage-diff.ts', 'missing.info').code, 2);
  assert.equal(r.run('coverage-diff.ts', 'lcov.info', '--base', 'origin/nope').code, 2);
});
