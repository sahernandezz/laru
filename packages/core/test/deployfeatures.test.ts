/** How the application is deployed and how each part stands: only with evidence does one hold. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deployFeatures, initWorkspace, loadKnowledge, stateDir } from '../src/index.ts';

test('nothing written nor read is pending; a pipeline that deploys with no tests is a problem, as an environment nobody named', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'laru-deploy-'));
  const ws = initWorkspace(join(tmp, 'ws'), { app: 'shop', title: 'Shop' });
  const at = async (findings: never[] = [], pieces: unknown[] = []) => { const k = { ...loadKnowledge(ws), pieces: pieces as never }; return Object.fromEntries((await deployFeatures(ws, k, null, findings)).map((f) => [f.key, f])); };
  const none = await at();
  assert.deepEqual(Object.values(none).filter((f) => f.state !== 'pending').map((f) => f.key), []);
  assert.equal(none.config.how, 'laru security infra');

  const repo = join(tmp, 'api');
  const pipeline = (steps: string) => { mkdirSync(join(repo, '.github', 'workflows'), { recursive: true }); writeFileSync(join(repo, '.github', 'workflows', 'cd.yml'), `name: cd\non: push\njobs:\n  ship:\n    runs-on: ubuntu-latest\n    environment: prod\n    steps:\n${steps}`); };
  pipeline('      - run: kubectl apply -f k8s\n');
  ws.checkouts = { api: repo };
  let f = await at();
  assert.deepEqual([f.tested.state, f.tested.n, f.tested.of], ['problems', 1, 1], 'it deploys and runs no test');
  assert.deepEqual([f.pipelines.state, f.envs.state, f.envs.n], ['ok', 'problems', 1], 'prod is deployed and no piece names it');

  pipeline('      - run: npm test\n      - run: kubectl apply -f k8s\n');
  const infra = { id: 'infra:prod', type: 'infrastructure', status: 'active', fields: { envs: [{ env: 'production', deploys: 'CI' }], topology: 'drawn', network: 'behind a proxy' } };
  mkdirSync(stateDir(ws), { recursive: true });
  writeFileSync(join(stateDir(ws), 'images.json'), JSON.stringify({ envs: { local: { 'svc:api': { image: 'a:1', at: '2026-12-01', counts: { CRITICAL: 1 }, vulns: [] }, 'svc:web': { image: 'w:1', at: '2026-12-01', counts: { LOW: 3 }, vulns: [] } }, qa: { 'svc:api': { image: 'a:1', at: '2026-12-01', counts: { CRITICAL: 1 }, vulns: [] } } } }));
  f = await at([{ key: 'z', type: 'zone-exposed', subject: 'ds:db', severity: 'error', message: '' } as never], [infra]);
  assert.deepEqual([f.tested.state, f.envs.state, f.topology.state], ['ok', 'ok', 'ok'], 'production and prod are one');
  assert.deepEqual([f.network.state, f.network.n], ['problems', 1]);
  assert.deepEqual([f.images.state, f.images.n, f.images.of], ['problems', 1, 2], 'an image two envs build counts once');
});
