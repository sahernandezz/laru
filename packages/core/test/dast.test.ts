import { strict as assert } from 'node:assert';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { acceptFinding, addRepo, computeFindings, context, initWorkspace, loadGraph, loadKnowledge, refreshMap } from '../src/index.ts';
import { passiveDast, secretParam, type DastTrace } from '../src/dast.ts';
import { makeFixture } from './fixture.ts';

/** A recorded run of a refund, as the tap and the trace's assembly left it: the portal's page, the billing API's answers, an external, a mock. */
const RECORDED = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'dast-devolver-pago.trace.json'), 'utf8')) as DastTrace;
const keys = (traces: DastTrace[]) => passiveDast(traces).map((h) => `${h.type}:${h.subject}${h.detail ? `:${h.detail}` : ''}`).sort();

test('passive DAST of a recorded run: what the browser received from the application\'s own services', () => {
  assert.deepEqual(keys([RECORDED]), [
    'dast-cookie:svc:billing-api:SESSION:SameSite',
    'dast-cookie:svc:billing-api:theme:HttpOnly',
    'dast-cors:svc:billing-api',
    'dast-csp:svc:portal',
    'dast-frame:svc:portal',
    'dast-nosniff:svc:portal',
    'dast-referrer:svc:portal',
    'dast-stacktrace:svc:billing-api:GET /refunds/{id}',
    'dast-url-secret:svc:billing-api:GET /refunds access_token',
    'dast-version:svc:billing-api:x-powered-by',
    'dast-version:svc:portal:server',
  ], 'not the external, the mock, a service calling another, a redirect or a 304; a masked cookie keeps its flags; no Secure or HSTS over http');
  const h = passiveDast([RECORDED]);
  assert.equal(h.find((x) => x.type === 'dast-stacktrace')!.message, 'svc:billing-api answered GET /refunds/{id} 500 with a stack trace (Java) in its body');
  assert.equal(h.find((x) => x.type === 'dast-version' && x.subject === 'svc:portal')!.message, 'svc:portal says what it runs in server: nginx/1.25.3 (GET /)');
  assert.equal(h.find((x) => x.type === 'dast-csp')!.evidence, 'run 12 devolver-pago · Devolver un pago');
});

test('one finding per service and what it is about, whichever run saw it first', () => {
  const later = { ...RECORDED, run: '15', flow: 'consultar-devoluciones', test: 'Consultar' };
  const h = passiveDast([RECORDED, later]);
  assert.equal(h.length, 11);
  assert.ok(h.every((x) => x.evidence.startsWith('run 12 ')));
});

