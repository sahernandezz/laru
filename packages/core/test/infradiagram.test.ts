import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { iconOf, sceneOf } from '@laru/diagrams';
import { infraDiagram, readIacSources, type InfraRead } from '../src/index.ts';

const ws = { title: 'Shop', docsLanguage: 'en', checkouts: {} } as unknown as Parameters<typeof infraDiagram>[0];
const none: InfraRead = { iac: { res: [], regions: {}, files: [] }, k8s: [], compose: [], inventories: [] };
const read = (...files: Array<[string, string]>) => ({ ...none, iac: readIacSources(files.map(([file, text]) => ({ repo: 'infra', file, text }))) });
/** A diagram as its arrows (`a > b :5432`, `~` when it is only allowed) and where each piece is. */
function told(r: InfraRead, pick?: string) {
  const d = infraDiagram(ws, null, pick, r), m = d.model!, name = (id?: string) => m.nodes.find((n) => n.id === id)?.name ?? '';
  for (const n of m.nodes) if (n.icon && !n.icon.startsWith('group:')) assert.ok(iconOf(n.icon), `${n.icon} has its icon`);
  assert.ok(sceneOf(m).edges.every((e) => e.points.length > 1), 'every arrow is drawn');
  return { ...d, m, at: Object.fromEntries(m.nodes.map((n) => [n.name, name(n.parent)])), arrows: m.edges.map((e) => `${name(e.from)} > ${name(e.to)}${e.label ? ` ${e.label}` : ''}${e.dashed ? ' ~' : ''}`).sort(), by: (n: string) => m.nodes.find((x) => x.name === n)! };
}

