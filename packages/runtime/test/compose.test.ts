import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { closure, composeFiles, interpolations, leftOut, renderCompose, sharedTcp, type ComposeDoc, type RenderContext } from '../src/compose.ts';
import type { EnvSpec } from '../src/types.ts';
import { targetsOf } from '../src/up.ts';

const vf = (): ComposeDoc => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'vaultflow-compose.json'), 'utf8'));

const spec = (over: Partial<EnvSpec> = {}): EnvSpec => ({
  name: 'local', refs: {}, share: {}, persistent: true, hybrid: [], cache: ['clamav-data'], resources: { clamav: { memory: '2g' } }, health: {}, seed: {},
  mocks: {}, faults: {}, intercept: { exclude: [], ports: {} }, hosts: [], overlay: { services: { minio: { image: 'cgr.dev/chainguard/minio:latest' } } }, ...over,
});

const http = (svc: string, port: number) => ({ svc, ports: [port], proto: 'http' as const });
const ctx = (over: Partial<RenderContext> = {}): RenderContext => ({
  app: 'vaultflow', env: 'local', workspaceKey: 'abc123def0', project: 'ks-vaultflow-local', subnet: 7,
  targets: [http('api-gateway', 8080), http('file-service', 8081), http('batch-service', 8082), http('antivirus-service', 8083),
    http('notification-service', 8084), http('frontend', 80), http('minio', 9000), { svc: 'clamav', ports: [3310], proto: 'tcp' }],
  imageKeys: { 'api-gateway': 'k1', 'file-service': 'k2', 'batch-service': 'k3', 'antivirus-service': 'k4', 'notification-service': 'k5', frontend: 'k6' },
  packagesDir: '/ks/pkgs', tapDir: '/ws/.laru/envs/local/tap', hostPorts: { postgres: { '5432': 15432 }, kafka: { '29092': 19092 } },
  entrancePort: 4180, user: '501:20', inject: { 'api-gateway': ['JWT_SECRET'] },
  stores: { postgres: 'postgres', kafka: 'kafka' }, ...over,
});

test('the tap takes the names of the services it fronts; the real ones are renamed', () => {
  const { doc, routes } = renderCompose(vf(), spec(), ctx());
  assert.ok(doc.services['api-gateway-real'] && !doc.services['api-gateway']);
  assert.deepEqual(doc.services['api-gateway-real'].networks, { ks: { aliases: ['api-gateway-real'] } });
  assert.equal(doc.services['api-gateway-real'].hostname, undefined, 'a hostname would answer DNS for the name the tap holds');
  const tap = doc.services['ks-tap'];
  assert.equal(tap.networks.ks.ipv4_address, '172.30.7.254');
  assert.ok(tap.networks.ks.aliases.includes('clamav') && tap.networks.ks.aliases.includes('minio'));
  assert.deepEqual(routes.find((r) => r.svc === 'clamav'), { svc: 'clamav', aliases: ['clamav'], ports: [3310], upstream: 'clamav-real', proto: 'tcp' });
  // depends_on follows the rename, and everyone waits for the tap
  assert.deepEqual(Object.keys(doc.services['antivirus-service-real'].depends_on).sort(), ['clamav-real', 'kafka', 'ks-tap', 'minio-real']);
  assert.equal(doc.services.postgres.networks.ks.aliases[0], 'postgres');
});

test('nothing is published but stores on 127.0.0.1 and the tap entrance; no container names', () => {
  const { doc } = renderCompose(vf(), spec(), ctx());
  for (const [name, s] of Object.entries(doc.services)) {
    assert.equal(s.container_name, undefined, name);
    for (const p of s.ports ?? []) assert.match(p, /^127\.0\.0\.1:/, name);
  }
  assert.deepEqual(doc.services.postgres.ports, ['127.0.0.1:15432:5432']);
  assert.deepEqual(doc.services['ks-tap'].ports, ['127.0.0.1:4180:7999']);
  assert.equal(doc.services['api-gateway-real'].ports, undefined);
});

