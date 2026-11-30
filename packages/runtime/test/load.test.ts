/** Load tests with k6, without Docker: the script each row becomes, the summary read back, and a run with a fake docker. */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initWorkspace, knowledgeWrite, loadContrast, loadKnowledge, loadSpecs, stateDir, workspaceKey, type Workspace } from '@laru/core';
import type { Exchange } from '@laru/trace';
import { K6_IMAGE, k6Script, loadCalls, parseK6Summary, runLoad, type LoadCall } from '../src/index.ts';

const summary = (p95: number, failed: number, rate: number, count: number, denied = 0) => `\nLARU-K6-SUMMARY ${JSON.stringify({ metrics: { http_req_duration: { values: { avg: p95 / 2, 'p(95)': p95 } }, http_req_failed: { values: { rate: failed } }, http_reqs: { values: { count, rate } }, ...(denied ? { laru_denied: { values: { count: denied } } } : {}) } })}\n`;

test('a row becomes a k6 script: its load as a scenario, its calls made in order each iteration, its summary on stdout behind a mark', async () => {
  const calls: LoadCall[] = [{ method: 'GET', url: 'http://frontend-real:80/', body: null, headers: { Host: 'frontend' } }, { method: 'POST', url: 'http://shop-api-real:8080/api/refunds', body: '{"order":"42"}', headers: { Host: 'shop-api:8080', 'Content-Type': 'application/json' } }];
  const run = async (script: string, answer = 200) => {
    const made: unknown[][] = [], denied: number[] = [];
    Object.assign(globalThis, { __k6http: { request: (...a: unknown[]) => { made.push(a); return { status: answer }; } }, __k6Counter: class { add(n: number) { denied.push(n); } } });
    const js = script.replace("import http from 'k6/http';", 'const http = globalThis.__k6http;').replace("import { Counter } from 'k6/metrics';", 'const Counter = globalThis.__k6Counter;');
    const mod = await import(`data:text/javascript,${encodeURIComponent(js)}`) as { options: { scenarios: { load: Record<string, unknown> } }; default: () => void; handleSummary: (d: unknown) => { stdout: string } };
    mod.default();
    return { made, denied, load: mod.options.scenarios.load, mod };
  };
  const vus = await run(k6Script(calls, { vus: 20, durationMs: 60_000 }));
  assert.deepEqual(vus.load, { executor: 'constant-vus', vus: 20, duration: '60s' });
  assert.deepEqual(vus.made, [['GET', 'http://frontend-real:80/', null, { headers: { Host: 'frontend' } }], ['POST', 'http://shop-api-real:8080/api/refunds', '{"order":"42"}', { headers: { Host: 'shop-api:8080', 'Content-Type': 'application/json' } }]]);
  assert.deepEqual(vus.denied, [], 'answered: nothing refused');
  assert.deepEqual((await run(k6Script(calls, { vus: 1, durationMs: 1000 }), 401)).denied, [1, 1], 'a 401 is counted as refused');
  const out = vus.mod.handleSummary({ metrics: { http_req_duration: { values: { 'p(95)': 120.44 } }, http_req_failed: { values: { rate: 0.0123 } }, http_reqs: { values: { count: 900, rate: 15.04 } }, laru_denied: { values: { count: 3 } } } }).stdout;
  assert.deepEqual(parseK6Summary(`banner\n${out}`), { p95: 120.4, errorRate: 1.23, rps: 15, requests: 900, denied: 3 }, 'what the script prints is what Laru reads');
  const rps = await run(k6Script(calls, { rps: 50, durationMs: 30_000 }));
  assert.deepEqual(rps.load, { executor: 'constant-arrival-rate', rate: 50, timeUnit: '1s', duration: '30s', preAllocatedVUs: 50, maxVUs: 200 });
});

