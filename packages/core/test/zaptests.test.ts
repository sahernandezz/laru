/**
 * ZAP's plan and report, without ZAP: the operations it starts from (two GraphQL mutations on one path told apart by
 * the mark), the plan's scope (the env's addresses only), and its JSON report read back as alerts named by operation;
 * medium and high risk ones are findings.
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AuthzTrace } from '../src/authztests.ts';
import { computeFindings, initWorkspace, readZap, readZapReport, saveZap, securityContext, zapLines, zapPlan, zapTargets, type ZapRun } from '../src/index.ts';

const gql = (name: string) => ({ kind: 'http', from: 'browser', to: 'api', method: 'POST', path: '/graphql', reqHeaders: { 'content-type': 'application/json' }, req: { text: JSON.stringify({ query: `mutation ($input: In!) { ${name}(input: $input) }`, variables: { input: { name: 'Mug' } } }) } });
const traces: AuthzTrace[] = [{ participants: [{ id: 'browser', type: 'browser' }, { id: 'api', type: 'service', node: 'svc:api' }, { id: 'pay', type: 'service', node: 'svc:pay' }], exchanges: [gql('save'), gql('rate')] }];
const row = (method: string, path: string, summary: string, service = 'svc:api', example = '') => ({ method, path, service, summary, ...(example ? { example } : {}) });
const k = { pieces: [{ id: 'ctr:api', type: 'contract', title: 'API', status: 'active', fields: { operations: [
  row('POST', '/orders', 'Crea un pedido.', 'svc:api', 'POST /orders {"quantity": 2}'),
  row('POST', '/graphql', 'mutation `save`: guarda.'),
  row('POST', '/graphql', 'mutation `rate`: valora.'),
  row('GET', '/nothing', 'Sin ejemplo.'),
  row('POST', '/charge', 'Cobra.', 'svc:pay', 'POST /charge {"amount": 1}'),
] } }], byId: new Map(), issues: [] } as never;
const BASE = 'http://api-real:8080';

test('ZAP starts from each operation\'s request at the env\'s address; operations on one path are told apart by the mark', () => {
  const { targets, skipped } = zapTargets(k, null, traces, (pid) => (pid === 'api' ? BASE : undefined));
  assert.deepEqual(targets.map((t) => `${t.op} → ${t.method} ${t.base}${t.target} ${t.type ?? ''}`), [
    'POST /orders → POST http://api-real:8080/orders application/json',
    'mutation save → POST http://api-real:8080/graphql?laruOp=save application/json',
    'mutation rate → POST http://api-real:8080/graphql?laruOp=rate application/json',
  ]);
  assert.deepEqual(skipped, [{ op: 'GET /nothing', why: 'no example and no flow sends it' }, { op: 'POST /charge', why: 'pay is not an HTTP service of the env' }]);

  const plan = JSON.parse(zapPlan(targets, 15)) as { env: { contexts: Array<{ urls: string[]; includePaths: string[]; structure: { structuralParameters: string[] } }> }; jobs: Array<{ type: string; requests?: Array<{ url: string; headers?: string[]; data?: string }>; parameters?: { maxScanDurationInMins?: number } }> };
  const ctx = plan.env.contexts[0];
  assert.deepEqual([ctx.urls, ctx.structure.structuralParameters, plan.jobs.map((j) => j.type)], [[BASE], ['laruOp'], ['requestor', 'passiveScan-wait', 'activeScan', 'report']]);
  // only the env's own address is in scope: not a host that starts the same, not another
  const inScope = (u: string) => ctx.includePaths.some((p) => new RegExp(`^${p}$`).test(u));
  assert.deepEqual([`${BASE}/orders`, `${BASE}?a=1`, BASE, 'http://api-real:80800/x', 'http://evil.example/'].map(inScope), [true, true, true, false, false]);
  assert.deepEqual(plan.jobs[0].requests![0], { url: `${BASE}/orders`, name: 'POST /orders', method: 'POST', headers: ['Content-Type: application/json'], data: '{"quantity": 2}' });
  assert.equal(plan.jobs[2].parameters!.maxScanDurationInMins, 15);
});

test('ZAP\'s report read back: alerts by risk, each place named by its operation; medium and high are findings', async () => {
  const { targets } = zapTargets(k, null, traces, (pid) => (pid === 'api' ? BASE : undefined));
  const report = JSON.stringify({ site: [{ '@name': BASE, alerts: [
    { alertRef: '10021', alert: 'X-Content-Type-Options Header Missing', riskcode: '1', confidence: '2', cweid: '693', count: '3', desc: '<p>The header is missing.</p>', solution: '<p>Set it.</p>', instances: [{ uri: `${BASE}/orders`, method: 'POST', param: 'x-content-type-options' }] },
    { alertRef: '40018', alert: 'SQL Injection', riskcode: '3', confidence: '2', cweid: '89', count: '1', desc: '<p>SQL injection may be possible.</p>', solution: '<p>Use <b>prepared</b> statements.</p>', instances: [{ uri: `${BASE}/graphql?laruOp=rate`, method: 'POST', param: 'name', attack: "Mug' AND '1'='1", evidence: '' }] },
    // what ZAP says of the mark is ours, never the app's: left out, and an alert with nothing else goes
    { alertRef: '40018', alert: 'SQL Injection', riskcode: '3', confidence: '2', count: '1', instances: [{ uri: `${BASE}/graphql?laruOp=save%20OR%201%3D1`, method: 'POST', param: 'laruOp', attack: 'save OR 1=1' }] },
    // a guess (low confidence) is listed, not a finding
    { alertRef: '6', alert: 'Path Traversal', riskcode: '3', confidence: '1', cweid: '22', count: '1', instances: [{ uri: `${BASE}/orders`, method: 'POST', param: 'quantity' }] },
    { alertRef: '40012', alert: 'Cross Site Scripting (Reflected)', riskcode: '3', confidence: '2', count: '1', instances: [{ uri: `${BASE}/graphql?laruOp=x`, method: 'POST', param: 'laruOp' }] },
    { alertRef: '90022', alert: 'Application Error Disclosure', riskcode: '2', confidence: '2', cweid: '-1', count: '2', desc: 'x', solution: 'y', instances: [{ uri: `${BASE}/orders?id=1`, method: 'POST', evidence: 'java.lang.NullPointerException' }, { uri: 'not a url' }] },
  ] }] });
  const alerts = readZapReport(report, targets);
  assert.deepEqual(alerts.map((a) => `${a.risk} ${a.name} ${a.count} ${a.cwe ?? '-'} ${a.at.map((x) => `${x.op}|${x.path}|${x.param ?? ''}`).join(',')}`), [
    'High SQL Injection 1 89 mutation rate|/graphql|name',
    'High Path Traversal 1 22 POST /orders|/orders|quantity',
    'Medium Application Error Disclosure 2 - POST /orders|/orders?id=1|',
    'Low X-Content-Type-Options Header Missing 3 693 POST /orders|/orders|x-content-type-options',
  ]);
  assert.deepEqual([alerts[0].solution, alerts[0].confidence], ['Use prepared statements.', 'Medium']);

  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-zap-')), { app: 'tienda', title: 'Tienda' });
  const run: ZapRun = { env: 'f-comprar', at: '2026-12-01T10:00:00.000Z', image: 'zap', as: 'ana', identities: [{ name: 'ana', role: 'admin', signedIn: true }], ops: 3, skipped: [{ op: 'GET /nothing', why: 'x' }], minutes: 15, alerts };
  saveZap(ws, run);
  assert.equal(readZap(ws)?.alerts.length, 4);
  const f = (await computeFindings(ws, null, k)).filter((x) => x.type === 'zap');
  assert.deepEqual(f.map((x) => `${x.severity} ${x.key}`), ['error zap:svc:api:40018', 'warning zap:svc:api:90022']);
  assert.match(f[0].message, /^ZAP: SQL Injection \(High risk, CWE-89\), 1 place, first mutation rate in name with «Mug' AND '1'='1» on f-comprar: Use prepared statements\.$/);

  const lines = zapLines(securityContext(k, null, null, f, 'svc:api', { zap: run }).zap);
  assert.deepEqual(lines.slice(0, 2), ['## Active DAST (ZAP), on f-comprar 2026-12-01T10:00 as ana: 3 operations, 4 alerts; 1 operations not sent', '- High SQL Injection (CWE-89), 1×: mutation rate · name']);
  assert.deepEqual(securityContext(k, null, null, f, 'svc:pay', { zap: run }).zap?.alerts, []);
  assert.match(zapLines(undefined)[0], /not run yet: laru security zap/);
  assert.match(zapLines({ ...run, error: 'ZAP gave no report (exit 1)' })[0], /: ZAP gave no report \(exit 1\)$/);
  assert.match(zapLines({ ...run, as: undefined, alerts: Array.from({ length: 22 }, () => alerts[0]) }).at(-1)!, /^- and 2 more$/);
  assert.throws(() => readZapReport('not json', targets));
});