test('built images are tagged by content key, labelled, and values are namespaced', () => {
  const { doc, yaml } = renderCompose(vf(), spec(), ctx());
  const gw = doc.services['api-gateway-real'];
  assert.equal(gw.image, 'ks-vaultflow/api-gateway:k1');
  assert.equal(gw.environment.JWT_SECRET, '${KS_API_GATEWAY__JWT_SECRET}');
  assert.equal(doc.services.postgres.environment.POSTGRES_DB, '${KS_POSTGRES__POSTGRES_DB:-vaultflow}');
  assert.equal(gw.labels['keelson.env'], 'local');
  assert.equal(gw.labels['keelson.workspace'], 'abc123def0');
  assert.ok(!/\$\{(?!KS_)/.test(yaml), 'every interpolation is namespaced');
});

test('postgres logs statements, kafka gets a host listener, clamav its memory, caches are external', () => {
  const { doc } = renderCompose(vf(), spec(), ctx());
  assert.ok(doc.services.postgres.command.includes('log_min_duration_statement=0'));
  assert.match(doc.services.kafka.environment.KAFKA_ADVERTISED_LISTENERS, /HOST:\/\/127\.0\.0\.1:19092$/);
  assert.ok(doc.services.kafka.ports.includes('127.0.0.1:19092:29092'));
  assert.equal(doc.services['clamav-real'].mem_limit, '2g');
  assert.deepEqual(doc.volumes?.['clamav-data'], { name: 'ks-vaultflow-cache-clamav-data', external: true });
  assert.equal(doc.volumes?.['postgres-data'].name, 'ks-vaultflow-local_postgres-data');
  assert.equal(doc.services['minio-real'].image, 'cgr.dev/chainguard/minio:latest');
});

test('a job on the postgres image keeps its command', () => {
  const doc = vf();
  doc.services.seed = { image: 'postgres:16-alpine', command: ['psql', '-h', 'postgres', '-c', 'select 1'], depends_on: { postgres: { condition: 'service_healthy' } } };
  const { doc: out } = renderCompose(doc, spec(), ctx({ stores: { ...ctx().stores, seed: 'postgres' } }));
  assert.deepEqual(out.services.seed.command, ['psql', '-h', 'postgres', '-c', 'select 1']);
});

test('a shell-form command becomes argv the way a shell would read it', () => {
  const doc = vf();
  // `command: >` in a repo compose yields one string with a trailing newline,
  // and its quotes are the shell's, not part of the value.
  doc.services.postgres.command = "postgres\n-c wal_level=replica\n-c listen_addresses='*'\n";
  const { doc: out } = renderCompose(doc, spec(), ctx());
  assert.ok(!out.services.postgres.command.includes(''), 'no empty argument reaches postgres');
  assert.deepEqual(out.services.postgres.command.slice(0, 5), ['postgres', '-c', 'wal_level=replica', '-c', 'listen_addresses=*']);
  assert.ok(out.services.postgres.command.includes('log_min_duration_statement=0'));
});

test('built HTTP services get a readiness check; the repo own checks are kept', () => {
  const { doc } = renderCompose(vf(), spec(), ctx());
  assert.match(doc.services['file-service-real'].healthcheck.test[1], /127\.0\.0\.1:8081\//);
  assert.deepEqual(doc.services['clamav-real'].healthcheck.test, ['CMD', 'clamdscan', '--ping', '3']);
});

test('hybrid services run on the host: the tap routes their name there', () => {
  const { doc, routes } = renderCompose(vf(), spec({ hybrid: ['file-service'] }), ctx());
  assert.equal(doc.services['file-service-real'], undefined);
  assert.equal(routes.find((r) => r.svc === 'file-service')?.upstream, 'host.docker.internal');
});

test('an ephemeral run publishes nothing and restarts nothing', () => {
  const { doc } = renderCompose(vf(), spec({ persistent: false }), ctx({ run: 'x1', hostPorts: {}, entrancePort: undefined, project: 'ks-vaultflow-local-rx1' }));
  assert.ok(Object.values(doc.services).every((s) => !s.ports));
  assert.equal(doc.services['ks-tap'].labels['keelson.run'], 'x1');
  assert.equal(doc.services['ks-tap'].restart, 'no');
});

test('render is deterministic, and the subset pulls its dependencies and jobs', () => {
  assert.equal(renderCompose(vf(), spec(), ctx()).yaml, renderCompose(vf(), spec(), ctx()).yaml);
  assert.deepEqual(closure(vf(), ['file-service']), ['file-service', 'kafka', 'minio', 'minio-init', 'postgres']);
  assert.deepEqual(interpolations(vf().services.postgres), ['POSTGRES_DB:-vaultflow', 'POSTGRES_PASSWORD:-vaultflow_secret', 'POSTGRES_USER:-vaultflow']);
});

test('host networking cannot be isolated and says where to fix it', () => {
  const doc = vf();
  doc.services.kafka.network_mode = 'host';
  assert.throws(() => renderCompose(doc, spec(), ctx()), /services\.kafka\.network_mode/);
});

test('a mocked service is not started; the tap answers for it and nobody waits for it', () => {
  const { doc, routes } = renderCompose(vf(), spec({ mocks: { clamav: { mode: 'script' }, stripe: { mode: 'contract', port: 8080 } } }), ctx({ mocksDir: '/ws/mocks', extraEnv: { 'file-service': { STRIPE_URL: 'http://stripe:8080' } } }));
  assert.equal(doc.services['clamav-real'], undefined);
  assert.ok(!('clamav-real' in doc.services['antivirus-service-real'].depends_on));
  assert.deepEqual(routes.find((r) => r.svc === 'clamav'), { svc: 'clamav', aliases: ['clamav'], ports: [3310], upstream: '', proto: 'tcp' });
  assert.deepEqual(routes.find((r) => r.svc === 'stripe'), { svc: 'stripe', aliases: ['stripe'], ports: [8080], upstream: '', proto: 'http' });
  assert.ok(doc.services['ks-tap'].volumes.includes('/ws/mocks:/ks/mocks'));
  assert.ok(doc.services['ks-tap'].networks.ks.aliases.includes('stripe'));
  assert.equal(doc.services['file-service-real'].environment.STRIPE_URL, 'http://stripe:8080');
});

test('DynamoDB Local is fronted by the tap over HTTP, like MinIO; Mongo and Redis are stores the tap leaves alone', () => {
  const doc: ComposeDoc = { services: {
    dynamodb: { image: 'amazon/dynamodb-local:2.5.2', ports: ['8000:8000'] },
    ddb: { image: 'public.ecr.aws/aws-dynamodb-local/aws-dynamodb-local:2', healthcheck: { test: ['CMD', 'true'] } },
    minio: { image: 'minio/minio', ports: ['9000:9000'] },
    mongo: { image: 'mongo:7', ports: ['27017:27017'] },
    redis: { image: 'redis:7-alpine', ports: ['6379:6379'] },
  } };
  const r = targetsOf(doc, Object.keys(doc.services));
  assert.deepEqual(r.targets, [{ svc: 'dynamodb', ports: [8000], proto: 'http' }, { svc: 'ddb', ports: [8000], proto: 'http' }, { svc: 'minio', ports: [9000], proto: 'http' }], 'a DynamoDB without ports listens on 8000');
  assert.deepEqual(r.stores, { mongo: 'other', redis: 'other' });
  assert.deepEqual(Object.keys(r.health), ['dynamodb'], 'its readiness is asked with curl when the repo has no check of its own');
  assert.match(r.health.dynamodb.cmd, /curl -sSI http:\/\/127\.0\.0\.1:8000\//);
});

test('a store built from a Dockerfile is still a store, not an HTTP service', () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-build-'));
  writeFileSync(join(dir, 'Dockerfile'), 'FROM postgres:16\nEXPOSE 5432\nCOPY entrypoint.sh /\n');
  const doc: ComposeDoc = { services: {
    'postgres-replica': { build: { context: dir }, ports: ['5433:5432'] },
    api: { build: { context: dir, dockerfile: 'App.Dockerfile' }, ports: ['8080:8080'] },
  } };
  writeFileSync(join(dir, 'App.Dockerfile'), 'FROM maven:3 AS build\nFROM eclipse-temurin:21-jre\nEXPOSE 8080\n');
  const r = targetsOf(doc, Object.keys(doc.services));
  // the replica speaks Postgres: fronting it as HTTP answers psql and JDBC with an HTTP response
  assert.deepEqual(r.targets.find((t) => t.svc === 'postgres-replica'), { svc: 'postgres-replica', ports: [5432], proto: 'pg' });
  assert.equal(r.stores['postgres-replica'], 'postgres');
  // a built application still goes through the tap over HTTP, and the last FROM is the one that counts
  assert.deepEqual(r.targets.find((t) => t.svc === 'api'), { svc: 'api', ports: [8080], proto: 'http' });
  assert.equal(r.stores.api, undefined);
  rmSync(dir, { recursive: true, force: true });
});

test('vaultflow renders byte for byte what main rendered: one project, identity names, no networks per project', () => {
  const golden = (f: string) => readFileSync(join(import.meta.dirname, 'fixtures', f), 'utf8');
  // up passes the identity name table and the first project's cache names: they change nothing
  const names = Object.fromEntries(Object.keys(vf().services).map((s) => [s, s]));
  const r = renderCompose(vf(), spec(), ctx({ composeOf: names, cacheNames: { 'clamav-data': 'ks-vaultflow-cache-clamav-data' } }));
  assert.equal(r.yaml, golden('vaultflow-local.golden.yml'));
  assert.equal(JSON.stringify(r.routes, null, 2) + '\n', golden('vaultflow-local.golden.routes.json'));
});

test('the topics a service creates are created by a job before whoever talks to the broker starts', () => {
  const { doc } = renderCompose(vf(), spec(), ctx({ topics: [{ name: 'file.uploaded', partitions: 3 }, { name: 'file.clean', partitions: 3 }] }));
  const job = doc.services['ks-topics'];
  assert.ok(job, 'a one-shot job on the broker\'s image');
  assert.equal(job.image, doc.services.kafka.image);
  assert.equal(job.restart, 'no');
  assert.match(String(job.command[2]), /--create --if-not-exists --topic 'file\.uploaded' --partitions 3.*--topic 'file\.clean' --partitions 3/);
  assert.deepEqual(job.networks, doc.services.kafka.networks, 'on the broker\'s own network');
  assert.equal(job.depends_on.kafka.condition, 'service_healthy');
  for (const who of ['file-service-real', 'antivirus-service-real', 'notification-service-real']) {
    if (Object.keys(doc.services[who]?.depends_on ?? {}).includes('kafka')) assert.equal(doc.services[who].depends_on['ks-topics'].condition, 'service_completed_successfully', `${who} waits for the topics`);
  }
  assert.equal(renderCompose(vf(), spec(), ctx()).doc.services['ks-topics'], undefined, 'no topics known: no job');
});

test('an env that runs a few services does not get half-made ones from the overlay of the services it leaves out', () => {
  const { doc } = renderCompose(vf(), spec({ services: ['postgres'] }), ctx());
  assert.deepEqual(Object.keys(doc.services).filter((s) => /^minio/.test(s)), [], 'minio is not run here, so its image override is not merged');
  const all = renderCompose(vf(), spec(), ctx()).doc;
  assert.equal(all.services['minio-real']?.image, 'cgr.dev/chainguard/minio:latest', 'where it runs, the override still applies');
});

test('a sink the compose does not run: the tap holds its name, TCP on the mail ports with a certificate, and the services trust the CA; nothing makes it an http mock', () => {
  const s = spec({ mocks: { smtp: { mode: 'sink', sink: 'smtp' }, 'api.twilio.com': { mode: 'sink', sink: 'twilio' } }, hosts: ['api.twilio.com'], faults: {} });
  const { doc, routes } = renderCompose(vf(), s, ctx({ tls: { caDir: '/home/.laru/ca', truststores: { 'api-gateway': '/home/.laru/ca/cacerts' } } }));
  assert.deepEqual(routes.find((r) => r.svc === 'smtp'), { svc: 'smtp', aliases: ['smtp'], ports: [25, 465, 587, 1025, 2525], upstream: '', proto: 'tcp', tls: { cert: '/ks/ca/hosts/smtp.crt', key: '/ks/ca/hosts/smtp.key' } });
  assert.deepEqual(routes.filter((r) => r.svc === 'api.twilio.com').map((r) => r.proto), ['https'], 'Twilio is a name over https, not an http mock on port 80');
  assert.equal(routes.filter((r) => r.svc === 'smtp').length, 1);
  const tap = doc.services['ks-tap'];
  assert.ok(tap.networks.ks.aliases.includes('smtp') && tap.networks.ks.aliases.includes('api.twilio.com'));
  assert.ok(tap.volumes.some((v: string) => v.endsWith(':/ks/ca/hosts:ro')));
  // an env with only an SMTP sink (no https host) still has its services trust the local CA, which signs the sink's certificate
  const only = renderCompose(vf(), spec({ mocks: { smtp: { mode: 'sink', sink: 'smtp' } } }), ctx({ tls: { caDir: '/home/.laru/ca', truststores: { 'api-gateway': '/home/.laru/ca/cacerts' } } }));
  assert.equal(only.doc.services['api-gateway-real'].environment.NODE_EXTRA_CA_CERTS, '/ks/ca/ca.crt');
  assert.ok(only.doc.services['ks-tap'].volumes.some((v: string) => v.endsWith(':/ks/ca/hosts:ro')));
});

test('egress: closed makes the env network internal, and only the tap and what publishes ports meet the outside', () => {
  const { doc } = renderCompose(vf(), spec({ egress: 'closed' }), ctx());
  assert.equal(doc.networks!.ks.internal, true);
  assert.deepEqual(Object.keys(doc.networks!).sort(), ['ks', 'ks-out']);
  assert.equal(doc.networks!['ks-out'].internal, undefined, 'the second network is a normal one');
  const outside = Object.entries(doc.services).filter(([, s]) => s.networks && 'ks-out' in s.networks).map(([n]) => n).sort();
  assert.deepEqual(outside, ['kafka', 'ks-tap', 'postgres'], 'the tap and the stores that publish a port');
  for (const n of ['api-gateway-real', 'file-service-real', 'frontend-real']) assert.deepEqual(Object.keys(doc.services[n].networks), ['ks'], `${n} sees only the env's network`);
  const open = renderCompose(vf(), spec(), ctx()).doc;
  assert.equal(open.networks!.ks.internal, undefined);
  assert.deepEqual(Object.keys(open.networks!), ['ks'], 'an open env is as it was');
});

test('two TCP services on one port (a master and its replica): the second gets a network of its own, where the tap is it alone', () => {
  const pg = (svc: string) => ({ svc, ports: [5432], proto: 'pg' as const });
  assert.deepEqual(sharedTcp([pg('master'), pg('replica'), http('web', 80)]), ['replica'], 'the first keeps the port');
  assert.deepEqual(sharedTcp([http('web', 80), { svc: 'raw', ports: [80], proto: 'tcp' }]), ['raw'], 'beside an HTTP one, it has no Host to tell it');
  assert.deepEqual(sharedTcp([http('a', 80), http('b', 80)]), [], 'HTTP is told apart by Host');
  const doc0: ComposeDoc = { services: { master: { image: 'postgres:16', ports: ['5432:5432'] }, replica: { image: 'postgres:16', ports: ['5433:5432'] }, api: { build: { context: '.' }, ports: ['8080:8080'] } } };
  const c = ctx({ targets: [pg('master'), pg('replica'), http('api', 8080)], imageKeys: { api: 'k1' }, stores: { master: 'postgres', replica: 'postgres' }, hostPorts: { master: { '5432': 15432 }, replica: { '5432': 15433 } }, alt: { replica: 9 } });
  const { doc, routes } = renderCompose(doc0, spec({ cache: [], resources: {}, overlay: {} }), c);
  assert.equal(routes.find((r) => r.svc === 'replica' && !r.kind)?.ip, '172.30.9.254');
  assert.equal(routes.find((r) => r.svc === 'master')?.ip, undefined);
  const tap = doc.services['ks-tap'];
  assert.ok(!tap.networks.ks.aliases.includes('replica') && tap.networks.ks.aliases.includes('master'), 'on the env network the name is not the tap');
  assert.deepEqual(tap.networks['ks-to-replica'], { ipv4_address: '172.30.9.254', aliases: ['replica'] });
  assert.deepEqual(Object.keys(doc.services['api-real'].networks).sort(), ['ks', 'ks-to-replica'], 'every service reaches it');
  assert.deepEqual(doc.networks!['ks-to-replica'].ipam, { config: [{ subnet: '172.30.9.0/24' }] });
  // its published port lands on the tap's first network: a listener of its own takes it
  assert.deepEqual(tap.ports, ['127.0.0.1:4180:7999', '127.0.0.1:15432:5432', '127.0.0.1:15433:30000']);
  assert.deepEqual(routes.find((r) => r.kind === 'pinned'), { svc: 'replica', aliases: [], ports: [30000], portMap: { 30000: 5432 }, upstream: 'replica-real', proto: 'pg', kind: 'pinned' });
});

test('when Docker does not answer, Laru says what to do, inside WSL2 too (Docker Engine with no daemon started, a socket the user cannot use)', async () => {
  const { dockerHint } = await import('../src/docker.ts');
  assert.match(dockerHint('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?', true)!, /sudo service docker start.*systemd=true/);
  assert.match(dockerHint('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?', false)!, /start Docker Desktop/);
  assert.match(dockerHint('permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock', true)!, /usermod -aG docker/);
  assert.match(dockerHint('spawn docker ENOENT', true)!, /install Docker Engine in it.*WSL integration/);
  assert.equal(dockerHint('Error response from daemon: something else', true), undefined, 'anything else is shown as Docker said it');
});

test("Docker Engine in a WSL distribution of the user's is told from Docker Desktop's, and the distributions wsl.exe names are read in its UTF-16", async () => {
  const { wslEngine, wslNames } = await import('../src/docker.ts');
  assert.equal(wslEngine('Ubuntu 24.04.1 LTS|5.15.167.4-microsoft-standard-WSL2\n'), true, 'Docker Engine installed in Ubuntu: WSL shuts it down when idle');
  assert.equal(wslEngine('Docker Desktop|5.15.153.1-microsoft-standard-WSL2'), false, 'Docker Desktop keeps its own distribution on');
  assert.equal(wslEngine('Rancher Desktop WSL Distribution|5.15.153.1-microsoft-standard-WSL2'), false);
  assert.equal(wslEngine('Ubuntu 22.04.4 LTS|6.8.0-48-generic'), false, 'a Linux machine of its own');
  assert.equal(wslEngine(''), false);
  assert.deepEqual(wslNames(Buffer.from('\uFEFFUbuntu\r\ndocker-desktop\r\nDebian\r\n', 'utf16le')), ['Ubuntu', 'Debian']);
  assert.deepEqual(wslNames(Buffer.from('Ubuntu-22.04\nrancher-desktop\n')), ['Ubuntu-22.04'], 'with WSL_UTF8 heard');
});

test('from Windows, Laru keeps on the WSL distribution where dockerd runs, found once, with one loop of its own there; never for Docker Desktop', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-wsl-'));
  const log = join(dir, 'wsl.log'), home = join(dir, 'home');
  // docker says what DOCKER_FAKE_INFO says; wsl.exe lists Debian and Ubuntu as running, and dockerd is in Ubuntu
  writeFileSync(join(dir, 'docker'), '#!/bin/sh\necho "$DOCKER_FAKE_INFO"\n', { mode: 0o755 });
  writeFileSync(join(dir, 'wsl.exe'), `#!/bin/sh\necho "$*" >> ${JSON.stringify(log)}\ncase "$1 $2" in\n  "-l -q") printf 'docker-desktop\\nDebian\\nUbuntu\\n' ;;\n  "-d Ubuntu") exit 0 ;;\n  "-d Debian") exit 1 ;;\nesac\n`, { mode: 0o755 });
  const keep = (info: string) => {
    rmSync(log, { force: true });
    const said = execFileSync(process.execPath, ['--input-type=module', '-e', `Object.defineProperty(process, 'platform', { value: 'win32' });
      const { keepEngineOn } = await import(${JSON.stringify(fileURLToPath(new URL('../src/docker.ts', import.meta.url)))});
      const said = [];
      await keepEngineOn((l) => said.push(l));
      await keepEngineOn((l) => said.push(l));
      process.stdout.write(JSON.stringify(said));`], { env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, DOCKER_FAKE_INFO: info, LARU_HOME: home }, encoding: 'utf8' });
    return JSON.parse(said) as string[];
  };
  const lines = async (n: number) => { for (let i = 0; i < 50 && (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0) < n; i++) await new Promise((r) => setTimeout(r, 100)); return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []; };

  const said = keep('Ubuntu 24.04.1 LTS|5.15.167.4-microsoft-standard-WSL2');
  assert.equal(said.length, 1, 'it says once which distribution it keeps on');
  assert.match(said[0], /WSL distribution Ubuntu/);
  const calls = await lines(5);
  assert.deepEqual(calls.slice(0, 3), ['-l -q --running', '-d Debian -e sh -c grep -qsx dockerd /proc/[0-9]*/comm', '-d Ubuntu -e sh -c grep -qsx dockerd /proc/[0-9]*/comm'], 'found once: the second call asks nothing again');
  assert.equal(calls.length, 5);
  for (const c of calls.slice(3)) {
    assert.match(c, /^-d Ubuntu -e sh -c exec flock -n \/tmp\/laru-keeps-docker-on sh -c /, 'each up or run starts the loop; flock keeps one');
    assert.match(c, /while grep -qsx containerd-shim \/proc\/\[0-9\]\*\/comm \|\| \[ -f "\$f" \]; do sleep 30; done/, 'on while containers run or the service does');
    assert.ok(c.endsWith(` sh ${join(home, 'daemon.json')}`), `the service's file, Laru's home: ${c}`);
  }

  assert.deepEqual(JSON.parse(readFileSync(join(home, 'wsl-engine.json'), 'utf8')), { distro: 'Ubuntu' }, 'and remembers where, to start it again');
  assert.deepEqual(keep('Docker Desktop|5.15.153.1-microsoft-standard-WSL2'), []);
  assert.equal(existsSync(log), false, 'Docker Desktop keeps its own: wsl.exe is never called');
});

