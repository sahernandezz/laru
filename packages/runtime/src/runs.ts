/**
 * A run: the flows' specs played by the runner container on an env's network, then everything the env saw in that
 * window turned into evidence. `queued → up → tests → evidence → destroy → done`; `error` (the infrastructure) is
 * kept apart from `failed` (a test). Runs are directories under .laru/runs/<id>/: run.json is rewritten at each
 * phase, out/ is the runner's, raw/ holds the masked slices, flows/<slug>/ the trace, video and screenshots.
 */
import { recordFailure, recordState } from './state.ts';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative } from 'node:path';
import { exportEvidence, loadGraph, loadKnowledge, parseLimit, parseScreen, shareEvidence, stateDir, type EvidenceMask, type Row, type Workspace } from '@laru/core';
import { parse } from 'yaml';
import { interpolations } from './compose.ts';
import { ksVar, type TrafficRecord } from './types.ts';
import { assemble, isGreen, MASK_KEYS, otlpEnd, otlpSpans, parseKafkaDump, parsePgLog, type Exchange, type KafkaLine, type Masker, type RunInfo, type RunnerEvent, type ServiceLog, type Span, type SqlLine, type Trace } from '@laru/trace';
import { readConfig } from './config.ts';
import { optimizeVideo } from './encode.ts';
import { ADMIT_SHARE } from './admission.ts';
import { cleanDockerDetached, prune } from './disk.ts';
import { byLabel, destroyByLabel, docker, dockerJson, dockerStream, envLock, inspectEnv, keepEngineOn, LABEL, stats, withLock, workspaceKey, type ContainerState } from './docker.ts';
import { envDir, envMasker, envProjects, envUrl, flowProjects, forgetValues, isInstance, loadEnvSpec, projectName, readState } from './env.ts';
import { appendRunnerFile, linuxPath, readRunnerFile, RESULTS, runnerFile, runnerFiles } from './runner-file.ts';
import { applyPlan, applyScenario, isExclusive, ScenarioConfirm, seedScenario } from './scenarios.ts';
import { behaviorDrift, visualDrift } from './behavior.ts';
import { entranceOf, status, up } from './up.ts';
import { deviceFor, install, playOnPhone, reachHost } from './mobile.ts';
import { flowsVars, injection } from './vault.ts';
import { urlJournal, urlTap, type BrowserLogLine } from './urlenv.ts';
import type { BrowserHit } from '@laru/trace';

/** Playwright's version, then axe-core's: a new tag is a new image, built once on each machine */
export const RUNNER_IMAGE = 'laru/runner:1.64.1-axe4.14.0';
export const runsDir = (ws: Workspace) => join(stateDir(ws), 'runs');
/** A run and a flow are names, never paths: an id with a `/` or a `..` reached folders the runner writes (out/). */
const NAME = /^[\w-]+$/;
export const runDir = (ws: Workspace, id: string) => { if (!NAME.test(id)) throw new Error(`no run ${JSON.stringify(id)}`); return join(runsDir(ws), id); };
/** Where a run keeps one flow's evidence. */
export const flowDir = (ws: Workspace, id: string, slug: string) => { if (!NAME.test(slug)) throw new Error(`no flow ${JSON.stringify(slug)}`); return join(runDir(ws, id), 'flows', slug); };

/**
 * A variant of a flow: its name, the data the spec reads as `variant.data` (`carpeta: Informes; nivel: 2`) and, when it
 * is not the flow's, the scenario it starts from.
 */
export interface Variant { name: string; data: Record<string, string>; scenario?: string; /** its «Qué cambia» and «Se espera», as written */ what?: string; expected?: string }
/** A flow's Variantes rows, as the runner hands them to its spec: each one's name, its Datos split into keys and values, its Escenario. */
export const variantsOf = (rows: Row[]): Variant[] => rows.filter((r) => String(r.variant ?? '').trim()).map((r) => {
  const scenario = /scn:[\w-]+/.exec(String(r.scenario ?? ''))?.[0];
  return {
    name: String(r.variant).trim(),
    data: Object.fromEntries(String(r.data ?? '').split(';').map((x) => /^\s*([^:=]+?)\s*[:=]\s*(.*?)\s*$/.exec(x)).filter((m): m is RegExpExecArray => Boolean(m)).map((m) => [m[1], m[2]])),
    ...(scenario ? { scenario } : {}),
    ...(String(r.what ?? '').trim() ? { what: String(r.what).trim() } : {}),
    ...(String(r.expected ?? '').trim() ? { expected: String(r.expected).trim() } : {}),
  };
});
/**
 * The flows as the runner plays them: whole, or a flow with Variantes in parts. A variant that starts from a scenario
 * (its own, else the flow's) is a part of its own, so the scenario is seeded or applied again for it alone: a story
 * changes what its scenario left (Ana's password, a file moved), and the next variant would start from that. The
 * variants that start from none play together.
 */
export const partsOf = (flows: FlowSpec[]): FlowSpec[] => flows.flatMap((f) => {
  if (!f.variants?.length) return [f];
  const scn = (v: Variant) => v.scenario ?? f.scenario;
  const none = f.variants.filter((v) => !scn(v));
  return [...(none.length ? [{ ...f, scenario: undefined, variants: none }] : []), ...f.variants.filter((v) => scn(v)).map((v) => ({ ...f, scenario: scn(v), variants: [v] }))];
});

export interface FlowSpec { slug: string; id: string; title: string; spec: string; dir: string; exists: boolean; steps: Row[]; needs: string[]; /** the phone it plays on (ios, android, a device's name): its spec is then Maestro's */ device?: string; /** the native app installed before it plays */ app?: string; /** the scenario it starts from */ scenario?: string; /** its time limit (`timeout` in flow.md), in ms */ timeoutMs?: number; /** its browser window (`screen` in flow.md) */ screen?: { width: number; height: number }; /** its Variantes: the story played again whole with each one's data */ variants?: Variant[] }

/** Every flow of the documentation with the spec that plays it (`<flow dir>/<slug>.spec.ts`). */
export function listFlows(ws: Workspace): FlowSpec[] {
  return loadKnowledge(ws).pieces.filter((p) => p.type === 'flow').map((p) => {
    const slug = p.id.replace(/^flow:/, '');
    const device = p.meta?.device ? String(p.meta.device) : undefined, app = p.meta?.app ? String(p.meta.app) : undefined;
    const spec = join(p.dir, `${slug}${device ? '.maestro.yaml' : '.spec.ts'}`);
    const needs = p.meta?.needs;
    const scenario = p.meta?.scenario;
    const limit = parseLimit(p.meta?.timeout), screen = parseScreen(p.meta?.screen);
    return { slug, id: p.id, title: p.title, spec, dir: p.dir, exists: existsSync(join(ws.root, spec)), ...(device ? { device } : {}), ...(app ? { app } : {}), steps: (p.fields.steps ?? []) as Row[], needs: Array.isArray(needs) ? needs : needs ? [needs] : [], ...(scenario ? { scenario: String(Array.isArray(scenario) ? scenario[0] : scenario) } : {}), ...(limit ? { timeoutMs: limit } : {}), ...(screen ? { screen } : {}), ...(variantsOf((p.fields.variants ?? []) as Row[]).length ? { variants: variantsOf(p.fields.variants as Row[]) } : {}) };
  }).sort((a, b) => a.slug.localeCompare(b.slug));
}

export function readRun(ws: Workspace, id: string): RunInfo | null {
  if (!NAME.test(id)) return null;
  const f = join(runDir(ws, id), 'run.json');
  if (!existsSync(f)) return null;
  const r = JSON.parse(readFileSync(f, 'utf8')) as RunInfo;
  // A run whose process died mid-way did not fail or pass: it was interrupted.
  // A session has no process of its own: it stays open until stopped.
  if (r.status === 'running' && r.kind !== 'session' && !alive(r.pid)) { r.status = 'interrupted'; r.phase = 'done'; writeFileSync(f, JSON.stringify(r, null, 2)); }
  // a session saved before its result named its video: the video it kept, as a flow's result names its own
  const s = r.kind === 'session' ? r.results?.session : undefined;
  if (s && !s.video) { const v = ['webm', 'mp4'].map((x) => `flows/session/video.${x}`).find((x) => existsSync(join(runDir(ws, id), x))); if (v) s.video = v; }
  return r;
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/**
 * The session recording on an env, if one is open: its traffic is what a person is reading, so a run is not mixed into it.
 * An env of a flow or of one run is never shared, so it is never recording for someone else.
 */
export function recordingOn(ws: Workspace, env: string): RunInfo | undefined {
  if (isInstance(env)) return undefined;
  return listRuns(ws, 200).find((r) => r.kind === 'session' && r.phase === 'tests' && r.env === env && alive(r.pid));
}

export function listRuns(ws: Workspace, limit = 50): RunInfo[] {
  if (!existsSync(runsDir(ws))) return [];
  return readdirSync(runsDir(ws)).filter((d) => /^\d+$/.test(d)).sort((a, b) => Number(b) - Number(a)).slice(0, limit).map((d) => readRun(ws, d)).filter(Boolean) as RunInfo[];
}

export function nextId(ws: Workspace): string {
  mkdirSync(runsDir(ws), { recursive: true });
  const ids = readdirSync(runsDir(ws)).filter((d) => /^\d+$/.test(d)).map(Number);
  for (let n = (ids.length ? Math.max(...ids) : 0) + 1; ; n++) {
    try { mkdirSync(runDir(ws, String(n))); return String(n); } catch { /* taken by a concurrent start */ }
  }
}

export function readTrace(ws: Workspace, id: string, slug: string): Trace | null {
  const f = join(flowDir(ws, id, slug), 'trace.json');
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Trace) : null;
}

/** Every trace of a run: each flow's story and its other variants. */
export function runTraces(ws: Workspace, id: string): Trace[] {
  const r = readRun(ws, id);
  return Object.keys(r?.results ?? {}).flatMap((slug) => {
    const story = readTrace(ws, id, slug);
    const f = join(flowDir(ws, id, slug), 'variants.json');
    const variants = existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Trace[]) : [];
    return [...(story ? [{ ...story, story: story.story ?? true }] : []), ...variants];
  });
}

export function readEvents(ws: Workspace, id: string): RunnerEvent[] {
  return (readRunnerFile(runDir(ws, id), 'out/events.jsonl') ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l) as RunnerEvent);
}

type Route = { svc: string; ports: number[]; proto: string; net?: string; kind?: string };
const FRONT = /^(frontend|front|web|ui|portal|app|site|www)$/;
const urlOf = (r: { svc: string; ports: number[] }) => { const port = r.ports.includes(80) ? 80 : r.ports[0]; return `http://${r.svc}${port === 80 ? '' : `:${port}`}`; };
const httpRoutes = (ws: Workspace, env: string, run?: string): Route[] => {
  const f = join(envDir(ws, env), ...(run ? ['runs', run] : []), 'tap', 'routes.json');
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as { routes: Route[] }).routes.filter((r) => r.proto === 'http' && !r.kind && (!r.net || r.net === 'ks')) : [];
};

/** Where the browser starts: the env's web front (frontend, web, ui, portal…), else its first HTTP service. */
export function baseUrl(ws: Workspace, env: string, run?: string): string {
  const url = envUrl(ws, env);
  if (url) return url;
  const routes = httpRoutes(ws, env, run);
  const front = routes.find((r) => FRONT.test(r.svc)) ?? routes.find((r) => r.ports.includes(80)) ?? routes[0];
  return front ? urlOf(front) : 'http://frontend';
}

