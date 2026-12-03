/**
 * Injection guided by the traces, against an app on this machine: a search that concatenates its term into SQL, a
 * fetch of the address it is handed, a greeting that runs its name through a template, and two that do it right (one
 * of them only with a session).
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AuthzTrace } from '../src/authztests.ts';
import { computeFindings, initWorkspace, injectionLines, readInjection, securityContext, taintedParams, testInjection } from '../src/index.ts';

const jwt = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from('{"sub":"ana"}').toString('base64url'), 'c2ln'].join('.');
const pw = ['canto', 'rodado', String(6 * 7)].join('-');

const traces: AuthzTrace[] = [{
  participants: [{ id: 'browser', type: 'browser' }, { id: 'api', type: 'service', node: 'svc:api' }, { id: 'db', type: 'datastore', node: 'ds:db' }, { id: 'img.example', type: 'external', node: 'ext:img.example' }],
  exchanges: [
    { kind: 'http', from: 'browser', to: 'api', method: 'POST', path: '/login', reqHeaders: { 'content-type': 'application/json' }, req: { text: JSON.stringify({ email: 'old@x', password: pw }) }, res: { text: JSON.stringify({ token: 'eyJ0.e30.old' }) } },
    { kind: 'http', from: 'browser', to: 'api', method: 'GET', path: '/search', query: 'q=mug', res: { text: '{"items":["Acme Mug"]}' } },
    { kind: 'sql', from: 'api', to: 'db', req: { text: "select name from product where name like '%mug%'" } },
    { kind: 'http', from: 'browser', to: 'api', method: 'POST', path: '/fetch', req: { text: '{"url":"https://img.example/x.png"}' }, res: { text: '{"ok":true}' } },
    { kind: 'http', from: 'api', to: 'img.example', method: 'GET', path: '/x.png' },
    { kind: 'http', from: 'browser', to: 'api', method: 'POST', path: '/greet', req: { text: '{"name":"ana-lucia"}' }, res: { text: 'Hola ana-lucia' } },
    { kind: 'http', from: 'browser', to: 'api', method: 'GET', path: '/safe', query: 'term=book', res: { text: '{"items":[]}' } },
    { kind: 'sql', from: 'api', to: 'db', req: { text: "select name from product where name like '%book%'" } },
    { kind: 'http', from: 'browser', to: 'api', method: 'GET', path: '/mine', query: 'tag=rojo', reqHeaders: { authorization: 'Bearer eyJ0.e30.old' }, res: { text: '{"items":[]}' } },
    { kind: 'sql', from: 'api', to: 'db', req: { text: "select * from item where tag = 'rojo'" } },
    { kind: 'http', from: 'browser', to: 'api', method: 'GET', path: '/plain', query: 'x=nothing-goes-anywhere', res: { text: '{}' } },
  ],
}];

test('the traces say which parameter reaches a query, an outgoing URL or the answer', () => {
  assert.deepEqual(taintedParams(traces).map((t) => `${t.op} · ${t.field} → ${t.sinks.map((s) => `${s.kind}:${s.at}`).join(',')}`), [
    'GET /search · q → sql:ds:db',
    'POST /fetch · url → url:ext:img.example',
    'POST /greet · name → reflected:response',
    'GET /safe · term → sql:ds:db',
    'GET /mine · tag → sql:ds:db',
  ]);
});

test('laru security inject: each tainted parameter with the payloads of where it goes; what the app takes as code is a finding', async (t) => {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url!, 'http://x'), body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, string> : {};
      const send = (status: number, text: string) => res.writeHead(status, { 'content-type': 'application/json' }).end(text);
      if (u.pathname === '/login') return send(200, JSON.stringify(body.password === pw ? { token: jwt } : {}));
      if (u.pathname === '/search') {
        // the bug: the term goes into the query as text
        const q = u.searchParams.get('q')!, sql = `name like '%${q}%'`;
        if ((sql.match(/'/g) ?? []).length % 2) return send(500, '{"error":"PSQLException: unterminated quoted string"}');
        return send(200, sql.includes("'1'='2") ? '{"items":[]}' : '{"items":["Acme Mug"]}');
      }
      if (u.pathname === '/fetch') return body.url?.startsWith('http://127.0.0.1:9') ? send(500, '{"error":"I/O error on GET request: Connection refused"}') : send(200, '{"ok":true}');
      if (u.pathname === '/greet') return send(200, `Hola ${body.name?.replace('{{7*191}}', '1337')}`);
      if (u.pathname === '/mine') return req.headers.authorization === `Bearer ${jwt}` ? send(200, '{"items":[]}') : send(401, '{}');
      return send(200, '{"items":[]}');
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-inject-')), { app: 'tienda', title: 'Tienda' });
  const view = { services: [{ service: 'api', health: 'running' }], addresses: [{ service: 'api', url: `http://127.0.0.1:${port}` }] };
  const seen: string[] = [];
  const r = await testInjection(ws, 'f-buscar', view, { identities: [{ name: 'ana', email: 'ana@x', password: pw }], given: [], traces, each: (x) => seen.push(x.op) });
  assert.deepEqual(r.identities.map((i) => i.signedIn), [true]);
  assert.deepEqual(r.tries.map((x) => `${x.op} ${x.kind} ${x.hit}`), [
    'GET /search sql true', 'GET /search sql true', 'POST /fetch url true', 'POST /greet reflected true',
    'GET /safe sql false', 'GET /safe sql false', 'GET /mine sql false', 'GET /mine sql false',
  ], 'the one that needs a session is tried with it');
  assert.equal(seen.length, 8);
  assert.match(r.tries[0].evidence!, /^the answer says «PSQLException»; the query it reaches: select name from product where name like '%mug%'/);
  assert.equal(readInjection(ws)?.env, 'f-buscar');

  const k = { pieces: [], byId: new Map(), issues: [] } as never;
  const f = (await computeFindings(ws, null, k)).filter((x) => x.type === 'injection');
  assert.deepEqual(f.map((x) => /^(.+?): its (\w+) takes ([^:]+):/.exec(x.message)!.slice(1).join(' · ')), ['GET /search · q · SQL injection', 'POST /fetch · url · server-side request forgery', 'POST /greet · name · template injection'], 'one finding per parameter and what it takes');
  const ctx = securityContext(k, null, null, f, undefined, { reach: taintedParams(traces), injection: r });
  const lines = injectionLines(ctx.injection);
  assert.equal(lines[0], '## Injection, guided by the traces: 3 parameters reach a query, 1 an outgoing URL, 1 come back in the answer');
  assert.match(lines.join('\n'), /- tested on f-buscar [^:]+:\d\d: 8 tries, 4 the app took as code\n  - GET \/search: q \(sql\) with «mug'»/);
  assert.match(injectionLines(securityContext(k, null, null, [], undefined, { reach: taintedParams(traces) }).injection).at(-1)!, /not tested yet: laru security inject/);
  assert.match(injectionLines(securityContext(k, null, null, []).injection).at(-1)!, /show no parameter reaching/);

  // a service that does not run, and a request no caller gets an answer to
  const none = await testInjection(ws, 'f-x', { services: [], addresses: [] }, { identities: [], given: [], traces });
  assert.deepEqual([none.tries.length, none.skipped[0]?.why], [0, 'api does not run in f-x']);
  const locked = await testInjection(ws, 'f-x', view, { identities: [], given: [], traces: [{ ...traces[0], exchanges: traces[0].exchanges.filter((x) => x.path !== '/search' && x.path !== '/fetch' && x.path !== '/greet' && x.path !== '/safe') }] });
  assert.deepEqual(locked.skipped.map((x) => x.why), ['no caller gets an answer to the request as the flow sent it']);
});
