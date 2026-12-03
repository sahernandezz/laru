/**
 * What Laru could not work out, and how to get it: one list for every value a page would otherwise show as unknown («—»,
 * «sin medir», a version it could not read). Each gap names its subject (a service, a project, the application), what is
 * unknown and why, the command that gets it, and the job the page starts itself when it can (`auto`). `laru check` warns
 * of each, `context` lists a subject's, the agent's guide says to run the command before relying on what it says, and
 * each panel of the page shows its own (GET /api/gaps).
 *
 * Here too the shape of the service's background jobs, which a page follows while they work.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DETECTORS_VERSION } from '@laru/detect';
import { laruCoverage, repoCoverage } from './codecoverage.ts';
import { coveragePlan, mutationLacks } from './codetests.ts';
import { loadExtraction } from './extract.ts';
import { declaredOf, type Graph } from './graph.ts';
import { auditStale, bootVersion, exact, lastAudit, OSV_ECOSYSTEM } from './vulns.ts';
import type { Workspace } from './workspace.ts';

/** The service's background jobs: each starts with a POST and is followed by a GET of its status. */
export type JobName = 'audit' | 'images' | 'coverage' | 'mutation' | 'contracts' | 'ci' | 'pipeline' | 'videos' | 'map';
/** What a job is doing now, by a key the page says in words, with what it is doing it on. */
export type JobPhase =
  | { key: 'download'; what: string }
  | { key: 'tree'; service: string; tool: string }
  | { key: 'match'; what: string; libraries: number }
  | { key: 'scan'; image: string; service: string; env: string }
  | { key: 'build'; name: string; tool: string }
  | { key: 'operation'; contract: string; operation: string }
  | { key: 'ci'; repo: string }
  | { key: 'video' }
  | { key: 'map' };
/**
 * A background job as its status route says it: whether it runs, what it does now (`phase`) and how far (`done` of
 * `total`, in the phase's own unit: builds, operations, videos, entries of a database), its newest output lines, and
 * once it ends, what it gave or why it failed.
 */
export interface Job<R = unknown> { running: boolean; phase?: JobPhase; done?: number; total?: number; startedAt?: string; endedAt?: string; tail: string[]; result?: R; error?: string }

export type GapKey = 'versions' | 'lockfile' | 'tree-failed' | 'no-audit' | 'stale-audit' | 'no-coverage' | 'coverage-tool' | 'mutation-tool' | 'old-map' | 'gate';
/** A value Laru could not work out: of what (`subject`), what and why, the command that gets it, and the job that does when the page can start it. */
export interface Gap { key: GapKey; subject: string; what: string; why: string; command?: string; auto?: { job: JobName; body?: Record<string, unknown> }; params: Record<string, string | number> }

/** What writes a lockfile, by the ecosystem of the map: the command that resolves the ranges a build writes. */
const LOCKS: Record<string, string> = { npm: 'npm install --package-lock-only', pypi: 'uv lock', go: 'go mod tidy', nuget: 'dotnet restore --use-lock-file', rubygems: 'bundle lock', packagist: 'composer update --lock', cargo: 'cargo generate-lockfile' };
/** The command that measures what a gate found nothing to measure, by why (its `unmeasured`). */
const GATE_COMMAND: Record<string, string> = {
  'no-report': 'laru tests coverage <repo>', 'no-mutation': 'laru tests mutation <repo>', 'no-image': 'laru images audit <env>', 'no-load-run': 'laru test load <env>',
  'no-contract-run': 'laru test contracts <env>', 'no-flow-run': 'laru test', 'no-axe': 'laru test', 'no-vital': 'laru test', 'no-visual': 'laru test', 'no-slo-requests': 'laru test',
  'no-tag': 'git tag v1.0.0',
};
/** The job that measures a gate's «not measured» of a project, by why: run here when the workspace has one project to run it on. */
const GATE_JOB: Record<string, JobName> = { 'no-report': 'coverage', 'no-mutation': 'mutation' };
/** A gate's «not measured» because there is nothing to measure (no line changed, no row declared): no gap, nothing is unknown. */
const NOTHING = new Set(['no-changed-lines', 'no-load-rows', 'no-slo-rows', 'no-contract']);
/** A gate's «not measured» that a gap of its own already says: not said twice. */
const SAID_BY: Record<string, GapKey> = { 'no-report': 'no-coverage' };
const names = (ids: string[]) => ids.map((d) => d.replace(/^dep:[^:]+:/, '')).join(', ');
const versionOf = (ids: string[]) => `the version of ${ids.length === 1 ? '1 library' : `${ids.length} libraries`} (${names(ids)})`;

