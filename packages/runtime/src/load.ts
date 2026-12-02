/**
 * Load tests with k6: each row of a test plan's «Carga» becomes a script (an operation called on its service, or the
 * HTTP requests of a flow's last recorded journey replayed in order) run with Grafana's k6 image on the env's network.
 * Its summary (p95, error rate, rps) is kept in Laru's state, where the plan sets it against the row's budgets. Only an
 * env Laru runs is loaded, and only its own services: never an app at an address, never a mock (which may forward to
 * its real host outside), never a host outside the env. What it cannot make as it was recorded (a session, a masked
 * value, a path or body it was never seen with) does not run: a load of 401s, 404s or 415s measures nothing.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOAD_MAX, loadContrast, loadGraph, loadKnowledge, loadOf, loadSpecs, saveLoadResult, WorkspaceError, type LoadResult, type LoadRowContrast, type LoadSpec, type Workspace } from '@laru/core';
import { endpointMatcher, isBrowser, MASK_KEYS, type Exchange } from '@laru/trace';
import { docker, dockerStream, LABEL, workspaceKey } from './docker.ts';
import { envDir, envUrl, projectName } from './env.ts';
import { lastTraces, listRuns, runTraces } from './runs.ts';
import type { TapConfig } from './types.ts';
import { status } from './up.ts';

// pinned by digest, like the tap's: what loads the env is the image that was read, never a tag pushed again
export const K6_IMAGE = 'grafana/k6:1.8.3@sha256:2cd9cd09e4119340a122aaf06f30cf3009c19db23b87954909fba0d3eda58e08';
const MARK = 'LARU-K6-SUMMARY ';

export interface LoadCall { method: string; url: string; body: string | null; headers: Record<string, string> }

/** A k6 script: each iteration makes `calls` in order, counting the ones refused (401, 403); the summary comes back on stdout, behind a mark. */
export function k6Script(calls: LoadCall[], s: Pick<LoadSpec, 'vus' | 'rps' | 'durationMs'>): string {
  const duration = `${Math.round(s.durationMs / 1000)}s`, rate = Math.round(s.rps ?? 0);
  const load = s.vus ? { executor: 'constant-vus', vus: s.vus, duration }
    : { executor: 'constant-arrival-rate', rate, timeUnit: '1s', duration, preAllocatedVUs: rate, maxVUs: Math.min(LOAD_MAX, rate * 4) };
  const options = { scenarios: { load }, discardResponseBodies: true, summaryTrendStats: ['avg', 'med', 'p(95)', 'max'] };
  return [
    "import http from 'k6/http';",
    "import { Counter } from 'k6/metrics';",
    `export const options = ${JSON.stringify(options)};`,
    `const calls = ${JSON.stringify(calls)};`,
    "const denied = new Counter('laru_denied');",
    'export default function () { for (const c of calls) { const r = http.request(c.method, c.url, c.body, { headers: c.headers }); if (r.status === 401 || r.status === 403) denied.add(1); } }',
    `export function handleSummary(data) { return { stdout: '\\n${MARK}' + JSON.stringify({ metrics: data.metrics }) + '\\n' }; }`,
    '',
  ].join('\n');
}

/** What k6's summary measured: p95 in ms, the error rate in %, requests per second, how many and how many were refused. */
export function parseK6Summary(out: string): Required<Pick<LoadResult, 'p95' | 'errorRate' | 'rps' | 'requests'>> & { denied: number } {
  const line = out.split('\n').findLast((l) => l.startsWith(MARK));
  if (!line) throw new Error('k6 printed no summary');
  const m = (JSON.parse(line.slice(MARK.length)) as { metrics?: Record<string, { values?: Record<string, number> }> }).metrics ?? {};
  const v = (metric: string, key: string) => m[metric]?.values?.[key] ?? 0, round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;
  return { p95: round(v('http_req_duration', 'p(95)'), 1), errorRate: round(v('http_req_failed', 'rate') * 100, 2), rps: round(v('http_reqs', 'rate'), 1), requests: v('http_reqs', 'count'), denied: v('laru_denied', 'count') };
}