/**
 * In a joint env each flow starts on its own project's front: the project of the first service it needs, whose front
 * (by name, as baseUrl) or else first HTTP service. A flow needing no service keeps the env's base URL.
 */
export function baseUrls(ws: Workspace, env: string, run: string | undefined, flows: FlowSpec[], map: { nodes: Array<{ id: string; repo?: string }> } | null): Record<string, string> {
  const routes = httpRoutes(ws, env, run);
  const repoOf = new Map((map?.nodes ?? []).map((n) => [n.id.replace(/^svc:/, ''), n.repo]));
  const out: Record<string, string> = {};
  for (const f of flows) {
    const first = f.needs.find((n) => n.startsWith('svc:'));
    const repo = first && map?.nodes.find((n) => n.id === first)?.repo;
    if (!repo) continue;
    const mine = routes.filter((r) => repoOf.get(r.svc) === repo);
    const front = mine.find((r) => FRONT.test(r.svc) || FRONT.test(r.svc.replace(new RegExp(`^${repo}-`), ''))) ?? mine[0];
    if (front) out[f.slug] = urlOf(front);
  }
  return out;
}

export async function ensureRunner(onLine?: (l: string) => void): Promise<void> {
  const have = await docker(['image', 'inspect', RUNNER_IMAGE]).then(() => true, () => false);
  if (have) return;
  const dir = join(import.meta.dirname, '..', 'runner');
  const code = await dockerStream(['build', '--label', `${LABEL.tool}=runner`, '-t', RUNNER_IMAGE, dir], onLine ?? (() => undefined));
  if (code !== 0) throw new Error(`could not build ${RUNNER_IMAGE}`);
}

export interface RunOptions {
  env: string;
  flows?: string[];
  ephemeral?: boolean;
  retries?: number;
  pwTrace?: boolean;
  id?: string;
  /** false: run every flow even when its inputs did not change since it last passed */
  cache?: boolean;
  /** build the env's repo from its working copy (uncommitted changes included) */
  worktree?: boolean;
  /** runners playing at once; default `workers` in config.yaml, else what Docker's memory leaves room for */
  workers?: number;
  /** the person agreed to what applying the scenarios of these flows deletes on a persistent env (`confirmRun` says what) */
  confirm?: boolean;
  /** a chaos run (security chaos): what is down while it plays; kept apart from the flows' results, so their last one stays the last normal run */
  chaos?: string;
  onEvent?: (e: RunnerEvent | { e: 'phase'; phase: RunInfo['phase']; t: number }) => void;
}

const sha1 = (s: string | Buffer) => createHash('sha1').update(s).digest('hex');
const hashDir = (d: string): string => {
  if (!existsSync(d)) return '';
  const h = createHash('sha1');
  const walk = (x: string) => { for (const n of readdirSync(x).sort()) { const p = join(x, n); if (statSync(p).isDirectory()) walk(p); else h.update(`${relative(d, p)}\0`).update(readFileSync(p)); } };
  walk(d);
  return h.digest('hex');
};

/**
 * What a flow's result depends on: its spec, flow.md and support/, the runner and Laru's flow fixtures, the env's
 * definition, the images, mounted files and values of every service it needs or last went through, and the mock and
 * fault rules. The same key as a passed run means the result would be the same: the flow is reported cached instead
 * of played.
 */
export async function flowKeys(ws: Workspace, env: string, run: string | undefined, flows: FlowSpec[]): Promise<Record<string, string>> {
  const dir = run ? join(envDir(ws, env), 'runs', run) : envDir(ws, env);
  const compose = parse(readFileSync(join(dir, 'compose.yml'), 'utf8')) as { services: Record<string, any> };
  const normalized = existsSync(join(dir, 'normalized.json')) ? (JSON.parse(readFileSync(join(dir, 'normalized.json'), 'utf8')) as { services: Record<string, any> }) : { services: {} };
  const rules = existsSync(join(dir, 'tap', 'rules.json')) ? JSON.parse(readFileSync(join(dir, 'tap', 'rules.json'), 'utf8')) : {};
  delete rules.peers;
  const common = sha1([RUNNER_IMAGE, hashDir(join(import.meta.dirname, '..', '..', 'trace', 'src')), JSON.stringify(loadEnvSpec(ws, env)), JSON.stringify(rules), hashDir(join(ws.root, 'support'))].join('\0'));
  // service → what its container is made of: image (with its local id), mounted files, injected values.
  const bySvc = new Map<string, string>();
  const images = [...new Set(Object.values(compose.services).map((s) => String(s.image)))];
  const ids = await docker(['image', 'inspect', '-f', '{{.Id}}', ...images]).then((o) => o.trim().split('\n'), () => images);
  const idOf = new Map(images.map((im, i) => [im, ids[i] ?? im]));
  const infos = Object.entries(normalized.services).map(([name, sv]) => ({ name, built: Boolean(sv.build), interpolations: interpolations(sv), environment: Array.isArray(sv.environment) ? Object.fromEntries(sv.environment.map((e: string) => { const i = e.indexOf('='); return i < 0 ? [e, null] : [e.slice(0, i), e.slice(i + 1)]; })) : { ...(sv.environment ?? {}) } }));
  let g = null;
  try { g = loadGraph(ws); } catch { /* no map: values are keyed without readers */ }
  const inj = infos.length ? await injection(ws, env, infos, g) : { values: {} as Record<string, string> };
  for (const s of Object.values(compose.services)) {
    const name = s.labels?.[LABEL.service] ?? '';
    const binds = (s.volumes ?? []).filter((v: any) => v?.type === 'bind' && existsSync(v.source) && statSync(v.source).isFile()).map((v: any) => sha1(readFileSync(v.source)));
    const values = Object.entries(inj.values).filter(([k]) => k.startsWith(ksVar(name, ''))).sort().map(([k, v]) => `${k}=${sha1(v)}`);
    bySvc.set(name, sha1([idOf.get(String(s.image)), ...binds, ...values].join('\0')));
  }
  const last = new Map<string, string[]>();
  for (const f of flows) {
    const t = lastTrace(ws, f.slug);
    last.set(f.slug, (t?.participants ?? []).map((p) => p.id));
  }
  const out: Record<string, string> = {};
  for (const f of flows) {
    const names = [...new Set([...f.needs.map((n) => n.replace(/^[a-z]+:/, '')), ...(last.get(f.slug) ?? [])])].filter((n) => bySvc.has(n)).sort();
    const doc = join(ws.root, f.dir, 'flow.md');
    // the state it starts from is an input too: its scenario's setup and scenario.md
    const scn = f.scenario ? loadKnowledge(ws).byId.get(f.scenario) : undefined;
    const scnFiles = scn ? [join(ws.root, scn.dir, 'scenario.md'), join(ws.root, scn.dir, `${scn.id.replace(/^scn:/, '')}.setup.ts`)].filter((x) => existsSync(x)).map((x) => readFileSync(x)) : [];
    out[f.slug] = sha1([common, readFileSync(join(ws.root, f.spec)), existsSync(doc) ? readFileSync(doc) : '', ...names.map((n) => `${n}:${bySvc.get(n)}`), ...(f.scenario ? [f.scenario, ...scnFiles] : [])].join('\0')).slice(0, 16);
  }
  return out;
}

/** About what one runner (Chromium and the test) takes while it plays. */
export const RUNNER_BYTES = 600 * 2 ** 20;
/** runners playing at once, at most */
export const WORKERS_MAX = 3;
/**
 * How many runners play at once: as asked, else `workers` in config.yaml, else what 90 % of Docker's memory leaves
 * after every container running now, at about 600 MB each, between 1 and 3.
 */
export async function workersFor(asked?: number): Promise<number> {
  const set = asked ?? readConfig().workers;
  if (set) return Math.max(1, Math.floor(set));
  const total = Number((await docker(['info', '--format', '{{.MemTotal}}']).catch(() => '0')).trim()) || 0;
  const ids = (await docker(['ps', '-q']).catch(() => '')).split('\n').filter(Boolean);
  const used = (await stats(ids)).reduce((n, x) => n + x.memBytes, 0);
  return Math.max(1, Math.min(WORKERS_MAX, Math.floor((ADMIT_SHARE * total - used) / RUNNER_BYTES)));
}

/** The flows split into `n` runners of about the same length, by how long each took last time (longest first). */
export function splitFlows(ws: Workspace, flows: FlowSpec[], n: number): FlowSpec[][] {
  if (!flows.length) return [];
  const idx = join(runsDir(ws), 'index.jsonl');
  const ms = new Map<string, number>();
  if (existsSync(idx)) for (const l of readFileSync(idx, 'utf8').split('\n').filter(Boolean)) { const r = JSON.parse(l) as { flow: string; ms?: number }; if (r.ms) ms.set(r.flow, r.ms); }
  const out = Array.from({ length: Math.min(n, flows.length) }, () => ({ ms: 0, flows: [] as FlowSpec[] }));
  for (const f of [...flows].sort((a, b) => (ms.get(b.slug) ?? 30_000) - (ms.get(a.slug) ?? 30_000) || a.slug.localeCompare(b.slug))) {
    const least = out.reduce((a, b) => (b.ms < a.ms ? b : a));
    least.flows.push(f);
    least.ms += ms.get(f.slug) ?? 30_000;
  }
  return out.map((x) => x.flows);
}

/**
 * «Repetir fallidos»: the flows whose newest result in `env` (any env when none is given) failed unexpectedly or errored,
 * that still have a spec. A flow that only carries known deviations is green and is not repeated.
 */
export function failedFlows(ws: Workspace, env?: string): string[] {
  const idx = join(runsDir(ws), 'index.jsonl');
  const last = new Map<string, string>();
  if (existsSync(idx)) for (const l of readFileSync(idx, 'utf8').split('\n').filter(Boolean)) { const r = JSON.parse(l) as { flow: string; status: string; env?: string }; if (!env || r.env === env) last.set(r.flow, r.status); }
  const have = new Set(listFlows(ws).filter((f) => f.exists).map((f) => f.slug));
  return [...last].filter(([f, st]) => (st === 'failed' || st === 'error') && have.has(f)).map(([f]) => f).sort();
}

/** The story and the other variants of the last run that played a flow (not an error, not a cached reuse). */
export function lastTraces(ws: Workspace, slug: string): Trace[] {
  const idx = join(runsDir(ws), 'index.jsonl');
  if (!existsSync(idx)) return [];
  const r = readFileSync(idx, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { run: string; flow: string; status: string }).filter((x) => x.flow === slug && (x.status === 'passed' || x.status === 'failed')).at(-1);
  if (!r) return [];
  const read = (f: string) => { try { return JSON.parse(readFileSync(join(runDir(ws, r.run), 'flows', slug, f), 'utf8')); } catch { return undefined; } };
  return [...(read('trace.json') ? [read('trace.json') as Trace] : []), ...((read('variants.json') ?? []) as Trace[])];
}

/**
 * The known deviations that stopped failing: a step (of a story that was green) that failed before and passes now, a case
 * that failed with known deviations and passes. The flow's documentation says «hoy …» about each: it is now out of date.
 */
