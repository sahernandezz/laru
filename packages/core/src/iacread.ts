/**
 * The cloud resources the checkouts' infrastructure as code declares, whatever it is written in: Terraform (its local
 * and well-known modules followed), CloudFormation and SAM, Bicep, ARM, CDK and Pulumi. Read as text and never
 * evaluated, each resource in the words of Terraform, with the resources it names.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import { parse } from 'yaml';
import { bodyAt, uncomment } from './terraform.ts';
import type { Workspace } from './workspace.ts';

export type IacTool = 'Terraform' | 'CloudFormation' | 'SAM' | 'Bicep' | 'ARM' | 'CDK' | 'Pulumi';
export interface Res {
  /** its own among all: `infra:live/:aws_db_instance.orders` */
  key: string;
  /** as Terraform names it, whatever it is written in: `aws_db_instance` */
  type: string;
  name: string;
  tool: IacTool;
  repo: string; file: string; line: number;
  /** what it writes plainly, at its first level */
  attrs: Record<string, string>;
  /** the keys of the resources each of its attributes or blocks names */
  links: Record<string, string[]>;
  /** its text, for what is only said deep inside */
  body: string;
}
export interface Iac { res: Res[]; regions: Record<string, string>; files: Array<{ repo: string; file: string; tool: IacTool }> }

const SKIP = /^(node_modules|target|build|dist|out|vendor|\.git|\.terraform|cdk\.out|\.next|\.venv|venv|__pycache__|coverage)$/;
interface Source { repo: string; file: string; text: string }
function sources(ws: Pick<Workspace, 'checkouts'>): Source[] {
  const out: Source[] = [];
  for (const [repo, root] of Object.entries(ws.checkouts ?? {})) {
    // a program is read only under a CDK or Pulumi project: the application's own code declares nothing
    const walk = (dir: string, depth: number, program: boolean) => {
      if (depth > 8) return;
      const names = readdirSync(dir), code = program || names.includes('cdk.json') || names.includes('Pulumi.yaml');
      for (const n of names) {
        if (SKIP.test(n)) continue;
        const f = join(dir, n), st = statSync(f);
        if (st.isDirectory()) walk(f, depth + 1, code);
        else if ((/\.(tf|bicep|ya?ml|json|template)$/.test(n) || (code && /\.(ts|js|py)$/.test(n))) && st.size < 1_000_000 && !/(^|[.-])(test|spec)\.\w+$|^(package(-lock)?|tsconfig.*)\.json$|\.d\.ts$/.test(n)) out.push({ repo, file: relative(root, f).split('\\').join('/'), text: readFileSync(f, 'utf8') });
      }
    };
    try { if (root && existsSync(root)) walk(root, 0, false); } catch { /* an unreadable folder declares nothing */ }
  }
  return out;
}
const lineOf = (text: string, at: number) => { let n = 1; for (let i = 0; i < at; i++) if (text[i] === '\n') n++; return n; };
const dirOf = (f: string) => f.slice(0, f.lastIndexOf('/') + 1);

/* ------------------------------------------------------------------ Terraform */

/** What a block says at its first level: its attributes as they are written, and the blocks inside it. */
export function parts(body: string): { args: Map<string, string>; blocks: Array<{ name: string; body: string }> } {
  const args = new Map<string, string>(), blocks: Array<{ name: string; body: string }> = [];
  for (let i = 0; i < body.length;) {
    const m = /^[ \t]*([A-Za-z_][\w-]*)[ \t]*(?:(=)(?!=)|((?:"[^"\n]*"[ \t]*)*)\{)/.exec(body.slice(i));
    if (!m) { const n = body.indexOf('\n', i); if (n < 0) break; i = n + 1; continue; }
    let j = i + m[0].length;
    if (m[2]) {
      // an expression ends with its line, unless a bracket, a string or a heredoc is still open
      let depth = 0;
      const start = j;
      for (; j < body.length; j++) {
        const c = body[j];
        if (c === '"') { for (j++; j < body.length && body[j] !== '"'; j++) if (body[j] === '\\') j++; continue; }
        if (c === '<' && body[j + 1] === '<') { const h = /^<<-?([A-Za-z_]\w*)\n/.exec(body.slice(j, j + 40)); if (h) { const end = new RegExp(`\\n\\s*${h[1]}\\s*(\\n|$)`).exec(body.slice(j + h[0].length - 1)); j += h[0].length - 1 + (end ? end.index + end[0].length - 1 : body.length); if (body[j] !== '\n') continue; } }
        if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
        else if (c === '\n' && depth <= 0) break;
      }
      args.set(m[1], body.slice(start, j).trim());
    } else {
      const inner = bodyAt(body, j - 1);
      if (inner === null) break;
      blocks.push({ name: m[1], body: inner });
      j += inner.length + 1;
    }
    i = j;
  }
  return { args, blocks };
}
const literal = (v: string) => /^"([^"$]*)"$/.exec(v)?.[1] ?? (/^(-?\d+(?:\.\d+)?|true|false)$/.test(v) ? v : undefined);