test('a Docker that answers slowly is not down: it is only after a minute without an answer; one that refuses is down at once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-slow-'));
  // the engine as the files say: slow (it takes 2 s to answer), down (it cannot be reached) or fine
  writeFileSync(join(dir, 'docker'), `#!/bin/sh\n[ -f ${JSON.stringify(join(dir, 'slow'))} ] && sleep 2\nif [ -f ${JSON.stringify(join(dir, 'down'))} ]; then echo 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?' >&2; exit 1; fi\necho 27.3.1\n`, { mode: 0o755 });
  const said = execFileSync(process.execPath, ['--input-type=module', '-e', `
    const { checkDocker, dockerState, DOCKER_CHECK, SLOW_GRACE } = await import(${JSON.stringify(fileURLToPath(new URL('../src/docker.ts', import.meta.url)))});
    const { writeFileSync, rmSync } = await import('node:fs');
    DOCKER_CHECK.ms = 300;
    const out = [await checkDocker()];
    writeFileSync(${JSON.stringify(join(dir, 'slow'))}, '');
    out.push(await checkDocker(), dockerState().ok, dockerState().version);
    SLOW_GRACE.ms = 0;
    out.push(await checkDocker(), dockerState().error);
    rmSync(${JSON.stringify(join(dir, 'slow'))}); SLOW_GRACE.ms = 60000;
    out.push(await checkDocker());
    writeFileSync(${JSON.stringify(join(dir, 'down'))}, '');
    out.push(await checkDocker());
    process.stdout.write(JSON.stringify(out));`], { env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(said), [true, true, true, '27.3.1', false, 'Docker did not answer in time', true, false]);
});

