/** The service mutates what changed in a project on the page's word, and says what the last runs found. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { scenarioEnv } from '../../../packages/runtime/test/scenario-env.ts';
import { startDaemon } from '../src/daemon.ts';

test('a mutation run is asked for a project of the workspace with code changed since the map read it; what Laru keeps is read back', async () => {
  const env = await scenarioEnv();
  const d = await startDaemon(0, join(env.ws.root, '..', 'no-dist'));
  try {
    const base = new URL(d.url).origin;
    const cookie = String((await fetch(d.url, { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`${base}/api/w/comercio${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, json: (await r.json()) as Record<string, unknown> };
    };
    assert.deepEqual(await call('GET', '/mutation?repo=billing'), { status: 200, json: { repo: 'billing', reports: [], counts: { killed: 0, survived: 0, noCoverage: 0, timeout: 0, invalid: 0 }, below: false } });
    const nope = await call('POST', '/mutation/run', { repo: 'nope' });
    assert.deepEqual([nope.status === 200, nope.json.error], [false, 'repo: no such project'], 'only a project of the workspace');
    const same = await call('POST', '/mutation/run', { repo: 'billing' });
    assert.equal(same.status === 200, false);
    assert.match(String(same.json.error), /^repo: no code of billing changed since [0-9a-f]{7}: nothing to mutate$/, 'nothing changed, nothing runs');
  } finally { await d.close(); }
});