/** The registry's modules people use for the piece a diagram would draw, as that piece. */
const MODULES: Array<[RegExp, string]> = [
  [/terraform-aws-modules\/vpc\/aws/, 'aws_vpc'], [/terraform-aws-modules\/eks\/aws/, 'aws_eks_cluster'], [/terraform-aws-modules\/rds-aurora\/aws/, 'aws_rds_cluster'], [/terraform-aws-modules\/rds\/aws/, 'aws_db_instance'], [/terraform-aws-modules\/alb\/aws/, 'aws_lb'], [/terraform-aws-modules\/s3-bucket\/aws/, 'aws_s3_bucket'],
  [/terraform-aws-modules\/lambda\/aws/, 'aws_lambda_function'], [/terraform-aws-modules\/ecs\/aws\/\/modules\/service/, 'aws_ecs_service'], [/terraform-aws-modules\/ecs\/aws/, 'aws_ecs_cluster'], [/terraform-aws-modules\/sqs\/aws/, 'aws_sqs_queue'], [/terraform-aws-modules\/sns\/aws/, 'aws_sns_topic'], [/terraform-aws-modules\/dynamodb-table\/aws/, 'aws_dynamodb_table'], [/terraform-aws-modules\/elasticache\/aws/, 'aws_elasticache_replication_group'],
  [/terraform-aws-modules\/cloudfront\/aws/, 'aws_cloudfront_distribution'], [/terraform-aws-modules\/apigateway-v2\/aws/, 'aws_apigatewayv2_api'], [/terraform-aws-modules\/ec2-instance\/aws/, 'aws_instance'], [/terraform-aws-modules\/msk-kafka-cluster\/aws/, 'aws_msk_cluster'], [/terraform-aws-modules\/autoscaling\/aws/, 'aws_autoscaling_group'], [/terraform-aws-modules\/eventbridge\/aws/, 'aws_cloudwatch_event_bus'], [/terraform-aws-modules\/security-group\/aws/, 'aws_security_group'],
  [/terraform-google-modules\/network\/google/, 'google_compute_network'], [/terraform-google-modules\/kubernetes-engine\/google/, 'google_container_cluster'], [/(terraform-google-modules|GoogleCloudPlatform)\/sql-db\/google/, 'google_sql_database_instance'], [/terraform-google-modules\/cloud-storage\/google/, 'google_storage_bucket'], [/terraform-google-modules\/pubsub\/google/, 'google_pubsub_topic'], [/(terraform-google-modules|GoogleCloudPlatform)\/lb-http\/google/, 'google_compute_global_forwarding_rule'], [/GoogleCloudPlatform\/cloud-run\/google/, 'google_cloud_run_v2_service'],
  [/Azure\/(network|vnet)\/azurerm/, 'azurerm_virtual_network'], [/Azure\/aks\/azurerm/, 'azurerm_kubernetes_cluster'], [/Azure\/postgresql(-flexible)?\/azurerm/, 'azurerm_postgresql_flexible_server'],
];

