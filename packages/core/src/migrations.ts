/**
 * Database migrations across files: the order each tool plays them in, kept on the node of the service (or of the
 * project no service holds) that owns them, and what they say against the data models. The detectors read one file
 * each (`@laru/detect`'s migrations.ts); here they become a history.
 */
import type { FindingOf } from '@laru/detect';
import type { Graph } from './graph.ts';
import type { MapNode } from './model.ts';
import type { Row } from './knowledge/piece.ts';
import type { Knowledge } from './knowledge/store.ts';

/**
 * One migration as the map keeps it: `file` in its repo, and `group` the history it belongs to (its tool, and a
 * Django app's own: each app numbers its migrations from 0001).
 */
export type DbMigration = Omit<FindingOf<'migration'>, 'kind'> & { file: string; group: string };

/** A version's parts, numbers as numbers: 1.2 < 1.10, 2024_01_05 < 2024_01_06. */
const parts = (v: string) => v.split(/[._-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
export function versionCmp(a: string, b: string): number {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i] ?? -1, q = y[i] ?? -1;
    if (p !== q) return typeof p === 'number' && typeof q === 'number' ? p - q : String(p).localeCompare(String(q));
  }
  return 0;
}

/** A migration's history: Django's per app (the folder above `migrations/`), every other tool's as one. */
export const groupOf = (tool: string, file: string) => (tool === 'django' ? `django ${file.split('/').slice(-3, -2)[0]}` : tool);

/**
 * In the order their tool plays them, history by history: by version (Flyway's repeatable ones, with none, after the
 * versioned), Liquibase's changeSets by file and then as written (includeAll's order), Alembic's down the chain of
 * `down_revision`.
 */
export function inOrder(ms: DbMigration[]): DbMigration[] {
  const groups = Map.groupBy([...ms].sort((a, b) => a.group.localeCompare(b.group)), (m) => m.group);
  return [...groups.values()].flatMap((list) => {
    const tool = list[0].tool;
    if (tool === 'liquibase') return list.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
    const sorted = list.sort((a, b) => (!a.version !== !b.version ? (a.version ? -1 : 1) : versionCmp(a.version, b.version) || a.name.localeCompare(b.name)));
    if (tool !== 'alembic') return sorted;
    // ponytail: O(n²) walk of the chain, fine for the few hundred revisions a project has
    const out: DbMigration[] = [], left = [...sorted];
    while (left.length) {
      const i = left.findIndex((m) => !m.after || !left.some((x) => x.version === m.after));
      out.push(...left.splice(i < 0 ? 0 : i, 1));
    }
    return out;
  });
}

/** The last migration of each history: the version its database is at once all of them played. */
export const lastOf = (ms: DbMigration[]) => [...Map.groupBy(ms.filter((m) => m.version), (m) => m.group).values()].map((l) => l[l.length - 1]);

/** The migrations a node of the map keeps, in order: a service's, or a project's that no service holds. */
export const migrationsOf = (n: MapNode | undefined) => ((n?.attrs?.migrations ?? []) as DbMigration[]);

/** The services whose migrations make a store's tables: those that use it, holding migrations. */
export const storeMigrations = (g: Graph, ds: string) => g.inOf(ds).filter((f) => f.p === 'uses' && migrationsOf(g.nodes.get(f.s)).length).map((f) => g.nodes.get(f.s)!).filter((n, i, all) => all.indexOf(n) === i);

/** One line per history, for the agent: its tool, how many, and the version it ends at. */
export const migrationLines = (n: MapNode | undefined) => {
  const ms = migrationsOf(n);
  return [...Map.groupBy(ms, (m) => m.group)].map(([group, l]) => {
    const last = lastOf(l)[0];
    return `- ${group}: ${l.length} migration${l.length === 1 ? '' : 's'}${last ? `, last ${last.version} «${last.name}» (${last.file})` : ''}`;
  });
};

const bare = (t: string) => t.slice(t.lastIndexOf('.') + 1);
/**
 * The entities of the data models whose table no migration creates, when migrations make the schema: its owner's own
 * when the entity names one (a service with none makes its tables some other way); with no owner, those of a model
 * under a relational store a service holding migrations uses, or under no store at all. A model of a store that is not
 * relational (a document store's collections) and a table a plain script defines (a schema.sql) are not theirs to make.
 * Tables are compared without case, and by their name alone when one side has no schema.
 */
export function unmigrated(g: Graph, k: Pick<Knowledge, 'pieces'>): Array<{ piece: Knowledge['pieces'][number]; entity: string; table: string }> {
  const holders = [...g.ofType('service'), ...g.ofType('repository')].filter((n) => migrationsOf(n).length);
  if (!holders.length) return [];
  const is = (c: string, t: string) => { c = c.toLowerCase(); t = t.toLowerCase(); return c === t || ((!c.includes('.') || !t.includes('.')) && bare(c) === bare(t)); };
  const created = holders.flatMap((n) => migrationsOf(n).flatMap((m) => m.creates ?? []));
  const files = new Set(holders.flatMap((n) => migrationsOf(n).map((m) => m.file)));
  const scripted = g.ofType('table').filter((n) => g.inOf(n.id).some((f) => f.p === 'defines-table' && f.anchor && !files.has(f.anchor.path))).map((n) => n.name);
  const owners = new Set(holders.map((n) => n.id));
  return k.pieces.filter((p) => p.type === 'data-model').flatMap((p) => {
    const parent = p.parent ? g.nodes.get(p.parent) ?? k.pieces.find((x) => x.id === p.parent) : undefined;
    const store = p.parent?.startsWith('ds:') ? parent : undefined;
    if (store?.kind && store.kind !== 'relational') return [];
    const anyone = !store || storeMigrations(g, p.parent!).length > 0;
    return ((p.fields.entities ?? []) as Row[])
      .filter((e) => e.table && (e.owner ? owners.has(e.owner) : anyone) && !created.some((c) => is(c, e.table)) && !scripted.some((c) => is(c, e.table)))
      .map((e) => ({ piece: p, entity: e.entity, table: e.table }));
  });
}
