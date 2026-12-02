/**
 * What the checkouts' Terraform declares, read as text and never evaluated: each resource with its file, its literal
 * attributes and the resources it names. The deployment diagram of the infrastructure is drawn from it, so it says
 * what the code deploys, not what someone remembered to draw.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Graph } from './graph.ts';
import { serviceOf, WORKLOADS, type K8sObject } from './k8s.ts';
import type { Anchor, MapNode, SystemMap } from './model.ts';
import type { Workspace } from './workspace.ts';

export interface TfResource {
  repo: string;
  /** the file, from the root of its checkout */
  file: string;
  /** `aws_db_instance` */
  type: string;
  /** its label: `orders` in `resource "aws_db_instance" "orders"` */
  name: string;
  /** the line its block starts at */
  line: number;
  /** its attributes written as a plain string or number: `engine = "postgres"` */
  attrs: Record<string, string>;
  /** the literal attributes at any depth, the first one written of each key: a container's `image`, its limits' `memory` (an init container's aside) */
  deep: Record<string, string>;
  /** every container image it names, in the order written, an init container's aside */
  images: string[];
  /** the resources its body names, as `type.name` */
  refs: string[];
}
/** `files`: every .tf read, as `repo:file` (a root that only calls modules declares no resource of its own) */
export interface Terraform { resources: TfResource[]; regions: Record<string, string>; files?: string[] }

