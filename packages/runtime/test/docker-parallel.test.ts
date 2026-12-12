/**
 * Two envs brought up at once, as two agents bring up a flow env each: the second does not wait for the first's
 * health, their host ports do not collide, and a dependency that fails once while the machine is busy and comes back
 * (its restart policy) does not fail the up. Heavy: runs only with LARU_E2E=1 and Docker running.
 */
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { addRepo, initWorkspace } from '@laru/core';
import { causeOf, comesBack, down, up, workspaceKey, type EnvEvent } from '../src/index.ts';
import { dockerUp, guard } from './guard.ts';

const APP = {
  'docker-compose.yml': `services:
  db:
    image: postgres:16-alpine
    environment: { POSTGRES_PASSWORD: devpass }
    ports: ["15999:5432"]
    healthcheck: { test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U postgres"], interval: 1s, retries: 60 }
  flaky:
    image: node:22-alpine
    restart: on-failure
    entrypoint: ["sh", "-c", "if [ ! -f /m/once ]; then touch /m/once; sleep 1; exit 1; fi; sleep 6; touch /m/up; exec sleep 3600"]
    healthcheck: { test: ["CMD", "test", "-f", "/m/up"], interval: 1s, retries: 60 }
    volumes: [marks:/m]
  app:
    image: node:22-alpine
    entrypoint: ["sleep", "3600"]
    depends_on:
      db: { condition: service_healthy }
      flaky: { condition: service_healthy }
volumes:
  marks: {}
`,
};

function repo(tmp: string): string {
  const work = join(tmp, 'seed', 'shop');
  for (const [p, c] of Object.entries(APP)) {
    mkdirSync(dirname(join(work, p)), { recursive: true });
    writeFileSync(join(work, p), c);
  }
  const git = (...a: string[]) =>
    execFileSync('git', a, {
      cwd: work,
      stdio: 'pipe',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@t',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@t',
      },
    });
  git('init', '--quiet', '-b', 'main');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'first');
  const bare = join(tmp, 'remotes', 'shop.git');
  git('clone', '--quiet', '--bare', work, bare);
  return `file://${bare}`;
}

const heavy = !dockerUp ? 'Docker is not running' : process.env.LARU_E2E !== '1' ? 'set LARU_E2E=1' : false;

test('the cause compose gives is its last error, else its last line', () => {
  assert.equal(
    causeOf([' Container x Started', 'dependency failed to start: container y is unhealthy', '']),
    'dependency failed to start: container y is unhealthy',
  );
  assert.equal(causeOf(['one', 'the last']), 'the last');
  assert.equal(causeOf([]), 'docker compose said nothing');
});

test('a container its restart policy starts again is waited for, until it has failed three times; one with no policy has failed', () => {
  assert.deepEqual(
    [
      ['on-failure', 1],
      ['always', 0],
      ['unless-stopped', 2],
      ['on-failure', 3],
      ['no', 0],
      ['', 0],
    ].map(([restartPolicy, restarts]) =>
      comesBack({ restartPolicy: String(restartPolicy), restarts: Number(restarts) }),
    ),
    [true, true, true, false, false, false],
  );
});

test(
  'two envs up at once overlap their wait for health, keep their ports apart and ride out a dependency that came back',
  { skip: heavy, timeout: 10 * 60_000 },
  async (t) => {
    const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-par-')));
    process.env.LARU_HOME = join(tmp, 'home');
    process.env.LARU_VAULT_KEYSTORE = 'file';
    mkdirSync(process.env.LARU_HOME, { recursive: true });
    writeFileSync(join(process.env.LARU_HOME, 'config.yaml'), 'maxEnvs: 9\n');
    const ws = initWorkspace(join(tmp, 'ws'), { app: 'shop', title: 'Shop' });
    await addRepo(ws, repo(tmp));
    mkdirSync(join(ws.root, 'envs'));
    for (const e of ['a', 'b']) writeFileSync(join(ws.root, 'envs', `${e}.yaml`), 'from: shop:docker-compose.yml\n');
    const g = guard(workspaceKey(ws));
    t.after(async () => {
      for (const e of ['a', 'b']) await down(ws, e, { caches: true, data: true }).catch(() => undefined);
      g.check();
    });

    const seen: Record<string, EnvEvent[]> = { a: [], b: [] };
    const fail = (e: { message: string; logs?: string[] }) => {
      throw new Error(`${e.message}\n${(e.logs ?? []).join('\n')}`);
    };
    const [a, b] = await Promise.all(
      ['a', 'b'].map((env) => up(ws, { env, onEvent: (ev) => seen[env].push(ev) }).catch(fail)),
    );
    const at = (env: string, match: (e: EnvEvent) => boolean) => seen[env].find(match)?.t ?? Infinity;
    const built = (env: string) => at(env, (e) => e.kind === 'phase' && e.phase === 'build');
    const appUp = (env: string) =>
      at(env, (e) => e.kind === 'service' && e.service === 'app' && ['running', 'healthy'].includes(String(e.health)));
    const [first, second] = built('a') <= built('b') ? ['a', 'b'] : ['b', 'a'];
    assert.ok(
      built(second) < appUp(first),
      `${second} built at +${built(second) - built(first)} ms, before ${first}'s app started at +${appUp(first) - built(first)} ms: it did not wait for ${first}'s health`,
    );
    const port = (r: typeof a) => r.addresses.find((x) => x.service === 'db')?.url;
    assert.ok(port(a) && port(b) && port(a) !== port(b), `db at ${port(a)} and ${port(b)}`);
    // compose may ride out the restart itself (as on the CI's Linux runner) or give up on it, and then Laru asks it again
    // ("it started again, so docker compose up goes on"): either way flaky failed once and the up went on
    for (const env of ['a', 'b']) {
      const restarts = Number(execFileSync('docker', ['inspect', '-f', '{{.RestartCount}}', `ks-shop-${env}-flaky-1`], { encoding: 'utf8' }).trim());
      assert.ok(restarts >= 1, `${env}: flaky failed once and the up went on (restarts: ${restarts})`);
    }
  },
);
