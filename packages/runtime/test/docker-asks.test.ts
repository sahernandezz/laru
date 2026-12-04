/** How often Laru starts a docker to read an env: from Windows each process holds the service's thread while it starts. */
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { docker, followDocker, inspectEnv } from '../src/index.ts';

const bin = mkdtempSync(join(tmpdir(), 'ks-fake-docker-')), log = join(bin, 'log'), events = join(bin, 'events');
writeFileSync(events, '');
// `ps` lists one container, `inspect` describes it, `events` says each line written to its file, the rest answers nothing
writeFileSync(join(bin, 'docker'), `#!/bin/sh
printf '%s\\n' "$1" >> "${log}"
case "$1" in
  ps) echo c1 ;;
  inspect) echo '[{"Id":"c1c1c1c1c1c1c1","Name":"/web","Config":{"Image":"web","Labels":{}},"State":{"Status":"running","ExitCode":0,"OOMKilled":false,"StartedAt":""},"NetworkSettings":{"Networks":{},"Ports":{}}}]' ;;
  events) exec tail -f "${events}" ;;
esac
`);
chmodSync(join(bin, 'docker'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;
const ws = { root: mkdtempSync(join(tmpdir(), 'ks-asks-')) };
const asks = () => readFileSync(log, 'utf8').split('\n').filter((l) => l === 'ps').length;

test('a command (no events followed) asks each time; reads at once share one question', async () => {
  writeFileSync(log, '');
  await inspectEnv(ws, 'local');
  await inspectEnv(ws, 'local');
  assert.equal(asks(), 2);
  const [a, b] = await Promise.all([inspectEnv(ws, 'local'), inspectEnv(ws, 'local')]);
  assert.equal(asks(), 3);
  assert.deepEqual(a.map((c) => c.name), ['web']);
  assert.deepEqual(b, a);
});

test('the service, following Docker’s events, asks again only after an event or a command that changes something', async () => {
  followDocker();
  for (let i = 0; i < 50 && !readFileSync(log, 'utf8').includes('events'); i++) await sleep(20);
  await sleep(50);
  writeFileSync(log, '');
  for (let i = 0; i < 5; i++) await inspectEnv(ws, 'local');
  assert.equal(asks(), 1, 'one question for five reads');
  await docker(['exec', 'c1', 'true']);
  await inspectEnv(ws, 'local');
  assert.equal(asks(), 1, 'an exec changes no container');
  appendFileSync(events, 'container\n');
  for (let i = 0; i < 100 && asks() === 1; i++) { await sleep(30); await inspectEnv(ws, 'local'); }
  assert.equal(asks(), 2, 'a container changed: asked again, once');
  await docker(['compose', 'up', '-d']);
  await inspectEnv(ws, 'local');
  await inspectEnv(ws, 'local');
  assert.equal(asks(), 3, 'Laru changed one itself');
});
