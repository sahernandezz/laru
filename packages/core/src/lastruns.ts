/**
 * What the last run of each flow touched, read from its traces (runtime writes them, core only reads): the services,
 * stores and externals it went through, its topics and tables, the endpoints its traffic reached and what its browser
 * asked for. `impact` picks the flows a change reaches with it, and `context` says which flows go through a thing.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { callKey } from './reach.ts';
import { stateDir, type Workspace } from './workspace.ts';

/**
 * What the last traces say, kept by workspace until the runs index changes: a run appends to it once its traces are
 * written, so the same index means the same traces (read whole, each one, they cost a second in a big workspace).
 */
const lastRead = new Map<string, { at: string; value: unknown }>();
export function byIndex<T>(ws: Workspace, name: string, read: () => T): T {
  const idx = join(stateDir(ws), 'runs', 'index.jsonl');
  let at = '-';
  try { const s = statSync(idx); at = `${s.mtimeMs}:${s.size}`; } catch { /* no runs yet */ }
  const key = `${ws.root}\0${name}`, hit = lastRead.get(key);
  if (hit && hit.at === at) return hit.value as T;
  const value = read();
  lastRead.set(key, { at, value });
  return value;
}

export const lastParticipants = (ws: Workspace) => byIndex(ws, 'participants', () => readParticipants(ws));
function readParticipants(ws: Workspace): Map<string, { nodes: string[]; topics: string[]; tables: string[] }> {
  const out = new Map<string, { nodes: string[]; topics: string[]; tables: string[] }>();
  const idx = join(stateDir(ws), 'runs', 'index.jsonl');
  if (!existsSync(idx)) return out;
  const last = new Map<string, string>();
  for (const l of readFileSync(idx, 'utf8').split('\n').filter(Boolean)) { const x = JSON.parse(l); if (x.status !== 'error') last.set(x.flow, x.run); }
  for (const [flow, run] of last) {
    const f = join(stateDir(ws), 'runs', run, 'flows', flow, 'trace.json');
    if (!existsSync(f)) continue;
    const t = JSON.parse(readFileSync(f, 'utf8')) as { participants: Array<{ node?: string }>; exchanges: Array<{ topic?: string; table?: string }> };
    out.set(flow, { nodes: t.participants.map((p) => p.node).filter((n): n is string => Boolean(n)), topics: [...new Set(t.exchanges.map((e) => e.topic).filter((x): x is string => Boolean(x)))], tables: [...new Set(t.exchanges.map((e) => e.table).filter((x): x is string => Boolean(x)))] });
  }
  return out;
}

/** What each flow's last played run called: the endpoints its traffic reached, and the requests its browser made (`POST /api/x`). */
export const lastExchanges = (ws: Workspace) => byIndex(ws, 'exchanges', () => readExchanges(ws));
function readExchanges(ws: Workspace): Map<string, { endpoints: Set<string>; browser: Set<string> }> {
  const out = new Map<string, { endpoints: Set<string>; browser: Set<string> }>();
  const idx = join(stateDir(ws), 'runs', 'index.jsonl');
  if (!existsSync(idx)) return out;
  const last = new Map<string, string>();
  for (const l of readFileSync(idx, 'utf8').split('\n').filter(Boolean)) { const x = JSON.parse(l); if (x.status === 'passed' || x.status === 'failed') last.set(x.flow, x.run); }
  for (const [flow, run] of last) {
    const dir = join(stateDir(ws), 'runs', run, 'flows', flow);
    const traces: Array<{ exchanges?: Array<{ from: string; endpoint?: string; method?: string; path?: string; label?: string }> }> = [];
    for (const f of ['trace.json', 'variants.json']) if (existsSync(join(dir, f))) { const t = JSON.parse(readFileSync(join(dir, f), 'utf8')); traces.push(...(Array.isArray(t) ? t : [t])); }
    if (!traces.length) continue;
    const e = { endpoints: new Set<string>(), browser: new Set<string>() };
    for (const t of traces) for (const x of t.exchanges ?? []) {
      if (x.endpoint) e.endpoints.add(x.endpoint);
      const [m, ...rest] = (x.label ?? '').split(' ');
      const method = x.method ?? m, path = x.path ?? rest.join(' ');
      if ((x.from === 'browser' || x.from.startsWith('browser:')) && method && path.startsWith('/')) e.browser.add(callKey(method, path));
    }
    out.set(flow, e);
  }
  return out;
}

/** How many of the newest runs an SLO is measured over. */
export const SLO_RUNS = 10;
/** One http request a run saw reach a service: whom, what, how long it took (without the tap's own ms) and how it ended. */
export interface RunSample { run: string; svc: string; method?: string; path?: string; ms?: number; status?: number }
/**
 * Every request the tap saw reach a service in the last SLO_RUNS runs (each flow's story and variants that played), for
 * its SLO. A mock's answer and a collapsed asset are not the service answering: they are left out. So is a whole play
 * with an injected fault: what it measured is the fault, on the hop it was put on and on every caller it slowed or failed.
 */
export const lastSamples = (ws: Workspace) => byIndex(ws, 'samples', () => readSamples(ws));
function readSamples(ws: Workspace): RunSample[] {
  const idx = join(stateDir(ws), 'runs', 'index.jsonl');
  if (!existsSync(idx)) return [];
  const played = readFileSync(idx, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { run: string; flow: string; status: string }).filter((x) => x.status === 'passed' || x.status === 'failed');
  const runs = new Set([...new Set(played.map((x) => x.run))].slice(-SLO_RUNS));
  const out: RunSample[] = [];
  for (const { run, flow } of played.filter((x) => runs.has(x.run))) {
    const dir = join(stateDir(ws), 'runs', run, 'flows', flow);
    for (const f of ['trace.json', 'variants.json']) {
      if (!existsSync(join(dir, f))) continue;
      const v = JSON.parse(readFileSync(join(dir, f), 'utf8')) as TraceLike | TraceLike[];
      for (const t of Array.isArray(v) ? v : [v]) {
        if (t.exchanges.some((e) => e.fault)) continue;
        const node = new Map(t.participants.filter((p) => p.type === 'service').map((p) => [p.id, p.node ?? `svc:${p.id}`]));
        for (const e of t.exchanges) {
          const svc = node.get(e.to);
          if (!svc || e.kind !== 'http' || e.origin !== 'observed' || e.asset || e.mock) continue;
          out.push({ run, svc, method: e.method, path: e.path, ...(e.t1 !== undefined ? { ms: e.t1 - e.t0 - (e.tap ?? 0) } : {}), ...(e.status !== undefined ? { status: e.status } : {}) });
        }
      }
    }
  }
  return out;
}
interface TraceLike { participants: Array<{ id: string; type: string; node?: string }>; exchanges: Array<{ to: string; kind: string; origin: string; asset?: number; fault?: string; mock?: string; method?: string; path?: string; t0: number; t1?: number; tap?: number; status?: number }> }
