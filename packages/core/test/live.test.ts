import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, Graph, homesOf, initWorkspace, knowledgeWrite, liveOf, loadGraph, loadKnowledge, refreshMap, serviceTests } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

test('a module sheet reads its interfaces, variables, tables and tests from the code its anchors point at', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }, g).ok);
  const m = knowledgeWrite(ws, { type: 'module', in: 'app:comercio', title: 'Devoluciones', kind: 'feature', status: 'active', summary: 'Devolver un pedido pagado.', anchors: ['billing:api/src/main/java/acme/RefundResource.java'], fields: { purpose: 'p' } }, g);
  assert.ok(m.ok, JSON.stringify(m.issues));
  assert.ok(knowledgeWrite(ws, { type: 'contract', in: 'mod:devoluciones', title: 'API de devoluciones', status: 'draft', summary: 'Lo que expone la devolución.', fields: { purpose: 'p', operations: [{ method: 'POST', path: '/refunds', service: 'svc:billing-api' }, { method: 'GET', path: '/refunds/{id}', service: 'svc:billing-api' }] } }, g).ok);
  const k = loadKnowledge(ws);
  const live = liveOf(ws, k, g, k.byId.get('mod:devoluciones')!);

  assert.deepEqual(live.endpoints.map((e) => `${e.method} ${e.path} ${e.declared}`), ['POST /refunds true']);
  assert.deepEqual(live.declaredOnly.map((o) => `${o.method} ${o.path}`), ['GET /refunds/{id}'], 'a contract operation the code lacks');
  assert.ok(live.events.some((e) => e.topic.includes('refund') && e.dir === 'publishes'));
  assert.ok(live.vars.some((v) => v.name.length && !('value' in v)), 'a variable is named, never valued');
  assert.deepEqual(live.tests.map((t) => `${t.file}:${t.cases.map((c) => c.name).join(',')}`), ['billing:api/src/test/java/acme/RefundResourceTest.java:creates,rejects']);
  // the service sheet reads the same tests from the service's directory
  assert.deepEqual(serviceTests(ws, g, 'svc:billing-api').map((t) => `${t.file}:${t.count}`), ['billing:api/src/test/java/acme/RefundResourceTest.java:2']);
});

test('a flow lists its spec by name and line, and the places it records what the app really does', () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio', docsLanguage: 'es' });
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }).ok);
  const dir = join(ws.root, 'docs/flows/pagar');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'flow.md'), '---\nid: flow:pagar\ntype: flow\ntitle: Pagar\nstatus: active\nsummary: El cliente paga un pedido.\n---\n\n# Pagar\n');
  writeFileSync(join(dir, 'pagar.spec.ts'), "import { test } from '@playwright/test';\ntest('paga con tarjeta', async () => {\n  // app: acepta una tarjeta vencida\n});\ntest('rechaza sin saldo', async () => {});\n");
  const k = loadKnowledge(ws);
  const live = liveOf(ws, k, null, k.byId.get('flow:pagar')!);
  assert.deepEqual(live.tests.map((t) => t.cases.map((c) => `${c.name}:${c.line}`)), [['paga con tarjeta:2', 'rechaza sin saldo:5']]);
  assert.deepEqual(live.deviations, [{ line: 3, text: 'acepta una tarjeta vencida' }]);
});

test('homesOf: the service whose folder holds an anchor, every service under a folder or a whole project, and their projects', () => {
  const svc = (repo: string, name: string, dir: string) => ({ id: `svc:${name}`, type: 'service' as const, name, repo, attrs: { dir } });
  const g = new Graph({ version: 1, app: 'vf', builtAt: '', repos: [], facts: [], nodes: [
    { id: 'repo:vaultflow', type: 'repository', name: 'vaultflow' }, { id: 'repo:docs', type: 'repository', name: 'docs' },
    svc('vaultflow', 'api-gateway', 'api-gateway'), svc('vaultflow', 'file-service', 'services/file-service'), svc('vaultflow', 'batch-service', 'services/batch-service'),
  ] });
  assert.deepEqual(homesOf(g, ['vaultflow:api-gateway/src/main/java/com/vaultflow/gateway/**']), { services: ['svc:api-gateway'], projects: ['repo:vaultflow'] });
  assert.deepEqual(homesOf(g, ['vaultflow:services/**#FileService.upload']).services, ['svc:file-service', 'svc:batch-service'], 'a folder above two services holds both');
  assert.deepEqual(homesOf(g, ['vaultflow:**']).services.length, 3, 'the whole project');
  assert.deepEqual(homesOf(g, ['docs:guides/**']), { services: [], projects: ['repo:docs'] }, 'a project with no service still is one');
  assert.deepEqual(homesOf(g, ['nowhere:x/**']), { services: [], projects: [] }, 'an anchor in no project of the map leads nowhere');
});

test('a piece\'s tests are looked for where each language keeps them', async () => {
  const { testFolders } = await import('../src/knowledge/live.ts');
  const dirs = (a: string) => testFolders({ anchors: [a] }).map((x) => x.dir);
  assert.deepEqual(dirs('shop:api/src/main/java/acme/**').slice(0, 2), ['api/src/main/java/acme', 'api/src/test/java/acme'], 'the JVM mirror first');
  assert.ok(dirs('py:py/app/**').includes('py/tests'), 'Python: app → tests');
  assert.ok(dirs('rb:rb/app/models/**').includes('rb/spec/models'), 'Ruby: app → spec');
  assert.ok(dirs('php:php/src/Cart/**').includes('php/tests/Cart'), 'PHP: src → tests');
  assert.ok(dirs('net:net/src/Shop/**').includes('net/tests/Shop.Tests'), '.NET: its test project');
  assert.deepEqual(testFolders({ anchors: ['py:py/app/cart.py'] })[0].stem, 'cart', 'a file\'s tests by its name (test_cart.py too)');
});
