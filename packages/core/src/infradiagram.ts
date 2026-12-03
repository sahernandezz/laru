/**
 * The infrastructure the checkouts declare, drawn as what it is: the cloud its code deploys to (AWS, Azure, Google
 * Cloud, or several), a Kubernetes, or the machines and containers of an on-premise one. Each cloud with its own
 * frames (region, network, subnets, cluster) and services; an arrow is who reaches whom, worked out from what its
 * code joins: listeners, integrations, event sources, subscriptions, permissions, security groups and references.
 */
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { emptyModel, type DiagramModel, type DiagramNode } from '@laru/diagrams';
import { parse } from 'yaml';
import { IMAGE_KINDS, targetsIn } from './build.ts';
import type { Graph } from './graph.ts';
import { composeFilesIn } from './iac.ts';
import { iacOf, parts, type Iac, type IacTool, type Res } from './iacread.ts';
import { k8sOf, WORKLOADS, type K8sObject } from './k8s.ts';
import type { Workspace } from './workspace.ts';

export type InfraMode = 'aws' | 'azure' | 'gcp' | 'multi' | 'kubernetes' | 'onprem' | 'none';
type Cloud = 'aws' | 'azure' | 'gcp';
/** `id`: `cloud`, `k8s` or `compose:<repo>:<file>`; what the diagram can be drawn from. */
export interface InfraSource { id: string; label: string; mode: InfraMode; files: number }
export interface InfraDiagram { mode: InfraMode; shown: string; sources: InfraSource[]; title: string; model: DiagramModel | null }

