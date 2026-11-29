/** Synthetic test data from the DDL Laru reads: by column, the same for the same seed, parents first, no key repeated. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Graph } from '../src/graph.ts';
import { readDdl } from '../src/knowledge/derive.ts';
import { synthesize, synthSql } from '../src/synth.ts';
import { WorkspaceError } from '../src/workspace.ts';
import type { Workspace } from '../src/workspace.ts';

const SHOP = `
CREATE TABLE shop.customers (
  id BIGSERIAL PRIMARY KEY,
  full_name VARCHAR(80) NOT NULL,
  email VARCHAR(120) NOT NULL UNIQUE,
  phone VARCHAR(20),
  born DATE,
  photo BYTEA
);
CREATE TABLE shop.refunds (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES shop.customers(id),
  amount NUMERIC(8, 2) NOT NULL,
  status VARCHAR(10) NOT NULL CHECK (status IN ('pending', 'paid', 'refused')),
  urgent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE shop.refund_tags (
  refund_id BIGINT NOT NULL REFERENCES shop.refunds(id),
  tag_id INT NOT NULL REFERENCES shop.tags(id),
  PRIMARY KEY (refund_id, tag_id)
);
CREATE TABLE shop.tags (id INT PRIMARY KEY, code CHAR(12) NOT NULL UNIQUE);
`;
function shop(): Workspace {
  const repo = mkdtempSync(join(tmpdir(), 'ks-synth-'));
  mkdirSync(join(repo, 'db', 'migration'), { recursive: true });
  writeFileSync(join(repo, 'db', 'migration', 'V1__shop.sql'), SHOP);
  return { checkouts: { shop: repo } } as unknown as Workspace;
}
/** Each INSERT of a table as its rows: column → literal. */
const rowsOf = (sql: string, table: string) => [...sql.matchAll(new RegExp(`^INSERT INTO ${table.replace(/[.[\]]/g, '\\$&')} \\(([^)]*)\\)(?: OVERRIDING SYSTEM VALUE)? VALUES \\((.*)\\);$`, 'gm'))]
  .map((m) => { const cols = m[1].split(', ').map((c) => c.replace(/["`[\]]/g, '')), vals = m[2].split(', '); return Object.fromEntries(cols.map((c, i) => [c, vals[i]])); });

test('values by type and name, parents before the rows that point at them, keys and unique columns never repeated', () => {
  const ddl = readDdl(shop());
  const sql = synthSql(ddl, ['shop.refund_tags', 'shop.refunds', 'shop.customers', 'shop.tags'], { rows: 12, seed: 'a', dialect: 'postgres' });
  assert.match(sql, /In foreign key order: shop\.customers, shop\.refunds, shop\.tags, shop\.refund_tags\./);
  assert.match(sql, /Left to their default: shop\.customers\.photo \(BYTEA\)\./, 'a binary is the database\'s default, not made up');
  const customers = rowsOf(sql, '"shop"."customers"'), refunds = rowsOf(sql, '"shop"."refunds"'), tags = rowsOf(sql, '"shop"."tags"'), links = rowsOf(sql, '"shop"."refund_tags"');
  assert.equal(customers.length, 12);
  assert.deepEqual(customers.map((c) => c.id), Array.from({ length: 12 }, (_, i) => String(1001 + i)), 'keys from 1001, clear of what a migration inserts');
  assert.ok(customers.every((c) => /^'[a-z]+\.[a-z]+\.\d+@example\.test'$/.test(c.email)) && new Set(customers.map((c) => c.email)).size === 12, 'emails of a reserved domain, each once');
  assert.ok(customers.every((c) => /^'\+1-555-01\d\d'$/.test(c.phone)), 'phones in the range kept for fiction');
  assert.ok(customers.every((c) => /^'\p{L}+ \p{L}+'$/u.test(c.full_name)), 'a customer has a person\'s name');
  assert.ok(customers.every((c) => c.email.startsWith(`'${c.full_name.slice(1, -1).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(' ', '.')}.`)), 'the same person in a row\'s name and email');
  assert.ok(customers.every((c) => /^'(19[6-9]\d|200\d)-\d\d-\d\d'$/.test(c.born)), 'born in a believable year');
  const ids = new Set(customers.map((c) => c.id));
  assert.ok(refunds.every((r) => ids.has(r.customer_id)), 'every refund points at a customer made before it');
  assert.ok(refunds.every((r) => /^\d{1,4}\.\d\d$/.test(r.amount) && Number(r.amount) < 1000), 'an amount fits NUMERIC(8, 2)');
  assert.ok(refunds.every((r) => ["'pending'", "'paid'", "'refused'"].includes(r.status)), 'what its CHECK allows');
  assert.ok(refunds.every((r) => r.urgent === 'TRUE' || r.urgent === 'FALSE') && refunds.every((r) => /^'2025-\d\d-\d\d \d\d:\d\d:\d\d'$/.test(r.created_at)));
  assert.ok(tags.every((t) => t.code.length <= 14), 'CHAR(12) holds it');
  assert.equal(new Set(links.map((l) => `${l.refund_id}/${l.tag_id}`)).size, links.length, 'a composite key never repeats');
  assert.ok(links.length >= 10);
  assert.match(sql, /^INSERT INTO "shop"\."refunds" \([^)]*\) OVERRIDING SYSTEM VALUE VALUES/m, 'an identity that is always generated is told it is given');
  assert.match(sql, /^SELECT setval\(pg_get_serial_sequence\('"shop"\."customers"', 'id'\), \(SELECT max\("id"\) FROM "shop"\."customers"\)\);$/m, 'its sequence moves past what was written');
  assert.equal(synthSql(ddl, ['shop.customers'], { rows: 12, seed: 'a', dialect: 'postgres' }).split('\n-- shop.customers')[1], sql.split('\n-- shop.customers')[1].split('\n-- shop.refunds')[0], 'the same seed, the same rows');
  assert.notEqual(synthSql(ddl, ['shop.customers'], { rows: 12, seed: 'b', dialect: 'postgres' }), synthSql(ddl, ['shop.customers'], { rows: 12, seed: 'a', dialect: 'postgres' }));
});

test('each database as it wants its names, booleans and identities', () => {
  const ddl = readDdl(shop());
  const mssql = synthSql(ddl, ['shop.customers', 'shop.refunds'], { rows: 2, seed: '1', dialect: 'mssql' });
  assert.match(mssql, /^SET IDENTITY_INSERT \[shop\]\.\[customers\] ON;\nINSERT INTO \[shop\]\.\[customers\]/m);
  assert.ok(rowsOf(mssql, '[shop].[refunds]').every((r) => r.urgent === '1' || r.urgent === '0'));
  assert.doesNotMatch(mssql, /setval/);
  assert.match(synthSql(ddl, ['shop.tags'], { rows: 1, seed: '1', dialect: 'mysql' }), /^INSERT INTO `shop`\.`tags` \(`id`, `code`\) VALUES \(1001, 'code 1'\);$/m);
  assert.match(synthSql(ddl, ['shop.customers'], { rows: 1, seed: '1', dialect: 'oracle' }), /VALUES \(1001, '[^']+', '[^']+', '[^']+', DATE '\d{4}-\d\d-\d\d'\);/);
  const loose = new Map([['notes', { columns: ['Id INT PK', 'slug LTREE', 'body TEXT'], refs: [], unique: [['id'], ['slug']] }]]);
  assert.equal(synthSql(loose, ['notes'], { rows: 3, seed: '1', dialect: 'postgres' }).match(/^INSERT INTO "notes" \("id", "body"\)/gm)?.length, 3, 'a key written in another case is its column; one on a column left to its default is the database\'s');
  const quoted = new Map([['refund', { columns: ['id SERIAL PK', 'orderId INTEGER'], refs: [], unique: [['id']], quoted: 'Refund' }]]);
  assert.match(synthSql(quoted, ['refund'], { rows: 1, seed: '1', dialect: 'postgres' }), /^INSERT INTO "Refund" \("id", "orderId"\) VALUES \(1001, \d+\);$/m, 'Prisma\'s quoted names keep their case');
});

test('for a store: the tables the map puts in it and those its data models name, with what they reference; or for one table', () => {
  const ws = shop();
  const g = new Graph({ version: 1, app: 'x', builtAt: '', repos: [], nodes: [
    { id: 'ds:shop-db', type: 'datastore', name: 'shop-db', kind: 'relational', attrs: { image: 'postgres:16' } }, { id: 'tbl:shop.refund_tags', type: 'table', name: 'shop.refund_tags' },
  ], facts: [{ s: 'ds:shop-db', p: 'contains', o: 'tbl:shop.refund_tags', origin: 'derived' }] });
  const k = { pieces: [{ id: 'dm:x', type: 'data-model', parent: 'ds:shop-db', fields: { entities: [{ entity: 'Customer', table: 'shop.customers' }, { entity: 'Ghost', table: 'shop.ghosts' }] } }], byId: new Map() } as never;
  const r = synthesize(ws, g, k, 'ds:shop-db', { rows: 3, seed: 's' });
  assert.deepEqual([r.store, r.tables, r.missing], ['shop-db', ['shop.customers', 'shop.refunds', 'shop.tags', 'shop.refund_tags'], ['shop.ghosts']]);
  assert.match(r.sql, /^-- Synthetic data for ds:shop-db, store shop-db\. Save it as <slug>\.shop-db\.sql beside a scenario\.md/);
  assert.match(r.sql, /No CREATE TABLE read for: shop\.ghosts\./);
  assert.deepEqual(synthesize(ws, g, k, 'refunds', { rows: 1 }).tables, ['shop.customers', 'shop.refunds'], 'a table by its name alone, and the one it references');
  assert.equal(synthesize(ws, g, k, 'shop.refund_tags', { rows: 1 }).store, 'shop-db');
  assert.throws(() => synthesize(ws, g, k, 'ds:nope'), WorkspaceError);
  assert.throws(() => synthesize(ws, g, k, 'shop.ghosts'), /no CREATE TABLE in the repos for shop\.ghosts/);
  assert.throws(() => synthesize(ws, g, k, 'ds:shop-db', { rows: 0 }), /--rows is a whole number from 1 to 10000/);
});
