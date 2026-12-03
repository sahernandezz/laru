/** The architecture's home asks the service how each piece stands: nothing before the code is read, every piece after. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeFixture } from '@laru/core/test/fixture';
import { run } from '../src/cli.ts';
import { startDaemon } from '../src/daemon.ts';

test('GET /api/system is null with no map, and each piece with its threats, suggestions and gaps once the code is read', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  const quiet = { log: () => {}, err: () => {} };
  await run(['init', root, '--app', 'comercio'], quiet);
  await run(['repo', 'add', fx.billingUrl], quiet, root);
  const d = await startDaemon(0, join(root, '..', 'no-dist'));
  try {
    const base = new URL(d.url).origin;
    const cookie = String((await fetch(d.url, { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
    const get = async () => {
      const r = await fetch(`${base}/api/w/comercio/system`, { headers: { cookie } });
      return { status: r.status, json: (await r.json()) as Record<string, any> | null };
    };
    assert.deepEqual(await get(), { status: 200, json: null }, 'no map yet: nothing to say');
    await run(['map'], quiet, root);
    const { status, json } = await get();
    assert.equal(status, 200);
    const api = json?.nodes['svc:billing-api'];
    assert.ok(api, JSON.stringify(Object.keys(json?.nodes ?? {})));
    assert.equal(api.auth.endpoints, 2, 'its two endpoints, neither with auth in its code');
    assert.deepEqual(
      api.suggested.map((s: { key: string }) => s.key),
      ['threat-no-auth'],
      'nobody modelled it',
    );
    assert.deepEqual(Object.keys(json?.pairs ?? {}), ['svc:billing-api -> ext:api.stripe.com']);
    assert.ok(Array.isArray(json?.gaps));
    assert.deepEqual([json?.audit, json?.architecture, json?.stray], [null, null, 0]);
  } finally {
    await d.close();
  }
});
