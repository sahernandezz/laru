/**
 * Synthetic test data: INSERT statements for a store's tables (or one table and those it references), from the DDL
 * Laru reads in the repos and the tables its data models name. Each value comes from its column's type and name (an
 * email, a person's name, a phone, a date, an amount), the same for the same seed, parents before the rows that point
 * at them, keys and unique columns never repeated. Made up, never copied: emails at example.test, phones in the
 * 555-01xx range kept for fiction. A scenario plays it as its data (`<slug>.<store>.sql` beside its scenario.md).
 */
import { createHash } from 'node:crypto';
import type { Graph } from './graph.ts';
import type { Row } from './knowledge/piece.ts';
import { readDdl, type DdlTable } from './knowledge/derive.ts';
import type { Knowledge } from './knowledge/store.ts';
import { WorkspaceError, type Workspace } from './workspace.ts';

export type Dialect = 'postgres' | 'mysql' | 'mssql' | 'oracle';

const FIRST = ['Ana', 'Luis', 'Marta', 'Pablo', 'Sofía', 'Diego', 'Lucía', 'Javier', 'Elena', 'Hugo', 'Carmen', 'Mateo'];
const LAST = ['García', 'López', 'Martín', 'Sánchez', 'Pérez', 'Gómez', 'Ruiz', 'Díaz', 'Moreno', 'Navarro', 'Romero', 'Torres'];
const CITIES = ['Springfield', 'Riverton', 'Lakeside', 'Hillview', 'Brookfield', 'Fairhaven'];
const PERSON = /user|customer|client|person|people|employee|member|author|contact|patient|student|usuario|persona|empleado|socio/i;

type Value = null | boolean | number | string | { sql: string };
interface Col { name: string; type: string; kind?: 'bool' | 'uuid' | 'timestamp' | 'date' | 'time' | 'int' | 'decimal' | 'text' | 'json' }

/** What a column holds, from its type; none for one Laru cannot fill (a binary, a type of the database's own). */
function kindOf(type: string): Col['kind'] {
  const t = type.toUpperCase();
  if (/BOOL|^BIT\b/.test(t)) return 'bool';
  if (/UUID|UNIQUEIDENTIFIER/.test(t)) return 'uuid';
  if (/TIMESTAMP|DATETIME/.test(t)) return 'timestamp';
  if (/^DATE\b/.test(t)) return 'date';
  if (/^TIME\b/.test(t)) return 'time';
  if (/SERIAL|INT\b|INTEGER|^NUMBER\s*(\(\s*\d+\s*\))?$/.test(t) || /^\w*INT\b/.test(t)) return 'int';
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

/** A number in [0, 1) for these parts: the same parts, the same number, whatever was drawn before. */
const draw = (...parts: Array<string | number>) => createHash('sha1').update(parts.join('\0')).digest().readUIntBE(0, 6) / 2 ** 48;

/** A column's value for row i, by its name first and then by its type; a row's person is one, in its name and its email. */
function valueOf(table: string, t: DdlTable, c: Col, i: number, r: (k: string) => number, { first, last }: { first: string; last: string }): Value {
  const n = c.name.toLowerCase(), len = Number(/\((\d+)\)/.exec(c.type)?.[1] ?? 0);
  const fit = (s: string) => (len ? s.slice(0, len) : s);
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
    case 'int': {
      if (/qty|quantity|count|units|stock|cantidad/.test(n)) return 1 + Math.floor(r('i') * 10);
      if (/(^|_)(age|edad)$/.test(n)) return 18 + Math.floor(r('i') * 70);
      if (/year|anio|año/.test(n)) return 2020 + Math.floor(r('i') * 7);
      return 1 + Math.floor(r('i') * 100);
    }
    case 'decimal': {
      const [p, s] = (/\((\d+)\s*,\s*(\d+)\)/.exec(c.type)?.slice(1).map(Number) ?? [12, 2]);
      const max = Math.min(/amount|total|price|cost|balance|fee|salary|importe|precio|monto|pago/.test(n) ? 1000 : 100, 10 ** (p - s));
      return { sql: (1 + r('a') * (max - 1)).toFixed(s) };
    }
    case 'text': {
      if (/e?mail/.test(n)) return fit(`${ascii(first)}.${ascii(last)}.${i + 1}@example.test`);
      if (/^(first_?name|given_?name|nombre)$/.test(n)) return fit(PERSON.test(table) || n !== 'nombre' ? first : `${title(table)} ${i + 1}`);
      if (/^(last_?name|surname|family_?name|apellidos?)$/.test(n)) return fit(last);
      if (/(^|_)(full_?|display_?)?name$|^nombre_completo$/.test(n)) return fit(PERSON.test(table) ? `${first} ${last}` : `${title(table)} ${i + 1}`);
      if (/phone|mobile|(^|_)tel|telefono|celular|movil/.test(n)) return fit(`+1-555-01${pad(i % 100)}`);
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
 * rows a migration inserts; a serial or identity key is written as is and its sequence moved past it after (Postgres),
 * or let in with IDENTITY_INSERT (SQL Server). A row that cannot be made without repeating a key is left out.
 */
export function synthSql(ddl: Map<string, DdlTable>, names: string[], o: { rows: number; seed: string; dialect: Dialect; head?: string[] }): string {
  const order = fkOrder(names, ddl), made = new Map<string, Array<Record<string, Value>>>();
  const keyOf = (t: DdlTable) => (t.columns.map(colOf).find((c) => c.pk) ?? t.columns.map(colOf)[0])?.name;
  const skipped: string[] = [], out: string[] = [];
  for (const name of order) {
    const t = ddl.get(name)!, cols = t.columns.map(colOf), d = o.dialect;
    const fill = cols.filter((c) => c.kind || t.refs.some((r) => r.column === c.name));
    skipped.push(...cols.filter((c) => !fill.includes(c)).map((c) => `${name}.${c.name} (${c.type})`));
    const pks = cols.filter((c) => c.pk), rows: Array<Record<string, Value>> = [];
    // the keys it fills, by its columns' own names (a key written `(Id)` is the column `id`); one with a column left to its default is the database's to keep
    const named = (c: string) => fill.find((f) => f.name.toLowerCase() === c.toLowerCase())?.name;
    const sets = (t.unique ?? []).filter((u) => u.every(named)).map((u) => u.map((c) => named(c)!));
    const seen = sets.map(() => new Set<string>());
    for (let i = 0; i < o.rows; i++) {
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
          } else if (pks.length === 1 && c.pk) row[c.name] = c.kind === 'int' || c.kind === 'decimal' ? 1001 + i : c.kind === 'text' ? `${bare(name)}-${i + 1}` : valueOf(name, t, c, i, (k) => r(`${c.name}\0${k}`), who);
          else row[c.name] = valueOf(name, t, c, i, (k) => r(`${c.name}\0${k}`), who);
        }
        const keys = sets.map((u) => JSON.stringify(u.map((c) => row[c])));
        if (keys.some((k, j) => seen[j].has(k))) continue;
        keys.forEach((k, j) => seen[j].add(k));
        rows.push(row);
        break;
      }
    }
    made.set(name, rows);
    if (!rows.length) continue;
    const table = ident(t.quoted ?? name, t, d), list = fill.map((c) => ident(c.name, t, d)).join(', ');
    const identity = fill.filter((c) => /SERIAL|IDENTITY|AUTO_INCREMENT/i.test(c.type));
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
    `-- ${o.rows} row${o.rows === 1 ? '' : 's'} a table, seed ${o.seed}: made up by Laru, never real data. In foreign key order: ${order.join(', ')}.`,
    ...(skipped.length ? [`-- Left to their default: ${skipped.join(', ')}.`] : []),
    ...out, '',
  ].join('\n');
}

