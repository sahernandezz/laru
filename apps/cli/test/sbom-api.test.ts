/** The page asks the service for a service's or a project's SBOM; anything else is said, naming what to give. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeFixture } from '@laru/core/test/fixture';
import { run } from '../src/cli.ts';
import { startDaemon } from '../src/daemon.ts';

test('GET /api/sbom gives a service\'s and a project\'s CycloneDX; an id that is neither is an error', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  const quiet = { log: () => {}, err: () => {} };
  await run(['init', root, '--app', 'comercio'], quiet);
  await run(['repo', 'add', fx.billingUrl], quiet, root);
  await run(['repo', 'add', fx.portalUrl, '--role', 'frontend'], quiet, root);
  await run(['map'], quiet, root);
  const d = await startDaemon(0, join(root, '..', 'no-dist'));
  try {
    const base = new URL(d.url).origin;
    const cookie = String((await fetch(d.url, { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
    const get = async (id: string) => { const r = await fetch(`${base}/api/w/comercio/sbom?id=${encodeURIComponent(id)}`, { headers: { cookie } }); return { status: r.status, json: (await r.json()) as Record<string, any> }; };
    const svc = await get('svc:billing-api');
    assert.equal(svc.status, 200);
    assert.deepEqual([svc.json.bomFormat, svc.json.specVersion, svc.json.metadata.component['bom-ref']], ['CycloneDX', '1.5', 'svc:billing-api']);
    assert.ok(svc.json.components.some((x: { purl: string }) => x.purl === 'pkg:docker/eclipse-temurin@21'), 'its base image');
    const repo = await get('repo:portal');
    assert.equal(repo.status, 200);
    assert.equal(repo.json.metadata.component['bom-ref'], 'repo:portal');
    assert.ok(repo.json.components.some((x: { purl: string }) => x.purl === 'pkg:npm/shared-model@1.0.0'), 'the libraries of its services');
    const nope = await get('ep:nope');
    assert.notEqual(nope.status, 200);
    assert.equal(nope.json.error, 'sbom: "ep:nope" is not a service or a project of the map: give svc:<name> or repo:<name>');
  } finally { await d.close(); }
});
