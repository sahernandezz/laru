/**
 * The SLOs of the infrastructure piece against what the runs saw: each row names a target (a service, `svc:…`, or a
 * contract's operation, `GET /orders/{id}`) and what it must hold; Laru measures it over the http requests the tap saw
 * reach it in the last runs. Latency is p95 and p99 in ms; the error rate, the share answered with a 5xx; availability,
 * the share answered without one (a request with no answer counts against it). A load test of it (`laru test load`, a
 * test plan's «Carga»), when one ran, is set against its p95 too.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Graph } from '../graph.ts';
import { lastSamples, SLO_RUNS, type RunSample } from '../lastruns.ts';
import { shape } from '../reach.ts';
import { stateDir, type Workspace } from '../workspace.ts';
import type { Row } from './piece.ts';
import type { Knowledge, Loaded } from './store.ts';

export type SloAspect = 'p95' | 'p99' | 'errors' | 'availability';
export interface SloResult {
  target: string;
  /** what the row asks: ms for the latencies, % for the rest */
  want: Partial<Record<SloAspect, number>>;
  /** what the runs saw; absent when none of their requests reached it */
  got?: { requests: number; runs: number; p95?: number; p99?: number; errors: number; availability: number };
  /** what it breaks, of what it asks */
  breached: SloAspect[];
  /** the service of a contract's operation, when a contract has it */
  service?: string;
  /** neither a service of the map nor an operation of a contract */
  unknown?: boolean;
  /** the last result of each load row about it (its operation, or one of its service's), and what it breaks */
  load?: Array<LoadSample & { breached: Array<'p95'> }>;
}
/**
 * A load row's last result: its operation and service, p95 in ms, the % of requests that failed. Failed is k6's: a 4xx or
 * no answer too, so it is shown, never set against the SLO's error rate (5xx only). ponytail: keep k6's 5xx share in the
 * load result to set it against `errors`.
 */
export interface LoadSample { target: string; service?: string; env: string; at: string; requests: number; p95?: number; errorRate?: number }

const OP = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/\S*)$/i;
/** `300`, `300 ms`, `1,5 s`, `99.9 %`: the number, a latency in seconds turned to ms. */
const num = (v?: string) => {
  const m = /(\d+(?:[.,]\d+)?)\s*(ms|s)?\b/i.exec(v ?? '');
  return m ? Number(m[1].replace(',', '.')) * (m[2]?.toLowerCase() === 's' ? 1000 : 1) : undefined;
};
/** Nearest rank: the smallest value with at least p % of them at or under it. */
const percentile = (sorted: number[], p: number) => (sorted.length ? sorted[Math.max(0, Math.ceil((sorted.length * p) / 100) - 1)] : undefined);
const round = (x: number) => Math.round(x * 100) / 100;

/** One row against the requests it is about. Pure: `contract` is the service a contract gives its operation. */
export function evaluateSlo(row: Row, samples: RunSample[], o: { contract?: (method: string, path: string) => string | undefined; known?: (id: string) => boolean; loads?: LoadSample[] } = {}): SloResult {
  const target = String(row.target ?? '').trim();
  const want: SloResult['want'] = {};
  for (const a of ['p95', 'p99', 'errors', 'availability'] as const) { const v = num(row[a]); if (v !== undefined) want[a] = v; }
  const op = OP.exec(target);
  const service = op ? o.contract?.(op[1].toUpperCase(), op[2]) : undefined;
  const unknown = op ? !service : !target.startsWith('svc:') || (o.known ? !o.known(target) : false);
  const re = op && new RegExp(`^${shape(op[2]).split('{}').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`);
  const mine = samples.filter((s) => (op ? s.method?.toUpperCase() === op[1].toUpperCase() && s.path !== undefined && re!.test(shape(s.path)) && (!service || s.svc === service) : s.svc === target));
  // its load rows: its own operation, or any operation of the service (a flow's journey crosses services: no one target's)
  const load = (o.loads ?? []).filter((l) => {
    const lop = OP.exec(l.target);
    if (!lop) return false;
    return op ? lop[1].toUpperCase() === op[1].toUpperCase() && shape(lop[2]) === shape(op[2]) && (!service || !l.service || l.service === service) : l.service === target;
  }).map((l) => ({ ...l, breached: want.p95 !== undefined && (l.p95 ?? 0) > want.p95 ? ['p95' as const] : [] }));
  const base = { target, want, breached: [] as SloAspect[], ...(service ? { service } : {}), ...(unknown && !mine.length && !load.length ? { unknown: true } : {}), ...(load.length ? { load } : {}) };
  if (!mine.length) return base;
  const ms = mine.flatMap((s) => (s.ms === undefined ? [] : [s.ms])).sort((a, b) => a - b);
  const bad = mine.filter((s) => (s.status ?? 0) >= 500).length, unanswered = mine.filter((s) => s.status === undefined).length;
  const p95 = percentile(ms, 95), p99 = percentile(ms, 99);
  const got = { requests: mine.length, runs: new Set(mine.map((s) => s.run)).size, ...(p95 !== undefined ? { p95: round(p95) } : {}), ...(p99 !== undefined ? { p99: round(p99) } : {}), errors: round((bad / mine.length) * 100), availability: round(((mine.length - bad - unanswered) / mine.length) * 100) };
  const breached = (['p95', 'p99', 'errors', 'availability'] as const).filter((a) => want[a] !== undefined && got[a] !== undefined && (a === 'availability' ? got[a] < want[a] : got[a] > want[a]));
  return { ...base, got, breached };
}

