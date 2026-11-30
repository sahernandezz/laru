/**
 * The repositories' own DDL, read as text: the tables their SQL makes (a CREATE TABLE, and what an ALTER TABLE, a unique
 * index, a DROP or a RENAME does to it after) and those their ORMs' migrations make (Rails, Laravel, Knex, Sequelize,
 * TypeORM, Django, Alembic, EF Core, Liquibase's changelogs, and the SQL any migration runs as text), with their columns
 * and keys. The plain scripts play first, by name; then each history's migrations, in the order its tool plays them.
 * What a migration undoes (its `down`) is not read.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { detectMigration, MIGRATION_PATH, type MigrationTool } from '@laru/detect';
import { parse as parseYaml } from 'yaml';
import { groupOf, inOrder, type DbMigration } from '../migrations.ts';
import type { Workspace } from '../workspace.ts';

/**
 * A table of the repositories' own DDL: its columns (`name TYPE`, with ` PK` or ` FK`; an identity says so in its type)
 * and the tables its columns reference; the column sets that hold no repeats (its primary key, its unique constraints and
 * indexes), the values a `CHECK (c IN (…))` or an enum allows, its name as written when it was quoted (its case, and its
 * columns', is then its own: Prisma, EF Core, Sequelize), and the columns of its definition Laru could not read (a
 * computed one, a type it cannot tell).
 */
export interface DdlTable { columns: string[]; refs: Array<{ column: string; table: string }>; unique?: string[][]; values?: Record<string, string[]>; quoted?: string; unread?: string[] }