test('from Windows, a WSL engine that no longer answers is started again: its distribution, remembered, and kept on', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-wake-'));
  const log = join(dir, 'wsl.log'), home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'wsl-engine.json'), JSON.stringify({ distro: 'Ubuntu' }));
  writeFileSync(join(dir, 'docker'), "#!/bin/sh\necho 'error during connect: Get \"http://localhost:2375/v1.47/version\": dial tcp 127.0.0.1:2375: connect: connection refused' >&2\nexit 1\n", { mode: 0o755 });
  writeFileSync(join(dir, 'wsl.exe'), `#!/bin/sh\necho "$*" >> ${JSON.stringify(log)}\n`, { mode: 0o755 });
  const said = execFileSync(process.execPath, ['--input-type=module', '-e', `Object.defineProperty(process, 'platform', { value: 'win32' });
    const { checkDocker } = await import(${JSON.stringify(fileURLToPath(new URL('../src/docker.ts', import.meta.url)))});
    const out = [await checkDocker(), await checkDocker()];
    process.stdout.write(JSON.stringify(out));`], { env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, LARU_HOME: home }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(said), [false, false], 'down while it starts');
  for (let i = 0; i < 50 && !existsSync(log); i++) await new Promise((r) => setTimeout(r, 100));
  const calls = readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(calls.length, 1, 'woken once, not at every question');
  assert.match(calls[0], /^-d Ubuntu -e sh -c exec flock -n \/tmp\/laru-keeps-docker-on /);
});