type Role = 'dns' | 'cdn' | 'guard' | 'edge' | 'compute' | 'queue' | 'store' | 'aux' | 'net';
/** How far in from the outside each role is: an arrow with no better reason goes inwards. */
const DEPTH: Record<Role, number> = { dns: 0, guard: 1, cdn: 2, edge: 3, compute: 4, queue: 5, store: 6, aux: 7, net: 8 };
/** What is drawn, by its type in Terraform's words: its icon and its role. `aux` is drawn only when something uses it. */
const KIND: Record<string, [string, Role]> = {
  aws_route53_zone: ['aws:route53', 'dns'], aws_route53_record: ['aws:route53', 'dns'], aws_cloudfront_distribution: ['aws:cloudfront', 'cdn'], aws_wafv2_web_acl: ['aws:waf', 'guard'], aws_cognito_user_pool: ['aws:cognito', 'aux'],
  aws_lb: ['aws:alb', 'edge'], aws_alb: ['aws:alb', 'edge'], aws_elb: ['aws:alb', 'edge'], aws_api_gateway_rest_api: ['aws:apigateway', 'edge'], aws_apigatewayv2_api: ['aws:apigateway', 'edge'], aws_appsync_graphql_api: ['aws:appsync', 'edge'], aws_globalaccelerator_accelerator: ['aws:cloudfront', 'cdn'],
  aws_instance: ['aws:ec2', 'compute'], aws_autoscaling_group: ['aws:asg', 'compute'], aws_ecs_service: ['aws:ecs', 'compute'], aws_lambda_function: ['aws:lambda', 'compute'], aws_eks_node_group: ['aws:ec2', 'compute'], aws_eks_fargate_profile: ['aws:fargate', 'compute'], aws_apprunner_service: ['aws:apprunner', 'compute'], aws_elastic_beanstalk_environment: ['aws:beanstalk', 'compute'], aws_batch_compute_environment: ['aws:batch', 'compute'], aws_sfn_state_machine: ['aws:stepfunctions', 'compute'], aws_glue_job: ['aws:glue', 'compute'], aws_codepipeline: ['aws:codepipeline', 'aux'],
  aws_db_instance: ['aws:rds', 'store'], aws_rds_cluster: ['aws:aurora', 'store'], aws_dynamodb_table: ['aws:dynamodb', 'store'], aws_s3_bucket: ['aws:s3', 'store'], aws_elasticache_cluster: ['aws:elasticache', 'store'], aws_elasticache_replication_group: ['aws:elasticache', 'store'], aws_elasticache_serverless_cache: ['aws:elasticache', 'store'], aws_memorydb_cluster: ['aws:memorydb', 'store'], aws_docdb_cluster: ['aws:documentdb', 'store'], aws_neptune_cluster: ['aws:neptune', 'store'], aws_redshift_cluster: ['aws:redshift', 'store'], aws_opensearch_domain: ['aws:opensearch', 'store'], aws_elasticsearch_domain: ['aws:opensearch', 'store'], aws_efs_file_system: ['aws:efs', 'store'], aws_timestreamwrite_database: ['aws:timestream', 'store'],
  aws_sqs_queue: ['aws:sqs', 'queue'], aws_sns_topic: ['aws:sns', 'queue'], aws_cloudwatch_event_bus: ['aws:eventbridge', 'queue'], aws_cloudwatch_event_rule: ['aws:eventbridge', 'queue'], aws_scheduler_schedule: ['aws:scheduler', 'queue'], aws_msk_cluster: ['aws:msk', 'queue'], aws_msk_serverless_cluster: ['aws:msk', 'queue'], aws_mq_broker: ['aws:mq', 'queue'], aws_kinesis_stream: ['aws:kinesis', 'queue'], aws_kinesis_firehose_delivery_stream: ['aws:kinesis', 'queue'],
  aws_secretsmanager_secret: ['aws:secretsmanager', 'aux'], aws_ssm_parameter: ['aws:ssm', 'aux'], aws_kms_key: ['aws:kms', 'aux'], aws_ecr_repository: ['aws:ecr', 'aux'], aws_nat_gateway: ['aws:nat', 'net'], aws_ses_domain_identity: ['aws:ses', 'aux'], aws_vpn_gateway: ['aws:vpn', 'net'], aws_ec2_transit_gateway: ['aws:tgw', 'net'],

  azurerm_dns_zone: ['azure:dns', 'dns'], azurerm_cdn_frontdoor_profile: ['azure:frontdoor', 'cdn'], azurerm_frontdoor: ['azure:frontdoor', 'cdn'], azurerm_cdn_profile: ['azure:frontdoor', 'cdn'], azurerm_application_gateway: ['azure:appgw', 'edge'], azurerm_lb: ['azure:lb', 'edge'], azurerm_api_management: ['azure:apim', 'edge'], azurerm_firewall: ['azure:firewall', 'guard'], azurerm_traffic_manager_profile: ['azure:dns', 'dns'],
  azurerm_linux_web_app: ['azure:appservice', 'compute'], azurerm_windows_web_app: ['azure:appservice', 'compute'], azurerm_app_service: ['azure:appservice', 'compute'], azurerm_static_web_app: ['azure:staticweb', 'compute'], azurerm_static_site: ['azure:staticweb', 'compute'], azurerm_linux_function_app: ['azure:functions', 'compute'], azurerm_windows_function_app: ['azure:functions', 'compute'], azurerm_function_app: ['azure:functions', 'compute'], azurerm_container_app: ['azure:containerapps', 'compute'], azurerm_container_group: ['azure:aci', 'compute'], azurerm_linux_virtual_machine: ['azure:vm', 'compute'], azurerm_windows_virtual_machine: ['azure:vm', 'compute'], azurerm_linux_virtual_machine_scale_set: ['azure:vmss', 'compute'], azurerm_kubernetes_cluster_node_pool: ['azure:vmss', 'compute'], azurerm_logic_app_workflow: ['azure:logicapps', 'compute'],
  azurerm_postgresql_flexible_server: ['azure:postgresql', 'store'], azurerm_postgresql_server: ['azure:postgresql', 'store'], azurerm_mysql_flexible_server: ['azure:mysql', 'store'], azurerm_mssql_server: ['azure:sql', 'store'], azurerm_cosmosdb_account: ['azure:cosmos', 'store'], azurerm_redis_cache: ['azure:redis', 'store'], azurerm_storage_account: ['azure:storage', 'store'], azurerm_search_service: ['azure:search', 'store'], azurerm_synapse_workspace: ['azure:synapse', 'store'],
  azurerm_servicebus_namespace: ['azure:servicebus', 'queue'], azurerm_eventhub_namespace: ['azure:eventhub', 'queue'], azurerm_eventgrid_topic: ['azure:eventgrid', 'queue'], azurerm_signalr_service: ['azure:signalr', 'queue'],
  azurerm_key_vault: ['azure:keyvault', 'aux'], azurerm_container_registry: ['azure:acr', 'aux'], azurerm_application_insights: ['azure:appinsights', 'aux'], azurerm_cognitive_account: ['azure:openai', 'aux'], azurerm_private_endpoint: ['azure:privatelink', 'net'], azurerm_nat_gateway: ['azure:nat', 'net'], azurerm_bastion_host: ['azure:vm', 'net'],

  google_dns_managed_zone: ['gcp:dns', 'dns'], google_compute_global_forwarding_rule: ['gcp:lb', 'edge'], google_compute_forwarding_rule: ['gcp:lb', 'edge'], google_compute_security_policy: ['gcp:armor', 'guard'], google_api_gateway_gateway: ['gcp:apigateway', 'edge'],
  google_compute_instance: ['gcp:compute', 'compute'], google_compute_instance_group_manager: ['gcp:mig', 'compute'], google_compute_region_instance_group_manager: ['gcp:mig', 'compute'], google_cloud_run_service: ['gcp:run', 'compute'], google_cloud_run_v2_service: ['gcp:run', 'compute'], google_cloud_run_v2_job: ['gcp:run', 'compute'], google_cloudfunctions_function: ['gcp:functions', 'compute'], google_cloudfunctions2_function: ['gcp:functions', 'compute'], google_container_node_pool: ['gcp:compute', 'compute'], google_app_engine_application: ['gcp:appengine', 'compute'], google_workflows_workflow: ['gcp:workflows', 'compute'], google_dataflow_job: ['gcp:dataflow', 'compute'],
  google_sql_database_instance: ['gcp:sql', 'store'], google_alloydb_cluster: ['gcp:alloydb', 'store'], google_spanner_instance: ['gcp:spanner', 'store'], google_firestore_database: ['gcp:firestore', 'store'], google_bigtable_instance: ['gcp:bigtable', 'store'], google_redis_instance: ['gcp:memorystore', 'store'], google_storage_bucket: ['gcp:storage', 'store'], google_bigquery_dataset: ['gcp:bigquery', 'store'], google_filestore_instance: ['gcp:filestore', 'store'],
  google_pubsub_topic: ['gcp:pubsub', 'queue'], google_cloud_tasks_queue: ['gcp:tasks', 'queue'], google_cloud_scheduler_job: ['gcp:scheduler', 'queue'], google_eventarc_trigger: ['gcp:eventarc', 'queue'],
  google_secret_manager_secret: ['gcp:secret', 'aux'], google_kms_crypto_key: ['gcp:kms', 'aux'], google_artifact_registry_repository: ['gcp:artifact', 'aux'], google_vpc_access_connector: ['gcp:connector', 'net'], google_compute_router_nat: ['gcp:nat', 'net'],
};
const CLUSTER: Record<string, string> = { aws_ecs_cluster: 'aws-cluster', aws_eks_cluster: 'aws-cluster', azurerm_kubernetes_cluster: 'azure-cluster', azurerm_container_app_environment: 'azure-cluster', google_container_cluster: 'gcp-cluster' };
const NETWORK = new Set(['aws_vpc', 'azurerm_virtual_network', 'google_compute_network']), SUBNET = new Set(['aws_subnet', 'azurerm_subnet', 'google_compute_subnetwork']), DATA = /^data\./;
const cloudOf = (type: string): Cloud | undefined => ({ aws: 'aws', azurerm: 'azure', google: 'gcp' } as Record<string, Cloud>)[type.replace(DATA, '').split('_')[0]];
export const CLOUD_NAME: Record<Cloud, string> = { aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud' };
/** What only joins two pieces: never followed as one of the things a piece is made of. */
const JOINT = /^aws_(lb_(listener|listener_rule|target_group|target_group_attachment)|alb_(listener|target_group|target_group_attachment)|apigatewayv2_(integration|route)|api_gateway_(integration|method|resource)|lambda_permission|wafv2_web_acl_association|autoscaling_attachment|cloudfront_vpc_origin)$|^azurerm_(cdn_frontdoor_(endpoint|origin|origin_group|route)|network_interface_(application_gateway_)?backend_address_pool_association|api_management_(api|backend))$|^google_(compute_(url_map|backend_service|backend_bucket|region_backend_service|target_https?_proxy|region_target_https?_proxy|region_url_map|region_network_endpoint_group|network_endpoint_group)|cloud_run_service_iam_\w+|cloud_run_v2_service_iam_\w+)$/;
/** What brings an event from one piece to another: which of its ends says from where, and which to where. */
const EVENT: Record<string, { from: RegExp; to: RegExp; es: string; en: string }> = {
  aws_lambda_event_source_mapping: { from: /event_source|self_managed/, to: /function_name/, es: 'dispara', en: 'triggers' }, aws_sns_topic_subscription: { from: /topic/i, to: /endpoint/i, es: 'entrega', en: 'delivers' }, aws_s3_bucket_notification: { from: /^bucket$/, to: /lambda_function|queue|topic/, es: 'avisa', en: 'notifies' }, aws_cloudwatch_event_target: { from: /^rule$/, to: /^arn$/, es: 'dispara', en: 'triggers' },
  google_pubsub_subscription: { from: /^topic$/, to: /push_config|bigquery_config|cloud_storage_config/, es: 'entrega', en: 'delivers' }, azurerm_eventgrid_event_subscription: { from: /scope/, to: /endpoint/, es: 'entrega', en: 'delivers' }, azurerm_servicebus_subscription: { from: /topic_id/, to: /forward/, es: 'entrega', en: 'delivers' },
};
const SECURITY = /security_group|network_security_group|firewall|route|internet_gateway|eip$|_iam_|policy|log_group|alarm|certificate|_key_pair|random_|null_|time_/;

const safe = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '_');
const PORTS: Array<[RegExp, string]> = [[/postgres|cockroach/, '5432'], [/mysql|maria/, '3306'], [/redis|valkey/, '6379'], [/memcached/, '11211'], [/sqlserver|mssql/, '1433'], [/oracle/, '1521'], [/mongo|docdb/, '27017']];

