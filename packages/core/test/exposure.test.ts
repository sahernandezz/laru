/**
 * Excess data exposure, from what the runner saw: the personal, financial or secret fields the API sends the page and
 * no flow's screen shows nor page sends back, joined across flows; their findings and how they read.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { computeFindings, excessExposure, initWorkspace, securityContext, securityText, stateDir } from '../src/index.ts';

const f = (field: string, shown = false, sent = false, op = 'query getMyOrders', host = 'backend:8080') => ({ method: 'POST', host, path: '/graphql', op, field, n: 2, shown, sent });
const parts = [{ id: 'browser', type: 'browser' }, { id: 'backend', type: 'service', node: 'svc:backend' }];
const traces = [
  { flow: 'ver-pedidos', run: '7', participants: parts, exchanges: [], exposure: [f('data.getMyOrders[].customer.email', true), f('data.getMyOrders[].customer.password'), f('data.getMyOrders[].customer.phone'), f('data.getMyOrders[].total')] },
  // another flow shows the phone: the same answer serves both screens
  { flow: 'atender', run: '7', participants: parts, exchanges: [], exposure: [f('data.getMyOrders[].customer.phone', true), f('data.getMyOrders[].customer.password')] },
  { flow: 'entrar', run: '7', participants: parts, exchanges: [], exposure: [f('data.login.token', false, true, 'mutation login'), { method: 'GET', host: 'backend.tienda.localhost:4181', path: '/api/v1/profile', field: 'cardNumber', n: 1, shown: false, sent: false }] },
];

test('what the API sends and no screen uses, of a sensitive name, joined across flows; the gravest first', () => {
  assert.deepEqual(excessExposure(traces).map((x) => `${x.class} ${x.service} ${x.op} ${x.field} ${x.n} ${x.flows.join(',')}`), [
    'secret svc:backend query getMyOrders data.getMyOrders[].customer.password 4 ver-pedidos,atender',
    'financial svc:backend GET /api/v1/profile cardNumber 1 entrar',
  ]);
  assert.deepEqual(excessExposure([{ flow: 'x', run: '1', exchanges: [] }]), []);
});

test('each is a finding (a secret or financial one an error), in the security context and its text', async () => {
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-exposure-')), { app: 'tienda', title: 'Tienda' });
  // the flows' last runs, as the runner leaves them
  const runs = join(stateDir(ws), 'runs');
  for (const t of traces) { mkdirSync(join(runs, '7', 'flows', t.flow), { recursive: true }); writeFileSync(join(runs, '7', 'flows', t.flow, 'trace.json'), JSON.stringify(t)); }
  writeFileSync(join(runs, 'index.jsonl'), traces.map((t) => JSON.stringify({ run: '7', flow: t.flow, status: 'passed', at: '2026-12-01T10:00:00.000Z' })).join('\n'));
  const k = { pieces: [], byId: new Map(), issues: [] } as never;
  const found = (await computeFindings(ws, null, k)).filter((x) => x.type === 'excess-data-exposure');
  assert.deepEqual(found.map((x) => `${x.severity} ${x.key}`), ['error excess-data-exposure:svc:backend:query getMyOrders:data.getMyOrders[].customer.password', 'error excess-data-exposure:svc:backend:GET /api/v1/profile:cardNumber']);
  assert.equal(found[0].message, 'query getMyOrders sends data.getMyOrders[].customer.password (secret) to the page, and no flow saw it on screen nor did the page keep or send it back (flow:ver-pedidos, flow:atender): leave it out of the answer, or play a flow whose screen shows it');
  const c = securityContext(k, null, null, found, undefined, { exposure: excessExposure(traces) });
  assert.equal(c.data.exposure.length, 2);
  assert.equal(securityContext(k, null, null, found, 'svc:other', { exposure: excessExposure(traces) }).data.exposure.length, 0);
  assert.match(securityText(c), /## Excess data exposure: 2 personal, financial or secret fields[\s\S]*- svc:backend query getMyOrders: data\.getMyOrders\[\]\.customer\.password \(secret\), 4× in flow:ver-pedidos, flow:atender/);
  const many = Array.from({ length: 22 }, (_, i) => ({ ...excessExposure(traces)[0], field: `f${i}.password` }));
  assert.match(securityText(securityContext(k, null, null, [], undefined, { exposure: many })), /- and 2 more/);
});
