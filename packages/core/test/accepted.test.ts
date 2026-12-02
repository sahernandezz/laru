/** Accepted risks (docs/seguridad-plan.md, 25): each with why, who answers for it and until when; past it, open again and the gate fails. */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { acceptedRisks, acceptFinding, findingsFile, gates, initWorkspace, knowledgeWrite, loadWorkspace, securityContext, securityText } from '../src/index.ts';

const f = (key: string) => ({ key, type: key.split(':')[0], subject: 'svc:web', severity: 'warning', message: key }) as never;

test('each acceptance against what is seen now: in force, expired, with no owner or date, or its finding gone; the soonest first', () => {
  const rs = acceptedRisks({
    'dast-csp:svc:web': { reason: 'El gateway la pone', owner: 'Plataforma', until: '2026-12-10' },
    'dast-hsts:svc:web': { reason: 'Solo en local', owner: 'Plataforma', until: '2026-11-30' },
    'secret-in-code:a.ts': { reason: 'Clave de pruebas' },
    'zap:svc:web:1': { reason: 'Arreglado', owner: 'Web', until: '2027-01-01' },
  }, [f('dast-csp:svc:web'), f('dast-hsts:svc:web'), f('secret-in-code:a.ts')], '2026-12-02');
  assert.deepEqual(rs.map((r) => [r.key, r.state, r.days]), [['dast-hsts:svc:web', 'expired', -2], ['dast-csp:svc:web', 'active', 8], ['zap:svc:web:1', 'gone', 30], ['secret-in-code:a.ts', 'incomplete', undefined]]);
  assert.equal(rs[0].type, 'dast-hsts');
});

test('security_context lists the security ones, with how to fix an expired one; the aceptados gate fails with it', async () => {
  const root = join(mkdtempSync(join(tmpdir(), 'laru-accepted-')), 'ws');
  initWorkspace(root, { app: 'shop' });
  writeFileSync(join(root, 'laru.yaml'), 'app: shop\npolicies:\n  aceptados: true\n');
  const ws = loadWorkspace(root);
  assert.deepEqual((await gates(ws, null)).find((g) => g.name === 'aceptados'), { name: 'aceptados', ok: true, summary: '0 risks accepted, each with its owner and date', failures: [] });
  // an abuse case no threat names: a finding to accept
  const w = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, x); assert.ok(r.ok, JSON.stringify(r.issues)); };
  w({ type: 'application', title: 'Shop', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pedidos'] } });
  w({ type: 'module', in: 'app:shop', title: 'Pedidos', kind: 'feature', status: 'active', summary: 'Pedidos.', fields: { purpose: 'Pedir.' } });
  w({ type: 'flow', in: 'mod:pedidos', kind: 'abuse', title: 'Pedir sin token', status: 'active', summary: 'Ataque.', fields: { goal: 'La app lo rechaza.', actors: ['Atacante'], steps: [{ step: 'Pedir', actor: 'Atacante', expected: 'Rechazado' }] } });
  const key = 'abuse-unlinked:flow:pedir-sin-token', gate = async () => (await gates(ws, null)).find((x) => x.name === 'aceptados')!;
  // as written before an owner and a date were asked for
  writeFileSync(findingsFile(ws), `accepted:\n  "${key}":\n    reason: Lo enlaza el modelo de la semana que viene\n  "dast-csp:svc:web":\n    reason: El gateway la pone\n`);
  let g = await gate();
  assert.deepEqual([g.ok, g.summary, g.failures], [false, '1 accepted risks expired or with no owner or date', [`${key}: accepted with no owner nor date (Lo enlaza el modelo de la semana que viene)`]], 'one whose finding is gone fails nothing');
  acceptFinding(ws, key, { reason: 'Lo enlaza el modelo', owner: 'Seguridad', until: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10) });
  g = await gate();
  assert.deepEqual([g.ok, g.summary], [true, '1 risks accepted, each with its owner and date; 1 expire within 14 days']);
  acceptFinding(ws, key, { reason: 'Lo enlaza el modelo', owner: 'Seguridad', until: '2020-06-01' }, '2020-01-01');
  g = await gate();
  assert.deepEqual([g.ok, g.failures], [false, [`${key}: its acceptance expired on 2020-06-01 (Lo enlaza el modelo)`]], 'past its date it fails');

  const c = securityContext({ pieces: [] }, null, null, [f('dast-csp:svc:web'), f('test-plan:mod:pagos')], undefined, { accepted: { 'dast-csp:svc:web': { reason: 'El gateway la pone', owner: 'Plataforma', until: '2020-01-01', by: 'ana' }, 'test-plan:mod:pagos': { reason: 'x' } } });
  assert.deepEqual(c.accepted.map((r) => r.key), ['dast-csp:svc:web'], 'only the security findings');
  const text = securityText(c, 'accepted');
  assert.match(text, /^## Accepted risks: 1 findings accepted on purpose, 1 expired \(open again\), 0 with no owner or date, 0 no longer seen/);
  assert.match(text, /- dast-csp:svc:web \[expired\]: El gateway la pone; owner Plataforma, until 2020-01-01, accepted by ana/);
  assert.match(text, /laru findings accept <key> --reason "…" --owner "<team>" --until YYYY-MM-DD/);
});