const ENV_FOLDER = /(^|[/_-])(?:dev(?:elopment)?|stag(?:e|ing)|pre(?:prod)?|prod(?:uction)?|prd|qa|uat|tests?|sandbox|live)(?=[/_-]|$)/gi;
/** What a resource is whatever environment's folder declares it: `envs/dev` and `envs/prod` say the same one. */
const twin = (r: Res) => `${r.repo}:${r.file.slice(0, r.file.lastIndexOf('/') + 1).replace(ENV_FOLDER, '$1*')}${r.type}.${r.name}`;

/** A cloud's pieces, frames and arrows, added to a model. */
function drawCloud(m: DiagramModel, cloud: Cloud, iac: Iac, g: Graph | null, es: boolean): void {
  const T = (a: string, b: string) => (es ? a : b);
  const mine = iac.res.filter((r) => cloudOf(r.type) === cloud), by = new Map(iac.res.map((r) => [r.key, r]));
  const refs = (r: Res) => [...new Set(Object.values(r.links).flat())].flatMap((k) => by.get(k) ?? []);
  const users = new Map<string, Res[]>();
  for (const r of iac.res) for (const x of refs(r)) (users.get(x.key) ?? users.set(x.key, []).get(x.key)!).push(r);
  const role = (r?: Res) => (r ? KIND[r.type]?.[1] : undefined);
  // one resource however many environments' folders declare it: production's, else the first
  const seenAs = new Map<string, Res>();
  const nameOf = (r: Res) => r.attrs['tags.Name'] ?? r.attrs.name ?? r.attrs.function_name ?? r.attrs.bucket ?? r.attrs.identifier ?? r.attrs.cluster_identifier ?? r.attrs.replication_group_id ?? r.attrs.cluster_id ?? r.attrs.domain_name ?? r.attrs.service_name ?? r.attrs.broker_name ?? /Name\s*=\s*"([^"$]+)"/.exec(r.body)?.[1] ?? r.name;
  for (const r of mine) { const k = twin(r), o = seenAs.get(k); if (!o || (!/prod/i.test(o.file) && /prod/i.test(r.file))) seenAs.set(k, r); }
  const kept = new Set(seenAs.values()), one = (r: Res) => seenAs.get(twin(r)) ?? r;
  /** What a piece is made of: what it names, through what is not drawn (a launch template, a subnet group, a task). */
  const reach = (r: Res, want: (x: Res) => boolean, skip: (x: Res) => boolean = () => false, depth = 4): Res[] => {
    const found: Res[] = [], seen = new Set([r.key]);
    const go = (x: Res, d: number) => { for (const y of refs(x)) { if (seen.has(y.key) || skip(y)) continue; seen.add(y.key); if (want(y)) { found.push(one(y)); continue; } if (d > 0 && !role(y) && !NETWORK.has(y.type) && !CLUSTER[y.type]) go(y, d - 1); } };
    go(r, depth);
    return [...new Set(found)];
  };
  const noIam = (x: Res) => /_iam_/.test(x.type), drawn = [...kept].filter((r) => role(r));

  /* frames: the cloud, its region, networks, subnets by what they are for, clusters */
  const group = (id: string, name: string, style: string, parent?: string, facts?: Array<[string, string]>) => { if (!m.nodes.some((n) => n.id === id)) m.nodes.push({ id, shape: 'group', name, icon: `group:${style}`, ...(parent ? { parent } : {}), ...(facts?.length ? { facts } : {}) }); return id; };
  const region = cloud === 'aws' ? iac.regions.aws : cloud === 'gcp' ? iac.regions.google ?? mine.map((r) => r.attrs.region).find(Boolean) : mine.map((r) => (r.type === 'azurerm_resource_group' ? r.attrs.location : undefined)).find(Boolean) ?? mine.map((r) => r.attrs.location).find((x) => x && !/resourceGroup/.test(x));
  const root = group(safe(`cloud_${cloud}`), CLOUD_NAME[cloud], cloud), home = cloud === 'azure' ? root : group(safe(`region_${cloud}`), region ? `${T('Región', 'Region')} ${region}` : T('Región', 'Region'), cloud === 'aws' ? 'aws-region' : 'gcp-project', root);
  if (cloud === 'azure' && region) m.nodes.find((n) => n.id === root)!.name = `Azure · ${region}`;
  const netStyle = { aws: 'aws-vpc', azure: 'azure-vnet', gcp: 'gcp-vpc' }[cloud], netWord = cloud === 'azure' ? 'VNet' : 'VPC';
  const resourceGroup = (r: Res): string => {
    const x = cloud === 'azure' ? reach(r, (y) => y.type.replace(DATA, '') === 'azurerm_resource_group')[0] : undefined;
    return x ? group(safe(`rg_${x.key}`), x.attrs.name ?? x.name, 'azure-group', root) : home;
  };
  const network = (n: Res): string => group(safe(`net_${n.key}`), `${netWord} ${nameOf(n) === n.name && /^(this|main|vpc|vnet|network|default)$/i.test(n.name) ? n.attrs.cidr_block ?? n.attrs.cidr ?? n.name : nameOf(n)}`, netStyle, resourceGroup(n), [...(n.attrs.cidr_block ?? n.attrs.cidr ? [['cidr', n.attrs.cidr_block ?? n.attrs.cidr] as [string, string]] : []), ['file', `${n.repo}:${n.file}:${n.line}`]]);
  const netOf = (r: Res): Res | undefined => reach(r, (x) => NETWORK.has(x.type.replace(DATA, '')))[0];
  /** What a subnet is for: reached from outside, for data, or the rest. */
  const tierOf = (s: Res): 'public' | 'data' | 'private' => {
    const words = `${s.name} ${nameOf(s)}`;
    if (s.attrs.map_public_ip_on_launch === 'true' || /p[uú]blic|dmz|frontend|gateway|appgw/i.test(words)) return 'public';
    if (/data|db|database|isolated|intra|persist/i.test(words)) return 'data';
    const routed = (users.get(s.key) ?? []).some((a) => /route_table_association/.test(a.type) && refs(a).some((t) => refs(t).some((x) => /internet_gateway/.test(x.type)) || (users.get(t.key) ?? []).some((rt) => rt.type === 'aws_route' && refs(rt).some((x) => /internet_gateway/.test(x.type)))));
    return routed ? 'public' : 'private';
  };
  const TIER = { public: T('Subred pública', 'Public subnet'), private: T('Subred privada', 'Private subnet'), data: T('Subred de datos', 'Data subnet') }, TIERS = { public: T('Subredes públicas', 'Public subnets'), private: T('Subredes privadas', 'Private subnets'), data: T('Subredes de datos', 'Data subnets') };
  const subnetFrame = (s: Res): string => {
    const net = netOf(s), at = net ? network(net) : home;
    if (cloud !== 'aws') return group(safe(`sub_${s.key}`), `${T('Subred', 'Subnet')} ${s.attrs.name ?? s.name}`, cloud === 'azure' ? 'azure-subnet' : 'gcp-subnet', at, s.attrs.ip_cidr_range ? [['cidr', s.attrs.ip_cidr_range]] : []);
    const tier = tierOf(s), alike = mine.filter((x) => SUBNET.has(x.type) && kept.has(x) && netOf(x) === net && tierOf(x) === tier), many = alike.length > 1 || /\bcount\s*=|\bfor_each\s*=/.test(s.body);
    return group(safe(`tier_${net?.key ?? 'default'}_${tier}`), (many ? TIERS : TIER)[tier], tier === 'public' ? 'aws-public' : 'aws-private', at, alike.flatMap((x): Array<[string, string]> => (x.attrs.cidr_block ? [['cidr', `${x.attrs.cidr_block}${x.attrs.availability_zone ? ` · ${x.attrs.availability_zone}` : ''}`]] : [])));
  };
  // a network from the registry's module says its subnets in its arguments
  const moduleTier = (net: Res, text: string): string | undefined => {
    if (!/^module/.test(net.key.split(/[:/]/).at(-1) ?? '') && !net.body.includes('_subnets')) return undefined;
    const tier = /public_subnets/.test(text) ? 'public' : /database_subnet|elasticache_subnet|intra_subnets/.test(text) ? 'data' : /private_subnets|subnet_ids|subnets/.test(text) ? 'private' : undefined;
    return tier && group(safe(`tier_${net.key}_${tier}`), TIERS[tier], tier === 'public' ? 'aws-public' : 'aws-private', network(net));
  };
  const placing = new Map<string, string>();
  const placeOf = (r: Res): string => {
    const known = placing.get(r.key);
    if (known) return known;
    placing.set(r.key, home);
    const at = ((): string => {
      const k = role(r);
      if (cloud === 'aws' && (k === 'dns' || k === 'cdn' || r.type === 'aws_wafv2_web_acl')) return root;
      if (cloud === 'azure' && (r.type.startsWith('azurerm_cdn_frontdoor') || r.type === 'azurerm_frontdoor')) return root;
      const cluster = CLUSTER[r.type] ? undefined : reach(r, (x) => Boolean(CLUSTER[x.type]), noIam)[0];
      if (cluster && k === 'compute') return clusterFrame(cluster);
      // what holds data or runs sits in the subnets it names, else in the network of its security groups
      if (k !== 'queue' || /msk|mq_broker/.test(r.type)) {
        if (!/s3_bucket|dynamodb|storage_bucket|bigquery|firestore|storage_account|cosmos|ecr|artifact|key_vault|secret/.test(r.type)) {
          const subs = reach(r, (x) => SUBNET.has(x.type), noIam);
          if (subs.length) return subnetFrame(subs.find((s) => tierOf(s) === 'public' && k === 'edge' && r.attrs.internal !== 'true') ?? subs[0]);
          const net = reach(r, (x) => NETWORK.has(x.type), noIam)[0];
          if (net) return moduleTier(net, r.body) ?? (cloud === 'gcp' && /sql|redis|alloydb/.test(r.type) ? network(net) : network(net));
        }
      }
      return resourceGroup(r);
    })();
    placing.set(r.key, at);
    return at;
  };
  const clusterFrame = (c: Res): string => {
    const id = safe(`cluster_${c.key}`);
    if (!m.nodes.some((n) => n.id === id)) {
      // a cluster with no subnets of its own is where what runs in it is
      const inside = cloud === 'aws' && c.type === 'aws_ecs_cluster' ? [...kept].find((x) => x.type === 'aws_ecs_service' && refs(x).includes(c)) : undefined;
      const subs = reach(c, (x) => SUBNET.has(x.type), noIam), own = subs.length ? subs : inside ? reach(inside, (x) => SUBNET.has(x.type), noIam) : [], net = reach(c, (x) => NETWORK.has(x.type), noIam)[0] ?? (inside && reach(inside, (x) => NETWORK.has(x.type), noIam)[0]);
      const at = own.length ? subnetFrame(own[0]) : net ? moduleTier(net, c.body + (inside?.body ?? '')) ?? network(net) : resourceGroup(c);
      const word = { aws_ecs_cluster: 'ECS', aws_eks_cluster: 'EKS', azurerm_kubernetes_cluster: 'AKS', azurerm_container_app_environment: 'Container Apps', google_container_cluster: 'GKE' }[c.type] ?? '';
      group(id, `${word} · ${nameOf(c)}`, CLUSTER[c.type], at, [['type', `${c.type}.${c.name}`], ...(c.attrs.version ?? c.attrs.kubernetes_version ? [['version', c.attrs.version ?? c.attrs.kubernetes_version] as [string, string]] : []), ['file', `${c.repo}:${c.file}:${c.line}`]]);
    }
    return id;
  };

  /* arrows */
  interface Wire { from: Res; to: Res; label?: string; dashed?: boolean }
  const wires = new Map<string, Wire>();
  const wire = (from: Res, to: Res, label?: string, dashed?: boolean) => {
    const a = one(from), b = one(to), k = `${a.key}>${b.key}`, o = wires.get(k);
    if (a === b || (!o && wires.has(`${b.key}>${a.key}`))) return;
    if (!o) wires.set(k, { from: a, to: b, ...(label ? { label } : {}), ...(dashed ? { dashed } : {}) });
    else { o.label ??= label; if (!dashed) delete o.dashed; }
  };
  const inward = (a: Res, b: Res, label?: string) => { const x = DEPTH[role(a)!], y = DEPTH[role(b)!]; if (x <= y) wire(a, b, label); else wire(b, a, label); };
  for (const r of mine) {
    const ev = EVENT[r.type];
    if (!ev) continue;
    const end = (re: RegExp) => Object.entries(r.links).filter(([k]) => re.test(k)).flatMap(([, ks]) => ks).flatMap((k) => { const x = by.get(k); return !x ? [] : role(x) ? [x] : reach(x, (y) => Boolean(role(y))); });
    for (const a of end(ev.from)) for (const b of end(ev.to)) wire(a, b, T(ev.es, ev.en));
  }
  // what joins two pieces: those on either side of it, through the joints that hang from one another
  const joints = mine.filter((r) => JOINT.test(r.type)), done = new Set<string>();
  for (const start of joints) {
    if (done.has(start.key)) continue;
    const ends = new Set<Res>(), todo = [start];
    done.add(start.key);
    while (todo.length) {
      const j = todo.pop()!;
      for (const x of [...refs(j), ...(users.get(j.key) ?? [])]) {
        if (JOINT.test(x.type)) { if (!done.has(x.key)) { done.add(x.key); todo.push(x); } } else if (role(x) && role(x) !== 'net' && kept.has(one(x))) ends.add(one(x)); else if ((users.get(j.key) ?? []).includes(x) && !role(x)) for (const y of users.get(x.key) ?? []) if (role(y) === 'compute') ends.add(one(y));
      }
    }
    const all = [...ends].filter((x) => role(x) !== 'guard'), low = Math.min(...all.map((x) => DEPTH[role(x)!])), port = joints.map((j) => j.attrs.port).find(Boolean);
    for (const a of all.filter((x) => DEPTH[role(x)!] === low)) {
      for (const b of all.filter((x) => DEPTH[role(x)!] > low)) wire(a, b, role(a) === 'edge' && port && /listener|target_group/.test(start.type) ? `:${port}` : undefined);
      for (const w of [...ends].filter((x) => role(x) === 'guard')) wire(w, a, T('protege', 'protects'));
    }
  }
  // what a piece names, through what is not drawn
  const through = (x: Res) => JOINT.test(x.type) || Boolean(EVENT[x.type]) || SUBNET.has(x.type) || NETWORK.has(x.type) || SECURITY.test(x.type);
  for (const r of drawn) for (const x of reach(r, (y) => Boolean(role(y)) && role(y) !== 'net', through)) if (kept.has(x)) {
    const engine = `${x.attrs.engine ?? ''} ${x.attrs.database_version ?? ''} ${x.type}`.toLowerCase(), port = role(x) === 'store' && role(r) === 'compute' ? PORTS.find(([re]) => re.test(engine))?.[1] : undefined;
    inward(r, x, role(r) === 'guard' || role(x) === 'guard' ? T('protege', 'protects') : port && `:${port}`);
  }
  // what a role lets do: the pieces that take it reach what its policies name
  for (const iam of mine.filter((r) => /_iam_role$|user_assigned_identity$|service_account$/.test(r.type))) {
    const who = (users.get(iam.key) ?? []).flatMap((x) => (role(x) === 'compute' ? [x] : (users.get(x.key) ?? []).filter((y) => role(y) === 'compute'))), rules = (users.get(iam.key) ?? []).filter((x) => /iam|role_assignment/.test(x.type));
    const what = [...new Set(rules.flatMap((x) => [...refs(x).filter((y) => role(y)), ...reach(x, (y) => Boolean(role(y)), (y) => y === iam || /_iam_role$/.test(y.type))]))];
    for (const a of who) for (const b of what) if (role(b) !== 'compute' && kept.has(one(a)) && kept.has(one(b)) && !wires.has(`${one(b).key}>${one(a).key}`)) wire(a, b, undefined, true);
  }
  // what the security groups let through, by its port
  const sgOf = (r: Res) => reach(r, (x) => x.type === 'aws_security_group', noIam);
  const members = (sg: Res) => drawn.filter((r) => role(r) !== 'net' && sgOf(r).some((x) => x.key === sg.key || one(sg) === x));
  for (const sg of mine.filter((r) => r.type === 'aws_security_group')) {
    const rules: Array<{ src: Res[]; port?: string }> = parts(sg.body).blocks.filter((b) => b.name === 'ingress').map((b) => ({ src: (sg.links.ingress ?? []).flatMap((k) => by.get(k) ?? []).filter((x) => x.type === 'aws_security_group' && b.body.includes(`.${x.name}`)), port: /from_port\s*=\s*(\d+)/.exec(b.body)?.[1] }));
    for (const r of users.get(sg.key) ?? []) if (/security_group_(ingress_)?rule$/.test(r.type) && r.attrs.type !== 'egress') { const src = Object.entries(r.links).filter(([k]) => /source|referenced/i.test(k)).flatMap(([, ks]) => ks).flatMap((k) => by.get(k) ?? []); if (!src.includes(sg)) rules.push({ src, port: r.attrs.from_port }); }
    for (const rule of rules) for (const s of rule.src) for (const a of members(s)) for (const b of members(sg)) if (a !== b && DEPTH[role(a)!] <= DEPTH[role(b)!]) wire(a, b, rule.port && rule.port !== '0' ? `:${rule.port}` : undefined, true);
  }

  /* pieces */
  const told = new Map([...(g?.nodes.values() ?? [])].filter((n) => n.attrs?.terraform).map((n) => [String(n.attrs!.terraform), n.id]));
  const touched = new Set([...wires.values()].flatMap((w) => [w.from.key, w.to.key]));
  const dnsZone = drawn.find((r) => r.type === 'aws_route53_zone'), show = drawn.filter((r) => {
    if (role(r) === 'aux' && !touched.has(r.key)) return false;
    // a zone's records are the zone
    if (r.type === 'aws_route53_record' && dnsZone) { for (const w of wires.values()) { if (w.from === r) w.from = dnsZone; if (w.to === r) w.to = dnsZone; } return false; }
    return true;
  });
  const nodeOf = new Map<string, DiagramNode>();
  for (const r of show) {
    const name = nameOf(r), svc = KIND[r.type][0], count = r.attrs.desired_count ?? r.attrs.desired_capacity ?? r.attrs.replicas ?? r.attrs.node_count ?? r.attrs.count ?? r.attrs['scaling_config.desired_size'];
    const fargate = r.type === 'aws_ecs_service' && (/FARGATE/i.test(r.body) || r.attrs.launch_type === 'FARGATE' || refs(r).some((x) => /FARGATE/i.test(x.body)));
    const task = r.type === 'aws_ecs_service' ? reach(r, (x) => x.type === 'aws_ecs_task_definition')[0] : undefined, deep = (k: string) => r.attrs[k] ?? task?.attrs[k];
    const facts: Array<[string, string]> = [['type', `${r.type.replace(DATA, '')}.${r.name}`]], fact = (k: string, v: string | undefined) => { if (v) facts.push([k, v]); };
    const engine = r.attrs.engine ?? r.attrs.database_version, size = r.attrs.instance_class ?? r.attrs.instance_type ?? r.attrs.node_type ?? r.attrs.machine_type ?? r.attrs.sku_name ?? r.attrs.sku ?? r.attrs.size ?? r.attrs.vm_size ?? r.attrs['settings.tier'] ?? r.attrs.tier;
    fact('engine', engine); fact('version', r.attrs.engine_version ?? r.attrs.version); fact('size', size); fact('cpu', deep('cpu')); fact('memory', deep('memory') ?? (r.attrs.memory_size ? `${r.attrs.memory_size} MB` : undefined)); fact('runtime', r.attrs.runtime ?? r.attrs['site_config.linux_fx_version']); fact('replicas', count); fact('storage', r.attrs.allocated_storage ? `${r.attrs.allocated_storage} GB` : r.attrs.storage_mb ? `${r.attrs.storage_mb} MB` : undefined); fact('host', r.attrs.domain_name); fact('encrypted', { true: T('sí', 'yes'), false: T('no', 'no') }[r.attrs.storage_encrypted ?? '']); fact('region', r.attrs.location && r.attrs.location !== region ? r.attrs.location : undefined); fact('file', `${r.repo}:${r.file}:${r.line}`);
    const icon = fargate ? 'aws:fargate' : r.type === 'aws_lb' && /network/.test(r.attrs.load_balancer_type ?? '') ? 'aws:alb' : svc;
    const open = r.attrs.publicly_accessible === 'true' || (r.attrs.public_network_access_enabled === 'true' && role(r) === 'store');
    const ref = told.get(`${r.type}.${r.name} (${r.repo}:${r.file}:${r.line})`) ?? (g ? [`svc:${name}`, `ds:${name}`, `svc:${r.name}`, `ds:${r.name}`].find((x) => g.nodes.has(x)) : undefined);
    const sub = engine ? `${engine}${r.attrs.engine_version ? ` ${r.attrs.engine_version}` : ''}` : fargate ? 'Fargate' : r.attrs.runtime ?? size;
    const node: DiagramNode = { id: safe(r.key), shape: 'icon', name, icon, parent: placeOf(r), facts, ...(sub ? { technology: sub } : {}), ...(ref ? { ref } : {}), ...(open ? { badge: { text: T('público', 'public'), tone: 'warn' } } : r.attrs.multi_az === 'true' || r.attrs.automatic_failover_enabled === 'true' ? { badge: { text: 'Multi-AZ', tone: 'ok' } } : Number(count) > 1 ? { badge: { text: `×${count}`, tone: 'idle' } } : {}) };
    m.nodes.push(node);
    nodeOf.set(r.key, node);
  }
  for (const c of [...kept].filter((r) => CLUSTER[r.type])) clusterFrame(c);
  for (const n of [...kept].filter((r) => NETWORK.has(r.type))) network(n);
  for (const w of wires.values()) { const a = nodeOf.get(w.from.key), b = nodeOf.get(w.to.key); if (a && b) m.edges.push({ id: `e${m.edges.length + 1}`, from: a.id, to: b.id, ...(w.label ? { label: w.label } : {}), ...(w.dashed ? { dashed: true } : {}) }); }

  // who comes from outside: to what nothing inside reaches and is for the outside
  const guards = new Set(show.filter((r) => role(r) === 'guard').map((r) => nodeOf.get(r.key)!.id)), into = new Set(m.edges.filter((e) => !guards.has(e.from)).map((e) => e.to)), doors = show.filter((r) => ['dns', 'cdn', 'edge'].includes(role(r)!) && r.attrs.internal !== 'true' && r.attrs.scheme !== 'internal' && !into.has(nodeOf.get(r.key)!.id));
  const site = show.filter((r) => /static_(web_app|site)|apprunner/.test(r.type) && !into.has(nodeOf.get(r.key)!.id));
  for (const r of [...doors, ...site]) { if (!m.nodes.some((n) => n.id === 'users')) m.nodes.unshift({ id: 'users', shape: 'icon', name: T('Usuarios', 'Users'), icon: 'user' }); m.edges.push({ id: `e${m.edges.length + 1}`, from: 'users', to: nodeOf.get(r.key)!.id, ...(role(r) === 'dns' ? { label: 'DNS' } : { label: 'HTTPS' }) }); }
}