/**
 * Every value Laru could not work out here, cheapest first: the map read by older detectors, the versions of libraries
 * no audit resolved (and an audit missing or older than what it read), coverage never measured or a build that cannot
 * be, and, when the gates are given (they are costly), each policy they could not measure.
 */
export function gaps(ws: Workspace, g: Graph | null, o: { gates?: Array<{ name: string; summary: string; unmeasured?: string }> } = {}): Gap[] {
  const out: Gap[] = [], app = g?.ofType('application')[0]?.id ?? `app:${ws.app}`, p = ws.policies ?? {};
  for (const r of ws.repos) {
    const ex = loadExtraction(ws, r.name);
    if (ex && ex.detectors !== DETECTORS_VERSION) out.push({ key: 'old-map', subject: `repo:${r.name}`, what: `the map of ${r.name}`, why: `it was read by an older Laru (detectors ${ex.detectors}, now ${DETECTORS_VERSION}): what this one reads is not in it`, command: 'laru map', auto: { job: 'map' }, params: { repo: r.name, read: ex.detectors, now: DETECTORS_VERSION } });
  }
  const audit = lastAudit(ws), stale = new Set(audit && g ? auditStale(ws, g, audit) : []);
  const services = (g?.ofType('service') ?? []).map((s) => ({ s, deps: g!.outOf(s.id).filter((f) => f.p === 'depends-on' && f.o.startsWith('dep:')).flatMap((f) => { const n = g!.nodes.get(f.o); return n && OSV_ECOSYSTEM[n.kind ?? ''] ? [{ n, a: declaredOf(g!, f) }] : []; }) })).filter((x) => x.deps.length);
  if (services.length && !audit) out.push({ key: 'no-audit', subject: app, what: 'the known vulnerabilities of the libraries', why: 'no vulnerability audit has run here', command: 'laru deps audit --resolve', auto: { job: 'audit' }, params: { services: services.length } });
  for (const { s, deps } of services) {
    const mine = audit && !stale.has(s.id) ? audit.services[s.id] : undefined;
    if (audit?.services[s.id] && stale.has(s.id)) out.push({ key: 'stale-audit', subject: s.id, what: `the known vulnerabilities of ${s.id}'s libraries`, why: `its lockfile or its build changed after the last audit (${audit.at.slice(0, 16).replace('T', ' ')})`, command: 'laru deps audit', auto: { job: 'audit' }, params: { service: s.id, at: audit.at } });
    // what the last audit that still holds could not resolve; with none, what a JVM build writes no version of (it has no lockfile)
    const unknown = mine ? mine.unresolved : deps.filter(({ n, a }) => n.kind === 'maven' && !exact('Maven', String(a.version ?? '').trim()) && !bootVersion(n.name, a.managedBy)).map(({ n }) => n.id);
    const jvm = unknown.filter((d) => d.startsWith('dep:maven:')), ranged = unknown.filter((d) => !d.startsWith('dep:maven:'));
    const resolve = { job: 'audit' as const, body: { resolve: [s.id] } }, said = { service: s.id, n: jvm.length, libraries: names(jvm) };
    if (jvm.length && mine?.treeFailed) {
      const f = mine.treeFailed, tool = f.tool === 'gradle' ? 'Gradle' : 'Maven';
      out.push({ key: 'tree-failed', subject: s.id, what: versionOf(jvm), why: `its ${tool} could not resolve its tree (exit ${f.code}${f.said ? `: ${f.said}` : ''})`, command: 'laru deps audit --resolve', auto: resolve, params: { ...said, tool, code: f.code, said: f.said ?? '' } });
    } else if (jvm.length && mine?.tree) {
      out.push({ key: 'versions', subject: s.id, what: versionOf(jvm), why: 'the tree its build resolved does not hold them', params: { ...said, tree: 1 } });
    } else if (jvm.length) {
      out.push({ key: 'versions', subject: s.id, what: versionOf(jvm), why: 'its build has a BOM or a parent set them, and its tree has not been resolved here', command: 'laru deps audit --resolve', auto: resolve, params: said });
    }
    if (ranged.length) {
      const kind = ranged[0].split(':')[1];
      out.push({ key: 'lockfile', subject: s.id, what: versionOf(ranged), why: `its build gives them a range and no lockfile resolves it, in ${String(s.attrs?.dir ?? '.')}`, ...(LOCKS[kind] ? { command: LOCKS[kind] } : {}), params: { service: s.id, n: ranged.length, libraries: names(ranged), dir: String(s.attrs?.dir ?? '.') } });
    }
  }
  const cloned = ws.repos.filter((r) => r.source === 'git' && ws.checkouts?.[r.name] && existsSync(ws.checkouts[r.name]));
  if (p.cobertura !== undefined) for (const r of cloned) {
    if (!repoCoverage(r.name, ws.checkouts[r.name], laruCoverage(ws, r.name)).reports.length) out.push({ key: 'no-coverage', subject: `repo:${r.name}`, what: `how much of ${r.name}'s code its tests run`, why: 'no coverage report: its tests have not run with coverage here', command: `laru tests coverage ${r.name}`, auto: { job: 'coverage', body: { repo: r.name } }, params: { repo: r.name } });
    for (const k of coveragePlan(ws, r.name).skipped) out.push({ key: 'coverage-tool', subject: `repo:${r.name}`, what: `the coverage of ${k.name}`, why: k.why, params: { repo: r.name, build: k.name, lacks: k.key } });
  }
  if (p.mutacion !== undefined) for (const r of cloned) for (const k of mutationLacks(ws, r.name)) out.push({ key: 'mutation-tool', subject: `repo:${r.name}`, what: `the mutation score of ${k.name}`, why: k.why, params: { repo: r.name, build: k.name, lacks: k.key } });
  // with one project, a gate's command names it, and the page can run it
  const one = cloned.length === 1 ? cloned[0].name : undefined;
  // and with one env, the env
  const envs = existsSync(join(ws.root, 'envs')) ? readdirSync(join(ws.root, 'envs')).filter((f) => f.endsWith('.yaml')) : [], env = envs.length === 1 ? envs[0].slice(0, -5) : undefined;
  for (const x of o.gates ?? []) {
    if (!x.unmeasured || NOTHING.has(x.unmeasured) || (SAID_BY[x.unmeasured] && out.some((y) => y.key === SAID_BY[x.unmeasured!]))) continue;
    const command = GATE_COMMAND[x.unmeasured]?.replace('<repo>', one ?? '<repo>').replace('<env>', env ?? '<env>'), job = GATE_JOB[x.unmeasured];
    const auto = x.unmeasured === 'no-image' ? { job: 'images' as const } : job && one ? { job, body: { repo: one } } : undefined;
    out.push({ key: 'gate', subject: app, what: `the quality gate ${x.name}`, why: x.summary.replace(/^not measured: /, ''), ...(command ? { command } : {}), ...(auto ? { auto } : {}), params: { gate: x.name, unmeasured: x.unmeasured } });
  }
  return out;
}

/** The gaps in lines, for the CLI and the agent: what, why and the command that gets it. */
export const gapLines = (gs: Gap[]) => gs.map((x) => `- ${x.subject}: ${x.what}: ${x.why}${x.command ? `. Run \`${x.command}\`, then rely on it` : ''}`);