const AWS = `provider "aws" {
  region = "us-east-1"
}
locals { name = "shop" }
resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16"
  tags = { Name = "shop-vpc" }
}
resource "aws_subnet" "public" {
  count                   = 2
  vpc_id                  = aws_vpc.main.id
  cidr_block              = "10.0.1.0/24"
  map_public_ip_on_launch = true
}
resource "aws_subnet" "private" {
  count      = 2
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.0.10.0/24"
}
resource "aws_subnet" "data" {
  count      = 2
  vpc_id     = aws_vpc.main.id
  cidr_block = "10.0.20.0/24"
}
resource "aws_nat_gateway" "nat" {
  subnet_id = aws_subnet.public[0].id
  tags = { Name = "nat" }
}
resource "aws_security_group" "alb" {
  vpc_id = aws_vpc.main.id
}
resource "aws_security_group" "app" {
  vpc_id = aws_vpc.main.id
  ingress {
    from_port       = 8080
    to_port         = 8080
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
}
resource "aws_security_group" "db" {
  vpc_id = aws_vpc.main.id
}
resource "aws_security_group_rule" "db_from_app" {
  type                     = "ingress"
  from_port                = 5432
  to_port                  = 5432
  security_group_id        = aws_security_group.db.id
  source_security_group_id = aws_security_group.app.id
}
resource "aws_lb" "web" {
  name            = "shop-alb"
  subnets         = aws_subnet.public[*].id
  security_groups = [aws_security_group.alb.id]
}
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.web.arn
  port              = 443
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.orders.arn
  }
}
resource "aws_lb_target_group" "orders" {
  vpc_id = aws_vpc.main.id
}
resource "aws_lb_target_group" "catalog" {
  vpc_id = aws_vpc.main.id
}
resource "aws_lb_listener_rule" "catalog" {
  listener_arn = aws_lb_listener.https.arn
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.catalog.arn
  }
}
resource "aws_ecs_cluster" "shop" {
  name = "shop"
}
resource "aws_ecs_task_definition" "orders" {
  family                   = "orders"
  cpu                      = "512"
  memory                   = "1024"
  requires_compatibilities = ["FARGATE"]
  task_role_arn            = aws_iam_role.orders.arn
  container_definitions = jsonencode([{
    name  = "orders"
    image = "ghcr.io/acme/orders:1.4.0"
    environment = [
      { name = "DB_HOST", value = aws_db_instance.orders.address },
      { name = "REDIS", value = aws_elasticache_replication_group.sessions.primary_endpoint_address }
    ]
  }])
}
resource "aws_ecs_service" "orders" {
  name            = "orders"
  cluster         = aws_ecs_cluster.shop.id
  task_definition = aws_ecs_task_definition.orders.arn
  desired_count   = 3
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = aws_subnet.private[*].id
    security_groups = [aws_security_group.app.id]
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.orders.arn
    container_name   = "orders"
    container_port   = 8080
  }
}
resource "aws_ecs_task_definition" "catalog" {
  family                   = "catalog"
  requires_compatibilities = ["FARGATE"]
  container_definitions = jsonencode([{ name = "catalog", image = "ghcr.io/acme/catalog:2.0.0" }])
}
resource "aws_ecs_service" "catalog" {
  name            = "catalog"
  cluster         = aws_ecs_cluster.shop.id
  task_definition = aws_ecs_task_definition.catalog.arn
  desired_count   = 2
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = aws_subnet.private[*].id
    security_groups = [aws_security_group.app.id]
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.catalog.arn
    container_name   = "catalog"
    container_port   = 8080
  }
}
resource "aws_db_subnet_group" "db" {
  subnet_ids = aws_subnet.data[*].id
}
resource "aws_db_instance" "orders" {
  identifier             = "orders-db"
  engine                 = "postgres"
  engine_version         = "16.4"
  instance_class         = "db.r6g.large"
  allocated_storage      = 100
  multi_az               = true
  storage_encrypted      = true
  db_subnet_group_name   = aws_db_subnet_group.db.name
  vpc_security_group_ids = [aws_security_group.db.id]
}
resource "aws_elasticache_subnet_group" "redis" {
  subnet_ids = aws_subnet.data[*].id
}
resource "aws_elasticache_replication_group" "sessions" {
  replication_group_id = "sessions"
  engine               = "redis"
  node_type            = "cache.t4g.small"
  subnet_group_name    = aws_elasticache_subnet_group.redis.name
}
resource "aws_sqs_queue" "orders" {
  name = "order-events"
}
resource "aws_sns_topic" "orders" {
  name = "order-placed"
}
resource "aws_sns_topic_subscription" "orders" {
  topic_arn = aws_sns_topic.orders.arn
  protocol  = "sqs"
  endpoint  = aws_sqs_queue.orders.arn
}
resource "aws_lambda_function" "notifier" {
  function_name = "notifier"
  runtime       = "nodejs22.x"
  memory_size   = 256
  role          = aws_iam_role.notifier.arn
}
resource "aws_lambda_event_source_mapping" "notifier" {
  event_source_arn = aws_sqs_queue.orders.arn
  function_name    = aws_lambda_function.notifier.arn
}
resource "aws_iam_role" "notifier" { name = "notifier" }
resource "aws_iam_role_policy" "notifier" {
  role   = aws_iam_role.notifier.id
  policy = jsonencode({ Statement = [{ Action = ["dynamodb:PutItem"], Resource = aws_dynamodb_table.mails.arn }] })
}
resource "aws_iam_role" "orders" { name = "orders" }
resource "aws_iam_role_policy" "orders" {
  role   = aws_iam_role.orders.id
  policy = data.aws_iam_policy_document.orders.json
}
data "aws_iam_policy_document" "orders" {
  statement {
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.orders.arn]
  }
}
resource "aws_dynamodb_table" "mails" { name = "mails" }
resource "aws_s3_bucket" "assets" { bucket = "shop-assets" }
resource "aws_cloudfront_distribution" "cdn" {
  aliases = ["shop.example.com"]
  origin { domain_name = aws_s3_bucket.assets.bucket_regional_domain_name }
  origin { domain_name = aws_lb.web.dns_name }
  web_acl_id = aws_wafv2_web_acl.waf.arn
}
resource "aws_wafv2_web_acl" "waf" { name = "shop-waf" }
resource "aws_route53_zone" "main" { name = "example.com" }
resource "aws_route53_record" "shop" {
  zone_id = aws_route53_zone.main.zone_id
  name    = "shop.example.com"
  alias { name = aws_cloudfront_distribution.cdn.domain_name }
}`;

