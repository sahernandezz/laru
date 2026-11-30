/**
 * Synthetic test data: INSERT statements for a store's tables (or one table and those it references), from the DDL
 * Laru reads in the repos (SQL and the ORMs' migrations) and, for a table no DDL has, the ER diagram of its data model.
 * Each value comes from its column's type and name (an email, a person's name, a phone, a date, an amount), the same
 * for the same seed, parents before the rows that point at them, keys and unique columns never repeated. Made up,
 * never copied: emails at example.test, phones in the 555-01xx range kept for fiction. A scenario plays it as its data
 * (`<slug>.<store>.sql` beside its scenario.md).
 */
import { createHash } from 'node:crypto';
import { fromMermaid, type DiagramNode } from '@laru/diagrams';
import type { Graph } from './graph.ts';
import type { Row } from './knowledge/piece.ts';
import { readDdl, sqlType, type DdlTable } from './knowledge/ddl.ts';
import type { Knowledge } from './knowledge/store.ts';
import { WorkspaceError, type Workspace } from './workspace.ts';

export type Dialect = 'postgres' | 'mysql' | 'mssql' | 'oracle';
export const DIALECTS: Dialect[] = ['postgres', 'mysql', 'mssql', 'oracle'];

const FIRST = ['Ana', 'Luis', 'Marta', 'Pablo', 'Sofía', 'Diego', 'Lucía', 'Javier', 'Elena', 'Hugo', 'Carmen', 'Mateo'];
const LAST = ['García', 'López', 'Martín', 'Sánchez', 'Pérez', 'Gómez', 'Ruiz', 'Díaz', 'Moreno', 'Navarro', 'Romero', 'Torres'];
const CITIES = ['Springfield', 'Riverton', 'Lakeside', 'Hillview', 'Brookfield', 'Fairhaven'];
const PERSON = /user|customer|client|person|people|employee|member|author|contact|patient|student|usuario|persona|empleado|socio/i;

type Value = null | boolean | number | string | { sql: string };
interface Col { name: string; type: string; kind?: 'bool' | 'uuid' | 'timestamp' | 'date' | 'time' | 'int' | 'decimal' | 'text' | 'json' | 'array' }

/** What a column holds, from its type; none for one Laru cannot fill (a binary, a type of the database's own). */
function kindOf(type: string): Col['kind'] {
  const t = type.toUpperCase();
  if (/\[\d*\]$/.test(t)) return 'array';
  // Oracle's NUMBER(1) and MySQL's TINYINT(1) are its booleans
  if (/BOOL|^BIT\b|^(?:NUMBER|TINYINT)\s*\(\s*1\s*\)$/.test(t)) return 'bool';
  if (/UUID|UNIQUEIDENTIFIER/.test(t)) return 'uuid';
  if (/TIMESTAMP|DATETIME/.test(t)) return 'timestamp';
  if (/^DATE\b/.test(t)) return 'date';
  if (/^TIME\b/.test(t)) return 'time';
  if (/SERIAL|^(?:BIG|SMALL|TINY|MEDIUM)?INT(?:EGER|[248])?\b|^NUMBER\s*(\(\s*\d+\s*\))?(?:\s|$)/.test(t)) return 'int';
  if (/NUMERIC|DECIMAL|MONEY|REAL|FLOAT|DOUBLE|NUMBER/.test(t)) return 'decimal';
  if (/CHAR|TEXT|CLOB|STRING/.test(t)) return 'text';
  if (/JSON/.test(t)) return 'json';
  return undefined;
}
const colOf = (c: string): Col & { pk: boolean } => { const m = /^(\S+) (.*?)( PK| FK)?$/.exec(c)!; return { name: m[1], type: m[2], kind: kindOf(m[2]), pk: m[3] === ' PK' }; };
const ascii = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const bare = (t: string) => t.slice(t.lastIndexOf('.') + 1);
const title = (t: string) => bare(t).replace(/_/g, ' ').replace(/s$/, '').replace(/^./, (c) => c.toUpperCase());
const lenOf = (type: string) => Number(/\((\d+)\)/.exec(type)?.[1] ?? 0);
/** The largest whole number a small type holds: NUMBER(2) 99, TINYINT 127; none for the others. */
const topOf = (type: string) => { const p = /^(?:NUMBER|NUMERIC|DECIMAL)\s*\(\s*(\d+)\s*(?:,\s*0\s*)?\)/i.exec(type)?.[1]; return p ? 10 ** Number(p) - 1 : /^TINYINT/i.test(type) ? 127 : /^SMALLINT/i.test(type) ? 32767 : 0; };
/** A value cut to its column; when the column holds no repeats, its row's number kept at its end (base 36, three places at most). */
function fitTo(s: string, len: number, i: number, unique: boolean): string {
  if (!len || s.length <= len) return s;
  if (!unique) return s.slice(0, len);
  const w = Math.min(len, 3);
  return s.slice(0, len - w) + (i + 1).toString(36).padStart(w, '0').slice(-w);
}

