/** Reproducir: a vulnerability a test found, written as an abuse case in «Seguridad» (docs/security/), apart from the modules' journeys. */
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initWorkspace, knowledgeWrite, loadKnowledge, readRedTeam, saveRedTeam, stateDir } from '@laru/core';
import { replays, stopRedTeam, writeReplay } from '../src/index.ts';

/** A workspace with its application written: what holds «Seguridad». */
const shop = (prefix: string) => {
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), prefix)), { app: 'tienda', title: 'Tienda' });
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Tienda', summary: 'La tienda.', fields: {} }).ok);
  return ws;
};

test('each vulnerability found becomes its abuse case in docs/security/, named by its key, once; a red-team finding keeps its case in its round', async () => {
  const ws = shop('laru-replay-');
  mkdirSync(join(stateDir(ws), 'security'), { recursive: true });
  writeFileSync(join(stateDir(ws), 'security', 'authz.json'), JSON.stringify({ env: 'f-pedidos', at: '2026-12-02T10:00:00.000Z', identities: [], untried: [], calls: [
    { contract: 'ctr:pedidos', op: 'GET /orders/{id}', service: 'svc:api', who: 'ana', role: 'user', expected: false, got: 'allowed', status: 200, request: 'GET /orders/7', sent: { service: 'api', method: 'GET', target: '/orders/7', as: 'ana' } },
    { contract: 'ctr:pedidos', op: 'GET /orders/{id}', service: 'svc:api', who: 'anon', expected: false, got: 'denied', status: 401, request: 'GET /orders/7' },
  ] }));
  const round = { session: '50', env: 'f-x', startedAt: '2026-12-02T10:00:00.000Z', until: '2026-12-02T10:30:00.000Z', minutes: 30, stoppedAt: '2026-12-02T10:20:00.000Z', found: [
    { n: 1, at: '', what: 'pedir a nombre de otra clienta', requests: [{ service: 'api', port: 8080, method: 'POST', path: '/orders', body: '{"email":"luis@tienda.test"}', got: 200 }] },
    { n: 2, at: '', what: 'leer un pedido ajeno cambiando el número del pedido en la dirección, sin sesión y sin que la tienda lo note', requests: [{ service: 'api', method: 'GET', path: '/orders/9', got: 200 }] },
  ] };
  saveRedTeam(ws, round);
  assert.deepEqual((await replays(ws)).map((r) => r.key), ['authz:GET /orders/{id}:ana', 'redteam:50:1', 'redteam:50:2']);

  const w = await writeReplay(ws, 'authz:GET /orders/{id}:ana');
  assert.ok(w.spec?.startsWith('docs/security/abuso-get-orders-id-deja-entrar-a-ana-user-'), w.spec);
  const k = loadKnowledge(ws), p = k.byId.get(w.id!)!;
  assert.deepEqual([p.parent, p.kind, p.status, p.meta?.replays], ['app:tienda', 'abuse', 'draft', 'authz:GET /orders/{id}:ana']);
  assert.deepEqual(k.issues.filter((i) => i.path.startsWith('docs/security')), [], 'docs/security/ is where the application keeps its abuse cases');
  const spec = readFileSync(join(ws.root, w.spec!), 'utf8');
  assert.match(spec, /no flow signs in[\s\S]*const as_ana: Record<string, string> = todo\(\);[\s\S]*fetch\('\/orders\/7', \{ method: 'GET', headers: \{ \.\.\.as_ana \} \}\)/, 'with no sign-in in the runs, signing ana in is left to write: it never goes out without a session');
  const again = await writeReplay(ws, 'authz:GET /orders/{id}:ana');
  assert.equal(again.problem, `${w.id} already replays it`);
  assert.equal((await replays(ws)).find((r) => r.key === 'authz:GET /orders/{id}:ana')?.flow, w.id);

  const red = await writeReplay(ws, 'redteam:50:1');
  assert.equal(readRedTeam(ws, '50')?.found[0].flow, red.id);
  assert.match(readFileSync(join(ws.root, red.spec!), 'utf8'), /await api\('api', 8080\);/);
  // the round's other finding is drafted when it stops, in «Seguridad» too
  const stopped = await stopRedTeam(ws, '50');
  assert.deepEqual(stopped.drafts.map((d) => d.spec?.split('/').slice(0, 2).join('/')), ['docs/security']);
  const second = loadKnowledge(ws).byId.get(stopped.drafts[0].id!);
  assert.equal(second?.meta?.replays, 'redteam:50:2');
  assert.equal(second?.title, 'Abuso: leer un pedido ajeno cambiando el número del pedido en la dirección, sin sesión y…', 'a long title is cut where a word ends');
  await assert.rejects(writeReplay(ws, 'authz:nope'), /no vulnerability authz:nope to replay: security_replay lists them/);
});

test('a threat no abuse case attempts gets its case written by hand, and the case in its «Evidencia»', async () => {
  const ws = shop('laru-replay-t-');
  const a = knowledgeWrite(ws, { type: 'architecture', in: 'app:tienda', title: 'Arquitectura', summary: 'La tienda.', fields: { threats: [{ element: 'svc:api', stride: 'spoofing', threat: 'Un pedido a nombre de otro correo', status: 'open' }] } });
  assert.ok(a.ok, JSON.stringify(a.issues));
  const key = `threat:${a.id}#0`, r = (await replays(ws)).find((x) => x.key === key);
  assert.equal(r?.attack.requests.length, 0);
  const w = await writeReplay(ws, key);
  assert.match(readFileSync(join(ws.root, w.spec!), 'utf8'), /\/\/ todo: intenta el ataque \(«Un pedido a nombre de otro correo»\) por el API y comprueba que la app lo rechaza\n\s*todo\(\);/);
  const rows = loadKnowledge(ws).byId.get(a.id)!.fields.threats as Array<{ evidence?: string }>;
  assert.equal(rows[0].evidence, w.id);
  assert.equal((await replays(ws)).some((x) => x.key === key), false, 'with a case in its «Evidencia», the threat is attempted');
  assert.ok(existsSync(join(ws.root, 'docs', 'security')));
});