test('AWS: each piece in its tier, its cluster or its region, and who reaches whom from what the code joins', () => {
  const d = told(read(['main.tf', AWS]));
  assert.deepEqual([d.mode, d.sources.map((s) => s.label)], ['aws', ['AWS · Terraform']]);
  assert.deepEqual(['VPC shop-vpc', 'Public subnets', 'shop-alb', 'ECS · shop', 'orders', 'orders-db', 'sessions', 'notifier', 'shop-assets', 'cdn', 'example.com'].map((n) => d.at[n]),
    ['Region us-east-1', 'VPC shop-vpc', 'Public subnets', 'Private subnets', 'ECS · shop', 'Data subnets', 'Data subnets', 'Region us-east-1', 'Region us-east-1', 'AWS', 'AWS']);
  assert.deepEqual(d.arrows, [
    'Users > example.com DNS', 'catalog > orders-db :5432 ~', 'cdn > shop-alb', 'cdn > shop-assets', 'example.com > cdn', 'notifier > mails ~', 'order-events > notifier triggers', 'order-placed > order-events delivers',
    'orders > order-placed ~', 'orders > orders-db :5432', 'orders > sessions :6379', 'shop-alb > catalog :443', 'shop-alb > orders :443', 'shop-waf > cdn protects',
  ]);
  assert.deepEqual([d.by('orders').icon, d.by('orders').badge?.text, d.by('orders-db').badge?.text, d.by('orders-db').technology], ['aws:fargate', '×3', 'Multi-AZ', 'postgres 16.4']);
  const facts = Object.fromEntries(d.by('orders').facts!);
  assert.deepEqual([facts.cpu, facts.memory, facts.replicas, facts.type], ['512', '1024', '3', 'aws_ecs_service.orders'], 'a service is sized by its task');
  assert.ok(!d.m.nodes.some((n) => /role|policy|subnet group/i.test(n.name)), 'what only holds others together does not draw');
});

