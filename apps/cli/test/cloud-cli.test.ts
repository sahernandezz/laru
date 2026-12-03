/** The cloud of a project from the CLI: a managed store in the map, an env that emulates it or runs its Kubernetes manifests, and its cost. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { context, loadGraph, loadWorkspace } from '@laru/core';
import { loadEnvSpec } from '@laru/runtime';
import { run } from '../src/cli.ts';

const capture = () => {
  const out: string[] = [], err: string[] = [];
  return { io: { log: (s: string) => out.push(s), err: (s: string) => err.push(s) }, out, err };
};

test('a project on AWS and Kubernetes: its RDS in the map, the emulators its env init offers, an env of its manifests, its monthly cost', async () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-cloud-')));
  process.env.LARU_HOME = join(tmp, 'home');
  const root = join(tmp, 'ws'), shop = join(tmp, 'code', 'shop');
  for (const [p, text] of Object.entries({
    'docker-compose.yml': 'services:\n  api:\n    build: ./api\n    depends_on: [postgres]\n  postgres:\n    image: postgres:16\n',
    'api/package.json': JSON.stringify({ name: 'api', dependencies: { express: '^5.0.0', '@aws-sdk/client-sqs': '^3.600.0' } }),
    'api/server.js': "const app = require('express')();\napp.get('/refunds', (_q, r) => r.json([]));\napp.listen(3000);\n",
    'infra/main.tf': 'provider "aws" {\n  region = "eu-west-1"\n}\nresource "aws_db_instance" "main" {\n  engine = "postgres"\n}\nresource "aws_sqs_queue" "refunds" {\n  name = "refunds"\n}\n',
    'deploy/k8s/api.yaml': 'apiVersion: apps/v1\nkind: Deployment\nmetadata: { name: api }\nspec:\n  template:\n    metadata: { labels: { app: api } }\n    spec: { containers: [{ name: api, image: "shop/api:1.0", ports: [{ containerPort: 3000 }] }] }\n',
  })) { mkdirSync(dirname(join(shop, p)), { recursive: true }); writeFileSync(join(shop, p), text); }
  const c = capture();
  assert.equal(await run(['init', root, '--app', 'tienda'], c.io), 0);
  assert.equal(await run(['repo', 'add', shop, '--name', 'shop'], c.io, root), 0);
  assert.equal(await run(['map'], c.io, root), 0);
  const w = loadWorkspace(root), g = loadGraph(w);
  assert.deepEqual([g.nodes.get('ds:postgres')?.attrs?.cloud, g.nodes.get('ds:postgres')?.attrs?.engine], ['AWS RDS', 'postgres'], 'the compose\'s postgres is the RDS the Terraform deploys');
  assert.match(context(g, w, 'ds:postgres'), /Deployed as AWS RDS \(postgres\), aws_db_instance\.main \(shop:infra\/main\.tf:4\)/);
  // the queue no code names is a node of its own, from its block; the service says it runs as the manifests' Deployment
  assert.deepEqual([g.nodes.get('ds:refunds')?.kind, g.nodes.get('ds:refunds')?.attrs?.source, g.nodes.get('ds:refunds')?.anchor?.line], ['queue', 'terraform', 7]);
  assert.match(context(g, w, 'ds:refunds'), /Deployed as AWS SQS, aws_sqs_queue\.refunds \(shop:infra\/main\.tf:7\)\. Only its Terraform declares it: no code of the map uses it yet\./);
  assert.match(context(g, w, 'svc:api'), /Deployed as Kubernetes Deployment, Deployment api \(shop:deploy\/k8s\/api\.yaml\)\./);

  const e = capture();
  assert.equal(await run(['env', 'init', 'local', '--from', 'shop:docker-compose.yml'], e.io, root), 0);
  assert.match(e.out.join('\n'), /shop uses SQS \(aws\): uncomment emulators in envs\/local\.yaml to run LocalStack in the env, with api pointed at it/);
  assert.match(readFileSync(join(root, 'envs', 'local.yaml'), 'utf8'), /^# emulators: \[aws\]/m);
  assert.equal(loadEnvSpec(w, 'local').emulators, undefined, 'only offered: the person turns it on');

  const k = capture();
  assert.equal(await run(['env', 'init', 'k8s', '--from-k8s', 'shop:deploy/k8s'], k.io, root), 0);
  assert.match(k.out.join('\n'), /From Kubernetes: api \(shop\/api:1\.0\)/);
  assert.equal(loadEnvSpec(w, 'k8s').from?.path, 'deploy/k8s');
  const bad = capture();
  assert.equal(await run(['env', 'init', 'none', '--from-k8s', 'shop:api'], bad.io, root), 1);
  assert.match(bad.err.join('\n'), /shop:api: no Deployment, StatefulSet or DaemonSet there/);

  // the person's own infracost, here a script first on PATH
  const bin = join(tmp, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'infracost'), `#!${process.execPath}\nconsole.log(JSON.stringify({ currency: 'EUR', totalMonthlyCost: '15.5', projects: [{ metadata: { path: process.argv[process.argv.indexOf('--path') + 1] + '/infra' }, breakdown: { resources: [{ name: 'aws_db_instance.main', monthlyCost: '15.5' }, { name: 'aws_sqs_queue.refunds', monthlyCost: null }] } }] }));\n`, { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
  const cost = capture();
  assert.equal(await run(['infra', 'cost'], cost.io, root), 0);
  assert.match(cost.out.join('\n'), /15\.50 EUR {2}aws_db_instance\.main {2}shop:infra\n {8}by usage {2}aws_sqs_queue\.refunds/);
  assert.match(cost.out.at(-1)!, /^15\.50 EUR a month in all, by infracost/);
});