test('a service its compose puts under a profile starts like any other: the env says what runs, so no profile is left for compose to skip', () => {
  const doc = vf();
  doc.services['batch-service'].profiles = ['jobs'];
  doc.services.postgres.profiles = ['db'];
  const out = renderCompose(doc, spec(), ctx()).doc;
  for (const [name, s] of Object.entries(out.services)) assert.equal(s.profiles, undefined, name);
  assert.ok(out.services['batch-service-real'] && out.services.postgres);
});

test('an env reads the compose files its from lists, and the override compose itself reads beside a default one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-compose-'));
  assert.deepEqual(composeFiles(dir, 'docker-compose.yml'), ['docker-compose.yml'], 'no override there: only the file');
  writeFileSync(join(dir, 'docker-compose.override.yml'), 'services: {}\n');
  assert.deepEqual(composeFiles(dir, 'docker-compose.yml'), ['docker-compose.yml', 'docker-compose.override.yml']);
  assert.deepEqual(composeFiles(dir, 'docker-compose.yml, docker-compose.infra.yml'), ['docker-compose.yml', 'docker-compose.infra.yml', 'docker-compose.override.yml']);
  assert.deepEqual(composeFiles(dir, 'docker-compose.yml,docker-compose.override.yml'), ['docker-compose.yml', 'docker-compose.override.yml'], 'listed once');
  assert.deepEqual(composeFiles(dir, 'deploy/stack.yml'), ['deploy/stack.yml'], 'a file compose would not find by itself gets no override');
  mkdirSync(join(dir, 'ops'));
  writeFileSync(join(dir, 'ops', 'compose.override.yaml'), 'services: {}\n');
  assert.deepEqual(composeFiles(dir, 'ops/compose.yaml'), ['ops/compose.yaml', 'ops/compose.override.yaml']);
});