test('Azure: the resource group, the network and its subnets; Front Door before the gateway', () => {
  const d = told(read(['main.tf', `provider "azurerm" {
  features {}
}
resource "azurerm_resource_group" "shop" {
  name     = "rg-shop-prod"
  location = "West Europe"
}
resource "azurerm_virtual_network" "shop" {
  name                = "vnet-shop"
  address_space       = ["10.1.0.0/16"]
  resource_group_name = azurerm_resource_group.shop.name
  location            = azurerm_resource_group.shop.location
}
resource "azurerm_subnet" "gateway" {
  name                 = "snet-gateway"
  virtual_network_name = azurerm_virtual_network.shop.name
  resource_group_name  = azurerm_resource_group.shop.name
}
resource "azurerm_subnet" "apps" {
  name                 = "snet-apps"
  virtual_network_name = azurerm_virtual_network.shop.name
  resource_group_name  = azurerm_resource_group.shop.name
}
resource "azurerm_subnet" "data" {
  name                 = "snet-data"
  virtual_network_name = azurerm_virtual_network.shop.name
  resource_group_name  = azurerm_resource_group.shop.name
}
resource "azurerm_application_gateway" "gw" {
  name                = "agw-shop"
  resource_group_name = azurerm_resource_group.shop.name
  gateway_ip_configuration {
    name      = "ip"
    subnet_id = azurerm_subnet.gateway.id
  }
  backend_address_pool {
    name  = "aks"
    fqdns = [azurerm_linux_web_app.portal.default_hostname]
  }
}
resource "azurerm_service_plan" "plan" {
  name                = "plan-shop"
  resource_group_name = azurerm_resource_group.shop.name
  sku_name            = "P1v3"
}
resource "azurerm_linux_web_app" "portal" {
  name                      = "app-portal"
  resource_group_name       = azurerm_resource_group.shop.name
  service_plan_id           = azurerm_service_plan.plan.id
  virtual_network_subnet_id = azurerm_subnet.apps.id
  app_settings = {
    DB    = azurerm_postgresql_flexible_server.db.fqdn
    REDIS = azurerm_redis_cache.cache.hostname
    KV    = azurerm_key_vault.kv.vault_uri
    BUS   = azurerm_servicebus_namespace.bus.endpoint
  }
}
resource "azurerm_linux_function_app" "orders" {
  name                = "func-orders"
  resource_group_name = azurerm_resource_group.shop.name
  service_plan_id     = azurerm_service_plan.plan.id
  app_settings = {
    BUS    = azurerm_servicebus_namespace.bus.endpoint
    COSMOS = azurerm_cosmosdb_account.docs.endpoint
  }
  storage_account_name = azurerm_storage_account.files.name
}
resource "azurerm_postgresql_flexible_server" "db" {
  name                = "psql-shop"
  resource_group_name = azurerm_resource_group.shop.name
  version             = "16"
  sku_name            = "GP_Standard_D2s_v3"
  delegated_subnet_id = azurerm_subnet.data.id
}
resource "azurerm_redis_cache" "cache" {
  name                = "redis-shop"
  resource_group_name = azurerm_resource_group.shop.name
  sku_name            = "Standard"
  subnet_id           = azurerm_subnet.data.id
}
resource "azurerm_cosmosdb_account" "docs" {
  name                = "cosmos-shop"
  resource_group_name = azurerm_resource_group.shop.name
}
resource "azurerm_storage_account" "files" {
  name                = "stshopfiles"
  resource_group_name = azurerm_resource_group.shop.name
}
resource "azurerm_servicebus_namespace" "bus" {
  name                = "sb-shop"
  resource_group_name = azurerm_resource_group.shop.name
  sku                 = "Standard"
}
resource "azurerm_key_vault" "kv" {
  name                = "kv-shop"
  resource_group_name = azurerm_resource_group.shop.name
}
resource "azurerm_cdn_frontdoor_profile" "fd" {
  name                = "fd-shop"
  resource_group_name = azurerm_resource_group.shop.name
}
resource "azurerm_cdn_frontdoor_endpoint" "fd" {
  name                     = "shop"
  cdn_frontdoor_profile_id = azurerm_cdn_frontdoor_profile.fd.id
}
resource "azurerm_cdn_frontdoor_origin_group" "fd" {
  cdn_frontdoor_profile_id = azurerm_cdn_frontdoor_profile.fd.id
}
resource "azurerm_cdn_frontdoor_origin" "gw" {
  cdn_frontdoor_origin_group_id = azurerm_cdn_frontdoor_origin_group.fd.id
  host_name                     = azurerm_application_gateway.gw.name
}`]));
  assert.equal(d.mode, 'azure');
  assert.deepEqual(['rg-shop-prod', 'VNet vnet-shop', 'agw-shop', 'app-portal', 'psql-shop', 'func-orders', 'fd-shop'].map((n) => d.at[n]), ['Azure · West Europe', 'rg-shop-prod', 'Subnet snet-gateway', 'Subnet snet-apps', 'Subnet snet-data', 'rg-shop-prod', 'Azure · West Europe']);
  assert.deepEqual(d.arrows, ['Users > fd-shop HTTPS', 'agw-shop > app-portal', 'app-portal > kv-shop', 'app-portal > psql-shop :5432', 'app-portal > redis-shop :6379', 'app-portal > sb-shop', 'fd-shop > agw-shop', 'func-orders > cosmos-shop', 'func-orders > sb-shop', 'func-orders > stshopfiles']);
});

