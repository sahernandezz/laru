/** Where a run's time went, said under its line: what took more than half a second, the stories apart from the browser around them. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarize, timingsLine, type RunInfo } from '../src/index.ts';

test('a run says where its time went: each part over half a second, the stories inside playing, minutes past a minute', () => {
  assert.equal(
    timingsLine({ waiting: 120, env: 3_200, scenario: 1_000, runner: 300, playing: 98_400, evidence: 7_600 }, 95_000),
    'time 1m 51s: env up 3 s · scenarios 1 s · playing 1m 38s (stories 1m 35s) · evidence 8 s',
  );
  assert.equal(
    timingsLine({ waiting: 200_000, playing: 4_000 }, 0),
    'time 3m 24s: waiting for the env 3m 20s · playing 4 s',
  );
  assert.equal(timingsLine({ env: 100 }, 0), 'time 0 s: under a second each');
  const run = {
    id: '7',
    env: 'local',
    ephemeral: false,
    flows: ['a'],
    phase: 'done',
    status: 'passed',
    startedAt: '',
    pid: 1,
    results: { a: { status: 'passed', ms: 2_000 } },
    timings: { playing: 3_000 },
  } as RunInfo;
  assert.match(summarize(run, []), /^run 7 on local: passed, 1 flows\ntime 3 s: playing 3 s \(stories 2 s\)/);
  assert.doesNotMatch(summarize({ ...run, timings: undefined }, []), /^time /m, 'a run from before says nothing of it');
});