export function fixedOf(before: Trace[], now: Trace[]): string[] {
  const out: string[] = [];
  for (const p of before.filter((t) => t.status === 'failed' && isGreen(t))) {
    const n = now.find((t) => t.test === p.test);
    if (!n) continue;
    if (p.story) { for (const st of p.steps.filter((x) => x.status === 'failed')) if (n.steps.find((x) => x.title === st.title)?.status === 'passed') out.push(st.title); }
    else if (n.status === 'passed') out.push(p.test);
  }
  return out;
}

/** The trace of the last run a flow did not error in. */
function lastTrace(ws: Workspace, slug: string): Trace | null {
  const idx = join(runsDir(ws), 'index.jsonl');
  if (!existsSync(idx)) return null;
  const rows = readFileSync(idx, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { run: string; flow: string; status: string }).filter((r) => r.flow === slug && r.status !== 'error');
  const r = rows.at(-1);
  return r ? readTrace(ws, r.run, slug) : null;
}

/** Every string inside a JSON value through the masker; numbers, keys and structure stay. */
export const maskJson = <T>(v: T, m: Masker): T => (typeof v === 'string' ? m.text(v) : Array.isArray(v) ? v.map((x) => maskJson(x, m)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskJson(x, m)])) : v) as T;

/** A field's accessible name (or an attribute) that says it holds a secret: the masker's secret names, and a form's words for one. */
const SECRET_FIELD = new RegExp(`${MASK_KEYS.source}|contrase[ñn]a|\\bclaves?\\b|\\bpin\\b`, 'i');
/** A page snapshot's text field and what was typed into it: `- textbox "Ingresa tu contraseña" [ref=e5]: Passw0rd!x` */
const TEXTBOX = /^([ \t]*- textbox(?: "(?:[^"\\\n]|\\.)*")?(?: \[[^\]\n]*\])*):[ \t]*(\S.*)$/gm;
/**
 * The masker, plus what a page snapshot shows typed into a secret field (Playwright's error-context.md, an aria snapshot
 * in an error). A typed value is no vault secret, so only the field's name can say it is one; its mark is the one a
 * secret header with that value gets.
 */
export const withFields = (m: Masker): Masker => ({
  ...m, text: (s) => m.text(s.replace(TEXTBOX, (all, head: string, v: string) => (SECRET_FIELD.test(head) ? `${head}: ${m.headers({ password: v }).password}` : all))),
});

/**
 * The masker of what leaves the machine (shared evidence, the MCP's answers): on whatever `mask` says, with the values
 * of the env a run played on. An ephemeral run's own values go with it: then the env's, and the patterns, header names
 * and keys any masker knows.
 */
export function sharedMasker(ws: Workspace, env: string, run?: string): Masker {
  const own = run !== undefined && existsSync(join(envDir(ws, env), 'runs', run, 'tap', 'mask.json'));
  return withFields(envMasker(ws, env, own ? run : undefined, { allowMissing: true, always: true }));
}

/**
 * A trace masked as the tap masks at capture: headers by their names, a query by its keys, a body by its type, a
 * statement's result by its columns, every other string as text. What is masked already reads the same again.
 */
export function maskTrace(t: Trace, m: Masker): Trace {
  const type = (h?: Record<string, string>) => Object.entries(h ?? {}).find(([k]) => /^content-type$/i.test(k))?.[1];
  const body = (b: Exchange['req'], h?: Record<string, string>) =>
    (b?.text === undefined ? b : { ...b, text: m.body(b.text, type(h)) });
  const cell = (cols: string[]) => (v: string, i: number) =>
    (MASK_KEYS.test(cols[i] ?? '') && v !== 'NULL' ? '••••' : m.text(v));
  return {
    ...maskJson({ ...t, exchanges: [] }, m),
    exchanges: t.exchanges.map((e) => ({
      ...maskJson(e, m),
      ...(e.query !== undefined ? { query: m.query(e.query) } : {}),
      ...(e.reqHeaders ? { reqHeaders: m.headers(e.reqHeaders) } : {}),
      ...(e.resHeaders ? { resHeaders: m.headers(e.resHeaders) } : {}),
      ...(e.req ? { req: body(e.req, e.reqHeaders) } : {}),
      ...(e.res ? { res: body(e.res, e.resHeaders) } : {}),
      ...(e.result ? { result: { ...e.result, rows: e.result.rows.map((r) => r.map(cell(e.result!.cols))) } } : {}),
    })),
  };
}

/**
 * Each text file of a shared evidence, masked: a trace field by field (it no longer names Playwright's trace, which is
 * not shared), any other JSON value by value, the rest as text.
 */
export const evidenceMask = (m: Masker): EvidenceMask => (name, text) => {
  const trace = (t: Trace): Trace => ({ ...maskTrace(t, m), pwTrace: undefined });
  const json = (s: string) => {
    const v = JSON.parse(s);
    return name === 'trace.json' ? trace(v) : name === 'variants.json' ? (v as Trace[]).map(trace) : maskJson(v, m);
  };
  const line = (l: string) => { try { return JSON.stringify(json(l)); } catch { return m.text(l); } };
  if (name.endsWith('.jsonl')) return text.split('\n').filter(Boolean).map((l) => `${line(l)}\n`).join('');
  try { return JSON.stringify(json(text), null, text.includes('\n') ? 2 : undefined); } catch { return m.text(text); }
};

/**
 * A passed flow of a run as its shared evidence (evidence/<flow>/, which git takes to the team), masked whatever `mask`
 * says; `m`: the run's own masker, made while its values are there.
 */
export function shareRunEvidence(ws: Workspace, id: string, slug: string, m?: Masker): boolean {
  const r = readRun(ws, id);
  if (!r) return false;
  return shareEvidence(ws, id, slug, evidenceMask(m ?? sharedMasker(ws, r.env, r.ephemeral ? id : undefined)));
}

/** A flow of a run, failed or not, masked as shared evidence is into `<to>/<flow>/` (a CI job's artifact); its folder, or undefined. */
export function exportRunEvidence(ws: Workspace, id: string, slug: string, to: string): string | undefined {
  const r = readRun(ws, id);
  return r ? exportEvidence(ws, id, slug, evidenceMask(sharedMasker(ws, r.env, r.ephemeral ? id : undefined)), to) : undefined;
}

/**
 * The runner's own files, masked in place once it has stopped: its events, and the text Playwright leaves next to a
 * failed test (error-context.md quotes the page, typed values included, and the spec). Videos and screenshots cannot be
 * masked; they stay.
 */
export function maskOutput(out: string, masker: Masker): void {
  const m = withFields(masker);
  const events = readRunnerFile(out, 'events.jsonl');
  if (events !== undefined) writeFileSync(join(out, 'events.jsonl'), events.split('\n').filter(Boolean).map((l) => { try { return JSON.stringify(maskJson(JSON.parse(l), m)); } catch { return m.text(l); } }).join('\n') + '\n');
  for (const n of readdirSync(out).filter((x) => RESULTS.test(x))) {
    for (const p of runnerFiles(out, n)) {
      if (!/\.(md|txt|log|json|jsonl|html|xml|ya?ml|csv)$/i.test(p)) continue;
      const text = readRunnerFile(out, p) ?? '';
      // a JSON file is masked value by value: a secret JSON escapes (a quote, a backslash) would not match as text
      let json: unknown;
      try { json = p.endsWith('.json') ? JSON.parse(text) : undefined; } catch { json = undefined; }
      writeFileSync(join(out, p), json === undefined ? m.text(text) : JSON.stringify(maskJson(json, m)));
    }
  }
}

/** Every key each flow passed with, and the last run that proved it; a key that later failed is forgotten. */
export function passedKeys(ws: Workspace): Map<string, Map<string, string>> {
  const idx = join(runsDir(ws), 'index.jsonl');
  const out = new Map<string, Map<string, string>>();
  if (!existsSync(idx)) return out;
  for (const l of readFileSync(idx, 'utf8').split('\n').filter(Boolean)) {
    const r = JSON.parse(l) as { run: string; flow: string; status: string; key?: string };
    if (r.status === 'passed' && r.key) out.set(r.flow, (out.get(r.flow) ?? new Map()).set(r.key, r.run));
    // a failure with a key that once passed makes it unreliable; without a key nothing is known
    else if (r.status === 'failed') { if (r.key) out.get(r.flow)?.delete(r.key); else out.delete(r.flow); }
  }
  return out;
}

/**
 * `docker run -d` of the runner on an env's network, playing `specs` (workspace paths): the packages and the workspace
 * read-only, `out` writable, and the tap's journal (already masked; never mask.json) for the observed fixture.
 */
export function runnerArgs(ws: Workspace, env: string, runLabel: string | undefined, id: string, out: string, envFile: string, specs: string[]): string[] {
  const tap = join(envDir(ws, env), ...(runLabel ? ['runs', runLabel] : []), 'tap');
  // An env by URL has no network of Laru's: the runner goes out as any container does, and reaches this Mac by
  // host.docker.internal (an app on localhost, through KS_HOST_RULES); its browser keeps what it asked in /ks/out.
  const byUrl = Boolean(envUrl(ws, env));
  // A missing file would be mounted as an empty folder: the journal exists before the runner starts.
  if (!byUrl && !existsSync(join(tap, 'traffic.jsonl'))) writeFileSync(join(tap, 'traffic.jsonl'), '', { mode: 0o600 });
  // It runs as whoever runs Laru, as the tap does: on Linux what root writes in `out` could be neither masked nor deleted.
  const user = process.getuid ? ['--user', `${process.getuid()}:${process.getgid!()}`] : [];
  return ['run', '-d', '--init', '--shm-size=1g', ...user, ...(byUrl ? ['--add-host', 'host.docker.internal:host-gateway'] : ['--network', projectName(ws, env, runLabel)]),
    '--label', `${LABEL.workspace}=${workspaceKey(ws)}`, '--label', `${LABEL.app}=${ws.app}`, '--label', `${LABEL.env}=${env}`, '--label', `${LABEL.run}=${id}`, '--label', `${LABEL.service}=runner`,
    '-v', `${join(import.meta.dirname, '..', '..')}:/ks/packages:ro`, '-v', `${ws.root}:/ks/ws:ro`, '-v', `${out}:/ks/out`,
    // The runner is untrusted code: the state folder (.laru, or its old name in a workspace made before the rename)
    // holds the env's mask.json (every secret value) and the scenarios' states. An empty tmpfs hides it; `out` and the
    // tap files are mounted on their own, above.
    '--tmpfs', `/ks/ws/${basename(stateDir(ws))}:size=1m`,
    ...(byUrl ? [] : ['-v', `${join(tap, 'traffic.jsonl')}:/ks/tap/traffic.jsonl:ro`, '-v', `${join(tap, 'rules.json')}:/ks/tap/rules.json:ro`]),
    // the env's mailbox, for the `mail` and `sms` fixtures: a file only an env with a sink has (the codes in it are the ones a test needs)
    ...(existsSync(join(tap, 'mail', 'messages.jsonl')) ? ['-v', `${join(tap, 'mail', 'messages.jsonl')}:/ks/tap/messages.jsonl:ro`] : []),
    '--env-file', envFile,
    RUNNER_IMAGE, 'npx', 'playwright', 'test', '-c', '/ks/packages/trace/src/playwright.config.ts', ...specs.map((sp) => `/ks/ws/${linuxPath(sp)}`)];
}

/**
 * Starts a runner and answers its container's id. Its KS_* values (`vars`, `KEY=value` lines) reach it through a 0600
 * file that docker reads (`--env-file`) and that is gone as soon as docker returns: never on a command line, never in
 * the environment of a process that stays.
 */
