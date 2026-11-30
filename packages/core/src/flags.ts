/**
 * The feature flags of the application: what the code reads (the map's `reads-flag` facts) against the «Feature flags»
 * of the Versioning pieces. A flag in the code and in no piece, one documented and gone from the code, and one past its
 * remove-by date that the code still reads.
 */
import type { Graph } from './graph.ts';
import type { Anchor } from './model.ts';
import type { Row } from './knowledge/piece.ts';
import type { Knowledge } from './knowledge/store.ts';

export interface FlagRow { piece: string; flag: string; purpose?: string; owner?: string; removeBy?: string }
export interface Flag {
  name: string;
  /** the services whose code reads it, and where */
  reads: Array<{ service: string; at?: Anchor }>;
  documented?: FlagRow;
  /** its remove-by date is past and the code still reads it */
  overdue?: boolean;
}
export interface Flags { flags: Flag[]; /** documented and read by no code (only said with a map) */ gone: FlagRow[] }

/** A flag's key as written in a table (`` `new-checkout` ``) and as the code names it compare equal. */
const keyOf = (s: string) => s.replace(/`/g, '').trim().toLowerCase();

export function flagsOf(g: Graph | null, k: Pick<Knowledge, 'pieces'>, today = new Date().toISOString().slice(0, 10)): Flags {
  const rows = new Map<string, FlagRow>();
  for (const p of k.pieces) if (p.type === 'versioning') for (const r of (p.fields.flags ?? []) as Row[]) {
    if (r.flag) rows.set(keyOf(r.flag), { piece: p.id, flag: r.flag.replace(/`/g, '').trim(), ...(r.purpose ? { purpose: r.purpose } : {}), ...(r.owner ? { owner: r.owner } : {}), ...(r['remove-by'] ? { removeBy: r['remove-by'] } : {}) });
  }
  const flags = (g?.ofType('flag') ?? []).map((n): Flag => {
    const documented = rows.get(keyOf(n.name));
    const by = /^\d{4}-\d{2}-\d{2}/.exec(documented?.removeBy ?? '')?.[0];
    return { name: n.name, reads: g!.inOf(n.id).filter((f) => f.p === 'reads-flag').map((f) => ({ service: f.s, ...(f.anchor ? { at: f.anchor } : {}) })), ...(documented ? { documented } : {}), ...(by && by < today ? { overdue: true } : {}) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const read = new Set(flags.map((f) => keyOf(f.name)));
  return { flags, gone: g ? [...rows].filter(([key]) => !read.has(key)).map(([, r]) => r) : [] };
}
