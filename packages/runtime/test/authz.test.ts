/** The authorization tests send mutations: only on a flow's env, or on one the caller says can be thrown away. */
import { strict as assert } from 'node:assert';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initWorkspace, saveRedTeam } from '@laru/core';
import { EnvError, testAuthzOn, auditInfra, noteRedTeam, startRedTeam, stopRedTeam, testChaosOn, testFuzzOn, testHashesOn, testInjectionOn, testSessionsOn, testZapOn } from '../src/index.ts';

test('laru security authz, inject, session, fuzz, zap and chaos: an env that is not a flow\'s is refused unless said disposable, before anything is sent', async () => {
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-authz-rt-')), { app: 'tienda', title: 'Tienda' });
  await assert.rejects(testAuthzOn(ws, 'local'), (e: Error) => e instanceof EnvError && /local is not a flow's env.*--disposable/.test(e.message));
  await assert.rejects(testFuzzOn(ws, 'local'), (e: Error) => e instanceof EnvError && /local is not a flow's env: fuzzing.*--disposable/.test(e.message));
  await assert.rejects(testSessionsOn(ws, 'local'), (e: Error) => e instanceof EnvError && /local is not a flow's env: the session tests.*--disposable/.test(e.message));
  await assert.rejects(testZapOn(ws, 'local'), (e: Error) => e instanceof EnvError && /local is not a flow's env: ZAP attacks.*--disposable/.test(e.message));
  await assert.rejects(testInjectionOn(ws, 'local'), (e: Error) => e instanceof EnvError && /local is not a flow's env: the injection tests.*--disposable/.test(e.message));
  await assert.rejects(startRedTeam(ws, { env: 'local' }), (e: Error) => e instanceof EnvError && /local is not a flow's env: a red-team round attacks it.*--disposable/.test(e.message));
  assert.throws(() => noteRedTeam(ws, '99', { what: 'x', requests: [] }), /no red-team round 99/);
  await assert.rejects(stopRedTeam(ws, '99', { in: 'app:tienda' }), /no red-team round 99/);
  const round = { session: '98', env: 'f-x', startedAt: '2026-12-02T10:00:00.000Z', until: '2026-12-02T10:30:00.000Z', minutes: 30, found: [] };
  saveRedTeam(ws, round);
  assert.throws(() => noteRedTeam(ws, '98', { what: 'x', requests: [{ service: 'api', method: 'GET', path: '/' }] }, Date.parse('2026-12-02T10:31:00.000Z')), /the round's 30 minutes are up: redteam_stop/);
  assert.throws(() => noteRedTeam(ws, '98', { what: 'x', requests: [] }, Date.parse('2026-12-02T10:01:00.000Z')), /say the requests that did it/);
  saveRedTeam(ws, { ...round, stoppedAt: '2026-12-02T10:20:00.000Z' });
  assert.throws(() => noteRedTeam(ws, '98', { what: 'x', requests: [{ service: 'api', method: 'GET', path: '/' }] }), /round 98 is stopped/);
  await assert.rejects(auditInfra(ws), (e: Error) => e instanceof EnvError && /no project checked out/.test(e.message));
  await assert.rejects(testHashesOn(ws, 'local'), (e: Error) => e instanceof EnvError && /local is (absent|unknown); bring it up first/.test(e.message));
  await assert.rejects(testChaosOn(ws, 'local'), (e: Error) => e instanceof EnvError && /local is not a flow's env: chaos takes pieces of it down.*--disposable/.test(e.message));
});