/** What the store's image says it speaks. */
export const dialectOf = (image: unknown): Dialect => { const i = String(image ?? '').toLowerCase(); return /mssql|sqlserver/.test(i) ? 'mssql' : /mysql|maria/.test(i) ? 'mysql' : /oracle/.test(i) ? 'oracle' : 'postgres'; };

/**
 * Synthetic data for `ds:x` (the tables the map puts in it and those its data models name) or for one table
 * (`schema.table`), with the tables they reference. `store`: the datastore it goes to, for its file's name.
 */
export function synthesize(ws: Workspace, g: Graph | null, k: Pick<Knowledge, 'pieces' | 'byId'>, target: string, o: { rows?: number; seed?: string } = {}): { sql: string; store?: string; tables: string[]; missing: string[] } {
  const rows = o.rows ?? 10, seed = o.seed ?? '1';
  if (!Number.isInteger(rows) || rows < 1 || rows > 10_000) throw new WorkspaceError(`--rows is a whole number from 1 to 10000, not ${o.rows}`);
  const ddl = readDdl(ws);
  // a name as the DDL keys it: exactly, else by its table name when one of the two has no schema
  const find = (t: string) => { const l = t.toLowerCase(); return ddl.has(l) ? l : [...ddl.keys()].find((x) => (!x.includes('.') || !l.includes('.')) && bare(x) === bare(l)); };
  let wanted: string[], store: string | undefined, image: unknown;
  if (target.startsWith('ds:')) {
    const node = g?.nodes.get(target);
    if (!node && !k.byId.has(target)) throw new WorkspaceError(`${target} is neither in the map nor in the documentation`);
    const models = k.pieces.filter((p) => p.type === 'data-model' && p.parent === target).flatMap((p) => ((p.fields.entities ?? []) as Row[]).flatMap((e) => (e.table ? [e.table] : [])));
    wanted = [...new Set([...(g?.outOf(target) ?? []).filter((f) => f.p === 'contains' && g!.nodes.get(f.o)?.type === 'table').map((f) => g!.nodes.get(f.o)!.name), ...models])];
    store = node?.name ?? target.slice(3);
    image = node?.attrs?.image;
    if (!wanted.length) throw new WorkspaceError(`${target} holds no table Laru knows: the map finds none in it and no data model under it names one`);
  } else {
    wanted = [target.replace(/^tbl:/, '')];
    const ds = [wanted[0], wanted[0].toLowerCase()].flatMap((t) => g?.inOf(`tbl:${t}`) ?? []).map((f) => g!.nodes.get(f.s)).find((n) => n?.type === 'datastore');
    store = ds?.name;
    image = ds?.attrs?.image;
  }
  const found = wanted.map((t) => [t, find(t)] as const);
  const missing = found.filter(([, f]) => !f).map(([t]) => t);
  const names = new Set(found.flatMap(([, f]) => (f ? [f] : [])));
  if (!names.size) throw new WorkspaceError(`no CREATE TABLE in the repos for ${missing.join(', ')}: Laru makes data from the DDL it reads (migrations and .sql files)`);
  // the tables they reference come too: a row cannot point at a parent that is not there
  for (const n of names) for (const r of ddl.get(n)!.refs) { const p = find(r.table); if (p) names.add(p); }
  const head = [`-- Synthetic data for ${target}${store ? `, store ${store}` : ''}. Save it as <slug>.${store ?? '<store>'}.sql beside a scenario.md: provisioning the scenario plays it.`, ...(missing.length ? [`-- No CREATE TABLE read for: ${missing.join(', ')}.`] : [])];
  return { sql: synthSql(ddl, [...names], { rows, seed, dialect: dialectOf(image), head }), store, tables: fkOrder([...names], ddl), missing };
}