test('Google Cloud: a load balancer through its proxy, map and backends to what serves, with what protects it', () => {
  const d = told(read(['main.tf', `provider "google" {
  project = "acme-shop"
  region  = "europe-west1"
}
resource "google_compute_network" "vpc" {
  name = "shop-vpc"
}
resource "google_compute_subnetwork" "apps" {
  name          = "apps"
  ip_cidr_range = "10.2.0.0/20"
  network       = google_compute_network.vpc.id
}
resource "google_container_cluster" "gke" {
  name       = "shop-gke"
  network    = google_compute_network.vpc.id
  subnetwork = google_compute_subnetwork.apps.id
}
resource "google_container_node_pool" "main" {
  name       = "main-pool"
  cluster    = google_container_cluster.gke.name
  node_count = 3
  node_config { machine_type = "e2-standard-4" }
}
resource "google_compute_global_forwarding_rule" "https" {
  name   = "shop-https"
  target = google_compute_target_https_proxy.https.id
}
resource "google_compute_target_https_proxy" "https" {
  url_map = google_compute_url_map.map.id
}
resource "google_compute_url_map" "map" {
  default_service = google_compute_backend_service.api.id
  path_matcher { default_service = google_compute_backend_bucket.site.id }
}
resource "google_compute_backend_bucket" "site" { bucket_name = google_storage_bucket.site.name }
resource "google_compute_backend_service" "api" {
  security_policy = google_compute_security_policy.armor.id
  backend { group = google_compute_region_network_endpoint_group.api.id }
}
resource "google_compute_region_network_endpoint_group" "api" {
  cloud_run { service = google_cloud_run_v2_service.api.name }
}
resource "google_compute_security_policy" "armor" { name = "shop-armor" }
resource "google_cloud_run_v2_service" "api" {
  name     = "api"
  location = "europe-west1"
  template {
    containers {
      image = "europe-docker.pkg.dev/acme/shop/api:1.2.0"
      env {
        name  = "DB"
        value = google_sql_database_instance.db.connection_name
      }
      env {
        name  = "TOPIC"
        value = google_pubsub_topic.orders.name
      }
    }
  }
}
resource "google_sql_database_instance" "db" {
  name             = "shop-db"
  database_version = "POSTGRES_16"
  settings {
    tier = "db-custom-2-8192"
    ip_configuration { private_network = google_compute_network.vpc.id }
  }
}
resource "google_redis_instance" "cache" {
  name               = "sessions"
  memory_size_gb     = 2
  authorized_network = google_compute_network.vpc.id
}
resource "google_pubsub_topic" "orders" { name = "order-placed" }
resource "google_pubsub_subscription" "mailer" {
  name  = "mailer"
  topic = google_pubsub_topic.orders.id
  push_config { push_endpoint = google_cloudfunctions2_function.mailer.url }
}
resource "google_cloudfunctions2_function" "mailer" {
  name = "mailer"
  service_config { environment_variables = { BQ = google_bigquery_dataset.events.dataset_id, R = google_redis_instance.cache.host } }
}
resource "google_bigquery_dataset" "events" { dataset_id = "events" }
resource "google_storage_bucket" "site" { name = "shop-site" }`]));
  assert.equal(d.mode, 'gcp');
  assert.deepEqual(['main-pool', 'GKE · shop-gke', 'shop-db', 'api'].map((n) => d.at[n]), ['GKE · shop-gke', 'Subnet apps', 'VPC shop-vpc', 'Region europe-west1']);
  assert.deepEqual(d.arrows, ['Users > shop-https HTTPS', 'api > order-placed', 'api > shop-db :5432', 'mailer > events', 'mailer > sessions :6379', 'order-placed > mailer delivers', 'shop-armor > shop-https protects', 'shop-https > api', 'shop-https > shop-site']);
});

test('two clouds are two frames; one resource two environments declare is one, production\'s', () => {
  const bucket = (env: string) => `resource "aws_s3_bucket" "assets" {\n  bucket = "${env}-assets"\n}\n`;
  const d = told(read(['envs/dev/main.tf', bucket('dev')], ['envs/prod/main.tf', bucket('prod')], ['gcp.tf', 'resource "google_storage_bucket" "logs" {\n  name = "logs"\n}\n']));
  assert.deepEqual([d.mode, d.sources[0].label], ['multi', 'AWS + Google Cloud · Terraform']);
  assert.deepEqual(d.m.nodes.filter((n) => n.shape !== 'group').map((n) => n.name).sort(), ['logs', 'prod-assets']);
  // modules that reuse a label are resources apart
  assert.equal(told(read(['modules/a/main.tf', bucket('a')], ['modules/b/main.tf', bucket('b')])).m.nodes.filter((n) => n.shape !== 'group').length, 2);
});

test('a local module is followed through its variables and outputs, and one of the registry is the piece it makes', () => {
  const d = told(read(
    ['main.tf', 'module "vpc" {\n  source = "terraform-aws-modules/vpc/aws"\n  cidr = "10.0.0.0/16"\n  public_subnets = ["10.0.1.0/24"]\n  private_subnets = ["10.0.2.0/24"]\n}\nmodule "db" {\n  source = "./modules/db"\n  subnets = module.vpc.private_subnets\n}\nresource "aws_lambda_function" "api" {\n  function_name = "api"\n  environment {\n    variables = { DB = module.db.host }\n  }\n}\n'],
    ['modules/db/main.tf', 'variable "subnets" {}\nresource "aws_db_subnet_group" "this" {\n  subnet_ids = var.subnets\n}\nresource "aws_db_instance" "this" {\n  identifier = "shop"\n  engine = "mysql"\n  db_subnet_group_name = aws_db_subnet_group.this.name\n  publicly_accessible = true\n}\noutput "host" {\n  value = aws_db_instance.this.address\n}\n'],
  ));
  assert.deepEqual(d.arrows, ['api > shop :3306']);
  assert.equal(d.at.shop, 'VPC 10.0.0.0/16');
  assert.deepEqual(d.by('shop').badge, { text: 'public', tone: 'warn' });
});