test('a page that sends its security headers, and cookies with their flags, leave nothing', () => {
  const t: DastTrace = { flow: 'f', run: '1', participants: [{ id: 'portal', node: 'svc:portal' }], exchanges: [{
    kind: 'http', from: 'browser', to: 'portal', method: 'GET', path: '/', status: 200,
    resHeaders: { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Server: 'nginx', 'set-cookie': 'SESSION=x; Path=/; HttpOnly; SameSite=Strict\nXSRF-TOKEN=y; Path=/; SameSite=Strict\nold=; Max-Age=0' },
  }] };
  assert.deepEqual(passiveDast([t]), [], 'frame-ancestors stands for X-Frame-Options; a CSRF cookie is read by the page; a deleted cookie says nothing');
  const meta = { ...t, exchanges: [{ ...t.exchanges[0], resHeaders: { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff' }, res: { text: '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><meta name="referrer" content="no-referrer">' } }] };
  assert.deepEqual(passiveDast([meta]), [], 'a policy in a <meta> counts');
});

test('a cookie set on a redirect is checked: a login answers 302 with the session', () => {
  const login = (status: number): DastTrace => ({ flow: 'f', run: '1', participants: [{ id: 'shop', node: 'svc:shop' }], exchanges: [{ kind: 'http', from: 'browser', to: 'shop', method: 'POST', path: '/login', status, resHeaders: { location: '/', 'set-cookie': 'JSESSIONID=abc; Path=/' } }] });
  const expected = ['dast-cookie:svc:shop:JSESSIONID:HttpOnly', 'dast-cookie:svc:shop:JSESSIONID:SameSite'];
  assert.deepEqual(keys([login(302)]), expected);
  assert.deepEqual(keys([login(200)]), expected, 'as on any answer');
  const cors = { ...login(303), exchanges: [{ ...login(303).exchanges[0], resHeaders: { 'access-control-allow-origin': '*', 'access-control-allow-credentials': 'true' } }] };
  assert.deepEqual(keys([cors]), ['dast-cors:svc:shop'], 'nor its CORS; a redirect is no page, so no page header is asked of it');
});

test('a secret in a URL, by the whole words of its parameter\'s name', () => {
  for (const p of ['password', 'pwd', 'pass', 'access_token', 'id_token', 'refreshToken', 'apiKey', 'api_key', 'X-Api-Key', 'client_secret', 'jwt', 'auth', 'private_key', 'sessionId', 'session', 'jsessionid', 'PHPSESSID', 'credentials']) assert.ok(secretParam(p), p);
  for (const p of ['passengers', 'bypass_cache', 'passive', 'compass', 'sessions_count', 'tokens_left', 'session_state', 'pageToken', 'next_token', 'author', 'keyword', 'q']) assert.ok(!secretParam(p), p);
  const t: DastTrace = { flow: 'f', run: '1', participants: [{ id: 'shop', node: 'svc:shop' }], exchanges: [{ kind: 'http', from: 'browser', to: 'shop', method: 'GET', path: '/refunds;jsessionid=x1', query: 'passengers=2&jwt=e.y.j&tokens_left=4', status: 304 }] };
  assert.deepEqual(keys([t]), ['dast-url-secret:svc:shop:GET /refunds;jsessionid=x1 jsessionid', 'dast-url-secret:svc:shop:GET /refunds;jsessionid=x1 jwt']);
});

test('a stack trace in a 5xx body, in every language Laru reads; a plain error is none', () => {
  const STACKS: Array<[string, string]> = [
    ['Java', '{"trace":"java.lang.IllegalStateException\\n\\tat acme.Refunds.find(Refunds.java:42)"}'],
    ['Java', 'kotlin.KotlinNullPointerException\n\tat acme.RefundService.find(RefundService.kt:17)'],
    ['JavaScript', 'TypeError: x is undefined\n    at refund (/app/src/refunds.ts:12:7)\n    at /app/node_modules/express/lib/router/layer.js:95:5'],
    ['Python', 'Traceback (most recent call last):\n  File "/app/refunds/views.py", line 31, in refund'],
    ['Python', '{"detail":"  File \\"/app/refunds/api.py\\", line 9, in create"}'],
    ['Go', 'panic: runtime error: index out of range\n\ngoroutine 7 [running]:\nmain.refund()\n\t/src/refunds.go:44 +0x1d'],
    ['.NET', 'System.InvalidOperationException: Sequence contains no elements\n   at Shop.Refunds.Find() in /src/Refunds/RefundService.cs:line 27'],
    ['Ruby', "app/models/refund.rb:12:in `find'\nactionpack (7.1.0) lib/action_controller/metal.rb:227:in `dispatch'"],
    ['PHP', "PHP Fatal error:  Uncaught Error in /var/www/app/Refunds.php:12\nStack trace:\n#0 /var/www/app/Http/RefundController.php(31): find()"],
    // Laravel's debug JSON, its slashes escaped
    ['PHP', '{"message":"Undefined index: amount","exception":"ErrorException","file":"\\/var\\/www\\/html\\/app\\/Http\\/Controllers\\/RefundController.php","line":31,"trace":[{"file":"\\/var\\/www\\/html\\/vendor\\/laravel\\/framework\\/src\\/Illuminate\\/Foundation\\/Bootstrap\\/HandleExceptions.php","line":255,"function":"handleError"}]}'],
    // Symfony's, pretty-printed
    ['PHP', '{\n  "title": "An error occurred",\n  "status": 500,\n  "trace": [\n    {\n      "class": "App\\\\Controller\\\\RefundController",\n      "function": "find",\n      "file": "/app/src/Controller/RefundController.php",\n      "line": 42\n    }\n  ]\n}'],
    ['Rust', "thread 'tokio-runtime-worker' panicked at src/refunds.rs:40:18:\ncalled `Option::unwrap()` on a `None` value"],
  ];
  const at = (text: string, status = 500): DastTrace => ({ flow: 'f', run: '1', participants: [{ id: 'billing-api', node: 'svc:billing-api' }], exchanges: [{ kind: 'http', from: 'browser', to: 'billing-api', method: 'GET', path: '/refunds/1', status, resHeaders: { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff' }, res: { text } }] });
  for (const [lang, body] of STACKS) assert.equal(passiveDast([at(body)])[0]?.message, `svc:billing-api answered GET /refunds/1 500 with a stack trace (${lang}) in its body`, body);
  assert.deepEqual(passiveDast([at('{"type":"about:blank","title":"Internal Server Error","status":500}')]), []);
  assert.deepEqual(passiveDast([at(STACKS[0][1], 404)]), [], 'only a 5xx: a 4xx answers what was asked');
});

test('findings: the services\' DAST, an env by URL over https, accepted with a reason, and the service\'s context', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  await addRepo(ws, fx.billingUrl);
  await addRepo(ws, fx.portalUrl, { role: 'frontend' });
  await refreshMap(ws);
  const sd = join(ws.root, '.laru', 'runs');
  const put = (run: string, flow: string, t: object) => { mkdirSync(join(sd, run, 'flows', flow), { recursive: true }); writeFileSync(join(sd, run, 'flows', flow, 'trace.json'), JSON.stringify(t)); };
  // participants that name no map node: the map says billing-api and portal are services
  put('12', 'devolver-pago', { ...RECORDED, participants: RECORDED.participants!.map((p) => ({ id: p.id })) });
  // the app at a QA address over https: Laru knows no service there, so the env is the subject
  mkdirSync(join(ws.root, 'envs'), { recursive: true });
  writeFileSync(join(ws.root, 'envs', 'qa.yaml'), 'url: https://qa.shop.example\n');
  put('13', 'consultar', { flow: 'consultar', run: '13', env: 'qa', participants: [{ id: 'browser' }, { id: 'qa.shop.example', type: 'service' }, { id: 'cdn.example', type: 'service' }], exchanges: [
    { id: 'q1', kind: 'http', from: 'browser', to: 'qa.shop.example', method: 'GET', path: '/', status: 200, resHeaders: { 'content-type': 'text/html', 'content-security-policy': "frame-ancestors 'self'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'set-cookie': 'SESSION=z; Path=/; HttpOnly; SameSite=Lax' } },
    { id: 'q2', kind: 'http', from: 'browser', to: 'cdn.example', method: 'GET', path: '/font.woff2', status: 200, resHeaders: { 'content-type': 'font/woff2' } },
  ] });
  writeFileSync(join(sd, 'index.jsonl'), [{ run: '12', flow: 'devolver-pago', status: 'passed', at: '2026-11-20' }, { run: '13', flow: 'consultar', status: 'passed', at: '2026-11-21' }].map((x) => JSON.stringify(x)).join('\n') + '\n');

  const g = loadGraph(ws), k = loadKnowledge(ws);
  const dast = (await computeFindings(ws, g, k)).filter((f) => f.type.startsWith('dast-'));
  assert.ok(dast.some((f) => f.key === 'dast-cors:svc:billing-api' && f.severity === 'warning'), dast.map((f) => f.key).join('\n'));
  assert.deepEqual(dast.filter((f) => f.subject === 'env:qa').map((f) => f.key).sort(), ['dast-cookie:env:qa:SESSION:Secure', 'dast-hsts:env:qa'], 'over https: Secure and HSTS; never the CDN');
  assert.equal(dast.find((f) => f.key === 'dast-hsts:env:qa')!.message, 'env:qa answers GET / over HTTPS without Strict-Transport-Security');

  acceptFinding(ws, 'dast-cors:svc:billing-api', { reason: 'Solo en local: el gateway la cierra en producción', owner: 'Plataforma', until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) });
  assert.equal((await computeFindings(ws, g, k)).find((f) => f.key === 'dast-cors:svc:billing-api')?.accepted?.reason, 'Solo en local: el gateway la cierra en producción');
  const ctx = context(g, ws, 'svc:billing-api', 20000);
  assert.match(ctx, /## What the browser received from it in the last runs \(passive DAST\)[^#]*dast-stacktrace \(warning\): svc:billing-api answered GET \/refunds\/\{id\} 500/);
  assert.doesNotMatch(ctx, /dast-cors/, 'an accepted one is not open');
});