export async function startRunner(ws: Workspace, env: string, runLabel: string | undefined, id: string, out: string, envFile: string, vars: string, specs: string[]): Promise<string> {
  // what can fail before docker runs goes first: the values are written only once nothing is left between them and their removal
  const args = runnerArgs(ws, env, runLabel, id, out, envFile, specs);
  // HOME: the uid it runs as has none in the image, and npx and the browsers write in theirs
  writeFileSync(envFile, `HOME=/tmp\n${vars}`, { mode: 0o600 });
  // A joint env has a network per project: the runner also joins the first project's, before it starts, so it reaches by
  // name what a flow reaches in that project's own env (its mocks' admin ports, its browser's hosts). Only the first: a
  // name both projects have (edge) would lead to one or the other as the DNS answers.
  // Known limit: a later project's flow calling its own services by a name the tap does not expose still misses; the upgrade
  // joins the runner to the network of the project each flow's front belongs to.
  try {
    // Known limit: an env with no file of its own (only in tests: up has read it) is not a joint one
    const first = (() => { try { return loadEnvSpec(ws, env).join?.[0]; } catch { return undefined; } })();
    if (!first) return (await docker(args)).trim();
    const c = (await docker(['create', ...args.slice(2)])).trim();
    try {
      await docker(['network', 'connect', `${projectName(ws, env, runLabel)}-${loadEnvSpec(ws, first).from!.repo}`, c]);
      await docker(['start', c]);
    } catch (e) { await docker(['rm', '-f', c]).catch(() => ''); throw e; }
    return c;
  } finally { rmSync(envFile, { force: true }); }
}

/**
 * A flow that names a scenario has it applied before it plays, and on a persistent env that puts its stores back to a
 * snapshot: the rows of today are lost. Like «Aplicar» it says what, and waits for `confirm`. An ephemeral env has
 * nothing to lose (and refuses such flows later); an env that is down is told in general words, since it has no stores
 * to describe yet. It asks even when every flow turns out cached: it cannot know before the env is up.
 */
export async function confirmRun(ws: Workspace, o: Pick<RunOptions, 'env' | 'flows' | 'ephemeral' | 'confirm'>): Promise<void> {
  // a flow's environment is made to be played on: its scenario goes in without asking
  // an env by URL takes no scenario (runFlows says why): there is nothing to ask
  if (o.confirm || o.ephemeral || isInstance(o.env) || envUrl(ws, o.env) || !loadEnvSpec(ws, o.env).persistent) return;
  const all = listFlows(ws);
  const picked = o.flows?.length ? all.filter((f) => o.flows!.includes(f.slug) || o.flows!.includes(f.id)) : all;
  // only an exclusive scenario is restored (and loses the rows of today); the others are seeded beside what is there, and nothing is asked
  const scns = [...new Set(partsOf(picked).filter((f) => f.exists && f.scenario && isExclusive(ws, f.scenario)).map((f) => f.scenario!))];
  if (!scns.length) return;
  const ready = (await status(ws, o.env)).state === 'ready';
  const said = ready ? await Promise.all(scns.map(async (s) => `${s}: ${(await applyPlan(ws, s, { env: o.env })).text}`))
    : [`${o.env} está parado y se levanta para jugar los flujos: ${scns.join(', ')} se aplican antes del flujo que parte de cada uno, y lo que se restaura desde una instantánea pierde las filas de hoy.`];
  throw new ScenarioConfirm(said.join('\n'));
}

/**
 * A runner on an env by URL: its browser keeps what it asks (KS_RECORD), takes the certificate a QA's own CA signed
 * (this Mac trusts it; the runner's Chromium does not know it), and finds an app on this Mac's localhost through
 * host.docker.internal, its address unchanged so its cookies and CORS stay as they are (measured in the runner image).
 */
const URL_RUNNER = (i: number) => `KS_RECORD=/ks/out/hits-${i}.jsonl\nKS_CONSOLE=/ks/out/console-${i}.jsonl\nKS_IGNORE_HTTPS_ERRORS=1\nKS_HOST_RULES=MAP localhost host.docker.internal, MAP *.localhost host.docker.internal, MAP 127.0.0.1 host.docker.internal\n`;