test('SAM and CloudFormation: what calls each function, and what it uses', () => {
  const d = told(read(['template.yaml', `AWSTemplateFormatVersion: '2010-09-09'
Transform: AWS::Serverless-2016-10-31
Resources:
  Api:
    Type: AWS::Serverless::Api
    Properties: { StageName: prod }
  OrdersFunction:
    Type: AWS::Serverless::Function
    Properties:
      FunctionName: orders
      Runtime: python3.13
      MemorySize: 512
      Environment: { Variables: { TABLE: !Ref OrdersTable, QUEUE: !Ref MailQueue } }
      Events:
        Post: { Type: Api, Properties: { RestApiId: !Ref Api, Path: /orders, Method: post } }
  MailerFunction:
    Type: AWS::Serverless::Function
    Properties:
      FunctionName: mailer
      Runtime: python3.13
      Events:
        Queue: { Type: SQS, Properties: { Queue: !GetAtt MailQueue.Arn } }
  OrdersTable: { Type: AWS::DynamoDB::Table, Properties: { TableName: orders } }
  MailQueue: { Type: AWS::SQS::Queue, Properties: { QueueName: mails } }`]));
  assert.deepEqual([d.mode, d.sources[0].label], ['aws', 'AWS · SAM']);
  assert.deepEqual(d.arrows, ['Api > orders', 'Users > Api HTTPS', 'mails > mailer triggers', 'orders > mails', 'orders > orders']);
  const net = told(read(['stack.json', JSON.stringify({ AWSTemplateFormatVersion: '2010-09-09', Resources: { Net: { Type: 'AWS::EC2::VPC', Properties: { CidrBlock: '10.0.0.0/16' } }, Pub: { Type: 'AWS::EC2::Subnet', Properties: { VpcId: { Ref: 'Net' }, MapPublicIpOnLaunch: true } }, Web: { Type: 'AWS::ElasticLoadBalancingV2::LoadBalancer', Properties: { Subnets: [{ Ref: 'Pub' }] } }, Tg: { Type: 'AWS::ElasticLoadBalancingV2::TargetGroup', Properties: { VpcId: { Ref: 'Net' }, Targets: [{ Id: { Ref: 'Vm' } }] } }, L: { Type: 'AWS::ElasticLoadBalancingV2::Listener', Properties: { LoadBalancerArn: { Ref: 'Web' }, Port: 443, DefaultActions: [{ TargetGroupArn: { Ref: 'Tg' } }] } }, Vm: { Type: 'AWS::EC2::Instance', Properties: { InstanceType: 't3.small', SubnetId: { Ref: 'Pub' } } } } })]));
  assert.deepEqual([net.sources[0].label, net.at.Web, net.arrows], ['AWS · CloudFormation', 'Public subnet', ['Users > Web HTTPS', 'Web > Vm :443']]);
});

test('Bicep and ARM: an Azure read from its own languages', () => {
  const b = told(read(['main.bicep', `param location string = 'westeurope'
resource vnet 'Microsoft.Network/virtualNetworks@2023-04-01' = {
  name: 'vnet-shop'
  location: location
  properties: {
    subnets: [
      {
        name: 'snet-apps'
        properties: {
          addressPrefix: '10.0.1.0/24'
        }
      }
    ]
  }
}
resource plan 'Microsoft.Web/serverfarms@2023-01-01' = {
  name: 'plan'
}
resource site 'Microsoft.Web/sites@2023-01-01' = {
  name: 'app-shop'
  properties: {
    serverFarmId: plan.id
    siteConfig: {
      appSettings: [
        {
          name: 'DB'
          value: db.properties.fullyQualifiedDomainName
        }
      ]
    }
  }
}
resource db 'Microsoft.DBforPostgreSQL/flexibleServers@2023-03-01-preview' = {
  name: 'psql-shop'
}`]));
  assert.deepEqual([b.mode, b.sources[0].label, b.arrows], ['azure', 'Azure · Bicep', ['app-shop > psql-shop :5432']]);
  const a = told(read(['azuredeploy.json', JSON.stringify({ $schema: 'https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#', resources: [{ type: 'Microsoft.Web/sites', kind: 'functionapp', name: "[parameters('fn')]", location: 'westeurope', properties: { siteConfig: { appSettings: [{ name: 'SB', value: "[resourceId('Microsoft.ServiceBus/namespaces', parameters('bus'))]" }] } } }, { type: 'Microsoft.ServiceBus/namespaces', name: "[parameters('bus')]", sku: { name: 'Standard' } }] })]));
  assert.deepEqual([a.sources[0].label, a.arrows, a.by('fn').icon], ['Azure · ARM', ['fn > bus'], 'azure:functions']);
});

