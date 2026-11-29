/** Database migrations in every ecosystem: their tool, version and name, and the tables each creates or alters. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectFile, isRelevant, type FindingOf } from '../src/index.ts';

const said = (path: string, src: string) => detectFile(path, src).filter((f): f is FindingOf<'migration'> => f.kind === 'migration')
  .map((f) => `${f.tool} ${f.version}|${f.name}@${f.line}${f.after ? ` after ${f.after}` : ''}${f.creates ? ` +${f.creates.join(',')}` : ''}${f.alters ? ` ~${f.alters.join(',')}` : ''}`);

test('Java and Kotlin: Flyway by its file names, Liquibase by each changeSet of its XML, YAML or formatted SQL', () => {
  assert.deepEqual(said('api/src/main/resources/db/migration/V1_1__create_refunds.sql', '-- refunds\nCREATE TABLE billing.refunds (id BIGINT PRIMARY KEY);\nALTER TABLE billing.orders ADD COLUMN refunded BOOLEAN;\nALTER TABLE billing.refunds ADD COLUMN at DATE;\n'),
    ['flyway 1.1|create_refunds@1 +billing.refunds ~billing.orders']);
  assert.deepEqual(said('db/migration/R__views.sql', 'CREATE OR REPLACE VIEW v AS SELECT 1;'), ['flyway |views@1'], 'a repeatable one has no version');
  assert.deepEqual(said('db/migration/U2__undo.sql', 'DROP TABLE x;'), [], 'an undo is not a migration of its own');
  assert.deepEqual(said('src/main/resources/db/changelog/changes/001-refunds.xml', [
    '<databaseChangeLog xmlns="http://www.liquibase.org/xml/ns/dbchangelog">',
    '  <changeSet id="1" author="ana">', '    <comment>Refunds</comment>', '    <createTable tableName="refunds" schemaName="billing"><column name="id" type="bigint"/></createTable>', '  </changeSet>',
    '  <changeSet id="2" author="ana">', '    <addColumn tableName="orders"><column name="refunded" type="boolean"/></addColumn>', '    <insert tableName="refunds"/>', '  </changeSet>',
    '</databaseChangeLog>',
  ].join('\n')), ['liquibase 1|Refunds@2 +billing.refunds', 'liquibase 2|001-refunds@6 ~orders']);
  assert.deepEqual(said('db/changelog/db.changelog-master.yaml', 'databaseChangeLog:\n  - changeSet:\n      id: init-1\n      author: ana\n      changes:\n        - createTable:\n            tableName: refunds\n        - addForeignKeyConstraint:\n            baseTableName: refunds\n  - include:\n      file: more.yaml\n'),
    ['liquibase init-1|db.changelog-master@3 +refunds']);
  assert.deepEqual(said('db/changelog/002.sql', '--liquibase formatted sql\n\n--changeset ana:3\nCREATE TABLE lines (id INT);\n--changeset ana:4\nALTER TABLE lines ADD COLUMN qty INT;\n'), ['liquibase 3|002@3 +lines', 'liquibase 4|002@5 ~lines']);
  assert.ok(isRelevant('src/main/resources/db/changelog/changes/001-refunds.xml') && isRelevant('db/changelog/db.changelog-master.yaml'));
  assert.deepEqual(said('docs/changelog.json', '{"versions": []}'), [], 'a changelog that is not Liquibase\'s');
});

test('JavaScript and TypeScript: Prisma\'s folders, Knex, Sequelize and TypeORM by what they call', () => {
  assert.deepEqual(said('prisma/migrations/20240105120000_add_refunds/migration.sql', 'CREATE TABLE "Refund" ("id" SERIAL);\nALTER TABLE "Order" ADD COLUMN "refunded" BOOLEAN;'), ['prisma 20240105120000|add_refunds@1 +refund ~order']);
  assert.deepEqual(said('db/migrations/20240101093000_create_refunds.js', "exports.up = (knex) => knex.schema.createTable('refunds', (t) => { t.increments(); }).alterTable('orders', (t) => {});"), ['knex 20240101093000|create_refunds@1 +refunds ~orders']);
  assert.deepEqual(said('migrations/20240101093000-create-refund.js', "module.exports = { up: (queryInterface) => queryInterface.createTable('Refunds', {}) };"), ['sequelize 20240101093000|create-refund@1 +Refunds']);
  assert.deepEqual(said('src/migrations/1704100000000-CreateRefunds.ts', 'export class CreateRefunds1704100000000 implements MigrationInterface {\n  async up(q: QueryRunner) { await q.query(`CREATE TABLE "refunds" ("id" serial)`); await q.createTable(new Table({ name: "lines" })); }\n}'),
    ['typeorm 1704100000000|CreateRefunds@1 +refunds,lines']);
  assert.deepEqual(said('src/migrations/001-helpers.ts', 'export const x = 1;'), [], 'a file in a migrations folder that is no tool\'s');
});

test('Python: Alembic\'s revisions and what they follow, Django\'s per app with its default table names', () => {
  assert.deepEqual(said('alembic/versions/ab12cd_add_refunds.py', '"""add refunds"""\nrevision: str = "ab12cd"\ndown_revision: Union[str, None] = "ff00aa"\n\ndef upgrade():\n    op.create_table("refunds", sa.Column("id", sa.Integer))\n    op.add_column("orders", sa.Column("refunded", sa.Boolean))\n'),
    ['alembic ab12cd|add_refunds@1 after ff00aa +refunds ~orders']);
  assert.deepEqual(said('migrations/versions/0001_init.py', "revision = '0001'\ndown_revision = None\nop.execute('CREATE TABLE audit (id int)')\n"), ['alembic 0001|init@1 +audit']);
  assert.deepEqual(said('shop/refunds/migrations/0002_refund_reason.py', "from django.db import migrations, models\nclass Migration(migrations.Migration):\n    operations = [\n        migrations.CreateModel(name='Refund', fields=[]),\n        migrations.CreateModel(name='Line', fields=[], options={'db_table': 'refund_lines'}),\n        migrations.AddField(model_name='order', name='x', field=models.IntegerField()),\n    ]\n"),
    ['django 0002|refund_reason@1 +refunds_refund,refund_lines ~refunds_order']);
  assert.deepEqual(said('shop/refunds/migrations/0003_x.py', 'x = 1'), [], 'not a Django migration');
});

test('Go: golang-migrate\'s up files, goose and dbmate by their markers, only the up part', () => {
  assert.deepEqual(said('db/migrations/000002_add_refunds.up.sql', 'CREATE TABLE IF NOT EXISTS refunds (id INT);'), ['golang-migrate 000002|add_refunds@1 +refunds']);
  assert.deepEqual(said('db/migrations/000002_add_refunds.down.sql', 'DROP TABLE refunds;'), []);
  assert.deepEqual(said('migrations/20240101000000_refunds.sql', '-- +goose Up\nCREATE TABLE refunds (id INT);\n-- +goose Down\nCREATE TABLE never (id INT);\n'), ['goose 20240101000000|refunds@1 +refunds']);
  assert.deepEqual(said('db/migrations/20240101000000_refunds.sql', '-- migrate:up\nALTER TABLE orders ADD x INT;\n-- migrate:down\n'), ['dbmate 20240101000000|refunds@1 ~orders']);
});

test('.NET: EF Core\'s timestamped migrations, without their designer files', () => {
  const cs = 'public partial class AddRefunds : Migration {\n  protected override void Up(MigrationBuilder migrationBuilder) {\n    migrationBuilder.CreateTable(name: "Refunds", schema: "billing", columns: table => new { Id = table.Column<int>() });\n    migrationBuilder.AddColumn<bool>(name: "Refunded", table: "Orders", nullable: false);\n  }\n}';
  assert.deepEqual(said('Shop.Api/Migrations/20240105120000_AddRefunds.cs', cs), ['ef-core 20240105120000|AddRefunds@1 +billing.Refunds ~Orders']);
  assert.deepEqual(said('Shop.Api/Migrations/20240105120000_AddRefunds.Designer.cs', cs), []);
  assert.deepEqual(said('Shop.Api/Migrations/ShopContextModelSnapshot.cs', cs), []);
});

test('Ruby, PHP and Rust: Rails, Laravel, Doctrine, Diesel and sqlx', () => {
  assert.deepEqual(said('db/migrate/20240105120000_create_refunds.rb', 'class CreateRefunds < ActiveRecord::Migration[7.1]\n  def change\n    create_table :refunds do |t|\n      t.references :order\n    end\n    add_column :orders, :refunded, :boolean\n  end\nend\n'),
    ['rails 20240105120000|create_refunds@1 +refunds ~orders']);
  assert.deepEqual(said('database/migrations/2024_01_05_120000_create_refunds_table.php', "Schema::create('refunds', function (Blueprint $t) {});\nSchema::table('orders', function (Blueprint $t) {});"), ['laravel 2024_01_05_120000|create_refunds_table@1 +refunds ~orders']);
  assert.deepEqual(said('migrations/Version20240105120000.php', "final class Version20240105120000 extends AbstractMigration {\n  public function getDescription(): string { return 'Refunds'; }\n  public function up(Schema $s): void { $this->addSql('CREATE TABLE refunds (id INT)'); }\n}"), ['doctrine 20240105120000|Refunds@1 +refunds']);
  assert.deepEqual(said('migrations/2024-01-05-120000_create_refunds/up.sql', 'CREATE TABLE refunds (id SERIAL PRIMARY KEY);'), ['diesel 2024-01-05-120000|create_refunds@1 +refunds']);
  assert.deepEqual(said('migrations/20240105120000_create_refunds.sql', 'CREATE TABLE refunds (id BIGINT);'), ['sqlx 20240105120000|create_refunds@1 +refunds']);
});

test('a migration\'s SQL still defines its tables for the map, as any SQL file does', () => {
  const kinds = detectFile('db/migration/V1__init.sql', 'CREATE TABLE refunds (id INT);').map((f) => f.kind);
  assert.deepEqual(kinds, ['table', 'migration']);
});
