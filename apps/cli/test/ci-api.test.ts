/** The service says the quality gates with the policies they hold, and shows the workspace's own pipeline before it writes it. */
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { scenarioEnv } from '@laru/runtime/test/scenario-env';
import { startDaemon } from '../src/daemon.ts';
import { VERSION } from '../src/version.ts';

test('the gates and the pipeline from the page: each gate with why, the file shown first and written only when asked, replaced only with force', async () => {
  const env = await scenarioEnv();
  appendFileSync(join(env.ws.root, 'laru.yaml'), 'policies:\n  inestables: true\n  carga: true\n');
  const d = await startDaemon(0, join(env.ws.root, '..', 'no-dist'));
  try {
    const base = new URL(d.url).origin;
    const cookie = String((await fetch(d.url, { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`${base}/api/w/comercio${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, json: (await r.json()) as Record<string, unknown> };
    };
    const g = await call('GET', '/gates');
    const { gates, policies } = g.json as { gates: Array<{ name: string; ok: boolean; skipped?: boolean; unmeasured?: string }>; policies: Record<string, unknown> };
    assert.deepEqual(policies, { inestables: true, carga: true });
    assert.deepEqual(gates.map((x) => [x.name, x.ok, Boolean(x.skipped), x.unmeasured]), [['check', true, false, undefined], ['inestables', true, true, 'no-history'], ['carga', true, true, 'no-load-rows']]);

    const file = join(env.ws.root, 'Jenkinsfile');
    const shown = await call('POST', '/ci/init', { tool: 'jenkins' });
    assert.deepEqual([shown.status, shown.json.file, shown.json.exists, shown.json.written], [200, 'Jenkinsfile', false, false]);
    assert.match(String(shown.json.text), new RegExp(`--branch v${VERSION.replace(/\./g, '\\.')} `));
    assert.ok(!existsSync(file), 'shown, not written');
    const wrote = await call('POST', '/ci/init', { tool: 'jenkins', write: true });
    assert.deepEqual([wrote.json.written, readFileSync(file, 'utf8')], [true, shown.json.text]);
    const again = await call('POST', '/ci/init', { tool: 'jenkins', write: true });
    assert.deepEqual([again.status, again.json.error], [409, 'Jenkinsfile is already in the workspace\'s git: replacing it takes force']);
    assert.equal((await call('POST', '/ci/init', { tool: 'jenkins', write: true, force: true })).json.written, true);
    assert.equal((await call('POST', '/ci/init', { tool: 'circle' })).json.error, 'tool: one of github, gitlab, jenkins, azure, bitbucket');
    assert.equal((await call('POST', '/ci/init', { tool: 'github', env: 'nope' })).json.error, 'no env "nope"');
  } finally { await d.close(); }
});
