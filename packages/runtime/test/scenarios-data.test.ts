/**
 * A scenario's data (`<slug>.<store>.sql`, as `laru scenario synth` writes it), against the fake docker: played on its
 * store before its setup, kept in the scenario's snapshot, and enough for a scenario with no setup.ts of its own.
 */
import assert from 'node:assert/strict';
import { appendFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyScenario, isExclusive, listScenarios, provisionScenario, scenarioState } from '../src/index.ts';
import { scenarioEnv } from './scenario-env.ts';

const INSERT = "INSERT INTO \"shop\".\"refunds\" (\"id\", \"amount\") VALUES (1001, 12.50);";

test('a scenario\'s data is played on its store before its setup, and its snapshot keeps it; data alone is a setup', async () => {
  const env = await scenarioEnv({ persistent: false });
  const { ws } = env;
  const dir = join(ws.root, 'docs', 'scenarios', 'pedido-vacio');
  rmSync(join(dir, 'pedido-vacio.setup.ts'));
  writeFileSync(join(dir, 'pedido-vacio.postgres.sql'), INSERT);
  writeFileSync(join(dir, 'pedido-vacio.notes.txt'), 'not data');
  const s = listScenarios(ws).find((x) => x.slug === 'pedido-vacio')!;
  assert.deepEqual([s.setup, s.data], [undefined, [{ store: 'postgres', file: 'docs/scenarios/pedido-vacio/pedido-vacio.postgres.sql' }]]);
  assert.equal(isExclusive(ws, 'scn:pedido-vacio'), true, 'its keys are fixed: it is applied alone, never seeded beside other flows');
  assert.equal(isExclusive(ws, 'scn:pedido-publicado'), false);

  const st = await provisionScenario(ws, 'scn:pedido-vacio', { env: 'local' });
  assert.deepEqual([st.broken, st.touched, st.mode], [undefined, ['postgres'], 'snapshot']);
  assert.ok(env.stdin().includes(INSERT), 'its SQL went to the store');
  assert.equal(env.calls().filter((c) => c.startsWith('run ')).length, 0, 'no setup.ts: no runner');
  assert.ok(env.dbs().some((d) => /__ks_s/.test(d)), 'the scenario\'s own snapshot holds its rows');
  const mark = env.stdin().length;
  const a = await applyScenario(ws, 'scn:pedido-vacio', { env: 'local' });
  assert.deepEqual([a.provisioned, env.stdin().slice(mark).includes(INSERT)], [false, false], 'applied again from its snapshot, not played twice');
  appendFileSync(join(dir, 'pedido-vacio.postgres.sql'), '\n-- more');
  assert.equal((await applyScenario(ws, 'scn:pedido-vacio', { env: 'local' })).provisioned, true, 'its data changed: played again from «base»');
});

test('data for a database the env does not run leaves the scenario broken, saying which it has', async () => {
  const env = await scenarioEnv({ persistent: false });
  env.script({ 'pedido-pagado': { pgWrite: true } });
  writeFileSync(join(env.ws.root, 'docs', 'scenarios', 'pedido-pagado', 'pedido-pagado.ledger.sql'), INSERT);
  const st = await provisionScenario(env.ws, 'scn:pedido-pagado', { env: 'local' });
  assert.equal(st.broken, 'docs/scenarios/pedido-pagado/pedido-pagado.ledger.sql is data for ledger, and local runs no database by that name: postgres');
  assert.equal(env.calls().filter((c) => c.startsWith('run ')).length, 0, 'its setup is not played on top of half its data');
  assert.equal(scenarioState(env.ws, 'local', 'pedido-pagado')!.broken, st.broken);
});
