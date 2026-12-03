/** How each piece is deployed, as the repos declare it: Kubernetes, Terraform, else the compose that deploys. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { deployMap, Graph, initWorkspace, saveIac } from '../src/index.ts';

const setup = (files: Record<string, string>, nodes: unknown[]) => {
  const tmp = mkdtempSync(join(tmpdir(), 'laru-dm-')), root = join(tmp, 'shop');
  for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), c); }
  const ws = initWorkspace(join(tmp, 'ws'), { app: 'shop' });
  ws.checkouts = { shop: root };
  return { ws, g: new Graph({ nodes, facts: [], repos: [] } as never) };
};
const node = (id: string, o: object = {}) => ({ id, type: { svc: 'service', ds: 'datastore', ext: 'external' }[id.split(':')[0]], name: id.split(':')[1], ...o });

test('a compose that deploys: its image or its Dockerfile, its limits, what it publishes outside and on this machine only, what fails', () => {
  const { ws, g } = setup({
    'docker-compose.yml': 'services:\n  db:\n    image: postgres:16\n    ports: ["5432:5432", "127.0.0.1:9000:9000"]\n    healthcheck: { test: "pg_isready" }\n  web:\n    build: { context: ./api, dockerfile: Dockerfile.prod }\n    mem_limit: 512m\n    cpus: 1\n    restart: always\n    deploy: { replicas: 2 }\n    ports:\n      - { published: 8080, target: 80, host_ip: 127.0.0.1 }\n      - "90"\n  other:\n    image: x\n',
    'docker-compose.dev.yml': 'services:\n  cache:\n    image: redis:7\n',
    'compose.broken.yml': 'services: [\n',
    '.github/workflows/cd.yml': 'name: cd\non: push\njobs:\n  ship:\n    runs-on: x\n    environment: prod\n    steps:\n      - run: kubectl apply -f k8s\n',
  }, [node('ds:db'), node('svc:api', { repo: 'shop', attrs: { dir: 'api' } }), node('ds:cache'), node('ext:stripe')]);
  saveIac(ws, { at: '2026-12-01', repos: ['shop'], files: 2, errors: [], issues: [
    { repo: 'shop', file: 'api/Dockerfile.prod', id: 'DS-1', title: 'a', severity: 'LOW', message: 'a', by: 'trivy' },
    { repo: 'shop', file: 'docker-compose.yml', id: 'LARU-DC-001', title: 'b', severity: 'HIGH', message: 'web: runs privileged', resolution: 'Remove it', by: 'laru' },
    { repo: 'shop', file: 'docker-compose.yml', id: 'LARU-DC-007', title: 'c', severity: 'HIGH', message: 'db: writes a secret', by: 'laru' }] });
  const m = deployMap(ws, g, [{ key: 'z', type: 'zone-exposed', subject: 'ds:db', severity: 'error', message: '' }]);
  assert.deepEqual(Object.keys(m.nodes).sort(), ['ds:db', 'svc:api'], 'a compose for development deploys nothing; one that does not parse is left out');
  const { issues, ...db } = m.nodes['ds:db'];
  assert.deepEqual(db, { by: 'compose', file: 'docker-compose.yml', image: 'postgres:16', ports: [5432], local: [9000], health: true, exposed: true });
  assert.deepEqual(issues.map((i) => i.id), ['LARU-DC-007']);
  const api = m.nodes['svc:api'];
  assert.deepEqual([api.build, api.replicas, api.memory, api.cpu, api.restart, api.ports, api.local, api.health, api.exposed], ['api/Dockerfile.prod', 2, '512m', '1', 'always', [], [8080], false, false], 'found by the folder it is built from');
  assert.deepEqual(api.issues.map((i) => i.id), ['LARU-DC-001', 'DS-1'], 'the gravest first');
  assert.deepEqual(m.pipelines, [{ file: '.github/workflows/cd.yml', repo: 'shop', tool: 'github', tested: false }]);
});

test('Kubernetes and Terraform say it before a compose; a production compose before the others; a Service that leaves the cluster publishes', () => {
  const { ws, g } = setup({
    'k8s/api.yaml': 'apiVersion: apps/v1\nkind: Deployment\nmetadata: { name: api }\nspec:\n  replicas: 3\n  template:\n    metadata: { labels: { app: api } }\n    spec:\n      containers:\n        - name: api\n          image: acme/api:1.2\n          resources: { limits: { memory: 1Gi, cpu: 500m } }\n---\napiVersion: v1\nkind: Service\nmetadata: { name: api }\nspec: { type: LoadBalancer, selector: { app: api }, ports: [{ port: 443, targetPort: 8080 }] }\n',
    'k8s/job.yaml': 'apiVersion: apps/v1\nkind: Deployment\nmetadata: { name: unknown }\nspec:\n  template:\n    spec:\n      containers: [{ name: unknown, image: "u:1" }]\n',
    'docker-compose.prod.yml': 'services:\n  api: { image: "api:compose" }\n  queue: { image: "rabbitmq:3" }\n',
    'docker-compose.yml': 'services:\n  queue: { image: "rabbitmq:dev" }\n',
  }, [node('svc:api', { repo: 'shop' }), node('ds:queue'), node('ds:files', { attrs: { terraform: 'aws_s3_bucket.files (shop:main.tf:12)' } })]);
  const m = deployMap(ws, g, []);
  const api = m.nodes['svc:api'];
  assert.deepEqual([api.by, api.kind, api.image, api.replicas, api.memory, api.cpu, api.ports], ['kubernetes', 'Deployment', 'acme/api:1.2', 3, '1Gi', '500m', [443]]);
  assert.deepEqual([m.nodes['ds:queue'].image, m.nodes['ds:queue'].file], ['rabbitmq:3', 'docker-compose.prod.yml']);
  assert.deepEqual([m.nodes['ds:files'].by, m.nodes['ds:files'].kind, m.nodes['ds:files'].file], ['terraform', 'aws_s3_bucket', 'main.tf:12']);
  assert.deepEqual(deployMap(ws, null, []).nodes, {}, 'with no map there is nothing to place');
});
