/**
 * Database migrations in every ecosystem Laru reads: each one by its tool, its version and its name, as its file says
 * them, and the tables it creates or alters where that can be read (its SQL, or its ORM's `create_table`, `CreateTable`,
 * `Schema::create`…). Flyway and Liquibase (Java, Kotlin), Prisma, Knex, Sequelize and TypeORM (JavaScript), Alembic
 * and Django (Python), golang-migrate, goose and dbmate (Go), EF Core (.NET), Rails (Ruby), Laravel and Doctrine (PHP),
 * Diesel and sqlx (Rust). One file here; their order across files is the core's.
 */
import { parse as parseYaml } from 'yaml';
import type { Finding, MigrationTool } from './types.ts';
import { lineIndex } from './text.ts';

type Tables = { creates: string[]; alters: string[] };
const uniq = (xs: string[]) => [...new Set(xs)];
const qualified = (schema: string | undefined, name: string) => (schema ? `${schema}.${name}` : name);
const all = (src: string, re: RegExp, at = 1) => [...src.matchAll(re)].map((m) => m[at]);

const ID = String.raw`[\`"[]?(?:(\w+)[\`"\]]?\.[\`"[]?)?(\w+)[\`"\]]?`;
/** The tables some SQL creates and alters, lowercased as the map names a table its SQL defines. */
function sqlTables(src: string): Tables {
  const text = src.replace(/--[^\n]*/g, '');
  const names = (head: string) => [...text.matchAll(new RegExp(`\\b${head}${ID}`, 'gi'))].map((m) => qualified(m[1], m[2]).toLowerCase());
  return { creates: names(String.raw`CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`), alters: names(String.raw`ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?`) };
}
const join = (...ts: Array<Partial<Tables>>): Tables => ({ creates: uniq(ts.flatMap((t) => t.creates ?? [])), alters: uniq(ts.flatMap((t) => t.alters ?? [])) });

/** One migration, with only the tables it names (an altered table it also creates is its creation). */
function one(tool: MigrationTool, version: string, name: string, t: Tables, line = 1, after?: string): Finding {
  const alters = t.alters.filter((a) => !t.creates.includes(a));
  return { kind: 'migration', tool, version, name, line, ...(after ? { after } : {}), ...(t.creates.length ? { creates: t.creates } : {}), ...(alters.length ? { alters } : {}) };
}

/** Liquibase: each changeSet of an XML, YAML, JSON or formatted SQL changelog, by its id. */
function liquibase(path: string, src: string): Finding[] {
  const lineOf = lineIndex(src), stem = path.split('/').pop()!.replace(/\.\w+$/, '');
  if (/^\s*--\s*liquibase formatted sql/im.test(src)) {
    const sets = [...src.matchAll(/^[ \t]*--[ \t]*changeset[ \t]+([^:\s]+):(\S+)/gim)];
    return sets.map((m, i) => one('liquibase', m[2], stem, sqlTables(src.slice(m.index, sets[i + 1]?.index ?? src.length)), lineOf(m.index)));
  }
  if (/<databaseChangeLog/.test(src)) {
    return [...src.matchAll(/<changeSet\b([^>]*)>([\s\S]*?)<\/changeSet>/g)].flatMap((m) => {
      const id = /\bid="([^"]+)"/.exec(m[1])?.[1];
      if (!id) return [];
      const attr = (tag: string) => [...m[2].matchAll(new RegExp(`<(${tag})\\b([^>]*)>`, 'g'))].map((x) => qualified(/\bschemaName="([^"]+)"/.exec(x[2])?.[1], /\b(?:baseT|t)ableName="([^"]+)"/.exec(x[2])?.[1] ?? '')).filter((x) => !x.endsWith('.') && x);
      const t = join({ creates: attr('createTable'), alters: attr('addColumn|dropColumn|modifyDataType|renameColumn|addForeignKeyConstraint|addNotNullConstraint|dropNotNullConstraint|addPrimaryKey|addUniqueConstraint|addDefaultValue|renameTable|dropTable') }, sqlTables(m[2]));
      return [one('liquibase', id, /<comment>([^<]+)<\/comment>/.exec(m[2])?.[1].trim() ?? stem, t, lineOf(m.index))];
    });
  }
  if (!/\.(?:ya?ml|json)$/i.test(path)) return [];
  let doc: { databaseChangeLog?: Array<{ changeSet?: { id?: unknown; comment?: string; changes?: Array<Record<string, { tableName?: string; baseTableName?: string; schemaName?: string; sql?: string }>> } }> };
  try { doc = parseYaml(src) ?? {}; } catch { return []; }
  if (!Array.isArray(doc?.databaseChangeLog)) return [];
  return doc.databaseChangeLog.flatMap((e) => {
    const cs = e?.changeSet;
    if (cs?.id === undefined) return [];
    const changes = (cs.changes ?? []).flatMap((c) => Object.entries(c ?? {}));
    const named = (want: (k: string) => boolean) => changes.filter(([k, v]) => want(k) && (v?.tableName ?? v?.baseTableName)).map(([, v]) => qualified(v.schemaName, (v.tableName ?? v.baseTableName)!));
    const t = join({ creates: named((k) => k === 'createTable'), alters: named((k) => !['createTable', 'createIndex', 'insert', 'update', 'delete', 'loadData'].includes(k)) }, ...changes.filter(([k]) => k === 'sql').map(([, v]) => sqlTables(String((v as { sql?: string })?.sql ?? v))));
    const at = src.search(new RegExp(`\\bid["']?\\s*:\\s*["']?${String(cs.id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`));
    return [one('liquibase', String(cs.id), cs.comment ?? stem, t, at >= 0 ? lineOf(at) : 1)];
  });
}