test('CDK and Pulumi: what the program constructs, what it grants and what triggers what', () => {
  const c = told(read(['lib/stack.ts', `import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as s3 from 'aws-cdk-lib/aws-s3';
export class Shop extends Stack {
  constructor(scope, id) {
    const vpc = new ec2.Vpc(this, 'Vpc', { maxAzs: 2 });
    const cluster = new ecs.Cluster(this, 'Cluster', { vpc });
    const db = new rds.DatabaseInstance(this, 'OrdersDb', { engine: rds.DatabaseInstanceEngine.postgres({}), vpc });
    const queue = new sqs.Queue(this, 'Mails');
    const bucket = new s3.Bucket(this, 'Files');
    const api = new ecs.FargateService(this, 'Api', { cluster, desiredCount: 2 });
    const mailer = new lambda.Function(this, 'Mailer', { runtime: lambda.Runtime.NODEJS_22_X, environment: { BUCKET: bucket.bucketName } });
    queue.grantSendMessages(api);
    db.grantConnect(api);
    bucket.grantRead(mailer);
    mailer.addEventSource(new SqsEventSource(queue));
  }
}`]));
  assert.deepEqual([c.sources[0].label, c.at.Api, c.by('Api').icon], ['AWS · CDK', 'ECS · Cluster', 'aws:fargate']);
  assert.deepEqual(c.arrows, ['Api > Mails', 'Api > OrdersDb', 'Mailer > Files', 'Mails > Mailer triggers']);
  const p = told(read(['index.ts', 'import * as gcp from "@pulumi/gcp";\nconst db = new gcp.sql.DatabaseInstance("db", { databaseVersion: "POSTGRES_16" });\nconst api = new gcp.cloudrunv2.Service("api", { template: { containers: [{ envs: [{ name: "DB", value: db.connectionName }] }] } });\n']));
  assert.deepEqual([p.mode, p.sources[0].label, p.arrows], ['gcp', 'Google Cloud · Pulumi', ['api > db :5432']]);
});

test('on-premise: a compose\'s networks, what it publishes, its volumes and who talks to whom; its production one first', () => {
  const compose = [{ repo: 'shop', file: 'docker-compose.dev.yml', text: 'services:\n  api: { image: "a:1" }\n' }, { repo: 'shop', file: 'docker-compose.prod.yml', text: `services:
  proxy:
    image: traefik:3.1
    ports: ["80:80", "443:443"]
    networks: [edge]
    depends_on: [web, api]
  web:
    build: ./web
    networks: [edge]
    environment: { API_URL: "http://api:8080" }
  api:
    image: ghcr.io/acme/api:1.4
    deploy: { replicas: 3, resources: { limits: { cpus: "1", memory: 512M } } }
    networks: [edge, data]
    environment: { DATABASE_URL: "jdbc:postgresql://db:5432/shop", REDIS_URL: "redis://cache:6379", KAFKA: "kafka:9092" }
    depends_on: [db, cache, kafka]
  worker:
    image: ghcr.io/acme/worker:1.4
    networks: [data]
    environment: { KAFKA: "kafka:9092", SMTP: "smtp://mail:25" }
    depends_on: [kafka, mail]
  db: { image: "postgres:16", networks: [data], volumes: ["pgdata:/var/lib/postgresql/data"] }
  cache: { image: "redis:7", networks: [data] }
  kafka: { image: "apache/kafka:3.8.0", networks: [data], volumes: ["kafka:/var/lib/kafka"] }
  mail: { image: "axllent/mailpit", networks: [data], ports: ["127.0.0.1:8025:8025"] }
networks:
  edge: {}
  data: { internal: true }
volumes: { pgdata: {}, kafka: {} }` }];
  const d = told({ ...none, compose });
  assert.deepEqual([d.mode, d.sources.map((s) => s.label)], ['onprem', ['docker-compose.prod.yml', 'docker-compose.dev.yml']]);
  assert.deepEqual(['proxy', 'api', 'db', 'Network edge', 'pgdata'].map((n) => d.at[n]), ['Network edge', 'Network edge', 'Network data · internal', 'Docker host', 'Docker host']);
  assert.deepEqual(d.arrows, ['Users > proxy :80, :443', 'api > cache :6379', 'api > db :5432', 'api > kafka :9092', 'db > pgdata ~', 'kafka > kafka ~', 'proxy > api', 'proxy > web', 'web > api :8080', 'worker > kafka :9092', 'worker > mail :25']);
  assert.deepEqual([d.by('db').icon, d.by('proxy').icon, d.by('web').icon, d.by('api').badge?.text], ['onprem:database', 'onprem:proxy', 'onprem:web', '×3']);
  assert.equal(told({ ...none, compose }, 'compose:shop:docker-compose.dev.yml').m.nodes.filter((n) => n.shape !== 'group').length, 1, 'another source is drawn when it is asked for');
  // a cloud is what it deploys to; its compose, what runs it on a machine
  assert.deepEqual(told({ ...read(['main.tf', AWS]), compose }).sources.map((s) => s.mode), ['aws', 'onprem', 'onprem']);
});