test('the services the map found in a compose file the env does not read are named, with that file', () => {
  const finding = (name: string) => ({ kind: 'compose-service', name, ports: [], env: [], dependsOn: [], line: 1 });
  const files = {
    'docker-compose.yml': { blob: 'a', findings: [finding('api'), finding('postgres')] },
    'docker-compose.infra.yml': { blob: 'b', findings: [finding('kafka'), finding('minio')] },
    'docker-compose.dev.yml': { blob: 'c', findings: [finding('api')] },
    'api/pom.xml': { blob: 'd', findings: [] },
  };
  const doc = { services: { api: {}, postgres: {} } } as unknown as ComposeDoc;
  assert.deepEqual(leftOut(files, ['docker-compose.yml'], doc), [{ file: 'docker-compose.infra.yml', services: ['kafka', 'minio'] }], 'a file whose services the env has anyway is no news');
  assert.deepEqual(leftOut(files, ['docker-compose.yml', 'docker-compose.infra.yml'], { services: { ...doc.services, kafka: {}, minio: {} } } as unknown as ComposeDoc), []);
});

test('nothing of an env starts by itself when Docker starts: a service that crashes restarts, one the machine stopped waits for laru up', () => {
  const doc = vf();
  doc.services['file-service'].restart = 'always';
  doc.services.postgres.restart = 'unless-stopped';
  doc.services.kafka.restart = 'no';
  const out = renderCompose(doc, spec(), ctx()).doc;
  for (const [name, s] of Object.entries(out.services)) assert.ok(s.restart === undefined || s.restart === 'no' || String(s.restart).startsWith('on-failure'), `${name}: ${s.restart}`);
  assert.equal(out.services['file-service-real'].restart, 'on-failure');
  assert.equal(out.services.postgres.restart, 'on-failure');
  assert.equal(out.services.kafka.restart, 'no');
  assert.equal(out.services['ks-tap'].restart, 'on-failure');
});
