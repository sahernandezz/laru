/** The physical model reads the repositories' own DDL: columns with their keys, and the foreign keys between the tables. */
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readDdl } from '../src/knowledge/ddl.ts';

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

/** A checkout made of these files, read as Laru reads its DDL. */
function read(files: Record<string, string>) {
  const repo = mkdtempSync(join(tmpdir(), 'ks-ddl-'));
  for (const [p, src] of Object.entries(files)) { mkdirSync(join(repo, p, '..'), { recursive: true }); writeFileSync(join(repo, p), src); }
  return readDdl({ checkouts: { shop: repo } } as never);
}

test('an identity said after NOT NULL, enum types, arrays, bracketed types; a computed column is the database\'s', () => {
  const ddl = read({
    'db/migration/V1__init.sql': `
CREATE TYPE "RefundStatus" AS ENUM ('PENDING', 'PAID');
CREATE TABLE refunds (
  id BIGINT NOT NULL GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "status" "RefundStatus" NOT NULL,
  kind ENUM('card','cash') NOT NULL,
  tags TEXT[] NOT NULL,
  total NUMERIC(8, 2) GENERATED ALWAYS AS (amount * 2) STORED
);
CREATE TABLE [Orders] ([Id] int NOT NULL IDENTITY, [Name] [nvarchar](50) NULL, [Code] INT NOT NULL AUTO_INCREMENT, [Total] AS ([Id] * 2), PRIMARY KEY CLUSTERED ([Id] ASC));`,
  });
  assert.deepEqual(ddl.get('refunds')!.columns, ['id BIGINT GENERATED ALWAYS AS IDENTITY PK', 'status REFUNDSTATUS', 'kind ENUM(\'CARD\',\'CASH\')', 'tags TEXT[]']);
  assert.deepEqual(ddl.get('refunds')!.values, { kind: ['card', 'cash'], status: ['PENDING', 'PAID'] }, 'an enum\'s labels as written');
  assert.deepEqual(ddl.get('refunds')!.unread, ['total']);
  assert.deepEqual(ddl.get('orders')!.columns, ['Id INT IDENTITY PK', 'Name NVARCHAR(50)', 'Code INT AUTO_INCREMENT']);
  assert.deepEqual(ddl.get('orders')!.unread, ['Total']);
});

test('migrations play in their tool\'s order: a column dropped or renamed, a table renamed or dropped; a script\'s cleanup and a way back are not the schema', () => {
  const ddl = read({
    'db/migration/V1__users.sql': 'CREATE TABLE users (id SERIAL PRIMARY KEY, legacy_code VARCHAR(10) NOT NULL, nick VARCHAR(20), team_id INT REFERENCES teams(id));\nCREATE TABLE teams (id SERIAL PRIMARY KEY);\nCREATE TABLE tmp (id INT);',
    'db/migration/V2__tidy.sql': 'ALTER TABLE users DROP COLUMN legacy_code;\nALTER TABLE users RENAME COLUMN nick TO handle;\nDROP TABLE IF EXISTS tmp;',
    'db/migration/V10__members.sql': 'ALTER TABLE users ADD COLUMN joined DATE, ADD email VARCHAR(80) UNIQUE;\nALTER TABLE teams RENAME TO squads;\nALTER TABLE users RENAME TO members;',
    'db/migration/U2__tidy.sql': 'ALTER TABLE users ADD COLUMN legacy_code VARCHAR(10);',
    'src/test/resources/cleanup.sql': 'DROP TABLE members;\nDROP TABLE squads;',
    'migrations/000001_refunds.up.sql': 'CREATE TABLE refunds (id INT PRIMARY KEY, reason TEXT);',
    'migrations/000001_refunds.down.sql': 'DROP TABLE refunds;',
    'migrations/000002_notes.sql': '-- +goose Up\nCREATE TABLE notes (id INT PRIMARY KEY);\n-- +goose Down\nDROP TABLE notes;',
    'services/billing/src/main/resources/db/migration/deep/V1__ledger.sql': 'CREATE TABLE ledger (id INT PRIMARY KEY);',
  });
  assert.deepEqual([...ddl.keys()].sort(), ['ledger', 'members', 'notes', 'refunds', 'squads'], 'a table a migration far down a monorepo creates, too');
  assert.deepEqual(ddl.get('members'), { columns: ['id SERIAL PK', 'handle VARCHAR(20)', 'team_id INT FK', 'joined DATE', 'email VARCHAR(80)'], refs: [{ column: 'team_id', table: 'squads' }], unique: [['id'], ['email']] }, 'V10 after V2, its references to a renamed table follow it');
  assert.deepEqual(ddl.get('refunds')!.columns, ['id INT PK', 'reason TEXT']);
});