function terraform(files: Source[], out: Iac): void {
  interface Block { word: string; type: string; name: string; body: string; line: number; repo: string; file: string; folder: string }
  const blocks: Block[] = [];
  for (const f of files) {
    const src = uncomment(f.text), folder = `${f.repo}:${dirOf(f.file)}`;
    out.files.push({ repo: f.repo, file: f.file, tool: 'Terraform' });
    for (const m of src.matchAll(/^[ \t]*(resource|data|module|provider|output|locals)\b[ \t]*(?:"([^"]+)")?[ \t]*(?:"([^"]+)")?[ \t]*\{/gm)) {
      const body = bodyAt(src, m.index + m[0].length - 1);
      if (body !== null) blocks.push({ word: m[1], type: m[3] ? m[2] : m[1], name: m[3] ?? m[2] ?? '', body, line: lineOf(src, m.index), repo: f.repo, file: f.file, folder });
    }
  }
  const keyOf = (b: Block) => `${b.folder}${b.word === 'data' ? 'data.' : b.word === 'module' ? 'module.' : ''}${b.word === 'module' ? b.name : `${b.type}.${b.name}`}`;
  const known = new Map<string, Block>(), locals = new Map<string, string>(), outputs = new Map<string, string>(), calls = new Map<string, Array<{ b: Block; args: Map<string, string> }>>(), localOf = new Map<string, string>();
  const moduleType = (source: string) => MODULES.find(([re]) => re.test(source))?.[1];
  for (const b of blocks) {
    const p = b.word === 'locals' || b.word === 'output' || b.word === 'module' ? parts(b.body) : undefined;
    if (b.word === 'locals') for (const [k, v] of p!.args) locals.set(`${b.folder} ${k}`, v);
    else if (b.word === 'output') outputs.set(`${b.folder} ${b.name}`, p!.args.get('value') ?? '');
    else if (b.word === 'provider') { const a = parts(b.body).args, r = literal(a.get('region') ?? a.get('location') ?? ''); if (r) out.regions[b.name] ??= r; } else {
      known.set(keyOf(b), b);
      const source = b.word === 'module' ? literal(p!.args.get('source') ?? '') ?? '' : '';
      if (/^\.{1,2}\//.test(source)) {
        const [repo, dir] = [b.repo, b.folder.slice(b.repo.length + 1)], to = `${repo}:${posix.normalize(`${dir}${source}/`).replace(/^\.\//, '')}`;
        localOf.set(keyOf(b), to === `${repo}:./` ? `${repo}:` : to);
        (calls.get(localOf.get(keyOf(b))!) ?? calls.set(localOf.get(keyOf(b))!, []).get(localOf.get(keyOf(b))!)!).push({ b, args: p!.args });
      }
    }
  }
  /** The resources an expression names, through its locals, its variables (what calls the module gives them) and its modules' outputs. */
  const named = (expr: string, folder: string, depth = 5): string[] => {
    if (depth < 0 || !expr) return [];
    const found = new Set<string>(), add = (ks: string[]) => ks.forEach((k) => found.add(k));
    for (const m of expr.matchAll(/(?<![\w.-])(data\.)?([a-z][a-z0-9]*_[a-z0-9_]+)\.([A-Za-z_][\w-]*)/g)) { const k = `${folder}${m[1] ?? ''}${m[2]}.${m[3]}`; if (known.has(k)) found.add(k); }
    for (const m of expr.matchAll(/(?<![\w-])module\.([\w-]+)(?:\[[^\]]*\])?(?:\.([\w-]+))?/g)) {
      const k = `${folder}module.${m[1]}`, to = localOf.get(k);
      if (to) add(named(outputs.get(`${to} ${m[2] ?? ''}`) ?? '', to, depth - 1)); else if (known.has(k)) found.add(k);
    }
    for (const m of expr.matchAll(/(?<![\w-])local\.([\w-]+)/g)) add(named(locals.get(`${folder} ${m[1]}`) ?? '', folder, depth - 1));
    for (const m of expr.matchAll(/(?<![\w-])var\.([\w-]+)/g)) for (const c of calls.get(folder) ?? []) add(named(c.args.get(m[1]) ?? '', c.b.folder, depth - 1));
    return [...found];
  };
  for (const [key, b] of known) {
    const { args, blocks: inner } = parts(b.body), source = b.word === 'module' ? literal(args.get('source') ?? '') ?? '' : '';
    const type = b.word === 'module' ? moduleType(source) : b.word === 'data' ? `data.${b.type}` : b.type;
    if (!type) continue;
    const links: Record<string, string[]> = {}, attrs: Record<string, string> = {};
    const link = (k: string, expr: string) => { const ks = named(expr, b.folder).filter((x) => x !== key); if (ks.length) links[k] = [...new Set([...(links[k] ?? []), ...ks])]; };
    for (const [k, v] of args) { const l = literal(v); if (l !== undefined) attrs[k] = l; link(k, v); }
    for (const x of inner) { link(x.name, x.body); for (const [k, v] of parts(x.body).args) { const l = literal(v); if (l !== undefined) attrs[`${x.name}.${k}`] ??= l; } }
    out.res.push({ key, type, name: b.name, tool: 'Terraform', repo: b.repo, file: b.file, line: b.line, attrs, links, body: b.body });
  }
}

/* ------------------------------------------------------------------ CloudFormation and SAM */

