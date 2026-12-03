/** The Terraform as part of the map: messaging matched to its topics, stores no code uses as nodes of their own, and where each service runs. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { context, Graph, infraDiagram, initWorkspace, parseK8s, parseTerraform, readIacSources, tree, withTerraform, type Fact, type MapNode, type SystemMap, type Terraform } from '../src/index.ts';
import { undocumented } from '../src/knowledge/coverage.ts';

const tf = (...files: Array<[string, string]>): Terraform => {
  const all = files.map(([file, text]) => parseTerraform(text, 'infra', file));
  return { resources: all.flatMap((t) => t.resources), regions: Object.assign({}, ...all.map((t) => t.regions)) };
};
const svc = (name: string): MapNode => ({ id: `svc:${name}`, type: 'service', name, kind: 'node', repo: 'shop', attrs: { dir: name } });
const mapOf = (nodes: MapNode[], facts: Fact[] = []): SystemMap => ({ version: 1, app: 'shop', builtAt: '', repos: [{ name: 'shop', commit: 'c0ffee1', ref: 'main' }, { name: 'infra', commit: 'abc1234', ref: 'main' }], nodes: [{ id: 'app:shop', type: 'application', name: 'Shop' }, ...nodes], facts });
const node = (m: SystemMap, id: string) => m.nodes.find((n) => n.id === id);
const ws = initWorkspace(join(mkdtempSync(join(tmpdir(), 'laru-tfmap-')), 'ws'), { app: 'shop', title: 'Shop' });

const AWS = [
  'provider "aws" {', '  region = "eu-west-1"', '}',
  'resource "aws_db_instance" "orders" {', '  identifier = "orders-db"', '  engine     = "postgres"', '}',
  'resource "aws_s3_bucket" "receipts" {', '  bucket = "shop-receipts"', '}',
  '/* an old bucket', 'resource "aws_s3_bucket" "old" {}', '*/',
  'resource "aws_sqs_queue" "refunds" {', '  name = "refunds"', '}',
  'resource "aws_sns_topic" "events" {', '  name = "shop-events"', '}',
  'resource "aws_lambda_function" "notify" {', '  function_name = "notifier"', '  memory_size   = 512', '  environment {', '    variables = { QUEUE = aws_sqs_queue.refunds.url }', '  }', '}',
  'resource "aws_ecs_task_definition" "api" {', '  family = "billing"', '  cpu    = "512"', '  memory = "1024"',
  '  container_definitions = jsonencode([{ name = "api", image = "123.dkr.ecr.eu-west-1.amazonaws.com/shop/billing-api:1.4", essential = true }])', '}',
  'resource "aws_ecs_service" "api" {', '  name            = "billing"', '  desired_count   = 3', '  task_definition = aws_ecs_task_definition.api.arn', '}',
  'resource "aws_lambda_function" "cleanup" {', '  function_name = "cleanup"', '}',
].join('\n');