const NAME = String.raw`[\w."\`\[\]]+`;
/** A name as the map keys it: without quotes, lowercased. */
const unquote = (n: string) => n.trim().replace(/["`[\]]/g, '').toLowerCase();
const bare = (t: string) => t.slice(t.lastIndexOf('.') + 1);
const nameOf = (c: string) => c.split(' ')[0];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const colsOf = (list: string) => list.split(',').map((c) => c.trim().replace(/["`[\]]/g, '').replace(/\s.*$/, '')).filter(Boolean);
/** SQL's quoted strings (`'it''s'`). */
const labels = (s: string) => [...s.matchAll(/'((?:[^']|'')*)'/g)].map((v) => v[1].replace(/''/g, "'"));
/** Code's quoted strings, unescaped. */
const strs = (s: string) => [...s.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2].replace(/\\(.)/g, '$1'));
/** A named argument's value: `limit: 120`, `max_length=120`, `name: "Refunds"`, `to_table: :clients` (as `clients`). */
function kw(s: string, key: string): string | undefined {
  const m = new RegExp(String.raw`\b(?:${key})\s*(?:=>|:|=)\s*(?:(['"])((?:\\.|(?!\1).)*)\1|([\w.:-]+))`).exec(s);
  return m ? (m[2] ?? m[3]).replace(/^:/, '') : undefined;
}
const plural = (n: string) => (/(?:s|x|z|ch|sh)$/.test(n) ? `${n}es` : /[^aeiou]y$/.test(n) ? `${n.slice(0, -1)}ies` : `${n}s`);
const singular = (n: string) => n.replace(/ies$/, 'y').replace(/(s|x|z|ch|sh)es$/, '$1').replace(/s$/, '');

/** An item list, split at the commas outside brackets (`NUMERIC(10, 2)`, `['a', 'b']`, `{ a: 1, b: 2 }` are one each). */
export function topLevel(body: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i <= body.length; i++) {
    const c = body[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (i === body.length || (c === ',' && depth === 0)) { out.push(body.slice(from, i).replace(/\s+/g, ' ').trim()); from = i + 1; }
  }
  return out.filter(Boolean);
}
/** What a bracket opened at `i` holds, up to the one that closes it (a bracket inside a string is rare enough not to look). */
function inside(src: string, i: number): string {
  const open = src[i], close = ({ '(': ')', '{': '}', '[': ']' } as Record<string, string>)[open];
  for (let j = i, depth = 0; j < src.length; j++) {
    if (src[j] === open) depth++;
    else if (src[j] === close && --depth === 0) return src.slice(i + 1, j);
  }
  return src.slice(i + 1);
}
/** Each call a regex finds (ending at its opening bracket), with what it holds. */
const callsOf = (src: string, re: RegExp) => [...src.matchAll(re)].map((m) => ({ m, args: inside(src, m.index + m[0].length - 1) }));

/** A column, unless the table has it: its key, the table it points at, the values it allows. */
function put(t: DdlTable, name: string, type: string, o: { pk?: boolean; unique?: boolean; ref?: string; values?: string[] } = {}) {
  if (!name || t.columns.some((c) => same(nameOf(c), name))) return;
  t.columns.push(`${name} ${type}${o.pk ? ' PK' : o.ref ? ' FK' : ''}`);
  if (o.ref) t.refs.push({ column: name, table: o.ref.toLowerCase() });
  if (o.pk || o.unique) unique(t, [name]);
  if (o.values?.length) (t.values ??= {})[name] = o.values;
}
function unique(t: DdlTable, cols: string[]) { if (cols.length && !t.unique!.some((u) => u.join() === cols.join())) t.unique!.push(cols); }
function mark(t: DdlTable, c: string, k: string) { const i = t.columns.findIndex((x) => same(nameOf(x), c)); if (i >= 0 && !/ (PK|FK)$/.test(t.columns[i])) t.columns[i] += k; }
function primary(t: DdlTable, cols: string[]) { cols.forEach((c) => mark(t, c, ' PK')); unique(t, cols); }
function refer(t: DdlTable, column: string, table: string) {
  const own = t.columns.map(nameOf).find((n) => same(n, column)) ?? column;
  if (!table || t.refs.some((r) => same(r.column, own))) return;
  t.refs.push({ column: own, table: unquote(table) });
  mark(t, own, ' FK');
}
function dropColumn(t: DdlTable, c: string) {
  const is = (x: string) => same(x, c);
  t.columns = t.columns.filter((x) => !is(nameOf(x)));
  t.refs = t.refs.filter((r) => !is(r.column));
  t.unique = t.unique!.filter((u) => !u.some(is));
  for (const k of Object.keys(t.values ?? {})) if (is(k)) delete t.values![k];
}
function renameColumn(t: DdlTable, a: string, b: string) {
  if (!a || !b) return;
  const to = (x: string) => (same(x, a) ? b : x);
  t.columns = t.columns.map((x) => [to(nameOf(x)), ...x.split(' ').slice(1)].join(' '));
  t.refs = t.refs.map((r) => ({ ...r, column: to(r.column) }));
  t.unique = t.unique!.map((u) => u.map(to));
  if (t.values) t.values = Object.fromEntries(Object.entries(t.values).map(([k, v]) => [to(k), v]));
}

/** The tables as the files read so far leave them. */
class Schema {
  tables = new Map<string, DdlTable>();
  /** a `CREATE TYPE … AS ENUM`'s labels by its name; a Django model's table by `app.model` */
  enums = new Map<string, string[]>();
  models = new Map<string, string>();
  private later: Array<[string, (t: DdlTable) => void]> = [];
  private here = new Set<string>();
  private free = true;
  /** The next file: a migration's drops and renames count; a script's (a test's cleanup) only on the tables it creates. */
  file(free: boolean) { this.free = free; this.here.clear(); }
  create(written: string): DdlTable {
    const t: DdlTable = { columns: [], refs: [], unique: [], ...(/["`[]/.test(written) ? { quoted: written.trim().replace(/["`[\]]/g, '') } : {}) };
    this.tables.set(unquote(written), t);
    this.here.add(unquote(written));
    return t;
  }
  /** What adds to a table: now, or once it is created when a script read before the one with its CREATE adds it. */
  add(name: string, fn: (t: DdlTable) => void) { const t = this.tables.get(unquote(name)); if (t) fn(t); else this.later.push([unquote(name), fn]); }
  /** What takes from a table or renames in it: only on one there is, that this file may change. */
  change(name: string, fn: (t: DdlTable) => void) { const k = unquote(name), t = this.tables.get(k); if (t && (this.free || this.here.has(k))) fn(t); }
  drop(name: string) { this.change(name, () => this.tables.delete(unquote(name))); }
  rename(from: string, to: string) {
    this.change(from, (t) => {
      const a = unquote(from), b = unquote(to);
      this.tables.delete(a);
      this.tables.set(b, t);
      if (/["`[]/.test(to)) t.quoted = to.trim().replace(/["`[\]]/g, ''); else delete t.quoted;
      for (const x of this.tables.values()) for (const r of x.refs) if (r.table === a) r.table = b;
    });
  }
  done(): Map<string, DdlTable> {
    for (const [k, fn] of this.later) { const t = this.tables.get(k); if (t) fn(t); }
    for (const t of this.tables.values()) {
      // a column of an enum type allows its labels
      for (const c of t.columns) { const l = this.enums.get(bare(c.slice(c.indexOf(' ') + 1).replace(/ (PK|FK)$/, '').toLowerCase())); if (l && !t.values?.[nameOf(c)]) (t.values ??= {})[nameOf(c)] = l; }
      if (!t.unique!.length) delete t.unique;
    }
    return this.tables;
  }
}

// ---------- SQL ----------

const STATEMENT = new RegExp([
  String.raw`create\s+table\s+(?:if\s+not\s+exists\s+)?(${NAME})\s*\(([\s\S]*?)\n?\)[^;()]*;`,
  String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${NAME})\s+([^;]*);`,
  String.raw`create\s+unique\s+(?:(?:non)?clustered\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?${NAME}\s+on\s+(?:only\s+)?(${NAME})\s*(?:using\s+\w+\s*)?\(([^)]*)\)`,
  String.raw`drop\s+table\s+(?:if\s+exists\s+)?([^;]+);`,
  String.raw`rename\s+table\s+([^;]+);`,
  String.raw`create\s+type\s+(${NAME})\s+as\s+enum\s*\(([^)]*)\)`,
].join('|'), 'gi');
const CONSTRAINT = /^(?:constraint|primary|foreign|unique|check|index|key|fulltext|spatial|exclude|period|like)\b/i;
const KEYWORD = /^(?:constraint|primary|foreign|index|key|check|unique|default|partition|period)$/i;
const NOT_TYPE = String.raw`(?:not|null|primary|default|references|unique|check|constraint|generated|identity|auto_increment|autoincrement|collate|comment|on|as|charset|character\s+set)\b`;
/** A column of a definition: its name, its type (`"RefundStatus"`, `[nvarchar](50)`, `TEXT[]`, `ENUM('a','b')`, `TIMESTAMP WITH TIME ZONE`), the rest. */
const COLUMN = new RegExp(String.raw`^["\`[]?([a-z_]\w*)["\`\]]?\s+((?!${NOT_TYPE})(?:(?:"[^"]+"|\w+)\.)?(?:"[^"]+"|\[\w+\]|[a-z]\w*)(?:\s*\([^)]*\))?(?:\s*\[\d*\])*(?:\s+(?!${NOT_TYPE})[a-z]\w*(?:\s*\([^)]*\))?)*)(.*)$`, 'i');
const AUTO = /generated\s+(?:always|by\s+default)(?:\s+on\s+null)?\s+as\s+identity|\bidentity\b|\bauto_?increment\b/i;
const sqlNorm = (type: string) => type.replace(/"/g, '').replace(/^\[(\w+)\]/, '$1').toUpperCase().replace(/\s+/g, ' ')
  .replace(/TIMESTAMP WITH TIME ZONE/, 'TIMESTAMPTZ').replace(/TIMESTAMP WITHOUT TIME ZONE/, 'TIMESTAMP').replace(/CHARACTER VARYING/, 'VARCHAR');

/** One item of a table's definition, when it is a column: its name, its type (with an identity said after it), its keys. */
function column(t: DdlTable, line: string) {
  if (CONSTRAINT.test(line)) return;
  const m = COLUMN.exec(line);
  // a computed column is the database's to fill
  if (!m || /\bas\s*\(/i.test(m[3])) { (t.unread ??= []).push(/^["`[]?(\w+)/.exec(line)?.[1] ?? line); return; }
  const [, name, written, rest] = m, auto = AUTO.exec(rest)?.[0];
  const ref = new RegExp(String.raw`references\s+(${NAME})`, 'i').exec(rest)?.[1];
  put(t, name, sqlNorm(written) + (auto ? ` ${auto.toUpperCase().replace(/\s+/g, ' ')}` : ''), { pk: /primary\s+key/i.test(rest), unique: /\bunique\b/i.test(rest), ref: ref && unquote(ref), values: /^enum\s*\(/i.test(written) ? labels(written) : undefined });
}

/** The keys and checks of a table's definition, or of what an ALTER TABLE adds to it. */
function constraints(t: DdlTable, body: string) {
  for (const m of body.matchAll(/primary\s+key\s*(?:(?:non)?clustered\s*)?\(([^)]+)\)/gi)) primary(t, colsOf(m[1]));
  for (const m of body.matchAll(/\bunique\s*(?:key|index|(?:non)?clustered)?\s*(?:[\w"`]+\s*)?\(([^)]+)\)/gi)) unique(t, colsOf(m[1]));
  for (const m of body.matchAll(new RegExp(String.raw`foreign\s+key\s*\(([^)]+)\)\s*references\s+(${NAME})`, 'gi'))) { const cols = colsOf(m[1]); if (cols.length === 1) refer(t, cols[0], m[2]); }
  for (const m of body.matchAll(/check\s*\(\s*["`[]?(\w+)["`\]]?\s+in\s*\(([^)]*)\)/gi)) (t.values ??= {})[m[1]] = labels(m[2]);
}

/** One ALTER TABLE, action by action: `ADD a INT, b INT` and `DROP COLUMN a, b` go on with the action before them. */
function alter(s: Schema, name: string, body: string) {
  let lead = '';
  for (const raw of topLevel(body)) {
    const own = /^(?:add|drop|rename|alter|modify|change)\b/i.test(raw);
    if (own) lead = /^(?:add|drop)(?:\s+column)?\b/i.exec(raw)?.[0] ?? '';
    const part = own ? raw : `${lead} ${raw}`;
    let m: RegExpExecArray | null;
    if ((m = /^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(.*)$/i.exec(part))) { const def = m[1]; s.add(name, (t) => { column(t, def); constraints(t, def); }); }
    else if ((m = /^drop\s+(?:column\s+)?(?:if\s+exists\s+)?["`[]?(\w+)["`\]]?/i.exec(part)) && !KEYWORD.test(m[1])) { const c = m[1]; s.change(name, (t) => dropColumn(t, c)); }
    else if ((m = new RegExp(String.raw`^rename\s+(?:to|as)\s+(${NAME})`, 'i').exec(part))) s.rename(name, m[1]);
    else if ((m = /^rename\s+(?:column\s+)?["`[]?(\w+)["`\]]?\s+to\s+["`[]?(\w+)["`\]]?/i.exec(part))) { const [, a, b] = m; s.change(name, (t) => renameColumn(t, a, b)); }
  }
}

/** A file of SQL (its comments out), statement by statement. */
function sql(s: Schema, text: string) {
  for (const m of text.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(STATEMENT)) {
    if (m[1]) { const t = s.create(m[1]); for (const line of topLevel(m[2])) column(t, line); constraints(t, m[2]); }
    else if (m[3]) alter(s, m[3], m[4]);
    else if (m[5]) { const cols = colsOf(m[6]); s.add(m[5], (t) => unique(t, cols)); }
    else if (m[7]) for (const n of m[7].replace(/\s+(?:cascade|restrict)\s*$/i, '').split(',')) s.drop(n);
    else if (m[8]) for (const pair of m[8].split(',')) { const [a, b] = pair.split(/\s+to\s+/i); if (b) s.rename(a, b); }
    else if (m[9]) s.enums.set(bare(unquote(m[9])), labels(m[10]));
  }
}

/** The SQL a migration runs as text: Doctrine's addSql, TypeORM's query, Alembic's op.execute, Django's RunSQL, EF Core's Sql, Knex's raw, Rails' execute. */
const embedded = (src: string) => [
  ...[...src.matchAll(/\b(?:addSql|query|execute|raw|Sql|RunSQL)\s*\(\s*(?:\[\s*)?(?:@|[rbuf]{1,2})?("""|'''|"|'|`)((?:\\.|(?!\1)[\s\S])*?)\1/g)].map((m) => m[2].replace(/\\(['"`\\])/g, '$1')),
  ...[...src.matchAll(/\bexecute\s*\(?\s*<<[~-]?(['"]?)(\w+)\1[^\n]*\n([\s\S]*?)^\s*\2\s*$/gm)].map((m) => m[3]),
].map((x) => x.trim().replace(/;?$/, ';')).join('\n');

// ---------- the ORMs ----------

const DEFAULT_LEN: Record<string, number> = { email: 254, slug: 50, url: 200, ipaddress: 45, genericipaddress: 39, inet: 45, macaddress: 17, filepath: 100, file: 100, image: 100 };
/**
 * An ORM's (or a diagram's) type as SQL writes it, sized by its arguments: `string` VARCHAR(255), `decimal(8, 2)` and
 * `max_digits=8, decimal_places=2` DECIMAL(8, 2), `bigIncrements` BIGSERIAL; none for a name that is no type.
 */
export function sqlType(name: string, args = ''): string | undefined {
  const t = name.toLowerCase().replace(/^(?:positive|unsigned)_?/, '').replace(/field$/, '');
  const pos = args.replace(/\b\w+\s*(?:=>|:|=)\s*[^,)]*/g, '').match(/\b\d+\b/g) ?? [];
  const len = kw(args, 'limit|length|max_length|maxLength|size') ?? pos[0];
  if (/^(?:small|big|tiny|medium)?(?:auto|increments|serial)$|^id$|^primary_?key$/.test(t)) return /^big|^id$/.test(t) ? 'BIGSERIAL' : 'SERIAL';
  if (/uuid|^guid$/.test(t)) return 'UUID';
  if (/ulid$/.test(t)) return 'CHAR(26)';
  if (/^bool/.test(t)) return 'BOOLEAN';
  if (/^(?:date_?time|timestamp|smalldatetime)/.test(t)) return 'TIMESTAMP';
  if (/^date(?:only)?$/.test(t)) return 'DATE';
  if (/^time/.test(t)) return 'TIME';
  if (/^(?:decimal|numeric|money)$/.test(t)) { const p = kw(args, 'precision|max_digits') ?? pos[0], s = kw(args, 'scale|decimal_places') ?? pos[1]; return p ? `DECIMAL(${p}, ${s ?? 0})` : 'DECIMAL'; }
  if (/^(?:float|double|real)/.test(t)) return 'FLOAT';
  if (/^(?:small|big|tiny|medium)?_?int(?:eger)?\d*$|^year$|^(?:references|belongs_to|foreign_?id)$/.test(t)) return /^(?:big|references|belongs|foreign)/.test(t) ? 'BIGINT' : /^(?:small|tiny)/.test(t) ? 'SMALLINT' : 'INT';
  if (/^(?:json|jsonb|hstore)$/.test(t)) return 'JSON';
  if (/^(?:text|longtext|mediumtext|tinytext|clob|citext|unicodetext)$/.test(t)) return 'TEXT';
  if (/^(?:string|varchar|nvarchar|unicode|n?char|email|slug|url|ipaddress|genericipaddress|inet|macaddress|enum|enu|set|filepath|file|image)$/.test(t)) return `${/^n?char$/.test(t) ? 'CHAR' : 'VARCHAR'}(${len ?? DEFAULT_LEN[t] ?? 255})`;
  if (/^(?:binary|blob|bytea|bytes|largebinary|varbinary)$/.test(t)) return 'BYTEA';
  if (t === 'array') return 'TEXT[]';
  return undefined;
}

/** A Ruby name as an argument: `:refunds`, `"refunds"`. */
const sym = (x: string) => { const m = /^\s*(?::(\w+)|(["'])(\w+)\2)\s*$/.exec(x); return m ? m[1] ?? m[3] : undefined; };
const RAILS_CALL: Record<string, string> = { add_column: 'column', add_reference: 'references', add_belongs_to: 'references', add_timestamps: 'timestamps', add_index: 'index', remove_column: 'remove', remove_columns: 'remove', rename_column: 'rename' };
/** Rails: db/schema.rb (the schema its migrations leave), or a migration's create_table and change_table blocks, add_column, remove_column, rename_column… */
function rails(s: Schema, src: string) {
  let table: string | undefined, v = '';
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    const block = /^(create_table|change_table)\s*\(?\s*([:"']\w+["']?)(.*?)\bdo\s*\|(\w+)\|/.exec(line);
    if (block) {
      table = sym(block[2]) ?? ''; v = block[4];
      if (block[1] === 'create_table') { const t = s.create(table), id = kw(block[3], 'id'); if (id !== 'false') put(t, kw(block[3], 'primary_key') ?? 'id', (id && sqlType(id)) || 'BIGSERIAL', { pk: true }); }
      continue;
    }
    if (table !== undefined && /^end\b/.test(line)) { table = undefined; continue; }
    const m = table !== undefined ? new RegExp(String.raw`^${v}\.(\w+)\s*\(?\s*(.*?)\)?$`).exec(line) : /^(\w+)\s*\(?\s*(.*?)\)?$/.exec(line);
    if (!m) continue;
    const items = topLevel(m[2]);
    if (table !== undefined) railsCall(s, table, m[1], items);
    // remove_column's third argument is the type it had, not a column
    else if (RAILS_CALL[m[1]]) railsCall(s, sym(items[0] ?? '') ?? '', RAILS_CALL[m[1]], items.slice(1, m[1] === 'remove_column' ? 2 : undefined));
    else if (m[1] === 'drop_table') s.drop(sym(items[0] ?? '') ?? '');
    else if (m[1] === 'rename_table') s.rename(sym(items[0] ?? '') ?? '', sym(items[1] ?? '') ?? '');
    else if (m[1] === 'add_foreign_key') {
      const [t, parent] = [sym(items[0] ?? ''), sym(items[1] ?? '')];
      if (t && parent) { const c = kw(items.slice(2).join(', '), 'column') ?? `${singular(parent)}_id`; s.add(t, (x) => refer(x, c, parent)); }
    }
  }
}
function railsCall(s: Schema, table: string, method: string, items: string[]) {
  const names = items.flatMap((x) => { const n = sym(x); return n ? [n] : []; }), opts = items.filter((x) => !sym(x)).join(', ');
  if (method === 'remove') return s.change(table, (t) => names.forEach((c) => dropColumn(t, c)));
  if (method === 'rename') return s.change(table, (t) => renameColumn(t, names[0], names[1]));
  s.add(table, (t) => {
    if (method === 'index') { if (/unique:\s*true/.test(opts)) unique(t, [...(items[0] ?? '').matchAll(/[:"'](\w+)/g)].map((x) => x[1])); }
    else if (method === 'timestamps') for (const c of ['created_at', 'updated_at']) put(t, c, 'TIMESTAMP');
    else if (method === 'references' || method === 'belongs_to') {
      for (const n of names) {
        if (/polymorphic:\s*true/.test(opts)) { put(t, `${n}_type`, 'VARCHAR(255)'); put(t, `${n}_id`, 'BIGINT'); }
        else put(t, `${n}_id`, /type:\s*:uuid/.test(opts) ? 'UUID' : 'BIGINT', { ref: kw(opts, 'to_table') ?? plural(n) });
      }
    }
    else if (method === 'column') put(t, names[0], sqlType(names[1] ?? 'string', opts) ?? (names[1] ?? 'string').toUpperCase());
    else { const type = sqlType(method, opts); if (type) for (const n of names) put(t, n, type); }
  });
}

/** The table a column's chain points it at: `->references('id')->on('customers')`, `.inTable('customers')`, `.references('customers.id')`, `->constrained('customers')`. */
const target = (chain: string) => /(?:->|\.)(?:on|inTable)\(\s*['"]([\w.]+)['"]/.exec(chain)?.[1] ?? /(?:->|\.)references\(\s*['"]([\w.]+)\.\w+['"]/.exec(chain)?.[1] ?? /(?:->|\.)constrained\(\s*['"]([\w.]+)['"]/.exec(chain)?.[1];
const BUILDER = /(?:Schema::(?:connection\([^)]*\)->)?|\.)(?:(create|table|createTable|createTableIfNotExists|alterTable)\(\s*['"]([\w.]+)['"]\s*,\s*(?:static\s+)?(?:async\s+)?(?:function\s*)?\(?\s*(?:\w+\s+)?\$?(\w+)\s*\)?\s*(?:=>\s*)?\{|(?:drop|dropIfExists|dropTable|dropTableIfExists)\(\s*['"]([\w.]+)['"]|(?:rename|renameTable)\(\s*['"]([\w.]+)['"]\s*,\s*['"]([\w.]+)['"])/g;
/** Laravel's Schema::create and Schema::table, Knex's createTable and alterTable: blocks of `$table->string('email')->unique()` (Knex: `t.string('email').unique()`). */
function builder(s: Schema, src: string) {
  for (const m of src.matchAll(BUILDER)) {
    if (m[4]) { s.drop(m[4]); continue; }
    if (m[5]) { s.rename(m[5], m[6]); continue; }
    if (/^create/i.test(m[1])) s.create(m[2]);
    const body = inside(src, m.index + m[0].length - 1);
    for (const c of body.matchAll(new RegExp(String.raw`\$?\b${m[3]}(?:->|\.)(\w+)\(`, 'g'))) {
      const args = inside(body, c.index + c[0].length - 1);
      const chain = /^(?:\s*(?:->|\.)\w+\((?:[^()]|\([^()]*\))*\))*/.exec(body.slice(c.index + c[0].length + args.length + 1))![0];
      builderCall(s, m[2], c[1], args, chain);
    }
  }
}
function builderCall(s: Schema, table: string, method: string, args: string, chain: string) {
  const [name, ...more] = strs(args), rest = args.replace(/^\s*(['"])(?:\\.|(?!\1).)*\1\s*,?/, '');
  const has = (mod: string) => new RegExp(String.raw`(?:->|\.)${mod}\(`).test(chain);
  if (/^drop(?:Column|Columns)$/.test(method)) return s.change(table, (t) => strs(args).forEach((c) => dropColumn(t, c)));
  if (method === 'renameColumn') return s.change(table, (t) => renameColumn(t, name, more[0]));
  s.add(table, (t) => {
    if (method === 'primary') primary(t, strs(args));
    else if (method === 'unique') unique(t, strs(args));
    else if (method === 'foreign') refer(t, name, target(chain) ?? '');
    else if (/^(?:timestamps|timestampsTz|nullableTimestamps)$/.test(method)) for (const c of ['created_at', 'updated_at']) put(t, c, 'TIMESTAMP');
    else if (/^softDeletes(?:Tz)?$/.test(method)) put(t, name ?? 'deleted_at', 'TIMESTAMP');
    else if (method === 'rememberToken') put(t, 'remember_token', 'VARCHAR(100)');
    else if (/^(?:nullable|uuid)?[mM]orphs$/.test(method)) { put(t, `${name}_type`, 'VARCHAR(255)'); put(t, `${name}_id`, /uuid/i.test(method) ? 'UUID' : 'BIGINT'); }
    else if (/^(?:enum|enu|set)$/.test(method)) put(t, name, 'VARCHAR(255)', { values: more, unique: has('unique'), pk: has('primary') });
    else if (method === 'specificType') put(t, name, sqlNorm(more[0] ?? 'text'));
    else {
      const type = method === 'id' ? 'BIGSERIAL' : sqlType(method, rest), auto = method === 'id' || /increments$/i.test(method), col = name ?? (auto ? 'id' : undefined);
      if (!type || !col) return;
      put(t, col, type, { pk: auto || has('primary'), unique: has('unique'), ref: target(chain) ?? (has('constrained') ? plural(col.replace(/_id$/, '')) : undefined) });
    }
  });
}

/** Django: each migration's CreateModel (its table `<app>_<model>` unless its db_table says), AddField, RemoveField, RenameField, DeleteModel, AlterModelTable. */
function django(s: Schema, src: string, path: string) {
  const app = path.split('/').slice(-3, -2)[0];
  const table = (model: string) => s.models.get(`${app}.${model}`.toLowerCase()) ?? `${app}_${model}`.toLowerCase();
  for (const { m, args } of callsOf(src, /migrations\.(CreateModel|AddField|RemoveField|RenameField|DeleteModel|AlterModelTable)\(/g)) {
    const k = (key: string) => kw(args, key) ?? '';
    if (m[1] === 'CreateModel') {
      const db = /['"]db_table['"]\s*:\s*['"]([\w.]+)['"]/.exec(args)?.[1] ?? `${app}_${k('name')}`.toLowerCase();
      s.models.set(`${app}.${k('name')}`.toLowerCase(), db);
      const t = s.create(db), fields = /\bfields\s*=\s*\[/.exec(args);
      if (fields) for (const f of topLevel(inside(args, fields.index + fields[0].length - 1))) { const x = /^\(\s*['"](\w+)['"]\s*,\s*([\s\S]*)\)$/.exec(f); if (x) field(s, t, app, x[1], x[2]); }
      for (const u of /['"]unique_together['"]\s*:\s*\{([^}]*)\}/.exec(args)?.[1].matchAll(/\(([^)]*)\)/g) ?? []) unique(t, strs(u[1]));
    }
    else if (m[1] === 'AddField') { const f = /\bfield\s*=\s*([\s\S]*)$/.exec(args)?.[1] ?? '', n = k('name'); s.add(table(k('model_name')), (t) => field(s, t, app, n, f)); }
    else if (m[1] === 'RemoveField') { const n = k('name'); s.change(table(k('model_name')), (t) => { dropColumn(t, n); dropColumn(t, `${n}_id`); }); }
    else if (m[1] === 'RenameField') { const [a, b] = [k('old_name'), k('new_name')]; s.change(table(k('model_name')), (t) => { renameColumn(t, a, b); renameColumn(t, `${a}_id`, `${b}_id`); }); }
    else if (m[1] === 'DeleteModel') s.drop(table(k('name')));
    else { s.rename(table(k('name')), k('table')); s.models.set(`${app}.${k('name')}`.toLowerCase(), k('table')); }
  }
}
function field(s: Schema, t: DdlTable, app: string, name: string, def: string) {
  const f = /^models\.(\w+)\(([\s\S]*)\)\s*$/.exec(def.trim());
  if (!f || f[1] === 'ManyToManyField') return;
  const args = f[2], col = kw(args, 'db_column'), yes = (key: string) => new RegExp(String.raw`\b${key}\s*=\s*True`).test(args);
  if (/^(?:ForeignKey|OneToOneField)$/.test(f[1])) {
    const to = kw(args, 'to') ?? /^\s*['"]([\w.]+)['"]/.exec(args)?.[1] ?? '';
    const model = to.includes('.') ? to : `${app}.${to}`;
    const ref = /AUTH_USER_MODEL/.test(to) ? 'auth_user' : s.models.get(model.toLowerCase()) ?? model.replace('.', '_').toLowerCase();
    return put(t, col ?? `${name}_id`, 'BIGINT', { ref, pk: yes('primary_key'), unique: f[1] === 'OneToOneField' || yes('unique') });
  }
  const choices = /\bchoices\s*=\s*\[/.exec(args);
  // a CharField is a VARCHAR
  put(t, col ?? name, sqlType(f[1] === 'CharField' ? 'string' : f[1], args) ?? f[1].toUpperCase(), { pk: yes('primary_key'), unique: yes('unique'), values: choices ? [...inside(args, choices.index + choices[0].length - 1).matchAll(/\(\s*['"]([^'"]*)['"]/g)].map((x) => x[1]) : undefined });
}

/** Alembic: op.create_table with its sa.Column and constraints, add_column, drop_column, alter_column's new name, drop_table, rename_table, unique and foreign keys. */
function alembic(s: Schema, src: string) {
  for (const { m, args } of callsOf(src, /\bop\.(create_table|add_column|drop_column|alter_column|drop_table|rename_table|create_unique_constraint|create_index|create_foreign_key)\(/g)) {
    const items = topLevel(args), str = (i: number) => strs(items[i] ?? '')[0] ?? '', schema = kw(args, 'schema'), q = (n: string) => (schema ? `${schema}.${n}` : n);
    switch (m[1]) {
      case 'create_table': { const t = s.create(q(str(0))); for (const it of items.slice(1)) saItem(t, it); break; }
      case 'add_column': { const it = items[1] ?? ''; s.add(q(str(0)), (t) => saItem(t, it)); break; }
      case 'drop_column': { const c = str(1); s.change(q(str(0)), (t) => dropColumn(t, c)); break; }
      case 'alter_column': { const c = str(1), to = kw(args, 'new_column_name'); if (to) s.change(q(str(0)), (t) => renameColumn(t, c, to)); break; }
      case 'drop_table': s.drop(q(str(0))); break;
      case 'rename_table': s.rename(q(str(0)), q(str(1))); break;
      case 'create_unique_constraint': { const cols = strs(items[2] ?? ''); s.add(q(str(1)), (t) => unique(t, cols)); break; }
      case 'create_index': if (/\bunique\s*=\s*True/.test(args)) { const cols = strs(items[2] ?? ''); s.add(q(str(1)), (t) => unique(t, cols)); } break;
      case 'create_foreign_key': { const local = strs(items[3] ?? ''), parent = str(2); if (local.length === 1) s.add(q(str(1)), (t) => refer(t, local[0], parent)); break; }
    }
  }
}
function saItem(t: DdlTable, item: string) {
  const call = /^sa\.(\w+)\(([\s\S]*)\)$/.exec(item);
  if (!call) return;
  const items = topLevel(call[2]), positional = (xs: string[]) => strs(xs.filter((x) => !/^\w+\s*=/.test(x)).join(', '));
  if (call[1] === 'Column') {
    const name = strs(items[0] ?? '')[0], ty = /^(?:\w+\.)?(\w+)(?:\(([\s\S]*)\))?$/.exec(items[1] ?? ''), rest = items.slice(2).join(', ');
    if (!name || !ty) return;
    put(t, name, sqlType(ty[1], ty[2]) ?? ty[1].toUpperCase(), { pk: /primary_key\s*=\s*True/.test(rest), unique: /\bunique\s*=\s*True/.test(rest), ref: /ForeignKey\(\s*['"]([\w.]+)\.\w+['"]/.exec(rest)?.[1], values: /^enum$/i.test(ty[1]) ? positional(topLevel(ty[2] ?? '')) : undefined });
  }
  else if (call[1] === 'PrimaryKeyConstraint') primary(t, positional(items));
  else if (call[1] === 'UniqueConstraint') unique(t, positional(items));
  else if (call[1] === 'ForeignKeyConstraint') { const [cols, refs] = items.map(strs); if (cols?.length === 1 && refs?.[0]) refer(t, cols[0], refs[0].slice(0, refs[0].lastIndexOf('.'))); }
}

const CLR: Record<string, string> = { int: 'integer', long: 'bigint', short: 'smallint', byte: 'smallint', bool: 'boolean', string: 'string', decimal: 'decimal', double: 'float', float: 'float', DateTime: 'datetime', DateTimeOffset: 'datetime', DateOnly: 'date', TimeOnly: 'time', TimeSpan: 'time', Guid: 'uuid', 'byte[]': 'binary' };
/** EF Core: a migration's CreateTable (its columns' own SQL types and its keys), AddColumn, DropColumn, RenameColumn, DropTable, RenameTable, CreateIndex. Names keep their case (Npgsql quotes them). */
function efCore(s: Schema, src: string) {
  const q = (args: string, key = 'table') => { const n = kw(args, key), sc = kw(args, 'schema'); return n ? `"${sc ? `${sc}"."` : ''}${n}"` : ''; };
  for (const { m, args } of callsOf(src, /\.(CreateTable|AddColumn|DropColumn|RenameColumn|DropTable|RenameTable|CreateIndex|AddForeignKey|AddPrimaryKey|AddUniqueConstraint)\b(?:<([^>(]*)>)?\(/g)) {
    const cols = () => kw(args, 'column') ? [kw(args, 'column')!] : strs(/columns:\s*new\s*\[\]\s*\{([^}]*)\}/.exec(args)?.[1] ?? '');
    switch (m[1]) {
      case 'CreateTable': {
        const t = s.create(q(args, 'name')), c = /columns:\s*\w+\s*=>\s*new\s*\{/.exec(args), k = /constraints:\s*\w+\s*=>\s*\{/.exec(args);
        if (c) for (const it of topLevel(inside(args, c.index + c[0].length - 1))) { const x = /^(\w+)\s*=\s*\w+\.Column<([\w?[\]]+)>\(([\s\S]*)$/.exec(it); if (x) efColumn(t, x[1], x[2], x[3]); }
        const keys = k ? inside(args, k.index + k[0].length - 1) : '';
        for (const x of keys.matchAll(/\.(PrimaryKey|UniqueConstraint)\(\s*"[^"]*"\s*,\s*\w+\s*=>\s*(?:new\s*\{([^}]*)\}|\w+\.(\w+))/g)) (x[1] === 'PrimaryKey' ? primary : unique)(t, x[3] ? [x[3]] : [...x[2].matchAll(/\.(\w+)/g)].map((y) => y[1]));
        for (const { args: fk } of callsOf(keys, /\.ForeignKey\(/g)) { const col = /column:\s*\w+\s*=>\s*\w+\.(\w+)/.exec(fk)?.[1], p = kw(fk, 'principalTable'), ps = kw(fk, 'principalSchema'); if (col && p) refer(t, col, ps ? `${ps}.${p}` : p); }
        break;
      }
      case 'AddColumn': { const n = kw(args, 'name') ?? ''; s.add(q(args), (t) => efColumn(t, n, m[2] ?? 'string', args)); break; }
      case 'DropColumn': { const n = kw(args, 'name') ?? ''; s.change(q(args), (t) => dropColumn(t, n)); break; }
      case 'RenameColumn': { const a = kw(args, 'name') ?? '', b = kw(args, 'newName') ?? ''; s.change(q(args), (t) => renameColumn(t, a, b)); break; }
      case 'DropTable': s.drop(q(args, 'name')); break;
      case 'RenameTable': s.rename(q(args, 'name'), `"${kw(args, 'newName')}"`); break;
      case 'CreateIndex': if (/unique:\s*true/.test(args)) { const c = cols(); s.add(q(args), (t) => unique(t, c)); } break;
      case 'AddPrimaryKey': { const c = cols(); s.add(q(args), (t) => primary(t, c)); break; }
      case 'AddUniqueConstraint': { const c = cols(); s.add(q(args), (t) => unique(t, c)); break; }
      case 'AddForeignKey': { const c = kw(args, 'column'), p = kw(args, 'principalTable'); if (c && p) s.add(q(args), (t) => refer(t, c, p)); break; }
    }
  }
}
function efColumn(t: DdlTable, name: string, clr: string, args: string) {
  const sqlT = kw(args, 'type'), len = kw(args, 'maxLength'), net = clr.replace(/\?$/, '');
  const type = sqlT ? sqlNorm(sqlT) : sqlType(CLR[net] ?? net, len ? `length: ${len}` : '') ?? net.toUpperCase();
  put(t, name, type + (/Identity|ValueGenerationStrategy|Autoincrement/i.test(args) ? ' IDENTITY' : ''));
}

/** A column written as an object: Sequelize's `{ type: Sequelize.STRING(120), unique: true, references: { model: 'Customers' } }`, TypeORM's `{ name: 'email', type: 'varchar', length: '120', isUnique: true }`. */
function objColumn(t: DdlTable, name: string | undefined, attrs: string) {
  const ty = /\btype\s*:\s*(?:(?:Sequelize|DataTypes)\.(\w+)(?:\(([^)]*)\))?|['"]([\w ]+)['"])/.exec(attrs) ?? /^\s*(?:Sequelize|DataTypes)\.(\w+)(?:\(([^)]*)\))?/.exec(attrs);
  if (!name || !ty) return;
  // Sequelize's DATE is a moment in time; its DATEONLY a day
  const raw = ty[1] ?? ty[3], type = sqlType(ty[1] === 'DATE' ? 'datetime' : raw, ty[1] ? ty[2] ?? '' : attrs) ?? raw.toUpperCase();
  const auto = /\b(?:autoIncrement|isGenerated)\s*:\s*true/.test(attrs) && !/generationStrategy\s*:\s*['"]uuid/.test(attrs);
  const values = /^enum$/i.test(raw) ? strs(ty[2] ?? /\b(?:values|enum)\s*:\s*\[([^\]]*)\]/.exec(attrs)?.[1] ?? '') : undefined;
  put(t, name, type + (auto ? ' IDENTITY' : ''), { pk: /\b(?:primaryKey|isPrimary)\s*:\s*true/.test(attrs), unique: /\b(?:unique|isUnique)\s*:\s*(?:true|['"])/.test(attrs), ref: /\breferences\s*:\s*\{[^}]*?\bmodel\s*:\s*(?:\{[^}]*?\btableName\s*:\s*)?['"]([\w.]+)['"]/.exec(attrs)?.[1], values });
}
/** Sequelize's queryInterface and TypeORM's queryRunner: createTable (TypeORM's `new Table({…})`), addColumn, removeColumn, renameColumn, dropTable, renameTable, unique indexes. Names keep their case (both quote them). */
function js(s: Schema, src: string) {
  const q = (n = '') => `"${n}"`, list = (x = '') => x.replace(/^\w+:\s*\[|\]$/g, '');
  for (const { m, args } of callsOf(src, /\.(createTable|addColumn|removeColumn|dropColumn|renameColumn|dropTable|renameTable|addIndex|createIndex|addConstraint|createForeignKey)\(/g)) {
    const items = topLevel(args), name = strs(items[0] ?? '')[0], obj = /new\s+Table\w*\(\s*\{/.exec(args), body = obj ? topLevel(inside(args, obj.index + obj[0].length - 1)) : [];
    const key = (k: string) => body.find((x) => x.startsWith(`${k}:`)) ?? '';
    switch (m[1]) {
      case 'createTable': {
        if (obj) {
          const t = s.create(q(strs(key('name'))[0]));
          for (const c of topLevel(list(key('columns')))) objColumn(t, kw(c, 'name'), c);
          for (const f of topLevel(list(key('foreignKeys')))) { const cols = strs(/columnNames\s*:\s*\[([^\]]*)\]/.exec(f)?.[1] ?? ''), p = kw(f, 'referencedTableName'); if (cols.length === 1 && p) refer(t, cols[0], p); }
          for (const u of [...topLevel(list(key('uniques'))), ...topLevel(list(key('indices'))).filter((x) => /isUnique\s*:\s*true/.test(x))]) unique(t, strs(/columnNames\s*:\s*\[([^\]]*)\]/.exec(u)?.[1] ?? ''));
        } else if (name) { const t = s.create(q(name)); for (const it of topLevel(inside(args, Math.max(args.indexOf('{'), 0)))) { const x = /^['"]?(\w+)['"]?\s*:\s*([\s\S]*)$/.exec(it); if (x) objColumn(t, x[1], x[2]); } }
        break;
      }
      case 'addColumn': { const c = obj ? body.join(', ') : items.slice(2).join(', '), n = obj ? kw(c, 'name') : strs(items[1] ?? '')[0]; s.add(q(name), (t) => objColumn(t, n, c)); break; }
      case 'removeColumn': case 'dropColumn': { const c = strs(items[1] ?? '')[0] ?? ''; s.change(q(name), (t) => dropColumn(t, c)); break; }
      case 'renameColumn': { const [a, b] = [strs(items[1] ?? '')[0], strs(items[2] ?? '')[0]]; s.change(q(name), (t) => renameColumn(t, a, b)); break; }
      case 'dropTable': s.drop(q(name)); break;
      case 'renameTable': s.rename(q(name), q(strs(items[1] ?? '')[0])); break;
      case 'addIndex': case 'createIndex': case 'addConstraint': if (/\b(?:unique|isUnique)\s*:\s*true|type\s*:\s*['"]unique/i.test(args)) { const cols = strs((/(?:fields|columnNames)\s*:\s*\[([^\]]*)\]/.exec(args) ?? /^\s*['"][^'"]*['"]\s*,\s*\[([^\]]*)\]/.exec(args))?.[1] ?? ''); s.add(q(name), (t) => unique(t, cols)); } break;
      case 'createForeignKey': { const cols = strs(/columnNames\s*:\s*\[([^\]]*)\]/.exec(args)?.[1] ?? ''), p = kw(args, 'referencedTableName'); if (cols.length === 1 && p) s.add(q(name), (t) => refer(t, cols[0], p)); break; }
    }
  }
}

type LbColumn = { name?: unknown; type?: unknown; autoIncrement?: unknown; constraints?: Record<string, unknown> };
type LbChange = Record<string, unknown> & { columns: LbColumn[]; sql?: string };
/** A Liquibase XML changelog's changes, as its YAML says them; never its rollback. */
function xmlChanges(src: string): Array<[string, LbChange]> {
  const attrs = (s = '') => Object.fromEntries([...s.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)].map((m) => [m[1], m[2]]));
  const body = src.replace(/<!--[\s\S]*?-->/g, '').replace(/<rollback\b[^>]*\/>|<rollback\b[\s\S]*?<\/rollback>/g, '');
  return [...body.matchAll(/<(createTable|addColumn|dropColumn|renameColumn|dropTable|renameTable|addPrimaryKey|addUniqueConstraint|addForeignKeyConstraint|sql)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g)].map((m) => [m[1], {
    ...attrs(m[2]),
    columns: [...(m[3] ?? '').matchAll(/<column\b([^>]*?)(?:\/>|>([\s\S]*?)<\/column>)/g)].map((c) => ({ ...attrs(c[1]), constraints: attrs(/<constraints\b([^>]*?)\/?>/.exec(c[2] ?? '')?.[1]) })),
    sql: m[1] === 'sql' ? (m[3] ?? '').replace(/<!\[CDATA\[|\]\]>/g, '') : undefined,
  }]);
}
function yamlChanges(src: string): Array<[string, LbChange]> {
  let doc: { databaseChangeLog?: Array<{ changeSet?: { changes?: Array<Record<string, unknown>> } }> } | null;
  try { doc = parseYaml(src) as typeof doc; } catch { return []; }
  return (Array.isArray(doc?.databaseChangeLog) ? doc.databaseChangeLog : []).flatMap((e) => (e?.changeSet?.changes ?? []).flatMap((ch) => Object.entries(ch ?? {}).map(([k, v]): [string, LbChange] => {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown> & { columns?: Array<{ column?: LbColumn }> };
    return [k, { ...o, columns: (o.columns ?? []).map((c) => c?.column ?? {}), sql: typeof v === 'string' ? v : typeof o.sql === 'string' ? o.sql : undefined }];
  })));
}
/** Liquibase's XML, YAML and JSON changelogs: createTable, addColumn, dropColumn, renameColumn, dropTable, renameTable, keys, and their SQL. */
function liquibase(s: Schema, src: string, path: string) {
  const yes = (v: unknown) => v === true || v === 'true';
  const col = (t: DdlTable, c: LbColumn) => {
    const k = c.constraints ?? {}, ref = String(k.referencedTableName ?? '') || /^([\w.]+)\s*\(/.exec(String(k.references ?? ''))?.[1];
    if (c.name) put(t, String(c.name), sqlNorm(String(c.type ?? 'text').replace(/^java\.sql\.Types\./, '')) + (yes(c.autoIncrement) ? ' IDENTITY' : ''), { pk: yes(k.primaryKey), unique: yes(k.unique), ref });
  };
  for (const [kind, c] of /\.xml$/i.test(path) ? xmlChanges(src) : yamlChanges(src)) {
    const at = (k = 'tableName', sc = 'schemaName') => (c[sc] ? `${String(c[sc])}.${String(c[k])}` : String(c[k] ?? ''));
    const cols = (k: string) => colsOf(String(c[k] ?? ''));
    switch (kind) {
      case 'createTable': { const t = s.create(at()); c.columns.forEach((x) => col(t, x)); break; }
      case 'addColumn': s.add(at(), (t) => c.columns.forEach((x) => col(t, x))); break;
      case 'dropColumn': { const names = c.columnName ? [String(c.columnName)] : c.columns.map((x) => String(x.name ?? '')); s.change(at(), (t) => names.forEach((n) => dropColumn(t, n))); break; }
      case 'renameColumn': s.change(at(), (t) => renameColumn(t, String(c.oldColumnName ?? ''), String(c.newColumnName ?? ''))); break;
      case 'dropTable': s.drop(at()); break;
      case 'renameTable': s.rename(at('oldTableName'), at('newTableName')); break;
      case 'addPrimaryKey': { const k = cols('columnNames'); s.add(at(), (t) => primary(t, k)); break; }
      case 'addUniqueConstraint': { const k = cols('columnNames'); s.add(at(), (t) => unique(t, k)); break; }
      case 'addForeignKeyConstraint': { const k = cols('baseColumnNames'), p = at('referencedTableName', 'referencedTableSchemaName'); if (k.length === 1) s.add(at('baseTableName', 'baseTableSchemaName'), (t) => refer(t, k[0], p)); break; }
      case 'sql': sql(s, c.sql ?? ''); break;
    }
  }
}

// ---------- the files, in the order they play ----------

/** Where a migration's way back begins (`def down`, `function down`, `Down(…)`, `downgrade()`): what it undoes is not the schema. */
const DOWN = /^[ \t]*(?:(?:public|protected|private|override|static|async|export|void|def|function)\s+)*(?:exports\.|self\.)?(?:down|downgrade|Down)\b(?=\s*(?:[(=:]|$))/m;
const SQL_DOWN = /^\s*--\s*(?:\+goose\s+down|migrate:down)\b/im;
/** A migration's undo (Flyway's U<n>__, golang-migrate's .down.sql, Diesel's down.sql): not the schema. */
const UNDO = /(?:^|\/)(?:U\d[^/]*__[^/]*|[^/]*[._-]down|down)\.sql$/i;
const RAILS_SCHEMA = /(?:^|\/)db\/schema\.rb$/;
const SKIP = /^(?:node_modules|target|build|dist|out|bin|obj|vendor|coverage|venv|site-packages|__pycache__|\..+)$/;
const READ: Partial<Record<MigrationTool, (s: Schema, src: string, path: string) => void>> = { rails, laravel: builder, knex: builder, django, alembic, 'ef-core': efCore, sequelize: js, typeorm: js, liquibase };
type File = { path: string; src: string; tool?: MigrationTool };

/** Every .sql file of a checkout, its ORMs' migrations and Rails' schema.rb, with their text. */
function files(root: string): File[] {
  const out: File[] = [];
  const walk = (rel: string, depth: number) => {
    if (depth > 12) return;
    for (const n of readdirSync(join(root, rel))) {
      if (SKIP.test(n)) continue;
      const p = rel ? `${rel}/${n}` : n, st = statSync(join(root, p));
      if (st.isDirectory()) walk(p, depth + 1);
      else if ((/\.sql$/i.test(n) || MIGRATION_PATH.test(p) || RAILS_SCHEMA.test(p)) && !UNDO.test(p) && st.size < 2_000_000) out.push({ path: p, src: readFileSync(join(root, p), 'utf8') });
    }
  };
  walk('', 0);
  return out;
}
/** The plain scripts first, by name (V2 before V10); then each history's migrations in the order its tool plays them. */
function ordered(fs: File[]): File[] {
  const byPath = new Map(fs.map((f) => [f.path, f])), scripts: File[] = [], ms: DbMigration[] = [];
  for (const f of fs) {
    const m = detectMigration(f.path, f.src)[0];
    if (m?.kind === 'migration') {
      // Rails' schema.rb is what its migrations leave: they are read only without it
      if (m.tool === 'rails' && byPath.has(f.path.replace(/db\/migrate\/[^/]+$/, 'db/schema.rb'))) continue;
      const { kind: _, ...rest } = m;
      ms.push({ ...rest, file: f.path, group: groupOf(m.tool, f.path) });
    } else if (/\.sql$/i.test(f.path) || RAILS_SCHEMA.test(f.path)) scripts.push(f);
  }
  return [...scripts.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true })), ...inOrder(ms).map((m) => ({ ...byPath.get(m.file)!, tool: m.tool }))];
}
function play(s: Schema, f: File) {
  s.file(!!f.tool || RAILS_SCHEMA.test(f.path));
  if (/\.sql$/i.test(f.path)) { const i = f.src.search(SQL_DOWN); sql(s, i < 0 ? f.src : f.src.slice(0, i)); return; }
  // ponytail: a way back written before the way up (rare) is cut with it
  const i = f.src.search(DOWN), up = i < 0 ? f.src : f.src.slice(0, i);
  (f.tool ? READ[f.tool] : rails)?.(s, up, f.path);
  sql(s, embedded(up));
}

/**
 * Every table the checkouts' DDL makes, as it stands once all of it played: the columns and the foreign keys the
 * extraction does not keep. Tables are keyed as the map names them (`schema.name`, lowercased).
 */
export function readDdl(ws: Workspace): Map<string, DdlTable> {
  const s = new Schema();
  for (const root of Object.values(ws.checkouts ?? {})) {
    try { if (root && existsSync(root)) for (const f of ordered(files(root))) play(s, f); } catch { /* an unreadable folder has no DDL */ }
  }
  return s.done();
}
