import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { draw, fromMermaid, sceneOf, toMermaid } from '@laru/diagrams';
import { addRepo, deriveDiagram, derivedList, infraDiagram, initWorkspace, terraformOf, knowledgeWrite, loadGraph, loadKnowledge, refreshMap } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

test('derived diagrams are read from the map and the documentation, drawn fast, and survive a trip through Mermaid', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await addRepo(ws, fx.portalUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }, g).ok);
  assert.ok(knowledgeWrite(ws, { type: 'module', in: 'app:comercio', title: 'Pagos', kind: 'area', status: 'active', summary: 'Cobros y devoluciones de pedidos pagados.', fields: { purpose: 'Dinero.' } }, g).ok);
  assert.ok(knowledgeWrite(ws, { type: 'decision', in: 'mod:pagos', title: 'Cobro por cola', status: 'proposed', summary: 'Por cola.', fields: { context: 'c', decision: 'd', alternatives: [{ option: 'o', 'why-not': 'w' }], tradeoffs: 't' }, relations: { relates_to: ['mod:pagos'] } }, g).ok);
  const k = loadKnowledge(ws);
  const envs = [{ env: 'local', services: ['billing-api', 'portal', 'postgres', 'kafka'] }];

  const list = derivedList(ws, g, k, envs);
  assert.deepEqual(list.map((d) => d.id), ['c4-context', 'c4-container', 'er', 'dependencies', 'relations', 'deployment', 'topology:local']);

  const containers = deriveDiagram(ws, g, k, envs, 'c4-container')!;
  const refs = containers.nodes.map((n) => n.ref).filter(Boolean);
  assert.ok(refs.includes('svc:billing-api') && refs.includes('svc:portal') && refs.includes('ds:postgres'), 'every box is a way into its sheet');
  assert.ok(containers.edges.some((e) => e.technology === 'SQL') && containers.edges.some((e) => e.technology === 'Kafka'), 'arrows carry their protocol');
  assert.ok(containers.edges.some((e) => e.technology === 'HTTP'), 'a call between services is HTTP');
  assert.equal(deriveDiagram(ws, g, k, envs, 'er')!.nodes.filter((n) => n.shape === 'entity').length, g.ofType('table').length);
  assert.ok(deriveDiagram(ws, g, k, envs, 'relations:mod:pagos')!.nodes.length >= 2, 'a relation draws both its ends');

  // This thread's CPU time, the best of up to five draws (it stops once under 100 ms): a busy machine adds no waits, and
  // an efficiency core draws each of these in under 10 ms.
  const cpu = () => { const u = process.threadCpuUsage(); return u.user + u.system; };
  for (const d of list) {
    const model = deriveDiagram(ws, g, k, envs, d.id)!;
    let best = Infinity;
    for (let r = 0; r < 5 && best > 100_000; r++) { const t0 = cpu(); draw(sceneOf(model)); best = Math.min(best, cpu() - t0); }
    assert.ok(best <= 100_000, `${d.id} took ${best} µs`);
    const { nodes } = sceneOf(model);
    nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${d.id}: ${a.name} is not drawn on ${b.name}`)));
    const back = fromMermaid(toMermaid(model), model.kind);
    assert.equal(back?.model.nodes.length, model.nodes.length, `${d.id}: Mermaid read back has the same pieces`);
    assert.equal(back?.model.edges.length, model.edges.length, `${d.id}: and the same arrows`);
  }
});

test('scaffold starts the missing pieces from the code, creates only what does not exist, and never writes a value of a secret', async () => {
  const { scaffoldPieces } = await import('../src/index.ts');
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }, g).ok);
  const first = scaffoldPieces(ws, loadKnowledge(ws), g, ['local']);
  assert.deepEqual(first.map((p) => p.type).sort(), ['architecture', 'infrastructure', 'secrets', 'stack', 'versioning']);
  for (const p of first) assert.ok(knowledgeWrite(ws, p, g).ok, JSON.stringify(p));
  assert.deepEqual(scaffoldPieces(ws, loadKnowledge(ws), g, ['local']).map((p) => p.type), [], 'a second scaffold has nothing left to create');
  assert.ok(!JSON.stringify(first).includes('sk_live'), 'names only');
});

test('the deployment is drawn from the Terraform of the checkouts: each cloud, its networks and clusters, what runs and what keeps data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-tf-'));
  mkdirSync(join(dir, 'infra', 'modules'), { recursive: true });
  mkdirSync(join(dir, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(dir, 'node_modules', 'x', 'skip.tf'), 'resource "aws_s3_bucket" "nope" {}');
  writeFileSync(join(dir, 'infra', 'main.tf'), [
    '# the shop in one region',
    'provider "aws" {', '  region = "eu-west-1"', '}',
    'resource "aws_vpc" "main" {', '  cidr_block = "10.0.0.0/16"', '  tags = { Name = "shop" }', '}',
    'resource "aws_subnet" "private" {', '  vpc_id = aws_vpc.main.id', '}',
    'resource "aws_ecs_cluster" "shop" {', '  name = "shop"', '}',
    'resource "aws_ecs_service" "api" {', '  name    = "billing-api"', '  cluster = aws_ecs_cluster.shop.id',
    '  network_configuration {', '    subnets = [aws_subnet.private.id]', '  }',
    '  environment = <<EOT', 'not { a block }', 'EOT', '}',
    'resource "aws_db_instance" "orders" {', '  identifier = "postgres"', '  engine     = "postgres"', '  db_subnet_group_name = aws_subnet.private.id', '}',
    'resource "aws_sqs_queue" "refunds" {', '  name = "refunds"', '}',
    '/* resource "aws_s3_bucket" "commented" {} */',
    'resource "aws_iam_role" "task" {', '  name = "task"', '}',
  ].join('\n'));
  writeFileSync(join(dir, 'infra', 'wire.tf'), 'resource "aws_lambda_function" "notify" {\n  function_name = "notify"\n  filename = "lambda_function.zip"\n  environment {\n    variables = { QUEUE = aws_sqs_queue.refunds.url, DB = "${aws_db_instance.orders.address}" }\n  }\n}\n');
  const ws = { title: 'Tienda', docsLanguage: 'es', checkouts: { infra: dir } } as unknown as Parameters<typeof derivedList>[0];

  const tf = terraformOf(ws);
  assert.deepEqual(tf.resources.map((r) => `${r.type}.${r.name}`).sort(), ['aws_db_instance.orders', 'aws_ecs_cluster.shop', 'aws_ecs_service.api', 'aws_iam_role.task', 'aws_lambda_function.notify', 'aws_sqs_queue.refunds', 'aws_subnet.private', 'aws_vpc.main'], 'what is commented out or in node_modules is not declared');
  assert.equal(tf.regions.aws, 'eu-west-1');

  const g = { nodes: new Map([['svc:billing-api', {}], ['ds:postgres', {}]]) } as unknown as Parameters<typeof infraDiagram>[1];
  const { model, mode } = infraDiagram(ws, g), m = model!;
  const by = (name: string) => m.nodes.find((n) => n.name === name)!;
  assert.deepEqual([m.kind, mode, by('AWS').icon], ['deployment', 'aws', 'group:aws']);
  assert.equal(by('Región eu-west-1').parent, by('AWS').id);
  assert.equal(by('VPC shop').parent, by('Región eu-west-1').id, 'a network sits in its region, by its own name');
  assert.equal(by('Subred privada').parent, by('VPC shop').id);
  assert.equal(by('ECS · shop').parent, by('Subred privada').id, 'a cluster that names no network is where what runs in it is');
  assert.equal(by('billing-api').parent, by('ECS · shop').id, 'a service runs in the cluster it names');
  assert.deepEqual([by('postgres').icon, by('postgres').technology, by('postgres').parent], ['aws:rds', 'postgres', by('Subred privada').id], 'a store is in the subnet it names');
  assert.deepEqual([by('billing-api').ref, by('postgres').ref], ['svc:billing-api', 'ds:postgres'], 'a piece named as a service or a store of the map points at it');
  assert.ok(!m.nodes.some((n) => n.name === 'task'), 'a role does not draw');
  const edges = m.edges.map((e) => `${m.nodes.find((n) => n.id === e.from)!.name}>${m.nodes.find((n) => n.id === e.to)!.name}`);
  assert.deepEqual(edges.sort(), ['notify>postgres', 'notify>refunds'], 'an arrow is a resource naming another; a file name is not a reference');
  assert.equal(m.edges.find((e) => e.label)?.label, ':5432', 'a store is reached by its engine\'s port');
  assert.ok(draw(sceneOf(m)).includes('billing-api'), 'the engine draws it');
  assert.deepEqual(derivedList(ws, null, { pieces: [] } as unknown as Parameters<typeof derivedList>[2], []).map((d) => d.id), ['deployment']);
});