test('the ORMs\' migrations: Rails (db/schema.rb when there is one), Laravel and Doctrine, Knex, Sequelize, TypeORM', () => {
  const ddl = read({
    'shop/db/schema.rb': `ActiveRecord::Schema[7.1].define(version: 2024_02_01_000000) do
  create_table "customers", force: :cascade do |t|
    t.string "email", limit: 120, null: false
    t.decimal "credit", precision: 8, scale: 2
    t.timestamps
    t.index ["email"], name: "index_customers_on_email", unique: true
  end
  create_table "refunds", id: :uuid, force: :cascade do |t|
    t.bigint "customer_id", null: false
    t.string "reason"
  end
  add_foreign_key "refunds", "customers"
end`,
    'shop/db/migrate/20240105120000_create_refunds.rb': 'class CreateRefunds < ActiveRecord::Migration[7.1]\n  def change\n    create_table :old_refunds do |t|\n    end\n  end\nend\n',
    'legacy/db/migrate/20240105120000_create_notes.rb': 'class CreateNotes < ActiveRecord::Migration[7.1]\n  def up\n    create_table :notes do |t|\n      t.string :title, limit: 80\n      t.string :draft\n      t.references :customer, foreign_key: true\n    end\n  end\n  def down\n    drop_table :notes\n  end\nend\n',
    'legacy/db/migrate/20240201000000_tidy_notes.rb': 'class TidyNotes < ActiveRecord::Migration[7.1]\n  def change\n    remove_column :notes, :draft, :string\n    rename_column :notes, :title, :subject\n    add_column :notes, :pinned, :boolean, default: false\n  end\nend\n',
    'web/database/migrations/2024_01_05_120000_create_payouts_table.php': `<?php
return new class extends Migration {
    public function up(): void {
        Schema::create('payouts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('customer_id')->constrained();
            $table->string('iban_hint', 4)->unique();
            $table->decimal('amount', 8, 2);
            $table->enum('state', ['queued', 'sent']);
            $table->string('memo');
            $table->timestamps();
        });
        Schema::table('payouts', function (Blueprint $table) {
            $table->dropColumn('memo');
        });
    }
    public function down(): void {
        Schema::dropIfExists('payouts');
    }
};`,
    'web/migrations/Version20240105120000.php': '<?php\nfinal class Version20240105120000 extends AbstractMigration {\n  public function up(Schema $schema): void {\n    $this->addSql(\'CREATE TABLE audit (id INT AUTO_INCREMENT NOT NULL, note VARCHAR(80) DEFAULT \\\'none\\\' NOT NULL, PRIMARY KEY(id)) DEFAULT CHARACTER SET utf8mb4\');\n  }\n  public function down(Schema $schema): void {\n    $this->addSql(\'DROP TABLE audit\');\n  }\n}\n',
    'api/migrations/20240105120000_tags.js': "exports.up = function (knex) {\n  return knex.schema.createTable('tags', (t) => {\n    t.increments('id');\n    t.string('label', 30).notNullable().unique();\n    t.integer('refund_id').unsigned().references('id').inTable('refunds');\n  }).alterTable('tags', (t) => { t.renameColumn('label', 'name'); });\n};\nexports.down = function (knex) { return knex.schema.dropTable('tags'); };\n",
    'api/migrations/20240106120000-create-coupons.js': "module.exports = {\n  async up(queryInterface, Sequelize) {\n    await queryInterface.createTable('Coupons', {\n      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },\n      code: { type: Sequelize.STRING(12), unique: true },\n      kind: { type: Sequelize.ENUM('flat', 'percent') },\n      customerId: { type: Sequelize.INTEGER, references: { model: 'customers', key: 'id' } },\n      createdAt: { allowNull: false, type: Sequelize.DATE },\n    });\n    await queryInterface.addColumn('Coupons', 'expiresOn', { type: Sequelize.DATEONLY });\n  },\n  async down(queryInterface) { await queryInterface.dropTable('Coupons'); },\n};\n",
    'api/src/migrations/1704456000000-Wallets.ts': "export class Wallets1704456000000 implements MigrationInterface {\n  public async up(queryRunner: QueryRunner): Promise<void> {\n    await queryRunner.createTable(new Table({ name: 'wallets', columns: [\n      { name: 'id', type: 'int', isPrimary: true, isGenerated: true, generationStrategy: 'increment' },\n      { name: 'owner_email', type: 'varchar', length: '120', isUnique: true },\n    ], foreignKeys: [{ columnNames: ['owner_email'], referencedTableName: 'customers', referencedColumnNames: ['email'] }] }), true);\n    await queryRunner.query(`CREATE TABLE \"wallet_log\" (\"id\" SERIAL NOT NULL, \"wallet_id\" integer NOT NULL REFERENCES \"wallets\"(\"id\"), CONSTRAINT \"PK_log\" PRIMARY KEY (\"id\"))`);\n  }\n  public async down(queryRunner: QueryRunner): Promise<void> { await queryRunner.dropTable('wallets'); }\n}\n",
  });
  assert.deepEqual(ddl.get('customers'), { columns: ['id BIGSERIAL PK', 'email VARCHAR(120)', 'credit DECIMAL(8, 2)', 'created_at TIMESTAMP', 'updated_at TIMESTAMP'], refs: [], unique: [['id'], ['email']] });
  assert.deepEqual(ddl.get('refunds'), { columns: ['id UUID PK', 'customer_id BIGINT FK', 'reason VARCHAR(255)'], refs: [{ column: 'customer_id', table: 'customers' }], unique: [['id']] });
  assert.ok(!ddl.has('old_refunds'), 'db/schema.rb is what its migrations leave: they are not read again');
  assert.deepEqual(ddl.get('notes')!.columns, ['id BIGSERIAL PK', 'subject VARCHAR(80)', 'customer_id BIGINT FK', 'pinned BOOLEAN'], 'without a schema.rb, the migrations in order; their way back is not read');
  assert.deepEqual(ddl.get('payouts'), { columns: ['id BIGSERIAL PK', 'customer_id BIGINT FK', 'iban_hint VARCHAR(4)', 'amount DECIMAL(8, 2)', 'state VARCHAR(255)', 'created_at TIMESTAMP', 'updated_at TIMESTAMP'], refs: [{ column: 'customer_id', table: 'customers' }], unique: [['id'], ['iban_hint']], values: { state: ['queued', 'sent'] } });
  assert.deepEqual(ddl.get('audit')!.columns, ['id INT AUTO_INCREMENT PK', 'note VARCHAR(80)'], 'the SQL a Doctrine migration runs; not its down\'s DROP');
  assert.deepEqual(ddl.get('tags'), { columns: ['id SERIAL PK', 'name VARCHAR(30)', 'refund_id INT FK'], refs: [{ column: 'refund_id', table: 'refunds' }], unique: [['id'], ['name']] });
  assert.deepEqual(ddl.get('coupons'), { columns: ['id INT IDENTITY PK', 'code VARCHAR(12)', 'kind VARCHAR(255)', 'customerId INT FK', 'createdAt TIMESTAMP', 'expiresOn DATE'], refs: [{ column: 'customerId', table: 'customers' }], unique: [['id'], ['code']], values: { kind: ['flat', 'percent'] }, quoted: 'Coupons' });
  assert.deepEqual(ddl.get('wallets'), { columns: ['id INT IDENTITY PK', 'owner_email VARCHAR(120) FK'], refs: [{ column: 'owner_email', table: 'customers' }], unique: [['id'], ['owner_email']], quoted: 'wallets' });
  assert.deepEqual(ddl.get('wallet_log')!.refs, [{ column: 'wallet_id', table: 'wallets' }], 'the SQL a TypeORM migration runs as a query');
});

