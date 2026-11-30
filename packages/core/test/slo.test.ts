/**
 * The SLOs of the infrastructure piece, measured over what the last runs saw through the tap: their traces' requests
 * to each service, without the plays with an injected fault, mocks or assets.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { evaluateSlo, sloContrast, sloLine, type Workspace } from '../src/index.ts';
import type { Knowledge, Loaded } from '../src/knowledge/store.ts';

const trace = readFileSync(join(import.meta.dirname, 'fixtures', 'slo-refund.trace.json'), 'utf8');

test('each SLO against the last runs: latency p95 and p99, error rate and availability, by service or by a contract\'s operation', () => {
  const ws = { root: mkdtempSync(join(tmpdir(), 'laru-slo-')) } as Workspace;
  const runs = join(ws.root, '.laru', 'runs');
  const index: string[] = [];
  // eleven runs of the same story: the oldest, out of the last ten, answered a 500 that no longer counts
  for (let run = 1; run <= 11; run++) {
    const t = JSON.parse(trace) as { run: string; exchanges: Array<{ id: string; status?: number }> };
    t.run = String(run);
    if (run === 1) t.exchanges.find((e) => e.id === 'g1')!.status = 500;
    mkdirSync(join(runs, String(run), 'flows', 'devolver-pedido'), { recursive: true });
    writeFileSync(join(runs, String(run), 'flows', 'devolver-pedido', 'trace.json'), JSON.stringify(t));
    // a variant with a fault put on payments: shop-api answers it a 502 by design, and none of that play is the SLO's
    const v = JSON.parse(trace) as { variant?: string; story?: boolean; exchanges: Array<{ id: string; status?: number; fault?: string; parent?: string }> };
    Object.assign(v, { variant: 'pago caído', story: false });
    v.exchanges.find((e) => e.id === 'r1')!.status = 502;
    Object.assign(v.exchanges.find((e) => e.id === 'p1')!, { fault: '503', parent: 'r1' });
    writeFileSync(join(runs, String(run), 'flows', 'devolver-pedido', 'variants.json'), JSON.stringify([v]));
    index.push(JSON.stringify({ run: String(run), flow: 'devolver-pedido', status: 'passed', at: '2027-01-15T08:00:00Z' }));
  }
  index.push(JSON.stringify({ run: '12', flow: 'devolver-pedido', status: 'error', at: '2027-01-15T09:00:00Z' }));
  writeFileSync(join(runs, 'index.jsonl'), index.join('\n') + '\n');
  // what `laru test load` kept of a plan's «Carga»: by row, its last result; one that failed, a flow's, one of a row since
  // edited (200 VU, now 20), a plan that is gone and a broken file say nothing
  mkdirSync(join(ws.root, '.laru', 'load'), { recursive: true });
  writeFileSync(join(ws.root, '.laru', 'load', 'pruebas.json'), JSON.stringify({
    'POST /refunds|svc:shop-api|20 VU|30s': { at: '2027-01-15T10:00:00.000Z', env: 'local', p95: 1200, errorRate: 40, rps: 40, requests: 1200 },
    'POST /refunds|svc:shop-api|200 VU|30s': { at: '2027-01-14T10:00:00.000Z', env: 'local', p95: 9000, errorRate: 0, rps: 40, requests: 1200 },
    'GET /refunds/{id}|svc:shop-api|50 rps|1m': { at: '2027-01-15T10:05:00.000Z', env: 'local', error: 'k6 made no request' },
    'flow:devolver-pedido||10 VU|30s': { at: '2027-01-15T10:10:00.000Z', env: 'local', p95: 5000, errorRate: 0, rps: 2, requests: 60 },
  }));
  writeFileSync(join(ws.root, '.laru', 'load', 'viejo.json'), JSON.stringify({ 'POST /refunds|svc:shop-api|20 VU|30s': { at: '2027-01-15T10:00:00.000Z', env: 'local', p95: 7000, errorRate: 0, rps: 40, requests: 1200 } }));
  writeFileSync(join(ws.root, '.laru', 'load', 'roto.json'), '{');

  const contract = { id: 'ctr:devoluciones', type: 'contract', fields: { operations: [{ method: 'GET', path: '/refunds/{id}', service: 'svc:shop-api' }] } };
  const plan = (id: string) => ({ id, type: 'test-plan', fields: { load: [
    { target: 'POST /refunds', service: 'svc:shop-api', load: '20 VU', duration: '30s', p95: '300 ms' },
    { target: 'GET /refunds/{id}', service: 'svc:shop-api', load: '50 rps', duration: '1m' },
    { target: 'flow:devolver-pedido', load: '10 VU', duration: '30s' },
  ] } });
  const k = { pieces: [contract, plan('tp:pruebas'), plan('tp:roto')], byId: new Map([['svc:shop-api', {}], ['svc:payments', {}], ['svc:inventory', {}]]) } as unknown as Knowledge;
  const infra = { id: 'infra:produccion', type: 'infrastructure', fields: { slo: [
    { target: 'svc:shop-api', p95: '500', p99: '1 s', errors: '1', availability: '99,9 %' },
    { target: 'GET /refunds/{id}', p95: '1000 ms' },
    { target: 'svc:payments', errors: '5 %', availability: '99' },
    { target: 'svc:inventory', p95: '200' },
    { target: 'POST /orders', p95: '200' },
  ] } } as unknown as Loaded;
  const [api, op, pay, inv, orders] = sloContrast(ws, k, null, infra);

  assert.deepEqual(api.want, { p95: 500, p99: 1000, errors: 1, availability: 99.9 });
  assert.deepEqual(api.got, { requests: 30, runs: 10, p95: 900, p99: 900, errors: 0, availability: 100 }, 'three requests a run in the last ten (the asset, the mock and the faulted play are not the service): 118, 40 and 900 ms');
  assert.deepEqual(api.breached, ['p95']);
  assert.deepEqual(api.load?.map((l) => [l.target, l.p95, l.errorRate, l.breached]), [['POST /refunds', 1200, 40, ['p95']]], 'its service\'s load row, over its p95; its failed 4xx are not the SLO\'s 5xx; the failed one and the flow\'s are not about it');
  assert.equal(op.load, undefined);
  assert.deepEqual([op.service, op.got?.requests, op.got?.p95, op.breached], ['svc:shop-api', 20, 900, []], 'the operation is its contract\'s service\'s, by its path\'s shape');
  assert.deepEqual([pay.got?.requests, pay.got?.errors, pay.got?.availability, pay.got?.p95, pay.breached], [20, 50, 0, 80, ['errors', 'availability']], 'a 503 is an error; a request with no answer is not available either');
  assert.deepEqual([inv.got, inv.unknown, inv.breached], [undefined, undefined, []], 'documented, and no run reached it: not measured');
  assert.equal(orders.unknown, true);

  assert.equal(sloLine(api), '- svc:shop-api: p95 ≤ 500 ms → 900 ms BREACHED; p99 ≤ 1000 ms → 900 ms; errors ≤ 1% → 0%; availability ≥ 99.9% → 100% (30 requests in 10 runs); under load (POST /refunds, in local at 2027-01-15T10:00): p95 1200 ms BREACHED over 1200 requests, 40% failed (a 4xx or no answer counts too: not set against its error rate)');
  assert.equal(sloLine(op), '- GET /refunds/{id} (svc:shop-api): p95 ≤ 1000 ms → 900 ms (20 requests in 10 runs)');
  assert.match(sloLine(inv), /svc:inventory: asks p95 ≤ 200 ms; not measured: no request of the last 10 runs reached it/);
  assert.match(sloLine(orders), /POST \/orders: neither a service of the map nor an operation of a contract/);
  assert.deepEqual(sloContrast(ws, k, null, { ...infra, fields: {} }), [], 'no SLO, nothing read');
  assert.equal(sloContrast(ws, { ...k, pieces: k.pieces.filter((x) => x.type !== 'test-plan') }, null, infra)[0].load, undefined, 'no plan with a «Carga», no load result');
});

test('one row against its requests: what it asks is read in ms or s and %, and a latency only counts the answered', () => {
  const r = evaluateSlo({ target: 'svc:a', p99: '0,2 s' }, [{ run: '1', svc: 'svc:a', ms: 150, status: 200 }, { run: '1', svc: 'svc:a' }, { run: '2', svc: 'svc:b', ms: 900, status: 200 }]);
  assert.deepEqual([r.want, r.got, r.breached], [{ p99: 200 }, { requests: 2, runs: 1, p95: 150, p99: 150, errors: 0, availability: 50 }, []]);
  assert.equal(evaluateSlo({ target: 'shop-api' }, []).unknown, true, 'a target is svc:… or METHOD /path');
  // an operation's load rows: by its path's shape and its service; one of another service is not it
  const loads = [{ target: 'GET /orders/:id', service: 'svc:a', env: 'local', at: '2027-01-15T10:00:00.000Z', requests: 100, p95: 90, errorRate: 3 }, { target: 'GET /orders/{id}', service: 'svc:b', env: 'local', at: '2027-01-15T10:00:00.000Z', requests: 100, p95: 900, errorRate: 0 }];
  const byOp = evaluateSlo({ target: 'GET /orders/{id}', p95: '100', errors: '1' }, [], { contract: () => 'svc:a', loads });
  assert.deepEqual([byOp.got, byOp.unknown, byOp.load?.map((l) => [l.service, l.breached])], [undefined, undefined, [['svc:a', []]]], 'its 3 % failed is k6\'s (a 4xx counts): not its 5xx error rate');
  assert.equal(evaluateSlo({ target: 'GET /orders/{id}' }, [], { loads }).unknown, undefined, 'in no contract, a load test of it still says it exists');
});