const CFN: Record<string, string> = {
  'EC2::VPC': 'aws_vpc', 'EC2::Subnet': 'aws_subnet', 'EC2::SecurityGroup': 'aws_security_group', 'EC2::SecurityGroupIngress': 'aws_security_group_rule', 'EC2::Instance': 'aws_instance', 'EC2::NatGateway': 'aws_nat_gateway', 'EC2::InternetGateway': 'aws_internet_gateway', 'EC2::RouteTable': 'aws_route_table', 'EC2::Route': 'aws_route', 'EC2::SubnetRouteTableAssociation': 'aws_route_table_association', 'EC2::LaunchTemplate': 'aws_launch_template', 'AutoScaling::AutoScalingGroup': 'aws_autoscaling_group',
  'ECS::Cluster': 'aws_ecs_cluster', 'ECS::Service': 'aws_ecs_service', 'ECS::TaskDefinition': 'aws_ecs_task_definition', 'EKS::Cluster': 'aws_eks_cluster', 'EKS::Nodegroup': 'aws_eks_node_group', 'Lambda::Function': 'aws_lambda_function', 'Serverless::Function': 'aws_lambda_function', 'Lambda::EventSourceMapping': 'aws_lambda_event_source_mapping', 'Lambda::Permission': 'aws_lambda_permission', 'AppRunner::Service': 'aws_apprunner_service', 'ElasticBeanstalk::Environment': 'aws_elastic_beanstalk_environment',
  'RDS::DBInstance': 'aws_db_instance', 'RDS::DBCluster': 'aws_rds_cluster', 'RDS::DBSubnetGroup': 'aws_db_subnet_group', 'DynamoDB::Table': 'aws_dynamodb_table', 'Serverless::SimpleTable': 'aws_dynamodb_table', 'S3::Bucket': 'aws_s3_bucket', 'ElastiCache::ReplicationGroup': 'aws_elasticache_replication_group', 'ElastiCache::CacheCluster': 'aws_elasticache_cluster', 'ElastiCache::SubnetGroup': 'aws_elasticache_subnet_group', 'DocDB::DBCluster': 'aws_docdb_cluster', 'OpenSearchService::Domain': 'aws_opensearch_domain', 'EFS::FileSystem': 'aws_efs_file_system', 'Redshift::Cluster': 'aws_redshift_cluster', 'ECR::Repository': 'aws_ecr_repository',
  'SQS::Queue': 'aws_sqs_queue', 'SNS::Topic': 'aws_sns_topic', 'SNS::Subscription': 'aws_sns_topic_subscription', 'Events::EventBus': 'aws_cloudwatch_event_bus', 'Events::Rule': 'aws_cloudwatch_event_rule', 'Kinesis::Stream': 'aws_kinesis_stream', 'MSK::Cluster': 'aws_msk_cluster', 'AmazonMQ::Broker': 'aws_mq_broker', 'StepFunctions::StateMachine': 'aws_sfn_state_machine', 'Serverless::StateMachine': 'aws_sfn_state_machine',
  'ElasticLoadBalancingV2::LoadBalancer': 'aws_lb', 'ElasticLoadBalancingV2::Listener': 'aws_lb_listener', 'ElasticLoadBalancingV2::ListenerRule': 'aws_lb_listener_rule', 'ElasticLoadBalancingV2::TargetGroup': 'aws_lb_target_group', 'ApiGateway::RestApi': 'aws_api_gateway_rest_api', 'ApiGateway::Method': 'aws_api_gateway_integration', 'Serverless::Api': 'aws_api_gateway_rest_api', 'Serverless::HttpApi': 'aws_apigatewayv2_api', 'ApiGatewayV2::Api': 'aws_apigatewayv2_api', 'ApiGatewayV2::Integration': 'aws_apigatewayv2_integration', 'AppSync::GraphQLApi': 'aws_appsync_graphql_api', 'CloudFront::Distribution': 'aws_cloudfront_distribution', 'Route53::RecordSet': 'aws_route53_record', 'Route53::HostedZone': 'aws_route53_zone', 'WAFv2::WebACL': 'aws_wafv2_web_acl', 'WAFv2::WebACLAssociation': 'aws_wafv2_web_acl_association', 'Cognito::UserPool': 'aws_cognito_user_pool',
  'SecretsManager::Secret': 'aws_secretsmanager_secret', 'KMS::Key': 'aws_kms_key', 'IAM::Role': 'aws_iam_role', 'IAM::Policy': 'aws_iam_role_policy', 'CodePipeline::Pipeline': 'aws_codepipeline',
};
/** The attribute names a diagram reads, as Terraform writes them. */
const CFN_ATTR: Record<string, string> = { DBInstanceClass: 'instance_class', Engine: 'engine', EngineVersion: 'engine_version', AllocatedStorage: 'allocated_storage', MultiAZ: 'multi_az', PubliclyAccessible: 'publicly_accessible', StorageEncrypted: 'storage_encrypted', InstanceType: 'instance_type', CidrBlock: 'cidr_block', MapPublicIpOnLaunch: 'map_public_ip_on_launch', FunctionName: 'function_name', Runtime: 'runtime', MemorySize: 'memory_size', DesiredCount: 'desired_count', QueueName: 'name', TopicName: 'name', BucketName: 'bucket', TableName: 'name', ServiceName: 'name', ClusterName: 'name', DBInstanceIdentifier: 'identifier', Name: 'name', Scheme: 'scheme', Port: 'port', CacheNodeType: 'node_type', LaunchType: 'launch_type', Cpu: 'cpu', Memory: 'memory', CidrIp: 'cidr', FromPort: 'from_port', FifoQueue: 'fifo_queue' };
type Y = Record<string, unknown>;
const obj = (v: unknown): Y => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Y) : {});

