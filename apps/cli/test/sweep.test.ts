/** The service's sweep, at its start and every 6 hours: each workspace's runs to their retention, with no run ending. */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initWorkspace, register } from '@laru/core';
import { sweepAll } from '../src/daemon.ts';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-sweep-')));
// a docker that knows nothing: the sweep's Docker half finds nothing to clean, and never reaches the machine's
const bin = join(tmp, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'docker'), '#!/bin/sh\nexit 0\n');
chmodSync(join(bin, 'docker'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;
process.env.LARU_HOME = join(tmp, 'home');
process.env.HOME = join(tmp, 'user');

test('a backlog of runs goes at the next sweep: each flow keeps its last five and its last pass, the rest at once', async () => {
  const ws = initWorkspace(join(tmp, 'ws'), { app: 'shop' });
  await register(ws.root);
  const runs = join(ws.root, '.laru', 'runs');
  // eight runs of flow a, the first the only green: 1 (its last pass) and 4..8 stay; 2 and 3 go, whatever their age
  for (let n = 1; n <= 8; n++) {
    const id = String(n), status = n === 1 ? 'passed' : 'failed';
    mkdirSync(join(runs, id, 'flows', 'a'), { recursive: true });
    writeFileSync(join(runs, id, 'run.json'), JSON.stringify({ id, env: 'local', flows: ['a'], status, startedAt: new Date(Date.now() - (10 - n) * 3600_000).toISOString(), pid: 1, results: { a: { status } } }));
    writeFileSync(join(runs, id, 'flows', 'a', 'video.webm'), Buffer.alloc(1024, 1));
  }
  writeFileSync(join(runs, 'index.jsonl'), Array.from({ length: 8 }, (_, i) => JSON.stringify({ run: String(i + 1), flow: 'a', status: i ? 'failed' : 'passed' })).join('\n') + '\n');
  await sweepAll();
  assert.deepEqual(readdirSync(runs).filter((f) => /^\d+$/.test(f)).sort((a, b) => Number(a) - Number(b)), ['1', '4', '5', '6', '7', '8']);
  const last = JSON.parse(readFileSync(join(runs, 'prune.json'), 'utf8')) as { removed: { runs: number }; failed: number };
  assert.deepEqual([last.removed.runs, last.failed], [2, 0], 'what it did is kept for «Recolector de basura»');
  assert.ok(existsSync(join(runs, '1', 'flows', 'a', 'video.webm')), 'the last pass keeps its video');
});