/** A number in [0, 1) for these parts: the same parts, the same number, whatever was drawn before. */
const draw = (...parts: Array<string | number>) => createHash('sha1').update(parts.join('\0')).digest().readUIntBE(0, 6) / 2 ** 48;

/** A column's value for row i, by its name first and then by its type; a row's person is one, in its name and its email. */
function valueOf(table: string, t: DdlTable, c: Col, i: number, r: (k: string) => number, { first, last }: { first: string; last: string }, unique: boolean): Value {
  const n = c.name.toLowerCase(), len = lenOf(c.type);
  const fit = (s: string) => fitTo(s, len, i, unique);
  const allowed = t.values?.[c.name];
  if (allowed?.length) return allowed[Math.floor(r('v') * allowed.length)];
  const day = (from: number, span: number) => new Date(Date.UTC(from, 0, 1) + Math.floor(r('d') * span) * 86400_000);
  switch (c.kind) {
    case 'bool': return r('b') < 0.5;
    case 'uuid': { const h = createHash('sha1').update(`${table}\0${c.name}\0${i}\0${r('u')}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; }
    case 'date': return (/birth|born|nacimiento/.test(n) ? day(1960, 45 * 365) : day(2025, 365)).toISOString().slice(0, 10);
    case 'timestamp': return new Date(day(2025, 365).getTime() + Math.floor(r('s') * 86400) * 1000).toISOString().slice(0, 19).replace('T', ' ');
    case 'time': return `${pad(8 + Math.floor(r('h') * 10))}:${pad(Math.floor(r('m') * 60))}:00`;
    case 'json': return '{}';
    case 'array': return '{}';
    case 'int': {
      const top = topOf(c.type), cap = (v: number) => (top ? Math.min(v, top) : v);
      if (/qty|quantity|count|units|stock|cantidad/.test(n)) return cap(1 + Math.floor(r('i') * 10));
      if (/(^|_)(age|edad)$/.test(n)) return cap(18 + Math.floor(r('i') * 70));
      if (/year|anio|año/.test(n)) return cap(2020 + Math.floor(r('i') * 7));
      return cap(1 + Math.floor(r('i') * 100));
    }
    case 'decimal': {
      // NUMERIC(p) has no decimals; a type with no size, two
      const size = /\((\d+)\s*(?:,\s*(\d+))?\)/.exec(c.type), [p, s] = size ? [Number(size[1]), Number(size[2] ?? 0)] : [12, 2];
      const max = Math.min(/amount|total|price|cost|balance|fee|salary|importe|precio|monto|pago/.test(n) ? 1000 : 100, 10 ** (p - s) - 1);
      return { sql: (1 + r('a') * (max - 1)).toFixed(s) };
    }
    case 'text': {
      if (/e?mail/.test(n)) return fit(`${ascii(first)}.${ascii(last)}.${i + 1}@example.test`);
      if (/^(first_?name|given_?name|nombre)$/.test(n)) return fit(PERSON.test(table) || n !== 'nombre' ? first : `${title(table)} ${i + 1}`);
      if (/^(last_?name|surname|family_?name|apellidos?)$/.test(n)) return fit(last);
      if (/(^|_)(full_?|display_?)?name$|^nombre_completo$/.test(n)) return fit(PERSON.test(table) ? `${first} ${last}` : `${title(table)} ${i + 1}`);
      // past the hundred numbers of the fictional range, an extension tells them apart
      if (/phone|mobile|(^|_)tel|telefono|celular|movil/.test(n)) return fit(`+1-555-01${pad(i % 100)}${i >= 100 ? ` x${Math.floor(i / 100)}` : ''}`);
      if (/(^|_)(url|website|web|link)$/.test(n)) return fit(`https://example.test/${bare(table)}/${i + 1}`);
      if (/city|ciudad/.test(n)) return fit(CITIES[Math.floor(r('c') * CITIES.length)]);
      if (/country|pais/.test(n)) return len && len <= 3 ? ['ES', 'PT', 'FR', 'IT'][Math.floor(r('c') * 4)] : ['Spain', 'Portugal', 'France', 'Italy'][Math.floor(r('c') * 4)];
      if (/zip|postal|postcode/.test(n)) return fit(String(10000 + Math.floor(r('z') * 89999)));
      if (/address|street|direccion|calle/.test(n)) return fit(`Calle Ejemplo ${1 + Math.floor(r('n') * 200)}`);
      if (/currency|moneda/.test(n)) return 'EUR';
      if (/^(status|state|estado)$/.test(n)) return fit('active');
      return fit(`${c.name} ${i + 1}`);
    }
    case undefined: return null;
  }
}

/** A table as the DDL keys it: exactly, else by its name alone when one of the two has no schema (one in `from`'s schema first). */
function keyIn(ddl: Map<string, DdlTable>, t: string, from?: string): string | undefined {
  const l = t.toLowerCase();
  if (ddl.has(l)) return l;
  const own = from?.includes('.') && !l.includes('.') ? `${from.slice(0, from.lastIndexOf('.'))}.${l}` : undefined;
  if (own && ddl.has(own)) return own;
  return [...ddl.keys()].find((x) => (!x.includes('.') || !l.includes('.')) && bare(x) === bare(l));
}
/** The DDL with each reference at the key of the table it points at: `REFERENCES orders` from billing.lines is billing.orders. */
const resolved = (ddl: Map<string, DdlTable>) => new Map([...ddl].map(([k, t]) => [k, { ...t, refs: t.refs.map((r) => ({ ...r, table: keyIn(ddl, r.table, k) ?? r.table })) }]));

/** The order to fill the tables in: each after the tables it references (a cycle is cut where it closes: that key stays empty). */
function fkOrder(names: string[], ddl: Map<string, DdlTable>): string[] {
  const out: string[] = [], left = [...names].sort();
  while (left.length) {
    const i = left.findIndex((n) => (ddl.get(n)?.refs ?? []).every((r) => r.table === n || !left.includes(r.table)));
    out.push(...left.splice(Math.max(i, 0), 1));
  }
  return out;
}

/** A name as its database wants it written: quoted when it was (its case is its own), folded as the database folds it. */
function ident(name: string, t: DdlTable, d: Dialect): string {
  const q = (p: string) => (d === 'mysql' ? `\`${p}\`` : d === 'mssql' ? `[${p}]` : d === 'postgres' ? `"${t.quoted ? p : p.toLowerCase()}"` : t.quoted ? `"${p}"` : p);
  return name.split('.').map(q).join('.');
}
function lit(v: Value, kind: Col['kind'], d: Dialect): string {
  if (v === null) return 'NULL';
  if (typeof v === 'boolean') return d === 'postgres' || d === 'mysql' ? String(v).toUpperCase() : v ? '1' : '0';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') return v.sql;
  const s = `'${v.replace(/'/g, "''")}'`;
  return d === 'oracle' && kind === 'date' ? `DATE ${s}` : d === 'oracle' && kind === 'timestamp' ? `TIMESTAMP ${s}` : s;
}

/**
 * The INSERT statements for the tables (keys as readDdl gives them), parents first. Keys count from 1001, clear of the
 * rows a migration inserts (from 1 when the key's type is too small for that); a serial or identity key is written as
 * is and its sequence moved past it after (Postgres), or let in with IDENTITY_INSERT (SQL Server). A row that cannot be
 * made without repeating a key is left out, and the head says which tables came out short.
 */
export function synthSql(source: Map<string, DdlTable>, names: string[], o: { rows: number; seed: string; dialect: Dialect; head?: string[] }): string {
  const ddl = resolved(source), order = fkOrder(names, ddl), made = new Map<string, Array<Record<string, Value>>>();
  const keyOf = (t: DdlTable) => (t.columns.map(colOf).find((c) => c.pk) ?? t.columns.map(colOf)[0])?.name;
  const skipped: string[] = [], short: string[] = [], out: string[] = [];
  for (const name of order) {
    const t = ddl.get(name)!, cols = t.columns.map(colOf), d = o.dialect;
    const fill = cols.filter((c) => c.kind || t.values?.[c.name] || t.refs.some((r) => r.column === c.name));
    skipped.push(...cols.filter((c) => !fill.includes(c)).map((c) => `${name}.${c.name} (${c.type})`), ...(t.unread ?? []).map((c) => `${name}.${c} (not read)`));
    const pks = cols.filter((c) => c.pk), rows: Array<Record<string, Value>> = [];
    // the keys it fills, by its columns' own names (a key written `(Id)` is the column `id`); one with a column left to its default is the database's to keep
    const named = (c: string) => fill.find((f) => f.name.toLowerCase() === c.toLowerCase())?.name;
    const sets = (t.unique ?? []).filter((u) => u.every(named)).map((u) => u.map((c) => named(c)!));
    const seen = sets.map(() => new Set<string>()), uniq = new Set(sets.flat());
    // a whole-number key from 1001, or from 1 when its type ends before that (NUMBER(3), TINYINT)
    const top = pks.length === 1 ? topOf(pks[0].type) : 0, from = top && top < 1000 + o.rows ? 1 : 1001;
    for (let i = 0; i < o.rows && !(top && from + i > top); i++) {
      for (let attempt = 0; attempt < 20; attempt++) {
        const r = (k: string) => draw(o.seed, name, i, attempt, k);
        const who = { first: FIRST[Math.floor(r('first') * FIRST.length)], last: LAST[Math.floor(r('last') * LAST.length)] };
        const row: Record<string, Value> = {};
        for (const c of fill) {
          const ref = t.refs.find((x) => x.column === c.name);
          if (ref) {
            // a self reference points at a row made before it; a parent outside what is made, or past a cycle, at none
            // each try moves one parent on from where the row's draw landed, so a key made of references finds a free pair
            const parents = ref.table === name ? rows : made.get(ref.table), key = keyOf(ddl.get(ref.table) ?? t);
            row[c.name] = parents?.length && key ? parents[(Math.floor(draw(o.seed, name, i, 'ref', c.name) * parents.length) + attempt) % parents.length][key] : null;
          } else if (pks.length === 1 && c.pk && !t.values?.[c.name]) row[c.name] = c.kind === 'int' || c.kind === 'decimal' ? from + i : c.kind === 'text' ? fitTo(`${bare(name)}-${i + 1}`, lenOf(c.type), i, true) : valueOf(name, t, c, i, (k) => r(`${c.name}\0${k}`), who, true);
          else row[c.name] = valueOf(name, t, c, i, (k) => r(`${c.name}\0${k}`), who, uniq.has(c.name));
        }
        const keys = sets.map((u) => JSON.stringify(u.map((c) => row[c])));
        if (keys.some((k, j) => seen[j].has(k))) continue;
        keys.forEach((k, j) => seen[j].add(k));
        rows.push(row);
        break;
      }
    }
    made.set(name, rows);
    if (rows.length < o.rows) short.push(`${name} (${rows.length})`);
    if (!rows.length) continue;
    const table = ident(t.quoted ?? name, t, d), list = fill.map((c) => ident(c.name, t, d)).join(', ');
    const identity = fill.filter((c) => /SERIAL|IDENTITY|AUTO_?INCREMENT/i.test(c.type));
    const always = d === 'postgres' && identity.some((c) => /GENERATED\s+ALWAYS/i.test(c.type)) ? ' OVERRIDING SYSTEM VALUE' : '';
    out.push('', `-- ${name}: ${rows.length} row${rows.length === 1 ? '' : 's'}`);
    if (d === 'mssql' && identity.length) out.push(`SET IDENTITY_INSERT ${table} ON;`);
    for (const row of rows) out.push(`INSERT INTO ${table} (${list})${always} VALUES (${fill.map((c) => lit(row[c.name], c.kind, d)).join(', ')});`);
    if (d === 'mssql' && identity.length) out.push(`SET IDENTITY_INSERT ${table} OFF;`);
    // ponytail: only Postgres' sequences are moved; Oracle's identity columns keep theirs
    if (d === 'postgres') for (const c of identity) out.push(`SELECT setval(pg_get_serial_sequence('${table.replace(/'/g, "''")}', '${t.quoted ? c.name : c.name.toLowerCase()}'), (SELECT max(${ident(c.name, t, d)}) FROM ${table}));`);
  }
  return [
    ...(o.head ?? []),
    `-- ${o.rows} row${o.rows === 1 ? '' : 's'} a table, seed ${o.seed}, for ${o.dialect}: made up by Laru, never real data. In foreign key order: ${order.join(', ')}.`,
    ...(skipped.length ? [`-- Left to their default: ${skipped.join(', ')}.`] : []),
    ...(short.length ? [`-- Fewer rows than asked, a key or unique column ran out of values: ${short.join(', ')}.`] : []),
    ...out, '',
  ].join('\n');
}

/** What the store says it speaks: its image, else its name. */
export const dialectOf = (...said: unknown[]): Dialect => { const i = said.map((x) => String(x ?? '')).join(' ').toLowerCase(); return /mssql|sqlserver/.test(i) ? 'mssql' : /mysql|maria/.test(i) ? 'mysql' : /oracle/.test(i) ? 'oracle' : 'postgres'; };

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/**
 * The tables the data models' ER diagrams draw (`string email UK`, `int customer_id FK`), keyed by the table their
 * entities say: for a table no DDL has. A foreign key points at the entity it is related to whose name it carries.
 */
function erTables(k: Pick<Knowledge, 'pieces'>): Map<string, DdlTable> {
  const out = new Map<string, DdlTable>();
  for (const p of k.pieces.filter((x) => x.type === 'data-model')) {
    const code = /```mermaid\s*([\s\S]*?)```/.exec(String(p.fields.er ?? ''))?.[1];
    const er = code && /^\s*erDiagram\b/m.test(code) ? fromMermaid(code, 'data-model')?.model : undefined;
    if (!er) continue;
    const rows = (p.fields.entities ?? []) as Row[];
    const tableOf = (n: DiagramNode) => (rows.find((r) => [r.entity, r.table && bare(r.table)].some((x) => x && squash(x) === squash(n.name)))?.table ?? n.name).toLowerCase();
    for (const n of er.nodes) {
      const t: DdlTable = { columns: [], refs: [], unique: [] };
      const near = er.edges.flatMap((e) => (e.from === n.id ? [e.to] : e.to === n.id ? [e.from] : [])).map((id) => er.nodes.find((x) => x.id === id)!).filter(Boolean);
      for (const a of n.attributes ?? []) {
        const m = /^([A-Za-z_][\w-]*)(?:\(([^)]*)\))?(?:\[\])?\s+(\w+)(?:\s+((?:PK|FK|UK)(?:\s*,\s*(?:PK|FK|UK))*))?/.exec(a);
        if (!m) continue;
        const keys = m[4] ?? '', stem = squash(m[3].replace(/_?id$/i, ''));
        const parent = keys.includes('FK') ? near.find((x) => squash(x.name) === stem || squash(bare(tableOf(x))).replace(/s$/, '') === stem) : undefined;
        const type = sqlType(m[1], m[2] ?? '') ?? m[1].toUpperCase();
        t.columns.push(`${m[3]} ${type}${keys.includes('PK') ? ' PK' : parent ? ' FK' : ''}`);
        if (parent) t.refs.push({ column: m[3], table: tableOf(parent) });
        if (/PK|UK/.test(keys)) t.unique!.push([m[3]]);
      }
      if (t.columns.length) out.set(tableOf(n), t);
    }
  }
  return out;
}