/** A Kubernetes: a frame per namespace, its workloads, and what an Ingress or a name in their environment sends to whom. */
function drawK8s(m: DiagramModel, objs: K8sObject[], g: Graph | null, es: boolean): void {
  const workloads = objs.filter((o) => WORKLOADS.has(o.kind)), ingresses = objs.filter((o) => o.kind === 'Ingress');
  if (!workloads.length) return;
  const T = (a: string, b: string) => (es ? a : b), kid = (o: K8sObject) => safe(`k8s_${o.repo}_${o.namespace}_${o.kind}_${o.name}`), nsId = (ns: string) => safe(`k8s_ns_${ns}`);
  // inside the only cluster its cloud declares, else a frame of its own
  const clusters = m.nodes.filter((n) => n.shape === 'group' && /^(EKS|AKS|GKE) · /.test(n.name)), at = clusters.length === 1 ? clusters[0].id : 'cloud_kubernetes';
  if (at === 'cloud_kubernetes') m.nodes.push({ id: at, shape: 'group', name: 'Kubernetes', icon: 'group:k8s' });
  for (const ns of [...new Set([...workloads, ...ingresses].map((o) => o.namespace))]) m.nodes.push({ id: nsId(ns), shape: 'group', name: `Namespace · ${ns}`, icon: 'group:k8s-namespace', parent: at });
  const selected = (ns: string, svc: string) => {
    const s = objs.find((o) => o.kind === 'Service' && o.namespace === ns && o.name === svc);
    return s && Object.keys(s.labels).length ? workloads.filter((w) => w.namespace === ns && Object.entries(s.labels).every(([k, v]) => w.labels[k] === v)) : [];
  };
  const fronts = (w: K8sObject) => objs.filter((o) => o.kind === 'Service' && selected(o.namespace, o.name).includes(w));
  const seen = new Set<string>(), edge = (from: string, to: string, label?: string) => { if (from !== to && !seen.has(`${from}>${to}`)) { seen.add(`${from}>${to}`); m.edges.push({ id: `k${m.edges.length + 1}`, from, to, ...(label ? { label } : {}) }); } };
  const users = () => { if (!m.nodes.some((n) => n.id === 'users')) m.nodes.unshift({ id: 'users', shape: 'icon', name: T('Usuarios', 'Users'), icon: 'user' }); return 'users'; };
  for (const w of workloads) {
    const c = w.containers?.[0], image = c?.image ?? '', store = IMAGE_KINDS.find(([re]) => re.test(image))?.[1] === 'datastore', svcs = fronts(w);
    const ref = g ? [...svcs.map((s) => s.name), w.name].flatMap((n) => [`svc:${n}`, `ds:${n}`]).find((x) => g.nodes.has(x)) : undefined, facts: Array<[string, string]> = [['kind', w.kind], ['namespace', w.namespace]];
    if (image) facts.push(['image', image]);
    if (c?.ports.length) facts.push(['ports', c.ports.join(', ')]);
    if (c?.cpu) facts.push(['cpu', c.cpu]);
    if (c?.memory) facts.push(['memory', c.memory]);
    for (const s of svcs) facts.push(['service', `${s.name}${s.type ? ` (${s.type})` : ''}`]);
    facts.push(['file', `${w.repo}:${w.file}`]);
    m.nodes.push({ id: kid(w), shape: 'icon', name: w.name, icon: w.kind === 'Deployment' ? 'k8s:deployment' : w.kind === 'StatefulSet' || store ? 'k8s:statefulset' : 'k8s:daemonset', technology: image.replace(/^.*\//, '').replace(/@sha256.*$/, '') || w.kind, parent: nsId(w.namespace), facts, ...(ref ? { ref } : {}), ...((w.replicas ?? 1) > 1 ? { badge: { text: `×${w.replicas}`, tone: 'idle' as const } } : {}) });
  }
  for (const i of ingresses) {
    m.nodes.push({ id: kid(i), shape: 'icon', name: i.name, icon: 'k8s:ingress', technology: i.hosts?.join(', ') || 'Ingress', parent: nsId(i.namespace), facts: [['kind', 'Ingress'], ...(i.hosts?.length ? [['host', i.hosts.join(', ')] as [string, string]] : []), ['file', `${i.repo}:${i.file}`]] });
    edge(users(), kid(i), 'HTTPS');
    for (const b of i.backends ?? []) for (const w of selected(i.namespace, b)) edge(kid(i), kid(w));
  }
  for (const w of workloads) if (fronts(w).some((s) => s.type === 'LoadBalancer' || s.type === 'NodePort')) edge(users(), kid(w), fronts(w).find((s) => s.type === 'LoadBalancer' || s.type === 'NodePort')!.type);
  // `http://orders:8080`, `orders.shop.svc.cluster.local`: a Service of its namespace, or of the one its long name says
  for (const w of workloads) for (const c of w.containers ?? []) for (const v of Object.values(c.env)) for (const t of targetsIn(v)) {
    const [svc, ns = w.namespace] = t.host.split('.');
    for (const x of selected(ns, svc)) edge(kid(w), kid(x), t.port ? `:${t.port}` : undefined);
  }
}

const IMAGE_ICON: Array<[RegExp, string]> = [
  [/postgres|timescale|mysql|mariadb|mongo|mssql|oracle|cockroach|cassandra|clickhouse|neo4j|couch|influx|percona/i, 'database'], [/redis|valkey|memcached|keydb/i, 'cache'], [/kafka|redpanda|pulsar/i, 'stream'], [/rabbit|activemq|artemis|nats|mosquitto|emqx/i, 'queue'], [/elastic|opensearch|solr|meilisearch|typesense/i, 'search'], [/minio|seaweed|ceph/i, 'storage'],
  [/nginx|traefik|haproxy|caddy|envoy|kong|apisix|httpd|varnish/i, 'proxy'], [/mailpit|mailhog|postfix|smtp|maildev/i, 'mail'], [/jenkins|gitlab-runner|teamcity|drone|sonar/i, 'ci'], [/prometheus|grafana|loki|tempo|jaeger|zipkin|otel|alertmanager|kibana/i, 'monitor'], [/vault|infisical/i, 'secret'], [/keycloak|authelia|authentik|dex/i, 'identity'],
];
type Y = Record<string, unknown>;
const obj = (v: unknown): Y => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Y) : {}), list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : Object.keys(obj(v)).length ? Object.keys(obj(v)) : [v]);
const LOOPBACK = /^(?:127\.|::1|localhost)/;

