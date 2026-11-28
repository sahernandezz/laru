/**
 * What the agent is answered leaves the machine: env logs, a command's output, SQL results and a run's evidence come
 * masked with `mask` off (the default), against a fake `docker` first on PATH whose every answer holds a vault value.
 */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadWorkspace } from '@laru/core';
import { envDir, readConfig, runsDir } from '@laru/runtime';
import { writeMaskFile } from '@laru/trace';
import { makeFixture } from '../../../packages/core/test/fixture.ts';
import { run } from '../src/cli.ts';
import { createServer } from '../src/mcp.ts';

const SECRET = 'vault-Value-93kq';

test('with mask off, the MCP answers env logs, exec output, SQL and run evidence masked; a read never runs a psql command', async (t) => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  await run(['init', root, '--app', 'shop'], { log: () => {}, err: () => {} });
  assert.equal(readConfig().mask, false, 'masking is off on this machine');
  const w = loadWorkspace(root);
  mkdirSync(join(envDir(w, 'local'), 'tap'), { recursive: true });
  writeMaskFile(join(envDir(w, 'local'), 'tap', 'mask.json'), [SECRET], false);
  writeFileSync(join(envDir(w, 'local'), 'compose.yml'), 'services:\n  db:\n    image: postgres:16\n');
  const bin = join(fx.tmp, 'bin'), seen = join(fx.tmp, 'docker-calls');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), `#!/bin/sh
echo "$*" >> "${seen}"
case "$1" in
  ps) echo abc123456789 ;;
  inspect) echo '[{"Id":"abc123456789xx","Name":"/ks-shop-local-db-1","Config":{"Image":"postgres:16","Labels":{"keelson.service":"db","com.docker.compose.service":"db"},"Env":["POSTGRES_USER=app"]},"State":{"Status":"running"},"NetworkSettings":{}}]' ;;
  logs) echo "2026-11-27T10:00:00.000Z connected with ${SECRET} token=tok-778899" ;;
  exec) case "$*" in *psql*) cat > /dev/null; printf 'note,api_key\\n${SECRET},k-123456789\\n' ;; *) echo "DB_PASSWORD=${SECRET}" ;; esac ;;
esac
`);
  chmodSync(join(bin, 'docker'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  t.after(() => { process.env.PATH = path; });

  // a run whose trace, kept with masking off, holds a secret header and a vault value
  const dir = join(runsDir(w), '7');
  mkdirSync(join(dir, 'flows', 'login'), { recursive: true });
  writeFileSync(join(dir, 'run.json'), JSON.stringify({ id: '7', env: 'local', ephemeral: false, flows: ['login'], phase: 'done', status: 'passed', startedAt: '2026-11-27T10:00:00.000Z', pid: 1, results: { login: { status: 'passed', ms: 10, trace: 'flows/login/trace.json' } } }));
  writeFileSync(join(dir, 'flows', 'login', 'trace.json'), JSON.stringify({ v: 1, run: '7', flow: 'login', test: 'login', env: 'local', t0: 0, durationMs: 10, status: 'passed', story: true, participants: [], steps: [{ n: 1, title: 'Entra', t0: 0, t1: 5, status: 'passed' }],
    exchanges: [{ id: 'x1', kind: 'http', from: 'browser', to: 'api', t0: 1, step: 1, label: 'POST /login', status: 500, ok: false, origin: 'observed', method: 'POST', path: '/login', reqHeaders: { 'x-api-key': 'k-123456789' }, res: { bytes: 30, text: `{"error":"${SECRET}"}` } }], logs: [] }));

  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(root).connect(a);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(b);
  t.after(() => client.close());
  const text = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })).content as Array<{ text: string }>)[0].text;

  const answers = {
    env_logs: await text('env_logs', { env: 'local', service: 'db' }),
    service_exec: await text('service_exec', { env: 'local', service: 'db', command: 'env' }),
    db_query: await text('db_query', { env: 'local', sql: 'SELECT note, api_key FROM t' }),
    run_evidence: await text('run_evidence', { run: '7', flow: 'login', exchange: 'x1', budget: 4000 }),
  };
  assert.match(answers.env_logs, /connected with …/, 'the line is there, its secret is not');
  for (const [tool, said] of Object.entries(answers)) for (const s of [SECRET, 'tok-778899', 'k-123456789']) assert.ok(!said.includes(s), `${tool} shows ${s}:\n${said}`);
  assert.ok(existsSync(join(dir, 'flows', 'login', 'trace.json')) && readFileSync(join(dir, 'flows', 'login', 'trace.json'), 'utf8').includes(SECRET), 'the run on this machine is as it passed');

  // psql would run `\c - postgres` as its own command and go on as the owner: a read refuses any backslash, before Docker
  const before = readFileSync(seen, 'utf8');
  assert.match(await text('db_query', { env: 'local', sql: '\\c - postgres\nDELETE FROM t' }).catch((e: Error) => e.message), /backslash commands/);
  assert.equal(readFileSync(seen, 'utf8').split('\n').filter((l) => /psql/.test(l)).length, before.split('\n').filter((l) => /psql/.test(l)).length, 'nothing reached psql');
  assert.match(before, /psql .*-U ks_reader/, 'a read goes as the read-only role');
});