test("k6's summary: p95 in ms, the error rate in %, requests per second; nothing behind the mark is an error", () => {
  assert.deepEqual(parseK6Summary(`k6 banner\nrunning…${summary(312.27, 0.004, 81.25, 4875)}`), { p95: 312.3, errorRate: 0.4, rps: 81.3, requests: 4875, denied: 0 });
  assert.deepEqual(parseK6Summary(`${summary(1, 0, 0, 0)}`.replace(/"http_reqs":\{[^}]*\}\}/, '"x":{}')), { p95: 1, errorRate: 0, rps: 0, requests: 0, denied: 0 }, 'a metric it lacks is 0');
  assert.throws(() => parseK6Summary('level=error msg="could not resolve"'), /k6 printed no summary/);
});

function workspace(): Workspace {
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-load-')), { app: 'tienda', title: 'Tienda', docsLanguage: 'es' });
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }).ok);
  const r = knowledgeWrite(ws, { type: 'test-plan', in: 'app:tienda', title: 'Carga', status: 'active', summary: 'Cuánto aguantan las devoluciones bajo carga.', fields: {
    strategy: 'Carga.', scope: [{ target: 'app:tienda', levels: 'e2e' }], environments: 'Local.', criteria: 'Dentro de presupuesto.',
    load: [{ target: 'POST /api/refunds', service: 'svc:shop-api', load: '20 VU', duration: '10s', p95: '300 ms', errors: '1 %' }, { target: 'flow:devolver', load: '5 rps', duration: '10s', p95: '2 s' }, { target: 'flow:nunca-jugado', load: '1 VU', duration: '5s' }, { target: 'GET /orders', load: '1 VU', duration: '5s' }, { target: 'GET /orders', service: 'svc:shop-api', load: '1 VU', duration: '5s' }],
  } });
  assert.ok(r.ok, JSON.stringify(r.issues));
  // the env's tap routes, as its last up left them: a front and an API behind the tap, a mailbox only the tap answers
  // for, a payments provider mocked with its real sandbox behind (record or spy mode forwards to it) and an external host
  const tap = join(stateDir(ws), 'envs', 'local', 'tap');
  mkdirSync(tap, { recursive: true });
  writeFileSync(join(tap, 'routes.json'), JSON.stringify({ app: 'tienda', env: 'local', entrance: 8080, routes: [
    { svc: 'frontend', aliases: ['frontend'], ports: [80], upstream: 'frontend-real', proto: 'http' },
    { svc: 'shop-api', aliases: ['shop-api'], ports: [8080, 9090], upstream: 'shop-api-real', proto: 'http' },
    { svc: 'mailbox', aliases: ['mailbox'], ports: [80], upstream: '', proto: 'http' },
    { svc: 'pagos', aliases: ['pagos'], ports: [80], upstream: 'api.pagos-sandbox.example:80', proto: 'http' },
    { svc: 'pagos.example.com', aliases: ['pagos.example.com'], ports: [443], upstream: 'pagos.example.com', proto: 'https' },
  ] }));
  // up as its last up left it: what status reads beside the containers docker lists
  writeFileSync(join(tap, '..', 'state.json'), JSON.stringify({ subnet: 1, entrance: 8080, ports: {} }));
  writeFileSync(join(tap, '..', 'compose.yml'), 'services:\n  shop-api:\n    image: shop-api\n');
  // the flow's last recorded journey (run 7); an older run (3) is not the one replayed
  const ex = (x: Partial<Exchange>): Exchange => ({ id: 'x', kind: 'http', from: 'browser', to: 'frontend', t0: 0, label: '', ok: true, origin: 'observed', ...x });
  const trace = (run: string, exchanges: Exchange[], flow = 'devolver') => {
    const d = join(stateDir(ws), 'runs', run, 'flows', flow);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'trace.json'), JSON.stringify({ v: 1, run, flow, exchanges }));
    writeFileSync(join(d, '..', '..', 'run.json'), JSON.stringify({ id: run, env: 'local', ephemeral: false, flows: [flow], phase: 'done', status: 'failed', results: { [flow]: 'failed' } }));
  };
  trace('3', [ex({ method: 'GET', path: '/old', t0: 1 }), ex({ method: 'GET', path: '/orders/7', from: 'frontend', to: 'shop-api', t0: 2 })]);
  // a journey that signs in: its password is masked in the evidence, its session goes in a cookie
  trace('5', [
    ex({ method: 'POST', path: '/login', to: 'shop-api', t0: 1, reqHeaders: { 'content-type': 'application/json' }, req: { bytes: 30, text: '{"user":"ana","password":"…Xy9_"}' } }),
    ex({ method: 'GET', path: '/account', to: 'shop-api', t0: 2, reqHeaders: { cookie: '…Ab12' } }),
  ], 'entrar');
  trace('7', [
    ex({ method: 'POST', path: '/api/refunds', query: 'notify=1', to: 'shop-api', t0: 30, reqHeaders: { host: 'shop-api:9090', 'content-type': 'application/json' }, req: { bytes: 14, text: '{"order":"42"}' } }),
    ex({ method: 'GET', path: '/', t0: 10, reqHeaders: { host: 'frontend' } }),
    ex({ method: 'GET', path: '/assets/app.js', t0: 20, asset: 12 }),
    ex({ method: 'POST', path: '/upload', to: 'shop-api', t0: 40, reqHeaders: { 'content-type': 'multipart/form-data; boundary=x' }, req: { bytes: 900, text: '{"parts":[]}' } }),
    ex({ method: 'GET', path: '/charge', from: 'shop-api', to: 'pagos.example.com', t0: 35 }),
    ex({ method: 'GET', path: '/checkout', to: 'pagos.example.com', t0: 50 }),
    ex({ method: 'POST', path: '/charges', to: 'pagos', t0: 55, reqHeaders: { 'content-type': 'application/json' }, req: { bytes: 2, text: '{}' } }),
    ex({ method: 'GET', path: '/orders/42', from: 'frontend', to: 'shop-api', t0: 60, reqHeaders: { host: 'shop-api:8080' } }),
    ex({ method: 'GET', path: '/orders/43', from: 'frontend', to: 'shop-api', t0: 61, mock: 'shop-api' }),
    ex({ method: 'GET', path: '/orders/44', from: 'frontend', to: 'shop-api', t0: 62, status: 404, ok: false }),
    ex({ kind: 'sql', label: 'SELECT', from: 'shop-api', to: 'db', t0: 31 }),
  ]);
  writeFileSync(join(stateDir(ws), 'runs', 'index.jsonl'), ['{"run":"3","flow":"devolver","status":"passed"}', '{"run":"5","flow":"entrar","status":"passed"}', '{"run":"7","flow":"devolver","status":"failed"}', '{"run":"8","flow":"devolver","status":"error"}', ''].join('\n'));
  return ws;
}