/** Plays the flows and writes their evidence. Resolves with the finished run; never throws for a failing test. */
export async function runFlows(ws: Workspace, o: RunOptions): Promise<RunInfo> {
  await confirmRun(ws, o); // before the run has a folder: a question is not a run
  const id = o.id ?? nextId(ws);
  const dir = runDir(ws, id);
  mkdirSync(join(dir, 'out'), { recursive: true });
  const all = listFlows(ws);
  const picked = o.flows?.length ? o.flows.map((f) => all.find((x) => x.slug === f || x.id === f) ?? (() => { throw new Error(`no flow ${f}; flows are ${all.map((x) => x.slug).join(', ')}`); })()) : all.filter((f) => f.exists);
  const missing = picked.filter((f) => !f.exists);
  const run: RunInfo = { id, env: o.env, ephemeral: Boolean(o.ephemeral), flows: picked.map((f) => f.slug), phase: 'queued', status: 'running', startedAt: new Date().toISOString(), pid: process.pid, results: {}, videoOffsetMs: readConfig().videoOffsetMs, ...(o.chaos ? { chaos: o.chaos } : {}) };
  const hold = readConfig().stepHoldMs; // a recorded story's pause at the end of each step
  const pace = readConfig().storyPaceMs; // and before each action; unset, the runner's own
  const save = () => writeFileSync(join(dir, 'run.json'), JSON.stringify(run, null, 2));
  const phase = (p: RunInfo['phase']) => { run.phase = p; save(); o.onEvent?.({ e: 'phase', phase: p, t: Date.now() }); };
  const born = Date.now();
  let since = 0; // when the env's part, then the evidence's, began
  /** Adds a span to where the run's time went (several runners add theirs: their work, not the wall clock). */
  const timed = async <T>(part: keyof NonNullable<RunInfo['timings']>, f: () => Promise<T>): Promise<T> => {
    const t0 = Date.now();
    try { return await f(); } finally { (run.timings ??= {})[part] = (run.timings[part] ?? 0) + Date.now() - t0; }
  };
  save();
  // a session is recording on this env: the run waits for it to be saved, and says so
  const rec = o.ephemeral ? undefined : recordingOn(ws, o.env);
  if (rec && !missing.length) {
    run.waiting = rec.id; run.note = `Espera a la sesión ${rec.id}: ${o.env} graba lo que haces y un run se mezclaría con ello.`; save();
    while (recordingOn(ws, o.env)) await new Promise((r) => setTimeout(r, 2000));
    delete run.waiting; run.note = `Esperó a que se guardara la sesión ${rec.id}.`; save();
  }
  if (missing.length) { run.status = 'error'; run.error = `no spec for ${missing.map((f) => f.slug).join(', ')}: laru flow scaffold ${missing[0].id}`; run.phase = 'done'; run.endedAt = new Date().toISOString(); save(); return run; }

  const runLabel = o.ephemeral ? id : undefined;
  /** the masker of the evidence git shares, made while the run's values are there (an ephemeral run's go with it) */
  let share: Masker | undefined;
  const runners = new Set<string>();
  // A flow that needs a project the env does not run is reported, not played.
  let graph = null;
  try { graph = loadGraph(ws); } catch { /* no map: no project is known */ }
  // An env by URL is the whole app at that address, whichever projects make it; its data live where it does, so no
  // scenario is put in them and a flow that starts from one is reported, not played.
  const byUrl = envUrl(ws, o.env);
  if (byUrl) for (const f of picked) {
    // the flow's own scenario, or one its variants start from
    const scns = [...new Set(partsOf([f]).flatMap((x) => (x.scenario ? [x.scenario] : [])))];
    if (scns.length) { run.results[f.slug] = { status: 'error' }; run.error = [run.error, `${f.slug} starts from ${scns.join(', ')}, and ${o.env} is the app at ${byUrl}, whose data Laru cannot put a scenario in`].filter(Boolean).join('. '); }
  }
  if (byUrl && picked.every((f) => run.results[f.slug])) { run.status = 'error'; run.phase = 'done'; run.endedAt = new Date().toISOString(); save(); return run; }
  if (ws.repos.length > 1 && !byUrl) {
    const has = (() => { try { return envProjects(ws, o.env); } catch { return []; } })();
    for (const f of picked) {
      const lacks = flowProjects(graph, f).filter((r) => !has.includes(r));
      if (lacks.length) { run.results[f.slug] = { status: 'error' }; run.error = [run.error, `${f.slug} necesita ${lacks.join(' y ')}; ${o.env} no lo tiene`].filter(Boolean).join('. '); }
    }
    if (picked.every((f) => run.results[f.slug])) { run.status = 'error'; run.phase = 'done'; run.endedAt = new Date().toISOString(); save(); return run; }
  }
  try {
    await withLock(`run ${id}`, async () => {
      // up: an ephemeral env of its own, or the persistent one, started if it is not ready.
      (run.timings ??= {}).waiting = Date.now() - born;
      since = Date.now();
      phase('up');
      // an env by URL is not brought up: `up` says so, and why, when it does not answer
      if (byUrl) urlTap(ws, o.env);
      if (o.ephemeral) await up(ws, { env: o.env, run: id, worktree: o.worktree });
      else if (o.worktree || (await status(ws, o.env)).state !== 'ready') await up(ws, { env: o.env, worktree: o.worktree });
      // an env that was up already (by an older Laru, or WSL's loop ended): its engine's distribution stays on too
      else await keepEngineOn();
      await ensureRunner();
      run.timings.env = Date.now() - since;
      const st = readState(ws, o.env);
      if (st?.sources ?? st?.source) { run.sources = st.sources ?? [st.source!]; save(); }

      // Flows whose inputs are the same as when they last passed are reported, not played.
      const keys = await flowKeys(ws, o.env, runLabel, picked).catch(() => ({} as Record<string, string>));
      if (o.cache !== false) {
        const passed = passedKeys(ws);
        for (const f of picked) {
          const from = keys[f.slug] && passed.get(f.slug)?.get(keys[f.slug]);
          if (from) run.results[f.slug] = { status: 'cached', cachedFrom: from };
        }
      }
      const toRun = picked.filter((f) => !run.results[f.slug]);
      if (!toRun.length) { run.status = Object.values(run.results).some((r) => r.status === 'error') ? 'error' : 'passed'; return; }

      // tests: the runner joins the env's network; values reach it through a 0600 env file deleted right after.
      phase('tests');
      // The flows that start as the env is go first, split among runners playing at once, and with them each flow whose scenario is
      // seeded: its setup is played under the flow's own name, nothing is put back, so they play beside the others. Then each flow
      // whose scenario is exclusive, alone, with the scenario applied (restored) right before it: an apply resets stores under
      // whatever else is playing.
      // Known limit: a runner per scenario flow (a few seconds each); one per scenario when its flows no longer share what
      // they change. A setup played again between them shows as an unknown participant at the edge of a window.
      // a flow whose variants start from other scenarios plays as one part per scenario, each with its own variants
      const parts = partsOf(toRun);
      // a flow on a phone plays on its device, after the browser's, one at a time: a device plays one flow at once
      const phone = parts.filter((f) => f.device), web = parts.filter((f) => !f.device);
      const plain = web.filter((f) => !f.scenario), withScenario = web.filter((f) => f.scenario).sort((a, b) => a.scenario!.localeCompare(b.scenario!));
      const exclusive = withScenario.filter((f) => isExclusive(ws, f.scenario!)), seeded = withScenario.filter((f) => !isExclusive(ws, f.scenario!));
      if (o.ephemeral && exclusive.length) throw new Error(`${[...new Set(exclusive.map((f) => f.scenario))].join(', ')}: an exclusive scenario applies on a persistent env; run these flows without --ephemeral`);
      const shards = splitFlows(ws, plain, plain.length > 1 ? await workersFor(o.workers) : 1);
      const units: Array<{ scn: string; seed: boolean; flows: FlowSpec[]; phone?: boolean }> = [...shards.map((flows) => ({ scn: '', seed: false, flows })), ...seeded.map((f) => ({ scn: f.scenario!, seed: true, flows: [f] })), ...exclusive.map((f) => ({ scn: f.scenario!, seed: false, flows: [f] })),
        ...phone.map((f) => ({ scn: f.scenario ?? '', seed: Boolean(f.scenario && !isExclusive(ws, f.scenario)), flows: [f], phone: true }))];
      const perFlow = loadEnvSpec(ws, o.env).join ? baseUrls(ws, o.env, runLabel, toRun, graph?.map ?? null) : {};
      // each flow's own limit (`timeout` in flow.md), keyed by its spec file's name; a flow with none keeps KS_TIMEOUT_MS
      const limits = Object.fromEntries(toRun.filter((f) => f.timeoutMs).map((f) => [f.slug, f.timeoutMs]));
      const screens = Object.fromEntries(toRun.filter((f) => f.screen).map((f) => [f.slug, f.screen]));
      // each runner's variants, keyed by its spec's name: its story is played once for each, whole, with the scenario that runner applies
      const variantsOfUnit = (u: (typeof units)[number]) => Object.fromEntries(u.flows.filter((f) => f.variants?.length).map((f) => [f.slug, f.variants]));
      let masker = withFields(envMasker(ws, o.env, runLabel));
      // the runner can swap these two for links while it plays: they are only ever appended to through appendRunnerFile
      const out = join(dir, 'out');
      // A link where a file of ours should be, or a line that is not JSON, costs that line, not the run (these run in timers and stream callbacks).
      let lost = 0;
      const log = (text: string) => { try { appendRunnerFile(out, 'runner.log', text); } catch { lost++; } };
      const runnerIps: string[] = [];
      /** which runner played each test, from whose events file it came */
      const unitOf = new Map<string, number>();
      // Each runner writes its own events file; this one process copies them into events.jsonl (the live view and the
      // evidence read that one) and says which runner played each test. What a runner writes is raw (a failed expect
      // prints its values): every line is masked before anyone sees it, and the files themselves once it is done.
      const seenBy: number[] = [];
      const pump = () => units.forEach((_, i) => {
        const lines = (readRunnerFile(out, `events-${i}.jsonl`) ?? '').split('\n').filter(Boolean);
        for (const l of lines.slice(seenBy[i] ?? 0)) {
          try {
            const e = JSON.parse(l) as RunnerEvent;
            appendRunnerFile(out, 'events.jsonl', l + '\n');
            if (e.e === 'test-begin') unitOf.set(e.test, i);
            o.onEvent?.(maskJson(e, masker));
          } catch { lost++; }
        }
        seenBy[i] = lines.length;
      });
      let exit = 0;
      const play = async (i: number, u: (typeof units)[number]) => {
        let given = '', ids: Array<{ name: string; username?: string; email?: string; password?: string }> = [];
        if (u.scn && u.seed) {
          log(`laru: seeding ${u.scn} for ${u.flows[0].slug}\n`);
          const a = await timed('scenario', () => seedScenario(ws, u.scn, { env: o.env, run: runLabel, as: `${id}-seed${i}`, out: join(dir, 'seed', String(i)) }));
          rmSync(join(dir, 'seed', String(i)), { recursive: true, force: true });
          ids = a.identities;
          given = `KS_SCENARIO_JSON=${JSON.stringify({ scenario: u.scn, identities: a.identities })}\n`;
        } else if (u.scn) {
          log(`laru: applying ${u.scn} for ${u.flows.map((f) => f.slug).join(', ')}\n`);
          const a = await timed('scenario', () => applyScenario(ws, u.scn, { env: o.env, confirm: true })); // said yes in `confirmRun`, or the env keeps nothing
          ids = a.identities;
          given = `KS_SCENARIO_JSON=${JSON.stringify({ scenario: u.scn, identities: a.identities })}\n`;
        }
        if (u.phone) { exit = Math.max(exit, await onPhone(i, u.flows[0], ids)); return; }
        const runner = await timed('runner', async () => startRunner(ws, o.env, runLabel, id, out, join(dir, `.runner-${i}.env`), `KS_RUN=${id}\nKS_BASE_URL=${baseUrl(ws, o.env, runLabel)}\n${Object.keys(perFlow).length ? `KS_BASE_URLS_JSON=${JSON.stringify(perFlow)}\n` : ''}${Object.keys(limits).length ? `KS_FLOW_TIMEOUTS_JSON=${JSON.stringify(limits)}\n` : ''}${Object.keys(screens).length ? `KS_FLOW_SCREENS_JSON=${JSON.stringify(screens)}\n` : ''}${Object.keys(variantsOfUnit(u)).length ? `KS_VARIANTS_JSON=${JSON.stringify(variantsOfUnit(u))}\n` : ''}KS_FLOW_VARS_JSON=${JSON.stringify(await flowsVars(ws))}\nKS_RETRIES=${o.retries ?? 0}\n${hold ? `KS_STEP_HOLD_MS=${hold}\n` : ''}${pace !== undefined ? `KS_STORY_PACE_MS=${pace}\n` : ''}${o.pwTrace ? 'KS_PW_TRACE=1\n' : ''}KS_EVENTS=/ks/out/events-${i}.jsonl\n${i ? `KS_RESULTS=/ks/out/results-${i}\nKS_SHARD=${i}\n` : ''}${byUrl ? URL_RUNNER(i) : ''}${given}`, u.flows.map((f) => f.spec)));
        runners.add(runner);
        const [raw] = await dockerJson<any[]>(['inspect', runner]);
        runnerIps[i] = Object.values(raw.NetworkSettings?.Networks ?? {}).map((n: any) => n.IPAddress).find(Boolean) ?? '';
        const tag = units.length > 1 ? `[${i}] ` : '';
        const follow = dockerStream(['logs', '-f', runner], (l) => log(tag + masker.text(l) + '\n'));
        exit = Math.max(exit, Number((await timed('playing', () => docker(['wait', runner]))).trim()));
        await follow;
        await docker(['rm', '-f', runner]).catch(() => undefined);
        runners.delete(runner);
      };
      /**
       * A flow on its phone: the device ready (booted when off), its app installed when it names one, the env's entrance
       * reachable from it, then each play (its story, or each variant) with BASE_URL, the scenario's accounts and the
       * variant's data as Maestro's variables.
       */
      const onPhone = async (i: number, f: FlowSpec, ids: Array<{ username?: string; email?: string; password?: string }>) => {
        const entrance = (byUrl ?? await entranceOf(ws, o.env)).replace(/\/$/, '');
        // the scenario's accounts by number (USER_2…), the first as USER, PASSWORD and EMAIL
        const accounts = Object.fromEntries(ids.flatMap((a, k) => {
          const n = k ? `_${k + 1}` : '';
          return [[`USER${n}`, a.username ?? a.email], [`PASSWORD${n}`, a.password], [`EMAIL${n}`, a.email]].filter((x): x is [string, string] => Boolean(x[1]));
        }));
        // `device: ios, android`: the whole story on each phone, each phone a play of its own (named like a variant)
        const wants = f.device!.split(/\s*,\s*/).filter(Boolean);
        let code = 0;
        for (const [d, want] of wants.entries()) {
          const device = await deviceFor(want, log);
          log(`laru: ${f.slug} plays on ${device.name} (${device.platform})\n`);
          if (f.app) {
            const [repo, rest] = f.app.includes(':') ? [f.app.slice(0, f.app.indexOf(':')), f.app.slice(f.app.indexOf(':') + 1)] : ['', f.app];
            const app = repo && ws.checkouts[repo] ? join(ws.checkouts[repo], rest) : join(ws.root, f.app);
            log(`laru: installing ${f.app} on ${device.name}\n`);
            await install(device, app);
          }
          await reachHost(device, entrance);
          const plays = (f.variants?.length ? f.variants : [undefined]).map((v, k) => {
            const name = [v?.name, wants.length > 1 ? device.name : undefined].filter(Boolean).join(' · ');
            return {
              test: `${f.slug}-${i}-${d}-${k}`, title: name ? `${f.title} · ${name}` : f.title, ...(name ? { variant: name } : {}),
              yaml: join(ws.root, f.spec), file: `/ws/${f.spec}`, vars: { BASE_URL: entrance, PLATFORM: device.platform, ...accounts, ...(v?.data ?? {}) }, ...(f.timeoutMs ? { timeoutMs: f.timeoutMs } : {}),
            };
          });
          code = Math.max(code, await playOnPhone({ device, out, events: `events-${i}.jsonl`, results: `results-${900 + i}`, plays, ffmpeg: FFMPEG, log }));
        }
        return code;
      };
      const tick = setInterval(pump, 400);
      const t0 = Date.now();
      try {
        // plain and seeded units play at once, a few runners at a time; exclusive scenarios play alone, one after the other, at the end
        const together = units.map((u, i) => [u, i] as const).filter(([u]) => !u.phone && (!u.scn || u.seed));
        const width = Math.max(shards.length, await workersFor(o.workers), 1);
        const queue = [...together];
        await Promise.all(Array.from({ length: Math.min(width, queue.length) }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await play(next[1], next[0]); }));
        for (const [i, u] of units.entries()) if (!u.phone && u.scn && !u.seed) await play(i, u);
        for (const [i, u] of units.entries()) if (u.phone) await play(i, u);
      } finally {
        clearInterval(tick);
        // the last lines may have landed after the last tick; the raw per-runner files go once copied
        pump();
        units.forEach((_, i) => rmSync(join(dir, 'out', `events-${i}.jsonl`), { force: true }));
      }
      // what each runner's browser asked an env by URL, and what its pages said: the env's journals, as the tap would have written them, from that runner
      if (byUrl) {
        const journal = urlJournal(ws, o.env);
        units.forEach((_, i) => {
          for (const l of (readRunnerFile(out, `hits-${i}.jsonl`) ?? '').split('\n').filter(Boolean)) { try { journal.add(JSON.parse(l) as BrowserHit, runnerIps[i] ?? ''); } catch { lost++; } }
          for (const l of (readRunnerFile(out, `console-${i}.jsonl`) ?? '').split('\n').filter(Boolean)) { try { journal.log(JSON.parse(l) as BrowserLogLine); } catch { lost++; } }
          for (const f of [`hits-${i}.jsonl`, `console-${i}.jsonl`]) rmSync(join(out, f), { force: true });
        });
        await journal.close();
      }
      if (lost) run.error = [run.error, `${lost} line(s) the runner wrote could not be kept: its events or log file is a link, or a line is not JSON`].filter(Boolean).join('. ');
      if (units.length > 1) log(`laru: ${shards.length} runner(s) at once for ${plain.length} flow(s), ${seeded.length} seeded with their scenario beside them, then ${exclusive.length} exclusive\n`);
      const t1 = Date.now();
      // what a mail or SMS sink learned while the tests ran (its codes, its links' tokens) is masked in everything the run kept: the masker made at the start did not know it
      masker = withFields(envMasker(ws, o.env, runLabel));
      share = sharedMasker(ws, o.env, runLabel);
      maskOutput(out, masker);

      // evidence: the window's traffic, SQL, Kafka and logs, masked, assembled per flow.
      since = Date.now();
      phase('evidence');
      // ponytail: a fixed wait for the last export of the services' SDKs (Laru sets them to every 500 ms) and the collector's flush; poll the file if a run ever misses its last spans
      if (loadEnvSpec(ws, o.env).otel) await new Promise((r) => setTimeout(r, 1500));
      const captured = await capture(ws, o.env, runLabel, t0 - 1000, t1 + 2000, masker, dir);
      const ev = readEvents(ws, id);
      if (exit !== 0 && !ev.some((e) => e.e === 'test-end')) throw new Error(`the runner exited with ${exit} before any test ran; see .laru/runs/${id}/out/runner.log`);
      // what the data held as the flows ended (only once a test played: a run that never started left nothing of its own) (tables, queues, files, mail, variables): the flow's data screens show it with the env off
      if (!byUrl) await recordState(ws, o.env, runLabel, dir, masker).catch((e: Error) => {
        // the run says it could not keep them, so no older run's data stand in for its own
        recordFailure(dir, o.env, e.message);
        log(`laru: the data's final state could not be kept: ${e.message}\n`);
      });
      let map = null;
      try { map = loadGraph(ws).map; } catch { /* no map: participants keep their names */ }
      // Each recorded story's own offset, from the marker it drew at a known instant (ffmpeg).
      const offsets: Record<string, number> = {};
      for (const e of ev) {
        if (e.e !== 'marker') continue;
        const end = ev.find((x) => x.e === 'test-end' && x.test === e.test) as { video?: string } | undefined;
        const v0 = ev.find((x) => x.e === 'video-t0' && x.test === e.test)?.t;
        const video = end?.video && runnerFile(out, relative('/ks/out', end.video));
        if (!video || v0 === undefined) continue;
        const frame = await firstMagenta(video).catch(() => null);
        if (frame) offsets[e.test] = Math.round(e.t - v0 - frame);
      }
      for (const e of ev) if (e.e === 'test-begin' && e.file.endsWith('.maestro.yaml')) offsets[e.test] ??= 0;
      run.videoOffsets = offsets;
      // The test's other screens, each with its own video and marker: where its clock stands against the trace's, the same way.
      const screenOffsets: Record<string, number> = {};
      for (const e of ev) {
        if (e.e !== 'test-end') continue;
        for (const s of e.screens ?? []) {
          const video = s.video && runnerFile(out, relative('/ks/out', s.video));
          if (!video || s.t0 === undefined || s.marker === undefined) continue;
          const frame = await firstMagenta(video).catch(() => null);
          if (frame) screenOffsets[`${e.test}|${s.name}`] = Math.round(s.marker - s.t0 - frame);
        }
      }
      await encodeRecorded(out, ev);
      const observed: Array<{ s: string; p: string; o: string }> = [];
      for (const f of toRun) {
        const mine = new Set(ev.filter((b) => b.e === 'test-begin' && b.file.endsWith(`/${basename(f.spec)}`)).map((b) => (b as { test: string }).test));
        const fileEv = ev.filter((e) => !('test' in e) || mine.has(e.test));
        const expected = Object.fromEntries(f.steps.map((s, i) => [i + 1, String(s.expected ?? '')]));
        // Every test of the run bounds the windows; only this flow's become its traces.
        const { traces, observed: obs } = assemble({ run: id, flow: f.slug, env: o.env, only: (t) => mine.has(t), stepsTotal: f.steps.length, concurrent: units.filter((u) => !u.phone && (!u.scn || u.seed)).length > 1, phone: Boolean(f.device), events: ev, traffic: captured.traffic, sql: captured.sql, kafka: captured.kafka, logs: captured.logs, spans: captured.spans, peers: captured.peers, runnerIp: runnerIps[0], runnerIps, runnerIpOf: (t) => runnerIps[unitOf.get(t) ?? 0], gatewayIp: captured.gateways[0], gatewayIps: captured.gateways, hybrid: loadEnvSpec(ws, o.env).hybrid, map: map ?? undefined, videoOffsetMs: run.videoOffsetMs, offsets, screenOffsets, expected });
        observed.push(...obs);
        // variants played by several runners come back in the order they ran: they go in the order flow.md declares them
        const declared = (t: Trace) => { const i = f.variants?.findIndex((v) => v.name === t.variant) ?? -1; return i < 0 ? Infinity : i; };
        traces.sort((a, b) => declared(a) - declared(b));
        const story = traces.find((t) => fileEv.some((e) => e.e === 'test-begin' && e.title === t.test && e.story)) ?? traces[0];
        keepEvidence(dir, f.slug, traces, story);
        // the story against the flow's approved behavior, when it has one
        const drift = story ? (() => { try { return behaviorDrift(ws, id, f.slug); } catch { return null; } })() : null;
        // and its step screenshots against the approved ones
        const visual = story ? (() => { try { return visualDrift(ws, id, f.slug); } catch { return null; } })() : null;
        const fixed = fixedOf(lastTraces(ws, f.slug), traces);
        // «verde»: every test played and only its known deviations (`// app:`) failed; that counts as passed, with how many it carries
        const known = traces.reduce((n, t) => n + (t.status === 'failed' ? (t.failure?.known ?? 0) : 0), 0);
        // how many mail or SMS the story's app sent: `laru check` asks a flow that provokes them to check them
        const msg = (story?.exchanges ?? []).filter((x) => x.msg && !x.msg.cb).length;
        // a flow with Variantes passes when every one of them does; each says how it went
        const played = traces.filter((t) => t.variant).map((t) => ({ name: t.variant!, status: isGreen(t) ? 'passed' as const : t.status, ms: t.durationMs, ...(t.failure ? { failedStep: t.failure.step } : {}) }));
        run.results[f.slug] = { status: !traces.length ? 'error' : traces.every(isGreen) ? 'passed' : 'failed', ...(played.length ? { variants: played } : {}), ...(known ? { known } : {}), ...(fixed.length ? { fixed } : {}), ms: traces.reduce((s, t) => s + t.durationMs, 0), steps: story?.steps.length, failedStep: story?.failure?.step, trace: story ? `flows/${f.slug}/trace.json` : undefined, video: story?.video ? `flows/${f.slug}/${story.video}` : undefined, ...(drift ? { drift: drift.drifts.length } : {}), ...(visual ? { visual: visual.steps.filter((x) => x.drift).length } : {}) };
        if (!o.chaos) appendFileSync(join(runsDir(ws), 'index.jsonl'), JSON.stringify({ run: id, flow: f.slug, status: run.results[f.slug].status, ms: run.results[f.slug].ms, at: run.startedAt, key: keys[f.slug], env: o.env, ...(msg ? { msg } : {}), ...(known ? { known } : {}), ...(fixed.length ? { fixed } : {}) }) + '\n');
      }
      recordObserved(ws, id, observed);
      // What the runner leaves of media is never served (/api/run-file serves flows/ and raw/ only): it goes.
      for (const r of readdirSync(out).filter((n) => RESULTS.test(n))) dropRawMedia(join(out, r));
      const results = Object.values(run.results);
      run.status = results.some((r) => r.status === 'error') ? 'error' : results.some((r) => r.status === 'failed') ? 'failed' : 'passed';
    }, () => o.onEvent?.({ e: 'phase', phase: 'queued', t: Date.now() }), envLock(ws, o.env, runLabel));
  } catch (e) {
    run.status = 'error';
    run.error = (e as Error).message;
  } finally {
    if (runners.size) await docker(['rm', '-f', ...runners]).catch(() => undefined);
    if (o.ephemeral) { phase('destroy'); await destroyByLabel(ws, { env: o.env, run: id }).catch(() => undefined); forgetValues(ws, o.env, id); }
    if (since && run.phase === 'evidence') (run.timings ??= {}).evidence = Date.now() - since;
    run.phase = 'done';
    run.endedAt = new Date().toISOString();
    save();
  }
  // Each flow that passed becomes its shared evidence (evidence/<flow>/), the one git carries to the team.
  for (const [slug, r] of Object.entries(run.results)) if (r.status === 'passed') try { shareRunEvidence(ws, id, slug, share); } catch { /* the run stands without it */ }
  // Retention runs after every run (this one is the newest of its flows, so it stays); Docker is cleaned in a process of
  // its own, what the run's instance held is free now, without holding the run's end or `laru test`'s exit.
  await prune(ws, { what: ['runs'] }).catch(() => undefined);
  cleanDockerDetached(ws.app);
  return run;
}

