/**
 * A test plan's «Carga» (load): each row a target held under a load for a while, with its budgets (p95 and error rate).
 * `laru test load <env>` runs each row with k6 against the env, keeps its last result in Laru's state and sets it here
 * against the budgets: a result over one is a check warning. A result belongs to its row's target, service, load and
 * duration: changing any of them leaves the row without one until it runs again.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseLimit } from '../limit.ts';
import { stateDir, type Workspace } from '../workspace.ts';
import type { Row } from './piece.ts';
import type { Loaded } from './store.ts';

export type LoadInvalid = 'target' | 'service' | 'load' | 'duration' | 'budget';
export interface LoadSpec {
  target: string;
  /** the service an operation is called on (`svc:shop-api`) */
  service?: string;
  /** an operation: `POST` and `/refunds` */
  method?: string;
  path?: string;
  /** a flow: its id (`flow:return-an-order`), whose last recorded journey is replayed */
  flow?: string;
  /** constant virtual users, or iterations per second (a request of an operation, a whole journey of a flow) */
  vus?: number;
  rps?: number;
  durationMs: number;
  /** the budgets: p95 in ms, error rate in % */
  p95?: number;
  errors?: number;
  invalid?: LoadInvalid;
  key: string;
}
export interface LoadResult {
  at: string;
  env: string;
  /** ms */
  p95?: number;
  /** % of the requests that failed (status ≥ 400 or no answer) */
  errorRate?: number;
  rps?: number;
  requests?: number;
  /** why it did not run, or ran and measured nothing */
  error?: string;
}
export interface LoadRowContrast extends LoadSpec { result?: LoadResult; over: Array<'p95' | 'errors'> }

/** Virtual users or iterations per second above this are a typo, not a test this machine can give. */
export const LOAD_MAX = 1000;
const OPERATION = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/\S*)$/i;
// a whole cell each: «p95 < 300 ms» or «2 min» is not read as some number of ms, it is a budget Laru cannot read
const P95 = /^(\d+(?:[.,]\d+)?)\s*(ms|milisegundos?|milliseconds?|s|seg(?:undos?)?|sec(?:onds?)?)?$/i, ERRORS = /^(\d+(?:[.,]\d+)?)\s*%?$/;
const num = (s: string) => Number(s.replace(',', '.'));
const INVALID: Record<LoadInvalid, string> = {
  target: 'its target is neither an operation (`POST /refunds`) nor a flow (`flow:…`)',
  service: 'an operation needs the service it is called on (`svc:…`)',
  load: `its load is neither virtual users (\`20 VU\`) nor requests per second (\`50 rps\`), up to ${LOAD_MAX}`,
  duration: 'its duration is not one like 30s, 2m or 1h (1 second to 2 hours)',
  budget: 'its budgets are not a p95 like `300 ms` or `1.5 s` and an error rate like `1 %`',
};

/** Each row of a plan's «Carga», read: what it calls, how hard, how long and its budgets. */
export function loadSpecs(plan: Loaded): LoadSpec[] {
  return ((plan.fields.load ?? []) as Row[]).filter((r) => r.target).map((r): LoadSpec => {
    const target = r.target.trim(), service = r.service?.trim() || undefined, op = OPERATION.exec(target);
    const vu = /^(\d+)\s*(?:vus?|users?|usuarios?)?$/i.exec(r.load?.trim() ?? ''), rps = /^(\d+)\s*(?:rps|req\/s|requests?\/s|peticiones\/s|\/s)$/i.exec(r.load?.trim() ?? '');
    const p95Cell = r.p95?.trim() ?? '', errorsCell = r.errors?.trim() ?? '', p95 = P95.exec(p95Cell), errors = ERRORS.exec(errorsCell);
    const s: LoadSpec = {
      target, ...(service ? { service } : {}), ...(op ? { method: op[1].toUpperCase(), path: op[2] } : target.startsWith('flow:') ? { flow: target } : {}),
      ...(vu ? { vus: Number(vu[1]) } : rps ? { rps: Number(rps[1]) } : {}), durationMs: parseLimit(r.duration) ?? 0,
      ...(p95 ? { p95: num(p95[1]) * (/^s/i.test(p95[2] ?? '') ? 1000 : 1) } : {}), ...(errors ? { errors: num(errors[1]) } : {}),
      key: [target, service ?? '', r.load?.trim() ?? '', r.duration?.trim() ?? ''].join('|'),
    };
    const load = s.vus ?? s.rps ?? 0;
    const invalid: LoadInvalid | undefined = !op && !s.flow ? 'target' : op && !service ? 'service' : !(load > 0 && load <= LOAD_MAX) ? 'load' : !s.durationMs ? 'duration' : (p95Cell && !p95) || (errorsCell && !errors) ? 'budget' : undefined;
    return invalid ? { ...s, invalid } : s;
  });
}

