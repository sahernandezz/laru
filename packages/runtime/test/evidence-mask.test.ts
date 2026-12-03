/**
 * What leaves the machine is masked whatever `mask` says: the evidence git takes to the team, with masking off on this
 * machine (the default), carries no vault value, no secret header, no secret field of a body, while the run on this
 * machine keeps what passed.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { stateDir, type Workspace } from '@laru/core';
import { createMasker, writeMaskFile, type Trace } from '@laru/trace';
import { envDir } from '../src/env.ts';
import { exportRunEvidence, maskTrace, sharedMasker, shareRunEvidence } from '../src/runs.ts';

const SECRET = 'vault-Value-93kq';
const PLAIN = ['vault-Value-93kq', 'k-123456789', 's3ss10n-id', 'Passw0rd!x', 'abc123token', '$2a$10$abcdefghijklmnopqrstuv'];

const trace = (): Trace => ({
  v: 1, run: '7', flow: 'login', test: 'login', env: 'local', t0: 0, durationMs: 10, status: 'passed', story: true, pwTrace: 'trace.zip',
  participants: [], steps: [{ n: 1, title: 'Entra', t0: 0, t1: 5, status: 'passed' }],
  exchanges: [
    {
      id: 'x1', kind: 'http', from: 'browser', to: 'api', t0: 1, label: 'POST /login', ok: true, origin: 'observed', method: 'POST', path: '/login', query: 'next=/home&token=abc123token',
      reqHeaders: { authorization: 'Bearer abc.def.ghi', 'x-api-key': 'k-123456789', cookie: 'sid=s3ss10n-id', 'content-type': 'application/json' },
      resHeaders: { 'set-cookie': 'sid=s3ss10n-id; HttpOnly', 'content-type': 'application/json' },
      req: { bytes: 40, text: '{"user":"ana","password":"Passw0rd!x"}' }, res: { bytes: 40, text: `{"ok":true,"note":"${SECRET}"}` },
    },
    { id: 'x2', kind: 'sql', from: 'api', to: 'db', t0: 2, label: 'SELECT shop.users', ok: true, origin: 'observed', result: { cols: ['email', 'password_hash'], rows: [['ana@example.com', '$2a$10$abcdefghijklmnopqrstuv']], more: 0 } },
  ],
  logs: [{ id: 'l1', t: 3, service: 'api', level: 'info', line: `connected with ${SECRET}` }],
});

function runOn(root: string) {
  const ws = { root, app: 'shop' } as Workspace;
  const runs = join(stateDir(ws), 'runs'), dir = join(runs, '7');
  mkdirSync(join(dir, 'flows', 'login'), { recursive: true });
  mkdirSync(join(dir, 'out'), { recursive: true });
  writeFileSync(join(dir, 'run.json'), JSON.stringify({ id: '7', env: 'local', ephemeral: false, flows: ['login'], phase: 'done', status: 'passed', startedAt: '2026-11-27T10:00:00.000Z', pid: 1, results: { login: { status: 'passed', ms: 10 } } }));
  writeFileSync(join(runs, 'index.jsonl'), JSON.stringify({ run: '7', flow: 'login', status: 'passed', at: '2026-11-27T10:00:00.000Z' }) + '\n');
  writeFileSync(join(dir, 'flows', 'login', 'trace.json'), JSON.stringify(trace()));
  writeFileSync(join(dir, 'flows', 'login', 'trace.zip'), 'unmasked');
  writeFileSync(join(dir, 'flows', 'login', 'video.webm'), 'video');
  writeFileSync(join(dir, 'out', 'events.jsonl'), [
    { e: 'test-begin', test: 't', file: '/ks/ws/docs/flows/login/login.spec.ts' },
    { e: 'step-end', test: 't', title: 'Entra', error: `expected ${SECRET}` },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  mkdirSync(join(envDir(ws, 'local'), 'tap'), { recursive: true });
  writeMaskFile(join(envDir(ws, 'local'), 'tap', 'mask.json'), [SECRET], false);
  return { ws, flow: join(dir, 'flows', 'login'), ev: join(root, 'evidence', 'login') };
}

test('with masking off, the shared evidence carries no secret; the run on this machine keeps what passed', () => {
  const { ws, flow, ev } = runOn(mkdtempSync(join(tmpdir(), 'laru-evm-')));
  assert.ok(shareRunEvidence(ws, '7', 'login'));
  const shared = readFileSync(join(ev, 'flows', 'login', 'trace.json'), 'utf8') + readFileSync(join(ev, 'out', 'events.jsonl'), 'utf8') + readFileSync(join(ev, 'evidence.json'), 'utf8');
  for (const s of PLAIN) assert.ok(!shared.includes(s), `shared: ${s}`);
  const t = JSON.parse(readFileSync(join(ev, 'flows', 'login', 'trace.json'), 'utf8')) as Trace;
  assert.equal(t.pwTrace, undefined, 'Playwright\'s trace is not shared, so the trace no longer names it');
  assert.equal(t.exchanges[0].reqHeaders!['content-type'], 'application/json', 'what is no secret stays readable');
  assert.equal(JSON.parse(t.exchanges[0].req!.text!).user, 'ana');
  assert.equal(t.exchanges[1].result!.rows[0][0], 'ana@example.com');
  assert.ok(!existsSync(join(ev, 'flows', 'login', 'trace.zip')));
  // the person's own view: what passed, as it passed
  const local = readFileSync(join(flow, 'trace.json'), 'utf8');
  for (const s of PLAIN) assert.ok(local.includes(s), `local: ${s}`);
});

test('masking a masked trace changes nothing, and a vault value is marked as the env\'s key marks it', () => {
  const { ws } = runOn(mkdtempSync(join(tmpdir(), 'laru-evm-')));
  const m = sharedMasker(ws, 'local');
  const once = maskTrace(trace(), m);
  assert.deepEqual(maskTrace(once, m), once);
  assert.ok(once.logs[0].line.endsWith(createMasker([SECRET], JSON.parse(readFileSync(join(envDir(ws, 'local'), 'tap', 'mask.json'), 'utf8')).key).text(SECRET)));
});

test('an ephemeral run whose values went with its env falls back to the env\'s; shared again, the run keeps what was masked when it ended', () => {
  const { ws, flow, ev } = runOn(mkdtempSync(join(tmpdir(), 'laru-evm-')));
  const run = JSON.parse(readFileSync(join(flow, '..', '..', 'run.json'), 'utf8'));
  writeFileSync(join(flow, '..', '..', 'run.json'), JSON.stringify({ ...run, ephemeral: true }));
  assert.ok(shareRunEvidence(ws, '7', 'login'), 'no tap of its own: the env\'s values');
  const first = readFileSync(join(ev, 'flows', 'login', 'trace.json'), 'utf8');
  assert.ok(!first.includes(SECRET));
  rmSync(join(envDir(ws, 'local'), 'tap'), { recursive: true });
  writeFileSync(join(flow, 'video-luis.webm'), 'luis');
  assert.ok(shareRunEvidence(ws, '7', 'login'));
  assert.equal(readFileSync(join(ev, 'flows', 'login', 'trace.json'), 'utf8'), first);
  assert.equal(readFileSync(join(ev, 'flows', 'login', 'video-luis.webm'), 'utf8'), 'luis');
});

test('a failed flow, exported for a CI job\'s artifact, goes masked as shared evidence does, and never into evidence/', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-evm-'));
  const { ws, flow, ev } = runOn(root);
  const run = JSON.parse(readFileSync(join(flow, '..', '..', 'run.json'), 'utf8'));
  writeFileSync(join(flow, '..', '..', 'run.json'), JSON.stringify({ ...run, status: 'failed', results: { login: { status: 'failed', ms: 10 } } }));
  const to = join(root, 'laru-evidence');
  assert.equal(exportRunEvidence(ws, '7', 'login', to), join(to, 'login'));
  const out = readFileSync(join(to, 'login', 'flows', 'login', 'trace.json'), 'utf8') + readFileSync(join(to, 'login', 'out', 'events.jsonl'), 'utf8');
  for (const s of PLAIN) assert.ok(!out.includes(s), `exported: ${s}`);
  assert.equal(readFileSync(join(to, 'login', 'flows', 'login', 'video.webm'), 'utf8'), 'video');
  assert.ok(!existsSync(join(to, 'login', 'flows', 'login', 'trace.zip')), 'Playwright\'s own trace is never exported');
  assert.ok(!existsSync(ev), 'a failure is no shared evidence');
  assert.equal(exportRunEvidence(ws, '7', 'other', to), undefined, 'a flow the run did not play');
  assert.equal(exportRunEvidence(ws, '8', 'login', to), undefined, 'a run that is not there');
});