/** The routes the env's tap was last given: its HTTP services and where each really listens. */
export function tapConfig(ws: Workspace, env: string): TapConfig {
  const f = join(envDir(ws, env), 'tap', 'routes.json');
  if (!existsSync(f)) throw new WorkspaceError(`${env} has not been started: laru up ${env}`);
  return JSON.parse(readFileSync(f, 'utf8')) as TapConfig;
}

interface Address { base: string; host: string }
const httpRoute = (cfg: TapConfig, svc: string) => cfg.routes.find((x) => x.svc === svc && x.proto === 'http' && !x.kind && (!x.net || x.net === 'ks'));

/**
 * Where k6 reaches an HTTP service of the env's own, and the Host the service expects: its container (`<svc>-real`) or,
 * hybrid, the person's machine. None for what is not one: an external host, or a mock, which the tap answers or forwards
 * to its real host outside the env (in record or spy mode, or when its script lets a request through).
 */
export function addressOf(cfg: TapConfig, svc: string, port?: number): Address | undefined {
  const r = httpRoute(cfg, svc), own = r?.upstream === `${svc}-real`;
  if (!r?.ports.length || !(own || r.upstream === 'host.docker.internal')) return undefined;
  const p = port && r.ports.includes(port) ? port : r.ports.includes(80) ? 80 : r.ports[0];
  // straight to the service, not through the tap: the env's journal stays the flows', and the times are the service's own
  // ponytail: a joint env's or a hybrid service's go through the tap (their real address is on another network); join k6 to it if the tap's share matters
  const direct = !cfg.nets && own;
  return { base: `http://${direct ? r.upstream : svc}:${p}`, host: p === 80 ? svc : `${svc}:${p}` };
}
const portOf = (x: Exchange) => Number(/:(\d+)$/.exec(x.reqHeaders?.host ?? '')?.[1]) || undefined;

// a value the evidence keeps masked (`…ab12`): replayed, a request sends the mark, not the value
const MARKED = /…[\w-]{4}/;
/** A recorded request that carried a session, a token or a masked value: made again without them, it is refused (401). */
const authenticated = (x: Exchange) => Object.entries(x.reqHeaders ?? {}).some(([k, v]) => MASK_KEYS.test(k) || MARKED.test(v)) || MARKED.test(`${x.query ?? ''}\n${x.req?.text ?? ''}`);
const unreplayable = (s: LoadSpec): never => { throw new WorkspaceError(`${s.target}: its recorded calls carry a session, a token or a value Laru keeps masked; made again without them, a load test measures 401s, not the service`); };

/** A recorded request made again straight to its service: its path, query, body and content type (a multipart body is not kept whole). */
function replay(x: Exchange, a: Address): LoadCall {
  const type = x.reqHeaders?.['content-type'], body = x.req?.text !== undefined && !x.req.note && !/multipart/i.test(type ?? '') ? x.req.text : null;
  return { method: x.method!, url: `${a.base}${x.path}${x.query ? `?${x.query}` : ''}`, body, headers: { Host: a.host, ...(type && body !== null ? { 'Content-Type': type } : {}) } };
}

const BODY = new Set(['POST', 'PUT', 'PATCH']), PARAM = /\{[^}]+\}|:\w/;
/** The newest call of an operation the runs recorded (a flow's, a session's) that the service itself answered well: a concrete path and its body. */
function recordedCall(ws: Workspace, svc: string, s: LoadSpec): Exchange | undefined {
  const match = endpointMatcher([{ id: s.target, type: 'endpoint', name: s.target, service: `svc:${svc}`, attrs: { method: s.method, path: s.path } }]);
  for (const r of listRuns(ws)) {
    const hit = runTraces(ws, r.id).flatMap((t) => t.exchanges).filter((x) => x.kind === 'http' && x.to === svc && x.ok && !x.mock && match(svc, x.method, x.path)).sort((a, b) => b.t0 - a.t0)[0];
    if (hit) return hit;
  }
  return undefined;
}

/**
 * The calls of one row. An operation: its newest recorded call made again (its path, query and body), or, never seen,
 * the operation as written when it needs neither a body nor a path parameter and the map does not say it has no such
 * operation. A flow: the HTTP requests its last recorded journey made of the env's own services, in order.
 */
