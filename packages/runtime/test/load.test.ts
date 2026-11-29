/** Load tests with k6, without Docker: the script each row becomes, the summary read back, and a run with a fake docker. */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initWorkspace, knowledgeWrite, loadContrast, loadKnowledge, loadSpecs, stateDir, workspaceKey, type Workspace } from '@laru/core';
import type { Exchange } from '@laru/trace';
import { K6_IMAGE, k6Script, loadCalls, parseK6Summary, runLoad, type LoadCall } from '../src/index.ts';

const summary = (p95: number, failed: number, rate: number, count: number) => `\nLARU-K6-SUMMARY ${JSON.stringify({ metrics: { http_req_duration: { values: { avg: p95 / 2, 'p(95)': p95 } }, http_req_failed: { values: { rate: failed } }, http_reqs: { values: { count, rate } } } })}\n`;

test('a row becomes a k6 script: its load as a scenario, its calls made in order each iteration, its summary on stdout behind a mark', async () => {
  const calls: LoadCall[] = [{ method: 'GET', url: 'http://frontend-real:80/', body: null, headers: { Host: 'frontend' } }, { method: 'POST', url: 'http://shop-api-real:8080/api/refunds', body: '{"order":"42"}', headers: { Host: 'shop-api:8080', 'Content-Type': 'application/json' } }];
  const run = async (script: string) => {
    const made: unknown[][] = [];
    (globalThis as Record<string, unknown>).__k6http = { request: (...a: unknown[]) => made.push(a) };
    const mod = await import(`data:text/javascript,${encodeURIComponent(script.replace("import http from 'k6/http';", 'const http = globalThis.__k6http;'))}`) as { options: { scenarios: { load: Record<string, unknown> } }; default: () => void; handleSummary: (d: unknown) => { stdout: string } };
    mod.default();
    return { made, load: mod.options.scenarios.load, mod };
  };
  const vus = await run(k6Script(calls, { vus: 20, durationMs: 60_000 }));
  assert.deepEqual(vus.load, { executor: 'constant-vus', vus: 20, duration: '60s' });
  assert.deepEqual(vus.made, [['GET', 'http://frontend-real:80/', null, { headers: { Host: 'frontend' } }], ['POST', 'http://shop-api-real:8080/api/refunds', '{"order":"42"}', { headers: { Host: 'shop-api:8080', 'Content-Type': 'application/json' } }]]);
  const out = vus.mod.handleSummary({ metrics: { http_req_duration: { values: { 'p(95)': 120.44 } }, http_req_failed: { values: { rate: 0.0123 } }, http_reqs: { values: { count: 900, rate: 15.04 } } } }).stdout;
  assert.deepEqual(parseK6Summary(`banner\n${out}`), { p95: 120.4, errorRate: 1.23, rps: 15, requests: 900 }, 'what the script prints is what Laru reads');
  const rps = await run(k6Script(calls, { rps: 50, durationMs: 30_000 }));
  assert.deepEqual(rps.load, { executor: 'constant-arrival-rate', rate: 50, timeUnit: '1s', duration: '30s', preAllocatedVUs: 50, maxVUs: 200 });
});

test("k6's summary: p95 in ms, the error rate in %, requests per second; nothing behind the mark is an error", () => {
  assert.deepEqual(parseK6Summary(`k6 banner\nrunning…${summary(312.27, 0.004, 81.25, 4875)}`), { p95: 312.3, errorRate: 0.4, rps: 81.3, requests: 4875 });
  assert.deepEqual(parseK6Summary(`${summary(1, 0, 0, 0)}`.replace(/"http_reqs":\{[^}]*\}\}/, '"x":{}')), { p95: 1, errorRate: 0, rps: 0, requests: 0 }, 'a metric it lacks is 0');
  assert.throws(() => parseK6Summary('level=error msg="could not resolve"'), /k6 printed no summary/);
});

