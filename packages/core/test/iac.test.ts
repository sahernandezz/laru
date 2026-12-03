/** The infrastructure's configuration, without Trivy: its report read back, Laru's compose checks, the findings and how they read. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { composeFilesIn, composeIssues, computeFindings, k8sIssues, iacLines, initWorkspace, readIac, readTrivyConfig, saveIac, securityContext, securityText, type IacRun } from '../src/index.ts';

const COMPOSE = `services:
  db:
    image: postgres
    environment:
      POSTGRES_PASSWORD: s3cr3t-of-the-repo
      POSTGRES_USER: shop
      DB_PASSWORD_FILE: /run/secrets/db
      API_TOKEN: \${API_TOKEN}
  api:
    build: .
    image: shop/api
    network_mode: host
    environment:
      - JWT_SECRET=written-here
  ci:
    image: jenkins/jenkins:lts
    privileged: true
    pid: host
    cap_add: [SYS_ADMIN]
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - { type: bind, source: ./data, target: /data }
  web:
    image: nginx@sha256:${'a'.repeat(64)}
  cache:
    image: redis:latest
`;

test('Laru\'s compose checks: what reaches the host, an image with no version, a secret written as a literal (never repeated)', () => {
  const xs = composeIssues('shop', 'docker-compose.yml', COMPOSE);
  assert.deepEqual(xs.map((x) => `${x.id} ${x.severity} ${x.line} ${x.message}`), [
    'LARU-DC-006 MEDIUM 3 db: runs postgres, with no version: each pull may bring another one',
    'LARU-DC-007 HIGH 4 db: writes POSTGRES_PASSWORD in the file: whoever reads the repo has it',
    'LARU-DC-003 HIGH 12 api: uses the host\'s network: it reaches and listens on everything the host does',
    'LARU-DC-007 HIGH 13 api: writes JWT_SECRET in the file: whoever reads the repo has it',
    'LARU-DC-001 HIGH 17 ci: runs privileged: it can do anything the host can',
    'LARU-DC-002 CRITICAL 20 ci: mounts Docker\'s socket: whoever controls it runs any container on the host, as root',
    'LARU-DC-004 HIGH 18 ci: shares the host\'s processes: it sees and signals them',
    'LARU-DC-005 HIGH 19 ci: adds SYS_ADMIN: close to privileged',
    'LARU-DC-006 MEDIUM 26 cache: runs redis:latest, with no version: each pull may bring another one',
  ]);
  assert.ok(!JSON.stringify(xs).includes('s3cr3t') && !JSON.stringify(xs).includes('written-here'), 'no secret value is repeated');
  assert.deepEqual(composeIssues('shop', 'x.yml', 'not: [compose'), [], 'what does not parse as compose has nothing to say');
  assert.deepEqual(composeIssues('shop', 'x.yml', 'version: "3"'), []);
});

test('a project\'s compose files, its dependencies left out', () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-iac-'));
  for (const d of ['deploy', 'node_modules/x', 'build']) mkdirSync(join(dir, d), { recursive: true });
  for (const f of ['docker-compose.yml', 'compose.prod.yaml', 'deploy/docker-compose.ci.yml', 'node_modules/x/docker-compose.yml', 'build/compose.yml', 'README.md']) writeFileSync(join(dir, f), 'services: {}');
  assert.deepEqual(composeFilesIn(dir), ['compose.prod.yaml', 'deploy/docker-compose.ci.yml', 'docker-compose.yml']);
  assert.deepEqual(composeFilesIn(join(dir, 'nowhere')), []);
});

test('Trivy\'s config report, the findings by severity, and how the check reads', async () => {
  const trivy = JSON.stringify({ Results: [
    { Target: 'api/Dockerfile', Misconfigurations: [
      { ID: 'DS-0002', Title: "Image user should not be 'root'", Message: 'Specify at least 1 USER command', Resolution: 'Add USER', Severity: 'HIGH', Status: 'FAIL' },
      { ID: 'DS-0026', Title: 'No HEALTHCHECK defined', Message: 'Add HEALTHCHECK', Severity: 'LOW', Status: 'FAIL', CauseMetadata: { StartLine: 1 } },
      { ID: 'DS-0001', Title: 'ok', Severity: 'MEDIUM', Status: 'PASS' },
    ] },
    { Target: 'k8s/deploy.yaml', Misconfigurations: [{ AVDID: 'AVD-KSV-0017', Title: 'Privileged', Message: 'privileged', Severity: 'weird', Status: 'FAIL' }] },
  ] });
  const t = readTrivyConfig(trivy, 'shop');
  assert.deepEqual(t.issues.map((i) => `${i.id} ${i.severity} ${i.file}:${i.line ?? '-'}`), ['DS-0002 HIGH api/Dockerfile:-', 'DS-0026 LOW api/Dockerfile:1', 'AVD-KSV-0017 LOW k8s/deploy.yaml:-']);
  assert.equal(t.files, 2);
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-iac-ws-')), { app: 'tienda', title: 'Tienda' });
  const run: IacRun = { at: '2026-12-02T10:00:00.000Z', repos: ['shop'], files: 3, errors: [{ repo: 'other', why: 'Trivy: no Docker' }], issues: [...t.issues, ...composeIssues('shop', 'docker-compose.yml', COMPOSE)] };
  saveIac(ws, run);
  assert.equal(readIac(ws)?.issues[0].severity, 'CRITICAL', 'kept the gravest first');
  const k = { pieces: [], byId: new Map(), issues: [] } as never;
  const f = (await computeFindings(ws, null, k)).filter((x) => x.type === 'iac-misconfig');
  assert.equal(f.length, 12);
  assert.deepEqual([f[0].severity, f[0].key], ['error', 'iac-misconfig:shop:docker-compose.yml:LARU-DC-002:20']);
  assert.equal(f.filter((x) => x.severity === 'info').length, 2);
  assert.match(f[0].message, /^shop:docker-compose\.yml:20 Docker's socket mounted \(LARU-DC-002, critical\): ci: mounts/);
  const lines = iacLines(readIac(ws));
  assert.match(lines[0], /3 files of shop, 12 failed checks \(1 critical, 7 high, 2 medium, 2 low\)$/);
  assert.equal(lines.at(-1), '- other: not read: Trivy: no Docker');
  assert.match(iacLines(undefined)[0], /not checked yet: laru security infra/);
  assert.match(securityText(securityContext(k, null, null, f, undefined, { infra: readIac(ws) })), /## Infrastructure configuration/);
  assert.match(iacLines({ ...run, issues: Array.from({ length: 33 }, () => run.issues[0]) }).at(-2)!, /^- and 3 more$/);
});

test('a Kubernetes Service of type LoadBalancer or NodePort takes what it selects outside the cluster: a store so reached is high', () => {
  const o = (kind: string, name: string, extra: Record<string, unknown> = {}) => ({ repo: 'shop', file: `k8s/${name}.yaml`, kind, name, namespace: 'default', labels: {}, ...extra }) as never;
  const objects = [
    o('StatefulSet', 'db', { labels: { app: 'db' }, containers: [{ name: 'pg', image: 'postgres:16', ports: [5432] }] }),
    o('Deployment', 'api', { labels: { app: 'api' }, containers: [{ name: 'api', image: 'shop/api:1', ports: [8080] }] }),
    o('Service', 'db-public', { labels: { app: 'db' }, type: 'LoadBalancer', ports: [{ port: 5432 }] }),
    o('Service', 'api', { labels: { app: 'api' }, type: 'NodePort', ports: [{ port: 80, target: 8080 }] }),
    o('Service', 'api-internal', { labels: { app: 'api' }, type: 'ClusterIP', ports: [{ port: 80 }] }),
    o('Service', 'nothing', { type: 'LoadBalancer' }),
  ];
  assert.deepEqual(k8sIssues(objects).map((i) => `${i.severity} ${i.file} ${i.message}`), [
    'HIGH k8s/db-public.yaml db-public: its Service of type LoadBalancer takes db outside the cluster on 5432, and db is a store',
    'LOW k8s/api.yaml api: its Service of type NodePort takes api outside the cluster on 80',
    'LOW k8s/nothing.yaml nothing: its Service of type LoadBalancer takes what it selects outside the cluster',
  ]);
});