test('AWS: the RDS is the store its image stands for, the queue the topic with its name, the rest nodes from their block; Lambda and ECS say where services run', () => {
  const m = withTerraform(mapOf([
    svc('billing-api'), svc('notifier'), svc('api'),
    { id: 'ds:postgres', type: 'datastore', name: 'postgres', kind: 'relational', attrs: { image: 'postgres:16' } },
    { id: 'topic:refunds', type: 'topic', name: 'refunds' },
  ], [{ s: 'svc:notifier', p: 'publishes', o: 'topic:refunds', origin: 'declared' }]), tf(['main.tf', AWS]));
  assert.deepEqual(node(m, 'ds:postgres')?.attrs, { image: 'postgres:16', cloud: 'AWS RDS', engine: 'postgres', terraform: 'aws_db_instance.orders (infra:main.tf:4)' });
  assert.deepEqual([node(m, 'topic:refunds')?.attrs?.cloud, node(m, 'topic:refunds')?.attrs?.terraform], ['AWS SQS', 'aws_sqs_queue.refunds (infra:main.tf:14)'], 'a block comment keeps the lines after it');
  assert.equal(node(m, 'ds:refunds'), undefined, 'a queue the map has as a topic is no store besides');

  const bucket = node(m, 'ds:shop-receipts')!;
  assert.deepEqual([bucket.kind, bucket.repo, bucket.attrs?.source, bucket.attrs?.cloud, bucket.anchor], ['file', 'infra', 'terraform', 'AWS S3', { repo: 'infra', commit: 'abc1234', path: 'main.tf', line: 8 }]);
  assert.deepEqual(m.facts.filter((f) => f.o === 'ds:shop-receipts').map((f) => [f.s, f.p, f.anchor?.line, f.note]), [['app:shop', 'contains', 8, 'declared in Terraform']]);
  assert.deepEqual([node(m, 'ds:shop-events')?.kind, node(m, 'ds:shop-events')?.attrs?.cloud], ['queue', 'AWS SNS'], 'a topic no code names is a store of messages');

  assert.deepEqual(node(m, 'svc:billing-api')?.attrs, { dir: 'billing-api', deploy: 'ecs', cloud: 'AWS ECS service', terraform: 'aws_ecs_service.api (infra:main.tf:33)', memory: '1024 MB', cpu: '0.5 vCPU', replicas: '3' }, 'by its task\'s image, with its task\'s size');
  assert.equal(node(m, 'svc:api')?.attrs?.deploy, undefined, 'a label (`api`) is the last name tried, and the image already said');
  assert.deepEqual([node(m, 'svc:notifier')?.attrs?.deploy, node(m, 'svc:notifier')?.attrs?.cloud, node(m, 'svc:notifier')?.attrs?.memory], ['lambda', 'AWS Lambda', '512 MB']);
  assert.ok(!m.nodes.some((n) => n.name === 'cleanup'), 'what runs no service stays in the deployment diagram');

  const g = new Graph(m);
  const drawn = infraDiagram(ws, g, undefined, { iac: readIacSources([{ repo: 'infra', file: 'main.tf', text: AWS }]), k8s: [], compose: [], inventories: [] }).model!.nodes;
  assert.deepEqual(['billing', 'shop-receipts', 'orders-db'].map((n) => drawn.find((x) => x.name === n)?.ref), ['svc:billing-api', 'ds:shop-receipts', 'ds:postgres'], 'the deployment\'s boxes lead to the nodes they are');
  assert.match(context(g, ws, 'svc:billing-api'), /Deployed as AWS ECS service \(1024 MB, 0\.5 vCPU, 3 replicas\), aws_ecs_service\.api \(infra:main\.tf:33\)\./);
  assert.match(context(g, ws, 'ds:shop-receipts'), /Data store \(file\), of project infra\. Deployed as AWS S3, aws_s3_bucket\.receipts \(infra:main\.tf:8\)\. Only its Terraform declares it: no code of the map uses it yet\./);
  assert.match(context(g, ws, 'topic:refunds'), /Message topic\. Deployed as AWS SQS, aws_sqs_queue\.refunds \(infra:main\.tf:14\)\./);
  assert.match(tree(g), /ds:shop-receipts \(file, AWS S3 in Terraform only, project infra\)/);
  assert.deepEqual(undocumented(g, { byId: new Map() }).map((n) => n.id).filter((id) => id.startsWith('ds:')), ['ds:postgres'], 'what only the Terraform declares is the infrastructure piece\'s to document');
});

test('the same store in two environments\' folders is one node; a name another node has takes the label', () => {
  const bucket = (env: string) => `resource "aws_s3_bucket" "assets" {\n  bucket = "\${var.env}-assets"\n  tags = { env = "${env}" }\n}\nresource "aws_s3_bucket" "backups" {\n  bucket = "postgres"\n}\n`;
  const m = withTerraform(mapOf([{ id: 'ds:postgres', type: 'datastore', name: 'postgres', kind: 'relational', attrs: { image: 'postgres:16' } }]), tf(['envs/prod/main.tf', bucket('prod')], ['envs/staging/main.tf', bucket('staging')]));
  assert.deepEqual(m.nodes.filter((n) => n.attrs?.source === 'terraform').map((n) => `${n.id} ${n.anchor?.path}`), ['ds:assets envs/prod/main.tf', 'ds:backups envs/prod/main.tf']);
  assert.equal(node(m, 'ds:postgres')?.attrs?.cloud, undefined, 'a bucket named postgres is no postgres');
  assert.equal(m.facts.filter((f) => f.o === 'ds:assets').length, 1);
  const db = (env: string) => `resource "aws_db_instance" "orders" {\n  identifier = "\${var.env}-orders"\n  engine     = "postgres"\n  tags = { env = "${env}" }\n}\n`;
  const twins = withTerraform(mapOf([{ id: 'ds:postgres', type: 'datastore', name: 'postgres', kind: 'relational', attrs: { image: 'postgres:16' } }]), tf(['envs/prod/db.tf', db('prod')], ['envs/staging/db.tf', db('staging')]));
  assert.deepEqual([node(twins, 'ds:postgres')?.attrs?.terraform, twins.nodes.length], ['aws_db_instance.orders (infra:envs/prod/db.tf:1)', 2], 'one database in each env\'s folder is still the only one the postgres stands for');
});