/** The ids of a template a value names: `!Ref X`, `!GetAtt X.Arn`, `!Sub …${X}…` and their long forms, once its tags are read away. */
const namedIn = (v: unknown, ids: Set<string>): string[] => {
  const found = new Set<string>(), see = (x: unknown): void => {
    if (typeof x === 'string') { const head = /^([A-Za-z]\w*)(?:\.|$)/.exec(x)?.[1]; if (head && ids.has(head)) found.add(head); for (const m of x.matchAll(/\$\{([A-Za-z]\w*)/g)) if (ids.has(m[1])) found.add(m[1]); } else if (Array.isArray(x)) x.forEach(see); else if (x && typeof x === 'object') Object.values(x).forEach(see);
  };
  see(v);
  return [...found];
};

function cloudformation(f: Source, out: Iac): boolean {
  if (!/AWSTemplateFormatVersion|AWS::Serverless|"?Type"?\s*:\s*"?AWS::/.test(f.text)) return false;
  let t: Y;
  try { t = obj(parse(f.text, { logLevel: 'silent' })); } catch { return false; }
  const all = obj(t.Resources), ids = new Set(Object.keys(all));
  if (!ids.size) return false;
  const sam = /AWS::Serverless/.test(JSON.stringify(t.Transform ?? '')), tool: IacTool = sam ? 'SAM' : 'CloudFormation', key = (id: string) => `${f.repo}:${f.file}:${id}`;
  for (const [id, raw] of Object.entries(all)) {
    const r = obj(raw), type = CFN[String(r.Type ?? '').replace(/^AWS::/, '')], p = obj(r.Properties);
    if (!type) continue;
    const attrs: Record<string, string> = {}, links: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(p)) {
      if (['string', 'number', 'boolean'].includes(typeof v) && !ids.has(String(v)) && !String(v).includes('${')) attrs[CFN_ATTR[k] ?? k] = String(v);
      const ks = namedIn(v, ids).filter((x) => x !== id).map(key);
      if (ks.length) links[k === 'VpcId' ? 'vpc_id' : k === 'SubnetId' ? 'subnet_id' : k] = ks;
    }
    for (const t2 of Array.isArray(p.Tags) ? p.Tags : []) if (obj(t2).Key === 'Name') attrs['tags.Name'] = String(obj(t2).Value ?? '');
    const line = lineOf(f.text, Math.max(0, f.text.search(new RegExp(`^\\s+"?${id}"?\\s*:`, 'm'))));
    out.res.push({ key: key(id), type, name: id, tool, repo: f.repo, file: f.file, line, attrs, links, body: JSON.stringify(p) });
    // a SAM function's events are what calls it
    for (const [name, e] of Object.entries(obj(p.Events))) {
      const ev = obj(e), kind = String(ev.Type ?? ''), ep = obj(ev.Properties), named = namedIn(ep, ids).map(key);
      if (/^(Api|HttpApi)$/.test(kind)) {
        const api = named[0] ?? `${f.repo}:${f.file}:implicit-${kind}`;
        if (!named.length && !out.res.some((x) => x.key === api)) out.res.push({ key: api, type: kind === 'Api' ? 'aws_api_gateway_rest_api' : 'aws_apigatewayv2_api', name: 'api', tool, repo: f.repo, file: f.file, line, attrs: {}, links: {}, body: '' });
        out.res.push({ key: `${key(id)}:${name}`, type: 'aws_apigatewayv2_integration', name, tool, repo: f.repo, file: f.file, line, attrs: {}, links: { api_id: [api], integration_uri: [key(id)] }, body: '' });
      } else if (/^(SQS|Kinesis|DynamoDB|MSK|MQ)$/.test(kind)) out.res.push({ key: `${key(id)}:${name}`, type: 'aws_lambda_event_source_mapping', name, tool, repo: f.repo, file: f.file, line, attrs: {}, links: { event_source_arn: named, function_name: [key(id)] }, body: '' });
      else if (kind === 'SNS') out.res.push({ key: `${key(id)}:${name}`, type: 'aws_sns_topic_subscription', name, tool, repo: f.repo, file: f.file, line, attrs: {}, links: { topic_arn: named, endpoint: [key(id)] }, body: '' });
      else if (kind === 'S3') out.res.push({ key: `${key(id)}:${name}`, type: 'aws_s3_bucket_notification', name, tool, repo: f.repo, file: f.file, line, attrs: {}, links: { bucket: named, lambda_function: [key(id)] }, body: '' });
    }
  }
  out.files.push({ repo: f.repo, file: f.file, tool });
  return true;
}

/* ------------------------------------------------------------------ Azure: Bicep and ARM */

const ARM: Record<string, string> = {
  'network/virtualnetworks': 'azurerm_virtual_network', 'network/virtualnetworks/subnets': 'azurerm_subnet', 'network/networksecuritygroups': 'azurerm_network_security_group', 'network/applicationgateways': 'azurerm_application_gateway', 'network/loadbalancers': 'azurerm_lb', 'network/publicipaddresses': 'azurerm_public_ip', 'network/networkinterfaces': 'azurerm_network_interface', 'network/privateendpoints': 'azurerm_private_endpoint', 'network/frontdoors': 'azurerm_cdn_frontdoor_profile', 'cdn/profiles': 'azurerm_cdn_frontdoor_profile', 'network/dnszones': 'azurerm_dns_zone', 'network/natgateways': 'azurerm_nat_gateway', 'network/azurefirewalls': 'azurerm_firewall',
  'web/sites': 'azurerm_linux_web_app', 'web/serverfarms': 'azurerm_service_plan', 'web/staticsites': 'azurerm_static_web_app', 'app/containerapps': 'azurerm_container_app', 'app/managedenvironments': 'azurerm_container_app_environment', 'containerservice/managedclusters': 'azurerm_kubernetes_cluster', 'containerregistry/registries': 'azurerm_container_registry', 'containerinstance/containergroups': 'azurerm_container_group', 'compute/virtualmachines': 'azurerm_linux_virtual_machine', 'compute/virtualmachinescalesets': 'azurerm_linux_virtual_machine_scale_set',
  'dbforpostgresql/flexibleservers': 'azurerm_postgresql_flexible_server', 'dbforpostgresql/servers': 'azurerm_postgresql_flexible_server', 'dbformysql/flexibleservers': 'azurerm_mysql_flexible_server', 'sql/servers': 'azurerm_mssql_server', 'sql/servers/databases': 'azurerm_mssql_database', 'documentdb/databaseaccounts': 'azurerm_cosmosdb_account', 'cache/redis': 'azurerm_redis_cache', 'storage/storageaccounts': 'azurerm_storage_account', 'search/searchservices': 'azurerm_search_service',
  'servicebus/namespaces': 'azurerm_servicebus_namespace', 'eventhub/namespaces': 'azurerm_eventhub_namespace', 'eventgrid/topics': 'azurerm_eventgrid_topic', 'apimanagement/service': 'azurerm_api_management', 'logic/workflows': 'azurerm_logic_app_workflow', 'signalrservice/signalr': 'azurerm_signalr_service',
  'keyvault/vaults': 'azurerm_key_vault', 'insights/components': 'azurerm_application_insights', 'operationalinsights/workspaces': 'azurerm_log_analytics_workspace', 'cognitiveservices/accounts': 'azurerm_cognitive_account', 'managedidentity/userassignedidentities': 'azurerm_user_assigned_identity',
};
const armType = (t: string) => ARM[t.replace(/^Microsoft\./i, '').toLowerCase()];

function bicep(f: Source, out: Iac): void {
  const src = f.text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, '')).replace(/(^|\s)\/\/.*$/gm, '$1'), found: Array<{ sym: string; type: string; body: string; line: number; existing: boolean }> = [];
  for (const m of src.matchAll(/^[ \t]*resource\s+(\w+)\s+'([^'@]+)(?:@[^']*)?'\s*(existing\s*)?=\s*(?:if\s*\([^\n]*\)\s*)?(?:\[for[^\n:]*:\s*)?\{/gm)) {
    const body = bodyAt(src.replace(/'/g, '"'), m.index + m[0].length - 1), type = armType(m[2]);
    if (body !== null && type) found.push({ sym: m[1], type, body, line: lineOf(src, m.index), existing: Boolean(m[3]) });
  }
  const key = (s: string) => `${f.repo}:${f.file}:${s}`;
  for (const r of found) {
    const links: Record<string, string[]> = {}, attrs: Record<string, string> = {};
    for (const m of r.body.matchAll(/(?:^|\n)\s*(\w+)\s*:\s*(?:"([^"$\n]*)"|(-?\d+|true|false)(?=\s|$))/g)) attrs[m[1]] ??= m[2] ?? m[3];
    const refs = found.filter((x) => x !== r && new RegExp(`(?<![\\w.'"])${x.sym}(?=[.\\s\\]\\),}]|$)`).test(r.body)).map((x) => key(x.sym));
    if (refs.length) links.refs = refs;
    out.res.push({ key: key(r.sym), type: /functionapp/i.test(attrs.kind ?? '') && r.type === 'azurerm_linux_web_app' ? 'azurerm_linux_function_app' : r.type, name: r.sym, tool: 'Bicep', repo: f.repo, file: f.file, line: r.line, attrs, links, body: r.body });
    // a network's subnets are written inside it
    if (r.type === 'azurerm_virtual_network') for (const s of r.body.slice(Math.max(0, r.body.search(/\bsubnets\s*:/))).matchAll(/name\s*:\s*"([^"$]+)"\s*\n?\s*properties\s*:\s*\{/g)) out.res.push({ key: `${key(r.sym)}/${s[1]}`, type: 'azurerm_subnet', name: s[1], tool: 'Bicep', repo: f.repo, file: f.file, line: r.line, attrs: { name: s[1] }, links: { virtual_network_name: [key(r.sym)] }, body: '' });
  }
  if (found.length) out.files.push({ repo: f.repo, file: f.file, tool: 'Bicep' });
}

function arm(f: Source, out: Iac): boolean {
  if (!/deploymentTemplate\.json/.test(f.text)) return false;
  let t: Y;
  try { t = obj(JSON.parse(f.text.replace(/^﻿/, ''))); } catch { return false; }
  const all: Array<{ type: string; name: string; raw: Y }> = [];
  const see = (list: unknown, parent = '', parentType = '') => { for (const x of Array.isArray(list) ? list : []) { const r = obj(x), type = parentType && !String(r.type).startsWith('Microsoft') ? `${parentType}/${r.type as string}` : String(r.type ?? ''), name = String(r.name ?? '').replace(/^\[|\]$/g, ''); all.push({ type, name: parent ? `${parent}/${name}` : name, raw: r }); see(r.resources, name, type); } };
  see(t.resources);
  const key = (n: string, type: string) => `${f.repo}:${f.file}:${type}/${n}`;
  for (const r of all) {
    const type = armType(r.type);
    if (!type) continue;
    const { resources: _nested, ...own } = r.raw, body = JSON.stringify(own), attrs: Record<string, string> = {};
    for (const src of [own, obj(own.properties), obj(own.sku)]) for (const [k, v] of Object.entries(src)) if (['string', 'number', 'boolean'].includes(typeof v) && !String(v).startsWith('[')) attrs[k === 'name' && src !== own ? 'sku' : k] ??= String(v);
    const refs = all.filter((x) => x !== r && armType(x.type) && (body.includes(x.name.replace(/"/g, '\\"')) && x.name.length > 2)).map((x) => key(x.name, x.type));
    out.res.push({ key: key(r.name, r.type), type: /functionapp/i.test(String(own.kind ?? '')) ? 'azurerm_linux_function_app' : type, name: /^(?:parameters|variables)\('([^']+)'\)$/.exec(r.name)?.[1] ?? r.name.replace(/^.*'([^']+)'.*$/, '$1'), tool: 'ARM', repo: f.repo, file: f.file, line: 1, attrs, links: refs.length ? { refs } : {}, body });
  }
  out.files.push({ repo: f.repo, file: f.file, tool: 'ARM' });
  return true;
}

/* ------------------------------------------------------------------ CDK and Pulumi */

const CDK: Record<string, string> = {
  'ec2.Vpc': 'aws_vpc', 'ec2.Instance': 'aws_instance', 'ec2.SecurityGroup': 'aws_security_group', 'rds.DatabaseInstance': 'aws_db_instance', 'rds.DatabaseCluster': 'aws_rds_cluster', 'rds.ServerlessCluster': 'aws_rds_cluster', 'lambda.Function': 'aws_lambda_function', 'lambda.DockerImageFunction': 'aws_lambda_function', 'nodejs.NodejsFunction': 'aws_lambda_function', 'lambdaNodejs.NodejsFunction': 'aws_lambda_function', 's3.Bucket': 'aws_s3_bucket', 'dynamodb.Table': 'aws_dynamodb_table', 'dynamodb.TableV2': 'aws_dynamodb_table', 'sqs.Queue': 'aws_sqs_queue', 'sns.Topic': 'aws_sns_topic', 'kinesis.Stream': 'aws_kinesis_stream', 'events.EventBus': 'aws_cloudwatch_event_bus', 'events.Rule': 'aws_cloudwatch_event_rule',
  'ecs.Cluster': 'aws_ecs_cluster', 'ecs.FargateService': 'aws_ecs_service', 'ecs.Ec2Service': 'aws_ecs_service', 'ecsPatterns.ApplicationLoadBalancedFargateService': 'aws_ecs_service', 'ecs_patterns.ApplicationLoadBalancedFargateService': 'aws_ecs_service', 'eks.Cluster': 'aws_eks_cluster', 'elbv2.ApplicationLoadBalancer': 'aws_lb', 'elbv2.NetworkLoadBalancer': 'aws_lb', 'apigateway.RestApi': 'aws_api_gateway_rest_api', 'apigateway.LambdaRestApi': 'aws_api_gateway_rest_api', 'apigw.RestApi': 'aws_api_gateway_rest_api', 'apigw.LambdaRestApi': 'aws_api_gateway_rest_api', 'apigwv2.HttpApi': 'aws_apigatewayv2_api', 'apigatewayv2.HttpApi': 'aws_apigatewayv2_api', 'cloudfront.Distribution': 'aws_cloudfront_distribution', 'elasticache.CfnReplicationGroup': 'aws_elasticache_replication_group', 'elasticache.CfnCacheCluster': 'aws_elasticache_cluster', 'sfn.StateMachine': 'aws_sfn_state_machine', 'stepfunctions.StateMachine': 'aws_sfn_state_machine', 'cognito.UserPool': 'aws_cognito_user_pool', 'secretsmanager.Secret': 'aws_secretsmanager_secret', 'opensearch.Domain': 'aws_opensearch_domain', 'opensearchservice.Domain': 'aws_opensearch_domain', 'msk.CfnCluster': 'aws_msk_cluster', 'route53.ARecord': 'aws_route53_record', 'route53.HostedZone': 'aws_route53_zone', 'efs.FileSystem': 'aws_efs_file_system', 'appsync.GraphqlApi': 'aws_appsync_graphql_api', 'wafv2.CfnWebACL': 'aws_wafv2_web_acl',
};
const PULUMI: Record<string, string> = {
  'aws.ec2.Vpc': 'aws_vpc', 'awsx.ec2.Vpc': 'aws_vpc', 'aws.ec2.Subnet': 'aws_subnet', 'aws.ec2.SecurityGroup': 'aws_security_group', 'aws.ec2.Instance': 'aws_instance', 'aws.rds.Instance': 'aws_db_instance', 'aws.rds.Cluster': 'aws_rds_cluster', 'aws.lb.LoadBalancer': 'aws_lb', 'awsx.lb.ApplicationLoadBalancer': 'aws_lb', 'awsx.ecs.FargateService': 'aws_ecs_service', 'aws.s3.BucketV2': 'aws_s3_bucket', 'aws.cloudwatch.EventBus': 'aws_cloudwatch_event_bus',
  'gcp.compute.Network': 'google_compute_network', 'gcp.compute.Subnetwork': 'google_compute_subnetwork', 'gcp.cloudrun.Service': 'google_cloud_run_service', 'gcp.cloudrunv2.Service': 'google_cloud_run_v2_service', 'gcp.sql.DatabaseInstance': 'google_sql_database_instance', 'gcp.storage.Bucket': 'google_storage_bucket', 'gcp.pubsub.Topic': 'google_pubsub_topic', 'gcp.container.Cluster': 'google_container_cluster', 'gcp.redis.Instance': 'google_redis_instance',
};
const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
/** A Pulumi class of Azure's native provider is an ARM type: `azure_native.web.WebApp`. */
const AZURE_NATIVE: Record<string, string> = { WebApp: 'azurerm_linux_web_app', VirtualNetwork: 'azurerm_virtual_network', Subnet: 'azurerm_subnet', ManagedCluster: 'azurerm_kubernetes_cluster', ContainerApp: 'azurerm_container_app', StorageAccount: 'azurerm_storage_account', DatabaseAccount: 'azurerm_cosmosdb_account', Redis: 'azurerm_redis_cache', ResourceGroup: 'azurerm_resource_group', Vault: 'azurerm_key_vault' };

/** The text between the parenthesis at `open` and its own. */
function callAt(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') { for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++; continue; }
    if (c === '(') depth++; else if (c === ')' && --depth === 0) return text.slice(open + 1, i);
  }
  return '';
}

function program(f: Source, out: Iac): void {
  const cdk = /aws-cdk-lib|@aws-cdk\/|aws_cdk/.test(f.text), pulumi = /@pulumi\/|import pulumi|pulumi_(aws|gcp|azure)/.test(f.text);
  if (!cdk && !pulumi) return;
  const src = f.text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, '')).replace(/^\s*(\/\/|#).*$/gm, ''), found: Array<{ name: string; id: string; cls: string; type: string; args: string; line: number }> = [];
  for (const m of src.matchAll(/(?:(?:const|let|var)\s+(\w+)(?:\s*:[^=\n]+)?\s*=\s*|(?:this|self)\.(\w+)\s*=\s*|^[ \t]*(\w+)\s*=\s*)?(?:new\s+)?((?:\w+\.){1,2}[A-Z]\w*)\(\s*(?:(?:this|self|scope|stack)\s*,\s*)?["'`]([^"'`\n]+)["'`]/gm)) {
    const cls = m[4], parts2 = cls.split('.'), last = parts2.at(-1)!;
    const type = cdk ? CDK[cls] ?? CDK[cls.replace(/^aws_/, '')] : PULUMI[cls] ?? (/^(aws|gcp)\./.test(cls) && parts2.length === 3 ? `${parts2[0] === 'gcp' ? 'google' : 'aws'}_${snake(parts2[1])}_${snake(last)}` : /^azure(_native)?\.|^azure[-_]?native\./.test(cls) ? AZURE_NATIVE[last] : undefined);
    if (!type) continue;
    found.push({ name: m[1] ?? m[2] ?? m[3] ?? m[5], id: m[5], cls, type, args: callAt(src, m.index + m[0].indexOf(`${cls}(`) + cls.length), line: lineOf(src, m.index) });
  }
  const key = (n: string) => `${f.repo}:${f.file}:${n}`, byName = new Map(found.map((x) => [x.name, x]));
  for (const r of found) {
    const links: Record<string, string[]> = {}, attrs: Record<string, string> = { name: r.id, ...(/Fargate/.test(r.cls) ? { launch_type: 'FARGATE' } : {}) }, add = (k: string, x: string) => { links[k] = [...new Set([...(links[k] ?? []), key(x)])]; };
    for (const x of found) if (x !== r && new RegExp(`(?<![\\w"'])(?:this\\.|self\\.)?${x.name}\\b(?!\\s*[:=])`).test(r.args)) add(x.type === 'aws_vpc' ? 'vpc_id' : x.type === 'aws_ecs_cluster' ? 'cluster' : 'refs', x.name);
    for (const m of r.args.matchAll(/(\w+)\s*[:=]\s*(?:["'`]([^"'`$\n]*)["'`]|(\d+|true|false)\b)/g)) attrs[snake(m[1])] ??= m[2] ?? m[3];
    // `bucket.grantRead(fn)`: what is granted is used by whom it is granted to
    for (const m of src.matchAll(/(?:this\.|self\.)?(\w+)\.(?:grant\w*|grant_\w+)\(\s*(?:this\.|self\.)?(\w+)/g)) if (m[2] === r.name && byName.has(m[1]) && m[1] !== r.name) add('refs', m[1]);
    out.res.push({ key: key(r.name), type: r.type, name: r.id, tool: cdk ? 'CDK' : 'Pulumi', repo: f.repo, file: f.file, line: r.line, attrs, links, body: r.args });
    for (const m of src.matchAll(/(?:this\.|self\.)?(\w+)\.(?:addEventSource|add_event_source)\(\s*(?:new\s+)?[\w.]*\(\s*(?:this\.|self\.)?(\w+)/g)) if (m[1] === r.name && byName.has(m[2])) out.res.push({ key: `${key(r.name)}<${m[2]}`, type: 'aws_lambda_event_source_mapping', name: m[2], tool: cdk ? 'CDK' : 'Pulumi', repo: f.repo, file: f.file, line: r.line, attrs: {}, links: { event_source_arn: [key(m[2])], function_name: [key(r.name)] }, body: '' });
    for (const m of src.matchAll(/(?:this\.|self\.)?(\w+)\.(?:addSubscription|add_subscription)\(\s*(?:new\s+)?[\w.]*\(\s*(?:this\.|self\.)?(\w+)/g)) if (m[1] === r.name && byName.has(m[2])) out.res.push({ key: `${key(r.name)}>${m[2]}`, type: 'aws_sns_topic_subscription', name: m[2], tool: cdk ? 'CDK' : 'Pulumi', repo: f.repo, file: f.file, line: r.line, attrs: {}, links: { topic_arn: [key(r.name)], endpoint: [key(m[2])] }, body: '' });
  }
  if (found.length) out.files.push({ repo: f.repo, file: f.file, tool: cdk ? 'CDK' : 'Pulumi' });
}

/** Every resource the checkouts declare. */
export function iacOf(ws: Pick<Workspace, 'checkouts'>): Iac { return readIacSources(sources(ws)); }

export function readIacSources(all: Source[]): Iac {
  const out: Iac = { res: [], regions: {}, files: [] };
  terraform(all.filter((f) => f.file.endsWith('.tf')), out);
  for (const f of all) {
    if (f.file.endsWith('.bicep')) bicep(f, out);
    else if (/\.(ya?ml|json|template)$/.test(f.file)) { if (!arm(f, out)) cloudformation(f, out); } else if (/\.(ts|js|py)$/.test(f.file)) program(f, out);
  }
  return out;
}
