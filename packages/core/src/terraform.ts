/**
 * What the checkouts' Terraform declares, read as text and never evaluated: each resource with its file, its literal
 * attributes and the resources it names. The deployment diagram of the infrastructure is drawn from it, so it says
 * what the code deploys, not what someone remembered to draw.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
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
export interface Terraform { resources: TfResource[]; regions: Record<string, string> }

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
  const out: Terraform = { resources: [], regions: {} };
  for (const [repo, root] of Object.entries(ws.checkouts ?? {})) {
    const walk = (dir: string, depth: number) => {
      if (depth > 8) return;
      for (const n of readdirSync(dir)) {
        if (/^(node_modules|target|build|dist|\.git|\.terraform)$/.test(n)) continue;
        const f = join(dir, n), st = statSync(f);
        if (st.isDirectory()) walk(f, depth + 1);
        else if (n.endsWith('.tf') && st.size < 2_000_000) {
          const t = parseTerraform(readFileSync(f, 'utf8'), repo, relative(root, f).split('\\').join('/'));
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