test('modules that reuse a label are resources apart; what a body names is of its own folder; each project\'s main its own node', () => {
  const orders = [
    'resource "aws_sqs_queue" "this" {', '  name = "orders"', '}',
    'resource "aws_lambda_function" "this" {', '  function_name = "orders"', '}',
    'resource "aws_s3_bucket" "this" {', '  bucket = "orders-files"', '}',
    'resource "aws_ecs_task_definition" "this" {', '  family = "orders-batch"', '  memory = "512"', '}',
  ].join('\n');
  const payments = [
    'resource "aws_sqs_queue" "this" {', '  name = "payments"', '}',
    'resource "aws_s3_bucket" "this" {', '  bucket = "payments-files"', '}',
    'resource "aws_ecs_task_definition" "this" {', '  family = "payments"', '  memory = "2048"', '}',
    'resource "aws_ecs_service" "this" {', '  name            = "payments"', '  task_definition = aws_ecs_task_definition.this.arn', '}',
  ].join('\n');
  // payments' folder read first: a label alone would take the orders' task, read last
  const m = withTerraform(mapOf([svc('orders'), svc('payments'), { id: 'topic:orders', type: 'topic', name: 'orders' }, { id: 'topic:payments', type: 'topic', name: 'payments' }]),
    tf(['services/payments/main.tf', payments], ['services/orders/main.tf', orders]));
  assert.deepEqual(['topic:orders', 'topic:payments'].map((id) => node(m, id)?.attrs?.terraform), ['aws_sqs_queue.this (infra:services/orders/main.tf:1)', 'aws_sqs_queue.this (infra:services/payments/main.tf:1)']);
  assert.deepEqual(['ds:orders-files', 'ds:payments-files'].map((id) => node(m, id)?.attrs?.cloud), ['AWS S3', 'AWS S3']);
  assert.deepEqual([node(m, 'svc:orders')?.attrs?.deploy, node(m, 'svc:payments')?.attrs?.deploy, node(m, 'svc:payments')?.attrs?.memory], ['lambda', 'ecs', '2048 MB'], 'its own folder\'s task');

  const db = 'resource "aws_db_instance" "main" {\n  identifier = "${var.service}-db"\n  engine     = "mysql"\n}\n';
  const two = withTerraform(mapOf([]), { resources: [...parseTerraform(db, 'infra', 'main.tf').resources, ...parseTerraform(db, 'shop', 'infra/main.tf').resources], regions: {} });
  assert.deepEqual(two.nodes.filter((n) => n.type === 'datastore').map((n) => `${n.id} ${n.repo}`), ['ds:main infra', 'ds:shop-main shop']);
});

test('a service takes the size of its own task or plan, never of other compute it calls', () => {
  const m = withTerraform(mapOf([svc('orders'), svc('notifier'), svc('web'), svc('api')]), tf(['main.tf', [
    'resource "aws_lambda_function" "orders" {', '  function_name = "orders"', '  environment {', '    variables = { NOTIFY = aws_lambda_function.notifier.arn }', '  }', '}',
    'resource "aws_lambda_function" "notifier" {', '  function_name = "notifier"', '  memory_size   = 2048', '}',
    'resource "azurerm_linux_web_app" "web" {', '  name = "web"', '  app_settings = {', '    API_URL = "https://${azurerm_linux_web_app.api.default_hostname}"', '  }', '}',
    'resource "azurerm_linux_web_app" "api" {', '  name = "api"', '}',
  ].join('\n')]));
  assert.deepEqual(['orders', 'notifier', 'web', 'api'].map((x) => `${node(m, `svc:${x}`)?.attrs?.deploy} ${node(m, `svc:${x}`)?.attrs?.memory}`), ['lambda undefined', 'lambda 2048 MB', 'appservice undefined', 'appservice undefined']);
});

