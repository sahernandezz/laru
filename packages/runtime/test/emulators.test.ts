/**
 * A cloud's emulators in an env, and an env made of a project's Kubernetes manifests. A fake `docker` comes first on
 * PATH (every docker call goes through dockerEnv's PATH), so nothing here reaches the real Docker: it answers `compose
 * config` with a compose of one built service, fails on `build` and on `pull`, and lists nothing for everything else.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { addRepo, Graph, initWorkspace, mapFile, type SystemMap } from '@laru/core';
import { addEmulators, emulatorsOf, envDir, joinComposes, jointProjects, jointSpec, setVar, specFrom, up, type ComposeDoc, type EnvSpec } from '../src/index.ts';

const FAKE = `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === 'compose' && a.includes('config')) {
  const context = require('node:path').join(require('node:path').dirname(a[2]), 'api');
  const db = { image: 'postgres:16', ports: [{ target: 5432 }] };
  console.log(JSON.stringify(a[2].includes('/ledger@') ? { name: 'ledger', services: { books: { build: { context, dockerfile: 'Dockerfile' } }, db } }
    : { name: 'shop', services: { api: { build: { context, dockerfile: 'Dockerfile' }, environment: { AWS_SECRET_ACCESS_KEY: '\${AWS_SECRET_ACCESS_KEY}', BUCKET: 'receipts' } }, db } }));
} else if ((a[0] === 'compose' && a.includes('build')) || a[0] === 'pull') process.exit(1);
`;

function repo(tmp: string, name = 'shop', files?: Record<string, string>): string {
  const work = join(tmp, 'seed', name);
  const k8s = `apiVersion: apps/v1
kind: Deployment
metadata: { name: refunds }
spec:
  template:
    metadata: { labels: { app: refunds } }
    spec:
      containers:
        - name: api
          image: registry.example.com/shop/refunds:1.4.0
          ports: [{ containerPort: 8080 }]
          readinessProbe: { httpGet: { path: /health, port: 8080 } }
          env: [{ name: DB_PASSWORD, valueFrom: { secretKeyRef: { name: db, key: password } } }]
          envFrom: [{ configMapRef: { name: refunds } }]
---
apiVersion: v1
kind: ConfigMap
metadata: { name: refunds }
data: { QUEUE: refunds }
`;
  for (const [p, c] of Object.entries(files ?? { 'docker-compose.yml': 'services:\n  api:\n    build: ./api\n', 'docker-compose.infra.yml': 'services:\n  db:\n    image: postgres:16\n', 'api/Dockerfile': 'FROM scratch\n', 'deploy/k8s/refunds.yaml': k8s })) {
    mkdirSync(dirname(join(work, p)), { recursive: true });
    writeFileSync(join(work, p), c);
  }
  const git = (...a: string[]) => execFileSync('git', a, { cwd: work, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  git('init', '--quiet', '-b', 'main'); git('add', '-A'); git('commit', '--quiet', '-m', 'first');
  const bare = join(tmp, 'remotes', `${name}.git`);
  git('clone', '--quiet', '--bare', work, bare);
  return `file://${bare}`;
}

test('the emulators join a compose: pinned, their users pointed at them with values no real account has', () => {
  const doc: ComposeDoc = { services: { api: { build: { context: '.' }, environment: { AWS_SECRET_ACCESS_KEY: '${AWS_SECRET_ACCESS_KEY}' } }, worker: { build: { context: '.' } }, db: { image: 'postgres:16' } } };
  const g = new Graph({ nodes: [{ id: 'svc:api', type: 'service', name: 'api' }, { id: 'dep:npm:@aws-sdk/client-s3', type: 'dependency', name: '@aws-sdk/client-s3' }], facts: [{ s: 'svc:api', p: 'depends-on', o: 'dep:npm:@aws-sdk/client-s3', origin: 'extracted' }] } as unknown as SystemMap);
  const r = addEmulators(doc, ['aws', 'gcp'], g);
  assert.deepEqual(r.added, ['localstack', 'pubsub-emulator', 'firestore-emulator']);
  assert.deepEqual(r.users, { aws: ['api'], gcp: ['api', 'worker'] }, 'who depends on the SDK; with nobody known, every service that is not a store');
  assert.match(String(doc.services.localstack.image), /^localstack\/localstack:4\.14\.0@sha256:[0-9a-f]{64}$/, 'pinned by digest');
  const env = doc.services.api.environment as Record<string, string>;
  assert.equal(env.AWS_ENDPOINT_URL, 'http://localstack:4566');
  assert.equal(env.AWS_REGION, 'laru-local-1', 'a region AWS has not: what misses the emulator reaches no account');
  assert.ok(!env.AWS_SECRET_ACCESS_KEY.includes('${'), 'its own value over the compose\'s, so the vault does not ask for it');
  assert.equal(env.PUBSUB_EMULATOR_HOST, 'pubsub-emulator:8085');
  assert.deepEqual(Object.keys(doc.services.api.depends_on as object), ['localstack', 'pubsub-emulator', 'firestore-emulator']);
  assert.equal(doc.services.db.environment, undefined, 'a store is no user');
  const azure = emulatorsOf('azure');
  assert.match(azure.env.AZURE_STORAGE_CONNECTION_STRING, /^DefaultEndpointsProtocol=http;AccountName=larulocal;AccountKey=[A-Za-z0-9+/=]+;BlobEndpoint=http:\/\/azurite:10000\/larulocal;/);
  assert.ok(String((azure.services.azurite.environment as Record<string, string>).AZURITE_ACCOUNTS).startsWith('larulocal:'), 'Azurite knows the account its users are given');

  const own: ComposeDoc = { services: { api: { build: { context: '.' } }, aws: { image: 'localstack/localstack:3' } } };
  assert.deepEqual(addEmulators(own, ['aws'], null), { added: [], users: {}, warnings: ['emulators: aws: the compose already runs aws; Laru adds none for its project'] });
  // a joint env: another project's own emulator is that project's; shop, which asks for one, still gets Laru's and its values
  const joint = (ledger: EnvSpec['emulators']) => {
    const d: ComposeDoc = { services: { api: { build: { context: '.' }, environment: { AWS_SECRET_ACCESS_KEY: '${AWS_SECRET_ACCESS_KEY}' } }, 'ledger-aws': { image: 'localstack/localstack:3' }, books: { build: { context: '.' } } } };
    const r = addEmulators(d, ['aws'], null, [{ services: ['api'], clouds: ['aws'] }, { services: ['ledger-aws', 'books'], clouds: ledger ?? [] }]);
    return [r.added, r.users, r.warnings, (d.services.api.environment as Record<string, string>).AWS_ENDPOINT_URL, d.services.books.environment];
  };
  assert.deepEqual(joint([]), [['localstack'], { aws: ['api'] }, [], 'http://localstack:4566', undefined]);
  assert.deepEqual(joint(['aws']), [['localstack'], { aws: ['api'] }, ['emulators: aws: the compose already runs ledger-aws; Laru adds none for its project'], 'http://localstack:4566', undefined], 'one that asks for it and runs its own keeps it');

  const legacy = new Graph({ nodes: [{ id: 'svc:api', type: 'service', name: 'api' }, { id: 'dep:npm:aws-sdk', type: 'dependency', name: 'aws-sdk' }], facts: [{ s: 'svc:api', p: 'depends-on', o: 'dep:npm:aws-sdk', origin: 'extracted' }] } as unknown as SystemMap);
  const old: ComposeDoc = { services: { api: { build: { context: '.' } } } };
  const w = addEmulators(old, ['aws'], legacy).warnings;
  assert.match(w.join('\n'), /api uses an AWS SDK that does not read AWS_ENDPOINT_URL/, 'the JS v2 SDK reaches no emulator by itself: said');
  assert.equal((old.services.api.environment as Record<string, string>).AWS_REGION, 'laru-local-1', 'and it still gets a region no account has');
  assert.match(String(emulatorsOf('aws').note), /path-style/, 'how S3 is reached there is said when the env comes up');
});

test('emulators in an env file: the clouds Laru emulates, in an env of one project or a joint one', () => {
  const ws = { root: '/nowhere', repos: [{ name: 'shop' }, { name: 'other' }] } as unknown as Parameters<typeof specFrom>[0];
  assert.deepEqual(specFrom(ws, 'local', { from: 'shop:docker-compose.yml', emulators: ['aws', 'aws', 'azure'] }).emulators, ['aws', 'azure']);
  assert.throws(() => specFrom(ws, 'local', { from: 'shop:docker-compose.yml', emulators: ['aws', 'oracle'] }), /emulators\[1\]: `aws`, `gcp` or `azure`/);
  const all = specFrom(ws, 'all', { join: ['a', 'b'], emulators: ['azure'] }, undefined, { a: { from: 'shop:a.yml' }, b: { from: 'other:b.yml' } });
  const member = (repo: string, emulators?: EnvSpec['emulators']) => ({ repo, env: repo, spec: specFrom(ws, repo, { from: `${repo}:c.yml`, ...(emulators ? { emulators } : {}) }) });
  assert.deepEqual(jointSpec(all, ['join', 'emulators'], [member('shop', ['aws']), member('other', ['aws', 'gcp'])]).emulators, ['azure', 'aws', 'gcp'], 'its own and its members\', once each');
});

test('a joint env whose share runs another project\'s emulator in place of a project\'s own: that project runs one, and keeps its endpoint', () => {
  const ws = { root: '/nowhere', repos: [{ name: 'shop' }, { name: 'billing' }] } as unknown as Parameters<typeof specFrom>[0];
  const localstack = { image: 'localstack/localstack:3' };
  const members = ([
    { repo: 'shop', doc: { services: { api: { build: { context: '.' } }, aws: localstack } } },
    { repo: 'billing', doc: { services: { books: { build: { context: '.' }, environment: { AWS_ENDPOINT_URL: 'http://aws:4566' } }, aws: localstack } } },
  ] as Array<{ repo: string; doc: ComposeDoc }>).map((m) => ({ ...m, env: `${m.repo}-local`, spec: specFrom(ws, `${m.repo}-local`, { from: `${m.repo}:c.yml`, emulators: ['aws'] }) }));
  const joined = joinComposes(members, (repo, svc) => (svc === 'aws' ? `${repo}-aws` : svc), { 'billing-aws': 'shop-aws' });
  const r = addEmulators(joined.doc, ['aws'], null, jointProjects(joined, members));
  assert.deepEqual([r.added, r.users], [[], {}], 'billing\'s billing-aws is shop-aws: no LocalStack of Laru\'s beside it');
  assert.deepEqual(r.warnings, ['emulators: aws: the compose already runs shop-aws; Laru adds none for its project', 'emulators: aws: the compose already runs shop-aws; Laru adds none for its project']);
  assert.equal((joined.doc.services.books.environment as Record<string, string>).AWS_ENDPOINT_URL, 'http://aws:4566', 'books talks to the shared one by the name its compose gives');
});

test('an env with emulators and an env of Kubernetes manifests, with a fake docker', { timeout: 120_000 }, async (t) => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-emu-')));
  const bin = join(tmp, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), FAKE, { mode: 0o755 });
  // Never put back: this file has a process of its own, and work in flight when the test times out keeps the fake docker.
  Object.assign(process.env, { PATH: `${bin}:${process.env.PATH}`, LARU_HOME: join(tmp, 'home'), LARU_VAULT_KEYSTORE: 'file' });
  mkdirSync(process.env.LARU_HOME!, { recursive: true });
  const ws = initWorkspace(join(tmp, 'ws'), { app: 'shop', title: 'Shop' });
  await addRepo(ws, repo(tmp));
  mkdirSync(join(ws.root, 'envs'));
  const compose = (env: string) => parse(readFileSync(join(envDir(ws, env), 'compose.yml'), 'utf8')) as ComposeDoc;

  await t.test('LocalStack runs in the env behind the tap, and the services are pointed at it', async () => {
    writeFileSync(join(ws.root, 'envs', 'local.yaml'), 'from: shop:docker-compose.yml\nemulators: [aws]\n');
    await assert.rejects(up(ws, { env: 'local' }), /could not pull|the build failed/);
    const c = compose('local');
    assert.match(String(c.services['localstack-real'].image), /^localstack\/localstack:4\.14\.0@sha256:/, 'the tap fronts it: what the app sends to S3 or SQS is in the trace');
    const api = c.services['api-real'] ?? c.services.api;
    assert.equal((api.environment as Record<string, string>).AWS_ENDPOINT_URL, 'http://localstack:4566');
    assert.equal((api.environment as Record<string, string>).BUCKET, 'receipts');
    assert.ok(Object.keys(api.depends_on as object).includes('localstack-real'));
    assert.equal((c.services['db-real'].environment as Record<string, string> | undefined)?.AWS_ENDPOINT_URL, undefined, 'a store is no user');
  });

  await t.test('a folder of manifests is the compose: images, ports, ConfigMaps, and a Secret left to the vault', async () => {
    writeFileSync(join(ws.root, 'envs', 'k8s.yaml'), 'from: shop:deploy/k8s\n');
    await assert.rejects(up(ws, { env: 'k8s' }), /DB_PASSWORD: compose \(refunds\) interpolates it for refunds and no vault level sets it/, 'a Secret\'s value is the vault\'s to give');
    await setVar(ws, { key: 'DB_PASSWORD', value: ['local', 'only', 'pw'].join('-'), level: 'app', secret: true });
    await assert.rejects(up(ws, { env: 'k8s' }), /could not pull registry\.example\.com\/shop\/refunds:1\.4\.0/);
    const r = compose('k8s').services['refunds-real'];
    assert.equal(r.image, 'registry.example.com/shop/refunds:1.4.0');
    assert.deepEqual(r.environment, { QUEUE: 'refunds', DB_PASSWORD: '${KS_REFUNDS__DB_PASSWORD}' }, 'the ConfigMap\'s keys, and the Secret through the vault');
    assert.ok(compose('k8s').services.refunds === undefined && readFileSync(join(envDir(ws, 'k8s'), 'tap', 'routes.json'), 'utf8').includes('"proto": "http"'), 'its HTTP probe makes the tap read it as HTTP');
    writeFileSync(join(ws.root, 'envs', 'nothing.yaml'), 'from: shop:api\n');
    await assert.rejects(up(ws, { env: 'nothing' }), /envs\/nothing\.yaml: from: api has no Kubernetes workload/);
  });

  await t.test('a from of several compose files is still read as compose files', async () => {
    writeFileSync(join(ws.root, 'envs', 'two.yaml'), 'from: shop:docker-compose.yml,docker-compose.infra.yml\n');
    await assert.rejects(up(ws, { env: 'two' }), /AWS_SECRET_ACCESS_KEY: shop:docker-compose\.yml \(api\) interpolates it/, 'past the import, at the vault: no folder is looked for');
  });
});

test('a joint env runs one emulator of each cloud its projects ask for, shared by their users', { timeout: 120_000 }, async () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-emu-joint-')));
  const bin = join(tmp, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), FAKE, { mode: 0o755 });
  Object.assign(process.env, { PATH: `${bin}:${process.env.PATH}`, LARU_HOME: join(tmp, 'home'), LARU_VAULT_KEYSTORE: 'file' });
  mkdirSync(process.env.LARU_HOME!, { recursive: true });
  const ws = initWorkspace(join(tmp, 'ws'), { app: 'shop', title: 'Shop' });
  await addRepo(ws, repo(tmp));
  await addRepo(ws, repo(tmp, 'ledger', { 'docker-compose.yml': 'services:\n  books:\n    build: ./api\n', 'api/Dockerfile': 'FROM scratch\n' }));
  // shop's api is known to use the AWS SDK; of ledger nothing is known, so every service of it that is not a store uses what it asks for
  const map = { version: 1, app: 'shop', builtAt: '', repos: [{ name: 'shop', commit: 'c', ref: 'r' }, { name: 'ledger', commit: 'c', ref: 'r' }], names: { shop: { api: 'api', db: 'db' }, ledger: { books: 'books', db: 'ledger-db' } },
    nodes: [{ id: 'svc:api', type: 'service', name: 'api', repo: 'shop' }, { id: 'svc:books', type: 'service', name: 'books', repo: 'ledger' }, { id: 'dep:npm:@aws-sdk/client-s3', type: 'dependency', name: '@aws-sdk/client-s3' }],
    facts: [{ s: 'svc:api', p: 'depends-on', o: 'dep:npm:@aws-sdk/client-s3', origin: 'extracted' }] };
  mkdirSync(dirname(mapFile(ws)), { recursive: true });
  writeFileSync(mapFile(ws), JSON.stringify(map));
  mkdirSync(join(ws.root, 'envs'));
  writeFileSync(join(ws.root, 'envs', 'shop-local.yaml'), 'from: shop:docker-compose.yml\nemulators: [aws]\n');
  writeFileSync(join(ws.root, 'envs', 'ledger-local.yaml'), 'from: ledger:docker-compose.yml\nemulators: [aws, gcp]\n');
  writeFileSync(join(ws.root, 'envs', 'all.yaml'), 'join: [shop-local, ledger-local]\n');
  const compose = () => parse(readFileSync(join(envDir(ws, 'all'), 'compose.yml'), 'utf8')) as ComposeDoc;
  const env = (c: ComposeDoc, svc: string) => (c.services[`${svc}-real`] ?? c.services[svc]).environment as Record<string, string>;

  await assert.rejects(up(ws, { env: 'all' }), /could not pull|the build failed/);
  const c = compose();
  assert.deepEqual(Object.keys(c.services).filter((n) => /localstack|emulator|azurite/.test(n)).sort(), ['firestore-emulator-real', 'localstack-real', 'pubsub-emulator-real'], 'one of each, for both projects');
  assert.deepEqual(Object.keys(c.services['localstack-real'].networks as object), ['shop'], 'on the network of the first project that uses it');
  assert.deepEqual(Object.keys(c.services['pubsub-emulator-real'].networks as object), ['ledger']);
  assert.ok((c.services['ks-tap'].networks as Record<string, { aliases: string[] }>).ledger.aliases.includes('localstack'), 'ledger reaches it by its name, through the tap');
  assert.equal(env(c, 'api').AWS_ENDPOINT_URL, 'http://localstack:4566');
  assert.equal(env(c, 'api').PUBSUB_EMULATOR_HOST, undefined, 'shop did not ask for gcp');
  assert.deepEqual([env(c, 'books').AWS_ENDPOINT_URL, env(c, 'books').PUBSUB_EMULATOR_HOST], ['http://localstack:4566', 'pubsub-emulator:8085']);
  assert.ok(Object.keys(c.services.books.depends_on as object).includes('localstack-real'));
  assert.equal(env(c, 'ledger-db')?.AWS_ENDPOINT_URL, undefined, 'a store is no user');

  writeFileSync(join(ws.root, 'envs', 'all.yaml'), 'join: [shop-local, ledger-local]\nemulators: [azure]\n');
  await assert.rejects(up(ws, { env: 'all' }), /could not pull|the build failed/);
  const z = compose();
  assert.ok(z.services['azurite-real'] && env(z, 'api').AZURE_STORAGE_CONNECTION_STRING && env(z, 'books').AZURE_STORAGE_CONNECTION_STRING, 'the joint file\'s own cloud is every project\'s');
});