/** The body of the block whose `{` is at `open`, skipping strings and heredocs; `null` when it never closes. */
export function bodyAt(text: string, open: number): string | null {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++; continue; }
    if (c === '<' && text[i + 1] === '<') {
      const h = /^<<-?([A-Za-z_]\w*)\n/.exec(text.slice(i, i + 40));
      if (h) { const end = new RegExp(`\\n\\s*${h[1]}\\s*(\\n|$)`).exec(text.slice(i + h[0].length)); i += h[0].length + (end ? end.index + end[0].length - 1 : text.length); continue; }
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

/** The body without its `init_container` blocks: what prepares a workload is not what it runs, nor its size. */
function withoutInit(body: string): string {
  for (let m; (m = /\binit_container\s*\{/.exec(body)); ) {
    const inner = bodyAt(body, m.index + m[0].length - 1);
    if (inner === null) break;
    body = body.slice(0, m.index) + body.slice(m.index + m[0].length + inner.length + 1);
  }
  return body;
}
const IMAGE_KEYS = new Set(['image', 'image_uri', 'docker_image_name', 'docker_image', 'linux_fx_version']);

/** Comments out, strings and line numbers kept: whole-line `#` and `//`, and `/* … *\/` blocks. */
export const uncomment = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, '')).replace(/^\s*(#|\/\/).*$/gm, '');

/** The resources and the providers' regions of one .tf file. */
export function parseTerraform(text: string, repo = '', file = ''): Terraform {
  const src = uncomment(text), resources: TfResource[] = [], regions: Record<string, string> = {};
  let line = 1, at = 0;
  for (const m of src.matchAll(/^[ \t]*(resource|provider)\s+"([^"]+)"(?:\s+"([^"]+)")?\s*\{/gm)) {
    for (; at < m.index; at++) if (src[at] === '\n') line++;
    const body = bodyAt(src, m.index + m[0].length - 1);
    if (body === null) continue;
    // only the block's own attributes, not those of the blocks inside it
    const top = body.replace(/\{[^{}]*\}/g, '{}').replace(/\{[^{}]*\}/g, '{}');
    const attrs = Object.fromEntries([...top.matchAll(/^\s*([\w-]+)\s*=\s*(?:"([^"$]*)"|(-?\d+(?:\.\d+)?|true|false))\s*$/gm)].map((a) => [a[1], a[2] ?? a[3]]));
    if (m[1] === 'provider') { if (attrs.region ?? attrs.location) regions[m[2]] = attrs.region ?? attrs.location; continue; }
    if (!m[3]) continue;
    const refs = [...new Set([...body.matchAll(/(?<![\w.])([a-z][a-z0-9]*_[a-z0-9_]+)\.([A-Za-z_][\w-]*)/g)].map((r) => `${r[1]}.${r[2]}`))].filter((r) => r !== `${m[2]}.${m[3]}`);
    // HCL's `key = value` and the JSON of a heredoc or jsonencode (`"image": "…"`), the first written winning
    const pairs = [...withoutInit(body).matchAll(/(?:^|[\s{,[(])"?([A-Za-z_][\w-]*)"?\s*[=:]\s*(?:"([^"$\n]*)"|(-?\d+(?:\.\d+)?)(?![\w.]))/g)].map((a) => [a[1], a[2] ?? a[3]]);
    const deep = Object.fromEntries([...pairs].reverse()), images = pairs.filter(([k, v]) => IMAGE_KEYS.has(k) && v).map(([, v]) => v);
    resources.push({ repo, file, type: m[2], name: m[3], line, attrs, deep, images, refs });
  }
  return { resources, regions };
}

/** Every .tf file of every checkout, read as it is on disk; folders of dependencies and builds are skipped. */
export function terraformOf(ws: Pick<Workspace, 'checkouts'>): Terraform {
  const out: Terraform = { resources: [], regions: {}, files: [] };
  for (const [repo, root] of Object.entries(ws.checkouts ?? {})) {
    const walk = (dir: string, depth: number) => {
      if (depth > 8) return;
      for (const n of readdirSync(dir)) {
        if (/^(node_modules|target|build|dist|\.git|\.terraform)$/.test(n)) continue;
        const f = join(dir, n), st = statSync(f);
        if (st.isDirectory()) walk(f, depth + 1);
        else if (n.endsWith('.tf') && st.size < 2_000_000) {
          const t = parseTerraform(readFileSync(f, 'utf8'), repo, relative(root, f).split('\\').join('/'));
          out.files!.push(`${repo}:${relative(root, f).split('\\').join('/')}`);
          out.resources.push(...t.resources);
          Object.assign(out.regions, t.regions);
        }
      }
    };
    try { if (root && existsSync(root)) walk(root, 0); } catch { /* an unreadable folder declares nothing */ }
  }
  return out;
}

export type TfRole = 'compute' | 'store' | 'queue' | 'edge' | 'cluster' | 'network';
/**
 * The resources a deployment diagram draws, by what each is: what runs, what keeps data, what carries messages, the
 * way in, and the boundaries (a cluster, a network). The rest (roles, rules, attachments) does not draw.
 */
export const TF_KINDS: Record<string, [TfRole, string]> = {
  aws_instance: ['compute', 'EC2'], aws_ecs_service: ['compute', 'ECS service'], aws_lambda_function: ['compute', 'Lambda'], aws_eks_node_group: ['compute', 'EKS node group'],
  aws_apprunner_service: ['compute', 'App Runner'], aws_elastic_beanstalk_environment: ['compute', 'Elastic Beanstalk'],
  aws_db_instance: ['store', 'RDS'], aws_rds_cluster: ['store', 'Aurora'], aws_dynamodb_table: ['store', 'DynamoDB'], aws_s3_bucket: ['store', 'S3'],
  aws_elasticache_cluster: ['store', 'ElastiCache'], aws_elasticache_replication_group: ['store', 'ElastiCache'], aws_docdb_cluster: ['store', 'DocumentDB'],
  aws_opensearch_domain: ['store', 'OpenSearch'], aws_elasticsearch_domain: ['store', 'Elasticsearch'],
  aws_sqs_queue: ['queue', 'SQS'], aws_sns_topic: ['queue', 'SNS'], aws_msk_cluster: ['queue', 'MSK (Kafka)'], aws_msk_serverless_cluster: ['queue', 'MSK (Kafka)'], aws_mq_broker: ['queue', 'Amazon MQ'], aws_kinesis_stream: ['queue', 'Kinesis'],
  aws_cloudwatch_event_bus: ['queue', 'EventBridge'],
  aws_lb: ['edge', 'Load balancer'], aws_alb: ['edge', 'Load balancer'], aws_api_gateway_rest_api: ['edge', 'API Gateway'], aws_apigatewayv2_api: ['edge', 'API Gateway'], aws_cloudfront_distribution: ['edge', 'CloudFront'],
  aws_ecs_cluster: ['cluster', 'ECS'], aws_eks_cluster: ['cluster', 'EKS'], aws_vpc: ['network', 'VPC'],
  google_compute_instance: ['compute', 'Compute Engine'], google_cloud_run_service: ['compute', 'Cloud Run'], google_cloud_run_v2_service: ['compute', 'Cloud Run'],
  google_cloudfunctions_function: ['compute', 'Cloud Functions'], google_cloudfunctions2_function: ['compute', 'Cloud Functions'], google_container_node_pool: ['compute', 'GKE node pool'],
  google_sql_database_instance: ['store', 'Cloud SQL'], google_storage_bucket: ['store', 'Cloud Storage'], google_redis_instance: ['store', 'Memorystore'], google_bigquery_dataset: ['store', 'BigQuery'],
  google_firestore_database: ['store', 'Firestore'],
  google_pubsub_topic: ['queue', 'Pub/Sub'], google_container_cluster: ['cluster', 'GKE'], google_compute_network: ['network', 'VPC'],
  azurerm_linux_web_app: ['compute', 'App Service'], azurerm_windows_web_app: ['compute', 'App Service'], azurerm_app_service: ['compute', 'App Service'], azurerm_container_app: ['compute', 'Container Apps'],
  azurerm_linux_function_app: ['compute', 'Functions'], azurerm_windows_function_app: ['compute', 'Functions'], azurerm_function_app: ['compute', 'Functions'], azurerm_linux_virtual_machine: ['compute', 'Virtual machine'],
  azurerm_postgresql_flexible_server: ['store', 'PostgreSQL'], azurerm_mysql_flexible_server: ['store', 'MySQL'], azurerm_mssql_server: ['store', 'SQL Server'], azurerm_cosmosdb_account: ['store', 'Cosmos DB'],
  azurerm_storage_account: ['store', 'Storage'], azurerm_redis_cache: ['store', 'Redis'], azurerm_servicebus_namespace: ['queue', 'Service Bus'], azurerm_eventhub_namespace: ['queue', 'Event Hubs'],
  azurerm_application_gateway: ['edge', 'Application Gateway'], azurerm_api_management: ['edge', 'API Management'], azurerm_kubernetes_cluster: ['cluster', 'AKS'], azurerm_virtual_network: ['network', 'VNet'],
  kubernetes_deployment: ['compute', 'Deployment'], kubernetes_deployment_v1: ['compute', 'Deployment'], kubernetes_stateful_set: ['compute', 'StatefulSet'], kubernetes_stateful_set_v1: ['compute', 'StatefulSet'], helm_release: ['compute', 'Helm release'],
};

/** The cloud a resource type belongs to, as its provider is named. */
export const providerOf = (type: string) => type.split('_')[0];
export const PROVIDER_LABEL: Record<string, string> = { aws: 'AWS', google: 'Google Cloud', azurerm: 'Azure', kubernetes: 'Kubernetes', helm: 'Kubernetes', kafka: 'Kafka', confluent: 'Confluent' };

/** The images that stand on a developer's machine for a managed store, by its type and engine. */
export function standsFor(r: TfResource): RegExp | undefined {
  const engine = `${r.attrs.engine ?? ''}|${r.attrs.database_version ?? ''}`.toLowerCase();
  const sql = /postgres/.test(engine) ? /postgres/ : /mysql|maria|^aurora\|/.test(engine) ? /mysql|mariadb/ : /sqlserver/.test(engine) ? /mssql|sqlserver/ : /oracle/.test(engine) ? /oracle/ : /postgres|mysql|mariadb|mssql|sqlserver|oracle/;
  const cache = /memcached/.test(engine) ? /memcached/ : /redis|valkey/;
  const by: Record<string, RegExp> = {
    aws_db_instance: sql, aws_rds_cluster: sql, google_sql_database_instance: sql, azurerm_postgresql_flexible_server: /postgres/, azurerm_mysql_flexible_server: /mysql|mariadb/, azurerm_mssql_server: /mssql|sqlserver/,
    aws_elasticache_cluster: cache, aws_elasticache_replication_group: cache, google_redis_instance: cache, azurerm_redis_cache: cache,
    aws_dynamodb_table: /dynamo|localstack/, aws_docdb_cluster: /mongo/, azurerm_cosmosdb_account: /mongo|cosmos/, google_firestore_database: /firestore|google-cloud-cli/,
    aws_s3_bucket: /minio|localstack|s3/, google_storage_bucket: /fake-gcs|gcs|minio/, azurerm_storage_account: /azurite/,
    aws_opensearch_domain: /opensearch|elasticsearch/, aws_elasticsearch_domain: /elasticsearch|opensearch/,
    aws_sqs_queue: /elasticmq|localstack|sqs/, aws_sns_topic: /localstack|sns/, aws_msk_cluster: /kafka|redpanda/, aws_msk_serverless_cluster: /kafka|redpanda/, aws_mq_broker: /rabbitmq|activemq|artemis/, aws_kinesis_stream: /kinesis|localstack/,
    google_pubsub_topic: /pubsub|google-cloud-cli/, azurerm_servicebus_namespace: /servicebus/, azurerm_eventhub_namespace: /eventhub|kafka/,
  };
  return by[r.type];
}

/** The names a resource gives itself: a function's, a bucket's, a cluster's, a domain's, a broker's, a task's family, a manifest's metadata. */
const ownNames = (r: TfResource) => [
  r.attrs.name, r.attrs.function_name, r.attrs.identifier, r.attrs.cluster_identifier, r.attrs.cluster_name, r.attrs.replication_group_id, r.attrs.cluster_id,
  r.attrs.domain_name, r.attrs.broker_name, r.attrs.topic_name, r.attrs.bucket, r.attrs.family, r.type.startsWith('kubernetes_') ? r.deep.name : undefined,
].filter((x): x is string => Boolean(x));
/** The names a resource goes by: its own, else its label. */
const namesOf = (r: TfResource) => [...ownNames(r), r.name];
/** The folder of a resource's module: what its body names is a resource of that same folder. */
const folderOf = (r: TfResource) => `${r.repo}:${r.file.slice(0, r.file.lastIndexOf('/') + 1)}`;
/**
 * One resource however many folders of its project declare it (an env's each): its type, its label and its own name,
 * the same or written by neither (a name made of variables). A label alone (`this`, `main`) is no one resource.
 */
const idOf = (r: TfResource) => `${r.repo} ${r.type}.${r.name} ${ownNames(r)[0] ?? ''}`;
const distinct = (rs: TfResource[]) => { const seen = new Set<string>(); return rs.filter((r) => !seen.has(idOf(r)) && Boolean(seen.add(idOf(r)))); };

/**
 * The map's stores that are a managed store of the Terraform, which then says its cloud, its engine and where it is
 * declared: by name (the store's own, or the resource's label), else the only store whose image stands for it locally,
 * when that image stands for no other resource.
 */
export function managedStores(nodes: MapNode[], tf: Terraform): Array<[MapNode, TfResource]> {
  const stores = nodes.filter((n) => n.type === 'datastore'), managed = distinct(tf.resources).filter((r) => standsFor(r));
  const local = (n: MapNode, r: TfResource) => standsFor(r)!.test(String(n.attrs?.image ?? '').toLowerCase());
  const out: Array<[MapNode, TfResource]> = [];
  for (const n of stores) {
    // a name alone does not make a postgres an S3 bucket: a store with an image takes a resource that image stands for
    const named = managed.find((r) => namesOf(r).includes(n.name) && (!n.attrs?.image || local(n, r)));
    const alike = managed.filter((r) => local(n, r));
    const r = named ?? (alike.length === 1 && stores.filter((x) => local(x, alike[0])).length === 1 ? alike[0] : undefined);
    if (r) out.push([n, r]);
  }
  return out;
}

/** What the map says of the resource behind a node: `cloud: AWS RDS`, its `engine`, and `terraform: aws_db_instance.main (infra:main.tf:4)`. */
const deployedAs = (r: TfResource) => ({
  cloud: `${PROVIDER_LABEL[providerOf(r.type)] ?? providerOf(r.type)} ${TF_KINDS[r.type]?.[1] ?? LABEL[r.type] ?? r.type}`,
  ...(r.attrs.engine ?? r.attrs.database_version ? { engine: r.attrs.engine ?? r.attrs.database_version } : {}),
  terraform: `${r.type}.${r.name} (${r.repo}:${r.file}:${r.line})`,
});

/** The map's stores with the cloud store the Terraform deploys for each. */
export function withManagedStores<M extends { nodes: MapNode[] }>(map: M, tf: Terraform): M {
  for (const [n, r] of managedStores(map.nodes, tf)) n.attrs = { ...n.attrs, ...deployedAs(r) };
  return map;
}

/** What the map makes of a resource no node of it is: a store of this kind (a broker, a cloud's queue, topic or stream keep messages). */
const STORE_KIND: Record<string, string> = {
  aws_db_instance: 'relational', aws_rds_cluster: 'relational', google_sql_database_instance: 'relational', azurerm_postgresql_flexible_server: 'relational', azurerm_mysql_flexible_server: 'relational', azurerm_mssql_server: 'relational',
  aws_dynamodb_table: 'document', aws_docdb_cluster: 'document', azurerm_cosmosdb_account: 'document', google_firestore_database: 'document',
  aws_elasticache_cluster: 'cache', aws_elasticache_replication_group: 'cache', google_redis_instance: 'cache', azurerm_redis_cache: 'cache',
  aws_s3_bucket: 'file', google_storage_bucket: 'file', azurerm_storage_account: 'file', aws_opensearch_domain: 'search', aws_elasticsearch_domain: 'search',
  aws_sqs_queue: 'queue', aws_sns_topic: 'queue', aws_kinesis_stream: 'queue', aws_cloudwatch_event_bus: 'queue', google_pubsub_topic: 'queue',
  aws_msk_cluster: 'queue', aws_msk_serverless_cluster: 'queue', aws_mq_broker: 'queue', azurerm_servicebus_namespace: 'queue', azurerm_eventhub_namespace: 'queue',
};
/** A broker holds topics; the map's topics are never one. */
const BROKER = new Set(['aws_msk_cluster', 'aws_msk_serverless_cluster', 'aws_mq_broker', 'azurerm_servicebus_namespace', 'azurerm_eventhub_namespace']);
/** The queues and topics that live in a broker the Terraform names: a topic of the map, in that broker. A subscription only matches one. */
const BROKERED = new Set(['azurerm_servicebus_queue', 'azurerm_servicebus_topic', 'azurerm_eventhub', 'google_pubsub_subscription', 'kafka_topic', 'confluent_kafka_topic']);
/** A Kafka topic's provider names no cluster of the Terraform (its brokers are the provider's): it is in the map's Kafka. */
const KAFKA_TOPIC = new Set(['kafka_topic', 'confluent_kafka_topic']);
/** Where a service runs, by the resource that runs it. */
const DEPLOY: Record<string, string> = {
  aws_lambda_function: 'lambda', aws_ecs_service: 'ecs', aws_ecs_task_definition: 'ecs', google_cloud_run_service: 'cloudrun', google_cloud_run_v2_service: 'cloudrun',
  azurerm_linux_web_app: 'appservice', azurerm_windows_web_app: 'appservice', azurerm_app_service: 'appservice', azurerm_linux_function_app: 'appservice', azurerm_windows_function_app: 'appservice', azurerm_function_app: 'appservice',
  kubernetes_deployment: 'k8s', kubernetes_deployment_v1: 'k8s', kubernetes_stateful_set: 'k8s', kubernetes_stateful_set_v1: 'k8s',
};
/** What the map calls what the deployment diagram does not draw. */
const LABEL: Record<string, string> = {
  aws_ecs_task_definition: 'ECS task', azurerm_servicebus_queue: 'Service Bus queue', azurerm_servicebus_topic: 'Service Bus topic', azurerm_eventhub: 'Event Hub', google_pubsub_subscription: 'Pub/Sub subscription',
  kafka_topic: 'topic', confluent_kafka_topic: 'Kafka topic',
};
/** What a compute resource names that sizes it: an ECS service its task definition, an App Service or a function its plan. Never other compute it calls. */
const sizedBy = (r: TfResource, x: TfResource) => (r.type === 'aws_ecs_service' && x.type === 'aws_ecs_task_definition') || (DEPLOY[r.type] === 'appservice' && /^azurerm_(app_)?service_plan$/.test(x.type));
/** The node with the first of these names that one has: a resource's own name before its label. */
const firstNamed = (nodes: MapNode[], names: string[]) => names.map((x) => nodes.find((n) => n.name === x)).find(Boolean);
/** `ghcr.io/acme/orders-api:1.4@sha256:…` → `orders-api`; App Service's `DOCKER|acme/orders:1` too. */
const imageName = (image: string) => image.replace(/^DOCKER\|/i, '').replace(/@.*$/, '').split('/').pop()!.replace(/:[^:]*$/, '');
/** Memory, CPU and replicas as their resource declares them, with their unit: a bare number of memory is MiB, of an ECS task's CPU units of 1/1024 vCPU. */
const sizeOf = (deploy: string, memory?: string, cpu?: string, replicas?: string | number) => ({
  ...(memory ? { memory: /^\d+$/.test(memory) ? `${memory} MB` : memory } : {}),
  ...(cpu ? { cpu: deploy === 'ecs' && /^\d+$/.test(cpu) ? `${Number(cpu) / 1024} vCPU` : `${cpu} CPU` } : {}),
  ...(replicas !== undefined ? { replicas: String(replicas) } : {}),
});

/**
 * The Terraform in the map. A store of the map says the managed one it is (as `withManagedStores`), a topic the queue,
 * topic or stream with its name; a store, a bucket or a broker no node is becomes one (`source: terraform`, anchored at
 * its block), and a broker's queue or topic one of its topics (a Kafka topic one of the map's Kafka); a service says
 * where it runs (a Lambda, an ECS service and its task, Cloud Run, App Service, a Deployment of the Terraform or of the
 * manifests), by its name or its images'. What runs no service of the map stays in the deployment diagram only. What a
 * body names is of its own folder: modules that reuse a label (`this`) are resources apart.
 */
export function withTerraform<M extends Pick<SystemMap, 'nodes' | 'facts' | 'repos'>>(map: M, tf: Terraform, k8s: K8sObject[] = []): M {
  const byKey = new Map(tf.resources.map((r) => [`${folderOf(r)}${r.type}.${r.name}`, r]));
  const refsOf = (r: TfResource) => r.refs.map((k) => byKey.get(`${folderOf(r)}${k}`)).filter((x): x is TfResource => !!x);
  const ids = new Map(map.nodes.map((n) => [n.id, n])), of = new Map<string, MapNode>();
  const anchor = (r: TfResource): Anchor => ({ repo: r.repo, commit: map.repos.find((x) => x.name === r.repo)?.commit ?? '', path: r.file, line: r.line });
  const app = map.nodes.find((n) => n.type === 'application')?.id;
  const contains = (s: string | undefined, n: MapNode, r: TfResource) => {
    if (s && !map.facts.some((f) => f.s === s && f.p === 'contains' && f.o === n.id)) map.facts.push({ s, p: 'contains', o: n.id, origin: 'extracted', anchor: anchor(r), note: 'declared in Terraform' });
  };
  // two resources of a project with one name (a label each env's folder gives its own) are one node, the first
  const made = new Map<string, string>();
  const add = (n: MapNode, r: TfResource): MapNode | undefined => {
    if (made.get(n.id) === `${r.repo} ${r.type}`) return ids.get(n.id);
    if (ids.has(n.id)) return undefined;
    const node: MapNode = { ...n, ...(map.repos.length > 1 ? { repo: r.repo } : {}), attrs: { source: 'terraform', ...deployedAs(r) }, anchor: anchor(r) };
    map.nodes.push(node); ids.set(node.id, node); made.set(node.id, `${r.repo} ${r.type}`);
    return node;
  };
  for (const [n, r] of managedStores(map.nodes, tf)) { n.attrs = { ...n.attrs, ...deployedAs(r) }; of.set(idOf(r), n); }
  const topics = map.nodes.filter((n) => n.type === 'topic');
  for (const r of tf.resources) {
    if (of.has(idOf(r)) || !(BROKERED.has(r.type) || (STORE_KIND[r.type] === 'queue' && !BROKER.has(r.type)))) continue;
    const t = firstNamed(topics, namesOf(r));
    if (!t) continue;
    if (!t.attrs?.terraform) t.attrs = { ...t.attrs, ...deployedAs(r) };
    of.set(idOf(r), t);
  }
  for (const r of tf.resources) {
    if (of.has(idOf(r)) || !STORE_KIND[r.type]) continue;
    const name = namesOf(r)[0];
    // a name another node of the map has (a bucket named postgres) takes the label, then the project
    for (const id of new Set([`ds:${name}`, `ds:${r.name}`, `ds:${r.repo}-${name}`])) {
      const n = add({ id, type: 'datastore', name: id.slice(3), kind: STORE_KIND[r.type] }, r);
      if (n) { of.set(idOf(r), n); contains(app, n, r); break; }
    }
  }
  // the map's one Kafka (a local broker, an MSK), where a Kafka topic of the Terraform is
  const kafkas = map.nodes.filter((n) => n.type === 'datastore' && /kafka|redpanda/.test(`${n.name} ${n.attrs?.image ?? ''} ${n.attrs?.cloud ?? ''}`.toLowerCase()));
  for (const r of tf.resources.filter((x) => BROKERED.has(x.type))) {
    const broker = refsOf(r).map((x) => of.get(idOf(x))).find((n) => n?.type === 'datastore') ?? (KAFKA_TOPIC.has(r.type) && kafkas.length === 1 ? kafkas[0] : undefined);
    const t = of.get(idOf(r)) ?? (r.type === 'google_pubsub_subscription' ? undefined : add({ id: `topic:${namesOf(r)[0]}`, type: 'topic', name: namesOf(r)[0] }, r));
    if (!t) continue;
    of.set(idOf(r), t);
    contains(broker?.id ?? (t.attrs?.source === 'terraform' ? app : undefined), t, r);
  }

  const services = map.nodes.filter((n) => n.type === 'service');
  const serviceBy = (names: string[]) => firstNamed(services.filter((s) => !s.attrs?.deploy), names);
  // an ECS service before its task definition, which then only gives it its size
  const told = new Set<string>();
  for (const r of tf.resources.filter((x) => DEPLOY[x.type]).sort((a, b) => Number(a.type === 'aws_ecs_task_definition') - Number(b.type === 'aws_ecs_task_definition'))) {
    if (told.has(idOf(r))) continue;
    const all = [r, ...refsOf(r).filter((x) => sizedBy(r, x))];
    const pick = (...keys: string[]) => { for (const x of all) for (const k of keys) { const v = x.attrs[k] ?? x.deep[k]; if (v) return v; } return undefined; };
    // its own name, then its containers' images (a sidecar's too), and its label (`api`, `main`) last
    const s = serviceBy([...namesOf(r).filter((x) => x !== r.name), ...all.flatMap((x) => x.images).map(imageName), r.name]);
    // ponytail: Cloud Run's replicas are its max instances; a min-max range reads better when someone needs it
    if (!s) continue;
    s.attrs = { ...s.attrs, deploy: DEPLOY[r.type], ...deployedAs(r), ...sizeOf(DEPLOY[r.type], pick('memory_size', 'memory'), pick('cpu'), pick('desired_count', 'replicas', 'worker_count', 'max_instance_count')) };
    for (const x of all) told.add(idOf(x));
  }
  for (const w of k8s.filter((o) => WORKLOADS.has(o.kind))) {
    const s = serviceBy([w.name, serviceOf(k8s, w)?.name, ...(w.containers ?? []).map((c) => imageName(c.image))].filter((x): x is string => Boolean(x)));
    const c = w.containers?.[0];
    if (s) s.attrs = { ...s.attrs, deploy: 'k8s', cloud: `Kubernetes ${w.kind}`, ...sizeOf('k8s', c?.memory, c?.cpu, w.replicas), manifest: `${w.kind} ${w.name} (${w.repo}:${w.file})` };
  }
  return map;
}

export type Cloud = 'aws' | 'gcp' | 'azure';
/** The clouds Laru has an emulator of, and the SDKs that reach them, by the names their registries give them in any language. */
export const CLOUD_SDK: Record<Cloud, RegExp> = {
  // npm, Maven, PyPI, Go, NuGet, RubyGems, Packagist, crates.io
  aws: /^(@aws-sdk\/|aws-sdk($|[-_/])|software\.amazon\.awssdk:|com\.amazonaws:aws-java-sdk|io\.awspring\.cloud:|(aio)?boto(3|core)|github\.com\/aws\/aws-sdk-go|awssdk\.|aws\/aws-sdk-php|rusoto_|aws-config$)/i,
  gcp: /^(@google-cloud\/(pubsub|firestore)|firebase-admin|com\.google\.cloud:(google-cloud-(pubsub|firestore)|spring-cloud-gcp-(starter-)?(pubsub|data-firestore))|google-cloud-(pubsub|firestore)|cloud\.google\.com\/go\/(pubsub|firestore)|google\.cloud\.(pubsub|firestore)|google\/cloud-(pubsub|firestore)|gcloud-sdk$)/i,
  azure: /^(@azure\/(storage-(blob|queue)|data-tables)|com\.azure:azure-(storage-(blob|queue)|data-tables)|azure-storage-(blob|queue)|azure-data-tables|github\.com\/azure\/azure-sdk-for-go\/sdk\/(storage\/(azblob|azqueue)|data\/aztables)|azure\.(storage\.(blobs|queues)|data\.tables)|microsoft\/azure-storage-(blob|queue)|azure_storage_(blobs|queues)|azure_data_tables)/i,
};
/** The managed services each emulator stands for, as a library names them and as a Terraform type does (its provider left out). */
const EMULATED: Array<[Cloud, string, RegExp, RegExp]> = [
  ['aws', 'S3', /s3/i, /^s3_bucket/], ['aws', 'SQS', /sqs/i, /^sqs_queue/], ['aws', 'SNS', /sns/i, /^sns_topic/], ['aws', 'DynamoDB', /dynamo/i, /^dynamodb_table/],
  ['aws', 'Kinesis', /kinesis/i, /^kinesis_stream$/], ['aws', 'Secrets Manager', /secrets-?manager/i, /^secretsmanager_secret/],
  ['gcp', 'Pub/Sub', /pubsub/i, /^pubsub_/], ['gcp', 'Firestore', /firestore|firebase/i, /^firestore_/],
  // Azurite is storage only: a Service Bus queue is not a Queue Storage one
  ['azure', 'Blob Storage', /blob/i, /^storage_(account|container|blob)$/], ['azure', 'Queue Storage', /queue/i, /^storage_queue$/], ['azure', 'Table Storage', /tables/i, /^storage_table$/],
];
const TF_CLOUD: Record<string, Cloud> = { aws: 'aws', google: 'gcp', azurerm: 'azure' };
/** An SDK of every service in one library (boto3, the gem and npm package `aws-sdk`, PHP's, Go's v1): it names none of them. */
const WHOLE_SDK = /^((aio)?boto3|botocore|aws-sdk|aws\/aws-sdk-php|github\.com\/aws\/aws-sdk-go(-v2)?|com\.amazonaws:aws-java-sdk)$/i;

/**
 * The clouds whose managed services the application uses, that an env can emulate: which of them (S3, SQS, Pub/Sub…),
 * from the SDKs its services depend on and the resources its Terraform declares, and which services use each (map ids).
 * `repo`: only that project's services and Terraform.
 */
export function cloudNeeds(g: Graph | null, tf: Terraform, repo?: string): Array<{ cloud: Cloud; managed: string[]; services: string[] }> {
  const out = new Map<Cloud, { cloud: Cloud; managed: Set<string>; services: Set<string>; whole?: boolean }>();
  const need = (c: Cloud) => out.get(c) ?? out.set(c, { cloud: c, managed: new Set(), services: new Set() }).get(c)!;
  for (const s of g?.ofType('service') ?? []) {
    if (repo && s.repo !== repo) continue;
    for (const f of g!.outOf(s.id)) {
      const lib = f.p === 'depends-on' ? g!.nodes.get(f.o)?.name ?? '' : '';
      for (const c of Object.keys(CLOUD_SDK) as Cloud[]) {
        if (!CLOUD_SDK[c].test(lib)) continue;
        const named = EMULATED.filter(([x, , re]) => x === c && re.test(lib.replace(/^[^:]*:/, '')));
        need(c).services.add(s.id);
        for (const [, m] of named) need(c).managed.add(m);
        if (WHOLE_SDK.test(lib)) need(c).whole = true;
      }
    }
  }
  for (const r of tf.resources) {
    const c = TF_CLOUD[providerOf(r.type)];
    if (!c || (repo && r.repo !== repo)) continue;
    for (const [x, m, , re] of EMULATED) if (x === c && re.test(r.type.slice(r.type.indexOf('_') + 1))) need(c).managed.add(m);
  }
  // a service that uses a cloud's SDK for none of what its emulator stands for, and nothing in the Terraform: not a need;
  // a whole SDK may use any of them
  return [...out.values()].filter((n) => n.managed.size || n.whole).map((n) => ({ cloud: n.cloud, managed: n.managed.size ? [...n.managed].sort() : ['the AWS SDK'], services: [...n.services].sort() }));
}
