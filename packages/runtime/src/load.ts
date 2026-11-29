/**
 * Load tests with k6: each row of a test plan's «Carga» becomes a script (an operation called on its service, or the
 * HTTP requests of a flow's last recorded journey replayed in order) run with Grafana's k6 image on the env's network.
 * Its summary (p95, error rate, rps) is kept in Laru's state, where the plan sets it against the row's budgets. Only an
 * env Laru runs is loaded, and only its own services: never an app at an address, never a host outside the env.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOAD_MAX, loadContrast, loadKnowledge, loadOf, loadSpecs, saveLoadResult, WorkspaceError, type LoadResult, type LoadRowContrast, type LoadSpec, type Workspace } from '@laru/core';
import { isBrowser } from '@laru/trace';
import { docker, dockerStream, LABEL, workspaceKey } from './docker.ts';
import { envDir, envUrl, projectName } from './env.ts';
import { lastTraces } from './runs.ts';
import type { TapConfig } from './types.ts';

// pinned by digest, like the tap's: what loads the env is the image that was read, never a tag pushed again
export const K6_IMAGE = 'grafana/k6:1.8.3@sha256:2cd9cd09e4119340a122aaf06f30cf3009c19db23b87954909fba0d3eda58e08';
const MARK = 'LARU-K6-SUMMARY ';

export interface LoadCall { method: string; url: string; body: string | null; headers: Record<string, string> }

/** A k6 script: each iteration makes `calls` in order; the summary comes back on stdout, behind a mark. */
export function k6Script(calls: LoadCall[], s: Pick<LoadSpec, 'vus' | 'rps' | 'durationMs'>): string {
  const duration = `${Math.round(s.durationMs / 1000)}s`, rate = Math.round(s.rps ?? 0);
  const load = s.vus ? { executor: 'constant-vus', vus: s.vus, duration }
    : { executor: 'constant-arrival-rate', rate, timeUnit: '1s', duration, preAllocatedVUs: rate, maxVUs: Math.min(LOAD_MAX, rate * 4) };
  const options = { scenarios: { load }, discardResponseBodies: true, summaryTrendStats: ['avg', 'med', 'p(95)', 'max'] };
  return [
    "import http from 'k6/http';",
    `export const options = ${JSON.stringify(options)};`,
    `const calls = ${JSON.stringify(calls)};`,
    'export default function () { for (const c of calls) http.request(c.method, c.url, c.body, { headers: c.headers }); }',
    `export function handleSummary(data) { return { stdout: '\\n${MARK}' + JSON.stringify({ metrics: data.metrics }) + '\\n' }; }`,
    '',
  ].join('\n');
}

/** What k6's summary measured: p95 in ms, the error rate in %, requests per second and how many. */
export function parseK6Summary(out: string): Required<Pick<LoadResult, 'p95' | 'errorRate' | 'rps' | 'requests'>> {
  const line = out.split('\n').findLast((l) => l.startsWith(MARK));
  if (!line) throw new Error('k6 printed no summary');
  const m = (JSON.parse(line.slice(MARK.length)) as { metrics?: Record<string, { values?: Record<string, number> }> }).metrics ?? {};
  const v = (metric: string, key: string) => m[metric]?.values?.[key] ?? 0, round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;
  return { p95: round(v('http_req_duration', 'p(95)'), 1), errorRate: round(v('http_req_failed', 'rate') * 100, 2), rps: round(v('http_reqs', 'rate'), 1), requests: v('http_reqs', 'count') };
}

/** The routes the env's tap was last given: its HTTP services and where each really listens. */
function tapConfig(ws: Workspace, env: string): TapConfig {
  const f = join(envDir(ws, env), 'tap', 'routes.json');
  if (!existsSync(f)) throw new WorkspaceError(`${env} has not been started: laru up ${env}`);
  return JSON.parse(readFileSync(f, 'utf8')) as TapConfig;
}

/** Where k6 reaches an HTTP service of the env, and the Host the service expects; none for what is not one (an external host). */
function addressOf(cfg: TapConfig, svc: string, port?: number): { base: string; host: string } | undefined {
  const r = cfg.routes.find((x) => x.svc === svc && x.proto === 'http' && !x.kind && (!x.net || x.net === 'ks'));
  if (!r?.ports.length) return undefined;
  const p = port && r.ports.includes(port) ? port : r.ports.includes(80) ? 80 : r.ports[0];
  // straight to the service, not through the tap: the env's journal stays the flows', and the times are the service's own
  // ponytail: a joint env's or a hybrid service's go through the tap (their real address is on another network); join k6 to it if the tap's share matters
  const direct = !cfg.nets && /-real$/.test(r.upstream);
  return { base: `http://${direct ? r.upstream : svc}:${p}`, host: p === 80 ? svc : `${svc}:${p}` };
}

