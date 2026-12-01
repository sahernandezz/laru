/**
 * Fuzzing against an app on this machine: an order that fails on a long note with a stack trace, takes a text as its
 * quantity and echoes a field it does not declare; a GraphQL mutation that fails on a null; a search whose odd text
 * shows the ORM's exception. Operations with no request, or no caller let in, are skipped with why.
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AuthzTrace } from '../src/authztests.ts';
import { judge } from '../src/fuzztests.ts';
import { computeFindings, fuzzLines, initWorkspace, readFuzz, securityContext, testFuzz, variants } from '../src/index.ts';

test('one input changed at a time: query, JSON, GraphQL variables or inline arguments, and a field it does not declare', () => {
  assert.deepEqual(variants('/s?q=mug&page=2').map((v) => `${v.field}: ${v.what} → ${v.target}`).slice(0, 5), [
    'q: a number where it takes text → /s?q=12345&page=2', 'q: null → /s?q=&page=2', `q: a text of 10 000 characters → /s?q=${'A'.repeat(10_000)}&page=2`, 'q: quotes, brackets and a NUL byte → /s?q=%27%22%3C%3E%7B%7D%25%00&page=2', 'page: a text where it takes a number → /s?q=mug&page=laru-fuzz',
  ]);
  const inline = variants('/graphql', JSON.stringify({ query: 'mutation { rate(id: 7, note: "ok") }' }));
  assert.deepEqual(inline.map((v) => `${v.field}: ${v.what}`).slice(0, 2), ['id: a text where it takes a number', 'id: null']);
  assert.match(inline[0].body!, /rate\(id: \\"laru-fuzz\\", note/);
  const vars = variants('/graphql', JSON.stringify({ query: 'mutation ($input: In!) { save(input: $input) }', variables: { input: { name: 'x', on: true, tags: ['a'] } } }));
  assert.deepEqual(vars.map((v) => `${v.field}: ${v.what}`), ['name: a number where it takes text', 'name: null', 'name: a text of 10 000 characters', 'name: quotes, brackets and a NUL byte', 'on: a text where it takes true or false', 'on: null', 'tags: a number where it takes text', 'tags: null', 'tags: a text of 10 000 characters', 'tags: quotes, brackets and a NUL byte', 'laruFuzzExtra: a field it does not declare']);
  assert.match(vars.at(-1)!.body!, /"input":\{"name":"x","on":true,"tags":\["a"\],"laruFuzzExtra":"laru-extra-7f3"\}/);
  assert.deepEqual([variants('/x', 'not json'), variants('/x', '[1]')], [[], []]);
  assert.deepEqual([judge({ status: 200, text: '{}' }), judge({ status: 200, text: '{"errors":[{"extensions":{"classification":"INTERNAL_ERROR"}}]}' })?.kind], [undefined, 'server-error']);
});

test('laru security fuzz: each operation with its inputs changed; what the app does not hold is a finding', async (t) => {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url!, 'http://x'), text = Buffer.concat(chunks).toString('utf8'), body = text ? JSON.parse(text) as Record<string, unknown> : {};
      const json = (status: number, x: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(typeof x === 'string' ? x : JSON.stringify(x));
      if (u.pathname === '/orders') {
        if (String(body.note ?? '').length > 1000) return json(500, 'java.lang.IllegalStateException: value too long\n\tat com.shop.OrderService.save(OrderService.java:42)');
        return json(200, { id: 1, ...body }); // the bugs: any quantity is taken, and every field comes back
      }
      if (u.pathname === '/graphql') {
        const input = (body.variables as { input?: { name?: unknown } } | undefined)?.input;
        return input && input.name === null ? json(200, { errors: [{ message: 'oops', extensions: { classification: 'INTERNAL_ERROR' } }], data: null }) : json(200, { data: { save: true } });
      }
      if (u.pathname === '/search') return /[<>]/.test(u.searchParams.get('q') ?? '') ? json(400, { error: 'org.hibernate.QueryException: unexpected char' }) : json(200, { items: [] });
      if (u.pathname === '/admin') return json(403, {});
      return json(404, {});
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const traces: AuthzTrace[] = [{
    participants: [{ id: 'browser', type: 'browser' }, { id: 'api', type: 'service', node: 'svc:api' }],
    exchanges: [{ kind: 'http', from: 'browser', to: 'api', method: 'POST', path: '/graphql', reqHeaders: { 'content-type': 'application/json' }, req: { text: JSON.stringify({ query: 'mutation ($input: In!) { save(input: $input) }', variables: { input: { name: 'Mug' } } }) } }],
  }];
  const row = (method: string, path: string, summary: string, example = '') => ({ method, path, service: 'svc:api', summary, ...(example ? { example } : {}) });
  const k = { pieces: [{ id: 'ctr:api', type: 'contract', title: 'API', status: 'active', fields: { operations: [
    row('POST', '/orders', 'Crea un pedido.', 'POST /orders {"quantity": 2, "note": "en la puerta"}'),
    row('POST', '/graphql', 'mutation `save`: guarda.'),
    row('GET', '/search', 'Busca.', 'GET /search?q=mug'),
    row('GET', '/admin', 'Panel.', 'GET /admin'),
    row('GET', '/nothing', 'Sin ejemplo.'),
  ] } }], byId: new Map(), issues: [] } as never;
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-fuzz-')), { app: 'tienda', title: 'Tienda' });
  const view = { services: [{ service: 'api', health: 'running' }], addresses: [{ service: 'api', url: `http://127.0.0.1:${port}` }] };
  const progress: number[] = [];
  const r = await testFuzz(ws, k, null, 'f-comprar', view, { identities: [], given: [], traces, each: (_op, n) => progress.push(n) });
  assert.deepEqual(r.hits.map((h) => `${h.op} · ${h.field} · ${h.kind} · ${h.status}`), [
    'POST /orders · quantity · slips · 200', 'POST /orders · note · server-error · 500', 'POST /orders · laruFuzzExtra · slips · 200',
    'mutation save · name · server-error · 200', 'GET /search · q · internals · 400',
  ]);
  assert.match(r.hits[1].evidence, /OrderService\.java:42/);
  assert.deepEqual(r.skipped, [{ op: 'GET /admin', why: 'no caller gets an answer to the request as it was sent' }, { op: 'GET /nothing', why: 'no example and no flow sends it' }]);
  assert.deepEqual([r.ops, progress.length > 0, readFuzz(ws)?.env], [3, true, 'f-comprar']);

  const f = (await computeFindings(ws, null, k)).filter((x) => x.type === 'fuzz');
  assert.deepEqual(f.map((x) => `${x.severity} ${x.message.split(' (')[0]}`), [
    'warning POST /orders: with a text where it takes a number in quantity, it takes it as good',
    'error POST /orders: with a text of 10 000 characters in note, it fails with a server error',
    'warning POST /orders: with a field it does not declare in laruFuzzExtra, it takes it as good',
    'error mutation save: with null in name, it fails with a server error',
    'error GET /search: with quotes, brackets and a NUL byte in q, it shows its insides',
  ]);
  const lines = fuzzLines(securityContext(k, null, null, f, undefined, { fuzz: r }).fuzz);
  assert.match(lines[0], /^## Invalid inputs \(fuzzing\), on f-comprar [^:]+:\d\d: 3 operations, \d+ requests, 5 inputs the app does not hold; 2 operations not sent$/);
  assert.match(fuzzLines(undefined)[0], /not tested yet: laru security fuzz/);
  assert.match(fuzzLines({ ...r, hits: Array.from({ length: 22 }, () => r.hits[0]) }).at(-1)!, /^- and 2 more$/);
});
