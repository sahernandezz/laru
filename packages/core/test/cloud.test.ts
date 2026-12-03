/** The cloud the repos declare, read into the map and the deployment: managed stores, what an env can emulate, Kubernetes, and the cost. */
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { draw, sceneOf } from '@laru/diagrams';
import { cloudNeeds, Graph, infraDiagram, infraCost, lastCost, managedStores, parseK8s, parseTerraform, stateDir, withManagedStores, type MapNode, type SystemMap } from '../src/index.ts';

const tf = parseTerraform([
  'resource "aws_db_instance" "main" {', '  engine = "postgres"', '}',
  'resource "aws_elasticache_replication_group" "sessions" {', '  engine = "redis"', '}',
  'resource "aws_sqs_queue" "refunds" {', '  name = "refunds"', '}',
  'resource "aws_s3_bucket" "receipts" {', '  bucket = "shop-receipts"', '}',
  'resource "aws_secretsmanager_secret" "db" {', '  name = "db"', '}',
  'resource "google_pubsub_topic" "events" {', '  name = "events"', '}',
].join('\n'), 'infra', 'main.tf');
const store = (name: string, image: string): MapNode => ({ id: `ds:${name}`, type: 'datastore', name, kind: 'x', attrs: { image } });

test('a store of the map is the managed one the Terraform deploys: by name, else the only one its image stands for', () => {
  const nodes = [store('postgres', 'postgres:16'), store('redis', 'redis:7'), store('cache', 'redis:7-alpine'), store('refunds', 'softwaremill/elasticmq-native'), store('kafka', 'apache/kafka:3.8')];
  const pairs = managedStores(nodes, tf).map(([n, r]) => `${n.name}=${r.type}.${r.name}`);
  assert.deepEqual(pairs, ['postgres=aws_db_instance.main', 'refunds=aws_sqs_queue.refunds'], 'two redis stand for one ElastiCache: neither is said; Kafka is no SQS');
  const map = withManagedStores({ nodes }, tf);
  assert.deepEqual(map.nodes[0].attrs, { image: 'postgres:16', cloud: 'AWS RDS', engine: 'postgres', terraform: 'aws_db_instance.main (infra:main.tf:1)' });
  assert.equal(map.nodes[1].attrs?.cloud, undefined);
  const odd = parseTerraform('resource "aws_db_instance" "main" {\n  engine = "postgres"\n}\nresource "aws_s3_bucket" "backups" {\n  bucket = "postgres"\n}\nresource "aws_sqs_queue" "redis" {\n  name = "redis"\n}\n', 'infra', 'main.tf');
  assert.deepEqual(managedStores([store('postgres', 'postgres:16'), store('redis', 'redis:7')], odd).map(([n, r]) => `${n.name}=${r.type}.${r.name}`), ['postgres=aws_db_instance.main'], 'a bucket named postgres is no postgres, a queue named redis no redis');
});