/**
 * Synthetic data for `ds:x` (the tables the map puts in it and those its data models name) or for one table
 * (`schema.table`), with the tables they reference. `store`: the datastore it goes to, for its file's name; `dialect`:
 * the SQL it is written in, when the store's image does not say it.
 */
export function synthesize(ws: Workspace, g: Graph | null, k: Pick<Knowledge, 'pieces' | 'byId'>, target: string, o: { rows?: number; seed?: string; dialect?: string } = {}): { sql: string; store?: string; tables: string[]; missing: string[] } {
  const rows = o.rows ?? 10, seed = o.seed ?? '1';
  if (!Number.isInteger(rows) || rows < 1 || rows > 10_000) throw new WorkspaceError(`--rows is a whole number from 1 to 10000, not ${o.rows}`);
  if (o.dialect !== undefined && !DIALECTS.includes(o.dialect as Dialect)) throw new WorkspaceError(`--dialect is one of ${DIALECTS.join(', ')}, not ${o.dialect}`);
  const read = readDdl(ws);
  // a table no DDL has, from its data model's ER diagram
  for (const [name, t] of erTables(k)) if (!keyIn(read, name)) read.set(name, t);
  const ddl = resolved(read), find = (t: string) => keyIn(ddl, t);
  let wanted: string[], store: string | undefined, said: unknown[];
  if (target.startsWith('ds:')) {
    const node = g?.nodes.get(target);
    if (!node && !k.byId.has(target)) throw new WorkspaceError(`${target} is neither in the map nor in the documentation`);
    const models = k.pieces.filter((p) => p.type === 'data-model' && p.parent === target).flatMap((p) => ((p.fields.entities ?? []) as Row[]).flatMap((e) => (e.table ? [e.table] : [])));
    wanted = [...new Set([...(g?.outOf(target) ?? []).filter((f) => f.p === 'contains' && g!.nodes.get(f.o)?.type === 'table').map((f) => g!.nodes.get(f.o)!.name), ...models])];
    store = node?.name ?? target.slice(3);
    said = [node?.attrs?.image, store];
    if (!wanted.length) throw new WorkspaceError(`${target} holds no table Laru knows: the map finds none in it and no data model under it names one`);
  } else {
    wanted = [target.replace(/^tbl:/, '')];
    const ds = [wanted[0], wanted[0].toLowerCase()].flatMap((t) => g?.inOf(`tbl:${t}`) ?? []).map((f) => g!.nodes.get(f.s)).find((n) => n?.type === 'datastore');
    store = ds?.name;
    said = [ds?.attrs?.image, ds?.name];
  }
  const found = wanted.map((t) => [t, find(t)] as const);
  const missing = found.filter(([, f]) => !f).map(([t]) => t);
  const names = new Set(found.flatMap(([, f]) => (f ? [f] : [])));
  if (!names.size) throw new WorkspaceError(`no CREATE TABLE in the repos for ${missing.join(', ')}: Laru makes data from the DDL it reads (SQL files and migrations, the ORMs' migrations, Rails' db/schema.rb) or from a data model's erDiagram`);
  // the tables they reference come too: a row cannot point at a parent that is not there
  for (const n of names) for (const r of ddl.get(n)!.refs) if (ddl.has(r.table)) names.add(r.table);
  const dialect = (o.dialect as Dialect | undefined) ?? dialectOf(...said);
  const head = [`-- Synthetic data for ${target}${store ? `, store ${store}` : ''}. Save it as <slug>.${store ?? '<store>'}.sql beside a scenario.md: provisioning plays it.`, ...(missing.length ? [`-- No CREATE TABLE read for: ${missing.join(', ')}.`] : [])];
  return { sql: synthSql(ddl, [...names], { rows, seed, dialect, head }), store, tables: fkOrder([...names], ddl), missing };
}
