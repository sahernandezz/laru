/** What changed in the contracts since their last version, and what of it breaks a caller: OpenAPI files and contract pieces. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, changeText, context, contractChanges, initWorkspace, knowledgeWrite, loadGraph, loadKnowledge, openApiChanges, refreshMap, releaseNotes, releaseNotesMd, syncRepos, type ContractChange } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

const said = (cs: ContractChange[] = []) => cs.map((c) => `${c.breaking ? '!' : '+'} ${changeText(c)}`);
const API = (v2: boolean) => `openapi: 3.0.0
info: { title: Billing, version: '1' }
paths:
  /refunds:
    post:
      operationId: createRefund
      requestBody:
        content:
          application/json:
            schema: { $ref: '#/components/schemas/RefundRequest' }
      responses:
        '201':
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Refund' }
${v2 ? '' : "        '409': { description: already refunded }\n"}${v2 ? "    get:\n      operationId: listRefunds\n      responses: { '200': { description: ok } }\n" : ''}  /refunds/{id}:
    get:
      operationId: getRefund
      parameters: [{ name: id, in: path, required: true, schema: { type: string } }${v2 ? ', { name: expand, in: query, schema: { type: boolean } }' : ''}]
      responses:
        '200': { content: { application/json: { schema: { $ref: '#/components/schemas/Refund' } } } }
${v2 ? '' : "    delete:\n      operationId: cancelRefund\n      responses: { '204': { description: gone } }\n"}  /orders/{id}/${v2 ? 'payments' : 'payment'}:
    get:
      operationId: payment
      responses: { '200': { description: ok } }
components:
  schemas:
    RefundRequest: { type: object, required: [orderId${v2 ? ', reason' : ''}], properties: { orderId: { type: string }, note: { type: string }${v2 ? ', reason: { type: string }' : ''} } }
    Refund: { type: object, properties: { id: { type: string }, amount: { type: ${v2 ? 'string' : 'integer'} }, fee: { $ref: '#/components/schemas/${v2 ? 'Amount' : 'Money'}' }, fees: { type: array, items: { $ref: '#/components/schemas/${v2 ? 'Amount' : 'Money'}' } }${v2 ? ', currency: { type: string }' : ', state: { type: string }'} } }
    ${v2 ? 'Amount' : 'Money'}: { type: object, properties: { units: { type: integer } } }
`;

test('a project\'s OpenAPI files since its last tag: what breaks a caller, what does not, and the major it asks for', async () => {
  const fx = makeFixture();
  const seed = join(fx.tmp, 'seed', 'billing');
  const commit = (files: Record<string, string>, msg: string) => { fx.write(seed, files); fx.sh(seed, 'add', '-A'); fx.sh(seed, 'commit', '--quiet', '-m', msg); };
  commit({ 'api/openapi.yaml': API(false) }, 'docs: the refunds API');
  fx.sh(seed, 'tag', 'v1.2.0');
  commit({ 'api/openapi.yaml': API(true) }, 'docs: the refunds API, again');
  fx.sh(seed, 'push', '--quiet', '--tags', fx.billingUrl.replace('file://', ''), 'main');
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await syncRepos(ws);
  await refreshMap(ws);
  const d = openApiChanges(ws, 'billing');
  assert.equal(d?.since, 'v1.2.0');
  assert.deepEqual(said(d?.changes), [
    '! DELETE /refunds/{id} was removed',
    '! GET /orders/{id}/payment became GET /orders/{id}/payments',
    '+ GET /refunds is new',
    '! POST /refunds: the request now requires `reason`',
    '! POST /refunds: `amount` of the 201 response changed from integer to string',
    '! POST /refunds: the 201 response no longer has `state`',
    '+ POST /refunds: the 201 response adds `currency`',
    '! POST /refunds no longer answers 409',
    '+ GET /refunds/{id}: the request takes `query expand`, optional',
    '! GET /refunds/{id}: `amount` of the 200 response changed from integer to string',
    '! GET /refunds/{id}: the 200 response no longer has `state`',
    '+ GET /refunds/{id}: the 200 response adds `currency`',
  ]);
  assert.deepEqual(contractChanges(ws, loadKnowledge(ws)).map((x) => [x.source, x.id]), [['openapi', 'repo:billing']]);
  assert.equal(openApiChanges(ws, 'billing', 'HEAD')?.changes.length, 0, 'since its own commit, nothing');
  assert.throws(() => openApiChanges(ws, 'billing', 'v9.9.9'), /v9\.9\.9 is not a commit of billing/, 'a ref its git does not know is no empty API');
  fx.sh(ws.root, 'add', '-A');
  fx.sh(ws.root, 'commit', '--quiet', '-m', 'docs: the workspace');
  assert.deepEqual(contractChanges(ws, loadKnowledge(ws), 'HEAD').map((x) => [x.id, x.since]), [['repo:billing', 'v1.2.0']], 'a ref of the workspace\'s git, for its pieces: each project from its own last tag');
  const n = await releaseNotes(ws, loadKnowledge(ws), 'billing');
  assert.equal(n.next, 'v2.0.0', 'a docs commit alone, but its contract broke: a major');
  const md = releaseNotesMd(n, 'es');
  assert.match(md, /### Cambios incompatibles en contratos\n- DELETE \/refunds\/\{id\} ya no existe\n- GET \/orders\/\{id\}\/payment pasó a ser GET \/orders\/\{id\}\/payments\n- POST \/refunds: la petición ahora exige `reason`/);
  assert.match(md, /### Cambios compatibles en contratos\n- GET \/refunds es nueva/);
  // a contract already on the moved path still hears that its OpenAPI moved it
  const g = loadGraph(ws);
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'A shop.', fields: { purpose: 'To sell.' } }, g).ok);
  const w = knowledgeWrite(ws, { type: 'contract', in: 'app:comercio', id: 'ctr:payments-api', title: 'Payments API', status: 'active', summary: 'What the portal calls for an order\'s payments.', fields: {
    purpose: 'The portal shows how an order was paid.', auth: 'The customer token.',
    operations: [{ method: 'GET', path: '/orders/{id}/payments', service: 'svc:billing-api', summary: 'An order\'s payments', request: 'Path `id`', response: '200 with its payments' }],
  } }, g);
  assert.ok(w.ok, JSON.stringify(w.issues));
  assert.match(context(g, ws, 'ctr:payments-api'), /- BREAKING \(billing's OpenAPI since v1\.2\.0\): GET \/orders\/\{id\}\/payment became GET \/orders\/\{id\}\/payments/);
});

test('a contract piece against its file at the workspace\'s last tag: its context and the notes of its service\'s project say what changed', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  await addRepo(ws, fx.billingUrl);
  await syncRepos(ws);
  await refreshMap(ws);
  const g = loadGraph(ws);
  const contract = (v2: boolean) => knowledgeWrite(ws, { type: 'contract', in: 'app:comercio', id: 'ctr:returns-api', title: 'Returns API', status: 'active', summary: 'What the portal calls to return an order.', fields: {
    purpose: 'The portal asks for a return and follows it.', auth: 'The customer token.',
    operations: [
      { method: 'POST', path: '/returns', service: 'svc:billing-api', summary: 'Ask for a return', request: `Body \`{ orderId: UUID, reason: string${v2 ? ', channel: string' : ''}, lines?: [{ sku, qty }] }\``, response: `201 with the return \`{ id, state: requested${v2 ? '' : ', refund: amount'} }\`` },
      { method: 'GET', path: v2 ? '/returns/{returnId}' : '/returns/{id}', service: 'svc:billing-api', summary: 'Follow a return', request: v2 ? 'Path `returnId`; query `expand?`' : 'Path `id`; no body', response: `200 with the return \`{ id, state }\` within ${v2 ? 50 : 100} ms` },
      { method: 'GET', path: '/returns', service: 'svc:billing-api', summary: 'List the returns', request: v2 ? 'Query `customerId`' : 'No parameters', response: '200 or 204 with `{ items }`' },
      { method: 'POST', path: '/returns/{id}/cancel', service: 'svc:billing-api', summary: 'Cancel a return', request: v2 ? 'Path `id`; body `{ reason: string }`' : 'Path `id`; no body', response: '204' },
    ],
    events: v2 ? [{ topic: 'returns.requested', direction: 'publishes', service: 'svc:billing-api', summary: 'A return was asked for', payload: '`{ id, orderId }`' }] : [],
    errors: [...(v2 ? [] : [{ status: '409', when: 'Already returned', operation: 'POST /returns' }]), { status: '404', when: 'No such return', operation: 'GET /returns/{id}' }],
  } }, g);
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'A shop.', fields: { purpose: 'To sell.' } }, g).ok);
  const r = contract(false);
  assert.ok(r.ok, JSON.stringify(r.issues));
  fx.sh(ws.root, 'add', '-A');
  fx.sh(ws.root, 'commit', '--quiet', '-m', 'docs: the returns API');
  fx.sh(ws.root, 'tag', 'v0.3.0');
  assert.ok(contract(true).ok);
  const [d] = contractChanges(ws, loadKnowledge(ws));
  assert.deepEqual([d.source, d.id, d.since], ['piece', 'ctr:returns-api', 'v0.3.0']);
  assert.deepEqual(said(d.changes), [
    '+ publishes returns.requested is new',
    '! POST /returns: the request now requires `channel`',
    '! POST /returns: the 201 response no longer has `refund`',
    '! POST /returns no longer answers 409',
    '+ GET /returns/{returnId}: the request takes `query expand`, optional',
    '! GET /returns: the request now requires `query customerId`',
    '! POST /returns/{id}/cancel: the request now requires `reason`',
  ], 'a renamed path parameter is the same operation; «no parameters» and «no body» say none, and a number in the prose is no status');
  const ctx = context(g, ws, 'ctr:returns-api');
  assert.match(ctx, /## Changes since its last version \(a breaking one asks for a major\) \(7\)\n- BREAKING \(this piece since v0\.3\.0\): POST \/returns: the request now requires `channel`/);
  assert.match(ctx, /- compatible \(this piece since v0\.3\.0\): publishes returns\.requested is new/);
  const n = await releaseNotes(ws, loadKnowledge(ws), 'billing');
  assert.equal(n.contracts.filter((c) => c.breaking).length, 5, 'the contract of its service is the project\'s');
  assert.match(releaseNotesMd(n), /### Breaking changes in contracts\n- POST \/returns: the request now requires `channel`/);
  assert.throws(() => contractChanges(ws, loadKnowledge(ws), 'v9.9.9'), /v9\.9\.9 is not a commit of the workspace's git/);
  // the project's own tag is no ref of the workspace's git: its contract pieces still count from the workspace's last tag
  fx.sh(ws.checkouts.billing, 'tag', 'v1.0.0', 'HEAD');
  for (const since of [undefined, 'v1.0.0']) {
    const m = await releaseNotes(ws, loadKnowledge(ws), 'billing', since);
    assert.deepEqual([m.since?.tag, m.next, m.contracts.filter((c) => c.breaking).length], ['v1.0.0', 'v2.0.0', 5], `since ${since ?? 'its last tag'}`);
  }
});