export function loadCalls(ws: Workspace, env: string, cfg: TapConfig, s: LoadSpec): LoadCall[] {
  if (s.method) {
    const svc = s.service!.replace(/^svc:/, ''), seen = recordedCall(ws, svc, s), a = addressOf(cfg, svc, seen && portOf(seen));
    if (!a) throw new WorkspaceError(httpRoute(cfg, svc) ? `${s.service} is a mock in ${env}, not a service of its own` : `${s.service} is not an HTTP service of ${env}`);
    if (seen) return authenticated(seen) ? unreplayable(s) : [replay(seen, a)];
    let nodes: Parameters<typeof endpointMatcher>[0] = [];
    try { nodes = loadGraph(ws).map.nodes; } catch { /* no map: nothing says it has no such operation */ }
    if (nodes.some((n) => n.type === 'endpoint' && n.service === `svc:${svc}`) && !endpointMatcher(nodes)(svc, s.method, s.path)) throw new WorkspaceError(`${s.target} is not an operation of ${s.service}, as the map reads it`);
    if (BODY.has(s.method) || PARAM.test(s.path!)) throw new WorkspaceError(`${s.target} on ${s.service} has no recorded call to take its path and body from: play a flow that makes it`);
    return [{ method: s.method, url: `${a.base}${s.path}`, body: null, headers: { Host: a.host } }];
  }
  const slug = s.flow!.replace(/^flow:/, ''), story = lastTraces(ws, slug)[0];
  if (!story) throw new WorkspaceError(`${s.flow} has no recorded journey yet: play it first (laru test ${slug})`);
  // what the browser (or the test) asked the env's services, in order: the rest of the journey follows from those
  const sent = story.exchanges.filter((x) => x.kind === 'http' && (isBrowser(x.from) || x.from === 'runner') && x.method && x.path && !x.asset).sort((a, b) => a.t0 - b.t0)
    .flatMap((x) => { const a = addressOf(cfg, x.to, portOf(x)); return a ? [{ x, a }] : []; });
  if (!sent.length) throw new WorkspaceError(`the last journey of ${s.flow} asked no service of ${env} anything over HTTP`);
  // ponytail: an authenticated journey is refused, not replayed; a k6 cookie jar fed by a login Laru can make again would load it
  if (sent.some(({ x }) => authenticated(x))) unreplayable(s);
  return sent.map(({ x, a }) => replay(x, a));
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
  // every service running: a stopped or crashed one would be measured as a load of failed connections
  const st = await status(ws, env);
  if (st.state !== 'ready') throw new WorkspaceError(`${env} is ${st.state}; bring it up first: laru up ${env}`);
  if (!(await docker(['image', 'inspect', K6_IMAGE]).then(() => true, () => false)) && (await dockerStream(['pull', '--quiet', K6_IMAGE], log)) !== 0) throw new WorkspaceError(`could not pull ${K6_IMAGE}`);
  for (const { plan, s } of rows.filter((r) => !r.s.invalid)) {
    log(`▶ ${s.target}${s.service ? ` on ${s.service}` : ''}, ${loadOf(s)}`);
    const at = new Date().toISOString();
    let r: LoadResult;
    try {
      const script = k6Script(loadCalls(ws, env, cfg, s), s);
      // its duration, and two minutes to start and to stop
      const { denied, ...got } = parseK6Summary(await docker(k6Args(ws, env), { input: script, timeoutMs: s.durationMs + 120_000 }));
      // refused for the most part: what it measured is how fast the service says no, not the target
      r = !got.requests ? { at, env, error: 'k6 made no request' } : denied * 2 > got.requests ? { at, env, error: `${denied} of its ${got.requests} requests were refused (401 or 403): it needs a session a load test does not have` } : { at, env, ...got };
    } catch (e) { r = { at, env, error: (e as Error).message }; }
    saveLoadResult(ws, plan, s.key, r);
  }
  return plans.map((p) => ({ plan: p.id, title: p.title, rows: loadContrast(ws, p) }));
}
