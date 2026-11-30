import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { importEvidence, shareEvidence as share, stateDir, type EvidenceMask, type Workspace } from '../src/index.ts';

/** The caller masks; these tests are about what travels, so their mask changes nothing. */
const shareEvidence = (ws: Workspace, id: string, slug: string, mask: EvidenceMask = (_, t) => t) => share(ws, id, slug, mask);

const wsAt = (root: string) => ({ root }) as Workspace;
const index = (root: string) => readFileSync(join(stateDir({ root }), 'runs', 'index.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

function runOn(root: string, id: string, at: string, status: string, spec = '/ks/ws/docs/flows/login/login.spec.ts') {
  const dir = join(stateDir({ root }), 'runs', id);
  mkdirSync(join(dir, 'flows', 'login'), { recursive: true });
  mkdirSync(join(dir, 'out'), { recursive: true });
  writeFileSync(join(dir, 'run.json'), JSON.stringify({ id, env: 'local', ephemeral: false, flows: ['login', 'other'], phase: 'done', status, startedAt: at, pid: 1, results: { login: { status, ms: 10 }, other: { status: 'passed', ms: 5 } } }));
  writeFileSync(join(dir, 'flows', 'login', 'trace.json'), '{"test":"login"}');
  writeFileSync(join(dir, 'flows', 'login', 'video.webm'), 'video');
  writeFileSync(join(dir, 'out', 'events.jsonl'), [
    { e: 'test-begin', test: 'a', file: spec }, { e: 'step', test: 'a' },
    { e: 'test-begin', test: 'b', file: '/ks/ws/docs/flows/other/other.spec.ts' }, { e: 'step', test: 'b' }, { e: 'phase' },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  writeFileSync(join(stateDir({ root }), 'runs', 'index.jsonl'), JSON.stringify({ run: id, flow: 'login', status, at, key: 'k1', env: 'local' }) + '\n', { flag: 'a' });
}

test('the last passing evidence of a flow travels by git and opens as a run of the machine that receives it', () => {
  const mine = mkdtempSync(join(tmpdir(), 'laru-ev-'));
  runOn(mine, '7', '2026-10-26T10:00:00.000Z', 'passed');
  symlinkSync('/etc/hosts', join(stateDir({ root: mine }), 'runs', '7', 'flows', 'login', 'hosts'));
  // what an encode or an upload was still writing, left by a process that was killed
  for (const n of ['video.mp4.4242.part.mp4', 'video-luis.webm.part']) writeFileSync(join(stateDir({ root: mine }), 'runs', '7', 'flows', 'login', n), 'half');
  assert.ok(shareEvidence(wsAt(mine), '7', 'login'));
  const ev = join(mine, 'evidence', 'login');
  assert.ok(existsSync(join(ev, 'flows', 'login', 'video.webm')));
  assert.ok(!existsSync(join(ev, 'flows', 'login', 'hosts')), 'a link is never shared');
  assert.deepEqual(readdirSync(join(ev, 'flows', 'login')).filter((n) => n.includes('.part')), [], 'nor a file still being written');
  assert.deepEqual(readFileSync(join(ev, 'out', 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).test ?? null), ['a', 'a', null], 'only this flow\'s events');
  assert.deepEqual(importEvidence(wsAt(mine)), [], 'the machine that shared it does not import it again');

  // A teammate clones it: one older run of their own, a failure of login after the shared pass.
  const theirs = mkdtempSync(join(tmpdir(), 'laru-ev-'));
  cpSync(join(mine, 'evidence'), join(theirs, 'evidence'), { recursive: true });
  runOn(theirs, '3', '2026-10-26T11:00:00.000Z', 'failed');
  assert.deepEqual(importEvidence(wsAt(theirs)), ['4']);
  const run = JSON.parse(readFileSync(join(stateDir({ root: theirs }), 'runs', '4', 'run.json'), 'utf8'));
  assert.deepEqual([run.id, run.flows, run.status, run.shared, run.origin, run.pid], ['4', ['login'], 'passed', true, '7', undefined]);
  assert.equal(readFileSync(join(stateDir({ root: theirs }), 'runs', '4', 'flows', 'login', 'video.webm'), 'utf8'), 'video');
  assert.deepEqual(index(theirs).map((x) => [x.run, x.status]), [['4', 'passed'], ['3', 'failed']], 'their later failure stays the result of login');
  assert.deepEqual(importEvidence(wsAt(theirs)), [], 'imported once');
});

test("a phone's flow shares its play's events: its spec is its Maestro file", () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-ev-'));
  runOn(root, '7', '2026-10-26T10:00:00.000Z', 'passed', '/ws/docs/flows/login/login.maestro.yaml');
  assert.ok(shareEvidence(wsAt(root), '7', 'login'));
  assert.deepEqual(readFileSync(join(root, 'evidence', 'login', 'out', 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).test ?? null), ['a', 'a', null]);
});

test('an older pass never replaces newer shared evidence, and a failed flow is never shared', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-ev-'));
  runOn(root, '9', '2026-10-26T12:00:00.000Z', 'passed');
  runOn(root, '8', '2026-10-26T09:00:00.000Z', 'passed');
  runOn(root, '10', '2026-10-26T13:00:00.000Z', 'failed');
  assert.ok(shareEvidence(wsAt(root), '9', 'login'));
  assert.equal(shareEvidence(wsAt(root), '8', 'login'), false);
  assert.equal(shareEvidence(wsAt(root), '10', 'login'), false);
  assert.equal(JSON.parse(readFileSync(join(root, 'evidence', 'login', 'evidence.json'), 'utf8')).run.origin, '9');
});

test('a link anywhere on the way is never followed: not evidence/, not a flow\'s folders, not when sharing', () => {
  const outside = mkdtempSync(join(tmpdir(), 'laru-outside-'));
  mkdirSync(join(outside, 'login'), { recursive: true });
  writeFileSync(join(outside, 'login', 'secret.json'), 'secret');
  const mine = mkdtempSync(join(tmpdir(), 'laru-ev-'));
  runOn(mine, '7', '2026-10-26T10:00:00.000Z', 'passed');
  assert.ok(shareEvidence(wsAt(mine), '7', 'login'));

  // A teammate's commit made flows/ of the evidence a link out of the workspace.
  const theirs = mkdtempSync(join(tmpdir(), 'laru-ev-'));
  cpSync(join(mine, 'evidence'), join(theirs, 'evidence'), { recursive: true });
  rmSync(join(theirs, 'evidence', 'login', 'flows'), { recursive: true });
  symlinkSync(outside, join(theirs, 'evidence', 'login', 'flows'));
  assert.deepEqual(importEvidence(wsAt(theirs)), ['1']);
  assert.ok(!existsSync(join(stateDir({ root: theirs }), 'runs', '1', 'flows', 'login', 'secret.json')), 'nothing read through a linked folder');

  // evidence/ itself a link: nothing imported from it, nothing shared into it.
  const linked = mkdtempSync(join(tmpdir(), 'laru-ev-'));
  symlinkSync(join(mine, 'evidence'), join(linked, 'evidence'));
  assert.deepEqual(importEvidence(wsAt(linked)), []);
  runOn(linked, '2', '2026-10-26T12:00:00.000Z', 'passed');
  assert.equal(shareEvidence(wsAt(linked), '2', 'login'), false);
  assert.equal(JSON.parse(readFileSync(join(mine, 'evidence', 'login', 'evidence.json'), 'utf8')).run.origin, '7', 'the folder behind the link is untouched');
});

test('what git takes leaves the machine: every text file through the mask, never Playwright\'s trace; shared again, the same run keeps what was masked then', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-ev-'));
  runOn(root, '7', '2026-10-26T10:00:00.000Z', 'passed');
  const flow = join(stateDir({ root }), 'runs', '7', 'flows', 'login');
  writeFileSync(join(flow, 'trace.json'), '{"note":"hunter2-plain"}');
  writeFileSync(join(flow, 'trace.zip'), 'the page and the network, unmasked');
  writeFileSync(join(stateDir({ root }), 'runs', '7', 'run.json'), readFileSync(join(stateDir({ root }), 'runs', '7', 'run.json'), 'utf8').replace('"env":"local"', '"env":"local","error":"other flow: hunter2-plain"'));
  const seen: string[] = [];
  const mask: EvidenceMask = (name, text) => { seen.push(name); return text.replaceAll('hunter2-plain', '…m4sk'); };
  assert.ok(shareEvidence(wsAt(root), '7', 'login', mask));
  const ev = join(root, 'evidence', 'login');
  assert.deepEqual(seen.sort(), ['events.jsonl', 'evidence.json', 'trace.json']);
  for (const f of ['flows/login/trace.json', 'out/events.jsonl', 'evidence.json']) assert.ok(!readFileSync(join(ev, f), 'utf8').includes('hunter2-plain'), f);
  assert.equal(readFileSync(join(ev, 'flows', 'login', 'trace.json'), 'utf8'), '{"note":"…m4sk"}');
  assert.ok(!existsSync(join(ev, 'flows', 'login', 'trace.zip')), 'Playwright\'s trace is never shared');
  assert.equal(readFileSync(join(ev, 'flows', 'login', 'video.webm'), 'utf8'), 'video', 'media goes byte for byte');
  assert.ok(readFileSync(join(flow, 'trace.json'), 'utf8').includes('hunter2-plain'), 'the run on this machine keeps what passed');

  // A screen's video comes after the run, when its env and its values are gone: what was masked stays as it was.
  writeFileSync(join(flow, 'video-luis.webm'), 'luis');
  assert.ok(shareEvidence(wsAt(root), '7', 'login'));
  assert.equal(readFileSync(join(ev, 'flows', 'login', 'trace.json'), 'utf8'), '{"note":"…m4sk"}');
  assert.equal(readFileSync(join(ev, 'flows', 'login', 'video-luis.webm'), 'utf8'), 'luis');
});

test('shared again after its videos were encoded or put again, the text kept from the first share names the files the evidence holds', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-ev-'));
  runOn(root, '7', '2026-10-26T10:00:00.000Z', 'passed');
  const flow = join(stateDir({ root }), 'runs', '7', 'flows', 'login'), ev = join(root, 'evidence', 'login', 'flows', 'login');
  const trace = (video: string, luis: string) => JSON.stringify({ note: 'hunter2-plain', video, screens: [{ name: 'luis', video: luis }], url: '/a/video.webm' });
  writeFileSync(join(flow, 'trace.json'), trace('video.webm', 'video-luis.mp4'));
  writeFileSync(join(flow, 'video-luis.mp4'), 'luis encoded');
  assert.ok(shareEvidence(wsAt(root), '7', 'login', (_, t) => t.replaceAll('hunter2-plain', '…m4sk')));
  // the run's video encoded since; luis uploaded again, kept as recorded
  renameSync(join(flow, 'video.webm'), join(flow, 'video.mp4'));
  rmSync(join(flow, 'video-luis.mp4'));
  writeFileSync(join(flow, 'video-luis.webm'), 'luis again');
  writeFileSync(join(flow, 'trace.json'), trace('video.mp4', 'video-luis.webm'));
  assert.ok(shareEvidence(wsAt(root), '7', 'login'));
  assert.deepEqual(readdirSync(ev).sort(), ['trace.json', 'video-luis.webm', 'video.mp4']);
  assert.deepEqual(JSON.parse(readFileSync(join(ev, 'trace.json'), 'utf8')), { note: '…m4sk', video: 'video.mp4', screens: [{ name: 'luis', video: 'video-luis.webm' }], url: '/a/video.webm' }, 'masked as it was, a path that is no file name of it untouched');
});