function workspace(): Workspace {
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-load-')), { app: 'tienda', title: 'Tienda', docsLanguage: 'es' });
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }).ok);
  const r = knowledgeWrite(ws, { type: 'test-plan', in: 'app:tienda', title: 'Carga', status: 'active', summary: 'Cuánto aguantan las devoluciones bajo carga.', fields: {
    strategy: 'Carga.', scope: [{ target: 'app:tienda', levels: 'e2e' }], environments: 'Local.', criteria: 'Dentro de presupuesto.',
    load: [{ target: 'POST /refunds', service: 'svc:shop-api', load: '20 VU', duration: '10s', p95: '300 ms', errors: '1 %' }, { target: 'flow:devolver', load: '5 rps', duration: '10s', p95: '2 s' }, { target: 'flow:nunca-jugado', load: '1 VU', duration: '5s' }, { target: 'GET /orders', load: '1 VU', duration: '5s' }],
  } });
  assert.ok(r.ok, JSON.stringify(r.issues));
  // the env's tap routes, as its last up left them: a front and an API behind the tap, a mailbox only the tap answers for
  const tap = join(stateDir(ws), 'envs', 'local', 'tap');
  mkdirSync(tap, { recursive: true });
  writeFileSync(join(tap, 'routes.json'), JSON.stringify({ app: 'tienda', env: 'local', entrance: 8080, routes: [
    { svc: 'frontend', aliases: ['frontend'], ports: [80], upstream: 'frontend-real', proto: 'http' },
    { svc: 'shop-api', aliases: ['shop-api'], ports: [8080, 9090], upstream: 'shop-api-real', proto: 'http' },
    { svc: 'mailbox', aliases: ['mailbox'], ports: [80], upstream: '', proto: 'http' },
    { svc: 'pagos.example.com', aliases: ['pagos.example.com'], ports: [443], upstream: 'pagos.example.com', proto: 'https' },
  ] }));
  // the flow's last recorded journey (run 7); an older run (3) is not the one replayed
  const ex = (x: Partial<Exchange>): Exchange => ({ id: 'x', kind: 'http', from: 'browser', to: 'frontend', t0: 0, label: '', ok: true, origin: 'observed', ...x });
  const trace = (run: string, exchanges: Exchange[]) => { const d = join(stateDir(ws), 'runs', run, 'flows', 'devolver'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'trace.json'), JSON.stringify({ v: 1, run, flow: 'devolver', exchanges })); };
  trace('3', [ex({ method: 'GET', path: '/old', t0: 1 })]);
  trace('7', [
    ex({ method: 'POST', path: '/api/refunds', query: 'notify=1', to: 'shop-api', t0: 30, reqHeaders: { host: 'shop-api:9090', 'content-type': 'application/json' }, req: { bytes: 14, text: '{"order":"42"}' } }),
    ex({ method: 'GET', path: '/', t0: 10, reqHeaders: { host: 'frontend' } }),
    ex({ method: 'GET', path: '/assets/app.js', t0: 20, asset: 12 }),
    ex({ method: 'POST', path: '/upload', to: 'shop-api', t0: 40, reqHeaders: { 'content-type': 'multipart/form-data; boundary=x' }, req: { bytes: 900, text: '{"parts":[]}' } }),
    ex({ method: 'GET', path: '/charge', from: 'shop-api', to: 'pagos.example.com', t0: 35 }),
    ex({ method: 'GET', path: '/checkout', to: 'pagos.example.com', t0: 50 }),
    ex({ kind: 'sql', label: 'SELECT', from: 'shop-api', to: 'db', t0: 31 }),
  ]);
  writeFileSync(join(stateDir(ws), 'runs', 'index.jsonl'), ['{"run":"3","flow":"devolver","status":"passed"}', '{"run":"7","flow":"devolver","status":"failed"}', '{"run":"8","flow":"devolver","status":"error"}', ''].join('\n'));
  return ws;
}

test("a flow's row replays what the browser asked the env's services in its last recorded journey, in order and straight to each service, never a host outside the env", () => {
  const ws = workspace(), cfg = JSON.parse(readFileSync(join(stateDir(ws), 'envs', 'local', 'tap', 'routes.json'), 'utf8'));
  const [op, flow, never] = loadSpecs(loadKnowledge(ws).byId.get('tp:carga')!);
  assert.deepEqual(loadCalls(ws, 'local', cfg, flow), [
    { method: 'GET', url: 'http://frontend-real:80/', body: null, headers: { Host: 'frontend' } },
    { method: 'POST', url: 'http://shop-api-real:9090/api/refunds?notify=1', body: '{"order":"42"}', headers: { Host: 'shop-api:9090', 'Content-Type': 'application/json' } },
    { method: 'POST', url: 'http://shop-api-real:8080/upload', body: null, headers: { Host: 'shop-api:8080' } },
  ], 'its static assets, the API\'s own calls, its SQL and the external site are not replayed; a multipart body is not either');
  assert.deepEqual(loadCalls(ws, 'local', cfg, op), [{ method: 'POST', url: 'http://shop-api-real:8080/refunds', body: null, headers: { Host: 'shop-api:8080' } }]);
  assert.throws(() => loadCalls(ws, 'local', cfg, never), /flow:nunca-jugado has no recorded journey yet: play it first \(laru test nunca-jugado\)/);
  assert.throws(() => loadCalls(ws, 'local', cfg, { ...op, service: 'svc:pagos' }), /svc:pagos is not an HTTP service of local/);
  // a joint env's services are reached through its tap: their real address is on another network
  assert.equal(loadCalls(ws, 'local', { ...cfg, nets: { '172.30.1.254': 'ks' } }, op)[0].url, 'http://shop-api:8080/refunds');
});