test("a flow's row replays what the browser asked the env's services in its last recorded journey, in order and straight to each service, never a mock or a host outside the env", () => {
  const ws = workspace(), cfg = JSON.parse(readFileSync(join(stateDir(ws), 'envs', 'local', 'tap', 'routes.json'), 'utf8'));
  const [, flow, never] = loadSpecs(loadKnowledge(ws).byId.get('tp:carga')!);
  assert.deepEqual(loadCalls(ws, 'local', cfg, flow), [
    { method: 'GET', url: 'http://frontend-real:80/', body: null, headers: { Host: 'frontend' } },
    { method: 'POST', url: 'http://shop-api-real:9090/api/refunds?notify=1', body: '{"order":"42"}', headers: { Host: 'shop-api:9090', 'Content-Type': 'application/json' } },
    { method: 'POST', url: 'http://shop-api-real:8080/upload', body: null, headers: { Host: 'shop-api:8080' } },
  ], 'its static assets, the API\'s own calls, its SQL, the external site and the mocked provider (whose real sandbox the tap may forward to) are not replayed; a multipart body is not either');
  assert.throws(() => loadCalls(ws, 'local', cfg, never), /flow:nunca-jugado has no recorded journey yet: play it first \(laru test nunca-jugado\)/);
  assert.throws(() => loadCalls(ws, 'local', cfg, { ...flow, target: 'flow:entrar', flow: 'flow:entrar' }), /flow:entrar: its recorded calls carry a session, a token or a value Laru keeps masked; made again without them, a load test measures 401s/, 'a journey that signs in is not replayed without its session');
});