test('what an env can emulate: the managed services the SDKs of any language and the Terraform use, and who uses them', () => {
  const nodes: MapNode[] = [
    { id: 'svc:api', type: 'service', name: 'api', repo: 'shop' }, { id: 'svc:worker', type: 'service', name: 'worker', repo: 'shop' }, { id: 'svc:web', type: 'service', name: 'web', repo: 'web' },
    ...['npm:@aws-sdk/client-s3', 'pypi:boto3', 'maven:software.amazon.awssdk:sqs', 'nuget:AWSSDK.DynamoDBv2', 'go:cloud.google.com/go/pubsub', 'cargo:azure_storage_blobs', 'npm:react'].map((d) => ({ id: `dep:${d}`, type: 'dependency' as const, name: d.slice(d.indexOf(':') + 1) })),
  ];
  const facts = [['svc:api', 'dep:npm:@aws-sdk/client-s3'], ['svc:api', 'dep:maven:software.amazon.awssdk:sqs'], ['svc:worker', 'dep:pypi:boto3'], ['svc:worker', 'dep:nuget:AWSSDK.DynamoDBv2'], ['svc:worker', 'dep:go:cloud.google.com/go/pubsub'], ['svc:web', 'dep:cargo:azure_storage_blobs'], ['svc:web', 'dep:npm:react']].map(([s, o]) => ({ s, p: 'depends-on' as const, o, origin: 'extracted' as const }));
  const g = new Graph({ version: 1, app: 'shop', builtAt: '', repos: [], nodes, facts } as unknown as SystemMap);
  assert.deepEqual(cloudNeeds(g, tf), [
    { cloud: 'aws', managed: ['DynamoDB', 'S3', 'SQS', 'Secrets Manager'], services: ['svc:api', 'svc:worker'] },
    { cloud: 'gcp', managed: ['Pub/Sub'], services: ['svc:worker'] },
    { cloud: 'azure', managed: ['Blob Storage'], services: ['svc:web'] },
  ]);
  assert.deepEqual(cloudNeeds(g, { resources: [], regions: {} }, 'web').map((n) => n.cloud), ['azure'], 'one project: its services only');
  assert.deepEqual(cloudNeeds(null, tf).map((n) => [n.cloud, n.services.length]), [['aws', 0], ['gcp', 0]], 'with no map, the Terraform alone');
  const one = (lib: string) => new Graph({ version: 1, app: 'shop', builtAt: '', repos: [], nodes: [{ id: 'svc:py', type: 'service', name: 'py', repo: 'py' }, { id: 'dep:x', type: 'dependency', name: lib }], facts: [{ s: 'svc:py', p: 'depends-on', o: 'dep:x', origin: 'extracted' }] } as unknown as SystemMap);
  assert.deepEqual(cloudNeeds(one('boto3'), { resources: [], regions: {} }), [{ cloud: 'aws', managed: ['the AWS SDK'], services: ['svc:py'] }], 'a whole SDK names no service, and may use any');
  assert.deepEqual(cloudNeeds(one('aws-sdk-sqs'), { resources: [], regions: {} })[0].managed, ['SQS'], 'the gem of one service');
  assert.deepEqual(cloudNeeds(one('@aws-sdk/client-cognito-identity-provider'), { resources: [], regions: {} }), [], 'a service no emulator stands for');
  const azure = (type: string) => cloudNeeds(null, parseTerraform(`resource "${type}" "orders" {\n  name = "orders"\n}\n`));
  assert.deepEqual(azure('azurerm_servicebus_queue'), [], 'Azurite does not emulate Service Bus');
  assert.deepEqual(azure('azurerm_storage_queue')[0].managed, ['Queue Storage']);
});

test('the deployment draws Kubernetes: a frame per namespace, its workloads, the Ingress in front, the calls their environment names', () => {
  const k8s = parseK8s(`apiVersion: apps/v1
kind: Deployment
metadata: { name: refunds, namespace: shop }
spec:
  template:
    metadata: { labels: { app: refunds } }
    spec: { containers: [{ name: api, image: registry.example.com/shop/refunds:1.4.0, env: [{ name: DB, value: "postgres://orders.data.svc.cluster.local:5432/shop" }] }] }
---
apiVersion: v1
kind: Service
metadata: { name: refunds-api, namespace: shop }
spec: { selector: { app: refunds } }
---
apiVersion: apps/v1
kind: StatefulSet
metadata: { name: orders, namespace: data }
spec:
  template:
    metadata: { labels: { app: orders } }
    spec: { containers: [{ name: db, image: "postgres:16" }] }
---
apiVersion: v1
kind: Service
metadata: { name: orders, namespace: data }
spec: { selector: { app: orders } }
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata: { name: edge, namespace: shop }
spec: { rules: [{ host: shop.example.com, http: { paths: [{ backend: { service: { name: refunds-api } } }] } }] }
`, 'shop', 'k8s/all.yaml');
  const ws = { title: 'Tienda', docsLanguage: 'en', checkouts: {} } as unknown as Parameters<typeof infraDiagram>[0];
  const g = { nodes: new Map([['svc:refunds-api', {}]]) } as unknown as Parameters<typeof infraDiagram>[1];
  const d = infraDiagram(ws, g, undefined, { iac: { res: [], regions: {}, files: [] }, k8s, compose: [], inventories: [] }), m = d.model!;
  assert.equal(d.mode, 'kubernetes');
  const by = (name: string) => m.nodes.find((n) => n.name === name)!;
  assert.equal(m.title, 'Tienda, infrastructure (Kubernetes)');
  assert.equal(by('Namespace · shop').parent, by('Kubernetes').id);
  assert.deepEqual([by('refunds').parent, by('refunds').technology, by('refunds').ref], [by('Namespace · shop').id, 'refunds:1.4.0', 'svc:refunds-api'], 'a workload points at the service of the map its Service is named as');
  assert.deepEqual([by('orders').icon, by('refunds').icon, by('orders').parent], ['k8s:statefulset', 'k8s:deployment', by('Namespace · data').id], 'a store runs as a StatefulSet');
  const edges = m.edges.map((e) => `${m.nodes.find((n) => n.id === e.from)!.name}>${m.nodes.find((n) => n.id === e.to)!.name}`);
  assert.deepEqual(edges.sort(), ['Users>edge', 'edge>refunds', 'refunds>orders']);
  assert.ok(draw(sceneOf(m)).includes('refunds'), 'the engine draws it');
});

