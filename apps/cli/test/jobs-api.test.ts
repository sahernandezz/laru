/**
 * Every background job a page starts says how it goes through its status route, in one shape: whether it runs, its phase,
 * how far (done of total), its newest lines, and what it gave or why it failed; a page that opens while one works finds
 * it there. And what Laru could not work out is listed with the command (and the job) that gets it.
 */
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { scenarioEnv } from '@laru/runtime/test/scenario-env';
import { startDaemon } from '../src/daemon.ts';

/** A zip with no entry: OSV's database of an ecosystem that has nothing on these libraries. */
const EMPTY_ZIP = (() => { const b = Buffer.alloc(22); b.writeUInt32LE(0x06054b50, 0); return b; })();

test('the audit, a project\'s coverage, the contracts, the CI status, the videos and the map say how they go in one shape; the gaps say what is not known', async () => {
  const env = await scenarioEnv();
  // OSV's databases, already here and fresh: nothing is downloaded
  mkdirSync(join(process.env.LARU_HOME!, 'osv'), { recursive: true });
  for (const eco of ['Maven', 'npm']) writeFileSync(join(process.env.LARU_HOME!, 'osv', `${eco}.zip`), EMPTY_ZIP);
  // the project's own Maven: the tree it resolves, and a test run with coverage; no real build runs
  const api = join(env.ws.checkouts.billing, 'api', 'mvnw');
  writeFileSync(api, [
    'for a in "$@"; do case "$a" in -DoutputFile=*) out="${a#-DoutputFile=}";; esac; done',
    'case " $* " in *" dependency:tree "*) printf "acme:billing-api:jar:1.0\\n\\\\- acme:shared-model:jar:1.0:compile\\n" > "$out"; exit 0;; esac',
    'echo "[INFO] Tests run: 2, Failures: 0"', 'exit 0', '',
  ].join('\n'));
  chmodSync(api, 0o755);
  const d = await startDaemon(0, join(env.ws.root, '..', 'no-dist'));
  try {
    const base = new URL(d.url).origin;
    const cookie = String((await fetch(d.url, { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`${base}/api/w/comercio${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, json: (await r.json()) as Record<string, any> };
    };
    /** Its status, asked until it ends. */
    const ended = async (path: string) => {
      for (let i = 0; i < 200; i++) { const s = (await call('GET', path)).json; if (!s.running) return s; await new Promise((ok) => setTimeout(ok, 50)); }
      throw new Error(`${path} did not end`);
    };

    // nothing known yet: an audit is owed, and the version of the library its pom writes none of
    const before = (await call('GET', '/gaps')).json as unknown as Array<{ key: string; subject: string; auto?: unknown; command?: string }>;
    assert.deepEqual(before.filter((g) => ['no-audit', 'versions'].includes(g.key)).map((g) => [g.key, g.subject, g.command, g.auto]), [
      ['no-audit', 'app:comercio', 'laru deps audit --resolve', { job: 'audit' }],
      ['versions', 'svc:billing-api', 'laru deps audit --resolve', { job: 'audit', body: { resolve: ['svc:billing-api'] } }],
    ]);
    assert.deepEqual((await call('GET', '/vulnerabilities')).json, { last: null, running: false, tail: [] }, 'no job yet: idle');

    // the page's audit resolves the tree of the service whose versions its build does not write, by its own Maven
    const started = await call('POST', '/vulnerabilities', {});
    assert.equal(started.json.running, true);
    const audit = await ended('/vulnerabilities');
    assert.equal(audit.error, undefined, audit.error);
    assert.deepEqual(audit.last.services['svc:billing-api'].versions, { 'dep:maven:acme:shared-model': { version: '1.0', from: 'tree' } });
    assert.deepEqual(audit.result, { services: 1, checked: 1, vulnerable: 0, severities: {}, unresolved: 0 });
    assert.ok(audit.startedAt <= audit.endedAt && audit.tail.some((l: string) => l.startsWith('$ ') && l.includes('dependency:tree')), 'its lines: the command its tool ran');
    const after = (await call('GET', '/gaps')).json as unknown as Array<{ key: string }>;
    assert.deepEqual(after.filter((g) => ['no-audit', 'versions'].includes(g.key)), [], 'now known: nothing owed');

    // a project's coverage: each build a step, followed by the project
    assert.deepEqual((await call('GET', '/coverage/run?repo=billing')).json, { running: false, tail: [] });
    assert.equal((await call('POST', '/coverage/run', { repo: 'billing' })).status, 200);
    const cov = await ended('/coverage/run?repo=billing');
    assert.deepEqual([cov.done, cov.total, cov.error, cov.result.runs.map((r: { name: string; code: number }) => [r.name, r.code])], [1, 1, undefined, [['billing:api', 0]]]);
    assert.ok(cov.tail.includes('[INFO] Tests run: 2, Failures: 0'));

    // the contracts against an env, detached: operations done of all (none declared here)
    const ctr = await call('POST', '/contract-tests', { env: 'local', detach: true });
    assert.equal(ctr.status, 200);
    assert.deepEqual((await ended('/contract-tests/job')).result, { env: 'local', passed: 0, failed: 0, skipped: 0 });

    // the CI status, detached: what each repo's pipelines last did (no pipeline here)
    await call('POST', '/ci/status', { detach: true });
    assert.deepEqual((await ended('/ci/status')).result, []);

    // the videos: how many of all, and their bytes so far, as it always said
    assert.equal((await call('POST', '/videos/optimize', {})).json.running, true);
    const v = await ended('/videos/optimize');
    assert.deepEqual([v.videos, v.before, v.after, v.done, v.total], [0, 0, 0, 0, 0]);

    // reading the code again, detached
    const map = await call('POST', '/map/refresh', { detach: true });
    assert.equal(map.json.running, true);
    const read = await ended('/map/refresh');
    assert.ok(read.result.nodes > 0 && read.endedAt);
    assert.ok((await call('POST', '/map/refresh', {})).json.nodes > 0, 'asked without detach it answers when it ends, as before');
  } finally { await d.close(); }
});