/**
 * Each test's videos (its own and its other screens') as Laru keeps them (encode.ts), once their markers were read from
 * what was recorded and before keepEvidence: the events name the file that stands, so every name is written once.
 */
export async function encodeRecorded(out: string, ev: RunnerEvent[]): Promise<void> {
  if (!readConfig().videoOptimize) return;
  await Promise.all(ev.flatMap((e) => (e.e === 'test-end' ? [e, ...(e.screens ?? [])] : [])).map(async (x) => {
    const v = x.video, raw = v && runnerFile(out, relative('/ks/out', v));
    if (v && raw) x.video = v.replace(/[^/]+$/, basename((await optimizeVideo(FFMPEG, raw)).file));
  }));
}

const kind = (video?: string) => (video?.endsWith('.mp4') ? 'mp4' : 'webm');
/**
 * A flow's evidence in flows/<slug>/: each play's video, Playwright trace and step screenshots moved, not copied, out of
 * the runner's results (the evidence keeps the one copy), then the traces naming them: the story's (its first variant's)
 * in trace.json, the other variants' in variants.json, each one's files under a prefix of its own (`v2-video.webm`).
 * A video keeps its kind: .mp4 once Laru encoded it (encodeRecorded) or as a phone recorded it, else .webm.
 */
export function keepEvidence(dir: string, slug: string, traces: Trace[], story: Trace | undefined): void {
  const out = join(dir, 'flows', slug), from = join(dir, 'out');
  mkdirSync(out, { recursive: true });
  const others = traces.filter((t) => t !== story);
  let left = runnerFiles(from);
  /** a file the runner names, moved under `name`: the path is the runner's word, so only a real file of out/ moves */
  const keep = (path: string | undefined, name: string) => {
    const host = path && runnerFile(from, relative('/ks/out', path));
    if (!host) return undefined;
    renameSync(host, join(out, name));
    left = left.filter((f) => f !== relative(from, host));
    return name;
  };
  for (const t of [...(story ? [story] : []), ...others]) {
    const p = t === story ? '' : `v${others.indexOf(t) + 2}-`;
    // the test's own results folder, where its video and its screenshots are: by it one variant's never pass for another's
    const home = t.video ? dirname(relative('/ks/out', t.video)) : undefined;
    t.video = keep(t.video, `${p}video.${kind(t.video)}`);
    // the test's other screens, `video-<screen>.webm` (or .mp4) beside its own
    for (const sc of t.screens ?? []) sc.video = keep(sc.video, `${p}video-${sc.name}.${kind(sc.video)}`);
    // Playwright's own trace, only when the run asked; it is not masked
    t.pwTrace = keep(t.pwTrace, `${p}trace.zip`);
    for (const s of t.steps) {
      const shot = findFile(left, `s${s.n}.png`, t.test, home);
      if (shot) { renameSync(join(from, shot), join(out, `${p}s${s.n}.png`)); s.screenshot = `${p}s${s.n}.png`; left = left.filter((f) => f !== shot); }
    }
  }
  if (story) writeFileSync(join(out, 'trace.json'), JSON.stringify(story));
  if (others.length) writeFileSync(join(out, 'variants.json'), JSON.stringify(others));
}