test('MSK, OpenSearch and Amazon MQ by the names they give themselves; Kafka topics are the map\'s, in its Kafka', () => {
  const named = withTerraform(mapOf([]), tf(['main.tf', [
    'resource "aws_msk_cluster" "main" {', '  cluster_name = "shop-kafka"', '}',
    'resource "aws_opensearch_domain" "s" {', '  domain_name = "catalog"', '}',
    'resource "aws_mq_broker" "b" {', '  broker_name = "shop-mq"', '  user {', '    username = "app"', '  }', '}',
  ].join('\n')]));
  assert.deepEqual(named.nodes.filter((n) => n.type === 'datastore').map((n) => `${n.id} ${n.kind}`), ['ds:shop-kafka queue', 'ds:catalog search', 'ds:shop-mq queue']);

  const m = withTerraform(mapOf([{ id: 'ds:kafka', type: 'datastore', name: 'kafka', kind: 'queue', attrs: { image: 'confluentinc/cp-kafka:7.6' } }, { id: 'topic:orders', type: 'topic', name: 'orders' }]), tf(['kafka.tf', [
    'resource "aws_msk_cluster" "main" {', '  cluster_name = "shop-kafka"', '}',
    'resource "kafka_topic" "orders" {', '  name       = "orders"', '  partitions = 6', '}',
    'resource "kafka_topic" "payments" {', '  name = "payments"', '}',
    'resource "confluent_kafka_topic" "refunds" {', '  topic_name = "refunds"', '  kafka_cluster {', '    id = confluent_kafka_cluster.basic.id', '  }', '}',
  ].join('\n')]));
  assert.equal(node(m, 'ds:kafka')?.attrs?.cloud, 'AWS MSK (Kafka)');
  assert.deepEqual([node(m, 'topic:orders')?.attrs?.cloud, node(m, 'topic:orders')?.attrs?.terraform], ['Kafka topic', 'kafka_topic.orders (infra:kafka.tf:4)']);
  assert.deepEqual(['topic:payments', 'topic:refunds'].map((id) => `${node(m, id)?.attrs?.source} ${node(m, id)?.attrs?.cloud}`), ['terraform Kafka topic', 'terraform Confluent Kafka topic']);
  assert.deepEqual(m.facts.filter((f) => f.p === 'contains').map((f) => `${f.s}>${f.o}`), ['ds:kafka>topic:orders', 'ds:kafka>topic:payments', 'ds:kafka>topic:refunds'], 'in the map\'s Kafka');
});

test('a workload is matched by any of its containers\' images, a sidecar\'s or the second; an init container is none of it', () => {
  const m = withTerraform(mapOf([svc('orders'), svc('payments')]), tf(['main.tf', [
    'resource "kubernetes_deployment" "w" {', '  metadata {', '    name = "w"', '  }', '  spec {', '    template {', '      spec {',
    '        init_container {', '          name  = "migrate"', '          image = "flyway/flyway:10"', '          resources {', '            limits = { memory = "1Gi" }', '          }', '        }',
    '        container {', '          name  = "app"', '          image = "shop/orders:1"', '          resources {', '            limits = { memory = "256Mi" }', '          }', '        }',
    '      }', '    }', '  }', '}',
    'resource "aws_ecs_task_definition" "t" {', '  family = "pay-task"',
    '  container_definitions = jsonencode([{ name = "log", image = "amazon/aws-for-fluent-bit:2" }, { name = "app", image = "acme/payments:1" }])', '}',
  ].join('\n')]));
  assert.deepEqual(['deploy', 'memory'].map((k) => node(m, 'svc:orders')?.attrs?.[k]), ['k8s', '256Mi']);
  assert.equal(node(m, 'svc:payments')?.attrs?.deploy, 'ecs');
  assert.deepEqual(parseTerraform('resource "kubernetes_deployment" "w" {\n  init_container {\n    image = "flyway/flyway:10"\n  }\n  container {\n    image = "shop/orders:1"\n  }\n}\n').resources[0].images, ['shop/orders:1']);
});