/** The calls of one row: its operation on its service, or the HTTP requests its flow's last recorded journey made. */
export function loadCalls(ws: Workspace, env: string, cfg: TapConfig, s: LoadSpec): LoadCall[] {
  if (s.method) {
    const a = addressOf(cfg, s.service!.replace(/^svc:/, ''));
    if (!a) throw new WorkspaceError(`${s.service} is not an HTTP service of ${env}`);
    return [{ method: s.method, url: `${a.base}${s.path}`, body: null, headers: { Host: a.host } }];
  }
  const slug = s.flow!.replace(/^flow:/, ''), story = lastTraces(ws, slug)[0];
  if (!story) throw new WorkspaceError(`${s.flow} has no recorded journey yet: play it first (laru test ${slug})`);
  // what the browser (or the test) asked the env's services, in order: the rest of the journey follows from those
  const calls = story.exchanges.filter((x) => x.kind === 'http' && (isBrowser(x.from) || x.from === 'runner') && x.method && x.path && !x.asset).sort((a, b) => a.t0 - b.t0).flatMap((x): LoadCall[] => {
    const a = addressOf(cfg, x.to, Number(/:(\d+)$/.exec(x.reqHeaders?.host ?? '')?.[1]) || undefined);
    if (!a) return [];
    const type = x.reqHeaders?.['content-type'], body = x.req?.text !== undefined && !x.req.note && !/multipart/i.test(type ?? '') ? x.req.text : null;
    return [{ method: x.method!, url: `${a.base}${x.path}${x.query ? `?${x.query}` : ''}`, body, headers: { Host: a.host, ...(type && body !== null ? { 'Content-Type': type } : {}) } }];
  });
  if (!calls.length) throw new WorkspaceError(`the last journey of ${s.flow} asked no service of ${env} anything over HTTP`);
  return calls;
}

/** `docker run` of k6 on the env's network, reading its script from stdin; labelled as Laru's, gone when it ends. */
export const k6Args = (ws: Workspace, env: string): string[] => ['run', '--rm', '-i', '--network', projectName(ws, env),
  '--label', `${LABEL.workspace}=${workspaceKey(ws)}`, '--label', `${LABEL.app}=${ws.app}`, '--label', `${LABEL.tool}=k6`, K6_IMAGE, 'run', '--quiet', '-'];

export interface LoadRun { plan: string; title: string; rows: LoadRowContrast[] }

/**
 * `laru test load <env>`: every load row of the test plans (or of one) run in turn on an env that is up, each result
 * kept in Laru's state even when it failed (with why). Answers each plan's rows against their budgets.
 */
export async function runLoad(ws: Workspace, env: string, o: { plan?: string; onLine?: (line: string) => void } = {}): Promise<LoadRun[]> {
  if (envUrl(ws, env)) throw new WorkspaceError(`${env} is an app at an address Laru does not run: a load test runs only on an env Laru runs`);
  const plans = loadKnowledge(ws).pieces.filter((p) => p.type === 'test-plan' && (!o.plan || p.id === o.plan));
  if (o.plan && !plans.length) throw new WorkspaceError('no such test plan');
  const rows = plans.flatMap((p) => loadSpecs(p).map((s) => ({ plan: p.id, s })));
  if (!rows.some((r) => !r.s.invalid)) throw new WorkspaceError('no test plan has a load row to run: write its «Carga»');
  const cfg = tapConfig(ws, env), log = o.onLine ?? (() => undefined);
  if (!(await docker(['network', 'inspect', projectName(ws, env)]).then(() => true, () => false))) throw new WorkspaceError(`${env} is not up: laru up ${env}`);
  if (!(await docker(['image', 'inspect', K6_IMAGE]).then(() => true, () => false)) && (await dockerStream(['pull', '--quiet', K6_IMAGE], log)) !== 0) throw new WorkspaceError(`could not pull ${K6_IMAGE}`);
  for (const { plan, s } of rows.filter((r) => !r.s.invalid)) {
    log(`▶ ${s.target}${s.service ? ` on ${s.service}` : ''}, ${loadOf(s)}`);
    const at = new Date().toISOString();
    let r: LoadResult;
    try {
      const script = k6Script(loadCalls(ws, env, cfg, s), s);
      // its duration, and two minutes to start and to stop
      const got = parseK6Summary(await docker(k6Args(ws, env), { input: script, timeoutMs: s.durationMs + 120_000 }));
      r = got.requests ? { at, env, ...got } : { at, env, error: 'k6 made no request' };
    } catch (e) { r = { at, env, error: (e as Error).message }; }
    saveLoadResult(ws, plan, s.key, r);
  }
  return plans.map((p) => ({ plan: p.id, title: p.title, rows: loadContrast(ws, p) }));
}