/** A host's containers as its compose declares them: its networks as frames, what it publishes, and who talks to whom. */
function drawCompose(m: DiagramModel, text: string, at: { repo: string; file: string }, g: Graph | null, es: boolean): void {
  const T = (a: string, b: string) => (es ? a : b), doc = obj(parse(text, { logLevel: 'silent' })), services = obj(doc.services), names = Object.keys(services), nets = Object.keys(obj(doc.networks)), volumes = new Set(Object.keys(obj(doc.volumes)));
  const host = 'onprem_host', sid = (s: string) => safe(`dc_${s}`);
  m.nodes.push({ id: host, shape: 'group', name: T('Servidor con Docker', 'Docker host'), icon: 'group:host', facts: [['file', `${at.repo}:${at.file}`]] });
  const used = new Map<string, number>();
  const netsOf = (s: Y) => list(s.networks).map(String);
  for (const n of names) for (const x of netsOf(obj(services[n]))) used.set(x, (used.get(x) ?? 0) + 1);
  for (const n of nets) if (used.get(n)) { const d = obj(obj(doc.networks)[n]); m.nodes.push({ id: safe(`dc_net_${n}`), shape: 'group', name: `${T('Red', 'Network')} ${n}${d.internal === true ? ` · ${T('interna', 'internal')}` : ''}`, icon: 'group:docker', parent: host }); }
  const plain = `dc_default`;
  if (names.some((n) => !netsOf(obj(services[n])).some((x) => used.has(x) && nets.includes(x)))) m.nodes.push({ id: plain, shape: 'group', name: T('Red por defecto', 'Default network'), icon: 'group:docker', parent: host });
  const env = (s: Y): string[] => (Array.isArray(s.environment) ? s.environment.map((x) => String(x).replace(/^[^=]*=/, '')) : Object.values(obj(s.environment)).map(String));
  const seen = new Set<string>(), edge = (from: string, to: string, label?: string, dashed?: boolean) => { const k = `${from}>${to}`, o = m.edges.find((e) => e.from === from && e.to === to); if (o) { o.label ??= label; return; } if (from !== to && !seen.has(k)) { seen.add(k); m.edges.push({ id: `c${m.edges.length + 1}`, from, to, ...(label ? { label } : {}), ...(dashed ? { dashed } : {}) }); } };
  for (const n of names) {
    const s = obj(services[n]), image = String(s.image ?? '').replace(/\$\{[^:}]*:?-?([^}]*)\}/g, '$1'), built = s.build !== undefined, own = netsOf(s).filter((x) => nets.includes(x)), ref = g ? [`svc:${n}`, `ds:${n}`, `ext:${n}`].find((x) => g.nodes.has(x)) : undefined, kept = ref?.startsWith('ds:') ? ({ cache: 'cache', queue: 'queue', search: 'search', file: 'storage' } as Record<string, string>)[g?.nodes.get(ref)?.kind ?? ''] ?? 'database' : undefined, kind = (image ? IMAGE_ICON.find(([re]) => re.test(image))?.[1] : undefined) ?? kept;
    const deploy = obj(s.deploy), limits = obj(obj(deploy.resources).limits), replicas = Number(deploy.replicas ?? s.scale ?? 1);
    const ports = list(s.ports).flatMap((p) => { if (typeof p === 'object') { const o = obj(p); return o.published ? [{ port: String(o.published), to: String(o.target ?? ''), local: LOOPBACK.test(String(o.host_ip ?? '')) }] : []; } const x = /^(?:(.+):)?([\d${}:\-\w]+):(\d+)(?:\/\w+)?$/.exec(String(p)); return x ? [{ port: /\d+(?=\}?$)/.exec(x[2])?.[0] ?? x[2], to: x[3], local: LOOPBACK.test(x[1] ?? '') }] : []; });
    const node = g?.nodes.get(ref ?? ''), runs = image || String(node?.attrs?.base ?? ''), tech = runs ? runs.replace(/^.*\//, '').replace(/@sha256.*$/, '') : String(node?.attrs?.stack ?? node?.attrs?.tech ?? T('imagen propia', 'own image'));
    const facts: Array<[string, string]> = [...(image ? [['image', image] as [string, string]] : built ? [['image', `${T('se construye de', 'built from')} ${typeof s.build === 'string' ? s.build : String(obj(s.build).context ?? '.')}`] as [string, string]] : []), ...(ports.length ? [['ports', ports.map((p) => `${p.port}→${p.to}${p.local ? ` (${T('solo en la máquina', 'this machine only')})` : ''}`).join(', ')] as [string, string]] : []), ...(limits.cpus ? [['cpu', String(limits.cpus)] as [string, string]] : []), ...(limits.memory ?? s.mem_limit ? [['memory', String(limits.memory ?? s.mem_limit)] as [string, string]] : []), ...(netsOf(s).length > 1 ? [['cidr', netsOf(s).join(', ')] as [string, string]] : []), ['file', `${at.repo}:${at.file}`]];
    m.nodes.push({ id: sid(n), shape: 'icon', name: n, icon: `onprem:${kind ?? (/(^|[-_])(web|front|frontend|ui|portal|spa|admin)([-_]|$)/i.test(n) ? 'web' : 'app')}`, technology: tech, parent: own.length ? safe(`dc_net_${own[0]}`) : plain, facts, ...(ref ? { ref } : {}), ...(replicas > 1 ? { badge: { text: `×${replicas}`, tone: 'idle' as const } } : {}) });
    const out = ports.filter((p) => !p.local);
    if (out.length) { if (!m.nodes.some((x) => x.id === 'users')) m.nodes.unshift({ id: 'users', shape: 'icon', name: T('Usuarios', 'Users'), icon: 'user' }); edge('users', sid(n), out.map((p) => `:${p.port}`).slice(0, 2).join(', ')); }
    for (const v of list(s.volumes)) {
      const name = typeof v === 'object' ? String(obj(v).source ?? '') : String(v).split(':')[0], path = typeof v === 'object' ? String(obj(v).target ?? '') : String(v).split(':')[1];
      if (!volumes.has(name)) continue;
      const id = safe(`dc_vol_${name}`);
      if (!m.nodes.some((x) => x.id === id)) m.nodes.push({ id, shape: 'icon', name, icon: 'onprem:volume', parent: host, facts: [['volume', path ?? '']] });
      edge(sid(n), id, undefined, true);
    }
  }
  for (const n of names) {
    const s = obj(services[n]);
    for (const v of env(s)) for (const t of targetsIn(v)) if (names.includes(t.host)) edge(sid(n), sid(t.host), t.port ? `:${t.port}` : undefined);
    for (const d of list(s.depends_on).map(String)) if (names.includes(d) && !m.edges.some((e) => e.from === sid(d) && e.to === sid(n))) edge(sid(n), sid(d));
  }
}

