/** Every kind of test and how the application stands on each: the state needs evidence, a test not run is pending. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initWorkspace, junitXml, knowledgeWrite, loadKnowledge, stateDir, testFeatures } from '../src/index.ts';

test('with nothing written nor run every kind is pending; what ran and failed has problems, what passed holds', () => {
  const ws = initWorkspace(join(mkdtempSync(join(tmpdir(), 'laru-tests-')), 'ws'), { app: 'shop', title: 'Shop' });
  const at = (findings: never[] = []) => Object.fromEntries(testFeatures(ws, loadKnowledge(ws), null, findings).map((f) => [f.key, f]));
  assert.deepEqual(Object.values(at()).filter((f) => f.state !== 'pending'), []);

  const w = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, x); assert.ok(r.ok, JSON.stringify(r.issues)); };
  w({ type: 'application', title: 'Shop', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pedidos'] } });
  w({ type: 'module', in: 'app:shop', title: 'Pedidos', kind: 'feature', status: 'active', summary: 'Pedidos.', fields: { purpose: 'Pedir.' } });
  for (const title of ['Pedir', 'Pagar']) w({ type: 'flow', in: 'mod:pedidos', title, status: 'active', summary: 'Se hace.', fields: { goal: 'Hecho.', actors: ['Cliente'], steps: [{ step: 'Hacer', actor: 'Cliente', expected: 'Hecho' }] } });
  // an abuse case is told in «Seguridad»: failing while the app still falls for it, it is no journey of the tests
  w({ type: 'flow', in: 'app:shop', kind: 'abuse', title: 'Abuso: pedir sin sesión', status: 'draft', summary: 'El ataque.', fields: { goal: 'Que la app lo rechace.', actors: ['Atacante'], steps: [{ step: 'POST /orders', actor: 'Atacante', expected: 'La app lo rechaza' }] } });
  w({ type: 'contract', in: 'app:shop', id: 'ctr:api', title: 'API', status: 'active', summary: 'Lo que llama el portal.', fields: { purpose: 'Pedir.', auth: 'Token.', operations: [{ method: 'POST', path: '/orders', service: 'svc:api', summary: 'Pide', request: 'Body `{ id: UUID }`', response: '201 with `{ id }`' }] } });
  const put = (file: string, body: string) => { const f = join(stateDir(ws), file); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, body); };
  const run = (flow: string, status: string) => JSON.stringify({ run: '1', flow, status, at: '2026-12-01' });
  put('runs/index.jsonl', `${run('pedir', 'passed')}\n${run('abuso-pedir-sin-sesion', 'failed')}\n`);
  let f = at();
  assert.deepEqual(f.flows, { key: 'flows', group: 'flows', state: 'pending', n: 1, of: 2 }, 'one has not run');
  assert.deepEqual(f.contracts, { key: 'contracts', group: 'app', state: 'pending', n: 1, of: 1 });
  put('runs/index.jsonl', `${run('pedir', 'passed')}\n${run('pagar', 'failed')}\n`);
  put('contract-tests/local/api.xml', junitXml([{ classname: 'ctr:api', name: 'POST /orders', status: 'failed', message: 'answered 500' }], Date.parse('2026-12-01')));
  put('runs/1/flows/pedir/trace.json', JSON.stringify({ flow: 'pedir', run: '1', participants: [], exchanges: [], steps: [{ n: 1, title: 'Hacer', a11y: [] }] }));
  f = at([{ key: 'v', type: 'visual-drift', subject: 'flow:pedir', severity: 'warning', message: '' } as never]);
  assert.deepEqual([f.flows.state, f.flows.n, f.contracts.state, f.contracts.n], ['problems', 1, 'problems', 1]);
  assert.deepEqual([f.a11y.state, f.vitals.state, f.drift.state], ['ok', 'pending', 'ok'], 'a page that went through axe-core and broke nothing holds; one no run measured is pending');
  assert.deepEqual([f.visual.state, f.visual.n], ['problems', 1]);
});
