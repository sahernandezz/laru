/**
 * A cloud's managed services, run inside an env: LocalStack for AWS (S3, SQS, SNS, DynamoDB, Kinesis, Secrets
 * Manager), the Pub/Sub and Firestore emulators of Google Cloud, Azurite for Azure's storage. Opt-in per env
 * (`emulators: [aws]` in envs/<env>.yaml), each image pinned by digest. The services that use the cloud's SDK are
 * pointed at it, with a region and credentials that are plainly not real: a call that misses the emulator reaches no
 * real account.
 */
import { CLOUD_SDK, IMAGE_KINDS, type Cloud, type Graph } from '@laru/core';
import type { ComposeDoc, Service } from './compose.ts';
import type { Joined } from './join.ts';

export const CLOUDS: Cloud[] = ['aws', 'gcp', 'azure'];

// the last LocalStack that starts without an account's auth token (its 2026.x images ask for one)
const LOCALSTACK = 'localstack/localstack:4.14.0@sha256:3ebc37595918b8accb852f8048fef2aff047d465167edd655528065b07bc364a';
const GCLOUD = 'gcr.io/google.com/cloudsdktool/google-cloud-cli:594.0.1-emulators@sha256:17b4e7f940db19984c051a321c32f57bf679cb7148835fd16ddc7ce2908a70d8';
const AZURITE = 'mcr.microsoft.com/azure-storage/azurite:3.38.0@sha256:c26024d62bf4a5b88a40968afd217234c00e1fc9a4790dc6105d1ca7979f6eec';

/** Made here, never written down: values no real account has (an AWS region that does not exist sends nowhere). */
const fake = (...parts: string[]) => parts.join('-');
const REGION = fake('laru', 'local', '1'), PROJECT = fake('laru', 'local'), ACCOUNT = ['laru', 'local'].join('');
const health = (url: string) => ({ test: ['CMD-SHELL', `curl -fsS ${url} >/dev/null`], interval: '3s', timeout: '3s', retries: 40, start_period: '60s', start_interval: '2s' });

/** A cloud's emulators as compose services, and what the services that use them are given. */
export function emulatorsOf(cloud: Cloud): { services: Record<string, Service>; env: Record<string, string>; image: RegExp; note?: string } {
  if (cloud === 'aws') return {
    image: /localstack|moto/,
    services: { localstack: { image: LOCALSTACK, environment: { ALLOW_NONSTANDARD_REGIONS: '1' }, ports: [{ target: 4566, protocol: 'tcp' }], healthcheck: health('http://127.0.0.1:4566/_localstack/health') } },
    // a bucket's own host (`receipts.localstack`) resolves nowhere on the env's network
    note: 'S3 there is path-style (http://localstack:4566/<bucket>): a client that asks for virtual hosts needs forcePathStyle (JS v3, Java v2) or addressing_style=path (Python)',
    env: { AWS_ENDPOINT_URL: 'http://localstack:4566', AWS_REGION: REGION, AWS_DEFAULT_REGION: REGION, AWS_ACCESS_KEY_ID: fake('laru', 'local'), AWS_SECRET_ACCESS_KEY: fake('laru', 'local', 'not', 'a', 'secret') },
  };
  if (cloud === 'gcp') return {
    image: /google-cloud-cli|cloud-sdk|pubsub-emulator|firestore-emulator/,
    services: {
      'pubsub-emulator': { image: GCLOUD, command: ['gcloud', 'beta', 'emulators', 'pubsub', 'start', '--host-port=0.0.0.0:8085', `--project=${PROJECT}`], ports: [{ target: 8085, protocol: 'tcp' }], healthcheck: health('http://127.0.0.1:8085') },
      'firestore-emulator': { image: GCLOUD, command: ['gcloud', 'emulators', 'firestore', 'start', '--host-port=0.0.0.0:8080', `--project=${PROJECT}`], ports: [{ target: 8080, protocol: 'tcp' }], healthcheck: health('http://127.0.0.1:8080') },
    },
    env: { PUBSUB_EMULATOR_HOST: 'pubsub-emulator:8085', PUBSUB_PROJECT_ID: PROJECT, FIRESTORE_EMULATOR_HOST: 'firestore-emulator:8080', GOOGLE_CLOUD_PROJECT: PROJECT, GCLOUD_PROJECT: PROJECT },
  };
  const key = Buffer.from(fake('laru', 'local', 'azurite', 'key')).toString('base64');
  const at = (port: number) => `http://azurite:${port}/${ACCOUNT}`;
  return {
    image: /azurite/,
    services: { azurite: { image: AZURITE, command: ['azurite', '--blobHost', '0.0.0.0', '--queueHost', '0.0.0.0', '--tableHost', '0.0.0.0', '--skipApiVersionCheck', '--loose'], environment: { AZURITE_ACCOUNTS: `${ACCOUNT}:${key}` }, ports: [10000, 10001, 10002].map((target) => ({ target, protocol: 'tcp' })) } },
    env: { AZURE_STORAGE_CONNECTION_STRING: `DefaultEndpointsProtocol=http;AccountName=${ACCOUNT};AccountKey=${key};BlobEndpoint=${at(10000)};QueueEndpoint=${at(10001)};TableEndpoint=${at(10002)};` },
  };
}

