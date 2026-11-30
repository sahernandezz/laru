import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { computeFindings, contractLines, contractReports, initWorkspace, knowledgeWrite, loadKnowledge, shapeOf, shapeProblems, stateDir, testContracts, testPlanContrast } from '../src/index.ts';

test('a body as a contract writes it: fields with their types, optional, nested, lists, enums; a word it does not know is no type', () => {
  assert.deepEqual(shapeOf('201 with the return `{ id: UUID, state: requested | approved, refund?: number | null, lines: [{ sku, qty: int }], owner: { name: string }, note: amount }`'), { kind: 'object', fields: [
    { name: 'id', optional: false, nullable: false, type: { kind: 'string' } },
    { name: 'state', optional: false, nullable: false, type: { kind: 'enum', values: ['requested', 'approved'] } },
    { name: 'refund', optional: true, nullable: true, type: { kind: 'number' } },
    { name: 'lines', optional: false, nullable: false, type: { kind: 'array', of: { kind: 'object', fields: [{ name: 'sku', optional: false, nullable: false }, { name: 'qty', optional: false, nullable: false, type: { kind: 'integer' } }] } } },
    { name: 'owner', optional: false, nullable: false, type: { kind: 'object', fields: [{ name: 'name', optional: false, nullable: false, type: { kind: 'string' } }] } },
    { name: 'note', optional: false, nullable: false },
  ] });
  assert.deepEqual(shapeOf('200 con la lista `[{ id, tags: string[], total: Map<String, Integer>, activa: booleano }]`'), { kind: 'array', of: { kind: 'object', fields: [
    { name: 'id', optional: false, nullable: false }, { name: 'tags', optional: false, nullable: false, type: { kind: 'array', of: { kind: 'string' } } },
    { name: 'total', optional: false, nullable: false }, { name: 'activa', optional: false, nullable: false, type: { kind: 'boolean' } },
  ] } });
  assert.equal(shapeOf('204, no body'), undefined);
  assert.equal(shapeOf('200 with the `Return` it names'), undefined, 'a named type: its fields are not here');
  assert.equal(shapeOf('201 with the header Location `/returns/{id}`'), undefined, 'a path\'s placeholder is no body');
  assert.deepEqual(shapeOf('200 with the list [{ id }] of its returns'), { kind: 'array', of: { kind: 'object', fields: [{ name: 'id', optional: false, nullable: false }] } }, 'out of backticks too, whichever opens first');

  const s = shapeOf('`{ id: UUID, state: requested | approved, refund: number, lines: [{ sku, qty: int }], note?: string }`')!;
  assert.deepEqual(shapeProblems({ id: 'r-1', state: 'approved', refund: 12.5, lines: [{ sku: 'a', qty: 1 }] }, s), []);
  assert.deepEqual(shapeProblems({ id: 7, state: 'lost', refund: null, lines: [{ qty: 1.5 }, { sku: 'b' }] }, s), [
    '`id` is number where it declares string', '`state` is none of requested | approved', '`refund` is null: write `refund?` if it may be', '`lines[].sku` is missing', '`lines[].qty` is number where it declares integer',
  ], 'the first element that strays says it for the list');
  assert.deepEqual(shapeProblems([], s), ['its body is array where it declares object']);
  const union = shapeOf('`{ payment: CardPayment | BankTransfer, state: requested | approved }`')!;
  assert.deepEqual(shapeProblems({ payment: { kind: 'card' }, state: 1 }, union), [], 'a union of types, or an enum sent as its number, is not held against strings');
});

/** A service on this machine standing in for shop-api behind the env's entrance, which routes by the name in Host. */
async function shopApi() {
  const seen: Array<{ host?: string; method?: string; url?: string; body: string }> = [];
  const json = (res: ServerResponse, status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
  const answer = (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'POST' && req.url === '/returns') return json(res, 201, { id: 'r-1', state: 'requested', refund: 12 });
    if (req.method === 'GET' && req.url === '/returns/r-1') return json(res, 200, { id: 'r-1', state: 'lost' });
    if (req.method === 'GET' && req.url === '/returns') return json(res, 500, { error: 'boom' });
    if (req.method === 'DELETE') return json(res, 409, { error: 'already refunded' });
    if (req.url === '/returns/r-1/approve') return res.writeHead(201, { location: '/returns/r-1' }).end();
    if (req.url === '/returns/r-1/label') return res.writeHead(200, { 'content-type': 'text/html' }).end('<p>label</p>');
    return json(res, 404, {});
  };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += String(c); });
    req.on('end', () => { seen.push({ host: req.headers.host, method: req.method, url: req.url, body }); answer(req, res); });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, seen, port: (server.address() as { port: number }).port };
}

