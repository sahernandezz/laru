/**
 * How a change reaches each environment, as the repos' pipelines say it: GitHub Actions, GitLab CI, Jenkins, Azure
 * Pipelines and Bitbucket. Each pipeline with what starts it, and each job with what it does (tests, build, image,
 * infrastructure, deploy, security, lint, Laru) and the environment it deploys to. The infrastructure piece is
 * contrasted with it: an environment a pipeline deploys to that the piece does not name, and one it names that no
 * pipeline deploys.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { Row } from './knowledge/piece.ts';
import type { Knowledge } from './knowledge/store.ts';
import type { Workspace } from './workspace.ts';

export type PipelineTool = 'github' | 'gitlab' | 'jenkins' | 'azure' | 'bitbucket';
export interface PipelineJob {
  /** `id`: a GitHub job's key under `jobs:`, which its `needs` and `act -j` name it by when it has a `name:` of its own. */
  name: string; id?: string; needs: string[]; environment?: string; does: string[];
  /** the branches a push to which runs it (globs, `!` for all but): [] when no push does; absent when Laru cannot tell */
  pushes?: string[];
}
export interface Pipeline { repo: string; file: string; tool: PipelineTool; name: string; triggers: string[]; jobs: PipelineJob[] }

/** What a step does, by its command or the action it uses. */
const DOES: Array<[string, RegExp]> = [
  ['laru', /\blaru\s+(?:-C\s+\S+\s+)?(check|test|docs|up|ci|gate)\b/],
  ['test', /\b(test|tests|vitest|jest|pytest|go\s+test|mvnw?\b[^\n]*\b(verify|test)\b|gradlew?\b[^\n]*\btest\b|playwright)\b/i],
  ['build', /\b(build|compile|package|assemble|tsc|webpack)\b/i],
  ['image', /\b(docker(?:-compose|\s+compose)?\s+(build|push)|buildx|build-push-action|kaniko|jib|podman\s+build)\b/i],
  ['infra', /\b(terraform\s+(plan|apply)|pulumi\s+up|cdk\s+deploy|tofu\s+apply)\b/i],
  ['deploy', /\b(deploy|kubectl\s+(apply|rollout|set\s+image)|helm\s+(upgrade|install)|ecs\s+update-service|gcloud\s+run\s+deploy|az\s+webapp|argocd|serverless\s+deploy|release)\b/i],
  ['security', /\b(trivy|snyk|osv-scanner|gitleaks|semgrep|codeql|dependency-check|npm\s+audit|sonar\w*|zap)\b/i],
  ['lint', /\b(lint|eslint|prettier|checkstyle|spotless|ruff|biome)\b/i],
];
/** A build told to skip its tests (`gradle build -x test`, `mvn package -DskipTests`): that line runs none. */
const SKIPS_TESTS = /(?:^|\s)-x\s+test\b|-DskipTests\b|-Dmaven\.test\.skip\b/;
/** What a job does; `no-tests` when a line of it builds with its tests skipped and no other line runs them. */
const doesOf = (text: string) => {
  const lines = text.split('\n'), tested = lines.filter((l) => !SKIPS_TESTS.test(l)).join('\n');
  const does = DOES.filter(([k, re]) => re.test(k === 'test' ? tested : text)).map(([k]) => k);
  return lines.some((l) => SKIPS_TESTS.test(l)) && !does.includes('test') ? [...does, 'no-tests'] : does;
};

