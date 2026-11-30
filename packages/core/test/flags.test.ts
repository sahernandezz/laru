/** The feature flags the code reads, as facts of the map, against the «Feature flags» of the Versioning piece. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, checkWorkspace, context, flagsOf, initWorkspace, knowledgeWrite, loadGraph, loadKnowledge, refreshMap, STANDARD, syncRepos } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

test('a flag the code reads is a fact of its service; check warns of one undocumented, one gone from the code and one past its date', async () => {
  const fx = makeFixture();
  const seed = join(fx.tmp, 'seed', 'billing');
  fx.write(seed, { 'api/src/main/java/acme/Flags.java': 'public class Flags {\n  boolean partial() { return unleash.isEnabled("partial-refunds"); }\n  String express = System.getenv("FEATURE_EXPRESS");\n}\n' });
  fx.sh(seed, 'add', '-A');
  fx.sh(seed, 'commit', '--quiet', '-m', 'feat: flags');
  fx.sh(seed, 'push', '--quiet', fx.billingUrl.replace('file://', ''), 'main');
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await syncRepos(ws);
  await refreshMap(ws);
  const g = loadGraph(ws);
  assert.deepEqual(g.inOf('flag:partial-refunds').map((f) => [f.s, f.p, f.anchor?.path, f.anchor?.line]), [['svc:billing-api', 'reads-flag', 'api/src/main/java/acme/Flags.java', 2]]);
  assert.match(context(g, ws, 'svc:billing-api'), /## Feature flags \(2\)\n- reads flag partial-refunds \(Flags\.java:2\)\n- reads flag FEATURE_EXPRESS/);

  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.' } }, g).ok);
  const flags: Array<Record<string, string>> = [{ flag: '`partial-refunds`', purpose: 'Devoluciones parciales', owner: 'Equipo de cobros', 'remove-by': '2026-01-31' }, { flag: 'old-banner', purpose: 'El banner de la campaña' }];
  const r = knowledgeWrite(ws, { type: 'versioning', in: 'app:comercio', title: 'Versionado', status: 'active', summary: 'Ramas, versiones y flags de la tienda.', fields: { ...STANDARD.versioning.example.fields, flags } }, g);
  assert.ok(r.ok, JSON.stringify(r.issues));
  const k = loadKnowledge(ws);
  assert.deepEqual(flagsOf(g, k, '2026-01-01').flags.map((f) => [f.name, f.documented?.owner, f.overdue]), [['FEATURE_EXPRESS', undefined, undefined], ['partial-refunds', 'Equipo de cobros', undefined]], 'before its date it is not overdue');
  const warned = (await checkWorkspace(ws, g)).issues.filter((i) => i.key.startsWith('flag-'));
  assert.deepEqual(warned.map((i) => [i.key, i.params?.flag, i.id, i.block]), [
    ['flag-undocumented', 'FEATURE_EXPRESS', 'ver:versionado', 'contrast'], ['flag-overdue', 'partial-refunds', 'ver:versionado', 'contrast'], ['flag-gone', 'old-banner', 'ver:versionado', 'contrast'],
  ]);
  const said = context(g, ws, 'ver:versionado');
  assert.match(said, /- FEATURE_EXPRESS: read by svc:billing-api \(billing:api\/src\/main\/java\/acme\/Flags\.java:3\); UNDOCUMENTED/);
  assert.match(said, /- partial-refunds: read by svc:billing-api .*; documented in ver:versionado, remove by 2026-01-31 — OVERDUE/);
  assert.match(said, /- old-banner: in «Feature flags» of ver:versionado and no code reads it any more/);
  assert.deepEqual(flagsOf(null, k).gone, [], 'without a map, nothing is said to be gone');
});