test('the contracts against an env: each operation sent to its service with its example, its status, content type and fields checked; one lacking data, or whose service does not run there, skipped with the reason; kept as JUnit, a finding when it fails, the contract level of its test plan', async (t) => {
  const api = await shopApi();
  t.after(() => api.server.close());
  const ws = initWorkspace(join(mkdtempSync(join(tmpdir(), 'laru-ctr-')), 'ws'), { app: 'comercio', title: 'Comercio' });
  const w = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, x); assert.ok(r.ok, JSON.stringify(r.issues)); };
  w({ type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Devoluciones'] } });
  w({ type: 'service', id: 'svc:shop-api', in: 'app:comercio', title: 'shop-api', summary: 'La tienda.', fields: { responsibility: 'Vender y devolver.' } });
  w({ type: 'service', id: 'svc:mailer', in: 'app:comercio', title: 'mailer', summary: 'Correos.', fields: { responsibility: 'Enviar correos.' } });
  w({ type: 'module', id: 'mod:devoluciones', in: 'app:comercio', title: 'Devoluciones', summary: 'Devolver pedidos.', kind: 'area', fields: { purpose: 'Devolver un pedido pagado.' } });
  w({ type: 'scenario', in: 'app:comercio', title: 'Devolucion pedida', status: 'active', summary: 'Hay una devolución r-1.', fields: { given: [{ kind: 'data', what: 'La devolución r-1' }] } });
  const op = (method: string, path: string, response: string, more: Record<string, string> = {}) => ({ method, path, service: 'svc:shop-api', summary: `${method} ${path}`, request: 'none', response, ...more });
  w({ type: 'contract', in: 'mod:devoluciones', title: 'API de devoluciones', status: 'active', summary: 'Pedir y seguir devoluciones.', fields: {
    purpose: 'El portal pide devoluciones.', auth: 'El token del cliente.',
    operations: [
      op('POST', '/returns', '201 with the return `{ id: UUID, state: requested | approved, refund: number }`', { request: 'Body `{ orderId: UUID }`', example: '/returns {"orderId": "o-1"}' }),
      op('GET', '/returns/{id}', '200 with the return `{ id, state: requested | approved, refund }`', { example: '`/returns/r-1`' }),
      op('GET', '/returns', '200 with the list `[{ id }]`'),
      op('DELETE', '/returns/{id}', '204', { example: 'DELETE /returns/r-2' }),
      op('GET', '/returns/{id}/label', '200 with the label as application/pdf', { example: '/returns/r-1/label' }),
      op('GET', '/returns/{id}/history', '200 with its states `[{ state }]`'),
      op('PUT', '/returns/{id}', '200', { request: 'Body `{ reason }`', example: '/orders/o-1' }),
      op('PATCH', '/returns/reasons', '200', { request: 'Body `{ reason }`' }),
      op('POST', '/returns/{id}/reject', '200', { request: 'Path `id`; body `{ reason }`', example: '/returns/r-1/reject' }),
      op('POST', '/carts', '201', { request: 'Un `CartRequest` con sus líneas' }),
      op('POST', '/returns/{id}/approve', '201 with the header Location `/returns/{id}`', { request: 'Path `id`; Body: none', example: '/returns/r-1/approve' }),
      { ...op('GET', '/outbox', '200'), service: 'svc:mailer' },
    ],
    errors: [{ status: '409', when: 'Ya devuelta', operation: 'DELETE /returns/{id}' }, { status: '404', when: 'No existe', operation: 'GET /returns/{id}' }],
  } });
  w({ type: 'contract', in: 'mod:devoluciones', title: 'API de etiquetas', status: 'active', summary: 'Etiquetas.', meta: { scenario: 'scn:devolucion-pedida' }, fields: { purpose: 'Etiquetas.', auth: 'Ninguna.', operations: [op('GET', '/returns/{id}', '200', { example: '/returns/r-1' })], errors: [] } });
  w({ type: 'test-plan', in: 'mod:devoluciones', title: 'Pruebas de devoluciones', status: 'active', summary: 'Qué se prueba.', fields: { strategy: 'Contratos.', environments: 'Local.', criteria: 'Pasan.', scope: [{ target: 'mod:devoluciones', levels: 'contrato' }, { target: 'svc:shop-api', levels: 'contract' }, { target: 'svc:mailer', levels: 'contract' }] } });
  const k = loadKnowledge(ws);
  const view = { services: [{ service: 'shop-api', health: 'running' }], addresses: [{ service: 'shop-api', url: `http://shop-api.comercio.localhost:${api.port}` }] };

  const r = await testContracts(ws, k, 'local', view);
  const by = (id: string, key: string) => r.cases.find((c) => c.contract === id && `${c.method} ${c.path}` === key)!;
  const ctr = 'ctr:api-de-devoluciones', why = (key: string) => [by(ctr, key).status, by(ctr, key).got, by(ctr, key).problems];
  assert.deepEqual(why('POST /returns'), ['passed', 201, []]);
  assert.deepEqual(why('GET /returns/{id}'), ['failed', 200, ['`state` is none of requested | approved', '`refund` is missing']]);
  assert.deepEqual(why('GET /returns'), ['failed', 500, ['answered 500, which it does not declare (200)']]);
  assert.deepEqual(why('DELETE /returns/{id}'), ['passed', 409, []], 'an error the contract declares for it');
  assert.deepEqual(why('GET /returns/{id}/label'), ['failed', 200, ['its content type is text/html where it declares application/pdf']]);
  assert.deepEqual(why('GET /returns/{id}/history'), ['skipped', undefined, ['no example for id: write the path it is sent to in its example']]);
  assert.deepEqual(why('PUT /returns/{id}'), ['skipped', undefined, ['its example /orders/o-1 is not a path of /returns/{id}']]);
  const noBody = ['no example of its body: write it as JSON after the path in its example, or `none` as its request'];
  assert.deepEqual(why('PATCH /returns/reasons'), ['skipped', undefined, noBody]);
  assert.deepEqual([why('POST /returns/{id}/reject'), why('POST /carts')], [['skipped', undefined, noBody], ['skipped', undefined, noBody]], 'a body its example lacks, written by its fields or by its type\'s name');
  assert.deepEqual(why('POST /returns/{id}/approve'), ['passed', 201, []], 'one that takes none is sent without, and a Location is no body');
  assert.deepEqual(why('GET /outbox'), ['skipped', undefined, ['mailer does not run in local']]);
  assert.deepEqual(by('ctr:api-de-etiquetas', 'GET /returns/{id}').problems, ['needs scn:devolucion-pedida applied on local: laru scenario apply scn:devolucion-pedida --env local']);
  assert.deepEqual(api.seen.map((x) => [x.host, x.method, x.url, x.body]), [
    [`shop-api.comercio.localhost:${api.port}`, 'POST', '/returns', '{"orderId": "o-1"}'], [`shop-api.comercio.localhost:${api.port}`, 'GET', '/returns/r-1', ''],
    [`shop-api.comercio.localhost:${api.port}`, 'GET', '/returns', ''], [`shop-api.comercio.localhost:${api.port}`, 'DELETE', '/returns/r-2', ''], [`shop-api.comercio.localhost:${api.port}`, 'GET', '/returns/r-1/label', ''],
    [`shop-api.comercio.localhost:${api.port}`, 'POST', '/returns/r-1/approve', ''],
  ], 'in order, through the entrance by the service\'s name; nothing sent that lacked its data');
  assert.match(contractLines(r).join('\n'), /✕ ctr:api-de-devoluciones GET \/returns → 500 \(\d+ ms\)\n {4}answered 500[^\n]*\n[\s\S]*· ctr:api-de-devoluciones GET \/outbox\n {4}mailer does not run in local[\s\S]*\n3 passed, 3 failed, 7 skipped on local$/);

  // kept as JUnit in Laru's state, read back with why each failed or was skipped
  const xml = join(stateDir(ws), 'contract-tests', 'local', 'ctr~api-de-devoluciones.xml');
  assert.ok(existsSync(xml));
  assert.match(readFileSync(xml, 'utf8'), /<testcase classname="ctr:api-de-devoluciones" name="GET \/returns\/\{id\}" time="[\d.]+"><failure message="`state` is none of requested \| approved&#10;`refund` is missing"\/><\/testcase>/);
  const back = contractReports(ws).find((x) => x.cases[0].contract === ctr)!;
  assert.deepEqual(back.cases.map((c) => [c.method, c.path, c.status, c.problems.length]), r.cases.filter((c) => c.contract === ctr).map((c) => [c.method, c.path, c.status, c.problems.length]));

  // a finding per failing operation; the contract level of its test plan counts what was sent
  const broken = (await computeFindings(ws, null, k)).filter((f) => f.type === 'contract-broken');
  assert.deepEqual(broken.map((f) => f.key), ['contract-broken:ctr:api-de-devoluciones:GET /returns/{id}', 'contract-broken:ctr:api-de-devoluciones:GET /returns', 'contract-broken:ctr:api-de-devoluciones:GET /returns/{id}/label']);
  assert.equal(broken[0].message, 'GET /returns/{id} on local breaks ctr:api-de-devoluciones: `state` is none of requested | approved; `refund` is missing');
  const rows = testPlanContrast(ws, k, null, k.byId.get('tp:pruebas-de-devoluciones')!);
  const plan = () => testPlanContrast(ws, k, null, k.byId.get('tp:pruebas-de-devoluciones')!).map((x) => [x.target, x.found.contract, x.missing]);
  assert.deepEqual(rows.map((x) => [x.target, x.found.contract, x.missing]), [['mod:devoluciones', 6, []], ['svc:shop-api', 6, []], ['svc:mailer', 0, ['contract']]], 'its contracts below it, and those whose operations its service answers');

  // a run that sent nothing (its service down there) keeps the last one that sent, as a stray file keeps the reports
  writeFileSync(join(stateDir(ws), 'contract-tests', '.DS_Store'), '');
  mkdirSync(join(stateDir(ws), 'contract-tests', 'fast'));
  const none = await testContracts(ws, k, 'fast', { services: [], addresses: [] });
  assert.ok(none.cases.length && none.cases.every((c) => c.status === 'skipped'), 'what it skipped is still said');
  assert.equal(existsSync(join(stateDir(ws), 'contract-tests', 'fast', 'ctr~api-de-devoluciones.xml')), false);
  assert.equal(contractReports(ws).find((x) => x.cases[0].contract === ctr)?.env, 'local');
  assert.equal((await computeFindings(ws, null, k)).filter((f) => f.type === 'contract-broken').length, 3);
  assert.deepEqual(plan()[0], ['mod:devoluciones', 6, []]);

  // one contract, with its scenario applied; one that is not there
  const one = await testContracts(ws, k, 'local', view, { contract: 'ctr:api-de-etiquetas', applied: 'devolucion-pedida' });
  assert.deepEqual(one.cases.map((c) => [c.contract, c.status]), [['ctr:api-de-etiquetas', 'passed']]);
  await assert.rejects(testContracts(ws, k, 'local', view, { contract: 'ctr:nada' }), /^Error: contract: no such contract$/);
  const down = await testContracts(ws, k, 'local', { services: [{ service: 'shop-api', health: 'exited' }], addresses: [] }, { contract: 'ctr:api-de-etiquetas', applied: 'devolucion-pedida' });
  assert.deepEqual(down.cases[0].problems, ['shop-api is not running in local: it is exited']);
  const gone = await testContracts(ws, k, 'local', { services: [{ service: 'shop-api', health: 'running' }], addresses: [{ service: 'shop-api', url: 'http://127.0.0.1:1' }] }, { contract: 'ctr:api-de-etiquetas', applied: 'devolucion-pedida' });
  assert.match(gone.cases[0].problems[0], /^no answer from shop-api: connect ECONNREFUSED/);
});
