/**
 * The repos' CI beside their pipelines: the last run of each, as GitHub or GitLab says it through the person's own CLI
 * (gh, glab), read only when they ask; and a pipeline run on this machine before pushing, with act or gitlab-ci-local.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { onPath, type TestPlan } from './codetests.ts';
import { normalizeUrl } from './git.ts';
import { pipelinesOf, type Pipeline, type PipelineJob } from './pipelines.ts';
import { WorkspaceError, type Workspace } from './workspace.ts';

export type Forge = 'github' | 'gitlab';
export type CiState = 'passed' | 'failed' | 'running' | 'queued' | 'canceled' | 'skipped';
export interface CiRun { workflow: string; state: CiState; branch: string; at: string; url: string }
/** Why Laru could not read a repo's CI, or run a pipeline here, by a code the pages say in their language; `jobs`, the ones it can run instead. */
export interface CiSkip { key: string; why: string; jobs?: string[] }
export interface RepoCi { repo: string; forge?: Forge; pipelines: Array<{ file: string; name: string; last?: CiRun }>; skipped?: CiSkip }
export type CiExec = (cmd: string, args: string[], cwd: string) => Promise<{ code: number; out: string; err: string }>;

/** GitHub by its host (github.com, an Enterprise's github.acme.test); GitLab by its host, or by its pipeline file when self-hosted under any name. */
export function forgeOf(url: string, files: string[]): Forge | undefined {
  const host = normalizeUrl(url).split('/')[0];
  if (/(^|\.)github\b/.test(host)) return 'github';
  if (/(^|\.)gitlab\b/.test(host) || (host && files.includes('.gitlab-ci.yml'))) return 'gitlab';
  return undefined;
}

