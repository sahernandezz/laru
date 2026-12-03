/**
 * Sessions and tokens against an app on this machine: it accepts alg none, signs with a key written in the code,
 * ignores the expiry, keeps a token alive after its sign-out and counts no wrong password; its recovery codes are
 * limited. A second run with nothing to go on skips every check, each with why.
 */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AuthzTrace } from '../src/authztests.ts';
import { computeFindings, initWorkspace, readSessions, securityContext, sessionLines, testSessions } from '../src/index.ts';
import { keyOf } from '../src/sessiontests.ts';

// built at runtime: no key-, token- or password-shaped literal in the sources
const KEY = ['k9', 'Zq'.repeat(14), '7x'].join('');
const pw = ['marea', 'alta', String(3 * 14)].join('-');
const b64 = (x: object) => Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt = (claims: object) => { const h = b64({ alg: 'HS256', typ: 'JWT' }), p = b64(claims); return `${h}.${p}.${createHmac('sha256', KEY).update(`${h}.${p}`).digest('base64url')}`; };

test('which secret of the code signs a token, in its text or in the bytes its base64 writes', () => {
  const t = jwt({ sub: 'a' });
  assert.equal(keyOf(t, [{ where: 'x:a.ts:1', value: 'other-key-1' }, { where: 'x:b.ts:2', value: KEY }])?.where, 'x:b.ts:2');
  const raw = Buffer.from(KEY), h = b64({ alg: 'HS512' }), p = b64({ sub: 'b' });
  assert.equal(keyOf(`${h}.${p}.${createHmac('sha512', raw).update(`${h}.${p}`).digest('base64url')}`, [{ where: 'y', value: raw.toString('base64') }])?.where, 'y');
  assert.equal(keyOf(`${b64({ alg: 'RS256' })}.${p}.x`, [{ where: 'y', value: KEY }]), undefined);
  assert.equal(keyOf('not-a.jwt.at-all', [{ where: 'y', value: KEY }]), undefined);
});

test('laru security session: forged, expired and signed-out tokens, and guessing; each weakness a finding', async (t) => {
  let codes = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, string> : {};
      const json = (status: number, x: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(x));
      const token = String(req.headers.authorization ?? '').replace(/^Bearer /, ''), [h = '', p = '', sig = ''] = token.split('.');
      // the bugs: alg none goes through and exp is never read
      const alg = (() => { try { return (JSON.parse(Buffer.from(h, 'base64url').toString()) as { alg: string }).alg; } catch { return ''; } })();
      const ok = token && (alg === 'none' || createHmac('sha256', KEY).update(`${h}.${p}`).digest('base64url') === sig);
      if (req.url === '/login') return json(200, body.password === pw ? { token: jwt({ sub: body.email }) } : { error: 'bad credentials' });
      if (req.url === '/me') return ok ? json(200, { email: 'ana@x', orders: 2 }) : json(401, {});
      if (req.url === '/logout') return json(200, {});
      if (req.url === '/recover/verify') return ++codes > 5 ? json(429, { error: 'too many tries' }) : json(400, { error: 'invalid code' });
      return json(404, {});
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port, old = jwt({ sub: 'old' });
  const traces: AuthzTrace[] = [{
    participants: [{ id: 'browser', type: 'browser' }, { id: 'api', type: 'service', node: 'svc:api' }],
    exchanges: [
      { kind: 'http', from: 'browser', to: 'api', method: 'POST', path: '/login', reqHeaders: { 'content-type': 'application/json' }, req: { text: JSON.stringify({ email: 'old@x', password: pw }) }, res: { text: JSON.stringify({ token: old }) } },
      { kind: 'http', from: 'browser', to: 'api', method: 'GET', path: '/me', reqHeaders: { authorization: `Bearer ${old}` } },
      { kind: 'http', from: 'browser', to: 'api', method: 'POST', path: '/logout', reqHeaders: { authorization: `Bearer ${old}` }, req: { text: '{}' } },
      { kind: 'http', from: 'browser', to: 'api', method: 'POST', path: '/recover/verify', req: { text: '{"email":"old@x","code":"482913"}' } },
    ],
  }];
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-session-')), { app: 'tienda', title: 'Tienda' });
  const view = { services: [{ service: 'api', health: 'running' }], addresses: [{ service: 'api', url: `http://127.0.0.1:${port}` }] };
  const r = await testSessions(ws, 'f-entrar', view, { identities: [{ name: 'ana', email: 'ana@x', password: pw }], given: [], traces, keys: [{ where: 'shop:src/Jwt.java:12', value: KEY }] });
  assert.equal(r.probe, 'GET /me as ana');
  assert.deepEqual(r.results.map((x) => `${x.check}:${x.result}`), ['alg-none:weak', 'bad-signature:ok', 'key-in-code:weak', 'expired:weak', 'logout:weak', 'brute-login:weak', 'brute-code:ok']);
  assert.match(r.results[2].detail, /^the session tokens are signed with the key written in shop:src\/Jwt\.java:12/);
  assert.ok(!JSON.stringify(r).includes(KEY), 'the key is never written');
  assert.equal(readSessions(ws)?.env, 'f-entrar');

  const k = { pieces: [], byId: new Map(), issues: [] } as never;
  const f = (await computeFindings(ws, null, k)).filter((x) => x.type === 'session-weak');
  assert.deepEqual(f.map((x) => `${x.subject} ${x.severity} ${x.message.split(':')[0]}`), ['svc:api error alg-none', 'svc:api error key-in-code', 'svc:api error expired', 'svc:api warning logout', 'svc:api warning brute-login']);
  const lines = sessionLines(securityContext(k, null, null, f, undefined, { sessions: r }).sessions);
  assert.match(lines[0], /^## Sessions and tokens, tested on f-entrar [^(]+\(probe: GET \/me as ana\): 5 weak$/);
  assert.equal(lines[6], '- WEAK brute-login: 12 wrong passwords in a row for ana at POST /login were answered alike (200), with no limit or lock');
  assert.match(sessionLines(undefined)[0], /not tested yet: laru security session/);

  // nothing to go on: no sign-in, no probe, no sign-out, no code
  const none = await testSessions(ws, 'f-x', view, { identities: [], given: [], traces: [], keys: [] });
  assert.deepEqual(none.results.map((x) => `${x.check}:${x.result}:${x.detail}`), [
    'alg-none:skipped:no identity could sign in', 'bad-signature:skipped:no identity could sign in', 'key-in-code:skipped:no identity could sign in', 'expired:skipped:no identity could sign in',
    'logout:skipped:no flow signs out against the server: a token lives until it expires', 'brute-login:skipped:no flow signs in with an email and a password', 'brute-code:skipped:no flow sends a recovery or one-time code',
  ]);
});