test('Google Cloud: Cloud SQL and a bucket as stores, the Pub/Sub topic and its subscription as the topics the code names, Cloud Run with its size', () => {
  const m = withTerraform(mapOf([svc('storefront'), svc('orders-worker'), { id: 'topic:orders', type: 'topic', name: 'orders' }, { id: 'topic:orders-billing', type: 'topic', name: 'orders-billing' }], [
    { s: 'svc:storefront', p: 'publishes', o: 'topic:orders', origin: 'extracted' }, { s: 'svc:orders-worker', p: 'consumes', o: 'topic:orders-billing', origin: 'extracted' },
  ]), tf(['gcp.tf', [
    'provider "google" {', '  region = "europe-west1"', '}',
    'resource "google_sql_database_instance" "main" {', '  name             = "shop-sql"', '  database_version = "POSTGRES_15"', '}',
    'resource "google_storage_bucket" "media" {', '  name     = "shop-media"', '  location = "EU"', '}',
    'resource "google_pubsub_topic" "orders" {', '  name = "orders"', '}',
    'resource "google_pubsub_subscription" "billing" {', '  name  = "orders-billing"', '  topic = google_pubsub_topic.orders.id', '}',
    'resource "google_pubsub_subscription" "audit" {', '  name  = "orders-audit"', '  topic = google_pubsub_topic.orders.id', '}',
    'resource "google_cloud_run_v2_service" "web" {', '  name     = "storefront"', '  location = "europe-west1"', '  template {', '    scaling {', '      max_instance_count = 4', '    }',
    '    containers {', '      image = "europe-docker.pkg.dev/shop/web/storefront:3"', '      resources {', '        limits = { cpu = "1", memory = "512Mi" }', '      }', '    }', '  }', '}',
    'resource "kubernetes_deployment" "worker" {', '  metadata {', '    name = "worker"', '  }', '  spec {', '    replicas = 2',
    '    template {', '      spec {', '        container {', '          name  = "worker"', '          image = "shop/orders-worker:1"', '          resources {', '            limits = { memory = "256Mi" }', '          }', '        }', '      }', '    }', '  }', '}',
  ].join('\n')]));
  assert.deepEqual([node(m, 'ds:shop-sql')?.kind, node(m, 'ds:shop-sql')?.attrs?.cloud, node(m, 'ds:shop-sql')?.attrs?.engine], ['relational', 'Google Cloud Cloud SQL', 'POSTGRES_15']);
  assert.deepEqual([node(m, 'ds:shop-media')?.kind, node(m, 'ds:shop-media')?.attrs?.cloud], ['file', 'Google Cloud Cloud Storage']);
  assert.equal(node(m, 'topic:orders')?.attrs?.cloud, 'Google Cloud Pub/Sub');
  assert.equal(node(m, 'topic:orders-billing')?.attrs?.cloud, 'Google Cloud Pub/Sub subscription');
  assert.ok(!m.nodes.some((n) => n.name === 'orders-audit'), 'a subscription no code reads is its topic\'s, no node of its own');
  assert.deepEqual(['deploy', 'cloud', 'memory', 'cpu', 'replicas'].map((k) => node(m, 'svc:storefront')?.attrs?.[k]), ['cloudrun', 'Google Cloud Cloud Run', '512Mi', '1 CPU', '4']);
  assert.deepEqual(['deploy', 'cloud', 'memory', 'replicas'].map((k) => node(m, 'svc:orders-worker')?.attrs?.[k]), ['k8s', 'Kubernetes Deployment', '256Mi', '2'], 'a Deployment of the Terraform, by its image');
});

