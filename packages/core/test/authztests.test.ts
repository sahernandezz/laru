/**
 * Authorization tests against an app on this machine: a GraphQL sign-in that answers a JWT, an admin mutation the app
 * leaves open by mistake, a query that refuses with no session, and REST operations; the flows' traces say how the
 * browser signed in and carried its session, and what it sent each operation.
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { expects, requestOf, roleOf, signInOf, tokenIn, verdict, type AuthzTrace } from '../src/authztests.ts';
import { authzLines, computeFindings, initWorkspace, readAuthz, securityContext, securityInputs, testAuthz } from '../src/index.ts';

// built at runtime: no token- or password-shaped literal in the sources
const b64 = (x: object) => Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt = (claims: object) => [b64({ alg: 'HS256' }), b64(claims), 'c2ln'].join('.');
const pw = (who: string) => `${who}-${'k'.repeat(4)}-${7 * 6}`;

test('the pieces: a token, a role, what an «Auth» lets in, what an answer says, the request and the sign-in from the traces', () => {
  assert.equal(tokenIn(`{"data":{"login":{"token":"${jwt({ sub: 'a' })}"}}}`), jwt({ sub: 'a' }));
  assert.equal(tokenIn('{"auth":{"accessToken":"opaque-1"}}'), 'opaque-1');
  assert.equal(tokenIn('not json'), undefined);
  assert.equal(roleOf('ana', [{ kind: 'identity', what: 'ana, Ana Cliente (ana@x), rol USER; contraseña de vars.X' }]), 'user');
  assert.equal(roleOf('root', [], jwt({ authorities: [{ authority: 'ROLE_ADMIN' }] })), 'admin');
  assert.equal(roleOf('ops', [], jwt({ scope: 'support read' })), 'support');
  assert.equal(roleOf('x', [], 'opaque'), undefined);
  assert.equal(roleOf('x', [], `eyJ.${'%'}.x`), undefined, 'a token whose claims cannot be read says nothing');
  assert.deepEqual([expects(undefined, 'a', false), expects({ need: 'none' }, undefined, true), expects({ need: 'required' }, undefined, true), expects({ need: 'required' }, undefined, false), expects({ need: 'roles', roles: ['ROLE_Admin'] }, 'admin', false), expects({ need: 'roles', roles: ['admin'] }, undefined, false)],
    [undefined, true, false, true, true, undefined]);
  assert.deepEqual([verdict({ status: 401, text: '' }, false), verdict({ status: 204, text: '' }, false), verdict({ status: 302, text: '' }, false), verdict({ status: 200, text: '{"data":{"x":null}}' }, true), verdict({ status: 200, text: 'oops' }, true), verdict({ status: 200, text: '{"errors":[{"message":"Access Denied"}],"data":null}' }, true)],
    ['denied', 'allowed', 'unclear', 'unclear', 'unclear', 'denied']);
  const op = { contract: 'ctr:a', op: 'GET /orders/{id}', method: 'GET', path: '/orders/{id}', mismatch: false };
  assert.deepEqual(requestOf({ ...op, example: '`GET /orders/7`' }, 'api', []), { method: 'GET', target: '/orders/7' });
  assert.equal(requestOf({ ...op, example: 'GET /other' }, 'api', []), undefined, 'an example that is not its path, and no flow sent it');
  const cookie = signInOf([{ participants: [{ id: 'b', type: 'browser' }], exchanges: [
    { kind: 'http', from: 'b', to: 'web', method: 'POST', path: '/login', req: { text: 'username=ana&password=x' }, resHeaders: { 'set-cookie': 'sid=1' } },
  ] }]);
  assert.equal(cookie?.carry, 'cookie', 'a session in a cookie is carried as one');
  const reg = (q: string) => ({ kind: 'http', from: 'b', to: 'api', method: 'POST', path: '/graphql', req: { text: JSON.stringify({ query: q, variables: { email: 'a@x', password: 'p' } }) }, res: { text: `{"t":"${jwt({ sub: 'a' })}"}` } });
  const two = (qs: string[]) => signInOf([{ participants: [{ id: 'b', type: 'browser' }], exchanges: qs.map(reg) }])?.req.body;
  assert.match(two(['mutation register($email: String!) {\n register(email: $email) { token } }', 'mutation ($email: String!) { login(email: $email) { token } }'])!, /login/, 'a sign-up answers a session too, but the sign-in is the login');
  assert.equal(two(['mutation { register(email: "a") { token } }']), undefined, 'a sign-up alone is no sign-in');
  assert.match(two(['mutation { session(email: "a") { token } }'])!, /session/, 'one that says nothing else is taken');
  assert.equal(signInOf([{ exchanges: [{ kind: 'http', from: 'b', to: 'web', path: '/login', req: { text: '{"email":"a","password":"b"}' }, res: { text: '{}' } }] }]), undefined, 'no session back, no sign-in');
});

test('laru security authz: every operation as nobody and as each identity; what lets in who its «Auth» leaves out is a finding', async (t) => {
  const tokens = new Map([[jwt({ sub: 'admin', role: 'ADMIN' }), 'admin'], [jwt({ sub: 'ana' }), 'ana']]);
  const users = new Map([['admin@x', [pw('admin'), jwt({ sub: 'admin', role: 'ADMIN' })]], ['ana@x', [pw('ana'), jwt({ sub: 'ana' })]]]);
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const who = tokens.get(String(req.headers.authorization ?? '').replace(/^Bearer /, ''));
      const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (req.url === '/graphql') {
        const b = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { query: string; variables?: { input?: { email: string; password: string } } };
        if (b.query.includes('login')) { const u = users.get(b.variables?.input?.email ?? ''); return json(200, u && u[0] === b.variables?.input?.password ? { data: { login: { token: u[1] } } } : { errors: [{ message: 'Bad credentials' }], data: { login: null } }); }
        if (b.query.includes('deleteProduct')) return json(200, { data: { deleteProduct: true } }); // the bug: nothing asks who
        if (b.query.includes('getMyOrders')) return json(200, who ? { data: { getMyOrders: [] } } : { errors: [{ message: 'Unauthorized' }], data: null });
      }
      if (req.url === '/api/profile') return json(who ? 200 : 401, {});
      if (req.url?.startsWith('/api/catalog')) return json(200, []);
      return json(500, {});
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;

  const old = jwt({ sub: 'old' });
  const traces: AuthzTrace[] = [{
    participants: [{ id: 'browser', type: 'browser' }, { id: 'api', type: 'service', node: 'svc:api' }],
    exchanges: [
      { kind: 'http', from: 'browser', to: 'api', method: 'POST', path: '/graphql', reqHeaders: { 'content-type': 'application/json' }, req: { text: JSON.stringify({ query: 'mutation ($input: LoginInput!) { login(input: $input) { token } }', variables: { input: { email: 'old@x', password: pw('old') } } }) }, res: { text: JSON.stringify({ data: { login: { token: old } } }) } },
      { kind: 'http', from: 'browser', to: 'api', method: 'POST', path: '/graphql', reqHeaders: { authorization: `Bearer ${old}` }, req: { text: JSON.stringify({ query: 'mutation { deleteProduct(id: "1") }' }) } },
      { kind: 'http', from: 'browser', to: 'api', method: 'POST', path: '/graphql', reqHeaders: { authorization: `Bearer ${old}` }, req: { text: JSON.stringify({ query: '{ getMyOrders { id } }' }) } },
    ],
  }];
  const row = (method: string, path: string, auth: string, summary = '', example = '') => ({ method, path, service: 'svc:api', summary, auth, ...(example ? { example } : {}) });
  const k = { pieces: [{ id: 'ctr:api', type: 'contract', title: 'API', status: 'active', fields: { operations: [
    row('POST', '/graphql', 'roles: admin', 'mutation `deleteProduct`: borra un producto.'),
    row('POST', '/graphql', 'required', 'query `getMyOrders`: mis pedidos.'),
    row('GET', '/api/profile', 'required', '', '`GET /api/profile`'),
    row('GET', '/api/catalog', 'none', '', 'GET /api/catalog'),
    row('POST', '/api/broken', 'required', '', 'POST /api/broken {}'),
    row('GET', '/api/nobody', 'required'),
    row('GET', '/api/catalog/all', '', '', 'GET /api/catalog/all'),
  ] } }], byId: new Map(), issues: [] } as never;
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-authz-')), { app: 'tienda', title: 'Tienda' });
  const view = { services: [{ service: 'api', health: 'running' }], addresses: [{ service: 'api', url: `http://127.0.0.1:${port}/` }] };
  const seen: number[] = [];
  const r = await testAuthz(ws, k, null, 'f-comprar', view, {
    identities: [{ name: 'admin', email: 'admin@x', password: pw('admin') }, { name: 'ana', email: 'ana@x', password: pw('ana') }, { name: 'ghost', email: 'g@x' }, { name: 'bad', email: 'bad@x', password: 'nope-nope' }],
    given: [{ kind: 'identity', what: 'ana, Ana (ana@x), rol USER' }], traces, each: (_c, done) => seen.push(done),
  });
  assert.deepEqual(r.identities.map((i) => [i.name, i.role, i.signedIn, i.why]), [
    ['admin', 'admin', true, undefined], ['ana', 'user', true, undefined],
    ['ghost', undefined, false, 'its scenario does not give its email and password'], ['bad', undefined, false, 'its sign-in answered 200: «Bad credentials»'],
  ]);
  const got = (op: string) => r.calls.filter((c) => c.op === op).map((c) => `${c.who}:${c.got}${c.expected === undefined ? '' : c.expected ? '+' : '-'}`);
  assert.deepEqual(got('mutation deleteProduct'), ['anon:allowed-', 'admin:allowed+', 'ana:allowed-']);
  assert.deepEqual(got('query getMyOrders'), ['anon:denied-', 'admin:allowed+', 'ana:allowed+']);
  assert.deepEqual(got('GET /api/profile'), ['anon:denied-', 'admin:allowed+', 'ana:allowed+']);
  assert.deepEqual(got('GET /api/catalog'), ['anon:allowed+', 'admin:allowed+', 'ana:allowed+']);
  assert.deepEqual(got('POST /api/broken'), ['anon:unclear-', 'admin:unclear+', 'ana:unclear+']);
  assert.deepEqual(r.untried, [{ contract: 'ctr:api', op: 'GET /api/nobody', why: 'no example and no flow sends it' }]);
  assert.equal(seen.at(-1), 18);
  assert.equal(readAuthz(ws)?.env, 'f-comprar', 'the run is kept');

  const f = (await computeFindings(ws, null, k)).filter((x) => x.type === 'authz-open');
  assert.deepEqual(f.map((x) => x.message), [
    'mutation deleteProduct (ctr:api) lets in a caller with no session, which its «Auth» leaves out: POST /graphql answered 200 on f-comprar',
    'mutation deleteProduct (ctr:api) lets in ana (role user), which its «Auth» leaves out: POST /graphql answered 200 on f-comprar',
  ]);
  const ctx = securityContext(k, null, null, f, 'svc:api', await securityInputs(ws, k));
  assert.equal(ctx.authz.tested?.calls.length, 18);
  assert.deepEqual(authzLines(ctx.authz.tested).slice(1), ['  - ghost could not sign in: its scenario does not give its email and password', '  - bad could not sign in: its sign-in answered 200: «Bad credentials»', '  - mutation deleteProduct lets in nobody signed in: POST /graphql → 200', '  - mutation deleteProduct lets in ana: POST /graphql → 200', '  - with no «Auth» declared, a caller with no session gets in: GET /api/catalog/all. Declare who may call each in its contract']);
  assert.match(authzLines(undefined)[0], /not tested against a running app yet/);

  // a service that does not run, and no flow that signs in
  const none = await testAuthz(ws, k, null, 'f-x', { services: [], addresses: [] }, { identities: [{ name: 'a', email: 'a@x', password: 'p' }], given: [], traces: [] });
  assert.deepEqual([none.identities[0].why, none.untried.length, none.calls.length], ['no flow signs in with an email and a password in the last runs', 7, 0]);
  const down = await testAuthz(ws, k, null, 'f-x', { services: [], addresses: [] }, { identities: [{ name: 'a', email: 'a@x', password: 'p' }], given: [], traces });
  assert.equal(down.identities[0].why, 'api does not run in f-x');
});
