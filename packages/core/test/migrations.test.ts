/** Migrations across files: the order each tool plays them in, on the map, and against the data models. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectFile, type Finding } from '@laru/detect';
import { buildSystemMap } from '../src/build.ts';
import type { RepoExtraction } from '../src/extract.ts';
import { Graph } from '../src/graph.ts';
import { inOrder, lastOf, migrationLines, migrationsOf, storeMigrations, unmigrated, versionCmp, type DbMigration } from '../src/migrations.ts';
import type { Workspace } from '../src/workspace.ts';

const ws = { app: 'tienda', title: 'Tienda', repos: [{ name: 'app', source: 'git', url: 'https://x.test/app.git', branch: 'main', role: 'service' }, { name: 'schema', source: 'git', url: 'https://x.test/schema.git', branch: 'main', role: 'service' }], services: [], checkouts: {}, lock: {}, docsLanguage: 'es' } as unknown as Workspace;
const ex = (repo: string, files: Record<string, string | Finding[]>): RepoExtraction => ({ repo, commit: 'c0ffee', ref: 'main', detectors: 0, tree: {}, files: Object.fromEntries(Object.entries(files).map(([p, src]) => [p, { blob: p, findings: typeof src === 'string' ? detectFile(p, src) : src }])) });
const mig = (tool: DbMigration['tool'], version: string, name = version, more: Partial<DbMigration> = {}): DbMigration => ({ tool, version, name, line: 1, file: `${name}.sql`, group: tool, ...more });
const said = (ms: DbMigration[]) => ms.map((m) => `${m.group} ${m.version || '-'} ${m.name}`);

test('versions compare part by part, numbers as numbers', () => {
  assert.deepEqual(['1.10', '2', '1.2', '1.1.1', '1'].sort(versionCmp), ['1', '1.1.1', '1.2', '1.10', '2']);
  assert.ok(versionCmp('2024_01_05_120000', '2024_01_06_000000') < 0 && versionCmp('20240105120000', '20240105120000') === 0);
});

test('each history in the order its tool plays it: Flyway\'s repeatable ones last, Alembic down its chain, Liquibase by file and line, Django per app', () => {
  assert.deepEqual(said(inOrder([mig('flyway', '1.10'), mig('flyway', '', 'views'), mig('flyway', '1.2'), mig('flyway', '2')])), ['flyway 1.2 1.2', 'flyway 1.10 1.10', 'flyway 2 2', 'flyway - views']);
  assert.deepEqual(said(inOrder([mig('alembic', 'ff01', 'c', { after: 'aa02' }), mig('alembic', 'aa02', 'b', { after: '0c03' }), mig('alembic', '0c03', 'a')])), ['alembic 0c03 a', 'alembic aa02 b', 'alembic ff01 c'], 'by the chain, not by the revision\'s id');
  assert.deepEqual(said(inOrder([mig('liquibase', 'z', 'two', { file: 'b.xml', line: 2 }), mig('liquibase', 'b', 'one', { file: 'a.xml', line: 9 }), mig('liquibase', 'a', 'three', { file: 'b.xml', line: 30 })])), ['liquibase b one', 'liquibase z two', 'liquibase a three']);
  const django = inOrder([mig('django', '0002', 'x', { group: 'django refunds' }), mig('django', '0001', 'y', { group: 'django orders' }), mig('django', '0001', 'z', { group: 'django refunds' })]);
  assert.deepEqual(said(django), ['django orders 0001 y', 'django refunds 0001 z', 'django refunds 0002 x']);
  assert.deepEqual(lastOf(django).map((m) => `${m.group} ${m.version}`), ['django orders 0001', 'django refunds 0002'], 'one last version per app');
  assert.deepEqual(lastOf(inOrder([mig('flyway', '3'), mig('flyway', '', 'views')])).map((m) => m.version), ['3'], 'a repeatable one has no version to be at');
});

test('the map keeps each service\'s migrations in order, and the tables an ORM\'s migration creates as its own; a project no service holds keeps its own', () => {
  const m = buildSystemMap(ws, [
    ex('app', {
      'shop/Gemfile': [{ kind: 'service-root', tech: 'ruby', name: 'shop' }],
      'shop/db/migrate/20240201000000_add_reason.rb': 'class AddReason < ActiveRecord::Migration[7.1]\n  def change\n    add_column :refunds, :reason, :string\n  end\nend\n',
      'shop/db/migrate/20240105120000_create_refunds.rb': 'class CreateRefunds < ActiveRecord::Migration[7.1]\n  def change\n    create_table :refunds do |t|\n    end\n  end\nend\n',
      'ledger/Cargo.toml': [{ kind: 'service-root', tech: 'rust', name: 'ledger' }],
      'ledger/migrations/20240101000000_entries.up.sql': 'CREATE TABLE entries (id BIGINT PRIMARY KEY);',
    }),
    ex('schema', { 'db/migration/V2__lines.sql': 'CREATE TABLE lines (id INT);', 'db/migration/V1__orders.sql': 'CREATE TABLE orders (id INT);' }),
  ]);
  const g = new Graph(m);
  assert.deepEqual(migrationsOf(g.nodes.get('svc:shop')).map((x) => `${x.version} ${x.name} ${x.file}`), ['20240105120000 create_refunds shop/db/migrate/20240105120000_create_refunds.rb', '20240201000000 add_reason shop/db/migrate/20240201000000_add_reason.rb']);
  assert.deepEqual(migrationsOf(g.nodes.get('svc:shop'))[1].alters, ['refunds']);
  assert.deepEqual(g.outOf('svc:shop').filter((f) => f.p === 'defines-table').map((f) => `${f.o} ${f.note} ${f.anchor?.path}`), ['tbl:refunds migration rails 20240105120000 shop/db/migrate/20240105120000_create_refunds.rb']);
  assert.equal(migrationsOf(g.nodes.get('svc:ledger'))[0].tool, 'sqlx', 'a Rust project\'s .up.sql is sqlx\'s');
  assert.equal(g.outOf('svc:ledger').filter((f) => f.p === 'defines-table').length, 1, 'its SQL already defines the table: no second fact');
  assert.deepEqual(migrationsOf(g.nodes.get('repo:schema')).map((x) => x.version), ['1', '2'], 'no service holds them: the project keeps them');
  assert.deepEqual(migrationLines(g.nodes.get('repo:schema')), ['- flyway: 2 migrations, last 2 «lines» (db/migration/V2__lines.sql)']);
});

test('a store\'s migrations are those of the services that use it', () => {
  const g = new Graph({ version: 1, app: 'x', builtAt: '', repos: [], nodes: [
    { id: 'svc:a', type: 'service', name: 'a', attrs: { migrations: [mig('flyway', '1')] } }, { id: 'svc:b', type: 'service', name: 'b' }, { id: 'ds:pg', type: 'datastore', name: 'pg' },
  ], facts: [{ s: 'svc:a', p: 'uses', o: 'ds:pg', origin: 'extracted' }, { s: 'svc:a', p: 'uses', o: 'ds:pg', origin: 'extracted', anchor: { repo: 'r', commit: 'c', path: 'b' } }, { s: 'svc:b', p: 'uses', o: 'ds:pg', origin: 'extracted' }] });
  assert.deepEqual(storeMigrations(g, 'ds:pg').map((n) => n.id), ['svc:a']);
});

test('an entity whose table no migration creates, when migrations make the schema: by its owner, without case, by name when a side has no schema', () => {
  const g = new Graph({ version: 1, app: 'x', builtAt: '', repos: [], nodes: [
    { id: 'svc:shop', type: 'service', name: 'shop', attrs: { migrations: [mig('flyway', '1', 'init', { creates: ['refunds', 'billing.lines'] })] } },
    { id: 'svc:legacy', type: 'service', name: 'legacy' },
  ], facts: [] });
  const dm = (entities: Array<Record<string, string>>) => ({ id: 'dm:refunds', type: 'data-model', path: 'docs/dm.md', fields: { entities } }) as never;
  const k = { pieces: [dm([
    { entity: 'Refund', table: 'shop.Refunds' }, { entity: 'Line', table: 'billing.lines' }, { entity: 'Other line', table: 'audit.lines' },
    { entity: 'Payout', table: 'payouts', owner: 'svc:shop' }, { entity: 'Old', table: 'old', owner: 'svc:legacy' }, { entity: 'Note' },
  ])] };
  assert.deepEqual(unmigrated(g, k).map((u) => `${u.entity} ${u.table}`), ['Other line audit.lines', 'Payout payouts']);
  assert.deepEqual(unmigrated(new Graph({ version: 1, app: 'x', builtAt: '', repos: [], nodes: [], facts: [] }), k), [], 'no migrations at all: the schema is made some other way');
});

test('not the migrations\' to make: a document store\'s collections, a table a plain script defines, an unowned entity of a store no migrating service uses', () => {
  const g = new Graph({ version: 1, app: 'x', builtAt: '', repos: [], nodes: [
    { id: 'svc:shop', type: 'service', name: 'shop', attrs: { migrations: [mig('flyway', '1', 'init', { file: 'db/migration/V1__init.sql', creates: ['refunds'] })] } },
    { id: 'svc:report', type: 'service', name: 'report' },
    { id: 'ds:mongo', type: 'datastore', name: 'mongo', kind: 'document' }, { id: 'ds:pg', type: 'datastore', name: 'pg', kind: 'relational' }, { id: 'ds:dw', type: 'datastore', name: 'dw', kind: 'relational' },
    { id: 'tbl:lines', type: 'table', name: 'lines' }, { id: 'tbl:refunds', type: 'table', name: 'refunds' },
  ], facts: [
    { s: 'svc:shop', p: 'uses', o: 'ds:pg', origin: 'extracted' }, { s: 'svc:report', p: 'uses', o: 'ds:dw', origin: 'extracted' },
    { s: 'svc:shop', p: 'defines-table', o: 'tbl:refunds', origin: 'extracted', anchor: { repo: 'r', commit: 'c', path: 'db/migration/V1__init.sql' } },
    { s: 'svc:report', p: 'defines-table', o: 'tbl:lines', origin: 'extracted', anchor: { repo: 'r', commit: 'c', path: 'src/main/resources/schema.sql' } },
  ] });
  const dm = (parent: string, entities: Array<Record<string, string>>) => ({ id: `dm:${parent}`, type: 'data-model', parent, path: 'docs/dm.md', fields: { entities } }) as never;
  const k = { pieces: [
    dm('ds:mongo', [{ entity: 'Event', table: 'events' }]),
    dm('ds:dw', [{ entity: 'Fact', table: 'facts' }]),
    dm('ds:pg', [{ entity: 'Refund', table: 'refunds' }, { entity: 'Line', table: 'lines' }, { entity: 'Payout', table: 'payouts' }]),
  ] };
  assert.deepEqual(unmigrated(g, k).map((u) => `${u.entity} ${u.table}`), ['Payout payouts']);
});

test('a service no datasource setting ties to a store keeps the tables its migrations create in the one relational store it uses', () => {
  const g = new Graph(buildSystemMap(ws, [ex('app', {
    'docker-compose.yml': 'services:\n  postgres:\n    image: postgres:16\n  api:\n    build: ./api\n    depends_on: [postgres]\n',
    'api/package.json': JSON.stringify({ name: 'api', dependencies: { express: '^5.0.0', knex: '^3.1.0' } }),
    'api/migrations/20240105120000_refunds.js': "exports.up = (knex) => knex.schema.createTable('refunds', (t) => { t.increments('id'); });\n",
  })]));
  const store = g.outOf('svc:api').find((f) => f.p === 'uses' && g.nodes.get(f.o)?.kind === 'relational')?.o;
  assert.ok(store, JSON.stringify(g.outOf('svc:api')));
  assert.deepEqual(g.outOf(store).filter((f) => f.p === 'contains').map((f) => `${f.o} ${f.note}`), ['tbl:refunds api uses it, and no other relational store']);
});