test("an operation's row makes its newest recorded call again (its path and body), or as written when it needs neither; never a mock, never one the map does not know", () => {
  const ws = workspace(), cfg = JSON.parse(readFileSync(join(stateDir(ws), 'envs', 'local', 'tap', 'routes.json'), 'utf8'));
  const [op] = loadSpecs(loadKnowledge(ws).byId.get('tp:carga')!), call = (target: string, service = 'svc:shop-api', c = cfg) => {
    const [method, path] = target.split(' ');
    return loadCalls(ws, 'local', c, { ...op, target, service, method, path });
  };
  assert.deepEqual(call('POST /api/refunds'), [{ method: 'POST', url: 'http://shop-api-real:9090/api/refunds?notify=1', body: '{"order":"42"}', headers: { Host: 'shop-api:9090', 'Content-Type': 'application/json' } }], 'its recorded body, query and port');
  assert.deepEqual(call('GET /orders/{id}'), [{ method: 'GET', url: 'http://shop-api-real:8080/orders/42', body: null, headers: { Host: 'shop-api:8080' } }], 'the newest call the service answered well itself (run 7, not a mock\'s answer, a 404 or run 3), from whoever made it');
  assert.deepEqual(call('GET /orders'), [{ method: 'GET', url: 'http://shop-api-real:8080/orders', body: null, headers: { Host: 'shop-api:8080' } }], 'never recorded, needing no body nor parameter: as written');
  assert.throws(() => call('POST /refunds'), /POST \/refunds on svc:shop-api has no recorded call to take its path and body from: play a flow that makes it/);
  assert.throws(() => call('DELETE /returns/{id}'), /has no recorded call to take its path and body from/);
  assert.throws(() => call('POST /login'), /POST \/login: its recorded calls carry a session, a token or a value Laru keeps masked/, 'its recorded body has a masked password');
  assert.throws(() => call('POST /charges', 'svc:pagos'), /svc:pagos is a mock in local, not a service of its own/, 'a mock with its real host behind: the load would reach it');
  assert.throws(() => call('GET /', 'svc:mailbox'), /svc:mailbox is a mock in local/);
  assert.throws(() => call('GET /', 'svc:nada'), /svc:nada is not an HTTP service of local/);
  // a joint env's services are reached through its tap: their real address is on another network
  assert.equal(call('GET /orders', 'svc:shop-api', { ...cfg, nets: { '172.30.1.254': 'ks' } })[0].url, 'http://shop-api:8080/orders');
  // with a map that reads the service's endpoints, an operation it does not have is not loaded
  writeFileSync(join(stateDir(ws), 'map.json'), JSON.stringify({ version: 1, app: 'tienda', builtAt: '2026-11-29T10:00:00Z', repos: [], facts: [], nodes: [
    { id: 'ep:shop-api:GET:/orders', type: 'endpoint', name: 'GET /orders', service: 'svc:shop-api', attrs: { method: 'GET', path: '/orders' } },
  ] }));
  assert.equal(call('GET /orders')[0].url, 'http://shop-api-real:8080/orders');
  assert.throws(() => call('GET /ordenes'), /GET \/ordenes is not an operation of svc:shop-api, as the map reads it/);
});