function fakeDocker(o: { network?: boolean } = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'laru-fake-docker-'));
  // network and image inspect answer; a run keeps its args and its script (stdin) and prints k6's banner and summary
  writeFileSync(join(bin, 'docker'), `#!/bin/sh
echo "$*" >> "${bin}/calls"
case "$1 $2" in
  "network inspect") ${o.network === false ? 'echo "Error: No such network" >&2; exit 1' : 'echo "[{}]"'} ;;
  "image inspect") exit 1 ;;
  "pull --quiet") echo "pulled" ;;
  "run --rm") n=$(ls "${bin}" | grep -c script); cat > "${bin}/script-$n.js"; echo "          /\\      Grafana k6"
    if [ "$n" = 0 ]; then echo '${summary(412.5, 0.004, 81.2, 4872).trim()}'; else echo '${summary(950, 0.2, 4.9, 49).trim()}'; fi ;;
esac
`);
  chmodSync(join(bin, 'docker'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  return { bin, calls: () => readFileSync(join(bin, 'calls'), 'utf8').trim().split('\n'), scripts: () => readdirSync(bin).filter((f) => f.startsWith('script-')).sort().map((f) => readFileSync(join(bin, f), 'utf8')), restore: () => { process.env.PATH = path; } };
}

test('laru test load runs each row with the pinned k6 image on the env\'s network, keeps every result (a failed one with why) and sets them against the budgets', async () => {
  const ws = workspace(), d = fakeDocker(), lines: string[] = [];
  try {
    const [run] = await runLoad(ws, 'local', { onLine: (l) => lines.push(l) });
    const runs = d.calls().filter((c) => c.startsWith('run '));
    assert.equal(runs.length, 2, 'the two rows it can run: one is invalid, one has no journey');
    assert.equal(runs[0], `run --rm -i --network ks-tienda-local --label keelson.workspace=${workspaceKey(ws)} --label keelson.app=tienda --label keelson.tool=k6 ${K6_IMAGE} run --quiet -`);
    assert.match(K6_IMAGE, /^grafana\/k6:[\d.]+@sha256:[0-9a-f]{64}$/, 'pinned by digest');
    assert.ok(d.calls().includes(`pull --quiet ${K6_IMAGE}`), 'pulled when it is not on the machine');
    const [opScript, flowScript] = d.scripts();
    assert.match(opScript, /"url":"http:\/\/shop-api-real:8080\/refunds"/);
    assert.match(flowScript, /"url":"http:\/\/frontend-real:80\/".*"url":"http:\/\/shop-api-real:9090\/api\/refunds\?notify=1"/s);
    assert.deepEqual(run.rows.map((r) => [r.target, r.result?.p95 ?? r.result?.error ?? r.invalid, r.over]), [
      ['POST /refunds', 412.5, ['p95']],
      ['flow:devolver', 950, []],
      ['flow:nunca-jugado', 'flow:nunca-jugado has no recorded journey yet: play it first (laru test nunca-jugado)', []],
      ['GET /orders', 'service', []],
    ]);
    assert.deepEqual(lines.filter((l) => l.startsWith('▶')), ['▶ POST /refunds on svc:shop-api, 20 VU for 10 s', '▶ flow:devolver, 5 rps for 10 s', '▶ flow:nunca-jugado, 1 VU for 5 s']);
    assert.equal(loadContrast(ws, loadKnowledge(ws).byId.get('tp:carga')!)[0].result?.env, 'local', 'kept in Laru\'s state: the page, check and context read it');
    await assert.rejects(runLoad(ws, 'local', { plan: 'tp:otra' }), /no such test plan/);
  } finally { d.restore(); }
});

test('a load test runs only on an env that is up and that Laru runs: never an app at an address', async () => {
  const ws = workspace(), d = fakeDocker({ network: false });
  try {
    await assert.rejects(runLoad(ws, 'local'), /local is not up: laru up local/);
    assert.ok(!d.calls().some((c) => c.startsWith('run ')));
    mkdirSync(join(ws.root, 'envs'), { recursive: true });
    writeFileSync(join(ws.root, 'envs', 'qa.yaml'), 'url: https://qa.example.com\n');
    await assert.rejects(runLoad(ws, 'qa'), /qa is an app at an address Laru does not run/);
    await assert.rejects(runLoad(ws, 'nunca'), /nunca has not been started: laru up nunca/);
    assert.ok(!existsSync(join(stateDir(ws), 'load')), 'nothing kept');
  } finally { d.restore(); }
});