const resultsFile = (ws: Pick<Workspace, 'root'>, plan: string) => join(stateDir(ws), 'load', `${plan.replace(/^tp:/, '').replace(/[^\w.-]/g, '_')}.json`);
const readResults = (ws: Pick<Workspace, 'root'>, plan: string): Record<string, LoadResult> => { try { return JSON.parse(readFileSync(resultsFile(ws, plan), 'utf8')) as Record<string, LoadResult>; } catch { return {}; } };

/** Keeps a row's last result in Laru's state, beside the other rows of its plan. */
export function saveLoadResult(ws: Pick<Workspace, 'root'>, plan: string, key: string, r: LoadResult): void {
  const f = resultsFile(ws, plan);
  if (!existsSync(f)) mkdirSync(join(f, '..'), { recursive: true });
  writeFileSync(f, JSON.stringify({ ...readResults(ws, plan), [key]: r }, null, 2));
}

/** Each load row of a plan with its last result and the budgets it went over. */
export function loadContrast(ws: Pick<Workspace, 'root'>, plan: Loaded): LoadRowContrast[] {
  const results = readResults(ws, plan.id);
  return loadSpecs(plan).map((s) => {
    const result = s.invalid ? undefined : results[s.key];
    const over = result?.error || !result ? [] : [...(s.p95 !== undefined && (result.p95 ?? 0) > s.p95 ? ['p95' as const] : []), ...(s.errors !== undefined && (result.errorRate ?? 0) > s.errors ? ['errors' as const] : [])];
    return { ...s, ...(result ? { result } : {}), over };
  });
}

/** How a row's load reads: `20 VU for 60 s`, `50 rps for 30 s`. */
export const loadOf = (s: Pick<LoadSpec, 'vus' | 'rps' | 'durationMs'>) => `${s.vus ? `${s.vus} VU` : `${s.rps ?? 0} rps`} for ${Math.round(s.durationMs / 1000)} s`;
/** A load row as the agent and the CLI read it: its load, its last result against its budgets, or why it does not run. */
export function loadLine(r: LoadRowContrast): string {
  const head = `- ${r.target}${r.service ? ` on ${r.service}` : ''}`;
  if (r.invalid) return `${head}: cannot run, ${INVALID[r.invalid]}`;
  const x = r.result, budget = (b: number | undefined, unit: string, m: 'p95' | 'errors') => (b === undefined ? '' : ` (budget ${b}${unit}${r.over.includes(m) ? ', OVER IT' : ''})`);
  if (!x) return `${head}, ${loadOf(r)}: not run yet${r.p95 !== undefined ? `; p95 budget ${r.p95} ms` : ''}${r.errors !== undefined ? `; errors up to ${r.errors}%` : ''}`;
  if (x.error) return `${head}, ${loadOf(r)}: failed in ${x.env} at ${x.at.slice(0, 16)}: ${x.error}`;
  return `${head}, ${loadOf(r)}: p95 ${x.p95} ms${budget(r.p95, ' ms', 'p95')}, errors ${x.errorRate}%${budget(r.errors, '%', 'errors')}, ${x.rps} rps over ${x.requests} requests, in ${x.env} at ${x.at.slice(0, 16)}`;
}
