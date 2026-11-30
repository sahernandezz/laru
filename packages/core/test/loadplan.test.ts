import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkWorkspace, context, Graph, initWorkspace, knowledgeWrite, loadContrast, loadKnowledge, loadSpecs, saveLoadResult, type Row } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

const LOAD: Row[] = [
  { target: 'POST /refunds', service: 'svc:shop-api', load: '20 VU', duration: '1m', p95: '300 ms', errors: '1 %' },
  { target: 'flow:devolver-un-pedido', load: '5 rps', duration: '30s', p95: '1,5 s' },
  { target: 'GET /orders', load: '10 usuarios', duration: '10s' },
  { target: 'mod:pagos', load: '10', duration: '10s' },
  { target: 'GET /orders', service: 'svc:shop-api', load: '5000 VU', duration: '10s' },
  { target: 'GET /orders', service: 'svc:shop-api', load: '10 VU', duration: 'un rato' },
];

function workspace() {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda', docsLanguage: 'es' });
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }).ok);
  const r = knowledgeWrite(ws, { type: 'test-plan', in: 'app:tienda', title: 'Carga de devoluciones', status: 'active', summary: 'Cuánto aguantan las devoluciones bajo carga.', fields: { strategy: 'La carga la llevan las devoluciones.', scope: [{ target: 'app:tienda', levels: 'e2e' }], environments: 'Local.', criteria: 'Dentro de sus presupuestos.', load: LOAD } });
  assert.ok(r.ok, JSON.stringify(r.issues));
  return ws;
}

test("a test plan's «Carga» reads as what each row calls, how hard, for how long and its budgets; a row Laru cannot run says why", () => {
  const ws = workspace(), plan = loadKnowledge(ws).byId.get('tp:carga-de-devoluciones')!;
  assert.deepEqual(loadSpecs(plan).map(({ key: _, ...s }) => s), [
    { target: 'POST /refunds', service: 'svc:shop-api', method: 'POST', path: '/refunds', vus: 20, durationMs: 60_000, p95: 300, errors: 1 },
    { target: 'flow:devolver-un-pedido', flow: 'flow:devolver-un-pedido', rps: 5, durationMs: 30_000, p95: 1500 },
    { target: 'GET /orders', method: 'GET', path: '/orders', vus: 10, durationMs: 10_000, invalid: 'service' },
    { target: 'mod:pagos', vus: 10, durationMs: 10_000, invalid: 'target' },
    { target: 'GET /orders', service: 'svc:shop-api', method: 'GET', path: '/orders', vus: 5000, durationMs: 10_000, invalid: 'load' },
    { target: 'GET /orders', service: 'svc:shop-api', method: 'GET', path: '/orders', vus: 10, durationMs: 0, invalid: 'duration' },
  ]);
});

test('a budget is read from its whole cell, in ms or seconds by any name; one Laru cannot read makes the row not run, never a budget 1000 times smaller', () => {
  const row = (p95: string, errors = '') => ({ target: 'GET /orders', service: 'svc:shop-api', load: '10 VU', duration: '10s', p95, errors });
  const read = (rows: Row[]) => loadSpecs({ fields: { load: rows } } as never).map((s) => [s.p95, s.errors, s.invalid]);
  assert.deepEqual(read([row('300 ms'), row('300'), row('2 segundos'), row('1,5 seg'), row('2 sec'), row('0.4s', '0,5 %'), row('250 milisegundos', '2')]), [
    [300, undefined, undefined], [300, undefined, undefined], [2000, undefined, undefined], [1500, undefined, undefined], [2000, undefined, undefined], [400, 0.5, undefined], [250, 2, undefined],
  ]);
  assert.deepEqual(read([row('1 min'), row('p95 < 300 ms'), row('300 ms', 'menos del 1 %')]), [[undefined, undefined, 'budget'], [undefined, undefined, 'budget'], [300, undefined, 'budget']]);
});

test('the last result of each row against its budgets: over one is a check warning, and the context of the plan says it row by row', async () => {
  const ws = workspace(), plan = () => loadKnowledge(ws).byId.get('tp:carga-de-devoluciones')!;
  const [op, flow] = loadSpecs(plan());
  assert.deepEqual(loadContrast(ws, plan()).map((r) => [r.result, r.over]).slice(0, 2), [[undefined, []], [undefined, []]], 'nothing run yet');
  saveLoadResult(ws, plan().id, op.key, { at: '2026-11-29T10:00:00.000Z', env: 'local', p95: 412.5, errorRate: 0.4, rps: 81.2, requests: 4872 });
  saveLoadResult(ws, plan().id, flow.key, { at: '2026-11-29T10:05:00.000Z', env: 'local', error: 'k6 made no request' });
  const [a, b] = loadContrast(ws, plan());
  assert.deepEqual([a.over, a.result?.p95, b.over, b.result?.error], [['p95'], 412.5, [], 'k6 made no request'], 'over its p95 and within its errors; a failed run is over nothing');

  const said = (await checkWorkspace(ws, null)).issues.filter((i) => i.key === 'load-over-budget');
  assert.deepEqual(said.map((i) => [i.id, i.at, i.params, i.block]), [['tp:carga-de-devoluciones', 'fields.load', { target: 'POST /refunds', metric: 'p95', got: 412.5, want: 300 }, 'contrast']]);
  const ctx = context(new Graph({ nodes: [], facts: [], repos: [] } as never), ws, 'tp:carga-de-devoluciones');
  assert.match(ctx, /- POST \/refunds on svc:shop-api, 20 VU for 60 s: p95 412.5 ms \(budget 300 ms, OVER IT\), errors 0.4% \(budget 1%\), 81.2 rps over 4872 requests, in local at 2026-11-29T10:00/);
  assert.match(ctx, /- flow:devolver-un-pedido, 5 rps for 30 s: failed in local at 2026-11-29T10:05: k6 made no request/);
  assert.match(ctx, /- GET \/orders: cannot run, an operation needs the service it is called on/);

  // a result is for its row's load: the same target under another load has none until it runs again
  const r = knowledgeWrite(ws, { type: 'test-plan', id: 'tp:carga-de-devoluciones', title: 'Carga de devoluciones', status: 'active', summary: 'Cuánto aguantan las devoluciones bajo carga.', fields: { ...plan().fields, load: [{ ...LOAD[0], load: '40 VU' }] } });
  assert.ok(r.ok, JSON.stringify(r.issues));
  assert.deepEqual(loadContrast(ws, plan()).map((x) => [x.vus, x.result, x.over]), [[40, undefined, []]]);
});