function fakeDocker(o: { api?: 'running' | 'exited' | 'gone' } = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'laru-fake-docker-'));
  // the env's API container as status sees it, the image not yet on the machine; a run keeps its args and its script
  // (stdin) and prints k6's banner and summary: the first measures, the second, the third is refused for the most part
  const api = JSON.stringify([{ Id: '0123456789ab', Name: '/ks-tienda-local-shop-api-1', Config: { Labels: { 'com.docker.compose.service': 'shop-api' }, Image: 'shop-api' }, State: { Status: o.api ?? 'running', ExitCode: o.api === 'exited' ? 137 : 0 } }]);
  writeFileSync(join(bin, 'docker'), `#!/bin/sh
echo "$*" >> "${bin}/calls"
case "$1 $2" in
  "ps "*) ${o.api === 'gone' ? ':' : 'echo 0123456789ab'} ;;
  "inspect "*) echo '${api}' ;;
  "image inspect") exit 1 ;;
  "pull --quiet") echo "pulled" ;;
  "run --rm") n=$(ls "${bin}" | grep -c script); cat > "${bin}/script-$n.js"; echo "          /\\      Grafana k6"
    case "$n" in 0) echo '${summary(412.5, 0.004, 81.2, 4872).trim()}' ;; 1) echo '${summary(950, 0.2, 4.9, 49).trim()}' ;; *) echo '${summary(3, 0.9, 300, 1500, 1400).trim()}' ;; esac ;;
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
    assert.equal(runs.length, 3, 'the three rows it can run: one is invalid, one has no journey');
    assert.equal(runs[0], `run --rm -i --network ks-tienda-local --label keelson.workspace=${workspaceKey(ws)} --label keelson.app=tienda --label keelson.tool=k6 ${K6_IMAGE} run --quiet -`);
    assert.match(K6_IMAGE, /^grafana\/k6:[\d.]+@sha256:[0-9a-f]{64}$/, 'pinned by digest');
    assert.ok(d.calls().includes(`pull --quiet ${K6_IMAGE}`), 'pulled when it is not on the machine');
    const [opScript, flowScript] = d.scripts();
    assert.match(opScript, /"url":"http:\/\/shop-api-real:9090\/api\/refunds\?notify=1"/);
    assert.match(flowScript, /"url":"http:\/\/frontend-real:80\/".*"url":"http:\/\/shop-api-real:9090\/api\/refunds\?notify=1"/s);
    assert.deepEqual(run.rows.map((r) => [r.target, r.result?.p95 ?? r.result?.error ?? r.invalid, r.over]), [
      ['POST /api/refunds', 412.5, ['p95']],
      ['flow:devolver', 950, []],
      ['flow:nunca-jugado', 'flow:nunca-jugado has no recorded journey yet: play it first (laru test nunca-jugado)', []],
      ['GET /orders', 'service', []],
      ['GET /orders', '1400 of its 1500 requests were refused (401 or 403): it needs a session a load test does not have', []],
    ], 'refused for the most part is not a measurement, and over no budget');
    assert.deepEqual(lines.filter((l) => l.startsWith('▶')), ['▶ POST /api/refunds on svc:shop-api, 20 VU for 10 s', '▶ flow:devolver, 5 rps for 10 s', '▶ flow:nunca-jugado, 1 VU for 5 s', '▶ GET /orders on svc:shop-api, 1 VU for 5 s']);
    assert.equal(loadContrast(ws, loadKnowledge(ws).byId.get('tp:carga')!)[0].result?.env, 'local', 'kept in Laru\'s state: the page, check and context read it');
    await assert.rejects(runLoad(ws, 'local', { plan: 'tp:otra' }), /no such test plan/);
  } finally { d.restore(); }
});

test('a load test runs only on an env that is up, every service running, and that Laru runs: never an app at an address', async () => {
  const ws = workspace();
  for (const [api, state] of [['exited', 'failed'], ['gone', 'stopped']] as const) {
    // its network outlives a restart of the machine or a crash: what counts is that its containers run
    const d = fakeDocker({ api });
    try {
      await assert.rejects(runLoad(ws, 'local'), new RegExp(`local is ${state}; bring it up first: laru up local`));
      assert.ok(!d.calls().some((c) => c.startsWith('run ')));
    } finally { d.restore(); }
  }
  const d = fakeDocker();
  try {
    mkdirSync(join(ws.root, 'envs'), { recursive: true });
    writeFileSync(join(ws.root, 'envs', 'qa.yaml'), 'url: https://qa.example.com\n');
    await assert.rejects(runLoad(ws, 'qa'), /qa is an app at an address Laru does not run/);
    await assert.rejects(runLoad(ws, 'nunca'), /nunca has not been started: laru up nunca/);
    assert.ok(!existsSync(join(stateDir(ws), 'load')), 'nothing kept');
  } finally { d.restore(); }
});