test('Azure: the Service Bus namespace a broker holding its queue and topic, Cosmos DB a store, App Service with its plan; a manifest\'s Deployment with its limits', () => {
  const k8s = parseK8s(`apiVersion: apps/v1
kind: Deployment
metadata: { name: orders-v2, namespace: shop }
spec:
  replicas: 3
  template:
    metadata: { labels: { app: orders } }
    spec: { containers: [{ name: api, image: "acme.azurecr.io/shop/orders:2.1", resources: { requests: { cpu: 250m }, limits: { cpu: 500m, memory: 512Mi } } }] }
---
apiVersion: v1
kind: Service
metadata: { name: orders, namespace: shop }
spec: { selector: { app: orders }, ports: [{ port: 80 }] }
`, 'shop', 'deploy/orders.yaml');
  const m = withTerraform(mapOf([svc('payments-api'), svc('orders'), { id: 'topic:invoices', type: 'topic', name: 'invoices' }], [{ s: 'svc:payments-api', p: 'publishes', o: 'topic:invoices', origin: 'extracted' }]), tf(['azure.tf', [
    'resource "azurerm_servicebus_namespace" "bus" {', '  name = "shop-bus"', '  sku  = "Standard"', '}',
    'resource "azurerm_servicebus_queue" "payments" {', '  name         = "payments"', '  namespace_id = azurerm_servicebus_namespace.bus.id', '}',
    'resource "azurerm_servicebus_topic" "invoices" {', '  name         = "invoices"', '  namespace_id = azurerm_servicebus_namespace.bus.id', '}',
    'resource "azurerm_cosmosdb_account" "docs" {', '  name = "shop-docs"', '}',
    'resource "azurerm_service_plan" "plan" {', '  name         = "shop-plan"', '  sku_name     = "P1v3"', '  worker_count = 2', '}',
    'resource "azurerm_linux_web_app" "api" {', '  name            = "shop-api-prod"', '  service_plan_id = azurerm_service_plan.plan.id',
    '  site_config {', '    application_stack {', '      docker_image_name = "payments-api:latest"', '    }', '  }', '}',
    'resource "azurerm_linux_function_app" "jobs" {', '  name = "jobs"', '}',
  ].join('\n')]), k8s);
  assert.deepEqual([node(m, 'ds:shop-bus')?.kind, node(m, 'ds:shop-bus')?.attrs?.cloud], ['queue', 'Azure Service Bus']);
  assert.deepEqual([node(m, 'topic:payments')?.attrs?.source, node(m, 'topic:payments')?.attrs?.cloud, node(m, 'topic:payments')?.anchor?.line], ['terraform', 'Azure Service Bus queue', 5]);
  assert.equal(node(m, 'topic:invoices')?.attrs?.cloud, 'Azure Service Bus topic');
  assert.deepEqual(m.facts.filter((f) => f.s === 'ds:shop-bus' && f.p === 'contains').map((f) => f.o).sort(), ['topic:invoices', 'topic:payments'], 'its queue and its topic, in the broker that holds them');
  assert.ok(!m.facts.some((f) => f.s === 'app:shop' && f.o === 'topic:payments'), 'in its broker, not loose in the application');
  assert.deepEqual([node(m, 'ds:shop-docs')?.kind, node(m, 'ds:shop-docs')?.attrs?.cloud], ['document', 'Azure Cosmos DB']);
  assert.deepEqual(['deploy', 'cloud', 'replicas'].map((k) => node(m, 'svc:payments-api')?.attrs?.[k]), ['appservice', 'Azure App Service', '2'], 'by its image, as many as its plan\'s workers');
  assert.deepEqual(['deploy', 'cloud', 'memory', 'cpu', 'replicas', 'manifest'].map((k) => node(m, 'svc:orders')?.attrs?.[k]), ['k8s', 'Kubernetes Deployment', '512Mi', '500m CPU', '3', 'Deployment orders-v2 (shop:deploy/orders.yaml)'], 'by the Service in front of it, its limits before its requests');
  assert.match(context(new Graph(m), ws, 'svc:orders'), /Deployed as Kubernetes Deployment \(512Mi, 500m CPU, 3 replicas\), Deployment orders-v2 \(shop:deploy\/orders\.yaml\)\./);
});

test('what a resource declares at any depth: blocks, objects, the JSON of a heredoc; never an interpolation', () => {
  const [r] = parseTerraform('resource "aws_ecs_task_definition" "t" {\n  family = "${var.app}"\n  container_definitions = <<EOF\n[{"name": "api", "image": "acme/api:2", "memory": 256}]\nEOF\n}\n').resources;
  assert.deepEqual([r.line, r.attrs.family, r.deep.image, r.deep.memory, r.deep.name], [1, undefined, 'acme/api:2', '256', 'api']);
  const [p] = parseTerraform('resource "x_y" "p" {\n  constructor = "a"\n  __proto__ = "b"\n}\n').resources;
  assert.deepEqual([p.deep.constructor, Object.getPrototypeOf(p.deep) === Object.prototype], ['a', true], 'a key of any name is a key');
});
