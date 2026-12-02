/**
 * What a piece wears: a service of a cloud in its provider's dress (its family's colour, its tile), a glyph of the
 * engine's own for a generic piece, or a technology's logo when whoever draws hands one over.
 */
import { GLYPHS } from './glyphs.ts';

export type Provider = 'aws' | 'azure' | 'gcp' | 'k8s' | 'onprem';
type Family = 'compute' | 'containers' | 'storage' | 'database' | 'integration' | 'network' | 'security' | 'ops' | 'analytics' | 'dev' | 'ai' | 'general';
/** label, family, glyph */
type Service = [string, Family, string];

const AWS: Record<string, Service> = {
  ec2: ['EC2', 'compute', 'vm'], lambda: ['Lambda', 'compute', 'lambda'], ecs: ['ECS', 'containers', 'containers'], eks: ['EKS', 'containers', 'kubernetes'], fargate: ['Fargate', 'containers', 'fargate'], ecr: ['ECR', 'containers', 'registry'],
  apprunner: ['App Runner', 'compute', 'rocket'], beanstalk: ['Elastic Beanstalk', 'compute', 'layers'], batch: ['Batch', 'compute', 'chip'], asg: ['Auto Scaling', 'compute', 'cluster'],
  s3: ['S3', 'storage', 'bucket'], ebs: ['EBS', 'storage', 'disk'], efs: ['EFS', 'storage', 'files'], backup: ['Backup', 'storage', 'backup'], glacier: ['S3 Glacier', 'storage', 'archive'], fsx: ['FSx', 'storage', 'files'],
  rds: ['RDS', 'database', 'database'], aurora: ['Aurora', 'database', 'dbcluster'], dynamodb: ['DynamoDB', 'database', 'keyvalue'], elasticache: ['ElastiCache', 'database', 'cache'], documentdb: ['DocumentDB', 'database', 'documentdb'], neptune: ['Neptune', 'database', 'graph'], redshift: ['Redshift', 'analytics', 'warehouse'], opensearch: ['OpenSearch', 'analytics', 'search'], timestream: ['Timestream', 'database', 'timeseries'], memorydb: ['MemoryDB', 'database', 'cache'],
  sqs: ['SQS', 'integration', 'queue'], sns: ['SNS', 'integration', 'topic'], eventbridge: ['EventBridge', 'integration', 'bus'], stepfunctions: ['Step Functions', 'integration', 'workflow'], mq: ['Amazon MQ', 'integration', 'queue'], msk: ['MSK', 'analytics', 'stream'], kinesis: ['Kinesis', 'analytics', 'stream'], ses: ['SES', 'integration', 'mail'], appsync: ['AppSync', 'integration', 'api'],
  apigateway: ['API Gateway', 'network', 'api'], alb: ['Load Balancer', 'network', 'lb'], cloudfront: ['CloudFront', 'network', 'cdn'], route53: ['Route 53', 'network', 'dns'], vpc: ['VPC', 'network', 'vpc'], nat: ['NAT Gateway', 'network', 'nat'], igw: ['Internet Gateway', 'network', 'gateway'], vpn: ['VPN', 'network', 'vpn'], tgw: ['Transit Gateway', 'network', 'peering'], subnet: ['Subnet', 'network', 'subnet'], endpoint: ['VPC Endpoint', 'network', 'peering'], cloudmap: ['Cloud Map', 'network', 'region'],
  iam: ['IAM', 'security', 'identity'], cognito: ['Cognito', 'security', 'users'], kms: ['KMS', 'security', 'key'], secretsmanager: ['Secrets Manager', 'security', 'vault'], acm: ['Certificate Manager', 'security', 'certificate'], waf: ['WAF', 'security', 'shield'], guardduty: ['GuardDuty', 'security', 'shield'], sg: ['Security Group', 'security', 'firewall'],
  cloudwatch: ['CloudWatch', 'ops', 'monitor'], cloudtrail: ['CloudTrail', 'ops', 'logs'], ssm: ['Systems Manager', 'ops', 'gear'], cloudformation: ['CloudFormation', 'ops', 'template'], xray: ['X-Ray', 'dev', 'trace'], alarm: ['Alarm', 'ops', 'alarm'],
  codepipeline: ['CodePipeline', 'dev', 'pipeline'], codebuild: ['CodeBuild', 'dev', 'gear'], codedeploy: ['CodeDeploy', 'dev', 'rocket'], athena: ['Athena', 'analytics', 'search'], glue: ['Glue', 'analytics', 'workflow'], emr: ['EMR', 'analytics', 'cluster'], sagemaker: ['SageMaker', 'ai', 'spark'], bedrock: ['Bedrock', 'ai', 'spark'], scheduler: ['Scheduler', 'integration', 'alarm'],
};
const AZURE: Record<string, Service> = {
  appservice: ['App Service', 'compute', 'web'], functions: ['Functions', 'compute', 'lambda'], containerapps: ['Container Apps', 'containers', 'containers'], aks: ['AKS', 'containers', 'kubernetes'], aci: ['Container Instances', 'containers', 'container'], acr: ['Container Registry', 'containers', 'registry'], vm: ['Virtual Machine', 'compute', 'vm'], vmss: ['VM Scale Set', 'compute', 'cluster'], plan: ['App Service Plan', 'compute', 'layers'], staticweb: ['Static Web App', 'compute', 'web'], batch: ['Batch', 'compute', 'chip'],
  postgresql: ['PostgreSQL', 'database', 'database'], mysql: ['MySQL', 'database', 'database'], sql: ['SQL Database', 'database', 'database'], cosmos: ['Cosmos DB', 'database', 'documentdb'], redis: ['Cache for Redis', 'database', 'cache'], synapse: ['Synapse', 'analytics', 'warehouse'], search: ['AI Search', 'analytics', 'search'], databricks: ['Databricks', 'analytics', 'layers'],
  storage: ['Storage Account', 'storage', 'bucket'], disk: ['Managed Disk', 'storage', 'disk'], files: ['Files', 'storage', 'files'],
  servicebus: ['Service Bus', 'integration', 'queue'], eventhub: ['Event Hubs', 'integration', 'stream'], eventgrid: ['Event Grid', 'integration', 'topic'], logicapps: ['Logic Apps', 'integration', 'workflow'], apim: ['API Management', 'integration', 'api'], signalr: ['SignalR', 'integration', 'bus'],
  vnet: ['Virtual Network', 'network', 'vpc'], subnet: ['Subnet', 'network', 'subnet'], appgw: ['Application Gateway', 'network', 'lb'], lb: ['Load Balancer', 'network', 'lb'], frontdoor: ['Front Door', 'network', 'cdn'], dns: ['DNS', 'network', 'dns'], nat: ['NAT Gateway', 'network', 'nat'], vpn: ['VPN Gateway', 'network', 'vpn'], ip: ['Public IP', 'network', 'internet'], firewall: ['Firewall', 'security', 'firewall'], nsg: ['Network Security Group', 'security', 'firewall'], privatelink: ['Private Endpoint', 'network', 'peering'],
  keyvault: ['Key Vault', 'security', 'vault'], entra: ['Entra ID', 'security', 'identity'], identity: ['Managed Identity', 'security', 'identity'], waf: ['WAF', 'security', 'shield'],
  monitor: ['Monitor', 'ops', 'monitor'], appinsights: ['Application Insights', 'ops', 'trace'], loganalytics: ['Log Analytics', 'ops', 'logs'], group: ['Resource group', 'general', 'layers'], openai: ['Azure OpenAI', 'ai', 'spark'], devops: ['DevOps', 'dev', 'pipeline'],
};
const GCP: Record<string, Service> = {
  run: ['Cloud Run', 'containers', 'rocket'], functions: ['Cloud Functions', 'compute', 'lambda'], gke: ['GKE', 'containers', 'kubernetes'], compute: ['Compute Engine', 'compute', 'vm'], mig: ['Instance group', 'compute', 'cluster'], appengine: ['App Engine', 'compute', 'layers'], artifact: ['Artifact Registry', 'containers', 'registry'],
  sql: ['Cloud SQL', 'database', 'database'], spanner: ['Spanner', 'database', 'dbcluster'], alloydb: ['AlloyDB', 'database', 'dbcluster'], firestore: ['Firestore', 'database', 'documentdb'], bigtable: ['Bigtable', 'database', 'table'], memorystore: ['Memorystore', 'database', 'cache'], bigquery: ['BigQuery', 'analytics', 'warehouse'],
  storage: ['Cloud Storage', 'storage', 'bucket'], filestore: ['Filestore', 'storage', 'files'], disk: ['Persistent Disk', 'storage', 'disk'],
  pubsub: ['Pub/Sub', 'integration', 'topic'], tasks: ['Cloud Tasks', 'integration', 'queue'], scheduler: ['Cloud Scheduler', 'integration', 'alarm'], workflows: ['Workflows', 'integration', 'workflow'], eventarc: ['Eventarc', 'integration', 'bus'], apigateway: ['API Gateway', 'integration', 'api'], dataflow: ['Dataflow', 'analytics', 'stream'],
  vpc: ['VPC', 'network', 'vpc'], subnet: ['Subnet', 'network', 'subnet'], lb: ['Cloud Load Balancing', 'network', 'lb'], cdn: ['Cloud CDN', 'network', 'cdn'], dns: ['Cloud DNS', 'network', 'dns'], nat: ['Cloud NAT', 'network', 'nat'], vpn: ['Cloud VPN', 'network', 'vpn'], firewall: ['Firewall', 'security', 'firewall'], connector: ['VPC connector', 'network', 'peering'],
  iam: ['IAM', 'security', 'identity'], kms: ['KMS', 'security', 'key'], secret: ['Secret Manager', 'security', 'vault'], armor: ['Cloud Armor', 'security', 'shield'],
  monitoring: ['Monitoring', 'ops', 'monitor'], logging: ['Logging', 'ops', 'logs'], build: ['Cloud Build', 'dev', 'pipeline'], project: ['Project', 'general', 'layers'], vertex: ['Vertex AI', 'ai', 'spark'],
};
const K8S: Record<string, Service> = {
  deployment: ['Deployment', 'compute', 'containers'], statefulset: ['StatefulSet', 'database', 'dbcluster'], daemonset: ['DaemonSet', 'compute', 'cluster'], job: ['Job', 'compute', 'gear'], cronjob: ['CronJob', 'compute', 'alarm'], pod: ['Pod', 'compute', 'pod'], service: ['Service', 'network', 'network'], ingress: ['Ingress', 'network', 'gateway'],
  configmap: ['ConfigMap', 'general', 'document'], secret: ['Secret', 'security', 'key'], pvc: ['Volume claim', 'storage', 'disk'], hpa: ['Autoscaler', 'ops', 'monitor'], namespace: ['Namespace', 'general', 'layers'], node: ['Node pool', 'compute', 'vm'], cluster: ['Cluster', 'general', 'kubernetes'], helm: ['Helm chart', 'dev', 'package'],
};
const ONPREM: Record<string, Service> = {
  host: ['Host', 'general', 'host'], container: ['Container', 'containers', 'container'], docker: ['Docker', 'containers', 'docker'], database: ['Database', 'database', 'database'], cache: ['Cache', 'database', 'cache'], queue: ['Broker', 'integration', 'queue'], stream: ['Event log', 'integration', 'stream'], search: ['Search', 'analytics', 'search'], storage: ['Object store', 'storage', 'bucket'], volume: ['Volume', 'storage', 'volume'], bind: ['Folder of the host', 'storage', 'files'], network: ['Network', 'network', 'network'],
  proxy: ['Reverse proxy', 'network', 'gateway'], web: ['Web', 'compute', 'web'], app: ['Application', 'compute', 'service'], ci: ['CI server', 'dev', 'pipeline'], mail: ['Mail', 'integration', 'mail'], monitor: ['Monitoring', 'ops', 'monitor'], vm: ['Virtual machine', 'compute', 'vm'], secret: ['Secrets', 'security', 'vault'], identity: ['Identity', 'security', 'identity'], port: ['Published port', 'network', 'internet'],
};
export const SERVICES: Record<Provider, Record<string, Service>> = { aws: AWS, azure: AZURE, gcp: GCP, k8s: K8S, onprem: ONPREM };
export const PROVIDER_NAME: Record<Provider, string> = { aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud', k8s: 'Kubernetes', onprem: 'On-premise' };

/** Each family's two colours, by provider: a tile's gradient, from its light corner to its deep one. */
const DRESS: Record<Provider, Record<Family, [string, string]>> = {
  aws: {
    compute: ['#f9a13c', '#d45b07'], containers: ['#f9a13c', '#d45b07'], storage: ['#9fc43a', '#4f7f12'], database: ['#e24fe6', '#9a1fb0'], integration: ['#ff5c9d', '#c4145f'], network: ['#a678ff', '#6a33d6'],
    security: ['#f2647c', '#bd1f3a'], ops: ['#ff5c9d', '#c4145f'], analytics: ['#a678ff', '#6a33d6'], dev: ['#7c8cff', '#3a4bd0'], ai: ['#3fd6b4', '#067f68'], general: ['#8392a8', '#4a5870'],
  },
  azure: {
    compute: ['#5ec7ff', '#0b6fd0'], containers: ['#b08cff', '#6a35c9'], storage: ['#4fd5c8', '#0c8a86'], database: ['#5aa9ff', '#0a56b8'], integration: ['#6ee06f', '#2f8f2c'], network: ['#7be0ff', '#1786b8'],
    security: ['#ffd65a', '#d18a00'], ops: ['#b6ec5e', '#5e9624'], analytics: ['#7f9bff', '#3247c8'], dev: ['#5ec7ff', '#0b6fd0'], ai: ['#8ef0d8', '#1a9c8a'], general: ['#9fb4cc', '#5b7390'],
  },
  gcp: {
    compute: ['#8ab4f8', '#1a66e0'], containers: ['#8ab4f8', '#1a66e0'], storage: ['#aecbfa', '#3b78e7'], database: ['#8ab4f8', '#1a5fd0'], integration: ['#a7d8b4', '#1e8e4a'], network: ['#aecbfa', '#4285f4'],
    security: ['#fde293', '#e8a400'], ops: ['#f6aea9', '#d93025'], analytics: ['#8ab4f8', '#1a73e8'], dev: ['#aecbfa', '#4285f4'], ai: ['#c6b6ff', '#6a4de0'], general: ['#bdc7d6', '#6b7a90'],
  },
  k8s: Object.fromEntries((['compute', 'containers', 'storage', 'database', 'integration', 'network', 'security', 'ops', 'analytics', 'dev', 'ai', 'general'] as Family[]).map((f) => [f, ['#6f9bff', '#2a5bd0']])) as Record<Family, [string, string]>,
  onprem: {
    compute: ['#7f93ad', '#3d4d66'], containers: ['#4fb7f0', '#1b6ca8'], storage: ['#c9a15a', '#7d5a1c'], database: ['#5fc7b0', '#1f7f6b'], integration: ['#e59a4a', '#9c5a10'], network: ['#8fa3bf', '#4b5f7d'],
    security: ['#e27b86', '#9c2f3d'], ops: ['#b7c66a', '#6b7a1f'], analytics: ['#8f9df0', '#4651b0'], dev: ['#b08cf0', '#6538b0'], ai: ['#5fd0b8', '#178a70'], general: ['#9aa9bd', '#556377'],
  },
};

/** Names other tools give the same services: Iconify's logos, Terraform's types, what people write. */
const ALIAS: Record<string, string> = {
  'logos:aws-rds': 'aws:rds', 'logos:aws-s3': 'aws:s3', 'logos:aws-lambda': 'aws:lambda', 'logos:aws-ec2': 'aws:ec2', 'logos:aws-ecs': 'aws:ecs', 'logos:aws-eks': 'aws:eks', 'logos:aws-fargate': 'aws:fargate', 'logos:aws-sqs': 'aws:sqs', 'logos:aws-sns': 'aws:sns', 'logos:aws-dynamodb': 'aws:dynamodb', 'logos:aws-api-gateway': 'aws:apigateway', 'logos:aws-cloudfront': 'aws:cloudfront', 'logos:aws-route53': 'aws:route53', 'logos:aws-elb': 'aws:alb', 'logos:aws-elasticache': 'aws:elasticache', 'logos:aws-cloudwatch': 'aws:cloudwatch', 'logos:aws-cognito': 'aws:cognito', 'logos:aws-kms': 'aws:kms', 'logos:aws-secrets-manager': 'aws:secretsmanager', 'logos:aws-vpc': 'aws:vpc', 'logos:aws-eventbridge': 'aws:eventbridge', 'logos:aws-step-functions': 'aws:stepfunctions', 'logos:aws-kinesis': 'aws:kinesis', 'logos:aws-redshift': 'aws:redshift', 'logos:aws-iam': 'aws:iam', 'logos:aws-ses': 'aws:ses', 'logos:aws-msk': 'aws:msk', 'logos:aws-mq': 'aws:mq', 'logos:aws-waf': 'aws:waf', 'logos:aws-aurora': 'aws:aurora', 'logos:aws-documentdb': 'aws:documentdb', 'logos:aws-neptune': 'aws:neptune', 'logos:aws-athena': 'aws:athena', 'logos:aws-glue': 'aws:glue', 'logos:aws-codepipeline': 'aws:codepipeline',
  'logos:kubernetes': 'k8s:cluster', 'logos:docker-icon': 'onprem:docker', 'logos:docker': 'onprem:docker', 'logos:google-cloud-run': 'gcp:run', 'logos:google-cloud-functions': 'gcp:functions', 'logos:google-cloud': 'gcp:project', 'logos:microsoft-azure': 'azure:group', 'logos:azure-icon': 'azure:group',
  'pd:process': 'process', 'pd:datastore': 'database', 'pd:application': 'system', 'pd:domain': 'domain', 'pd:module': 'module', 'pd:technology': 'technology', 'pd:service': 'service', 'pd:external': 'external', 'pd:guide': 'document', 'pd:decision': 'document',
};

export interface Icon { /** what goes inside an svg of 24 by 24 */ body: string; tile?: [string, string]; shape?: 'square' | 'hepta' | 'bare'; label?: string; provider?: Provider; /** a store: a drum, seen from a corner */ round?: boolean }
export interface Logo { v: string; s: string }

/** The icon a name asks for: `aws:rds`, a glyph's name, or one of the names other tools use. */
export function iconOf(name: string | undefined): Icon | undefined {
  if (!name) return undefined;
  const key = ALIAS[name] ?? name, [p, s] = key.split(':') as [Provider, string | undefined];
  const svc = s !== undefined ? SERVICES[p]?.[s] : undefined;
  if (svc) return { body: GLYPHS[svc[2]], tile: DRESS[p][svc[1]], shape: p === 'k8s' ? 'hepta' : p === 'azure' ? 'bare' : 'square', label: svc[0], provider: p, ...(svc[1] === 'database' ? { round: true } : {}) };
  const glyph = GLYPHS[s ?? p];
  return glyph ? { body: glyph } : undefined;
}
export const serviceLabel = (name: string): string | undefined => iconOf(name)?.label;
