/** The physical model reads the repositories' own DDL: columns with their keys, and the foreign keys between the tables. */
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readDdl } from '../src/knowledge/derive.ts';

test('CREATE TABLE statements give the columns, their keys and what they reference; comments, indexes and other folders are left out', () => {
  const repo = mkdtempSync(join(tmpdir(), 'ks-ddl-'));
  mkdirSync(join(repo, 'infra'), { recursive: true });
  mkdirSync(join(repo, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(repo, 'node_modules', 'x', 'bad.sql'), 'CREATE TABLE nope.t (id INT);');
  writeFileSync(join(repo, 'infra', 'init.sql'), `
-- the shop
CREATE TABLE shop.orders (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL REFERENCES shop.customers(id) ON DELETE CASCADE,
    total       NUMERIC(10, 2) NOT NULL DEFAULT 0, -- in cents
    created_at  TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
CREATE INDEX idx_orders_customer ON shop.orders(customer_id);
CREATE TABLE IF NOT EXISTS shop.customers (
    id   UUID PRIMARY KEY,
    name VARCHAR(80) NOT NULL,
    CONSTRAINT uq_name UNIQUE (name)
);`);
  const ddl = readDdl({ checkouts: { shop: repo } } as never);
  assert.deepEqual([...ddl.keys()].sort(), ['shop.customers', 'shop.orders']);
  assert.deepEqual(ddl.get('shop.orders')!.columns, ['id UUID PK', 'customer_id UUID FK', 'total NUMERIC(10, 2)', 'created_at TIMESTAMPTZ']);
  assert.deepEqual(ddl.get('shop.orders')!.refs, [{ column: 'customer_id', table: 'shop.customers' }]);
  assert.deepEqual(ddl.get('shop.customers')!.columns, ['id UUID PK', 'name VARCHAR(80)']);
});

test('the keys a migration adds after its CREATE TABLE, quoted names, table options and the values a CHECK allows', () => {
  const repo = mkdtempSync(join(tmpdir(), 'ks-ddl-'));
  mkdirSync(join(repo, 'prisma', 'migrations', '20240105120000_init'), { recursive: true });
  writeFileSync(join(repo, 'prisma', 'migrations', '20240105120000_init', 'migration.sql'), `
CREATE TABLE "Customer" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Refund" (
    "id" SERIAL NOT NULL,
    "customerId" INTEGER NOT NULL,
    "status" TEXT NOT NULL CHECK ("status" IN ('pending', 'paid')),
    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Customer_email_key" ON "Customer"("email");
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT;`);
  writeFileSync(join(repo, 'V2__lines.sql'), `CREATE TABLE Shop.Lines (
  refund_id INT NOT NULL,
  sku VARCHAR(20) NOT NULL,
  PRIMARY KEY (refund_id, sku)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE Shop.Lines ADD COLUMN qty INT NOT NULL DEFAULT 1, ADD CONSTRAINT fk_refund FOREIGN KEY (refund_id) REFERENCES "Refund" (id);`);
  const ddl = readDdl({ checkouts: { shop: repo } } as never);
  assert.deepEqual([...ddl.keys()].sort(), ['customer', 'refund', 'shop.lines'], 'keyed as the map names them: unquoted, lowercased');
  assert.deepEqual(ddl.get('customer'), { columns: ['id SERIAL PK', 'email TEXT'], refs: [], unique: [['id'], ['email']], quoted: 'Customer' });
  assert.deepEqual(ddl.get('refund'), { columns: ['id SERIAL PK', 'customerId INTEGER FK', 'status TEXT'], refs: [{ column: 'customerId', table: 'customer' }], unique: [['id']], values: { status: ['pending', 'paid'] }, quoted: 'Refund' });
  assert.deepEqual(ddl.get('shop.lines'), { columns: ['refund_id INT PK', 'sku VARCHAR(20) PK', 'qty INT'], refs: [{ column: 'refund_id', table: 'refund' }], unique: [['refund_id', 'sku']] });
});
