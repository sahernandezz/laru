/** Migrations and synthetic data from the CLI: what the map, `context` and `check` say of them, and `laru scenario synth`. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { knowledgeWrite, loadGraph, loadWorkspace, STANDARD, type FieldValue } from '@laru/core';
import { run } from '../src/cli.ts';

const capture = () => {
  const out: string[] = [], err: string[] = [];
  return { io: { log: (s: string) => out.push(s), err: (s: string) => err.push(s) }, out, err };
};

test('a project\'s migrations in context and against its data models in check; made-up rows for one of its tables', async () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-mig-')));
  process.env.LARU_HOME = join(tmp, 'home');
  const root = join(tmp, 'ws');
  const ledger = join(tmp, 'code', 'ledger');
  for (const [p, c] of Object.entries({
    'api/package.json': JSON.stringify({ name: 'ledger', dependencies: { express: '^5.0.0' } }),
    'api/server.js': "require('express')().listen(3000);\n",
    'api/db/migration/V1__accounts.sql': 'CREATE TABLE accounts (\n  id SERIAL PRIMARY KEY,\n  owner_email VARCHAR(120) NOT NULL UNIQUE\n);\n',
    'api/db/migration/V2__entries.sql': 'CREATE TABLE entries (\n  id SERIAL PRIMARY KEY,\n  account_id INT NOT NULL REFERENCES accounts(id),\n  amount NUMERIC(10, 2) NOT NULL\n);\n',
  })) { mkdirSync(dirname(join(ledger, p)), { recursive: true }); writeFileSync(join(ledger, p), c); }
  const c = capture();
  assert.equal(await run(['init', root, '--app', 'libro'], c.io), 0);
  assert.equal(await run(['repo', 'add', ledger, '--name', 'ledger'], c.io, root), 0);
  assert.equal(await run(['map'], c.io, root), 0);

  const ctx = capture();
  assert.equal(await run(['context', 'svc:ledger'], ctx.io, root), 0);
  assert.match(ctx.out.join('\n'), /## Migrations \(each history in the order it plays\) \(1\)\n- flyway: 2 migrations, last 2 «entries» \(api\/db\/migration\/V2__entries\.sql\)/);

  const w = loadWorkspace(root), g = loadGraph(w);
  const e = STANDARD.application.example;
  assert.ok(knowledgeWrite(w, { type: 'application', title: 'Libro', kind: e.kind, status: 'active', summary: 'Cobros y libro.', fields: e.fields as Record<string, FieldValue> }, g).ok);
  const dm = STANDARD['data-model'].example;
  const r = knowledgeWrite(w, { type: 'data-model', in: 'app:libro', title: 'Asientos', status: 'active', summary: 'Las cuentas y sus asientos.', fields: { ...(dm.fields as Record<string, FieldValue>), entities: [{ entity: 'Cuenta', table: 'accounts' }, { entity: 'Pago', table: 'payouts' }] } }, g);
  assert.ok(r.ok, JSON.stringify(r.issues));
  const chk = capture();
  await run(['check', '--json'], chk.io, root);
  const owed = (JSON.parse(chk.out.join('\n')) as { issues: Array<{ key: string; message: string }> }).issues.filter((i) => i.key === 'entity-no-migration');
  assert.deepEqual(owed.map((i) => i.message), ['Pago: no migration creates its table payouts'], 'accounts is created by V1; payouts by none');

  const s = capture();
  assert.equal(await run(['scenario', 'synth', 'entries', '--rows', '2', '--seed', 'x'], s.io, root), 0);
  const sql = s.out.join('\n');
  assert.match(sql, /In foreign key order: accounts, entries\./, 'the table it references comes first');
  assert.match(sql, /^INSERT INTO "accounts" \("id", "owner_email"\) VALUES \(1001, '[a-z.]+\.1@example\.test'\);$/m);
  assert.match(sql, /^INSERT INTO "entries" \("id", "account_id", "amount"\) VALUES \(1001, 100[12], \d+\.\d\d\);$/m);
  const again = capture();
  await run(['scenario', 'synth', 'entries', '--rows', '2', '--seed', 'x'], again.io, root);
  assert.equal(again.out.join('\n'), sql, 'the same seed, the same data');

  const bad = capture();
  assert.equal(await run(['scenario', 'synth', 'ghosts'], bad.io, root), 1);
  assert.match(bad.err.join('\n'), /^no CREATE TABLE in the repos for ghosts/);
});
