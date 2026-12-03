/**
 * Chaos that verifies threats, without an env: each threat of denial of service with the piece that falls and the
 * flows to play without it, the results kept per threat, their findings (not for an accepted risk), «chaos» as
 * evidence, and how they read.
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chaosFindings, chaosLines, chaosOf, chaosTargets, computeFindings, initWorkspace, readChaos, saveChaos, securityContext, securityText, threatProof, type ChaosResult, type Row } from '../src/index.ts';

const threats = [
  { element: 'svc:replica', stride: 'denial-of-service', threat: 'Si cae la réplica, fallan las lecturas.', mitigation: 'Se lee del maestro', status: 'mitigated', evidence: 'chaos' },
  { element: 'svc:api -> ext:mail', stride: 'denial-of-service', threat: 'Si cae el correo, no llegan los avisos.', status: 'accepted' },
  { element: 'svc:api', stride: 'spoofing', threat: 'Cualquiera llama al API.', status: 'open' },
  { element: 'ds:cache', stride: 'denial-of-service', threat: 'Si cae la caché, todo va lento.' },
];
const k = { pieces: [{ id: 'arq:arquitectura', type: 'architecture', title: 'Arquitectura', status: 'active', fields: { threats } }], byId: new Map(), issues: [] } as never;
const p = (id: string, node?: string) => ({ id, ...(node ? { node } : {}) });
const traces = [
  { flow: 'comprar', participants: [p('browser'), p('api', 'svc:api'), p('replica', 'ds:replica'), p('mail', 'ext:mail')] },
  { flow: 'ver-panel', participants: [p('api', 'svc:api'), p('replica', 'ds:replica')] },
  { flow: 'roto', participants: [p('replica', 'ds:replica')] },
];
const last = new Map([['comprar', 'passed'], ['ver-panel', 'cached'], ['roto', 'failed']]);

test('each threat of denial of service: the piece that falls (the far end of a flow), its name in the env, the flows to play without it', () => {
  const t = chaosTargets(k, null, traces, last);
  assert.deepEqual(t.map((x) => [x.index, x.element, x.piece, x.service, x.flows.join(' '), x.left.map((l) => `${l.flow}: ${l.why}`).join()]), [
    [0, 'svc:replica', 'ds:replica', 'replica', 'comprar ver-panel', 'roto: its last run failed'],
    [1, 'svc:api -> ext:mail', 'ext:mail', 'mail', 'comprar', ''],
    [3, 'ds:cache', 'ds:cache', 'cache', '', ''],
  ]);
});

test('the results: kept per threat, a finding when the fall breaks flows (not for an accepted risk), «chaos» as evidence, read as lines', async () => {
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-chaos-')), { app: 'tienda', title: 'Tienda' });
  const [replica, mail, cache] = chaosTargets(k, null, traces, last);
  const at = '2026-12-01T10:00:00.000Z';
  const broke: ChaosResult = { ...replica, env: 'f-comprar', at, run: '41', tested: [{ flow: 'comprar', status: 'failed', failedStep: 'Paga' }, { flow: 'ver-panel', status: 'passed' }], outcome: 'broke' };
  saveChaos(ws, [broke, { ...mail, env: 'f-comprar', at, run: '42', tested: [{ flow: 'comprar', status: 'failed' }], outcome: 'broke' }, { ...cache, env: 'f-comprar', at, tested: [], skipped: 'no flow that passed its last run used ds:cache', outcome: 'skipped' }]);
  // a later run of one threat keeps the others
  saveChaos(ws, [{ ...mail, env: 'f-comprar', at, run: '43', tested: [{ flow: 'comprar', status: 'passed' }], outcome: 'held' }]);
  const all = readChaos(ws)!;
  assert.deepEqual(all.map((r) => `${r.index} ${r.outcome} ${r.run ?? '-'}`), ['0 broke 41', '1 held 43', '3 skipped -']);
  assert.equal(chaosOf(all, 'arq:arquitectura', 0, 'svc:replica')?.run, '41');
  assert.equal(chaosOf(all, 'arq:arquitectura', 0, 'svc:other'), undefined, 'a row edited since names another element');

  // an accepted risk breaks flows on purpose: no finding
  assert.deepEqual(chaosFindings(k, [broke, { ...all[1], outcome: 'broke' }]).map((r) => `${r.piece} ${r.status}`), ['ds:replica mitigated']);
  const f = (await computeFindings(ws, null, k)).filter((x) => x.type === 'chaos' || x.type === 'threat-evidence-failing');
  assert.deepEqual(f.map((x) => `${x.severity} ${x.key}`), ['error chaos:ds:replica:arq:arquitectura#0', 'error threat-evidence-failing:arq:arquitectura:threats[0]']);
  assert.equal(f[0].message, 'with ds:replica down, 1 of 2 flows that use it fail: comprar at «Paga» (run 41 on f-comprar); the threat: Si cae la réplica, fallan las lecturas.');
  assert.match(f[1].message, /evidence fails: chaos \(chaos-broke\)/);

  // «chaos» as evidence: held, broke, or not run yet
  const proof = (outcome?: ChaosResult['outcome']) => threatProof(threats[0] as Row, { flows: new Map(), conventions: new Map(), findings: [], chaos: outcome ? [{ ...broke, outcome }] : [] })[0];
  assert.deepEqual([proof('held'), proof('broke'), proof()].map((x) => `${x.state} ${x.why}`), ['ok chaos-held', 'failing chaos-broke', 'unknown chaos-not-run']);

  const c = securityContext(k, null, null, f, undefined, { proof: { flows: new Map(), conventions: new Map(), chaos: all } });
  assert.deepEqual(c.threats.rows.map((r) => r.chaos?.outcome ?? '-'), ['broke', 'held', '-', 'skipped']);
  assert.deepEqual(chaosLines(all), [
    '## Chaos: 3 threats of denial of service, 1 whose fall breaks flows',
    '- ds:replica down (svc:replica): 1 of 2 flows fail: comprar at «Paga»; run 41 on f-comprar',
    '  not played: roto (its last run failed)',
    '- ext:mail down (svc:api -> ext:mail): held: every flow passed without it (comprar); run 43 on f-comprar',
    '- ds:cache down (ds:cache): not taken down: no flow that passed its last run used ds:cache',
  ]);
  assert.match(chaosLines(undefined)[0], /not run yet: laru security chaos/);
  assert.match(securityText(c), /## Chaos: 3 threats[\s\S]*ds:replica down/);
  assert.match(securityText(securityContext(k, null, null, [], undefined, { proof: { flows: new Map(), conventions: new Map(), chaos: [all[0]] } })), /- not taken down yet: svc:api -> ext:mail, ds:cache/);
});