const link = (u: unknown) => (typeof u === 'string' && /^https?:\/\//.test(u) ? u : '');
const GH: Record<string, CiState> = { success: 'passed', failure: 'failed', timed_out: 'failed', startup_failure: 'failed', cancelled: 'canceled', skipped: 'skipped', neutral: 'skipped', stale: 'skipped', action_required: 'queued' };
/** `gh run list --json …`: each run with its workflow's name (its `name:`, or its path when it has none), which two workflows may share. */
export function parseGhRuns(text: string): CiRun[] {
  const runs = JSON.parse(text) as Array<{ workflowName?: string; status?: string; conclusion?: string; headBranch?: string; createdAt?: string; url?: string }>;
  return runs.map((r) => ({
    workflow: r.workflowName ?? '', branch: r.headBranch ?? '', at: r.createdAt ?? '', url: link(r.url),
    state: r.status === 'completed' ? GH[r.conclusion ?? ''] ?? 'skipped' : r.status === 'in_progress' ? 'running' : 'queued',
  }));
}

const GL: Record<string, CiState> = { success: 'passed', failed: 'failed', canceled: 'canceled', canceling: 'canceled', skipped: 'skipped', running: 'running' };
/** `glab ci list -F json`: a project's pipelines, all of its one .gitlab-ci.yml. */
export function parseGlabPipelines(text: string): CiRun[] {
  const runs = JSON.parse(text) as Array<{ status?: string; ref?: string; created_at?: string; web_url?: string }>;
  return runs.map((r) => ({ workflow: '.gitlab-ci.yml', state: GL[r.status ?? ''] ?? 'queued', branch: r.ref ?? '', at: r.created_at ?? '', url: link(r.web_url) }));
}

const newest = (runs: CiRun[]) => runs.reduce<CiRun | undefined>((a, r) => (!a || Date.parse(r.at) > Date.parse(a.at) ? r : a), undefined);

const exec: CiExec = (cmd, args, cwd) => new Promise((done) => {
  execFile(cmd, args, { cwd, timeout: 30_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1', GH_PROMPT_DISABLED: '1', NO_PROMPT: '1' } }, (e, out, err) => {
    const code = !e ? 0 : (e as NodeJS.ErrnoException).code === 'ENOENT' ? 127 : e.killed ? 124 : typeof e.code === 'number' ? e.code : 1;
    done({ code, out: String(out), err: String(err || e?.message || '') });
  });
});

const GH_FIELDS = 'name,status,conclusion,headBranch,createdAt,url,workflowName';
const HOW: Record<Forge, { cli: string; product: string }> = { github: { cli: 'gh', product: 'GitHub CLI' }, gitlab: { cli: 'glab', product: 'GitLab CLI' } };
/** A GitHub workflow is asked for by its file: two may share a `name:`, and a busy one fills any page of the repo's runs. GitLab has one pipeline per project. */
const ask = (p: Pipeline) => (p.tool === 'github' ? ['run', 'list', '--workflow', basename(p.file), '--limit', '1', '--json', GH_FIELDS] : ['ci', 'list', '-F', 'json', '-P', '50']);
/** gh's answer for a workflow file GitHub does not know: one not on its default branch yet. */
const unknownFlow = /could not find any workflows/i;

/**
 * The last run of each pipeline of every repo on GitHub or GitLab, read with the person's own CLI in its checkout (its
 * remote and its login say where). Only on an explicit action: it asks their forge with their credentials. A repo whose
 * CLI is missing or not logged in says how to set it up. `said` hears each command as it is asked, and what one that failed said.
 */
export async function ciStatus(ws: Pick<Workspace, 'repos' | 'checkouts'>, execute: CiExec = exec, said?: (repo: string, line: string) => void): Promise<RepoCi[]> {
  const all = pipelinesOf(ws);
  return Promise.all(ws.repos.filter((r) => all.some((p) => p.repo === r.name)).map(async (r): Promise<RepoCi> => {
    // each command as it is asked, and what it said when it failed
    const run: CiExec = async (cmd, args, cwd) => { said?.(r.name, `$ ${cmd} ${args.join(' ')}`); const x = await execute(cmd, args, cwd); if (x.code) said?.(r.name, x.err.trim().split('\n')[0] || `exit ${x.code}`); return x; };
    const own = all.filter((p) => p.repo === r.name), forge = forgeOf(r.url, own.map((p) => p.file));
    const mine = own.filter((p) => p.tool === forge), none = mine.map((p) => ({ file: p.file, name: p.name }));
    if (!forge || !mine.length) return { repo: r.name, ...(forge ? { forge } : {}), pipelines: [], skipped: { key: 'unsupported', why: `Laru reads the CI status of GitHub Actions on GitHub and of GitLab CI on GitLab; ${r.name} has ${own.map((p) => p.file).join(', ')}` } };
    const { cli, product } = HOW[forge], res = await Promise.all(mine.map((p) => run(cli, ask(p), ws.checkouts[r.name])));
    const skipped = (key: string, why: string): RepoCi => ({ repo: r.name, forge, pipelines: none, skipped: { key, why } });
    if (res.some((x) => x.code === 127)) return skipped(`${cli}-missing`, `${product} (${cli}) is not installed: install it and run \`${cli} auth login\``);
    if (res.some((x) => x.code === 4 || (x.code && /auth login|GH_TOKEN|GITLAB_TOKEN|\b401\b|unauthori[sz]ed|not logged/i.test(x.err)))) return skipped(`${cli}-auth`, `${product} is not logged in: run \`${cli} auth login\``);
    // a workflow GitHub does not know has no run yet; all of them unknown, gh does not reach this repo
    const bad = res.find((x) => x.code && !unknownFlow.test(x.err)) ?? (res.every((x) => x.code) ? res[0] : undefined);
    if (bad) return skipped('ci-failed', `${cli}: ${bad.err.trim().split('\n')[0] || `it ended with ${bad.code}`}`);
    try {
      return { repo: r.name, forge, pipelines: none.map((p, i) => { const last = res[i].code ? undefined : newest(forge === 'github' ? parseGhRuns(res[i].out) : parseGlabPipelines(res[i].out)); return { ...p, ...(last ? { last } : {}) }; }) };
    } catch { return skipped('ci-failed', `${cli} answered something Laru cannot read`); }
  }));
}

/** act asks for its default image the first time, which a run with no terminal cannot answer: one of its configs says it was asked. */
const actrc = (project: string) => [
  join(process.env.XDG_CONFIG_HOME || (process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') : process.platform === 'win32' ? process.env.LOCALAPPDATA ?? homedir() : join(homedir(), '.config')), 'act', 'actrc'),
  join(homedir(), '.actrc'), join(project, '.actrc'),
].some((f) => existsSync(f));

/** A job that deploys or changes infrastructure: here it would do it with this person's own credentials, and Laru never deploys (ADR 0006). */
const deploys = (j: PipelineJob) => Boolean(j.environment) || j.does.includes('deploy') || j.does.includes('infra');
const idOf = (j: PipelineJob) => j.id ?? j.name;

/**
 * How to run a repo's pipeline on this machine before pushing: a GitHub Actions workflow with act (its jobs in Docker,
 * for the event it runs on), GitLab CI with gitlab-ci-local; a job alone when one is named. A plan as test runs have,
 * so it streams the same way. What this machine lacks to run it is said, not tried. A pipeline that deploys runs only
 * by one of its other jobs, which act runs with the jobs it needs and gitlab-ci-local alone.
 */
export function ciLocalPlan(ws: Pick<Workspace, 'repos' | 'checkouts'>, repo: string, o: { file?: string; job?: string } = {}): { plan?: TestPlan; skipped?: CiSkip } {
  const root = ws.checkouts?.[repo];
  if (!ws.repos.some((r) => r.name === repo)) throw new WorkspaceError('no such project', 'repo');
  if (!root || !existsSync(root)) throw new Error(`${repo} is not cloned on this machine`);
  if (o.job?.startsWith('-')) throw new WorkspaceError('a job is named by its id, not a flag', 'job');
  const own = pipelinesOf({ checkouts: { [repo]: root } }), runnable = own.filter((p) => p.tool === 'github' || p.tool === 'gitlab');
  const p = o.file ? own.find((x) => x.file === o.file) : runnable.length === 1 ? runnable[0] : undefined;
  if (o.file && !p) throw new WorkspaceError(`no pipeline ${o.file} in ${repo}`, 'file');
  if (!p && !runnable.length) throw new WorkspaceError(`${repo} has no GitHub Actions workflow or .gitlab-ci.yml Laru can run here`, 'repo');
  if (!p) throw new WorkspaceError(`${repo} has several pipelines; say which with its file: ${runnable.map((x) => x.file).join(', ')}`, 'file');
  if (p.tool !== 'github' && p.tool !== 'gitlab') return { skipped: { key: 'not-local', why: `Laru runs GitHub Actions (with act) and GitLab CI (with gitlab-ci-local) here; ${p.file} is ${p.tool}` } };
  const job = o.job === undefined ? undefined : p.jobs.find((j) => idOf(j) === o.job);
  if (o.job !== undefined && !job) throw new WorkspaceError(`no job ${o.job} in ${p.file}; its jobs: ${p.jobs.map(idOf).join(', ')}`, 'job');
  const byId = new Map(p.jobs.map((j) => [idOf(j), j]));
  const runs = (j: PipelineJob) => { const all = new Set([j]); if (p.tool === 'github') for (const x of all) for (const n of x.needs) { const d = byId.get(n); if (d) all.add(d); } return [...all]; };
  const would = (job ? runs(job) : p.jobs).filter(deploys);
  if (would.length) {
    const jobs = p.jobs.filter((j) => !runs(j).some(deploys)).map(idOf);
    return { skipped: { key: 'deploys', jobs, why: `${job ? `${o.job} of ${p.file}` : p.file} would deploy (${would.map((j) => `${idOf(j)}${j.environment ? ` → ${j.environment}` : ''}`).join(', ')}), and Laru never deploys from this machine; ${jobs.length ? `run one of its other jobs with --job: ${jobs.join(', ')}` : 'it has no other job to run here'}` } };
  }
  const base = { project: root, name: `${repo}:${p.file}`, files: [] as string[] };
  if (p.tool === 'gitlab') {
    if (!onPath('gitlab-ci-local')) return { skipped: { key: 'gitlab-ci-local-missing', why: 'gitlab-ci-local is not installed: npm install -g gitlab-ci-local' } };
    return { plan: { ...base, tool: 'gitlab-ci-local', steps: [{ cmd: 'gitlab-ci-local', args: o.job ? [o.job] : [] }] } };
  }
  if (!onPath('act')) return { skipped: { key: 'act-missing', why: 'act is not installed (it runs each job in Docker): brew install act, or see nektosact.com' } };
  if (!actrc(root)) return { skipped: { key: 'act-unconfigured', why: 'act has not chosen its default image yet: run `act -l` once in a terminal and pick one' } };
  // a job runs whatever starts it; the whole workflow, for the event it runs on (act's own is push)
  const event = o.job || !p.triggers.length || p.triggers.includes('push') ? [] : [p.triggers[0]];
  return { plan: { ...base, tool: 'act', steps: [{ cmd: 'act', args: [...event, '-W', p.file, ...(o.job ? ['-j', o.job] : [])] }] } };
}
