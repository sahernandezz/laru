/**
 * The repos' CI beside their pipelines: the last run of each, as GitHub or GitLab says it through the person's own CLI
 * (gh, glab), read only when they ask; and a pipeline run on this machine before pushing, with act or gitlab-ci-local.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { onPath, type TestPlan } from './codetests.ts';
import { normalizeUrl } from './git.ts';
import { pipelinesOf, type Pipeline } from './pipelines.ts';
import { WorkspaceError, type Workspace } from './workspace.ts';

export type Forge = 'github' | 'gitlab';
export type CiState = 'passed' | 'failed' | 'running' | 'queued' | 'canceled' | 'skipped';
export interface CiRun { workflow: string; state: CiState; branch: string; at: string; url: string }
/** Why Laru could not read a repo's CI, or run a pipeline here, by a code the pages say in their language. */
export interface CiSkip { key: string; why: string }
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
/** `gh run list --json …`: each run with its workflow's name (its `name:`, or its path when it has none). */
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

/** Each pipeline Laru read of a forge with its newest run: a workflow by the name GitHub gives it, which is pipelinesOf's (its `name:` or its file). */
export function lastRuns(pipelines: Pipeline[], runs: CiRun[], forge: Forge): RepoCi['pipelines'] {
  return pipelines.filter((p) => p.tool === forge).map((p) => {
    const last = runs.filter((r) => forge === 'gitlab' || r.workflow === p.name || r.workflow === p.file).reduce<CiRun | undefined>((a, r) => (!a || Date.parse(r.at) > Date.parse(a.at) ? r : a), undefined);
    return { file: p.file, name: p.name, ...(last ? { last } : {}) };
  });
}

const exec: CiExec = (cmd, args, cwd) => new Promise((done) => {
  execFile(cmd, args, { cwd, timeout: 30_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1', GH_PROMPT_DISABLED: '1', NO_PROMPT: '1' } }, (e, out, err) => {
    const code = !e ? 0 : (e as NodeJS.ErrnoException).code === 'ENOENT' ? 127 : e.killed ? 124 : typeof e.code === 'number' ? e.code : 1;
    done({ code, out: String(out), err: String(err || e?.message || '') });
  });
});

const GH_FIELDS = 'name,status,conclusion,headBranch,createdAt,url,workflowName';
const HOW: Record<Forge, { cli: string; product: string; args: string[] }> = {
  github: { cli: 'gh', product: 'GitHub CLI', args: ['run', 'list', '--limit', '100', '--json', GH_FIELDS] },
  gitlab: { cli: 'glab', product: 'GitLab CLI', args: ['ci', 'list', '-F', 'json', '-P', '50'] },
};

/**
 * The last run of each pipeline of every repo on GitHub or GitLab, read with the person's own CLI in its checkout (its
 * remote and its login say where). Only on an explicit action: it asks their forge with their credentials. A repo whose
 * CLI is missing or not logged in says how to set it up.
 */
export async function ciStatus(ws: Pick<Workspace, 'repos' | 'checkouts'>, run: CiExec = exec): Promise<RepoCi[]> {
  const all = pipelinesOf(ws);
  return Promise.all(ws.repos.filter((r) => all.some((p) => p.repo === r.name)).map(async (r): Promise<RepoCi> => {
    const own = all.filter((p) => p.repo === r.name), forge = forgeOf(r.url, own.map((p) => p.file));
    const none = lastRuns(own, [], forge ?? 'github');
    if (!forge || !none.length) return { repo: r.name, ...(forge ? { forge } : {}), pipelines: [], skipped: { key: 'unsupported', why: `Laru reads the CI status of GitHub Actions on GitHub and of GitLab CI on GitLab; ${r.name} has ${own.map((p) => p.file).join(', ')}` } };
    const { cli, product, args } = HOW[forge], res = await run(cli, args, ws.checkouts[r.name]);
    const skipped = (key: string, why: string): RepoCi => ({ repo: r.name, forge, pipelines: none, skipped: { key, why } });
    if (res.code === 127) return skipped(`${cli}-missing`, `${product} (${cli}) is not installed: install it and run \`${cli} auth login\``);
    if (res.code === 4 || (res.code && /auth login|GH_TOKEN|GITLAB_TOKEN|\b401\b|unauthori[sz]ed|not logged/i.test(res.err))) return skipped(`${cli}-auth`, `${product} is not logged in: run \`${cli} auth login\``);
    if (res.code) return skipped('ci-failed', `${cli}: ${res.err.trim().split('\n')[0] || `it ended with ${res.code}`}`);
    try { return { repo: r.name, forge, pipelines: lastRuns(own, forge === 'github' ? parseGhRuns(res.out) : parseGlabPipelines(res.out), forge) }; } catch { return skipped('ci-failed', `${cli} answered something Laru cannot read`); }
  }));
}

/** act asks for its default image the first time, which a run with no terminal cannot answer: one of its configs says it was asked. */
const actrc = (project: string) => [
  join(process.env.XDG_CONFIG_HOME || (process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') : process.platform === 'win32' ? process.env.LOCALAPPDATA ?? homedir() : join(homedir(), '.config')), 'act', 'actrc'),
  join(homedir(), '.actrc'), join(project, '.actrc'),
].some((f) => existsSync(f));

/**
 * How to run a repo's pipeline on this machine before pushing: a GitHub Actions workflow with act (its jobs in Docker,
 * for the event it runs on), GitLab CI with gitlab-ci-local; a job alone when one is named. A plan as test runs have,
 * so it streams the same way. What this machine lacks to run it is said, not tried.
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