/** Each row of an infrastructure piece's «SLO» against the last SLO_RUNS runs; nothing is read when it has none. */
export function sloContrast(ws: Workspace, k: Pick<Knowledge, 'pieces' | 'byId'>, g: Graph | null, p: Loaded): SloResult[] {
  const rows = ((p.fields.slo ?? []) as Row[]).filter((r) => String(r.target ?? '').trim());
  if (!rows.length) return [];
  const ops = k.pieces.filter((x) => x.type === 'contract').flatMap((c) => (c.fields.operations ?? []) as Row[]);
  const contract = (method: string, path: string) => ops.find((r) => String(r.method ?? '').toUpperCase() === method && shape(String(r.path ?? '')) === shape(path))?.service;
  const known = (id: string) => Boolean(g?.nodes.has(id) || k.byId.has(id));
  const samples = lastSamples(ws), loads = loadSamples(ws, k);
  return rows.map((r) => evaluateSlo(r, samples, { contract, known, loads }));
}

/**
 * The results `laru test load` keeps of the test plans' current «Carga» rows, those that measured something: a file per
 * plan (`.laru/load/<plan>.json`), by row (`target|service|load|duration`). A result of a row since edited or deleted, or
 * of a plan that is gone, is not its row's any more. ponytail: the file and the key as loadplan.ts writes them, so an SLO
 * stands without that module; read them with its loadSpecs where both are.
 */
function loadSamples(ws: Workspace, k: Pick<Knowledge, 'pieces'>): LoadSample[] {
  return k.pieces.filter((p) => p.type === 'test-plan').flatMap((plan) => {
    const keys = new Set(((plan.fields.load ?? []) as Row[]).filter((r) => r.target).map((r) => [r.target.trim(), r.service?.trim() ?? '', r.load?.trim() ?? '', r.duration?.trim() ?? ''].join('|')));
    if (!keys.size) return [];
    let rows: Record<string, Omit<LoadSample, 'target' | 'service'> & { error?: string }>;
    // none yet, or a file being written: the next read has it
    try { rows = JSON.parse(readFileSync(join(stateDir(ws), 'load', `${plan.id.replace(/^tp:/, '').replace(/[^\w.-]/g, '_')}.json`), 'utf8')) as typeof rows; } catch { return []; }
    return Object.entries(rows).flatMap(([key, r]) => { const [target, service] = key.split('|'); return !keys.has(key) || r.error || !r.requests ? [] : [{ target, ...(service ? { service } : {}), env: r.env, at: r.at, requests: r.requests, p95: r.p95, errorRate: r.errorRate }]; });
  });
}

/** A result as the agent reads it: what it asks against what the runs saw. */
export function sloLine(r: SloResult): string {
  const unit = (a: SloAspect) => (a === 'p95' || a === 'p99' ? ' ms' : '%');
  const asks = (['p95', 'p99', 'errors', 'availability'] as const).filter((a) => r.want[a] !== undefined)
    .map((a) => `${a} ${a === 'availability' ? '≥' : '≤'} ${r.want[a]}${unit(a)} → ${r.got?.[a] ?? '?'}${unit(a)}${r.breached.includes(a) ? ' BREACHED' : ''}`);
  const load = (r.load ?? []).map((l) => `; under load (${l.target}, in ${l.env} at ${l.at.slice(0, 16)}): p95 ${l.p95 ?? '?'} ms${l.breached.includes('p95') ? ' BREACHED' : ''} over ${l.requests} requests, ${l.errorRate ?? '?'}% failed (a 4xx or no answer counts too: not set against its error rate)`).join('');
  if (r.unknown) return `- ${r.target}: neither a service of the map nor an operation of a contract`;
  if (!r.got) return `- ${r.target}: asks ${asks.map((a) => a.split(' →')[0]).join(', ') || 'nothing'}; not measured: no request of the last ${SLO_RUNS} runs reached it${load}`;
  return `- ${r.target}${r.service ? ` (${r.service})` : ''}: ${asks.join('; ') || 'asks nothing'} (${r.got.requests} requests in ${r.got.runs} runs)${load}`;
}
