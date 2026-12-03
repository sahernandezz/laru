/**
 * Secrets stored without protection (core's hashes.ts) in an env's relational stores: their tables as the store says
 * them, the secret columns among them (a Data model's class, else the name), up to SAMPLE values of each read as the
 * read-only identity and judged here. Reads only, so any env that runs will do; no value leaves this function.
 */
import { classifyColumns, hashShape, loadKnowledge, saveHashes, type DdlTable, type HashRun, type Workspace } from '@laru/core';
import { rows, schema, stores } from './db.ts';
import { EnvError, status } from './up.ts';

const SAMPLE = 50;

/** Each secret column of each store of the env, by the shape of what it keeps. */
export async function testHashesOn(ws: Workspace, env: string): Promise<HashRun> {
  const s = await status(ws, env);
  if (s.state === 'absent' || s.state === 'stopped' || s.state === 'unknown') throw new EnvError(`${env} is ${s.state}; bring it up first: laru up ${env}`);
  const k = loadKnowledge(ws), run: HashRun = { env, at: new Date().toISOString(), columns: [], skipped: [] };
  const all = await stores(ws, env);
  if (!all.length) throw new EnvError(`${env} runs no relational store (Postgres, MySQL, SQL Server, Oracle) whose columns Laru can read`);
  for (const st of all) {
    let tables;
    try { tables = await schema(st); } catch (e) { run.skipped.push({ store: st.service, why: (e as Error).message.split('\n')[0] }); continue; }
    const ddl = new Map<string, DdlTable>(tables.map((t) => [`${t.schema}.${t.name}`, { columns: t.columns.map((c) => c.name), refs: [] }]));
    for (const c of classifyColumns(ddl, k).filter((x) => x.class === 'secret')) {
      const [sch, ...rest] = c.table.split('.'), table = rest.join('.');
      const r = await rows(st, { schema: sch, table, filters: [{ column: c.column, op: 'not-null' }], pageSize: SAMPLE }).catch(() => undefined);
      const i = r?.columns.indexOf(c.column) ?? -1;
      if (!r || i < 0) { run.skipped.push({ store: st.service, why: `${c.table}.${c.column} could not be read` }); continue; }
      const shapes = r.rows.map((row) => row[i]).filter((v): v is string => v !== null && v !== '').map(hashShape);
      run.columns.push({ store: st.service, table: c.table, column: c.column, declared: c.declared, read: shapes.length, slow: shapes.filter((x) => x === 'slow').length, fast: shapes.filter((x) => x === 'fast').length, plain: shapes.filter((x) => x === 'plain').length });
    }
  }
  return saveHashes(ws, run);
}
