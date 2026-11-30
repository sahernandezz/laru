/**
 * What the checkouts' Terraform declares, read as text and never evaluated: each resource with its file, its literal
 * attributes and the resources it names. The deployment diagram of the infrastructure is drawn from it, so it says
 * what the code deploys, not what someone remembered to draw.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Graph } from './graph.ts';
import type { MapNode } from './model.ts';
import type { Workspace } from './workspace.ts';

export interface TfResource {
  repo: string;
  /** the file, from the root of its checkout */
  file: string;
  /** `aws_db_instance` */
  type: string;
  /** its label: `orders` in `resource "aws_db_instance" "orders"` */
  name: string;
  /** its attributes written as a plain string or number: `engine = "postgres"` */
  attrs: Record<string, string>;
  /** the resources its body names, as `type.name` */
  refs: string[];
}
/** `files`: every .tf read, as `repo:file` (a root that only calls modules declares no resource of its own) */
export interface Terraform { resources: TfResource[]; regions: Record<string, string>; files?: string[] }

/** The body of the block whose `{` is at `open`, skipping strings and heredocs; `null` when it never closes. */
function bodyAt(text: string, open: number): string | null {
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

/** Comments out, strings kept: whole-line `#` and `//`, and `/* … *\/` blocks. */
const uncomment = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(#|\/\/).*$/gm, '');

/** The resources and the providers' regions of one .tf file. */
export function parseTerraform(text: string, repo = '', file = ''): Terraform {
  const src = uncomment(text), resources: TfResource[] = [], regions: Record<string, string> = {};
  for (const m of src.matchAll(/^[ \t]*(resource|provider)\s+"([^"]+)"(?:\s+"([^"]+)")?\s*\{/gm)) {
    const body = bodyAt(src, m.index + m[0].length - 1);
    if (body === null) continue;
    // only the block's own attributes, not those of the blocks inside it
    const top = body.replace(/\{[^{}]*\}/g, '{}').replace(/\{[^{}]*\}/g, '{}');
    const attrs = Object.fromEntries([...top.matchAll(/^\s*([\w-]+)\s*=\s*(?:"([^"$]*)"|(-?\d+(?:\.\d+)?|true|false))\s*$/gm)].map((a) => [a[1], a[2] ?? a[3]]));
    if (m[1] === 'provider') { if (attrs.region ?? attrs.location) regions[m[2]] = attrs.region ?? attrs.location; continue; }
    if (!m[3]) continue;
    const refs = [...new Set([...body.matchAll(/(?<![\w.])([a-z][a-z0-9]*_[a-z0-9_]+)\.([A-Za-z_][\w-]*)/g)].map((r) => `${r[1]}.${r[2]}`))].filter((r) => r !== `${m[2]}.${m[3]}`);
    resources.push({ repo, file, type: m[2], name: m[3], attrs, refs });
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
  aws_sqs_queue: ['queue', 'SQS'], aws_sns_topic: ['queue', 'SNS'], aws_msk_cluster: ['queue', 'MSK (Kafka)'], aws_mq_broker: ['queue', 'Amazon MQ'], aws_kinesis_stream: ['queue', 'Kinesis'],
  aws_lb: ['edge', 'Load balancer'], aws_alb: ['edge', 'Load balancer'], aws_api_gateway_rest_api: ['edge', 'API Gateway'], aws_apigatewayv2_api: ['edge', 'API Gateway'], aws_cloudfront_distribution: ['edge', 'CloudFront'],
  aws_ecs_cluster: ['cluster', 'ECS'], aws_eks_cluster: ['cluster', 'EKS'], aws_vpc: ['network', 'VPC'],
  google_compute_instance: ['compute', 'Compute Engine'], google_cloud_run_service: ['compute', 'Cloud Run'], google_cloud_run_v2_service: ['compute', 'Cloud Run'],
  google_cloudfunctions_function: ['compute', 'Cloud Functions'], google_cloudfunctions2_function: ['compute', 'Cloud Functions'], google_container_node_pool: ['compute', 'GKE node pool'],
  google_sql_database_instance: ['store', 'Cloud SQL'], google_storage_bucket: ['store', 'Cloud Storage'], google_redis_instance: ['store', 'Memorystore'], google_bigquery_dataset: ['store', 'BigQuery'],
  google_firestore_database: ['store', 'Firestore'],
  google_pubsub_topic: ['queue', 'Pub/Sub'], google_container_cluster: ['cluster', 'GKE'], google_compute_network: ['network', 'VPC'],
  azurerm_linux_web_app: ['compute', 'App Service'], azurerm_windows_web_app: ['compute', 'App Service'], azurerm_app_service: ['compute', 'App Service'], azurerm_container_app: ['compute', 'Container Apps'],
  azurerm_linux_function_app: ['compute', 'Functions'], azurerm_function_app: ['compute', 'Functions'], azurerm_linux_virtual_machine: ['compute', 'Virtual machine'],
  azurerm_postgresql_flexible_server: ['store', 'PostgreSQL'], azurerm_mysql_flexible_server: ['store', 'MySQL'], azurerm_mssql_server: ['store', 'SQL Server'], azurerm_cosmosdb_account: ['store', 'Cosmos DB'],
  azurerm_storage_account: ['store', 'Storage'], azurerm_redis_cache: ['store', 'Redis'], azurerm_servicebus_namespace: ['queue', 'Service Bus'], azurerm_eventhub_namespace: ['queue', 'Event Hubs'],
  azurerm_application_gateway: ['edge', 'Application Gateway'], azurerm_api_management: ['edge', 'API Management'], azurerm_kubernetes_cluster: ['cluster', 'AKS'], azurerm_virtual_network: ['network', 'VNet'],
  kubernetes_deployment: ['compute', 'Deployment'], kubernetes_deployment_v1: ['compute', 'Deployment'], kubernetes_stateful_set: ['compute', 'StatefulSet'], helm_release: ['compute', 'Helm release'],
};

/** The cloud a resource type belongs to, as its provider is named. */
export const providerOf = (type: string) => type.split('_')[0];
export const PROVIDER_LABEL: Record<string, string> = { aws: 'AWS', google: 'Google Cloud', azurerm: 'Azure', kubernetes: 'Kubernetes', helm: 'Kubernetes' };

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
    aws_sqs_queue: /elasticmq|localstack|sqs/, aws_sns_topic: /localstack|sns/, aws_msk_cluster: /kafka|redpanda/, aws_mq_broker: /rabbitmq|activemq|artemis/, aws_kinesis_stream: /kinesis|localstack/,
    google_pubsub_topic: /pubsub|google-cloud-cli/, azurerm_servicebus_namespace: /servicebus/, azurerm_eventhub_namespace: /eventhub|kafka/,
  };
  return by[r.type];
}

/**
 * The map's stores that are a managed store of the Terraform, which then says its cloud, its engine and where it is
 * declared: by name (the store's own, or the resource's label), else the only store whose image stands for it locally,
 * when that image stands for no other resource. The ones that match nothing stay in the deployment diagram only.
 */
export function managedStores(nodes: MapNode[], tf: Terraform): Array<[MapNode, TfResource]> {
  const stores = nodes.filter((n) => n.type === 'datastore'), managed = tf.resources.filter((r) => standsFor(r));
  const nameOf = (r: TfResource) => [r.attrs.name, r.attrs.identifier, r.attrs.cluster_identifier, r.attrs.replication_group_id, r.attrs.cluster_id, r.attrs.bucket, r.name].filter(Boolean);
  const local = (n: MapNode, r: TfResource) => standsFor(r)!.test(String(n.attrs?.image ?? '').toLowerCase());
  const out: Array<[MapNode, TfResource]> = [];
  for (const n of stores) {
    // a name alone does not make a postgres an S3 bucket: a store with an image takes a resource that image stands for
    const named = managed.find((r) => nameOf(r).includes(n.name) && (!n.attrs?.image || local(n, r)));
    const alike = managed.filter((r) => local(n, r));
    const r = named ?? (alike.length === 1 && stores.filter((x) => local(x, alike[0])).length === 1 ? alike[0] : undefined);
    if (r) out.push([n, r]);
  }
  return out;
}

/** The map's stores with the cloud store the Terraform deploys for each (`cloud: AWS RDS`, `engine`, `terraform: repo:file`). */
export function withManagedStores<M extends { nodes: MapNode[] }>(map: M, tf: Terraform): M {
  for (const [n, r] of managedStores(map.nodes, tf)) {
    n.attrs = { ...n.attrs, cloud: `${PROVIDER_LABEL[providerOf(r.type)] ?? providerOf(r.type)} ${TF_KINDS[r.type]?.[1] ?? r.type}`, ...(r.attrs.engine ?? r.attrs.database_version ? { engine: r.attrs.engine ?? r.attrs.database_version } : {}), terraform: `${r.type}.${r.name} (${r.repo}:${r.file})` };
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