test('the ORMs\' migrations: Django, Alembic, EF Core and Liquibase\'s XML and YAML changelogs', () => {
  const ddl = read({
    'shop/migrations/0001_initial.py': `from django.db import migrations, models
class Migration(migrations.Migration):
    operations = [
        migrations.CreateModel(name='Customer', fields=[('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')), ('email', models.EmailField(max_length=254, unique=True))]),
        migrations.CreateModel(
            name='Refund',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('amount', models.DecimalField(decimal_places=2, max_digits=8)),
                ('status', models.CharField(choices=[('pending', 'Pending'), ('paid', 'Paid')], max_length=10)),
                ('note', models.TextField()),
                ('customer', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, to='shop.customer')),
            ],
            options={'db_table': 'refunds'},
        ),
    ]
`,
    'shop/migrations/0002_tidy.py': "from django.db import migrations, models\nclass Migration(migrations.Migration):\n    operations = [\n        migrations.RemoveField(model_name='refund', name='note'),\n        migrations.AddField(model_name='refund', name='reason', field=models.CharField(max_length=80, null=True)),\n    ]\n",
    'alembic/versions/0b_tidy.py': `revision = '0b'\ndown_revision = 'f1'\ndef upgrade():\n    op.add_column('ledger', sa.Column('memo', sa.String(length=40), nullable=True), schema='books')\n    op.drop_column('ledger', 'legacy', schema='books')\ndef downgrade():\n    op.drop_table('ledger', schema='books')\n`,
    'alembic/versions/f1_ledger.py': `revision = 'f1'\ndown_revision = None\ndef upgrade():\n    op.create_table('ledger',\n        sa.Column('id', sa.Integer(), nullable=False),\n        sa.Column('account_id', sa.Integer(), sa.ForeignKey('accounts.id'), nullable=False),\n        sa.Column('kind', sa.Enum('debit', 'credit', name='kind'), nullable=False),\n        sa.Column('legacy', sa.Boolean()),\n        sa.PrimaryKeyConstraint('id', name=op.f('pk_ledger')),\n        schema='books')\n`,
    'Billing/Migrations/20240105120000_Init.cs': `public partial class Init : Migration {
    protected override void Up(MigrationBuilder migrationBuilder) {
        migrationBuilder.CreateTable(
            name: "Invoices",
            columns: table => new
            {
                Id = table.Column<int>(type: "int", nullable: false)
                    .Annotation("SqlServer:Identity", "1, 1"),
                Number = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false),
                CustomerId = table.Column<int>(nullable: false),
                Total = table.Column<decimal>(type: "decimal(18,2)", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Invoices", x => x.Id);
                table.ForeignKey(name: "FK_Invoices_Customers_CustomerId", column: x => x.CustomerId, principalTable: "Customers", principalColumn: "Id", onDelete: ReferentialAction.Cascade);
            });
        migrationBuilder.CreateIndex(name: "IX_Invoices_Number", table: "Invoices", column: "Number", unique: true);
        migrationBuilder.AddColumn<DateTime>(name: "IssuedAt", table: "Invoices", nullable: false);
        migrationBuilder.RenameColumn(name: "Total", table: "Invoices", newName: "Amount");
    }
    protected override void Down(MigrationBuilder migrationBuilder) {
        migrationBuilder.DropTable(name: "Invoices");
    }
}`,
    'src/main/resources/db/changelog/001-accounts.xml': `<databaseChangeLog>
  <changeSet id="1" author="shop">
    <createTable tableName="accounts">
      <column name="id" type="BIGINT" autoIncrement="true"><constraints primaryKey="true" nullable="false"/></column>
      <column name="owner" type="VARCHAR(80)"><constraints unique="true"/></column>
      <column name="legacy" type="INT"/>
    </createTable>
    <rollback><dropTable tableName="accounts"/></rollback>
  </changeSet>
  <changeSet id="2" author="shop">
    <dropColumn tableName="accounts" columnName="legacy"/>
    <addColumn tableName="accounts"><column name="opened" type="DATE"/></addColumn>
  </changeSet>
</databaseChangeLog>`,
    'src/main/resources/db/changelog/002-moves.yaml': 'databaseChangeLog:\n  - changeSet:\n      id: 3\n      author: shop\n      changes:\n        - createTable:\n            tableName: moves\n            columns:\n              - column: { name: id, type: BIGINT, autoIncrement: true, constraints: { primaryKey: true } }\n              - column: { name: account_id, type: BIGINT, constraints: { references: accounts(id), foreignKeyName: fk_moves } }\n        - renameColumn: { tableName: accounts, oldColumnName: owner, newColumnName: holder }\n',
  });
  assert.deepEqual(ddl.get('shop_customer')!.columns, ['id BIGSERIAL PK', 'email VARCHAR(254)'], 'a model\'s table is <app>_<model>');
  assert.deepEqual(ddl.get('refunds'), { columns: ['id BIGSERIAL PK', 'amount DECIMAL(8, 2)', 'status VARCHAR(10)', 'customer_id BIGINT FK', 'reason VARCHAR(80)'], refs: [{ column: 'customer_id', table: 'shop_customer' }], unique: [['id']], values: { status: ['pending', 'paid'] } }, 'or its db_table; 0002 after 0001');
  assert.deepEqual(ddl.get('books.ledger'), { columns: ['id INT PK', 'account_id INT FK', 'kind VARCHAR(255)', 'memo VARCHAR(40)'], refs: [{ column: 'account_id', table: 'accounts' }], unique: [['id']], values: { kind: ['debit', 'credit'] } }, 'Alembic down its chain of revisions, not by file name; its downgrade is not read');
  assert.deepEqual(ddl.get('invoices'), { columns: ['Id INT IDENTITY PK', 'Number NVARCHAR(20)', 'CustomerId INT FK', 'Amount DECIMAL(18,2)', 'IssuedAt TIMESTAMP'], refs: [{ column: 'CustomerId', table: 'customers' }], unique: [['Id'], ['Number']], quoted: 'Invoices' });
  assert.deepEqual(ddl.get('accounts'), { columns: ['id BIGINT IDENTITY PK', 'holder VARCHAR(80)', 'opened DATE'], refs: [], unique: [['id'], ['holder']] }, 'Liquibase\'s changeSets in order, the YAML after the XML; never their rollback');
  assert.deepEqual(ddl.get('moves')!.refs, [{ column: 'account_id', table: 'accounts' }]);
});