/** The tables an ORM's own calls name: `create_table :refunds`, `Schema::create('refunds'`… */
const calls = (src: string, creates: RegExp, alters: RegExp): Tables => join({ creates: all(src, creates), alters: all(src, alters) }, sqlTables(src));

// Each tool by where its files live and how they are named.
type Rule = [RegExp, (m: RegExpExecArray, src: string, path: string) => Finding[]];
const RULES: Rule[] = [
  // Flyway: V<version>__<name>.sql, R__<name>.sql (repeatable: no version, played after every versioned one)
  [/(?:^|\/)V(\d[\d._]*)__([^/]+)\.sql$/, (m, src) => [one('flyway', m[1].replace(/_/g, '.'), m[2], sqlTables(src))]],
  [/(?:^|\/)R__([^/]+)\.sql$/, (m, src) => [one('flyway', '', m[1], sqlTables(src))]],
  [/(?:^|\/)[^/]*(?:changelog|liquibase)[^/]*(?:\/.*)?\.(?:xml|ya?ml|json|sql)$/i, (_m, src, path) => liquibase(path, src)],
  [/(?:^|\/)versions\/([^/]+)\.py$/, (m, src) => {
    const rev = /^revision\s*(?::[^=\n]+)?=\s*['"]([^'"]+)['"]/m.exec(src)?.[1];
    if (!rev) return [];
    const after = /^down_revision\s*(?::[^=\n]+)?=\s*\(?\s*['"]([^'"]+)['"]/m.exec(src)?.[1];
    const t = calls(src, /op\.create_table\(\s*['"](\w+)['"]/g, /op\.(?:add_column|drop_column|alter_column|rename_table|drop_table)\(\s*['"](\w+)['"]/g);
    return [one('alembic', rev, m[1].replace(new RegExp(`^${rev}_`), ''), t, 1, after)];
  }],
  // Django: <app>/migrations/0001_<name>.py; a model's table is <app>_<model> unless its db_table says
  [/(?:^|\/)(\w+)\/migrations\/(\d{4})_(\w+)\.py$/, (m, src) => {
    if (!/\bmigrations\.Migration\b/.test(src)) return [];
    const table = (model: string) => `${m[1]}_${model.toLowerCase()}`;
    const creates = [...src.matchAll(/migrations\.CreateModel\(\s*name=['"](\w+)['"]([\s\S]*?)(?=migrations\.\w+\(|$)/g)].map((x) => /['"]db_table['"]\s*:\s*['"]([^'"]+)['"]/.exec(x[2])?.[1] ?? table(x[1]));
    const alters = all(src, /migrations\.(?:AddField|AlterField|RemoveField|RenameField|AddIndex|AddConstraint|AlterUniqueTogether|AlterModelTable)\(\s*model_name=['"](\w+)['"]/g).map(table);
    return [one('django', m[2], m[3], join({ creates, alters }, sqlTables(src)))];
  }],
  [/(?:^|\/)db\/migrate\/(\d+)_(\w+)\.rb$/, (m, src) => [one('rails', m[1], m[2], calls(src, /\bcreate_table\s*\(?\s*[:'"](\w+)/g, /\b(?:add_column|remove_column|change_column|rename_column|add_reference|remove_reference|add_index|remove_index|change_table|add_foreign_key|add_timestamps|change_column_null|change_column_default|drop_table|rename_table)\s*\(?\s*[:'"](\w+)/g))]],
  // EF Core: Migrations/<timestamp>_<Name>.cs (its .Designer.cs and the model snapshot are not migrations)
  [/(?:^|\/)Migrations\/(\d{14})_(\w+)\.cs$/, (m, src) => [one('ef-core', m[1], m[2], join({
    creates: [...src.matchAll(/\.CreateTable\(\s*name:\s*"(\w+)"(?:\s*,\s*schema:\s*"(\w+)")?/g)].map((x) => qualified(x[2], x[1])),
    alters: all(src, /\.(?:AddColumn|AlterColumn|DropColumn|RenameColumn|AddForeignKey|DropForeignKey|AddPrimaryKey|CreateIndex|DropIndex|DropTable|RenameTable)\b[^;]*?\btable:\s*"(\w+)"/g),
  }, sqlTables(src)))]],
  [/(?:^|\/)migrations\/(\d{14})_(\w+)\/migration\.sql$/, (m, src) => [one('prisma', m[1], m[2], sqlTables(src))]],
  [/(?:^|\/)migrations\/(\d[\d-]*)_(\w+)\/up\.sql$/, (m, src) => [one('diesel', m[1], m[2], sqlTables(src))]],
  // golang-migrate and sqlx write <version>_<name>.up.sql (the core tells a Rust project's from a Go one)
  [/(?:^|\/)(\d+)_(\w+)\.up\.sql$/, (m, src) => [one('golang-migrate', m[1], m[2], sqlTables(src))]],
  // one file with its up and down: goose and dbmate by their markers, else sqlx's plain <version>_<name>.sql
  [/(?:^|\/)migrations\/(\d+)_(\w+)\.sql$/, (m, src) => {
    const up = (marker: RegExp, down: RegExp) => src.slice(src.search(marker), src.search(down) > src.search(marker) ? src.search(down) : src.length);
    if (/--\s*\+goose\s+Up/i.test(src)) return [one('goose', m[1], m[2], sqlTables(up(/--\s*\+goose\s+Up/i, /--\s*\+goose\s+Down/i)))];
    if (/--\s*migrate:up/i.test(src)) return [one('dbmate', m[1], m[2], sqlTables(up(/--\s*migrate:up/i, /--\s*migrate:down/i)))];
    return [one('sqlx', m[1], m[2], sqlTables(src))];
  }],
  [/(?:^|\/)database\/migrations\/(\d{4}_\d{2}_\d{2}_\d{6})_(\w+)\.php$/, (m, src) => [one('laravel', m[1], m[2], calls(src, /Schema::(?:connection\([^)]*\)->)?create\(\s*['"](\w+)['"]/g, /Schema::(?:connection\([^)]*\)->)?(?:table|drop|dropIfExists|rename)\(\s*['"](\w+)['"]/g))]],
  [/(?:^|\/)migrations\/Version(\d{14})\.php$/, (m, src) => [one('doctrine', m[1], /function\s+getDescription\(\)[^{]*\{\s*return\s+['"]([^'"]*)['"]/.exec(src)?.[1] || `Version${m[1]}`, sqlTables(src))]],
  // Knex, Sequelize and TypeORM: migrations/<timestamp>[-_]<name>.js|ts, told apart by what they call
  [/(?:^|\/)migrations?\/(\d+)[-_]([\w-]+)\.(?:[cm]?js|ts)$/, (m, src) => {
    const tool: MigrationTool | undefined = /\bqueryInterface\b/.test(src) ? 'sequelize' : /\bMigrationInterface\b|\bQueryRunner\b/.test(src) ? 'typeorm' : /\bknex\b/.test(src) ? 'knex' : undefined;
    if (!tool) return [];
    const t = join(calls(src, /\.createTable\(\s*['"](\w+)['"]/g, /\.(?:alterTable|table|addColumn|removeColumn|changeColumn|renameColumn|addIndex|addConstraint|dropTable|renameTable)\(\s*['"](\w+)['"]/g), { creates: all(src, /new\s+Table\(\s*\{\s*name:\s*['"](\w+)['"]/g) });
    return [one(tool, m[1], m[2], t)];
  }],
];

/** Every path a migration can have: what makes a file worth reading for one. */
export const MIGRATION_PATH = new RegExp(RULES.map(([re]) => re.source).join('|'), 'i');

export function detectMigration(path: string, src: string): Finding[] {
  for (const [re, fn] of RULES) {
    const m = re.exec(path);
    if (m) { const out = fn(m, src, path); if (out.length) return out; }
  }
  return [];
}
