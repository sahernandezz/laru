import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { repo } from './repo.ts';

const lines = (n: number) => Array.from({ length: n }, (_, i) => `const l${i} = ${i};`).join('\n') + '\n';

test('the files no test loads count, every line not covered; total and web against their minimums', (t) => {
  const r = repo({
    'packages/a/src/x.ts': lines(4),
    'packages/a/src/unloaded.ts': lines(6),
    'packages/a/src/types.d.ts': lines(50),
    'packages/a/test/x.test.ts': lines(50),
    'apps/web/src/lib.ts': lines(10),
    'apps/web/src/Page.tsx': lines(10),
    // packages/a/src/x.ts: 3 of 4 lines; apps/web/src/lib.ts: all 10
    'lcov.info': `SF:packages/a/src/x.ts\nDA:1,1\nDA:2,1\nDA:3,2\nDA:4,0\nend_of_record\nSF:apps/web/src/lib.ts\n${Array.from({ length: 10 }, (_, i) => `DA:${i + 1},1`).join('\n')}\nend_of_record\n`,
  });
  t.after(r.rm);
  // 13 of 30 lines (unloaded.ts and Page.tsx add 16 not covered), the web 10 of 20
  assert.deepEqual(r.run('coverage-all.ts', 'lcov.info', '--min-total=43', '--min-web=50'), {
    code: 0,
    out: 'coverage-all: total 43.3 % of 30 lines (files no test loads: 2), minimum 43 %\ncoverage-all: web 50.0 % of 20 lines (files no test loads: 1), minimum 50 %\n',
  });
  const low = r.run('coverage-all.ts', 'lcov.info', '--min-total=43', '--min-web=51');
  assert.equal(low.code, 1);
  assert.match(low.out, /web 50\.0 % of 20 lines .*minimum 51 %/);
  assert.equal(r.run('coverage-all.ts', 'missing.info').code, 2);
});