test('the cost of the Terraform, as the person\'s own infracost prices it, kept for the infrastructure piece', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'laru-cost-')), ws = { root: mkdtempSync(join(tmpdir(), 'laru-cost-ws-')), checkouts: { infra: repo } } as unknown as Parameters<typeof infraCost>[0];
  mkdirSync(join(repo, 'live'));
  writeFileSync(join(repo, 'live', 'main.tf'), 'module "vpc" {\n  source = "terraform-aws-modules/vpc/aws"\n}\n');
  const bin = join(repo, '..', `fake-infracost-${process.pid}`);
  const fake = (body: string) => { writeFileSync(bin, `#!${process.execPath}\n${body}\n`); chmodSync(bin, 0o755); };
  fake(`const a = process.argv.slice(2), at = a[a.indexOf('--path') + 1];
if (process.env.INFRACOST_ENABLE_CLOUD !== 'false') process.exit(3);
console.log(JSON.stringify({ currency: 'USD', totalMonthlyCost: '57.12', projects: [{ metadata: { path: at + '/live' }, breakdown: { resources: [{ name: 'aws_nat_gateway.this', resourceType: 'aws_nat_gateway', monthlyCost: '32.85' }, { name: 'aws_db_instance.main', monthlyCost: '24.27' }, { name: 'aws_s3_bucket.logs', monthlyCost: null }] } }] }));`);
  const c = await infraCost(ws, { bin, now: Date.parse('2026-11-29T10:00:00Z') });
  assert.deepEqual([c.total, c.currency, c.failed], [57.12, 'USD', []]);
  assert.deepEqual(c.resources, [
    { name: 'aws_nat_gateway.this', type: 'aws_nat_gateway', monthly: 32.85, repo: 'infra', dir: 'live' },
    { name: 'aws_db_instance.main', type: 'aws_db_instance', monthly: 24.27, repo: 'infra', dir: 'live' },
    { name: 'aws_s3_bucket.logs', type: 'aws_s3_bucket', monthly: null, repo: 'infra', dir: 'live' },
  ], 'a root that only calls modules is priced too; a cost by usage is null');
  assert.deepEqual(lastCost(ws), c);
  assert.ok(readFileSync(join(stateDir(ws), 'infra-cost.json'), 'utf8').includes('aws_nat_gateway'));

  fake(`console.error('No INFRACOST_API_KEY environment variable is set. To get an API key run \`infracost auth login\`'); process.exit(1);`);
  await assert.rejects(infraCost(ws, { bin }), /no API key yet: run `infracost auth login`.* not your code/, 'it says how, and what it sends');
  await assert.rejects(infraCost(ws, { bin: join(repo, 'no-such-infracost') }), /infracost is not installed: install it/);
  fake(`console.error('Error: could not load module'); process.exit(1);`);
  assert.deepEqual((await infraCost(ws, { bin })).failed, [{ repo: 'infra', error: 'Error: could not load module' }], 'a repo it cannot price is said, the rest kept');
  await assert.rejects(infraCost({ ...ws, checkouts: {} }, { bin }), /no repo has Terraform/);
});