/** Every video and screenshot under the runner's results folder: the evidence has moved its own into flows/. */
export function dropRawMedia(results: string): void {
  const out = dirname(results);
  for (const f of runnerFiles(out, basename(results))) if (/\.(webm|mp4|png|zip)$/.test(f)) unlinkSync(join(out, f));
}

/** The file called `name` among `files` (paths of out/): the one in the test's own folder when it is known (`home`, where its video is); else the one whose path holds its slug, else the only one. */
function findFile(files: string[], name: string, hint: string, home?: string): string | undefined {
  const slug = hint.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20);
  const hits = files.filter((f) => basename(f) === name);
  if (home) return hits.find((h) => dirname(h) === home);
  return hits.find((h) => h.toLowerCase().includes(slug)) ?? (hits.length === 1 ? hits[0] : undefined);
}

/**
 * What the env saw between two instants, masked, from the tap's journal, Postgres' log, Kafka's segments and each
 * service's log. With `dir` the masked slices are also kept in its raw/; without it (a live session) nothing is written.
 * `kafka: false` skips the broker's segments, the one slow source (a JVM per read, about 0.8 s).
 */
/**
 * What a live session's reads keep between them, so each asks Docker only for what is new: the containers and the
 * networks' gateways (asked again after 10 s), each container's log lines up to where the last read stopped, and where
 * each broker keeps its dump tool. A session reads about every second; Docker Desktop on Windows hangs when every read
 * asks for everything again.
 */
export interface CaptureMemo { at: number; cs: ContainerState[]; gateways: string[]; logs: Map<string, { until: number; lines: string[] }>; kafkaBin: Map<string, string> }
export const captureMemo = (): CaptureMemo => ({ at: 0, cs: [], gateways: [], logs: new Map(), kafkaBin: new Map() });
/** At most `n` of `f` running at once: Docker is asked a few things at a time, not one per container all at once. */
async function pool<T>(xs: T[], n: number, f: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) await f(xs[i++]); }));
}

export async function capture(ws: Workspace, env: string, run: string | undefined, from: number, to: number, m: Masker, dir?: string, o: { kafka?: boolean; memo?: CaptureMemo } = {}) {
  const tapDir = run ? join(envDir(ws, env), 'runs', run, 'tap') : join(envDir(ws, env), 'tap');
  const learned = existsSync(join(tapDir, 'learned.json'));
  // a line the tap wrote before it learned a code carries it as it came: read again with what it learned (an env with no sink pays nothing)
  const again = (r: TrafficRecord): TrafficRecord => { if (!learned) return r; try { return JSON.parse(m.text(JSON.stringify(r))) as TrafficRecord; } catch { return r; } };
  const traffic = trafficSince(['traffic.jsonl.1', 'traffic.jsonl'].map((f) => join(tapDir, f)), from).filter((r) => r.t0 <= to).map(again);
  const memo = o.memo;
  let all: ContainerState[], gateways: string[];
  // an env by URL has no container of Laru's: its journal is what the browser asked, and the session's browser is on this Mac
  if (envUrl(ws, env)) [all, gateways] = [[], ['127.0.0.1']];
  else if (memo && Date.now() - memo.at < 10_000) ({ cs: all, gateways } = memo);
  else {
    let nets: string[];
    [all, nets] = await Promise.all([inspectEnv(ws, env, run), docker(['network', 'ls', '-q', ...byLabel(ws, { env, run })]).then((s) => s.split('\n').filter(Boolean), () => [] as string[])]);
    // Every network of the env (a joint env has one per project), found by label: their gateways are the host.
    gateways = nets.length ? (await docker(['network', 'inspect', '-f', '{{range .IPAM.Config}}{{.Gateway}} {{end}}', ...nets]).catch(() => '')).split(/\s+/).filter(Boolean) : [];
    if (memo) Object.assign(memo, { at: Date.now(), cs: all, gateways });
  }
  const cs = all.filter((c) => (run ? true : !c.labels[LABEL.run]) && c.service !== 'runner');
  // Every IP of every container: in a joint env a service is on its project's network and maybe others'.
  const peers = Object.fromEntries(cs.flatMap((c) => c.ips.map((ip) => [ip, c.service])));
  const until = new Date(to).toISOString();
  // With a memo, only what came after the last read (2 s back, for lines written late), over the lines kept.
  const logsOf = async (id: string) => {
    const prev = memo?.logs.get(id), since = prev ? Math.max(from, prev.until - 2000) : from, asked = Date.now();
    const out: string[] = [];
    const code = await dockerStream(['logs', '--timestamps', '--since', new Date(since).toISOString(), '--until', until, id], (l) => out.push(l));
    if (!memo) return out;
    // Docker failed (its error came as lines): what was read stays as it was, and the containers are asked again next time
    if (code !== 0) { memo.at = 0; return prev?.lines ?? []; }
    const lines = [...(prev?.lines.filter((l) => !(Date.parse(l.slice(0, l.indexOf(' '))) >= since)) ?? []), ...out];
    memo.logs.set(id, { until: Math.min(asked, to), lines });
    return lines;
  };
  const sql: SqlLine[] = [];
  const kafka: KafkaLine[] = [];
  // an env by URL: the browser's own log (its console and the page's errors), read like its journal
  const logs: ServiceLog[] = envUrl(ws, env) ? trafficSince<BrowserLogLine>(['console.jsonl.1', 'console.jsonl'].map((f) => join(tapDir, f)), from).filter((l) => l.t0 <= to).map((l) => ({ service: l.service, t: l.t0, line: l.line, ...(l.level ? { level: l.level } : {}) })) : [];
  if (dir) mkdirSync(join(dir, 'raw', 'logs'), { recursive: true });
  // Each container (a live session reads this every second), four at a time: its log, and a broker's segments beside it.
  await pool(cs.filter((x) => x.state === 'running' && x.service !== 'ks-tap' && x.service !== 'ks-otel'), 4, async (c) => {
    const [lines, msgs] = await Promise.all([logsOf(c.id), /kafka/.test(c.image) && o.kafka !== false ? kafkaMessages(c.id, c.service, m, memo) : []]);
    kafka.push(...msgs.filter((k) => k.t >= from && k.t <= to));
    if (/postgres/.test(c.image)) {
      for (const s of parsePgLog(lines, c.service)) sql.push({ ...s, statement: m.text(s.statement), params: s.params && m.text(s.params), error: s.error && m.text(s.error) });
      return;
    }
    const masked: string[] = [];
    for (const l of lines) {
      const sp = l.indexOf(' ');
      const t = Date.parse(l.slice(0, sp));
      const text = m.text(l.slice(sp + 1));
      masked.push(`${l.slice(0, sp)} ${text}`);
      if (!Number.isNaN(t)) logs.push({ service: c.service, t, line: text });
    }
    if (dir) writeFileSync(join(dir, 'raw', 'logs', `${c.service}.log`), masked.join('\n'));
  });
  // in time order, as the serial reading left them: assemble breaks ties by position
  sql.sort((a, b) => a.t1 - b.t1);
  logs.sort((a, b) => a.t - b.t);
  kafka.sort((a, b) => a.t - b.t || a.offset - b.offset);
  // what the services' own instrumentation sent the env's collector (`otel: true`), masked as text is: read for evidence (a dir), not for a live view every second
  const otel = join(tapDir, 'otel');
  const spans: Span[] = !dir || !existsSync(otel) ? [] : trafficSince<unknown>(readdirSync(otel).filter((f) => /^spans.*\.jsonl$/.test(f)).sort().map((f) => join(otel, f)), from, otlpEnd)
    .flatMap(otlpSpans).filter((x) => x.t0 >= from && x.t0 <= to).sort((a, b) => a.t0 - b.t0)
    .map((x) => ({ ...x, name: m.text(x.name), ...(x.error ? { error: m.text(x.error) } : {}), ...(x.attrs ? { attrs: Object.fromEntries(Object.entries(x.attrs).map(([k, v]) => [k, m.text(v)])) } : {}) }));
  if (dir) {
    writeFileSync(join(dir, 'raw', 'traffic.jsonl'), traffic.map((r) => JSON.stringify(r)).join('\n'));
    if (spans.length) writeFileSync(join(dir, 'raw', 'spans.jsonl'), spans.map((x) => JSON.stringify(x)).join('\n'));
    writeFileSync(join(dir, 'raw', 'sql.jsonl'), sql.map((r) => JSON.stringify(r)).join('\n'));
    writeFileSync(join(dir, 'raw', 'kafka.jsonl'), kafka.map((r) => JSON.stringify(r)).join('\n'));
    // the mailbox's messages of the window, masked whole (the mailbox itself shows codes; evidence never does)
    const box = join(tapDir, 'mail', 'messages.jsonl');
    if (existsSync(box)) {
      const lines = readFileSync(box, 'utf8').split('\n').filter((l) => { try { const t = (JSON.parse(l) as { t?: number }).t; return t !== undefined && t >= from && t <= to; } catch { return false; } });
      if (lines.length) writeFileSync(join(dir, 'raw', 'messages.jsonl'), lines.map((l) => m.text(l)).join('\n'));
    }
  }
  return { traffic, sql, kafka, logs, spans, peers, gateways };
}

/**
 * The tap's journal lines whose request began at `from` or later. A line is written when its exchange ends, so the file is only
 * roughly in order of `t0`: reading goes backwards, a block at a time, until a block starts well before `from` (SLACK). A journal
 * of 100 MB is therefore not read whole every second of a live session, only its recent end. `files` are oldest first; `at` is
 * a line's time when it is not its `t0` (the collector's export of several spans: its newest end). A line that does not parse
 * is still being written (the collector writes while it exports): the next read has it.
 */
const SLACK_MS = 120_000, BLOCK = 1 << 20;
export function trafficSince<T = TrafficRecord>(files: string[], from: number, at: (line: T) => number = (l) => (l as { t0: number }).t0): T[] {
  const picked: string[] = [];
  for (const file of [...files].reverse()) {
    if (!existsSync(file)) continue;
    const fd = openSync(file, 'r');
    try {
      const size = fstatSync(fd).size;
      let end = size, text = '', reachedStart = false, enough = false;
      while (end > 0 && !enough) {
        const start = Math.max(0, end - BLOCK), buf = Buffer.alloc(end - start);
        readSync(fd, buf, 0, buf.length, start);
        text = buf.toString('utf8') + text;
        end = start;
        reachedStart = start === 0;
        // a block whose first whole line began before the window (with its slack) means everything older is out of it
        const nl = reachedStart ? -1 : text.indexOf('\n');
        const first = reachedStart ? text : text.slice(nl + 1);
        const head = first.slice(0, first.indexOf('\n') < 0 ? undefined : first.indexOf('\n'));
        if (head) { try { if (at(JSON.parse(head) as T) < from - SLACK_MS) enough = true; } catch { /* a cut line */ } }
        if (enough && !reachedStart) text = text.slice(nl + 1);
      }
      picked.unshift(text);
      if (enough) break;
    } finally { closeSync(fd); }
  }
  return picked.join('\n').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l) as T]; } catch { return []; } }).filter((r) => at(r) >= from);
}