/** AWS SDKs that do not read AWS_ENDPOINT_URL, by their map ids: JS v2, Java v1, Go v1, rusoto. */
const NO_ENDPOINT_ENV = /^dep:(npm:aws-sdk|maven:com\.amazonaws:aws-java-sdk.*|go:github\.com\/aws\/aws-sdk-go|cargo:rusoto_.*)$/;

/** The services of the compose (or of `names`, one project's) that use a cloud: those whose code depends on its SDK; with none known, every one that is not a store. */
export function emulatorUsers(g: Graph | null, doc: ComposeDoc, cloud: Cloud, names = Object.keys(doc.services)): string[] {
  const own = names.filter((n) => g?.outOf(`svc:${n}`).some((f) => f.p === 'depends-on' && CLOUD_SDK[cloud].test(g.nodes.get(f.o)?.name ?? '')));
  return own.length ? own : names.filter((n) => !IMAGE_KINDS.some(([re, type]) => type === 'datastore' && re.test(String(doc.services[n].image ?? ''))));
}

/** A joint env's projects as addEmulators reads them: each one's services, those `share` runs in place of its own, and the clouds it asks for (`clouds`, the joint file's, are every one's). */
export function jointProjects(joined: Joined, members: Array<{ repo: string; env: string; spec: { emulators?: Cloud[] } }>, clouds: Cloud[] = []) {
  return members.map((m) => ({
    repo: m.repo, env: m.env, clouds: [...clouds, ...(m.spec.emulators ?? [])],
    services: Object.keys(joined.doc.services).filter((u) => joined.repoOf[u] === m.repo),
    shared: Object.entries(joined.shareAlias).filter(([dropped]) => joined.repoOf[dropped] === m.repo).map(([, used]) => used),
  }));
}

/**
 * Adds an env's emulators to its compose, before anything reads it: each user waits for them and has their values in
 * its environment (over any the compose sets, a `${…}` included, so the vault does not ask for it). A compose that
 * already runs an emulator of that cloud keeps its own. `projects` (a joint env): one emulator of each cloud for all,
 * its users chosen in each project that asks for that cloud as in an env of its own (one that runs its own, or uses
 * another project's in place of its own through `share`, keeps it).
 */
export function addEmulators(doc: ComposeDoc, clouds: Cloud[], g: Graph | null, projects?: Array<{ services: string[]; shared?: string[]; clouds: Cloud[] }>): { added: string[]; users: Record<string, string[]>; warnings: string[] } {
  const out = { added: [] as string[], users: {} as Record<string, string[]>, warnings: [] as string[] };
  for (const cloud of clouds) {
    const e = emulatorsOf(cloud);
    const asking: Array<{ services: string[]; shared?: string[] }> = projects ? projects.filter((p) => p.clouds.includes(cloud)) : [{ services: Object.keys(doc.services) }];
    const need = asking.filter((p) => {
      const already = [...p.services, ...(p.shared ?? [])].find((n) => e.image.test(String(doc.services[n]?.image ?? '')));
      if (already) out.warnings.push(`emulators: ${cloud}: the compose already runs ${already}; Laru adds none for its project`);
      return !already;
    }).map((p) => p.services);
    if (!need.length) continue;
    const users = need.flatMap((names) => emulatorUsers(g, doc, cloud, names)).filter((n) => !out.added.includes(n));
    for (const [n, s] of Object.entries(e.services)) {
      if (doc.services[n]) { out.warnings.push(`emulators: ${cloud}: the compose has a service named ${n}; Laru adds no other`); continue; }
      doc.services[n] = s;
      out.added.push(n);
    }
    for (const u of users) {
      const s = doc.services[u];
      const env: Record<string, unknown> = Array.isArray(s.environment) ? Object.fromEntries((s.environment as string[]).map((x) => { const i = x.indexOf('='); return i < 0 ? [x, null] : [x.slice(0, i), x.slice(i + 1)]; })) : { ...(s.environment ?? {}) };
      s.environment = { ...env, ...e.env };
      s.depends_on = { ...(s.depends_on ?? {}), ...Object.fromEntries(Object.keys(e.services).filter((n) => out.added.includes(n)).map((n) => [n, { condition: 'service_healthy', required: true }])) };
    }
    out.users[cloud] = users;
    // still given the fake region and keys: what misses the emulator reaches no account
    const old = cloud === 'aws' ? users.filter((u) => g?.outOf(`svc:${u}`).some((f) => f.p === 'depends-on' && NO_ENDPOINT_ENV.test(f.o))) : [];
    if (old.length) out.warnings.push(`emulators: aws: ${old.join(', ')} ${old.length === 1 ? 'uses an AWS SDK' : 'use AWS SDKs'} that ${old.length === 1 ? 'does' : 'do'} not read AWS_ENDPOINT_URL (JS v2, Java v1, Go v1, rusoto): ${old.length === 1 ? 'its' : 'their'} calls reach neither LocalStack nor a real account until ${old.length === 1 ? 'its client is' : 'their clients are'} given http://localstack:4566`);
  }
  return out;
}