const glob = (p: string) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*?/g, (x) => (x === '**' ? '.*' : '[^/]*'))}$`);
/** Whether a push to `branch` (the reference one Laru reads, the project's default) runs the job. */
export function runsOnPush(j: Pick<PipelineJob, 'pushes'>, branch: string): boolean {
  const is = (p: string) => {
    if (p === '$CI_DEFAULT_BRANCH') return true;
    try { return (/^\/.+\/$/.test(p) ? new RegExp(p.slice(1, -1)) : glob(p)).test(branch); } catch { return false; /* a GitLab regex JavaScript does not read */ }
  };
  const ps = j.pushes ?? [];
  return ps.some((p) => !p.startsWith('!') && is(p)) && !ps.some((p) => p.startsWith('!') && is(p.slice(1)));
}
const pushesWith = (pushes: string[] | undefined) => (pushes ? { pushes } : {});

type Y = Record<string, unknown>;
const obj = (v: unknown): Y => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Y) : {});
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);
const envName = (v: unknown) => (typeof v === 'string' ? v : typeof obj(v).name === 'string' ? (obj(v).name as string) : undefined);
/** Everything a step runs or uses, as one text: its name, its command, its action, its script. */
const stepText = (s: unknown): string => (typeof s === 'string' ? s : [obj(s).name, obj(s).run, obj(s).uses, obj(s).script, obj(s).task, obj(s).bash].flat().filter((x) => typeof x === 'string').join('\n'));

function github(y: Y): Omit<Pipeline, 'repo' | 'file' | 'tool'> {
  const on = y.on ?? y[true as unknown as string]; // YAML 1.1 reads a bare `on:` as true
  const triggers = typeof on === 'string' ? [on] : Array.isArray(on) ? on.map(String) : Object.keys(obj(on));
  // a push filtered to tags runs on no branch push; one filtered by paths, only on some
  const push = obj(obj(on).push);
  const pushes = !triggers.includes('push') ? [] : push.paths || push['paths-ignore'] ? undefined
    : push.branches ? list(push.branches) : push['branches-ignore'] ? ['*', ...list(push['branches-ignore']).map((b) => `!${b}`)] : push.tags || push['tags-ignore'] ? [] : ['*'];
  const jobs = Object.entries(obj(y.jobs)).map(([id, j]): PipelineJob => {
    const job = obj(j), steps = Array.isArray(job.steps) ? job.steps : [];
    const text = [id, job.name, ...steps.map(stepText), typeof job.uses === 'string' ? job.uses : ''].join('\n');
    // its `if`: only on tags or on another event, or only on one branch
    const cond = typeof job.if === 'string' ? job.if : '', head = /github\.ref\s*==\s*'refs\/heads\/([^']+)'/.exec(cond)?.[1];
    const mine = /(?<!!)startsWith\(\s*github\.ref\s*,\s*'refs\/tags\/|github\.ref_type\s*==\s*'tag'|github\.event_name\s*==\s*'(?!push')/.test(cond) ? [] : head && pushes ? (runsOnPush({ pushes }, head) ? [head] : []) : pushes;
    return { name: String(job.name ?? id), id, needs: list(job.needs), ...(envName(job.environment) ? { environment: envName(job.environment) } : {}), does: doesOf(text), ...pushesWith(mine) };
  });
  return { name: String(y.name ?? ''), triggers, jobs };
}

const GITLAB_KEYS = new Set(['stages', 'variables', 'default', 'include', 'workflow', 'image', 'services', 'before_script', 'after_script', 'cache', 'pages']);
const GITLAB_NOT_BRANCH = new Set(['tags', 'merge_requests', 'schedules', 'web', 'api', 'triggers', 'pipelines', 'external', 'external_pull_requests', 'chat']);
/** The branches a push to which runs a GitLab job: by its `rules` (each `if` on the branch or the tag), else its `only` and `except`. */
function gitlabPushes(job: Y): string[] | undefined {
  if (job.when === 'manual') return [];
  if (Array.isArray(job.rules)) {
    const out: string[] = [];
    for (const r of job.rules.map(obj)) {
      if (r.changes || r.exists) return undefined;
      const off = r.when === 'never' || r.when === 'manual';
      const cond = (typeof r.if === 'string' ? r.if : '').replace(/\s*&&\s*\$CI_PIPELINE_SOURCE\s*==\s*["']push["']|\$CI_PIPELINE_SOURCE\s*==\s*["']push["']\s*(&&\s*)?/g, '').trim();
      if (!cond) return off ? out : [...out, '*'];
      // a tag, or a pipeline no push starts
      if (/^\$CI_COMMIT_TAG(\s*(=~\s*\/.*\/|!=\s*(null|""|'')))?$|^\$CI_PIPELINE_SOURCE\s*==\s*["']\w+["']$/.test(cond)) continue;
      const m = /^\$CI_COMMIT_(?:BRANCH|REF_NAME)(?:\s*==\s*(?:"([^"]+)"|'([^']+)'|(\$CI_DEFAULT_BRANCH)))?$/.exec(cond);
      if (!m) return undefined; // a condition Laru does not read
      out.push(`${off ? '!' : ''}${m[1] ?? m[2] ?? m[3] ?? '*'}`);
    }
    return out;
  }
  // only or except on some variables or changes: some pushes, Laru cannot tell which
  if ([job.only, job.except].some((v) => Object.keys(obj(v)).some((k) => k !== 'refs'))) return undefined;
  const refs = (v: unknown) => (Array.isArray(v) || typeof v === 'string' ? list(v) : list(obj(v).refs));
  const branches = (xs: string[]) => xs.filter((x) => !GITLAB_NOT_BRANCH.has(x)).map((x) => (x === 'branches' || x === 'pushes' ? '*' : x));
  const only = refs(job.only);
  return [...(only.length ? branches(only) : ['*']), ...branches(refs(job.except)).map((b) => `!${b}`)];
}
function gitlab(y: Y): Omit<Pipeline, 'repo' | 'file' | 'tool'> {
  const rules = Array.isArray(obj(y.workflow).rules) ? (obj(y.workflow).rules as unknown[]) : [];
  const triggers = [...new Set(rules.map((r) => String(obj(r).if ?? '')).flatMap((c) => [...c.matchAll(/CI_PIPELINE_SOURCE\s*==\s*"(\w+)"/g)].map((m) => m[1])))];
  const onPush = !triggers.length || triggers.includes('push');
  const jobs = Object.entries(y).filter(([k, v]) => !GITLAB_KEYS.has(k) && !k.startsWith('.') && v && typeof v === 'object').map(([id, j]): PipelineJob => {
    const job = obj(j);
    const text = [id, job.stage, ...list(job.script), ...list(job.before_script), typeof job.image === 'string' ? job.image : ''].join('\n');
    return { name: id, needs: (Array.isArray(job.needs) ? job.needs : []).map((n) => (typeof n === 'string' ? n : String(obj(n).job ?? ''))).filter(Boolean), ...(envName(job.environment) ? { environment: envName(job.environment) } : {}), does: doesOf(text), ...pushesWith(onPush ? gitlabPushes(job) : []) };
  });
  return { name: '', triggers: triggers.length ? triggers : ['push'], jobs };
}

function azure(y: Y): Omit<Pipeline, 'repo' | 'file' | 'tool'> {
  // no trigger: every branch; `none`: no push; its branches, or only its tags; filtered by paths, only some pushes
  const t = y.trigger, b = obj(obj(t).branches);
  const pushes = t === undefined ? ['*'] : t === 'none' ? [] : typeof t === 'string' || Array.isArray(t) ? list(t) : obj(t).paths ? undefined
    : b.include || b.exclude ? [...(b.include ? list(b.include) : ['*']), ...list(b.exclude).map((x) => `!${x}`)].map((x) => x.replace(/^(!?)refs\/heads\//, '$1')) : obj(t).tags ? [] : ['*'];
  const stages = Array.isArray(y.stages) ? y.stages : [{ jobs: y.jobs ?? [{ job: 'build', steps: y.steps }] }];
  const jobs = stages.flatMap((s) => (Array.isArray(obj(s).jobs) ? (obj(s).jobs as unknown[]) : [])).map((j): PipelineJob => {
    const job = obj(j), steps = Array.isArray(job.steps) ? job.steps : Array.isArray(obj(obj(obj(job.strategy).runOnce).deploy).steps) ? (obj(obj(obj(job.strategy).runOnce).deploy).steps as unknown[]) : [];
    const name = String(job.job ?? job.deployment ?? job.displayName ?? 'job');
    return { name, needs: list(job.dependsOn), ...(envName(job.environment) ? { environment: envName(job.environment) } : {}), does: doesOf([name, job.displayName, ...steps.map(stepText)].join('\n')), ...pushesWith(pushes) };
  });
  return { name: String(y.name ?? ''), triggers: y.pr === undefined && y.trigger === undefined ? ['push', 'pr'] : [...(y.trigger !== 'none' ? ['push'] : []), ...(y.pr !== undefined && y.pr !== 'none' ? ['pr'] : [])], jobs };
}

function bitbucket(y: Y): Omit<Pipeline, 'repo' | 'file' | 'tool'> {
  const p = obj(y.pipelines), jobs: PipelineJob[] = [];
  // `default` runs on a push to any branch `branches` does not name; `branches` on its own; tags, pull requests and custom, on none
  const named = Object.keys(obj(p.branches));
  const walk = (items: unknown, where: string, pushes: string[]) => {
    for (const it of Array.isArray(items) ? items : []) {
      const step = obj(obj(it).step);
      if (Object.keys(step).length) jobs.push({ name: String(step.name ?? where), needs: [], ...(typeof step.deployment === 'string' ? { environment: step.deployment } : {}), does: doesOf([step.name, ...list(step.script)].join('\n')), pushes: step.trigger === 'manual' ? [] : pushes });
      if (obj(it).parallel) walk(Array.isArray(obj(it).parallel) ? obj(it).parallel : obj(obj(it).parallel).steps, where, pushes);
    }
  };
  for (const [k, v] of Object.entries(p)) Array.isArray(v) ? walk(v, k, k === 'default' ? ['*', ...named.map((b) => `!${b}`)] : []) : Object.entries(obj(v)).forEach(([b, s]) => walk(s, `${k} ${b}`, k === 'branches' ? [b] : []));
  return { name: '', triggers: Object.keys(p), jobs };
}

/** A Jenkinsfile's stages, in order, each after the one before; its `sh` and `bat` commands say what each does. */
export function jenkins(text: string): Omit<Pipeline, 'repo' | 'file' | 'tool'> {
  const jobs: PipelineJob[] = [];
  const starts = [...text.matchAll(/stage\s*\(\s*['"]([^'"]+)['"]\s*\)/g)];
  starts.forEach((m, i) => {
    const body = text.slice(m.index + m[0].length, starts[i + 1]?.index ?? text.length);
    const env = /deploy\w*\s+(?:to\s+)?([\w-]+)/i.exec(m[1])?.[1];
    jobs.push({ name: m[1], needs: i ? [starts[i - 1][1]] : [], ...(env ? { environment: env } : {}), does: doesOf(`${m[1]}\n${body}`) });
  });
  const triggers = [...text.matchAll(/\b(cron|pollSCM|upstream|githubPush)\s*\(/g)].map((m) => m[1]);
  return { name: '', triggers, jobs };
}

/** The pipelines of every checkout: its workflows, its .gitlab-ci.yml, its Jenkinsfile, its Azure and Bitbucket files. */
export function pipelinesOf(ws: Pick<Workspace, 'checkouts'>): Pipeline[] {
  const out: Pipeline[] = [];
  for (const [repo, root] of Object.entries(ws.checkouts ?? {})) {
    if (!root || !existsSync(root)) continue;
    const yaml = (file: string, tool: PipelineTool, read: (y: Y) => Omit<Pipeline, 'repo' | 'file' | 'tool'>) => {
      try { const p = read(obj(parseYaml(readFileSync(join(root, file), 'utf8')))); if (p.jobs.length) out.push({ repo, file, tool, ...p, name: p.name || file }); } catch { /* a file that does not parse is no pipeline Laru can read */ }
    };
    const flows = join(root, '.github', 'workflows');
    if (existsSync(flows)) for (const f of readdirSync(flows).filter((n) => /\.ya?ml$/.test(n)).sort()) yaml(`.github/workflows/${f}`, 'github', github);
    if (existsSync(join(root, '.gitlab-ci.yml'))) yaml('.gitlab-ci.yml', 'gitlab', gitlab);
    for (const f of ['azure-pipelines.yml', 'azure-pipelines.yaml']) if (existsSync(join(root, f))) yaml(f, 'azure', azure);
    if (existsSync(join(root, 'bitbucket-pipelines.yml'))) yaml('bitbucket-pipelines.yml', 'bitbucket', bitbucket);
    if (existsSync(join(root, 'Jenkinsfile'))) { const p = jenkins(readFileSync(join(root, 'Jenkinsfile'), 'utf8')); if (p.jobs.length) out.push({ repo, file: 'Jenkinsfile', tool: 'jenkins', ...p, name: 'Jenkinsfile' }); }
  }
  return out;
}

/** A pipeline that deploys: a job of it names an environment, or runs a deploy. */
export const shipsTo = (p: Pipeline) => p.jobs.some((j) => j.environment || j.does.includes('deploy'));
/** A pipeline whose jobs run tests, or Laru's own checks. */
export const runsTests = (p: Pipeline) => p.jobs.some((j) => j.does.includes('test') || j.does.includes('laru'));

/** An environment by the name people use for it: `production` and `prod` are one. */
const envKey = (s: string) => ({ production: 'prod', prd: 'prod', staging: 'stage', stg: 'stage', development: 'dev', develop: 'dev' } as Record<string, string>)[s.toLowerCase().trim()] ?? s.toLowerCase().trim();

/**
 * The pipelines beside what the infrastructure piece says: the environments they deploy to that it does not name,
 * and the ones it names that no pipeline deploys and nobody says who does (by hand, or from somewhere Laru does not read).
 */
export function deliveryOf(ws: Pick<Workspace, 'checkouts'>, k: Pick<Knowledge, 'pieces'>): { pipelines: Pipeline[]; undocumented: string[]; undeployed: string[] } {
  const pipelines = pipelinesOf(ws);
  const rows = k.pieces.filter((p) => p.type === 'infrastructure').flatMap((p) => (p.fields.envs ?? []) as Row[]).filter((r) => r.env);
  const deployed = [...new Set(pipelines.flatMap((p) => p.jobs.map((j) => j.environment)).filter((e): e is string => !!e))];
  return {
    pipelines,
    undocumented: deployed.filter((e) => !rows.some((r) => envKey(r.env) === envKey(e))),
    // a row whose «Quién despliega» is written already says how it gets there
    undeployed: rows.filter((r) => !String(r.deploys ?? '').trim() && !deployed.some((e) => envKey(r.env) === envKey(e))).map((r) => r.env),
  };
}