/** Messages of every non-internal topic, read from the broker's own log segments with one kafka-dump-log. */
async function kafkaMessages(container: string, broker: string, m: Masker, memo?: CaptureMemo): Promise<KafkaLine[]> {
  const files = (await docker(['exec', container, 'sh', '-c', 'for d in ${KAFKA_LOG_DIRS:-/tmp/kafka-logs} /var/lib/kafka/data /bitnami/kafka/data; do ls -d "$d"/*/*.log 2>/dev/null; done; true']).catch(() => ''))
    .split('\n').filter((f) => f && !/\/__/.test(f));
  if (!files.length) return [];
  const bin = memo?.kafkaBin.get(container) ?? (await docker(['exec', container, 'sh', '-c', 'command -v kafka-dump-log.sh || ls /opt/kafka/bin/kafka-dump-log.sh /opt/bitnami/kafka/bin/kafka-dump-log.sh 2>/dev/null | head -1']).catch(() => '')).trim();
  if (!bin) return [];
  memo?.kafkaBin.set(container, bin);
  const out = await docker(['exec', '-e', 'KAFKA_HEAP_OPTS=-Xmx96m', container, bin, '--print-data-log', '--files', files.join(',')], { timeoutMs: 60_000 }).catch(() => '');
  const msgs: KafkaLine[] = [];
  for (const section of out.split(/^Dumping /m).slice(1)) {
    const file = section.slice(0, section.indexOf('\n'));
    const tp = /\/([^/]+)-(\d+)\/[^/]+\.log$/.exec(file);
    if (tp) msgs.push(...parseKafkaDump(section, broker, tp[1], Number(tp[2])).map((k) => ({ ...k, key: k.key && m.text(k.key), value: k.value && m.body(k.value, 'application/json') })));
  }
  return msgs;
}

/**
 * Facts a run observed, kept 30 days in .laru/observed.json for the map and impact; each with the endpoints whose
 * requests did it (`via`, the most recent first, at most 30).
 */
export function recordObserved(ws: Workspace, run: string, facts: Array<{ s: string; p: string; o: string; via?: string[] }>) {
  const f = join(stateDir(ws), 'observed.json');
  const now = new Date().toISOString();
  type Kept = { s: string; p: string; o: string; via?: string[]; seen: { run: string; at: string; count: number } };
  const cur = existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as { facts: Kept[] }) : { facts: [] };
  const cutoff = Date.now() - 30 * 86400_000;
  const keep = cur.facts.filter((x) => Date.parse(x.seen.at) > cutoff);
  const byKey = new Map(keep.map((k) => [`${k.s}|${k.p}|${k.o}`, k]));
  for (const x of facts) {
    const hit = byKey.get(`${x.s}|${x.p}|${x.o}`);
    const via = [...new Set([...(x.via ?? []), ...(hit?.via ?? [])])].slice(0, 30);
    if (hit) { hit.seen = { run, at: now, count: hit.seen.count + 1 }; if (via.length) hit.via = via; }
    else { const k: Kept = { s: x.s, p: x.p, o: x.o, ...(via.length ? { via } : {}), seen: { run, at: now, count: 1 } }; keep.push(k); byKey.set(`${x.s}|${x.p}|${x.o}`, k); }
  }
  writeFileSync(f, JSON.stringify({ facts: keep }, null, 1));
}

/** Starts a run in a detached `laru test … --run <id>` process and returns its id at once; a question for `confirm` comes before it, not as a failed run. */
export async function startRun(ws: Workspace, o: Omit<RunOptions, 'onEvent' | 'id'>): Promise<string> {
  // a session is recording on this env: a single flow whose own env is ready goes there; anything else waits for the session (runFlows)
  let note: string | undefined;
  const rec = o.ephemeral ? undefined : recordingOn(ws, o.env);
  if (rec && o.flows?.length === 1) {
    const own = `f-${o.flows[0].replace(/^flow:/, '')}`;
    if ((await status(ws, own).catch(() => undefined))?.state === 'ready') { note = `Se ejecuta en ${own}, el entorno de este flujo, porque ${o.env} graba la sesión ${rec.id}.`; o = { ...o, env: own }; }
  }
  await confirmRun(ws, o);
  const id = nextId(ws);
  writeFileSync(join(runDir(ws, id), 'run.json'), JSON.stringify({ id, env: o.env, ephemeral: Boolean(o.ephemeral), flows: o.flows ?? [], phase: 'queued', status: 'running', startedAt: new Date().toISOString(), pid: process.pid, results: {}, ...(note ? { note } : {}) } satisfies RunInfo, null, 2));
  const bin = join(import.meta.dirname, '..', '..', '..', 'apps', 'cli', 'bin', 'laru.js');
  const args = [bin, '-C', ws.root, 'test', ...(o.flows ?? []), '--env', o.env, '--run', id, ...(o.ephemeral ? ['--ephemeral'] : []), ...(o.worktree ? ['--worktree'] : []), ...(o.retries ? ['--retries', String(o.retries)] : []), ...(o.pwTrace ? ['--pw-trace'] : []), ...(o.workers ? ['--workers', String(o.workers)] : []), ...(o.confirm ? ['--yes'] : [])];
  const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore' });
  child.unref();
  return id;
}

/** Stops a run: its runner and, for an ephemeral run, its env, by label. */
export async function cancelRun(ws: Workspace, id: string): Promise<boolean> {
  const r = readRun(ws, id);
  if (!r || r.phase === 'done') return false;
  const ids = (await docker(['ps', '-aq', ...byLabel(ws, { run: id })])).split('\n').filter(Boolean);
  if (ids.length) await docker(['rm', '-f', ...ids]);
  if (alive(r.pid) && r.pid !== process.pid) { try { process.kill(r.pid); } catch { /* gone */ } }
  r.status = 'cancelled'; r.phase = 'done'; r.endedAt = new Date().toISOString();
  writeFileSync(join(runDir(ws, id), 'run.json'), JSON.stringify(r, null, 2));
  if (r.ephemeral) { await destroyByLabel(ws, { env: r.env, run: id }).catch(() => undefined); forgetValues(ws, r.env, id); }
  return true;
}

/** Two runs side by side: exchanges grouped by who called whom with what, and step outcomes per flow. */
export function compareRuns(ws: Workspace, a: string, b: string) {
  const group = (id: string) => {
    const g = new Map<string, { count: number; statuses: Set<number>; ms: number[] }>();
    const r = readRun(ws, id);
    for (const slug of Object.keys(r?.results ?? {})) for (const e of readTrace(ws, id, slug)?.exchanges ?? []) {
      const k = `${slug}|${e.from}|${e.to}|${e.label}`;
      const x = g.get(k) ?? { count: 0, statuses: new Set<number>(), ms: [] };
      x.count++; if (e.status) x.statuses.add(e.status); if (e.t1 !== undefined) x.ms.push(e.t1 - e.t0);
      g.set(k, x);
    }
    return g;
  };
  const p50 = (xs: number[]) => (xs.length ? [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)] : undefined);
  const ga = group(a), gb = group(b);
  const rows = [...new Set([...ga.keys(), ...gb.keys()])].map((k) => {
    const [flow, from, to, label] = k.split('|');
    const x = ga.get(k), y = gb.get(k);
    return { flow, from, to, label, a: x && { count: x.count, statuses: [...x.statuses], p50: p50(x.ms) }, b: y && { count: y.count, statuses: [...y.statuses], p50: p50(y.ms) } };
  });
  const steps = (id: string) => Object.fromEntries(Object.keys(readRun(ws, id)?.results ?? {}).map((slug) => [slug, (readTrace(ws, id, slug)?.steps ?? []).map((s) => `${s.n}:${s.status}`)]));
  return { exchanges: rows, steps: { a: steps(a), b: steps(b) } };
}

/**
 * The video clock against the VM clock: a calibration test draws a magenta frame at a known instant, and the host's
 * ffmpeg finds the first frame where it shows. offset = drawn − videoT0 − frame time. Several runs give the spread.
 */
export async function calibrate(ws: Workspace, runs = 3, onLine?: (l: string) => void): Promise<{ offsets: number[]; mean: number; spread: number }> {
  await ensureRunner(onLine);
  const packages = join(import.meta.dirname, '..', '..');
  const offsets: number[] = [];
  for (let i = 0, tries = 0; offsets.length < runs; i++) {
    if (++tries > runs * 3) throw new Error('the calibration video kept starting after the marker');
    const out = join(stateDir(ws), 'calibrate', String(i));
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    const code = await dockerStream(['run', '--rm', '--init', '--shm-size=1g', '--network', 'none', '--label', `${LABEL.workspace}=${workspaceKey(ws)}`, '--label', `${LABEL.tool}=calibrate`,
      '-v', `${packages}:/ks/packages:ro`, '-v', `${out}:/ks/out`, RUNNER_IMAGE, 'npx', 'playwright', 'test', '-c', '/ks/packages/trace/calibrate/calibrate.config.ts'], (l) => onLine?.(l));
    if (code !== 0) throw new Error(`calibration run ${i + 1} failed (exit ${code})`);
    const mark = JSON.parse((readRunnerFile(out, 'marker.jsonl') ?? '').trim().split('\n').pop()!) as { videoT0: number; drawn: number };
    const video = findFile(runnerFiles(out, 'results'), 'video.webm', 'calibrate');
    if (!video) throw new Error('the calibration run left no video');
    const frame = await firstMagenta(join(out, video));
    if (frame === 0) { onLine?.(`run ${i + 1}: the video started after the marker; measured again`); continue; }
    offsets.push(Math.round(mark.drawn - mark.videoT0 - frame));
  }
  const mean = Math.round(offsets.reduce((a, b) => a + b, 0) / offsets.length);
  return { offsets, mean, spread: Math.max(...offsets) - Math.min(...offsets) };
}

/**
 * The ffmpeg that comes with Laru (ffmpeg-static, downloaded on install), or the machine's. It is optional: where it has
 * no build, or its download failed, the install goes on without it, so it may not be there at all.
 */
function bundledFfmpeg(): string | undefined {
  try { const p = createRequire(import.meta.url)('ffmpeg-static') as string | null; return p && existsSync(p) ? p : undefined; } catch { return undefined; }
}
export const FFMPEG = bundledFfmpeg() ?? 'ffmpeg';

/** ms from the start of a video to its first magenta frame (U and V both high), with ffmpeg. */
function firstMagenta(video: string): Promise<number> {
  return new Promise((ok, fail) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-i', video, '-vf', 'crop=64:64:608:328,showinfo', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (c: Buffer) => { err += c; });
    p.on('error', () => fail(new Error('no ffmpeg: reinstall Laru (pnpm install) or install ffmpeg')));
    p.on('close', () => {
      for (const l of err.split('\n')) {
        const m = /pts_time:([\d.]+).*?mean:\[(\d+) (\d+) (\d+)\]/.exec(l);
        if (m && Number(m[3]) > 170 && Number(m[4]) > 170) return ok(Math.round(Number(m[1]) * 1000));
      }
      fail(new Error('no magenta frame found in the calibration video'));
    });
  });
}