test('on-premise: the machines of an Ansible inventory by their groups; with nothing declared, no diagram', () => {
  const d = told({ ...none, inventories: [{ repo: 'ops', file: 'inventory.ini', text: '# prod\n[web]\nweb1 ansible_host=10.0.0.4\nweb2 ansible_host=10.0.0.5\n[db]\ndb1\n[web:vars]\nport=80\n' }] });
  assert.deepEqual(['web1', 'web2', 'db1'].map((n) => [d.at[n], d.by(n).technology]), [['web', '10.0.0.4'], ['web', '10.0.0.5'], ['db', 'db']]);
  assert.deepEqual(infraDiagram(ws, null, undefined, none), { mode: 'none', shown: '', sources: [], title: '', model: null });
});

test('Kubernetes runs in the only cluster its cloud declares; read from the checkouts as they are', () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-infra-')), put = (f: string, text: string) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); };
  put('main.tf', 'provider "aws" {\n  region = "eu-west-1"\n}\nresource "aws_eks_cluster" "shop" {\n  name = "shop"\n}\n');
  put('k8s/api.yaml', 'apiVersion: apps/v1\nkind: Deployment\nmetadata: { name: api, namespace: shop }\nspec:\n  replicas: 4\n  template:\n    metadata: { labels: { app: api } }\n    spec: { containers: [{ name: api, image: "shop/api:1" }] }\n---\napiVersion: v1\nkind: Service\nmetadata: { name: api, namespace: shop }\nspec: { type: LoadBalancer, selector: { app: api }, ports: [{ port: 80 }] }\n');
  put('src/app.ts', 'import "aws-cdk-lib";\nconst x = new s3.Bucket(this, "NotInfra");');
  put('compose.yml', 'services: {}\n');
  put('ops/cdk.json', '{}');
  put('ops/stack.ts', 'import * as s3 from "aws-cdk-lib/aws-s3";\nnew s3.Bucket(this, "Backups");\n');
  const d = infraDiagram({ ...ws, checkouts: { infra: dir, gone: join(dir, 'nowhere') } }, null), m = d.model!, name = (id?: string) => m.nodes.find((n) => n.id === id)?.name;
  assert.deepEqual([d.mode, d.sources.map((s) => s.label)], ['aws', ['AWS · Terraform, CDK · Kubernetes']]);
  assert.deepEqual([name(m.nodes.find((n) => n.name === 'Namespace · shop')!.parent), m.nodes.find((n) => n.name === 'api')!.badge?.text], ['EKS · shop', '×4']);
  assert.deepEqual(m.edges.map((e) => [name(e.from), name(e.to), e.label]), [['Users', 'api', 'LoadBalancer']]);
  assert.ok(m.nodes.some((n) => n.name === 'Backups') && !m.nodes.some((n) => n.name === 'NotInfra'), 'a program is read only under its CDK or Pulumi project');
});