/** The machines an Ansible inventory lists, by their groups, with the roles its playbooks give them. */
function drawInventory(m: DiagramModel, text: string, at: { repo: string; file: string }): void {
  let group = '';
  for (const raw of text.split('\n')) {
    const l = raw.replace(/[#;].*$/, '').trim(), head = /^\[([^\]]+)\]$/.exec(l)?.[1];
    if (head) { group = head.includes(':') ? '' : head; continue; }
    if (!l || !group || l.includes('=') && !/^\S+\s/.test(l)) continue;
    const [name, ...rest] = l.split(/\s+/), gid = safe(`inv_${group}`), vars = Object.fromEntries(rest.map((x) => x.split('=')));
    if (!m.nodes.some((n) => n.id === gid)) m.nodes.push({ id: gid, shape: 'group', name: group, icon: 'group:site' });
    m.nodes.push({ id: safe(`inv_${group}_${name}`), shape: 'icon', name, icon: 'onprem:host', technology: vars.ansible_host ?? group, parent: gid, facts: [...(vars.ansible_host ? [['host', vars.ansible_host] as [string, string]] : []), ['file', `${at.repo}:${at.file}`]] });
  }
}

const NOT_DEPLOYED = /[.-](?:dev|development|local|test|tests|ci|e2e|override)[.-]/i;
export interface InfraRead { iac: Iac; k8s: K8sObject[]; compose: Array<{ repo: string; file: string; text: string }>; inventories: Array<{ repo: string; file: string; text: string }> }
export function readInfra(ws: Pick<Workspace, 'checkouts'>): InfraRead {
  const read = (root: string, f: string) => { try { return readFileSync(join(root, f), 'utf8'); } catch { return ''; } };
  const compose = Object.entries(ws.checkouts ?? {}).flatMap(([repo, root]) => (root ? composeFilesIn(root).map((file) => ({ repo, file, text: read(root, file) })) : []));
  const inventories = Object.entries(ws.checkouts ?? {}).flatMap(([repo, root]) => (root ? ['inventory', 'inventory.ini', 'hosts', 'hosts.ini', 'ansible/inventory', 'ansible/inventory.ini', 'ansible/hosts', 'ansible/hosts.ini', 'inventory/hosts', 'inventory/hosts.ini', 'inventories/production/hosts', 'inventories/production/hosts.ini'].map((file) => ({ repo, file, text: read(root, file) })).filter((x) => /^\[[^\]]+\]/m.test(x.text)) : []));
  return { iac: iacOf(ws), k8s: k8sOf(ws), compose, inventories };
}

const drawnClouds = (iac: Iac): Cloud[] => (['aws', 'azure', 'gcp'] as Cloud[]).filter((c) => iac.res.some((r) => cloudOf(r.type) === c && (KIND[r.type] || CLUSTER[r.type])));
const tools = (iac: Iac, c?: Cloud): IacTool[] => [...new Set(iac.res.filter((r) => (KIND[r.type] || CLUSTER[r.type]) && (!c || cloudOf(r.type) === c)).map((r) => r.tool))];

/** What the infrastructure can be drawn from: first what it is deployed to, then what runs it on a machine. */
export function infraSources(r: InfraRead): InfraSource[] {
  const clouds = drawnClouds(r.iac), out: InfraSource[] = [], workloads = r.k8s.filter((o) => WORKLOADS.has(o.kind));
  if (clouds.length) out.push({ id: 'cloud', label: `${clouds.map((c) => CLOUD_NAME[c]).join(' + ')} · ${tools(r.iac).join(', ')}${workloads.length ? ' · Kubernetes' : ''}`, mode: clouds.length > 1 ? 'multi' : clouds[0], files: new Set(r.iac.res.filter((x) => KIND[x.type] || CLUSTER[x.type]).map((x) => `${x.repo}:${x.file}`)).size });
  else if (workloads.length) out.push({ id: 'k8s', label: 'Kubernetes', mode: 'kubernetes', files: new Set(workloads.map((o) => `${o.repo}:${o.file}`)).size });
  for (const i of r.inventories) out.push({ id: `inventory:${i.repo}:${i.file}`, label: `Ansible · ${i.file}`, mode: 'onprem', files: 1 });
  const rank = (f: string) => (/prod/i.test(f) ? 0 : NOT_DEPLOYED.test(posix.basename(f)) ? 2 : 1);
  for (const c of [...r.compose].sort((a, b) => rank(a.file) - rank(b.file))) if (Object.keys(obj(obj(quiet(c.text)).services)).length) out.push({ id: `compose:${c.repo}:${c.file}`, label: r.compose.filter((x) => x.file === c.file).length > 1 ? `${c.repo} · ${c.file}` : c.file, mode: 'onprem', files: 1 });
  return out;
}
const quiet = (text: string): unknown => { try { return parse(text, { logLevel: 'silent' }); } catch { return null; } };

/** The infrastructure drawn from one of its sources, the first when none is asked for. */
export function infraDiagram(ws: Pick<Workspace, 'checkouts' | 'title' | 'docsLanguage'>, g: Graph | null, pick?: string, r: InfraRead = readInfra(ws)): InfraDiagram {
  const es = ws.docsLanguage === 'es', sources = infraSources(r), at = sources.find((s) => s.id === pick) ?? sources[0];
  if (!at) return { mode: 'none', shown: '', sources, title: '', model: null };
  const name = at.mode === 'onprem' ? `On-premise · ${at.label}` : at.label, title = `${ws.title}, ${es ? 'infraestructura' : 'infrastructure'} (${name})`, m = emptyModel('deployment', title);
  m.direction = 'LR';
  if (at.id === 'cloud') for (const c of drawnClouds(r.iac)) drawCloud(m, c, r.iac, g, es);
  if (at.id === 'cloud' || at.id === 'k8s') drawK8s(m, r.k8s, g, es);
  const file = [...r.compose.map((x) => [`compose:${x.repo}:${x.file}`, x] as const), ...r.inventories.map((x) => [`inventory:${x.repo}:${x.file}`, x] as const)].find(([id]) => id === at.id)?.[1];
  if (file && at.id.startsWith('compose:')) drawCompose(m, file.text, file, g, es);
  if (file && at.id.startsWith('inventory:')) drawInventory(m, file.text, file);
  // a frame that holds nothing says nothing
  for (let n = -1; n !== m.nodes.length;) { n = m.nodes.length; m.nodes = m.nodes.filter((x) => x.shape !== 'group' || m.nodes.some((y) => y.parent === x.id)); }
  return { mode: at.mode, shown: at.id, sources, title, model: m };
}
