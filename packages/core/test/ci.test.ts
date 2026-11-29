/** The repos' CI beside their pipelines: the last run of each, read from gh or glab, and a pipeline run here with act or gitlab-ci-local. Neither CLI ever runs here. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ciLocalPlan, ciStatus, forgeOf, parseGhRuns, parseGlabPipelines, type CiExec, type RepoConfig } from '../src/index.ts';

const put = (root: string, files: Record<string, string>) => { for (const [f, text] of Object.entries(files)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), text); } };
const dir = () => mkdtempSync(join(tmpdir(), 'laru-ci-'));
const repo = (name: string, url: string): RepoConfig => ({ name, source: 'git', url, branch: 'main', role: 'service' });
const JOB = 'jobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n';

const GH_RUNS = JSON.stringify([
  { name: 'feat: refunds', workflowName: 'CI', status: 'in_progress', conclusion: '', headBranch: 'refunds', createdAt: '2026-11-28T10:00:00Z', url: 'https://github.com/shop/api/actions/runs/3' },
  { name: 'fix: totals', workflowName: 'CI', status: 'completed', conclusion: 'failure', headBranch: 'main', createdAt: '2026-11-27T10:00:00Z', url: 'https://github.com/shop/api/actions/runs/2' },
  { name: 'nightly', workflowName: '.github/workflows/nightly.yml', status: 'completed', conclusion: 'success', headBranch: 'main', createdAt: '2026-11-26T03:00:00Z', url: 'javascript:alert(1)' },
  { name: 'pages', workflowName: 'pages-build-deployment', status: 'completed', conclusion: 'success', headBranch: 'main', createdAt: '2026-11-28T11:00:00Z', url: 'https://github.com/shop/api/actions/runs/4' },
]);
const GLAB = JSON.stringify([
  { id: 9, status: 'success', ref: 'main', created_at: '2026-11-28T09:00:00Z', web_url: 'https://git.acme.test/shop/web/-/pipelines/9' },
  { id: 8, status: 'failed', ref: 'main', created_at: '2026-11-27T09:00:00Z', web_url: 'https://git.acme.test/shop/web/-/pipelines/8' },
]);

test("gh's and glab's runs read the same: state, branch, when and a link that is only ever http", () => {
  assert.deepEqual(parseGhRuns(GH_RUNS).map((r) => [r.workflow, r.state, r.branch, r.url]), [
    ['CI', 'running', 'refunds', 'https://github.com/shop/api/actions/runs/3'],
    ['CI', 'failed', 'main', 'https://github.com/shop/api/actions/runs/2'],
    ['.github/workflows/nightly.yml', 'passed', 'main', ''],
    ['pages-build-deployment', 'passed', 'main', 'https://github.com/shop/api/actions/runs/4'],
  ]);
  assert.deepEqual(parseGhRuns(JSON.stringify([{ workflowName: 'X', status: 'queued' }, { workflowName: 'X', status: 'completed', conclusion: 'cancelled' }])).map((r) => r.state), ['queued', 'canceled']);
  assert.deepEqual(parseGlabPipelines(GLAB).map((r) => [r.workflow, r.state, r.at]), [['.gitlab-ci.yml', 'passed', '2026-11-28T09:00:00Z'], ['.gitlab-ci.yml', 'failed', '2026-11-27T09:00:00Z']]);
  assert.deepEqual([forgeOf('git@github.com:shop/api.git', []), forgeOf('https://github.acme.test/shop/api', []), forgeOf('https://gitlab.com/shop/web.git', []), forgeOf('https://git.acme.test/shop/web.git', ['.gitlab-ci.yml']), forgeOf('https://bitbucket.org/shop/old.git', ['Jenkinsfile']), forgeOf('', ['.gitlab-ci.yml'])], ['github', 'github', 'gitlab', 'gitlab', undefined, undefined], 'a self-hosted GitLab by its pipeline file; a folder project has no forge');
});

test("each pipeline gets its last run from the person's own CLI in its checkout; a CLI missing or not logged in says how", async () => {
  const api = dir(), web = dir(), old = dir(), mob = dir(), lib = dir(), noci = dir();
  put(api, { '.github/workflows/ci.yml': `name: CI\non: [push]\n${JOB}`, '.github/workflows/nightly.yml': `on: { schedule: [{ cron: '0 3 * * *' }] }\n${JOB}`, '.github/workflows/release.yml': `name: Release\non: [workflow_dispatch]\n${JOB}` });
  put(web, { '.gitlab-ci.yml': 'unit:\n  script: [npm test]\n' });
  put(old, { Jenkinsfile: "pipeline { stages { stage('Build') { steps { sh 'mvn package' } } } }" });
  put(mob, { '.github/workflows/ci.yml': `on: [push]\n${JOB}` });
  put(lib, { '.gitlab-ci.yml': 'unit:\n  script: [npm test]\n' });
  const calls: string[] = [];
  const fake: CiExec = async (cmd, args, cwd) => {
    calls.push(`${cwd === api ? 'api' : cwd === web ? 'web' : cwd === mob ? 'mob' : cwd === lib ? 'lib' : '?'}: ${cmd} ${args.join(' ')}`);
    if (cwd === api) return { code: 0, out: GH_RUNS, err: '' };
    if (cwd === web) return { code: 0, out: GLAB, err: '' };
    if (cwd === mob) return { code: 4, out: '', err: 'To get started with GitHub CLI, please run:  gh auth login' };
    return { code: 127, out: '', err: 'spawn glab ENOENT' };
  };
  const ws = {
    repos: [repo('api', 'git@github.com:shop/api.git'), repo('web', 'https://git.acme.test/shop/web.git'), repo('old', 'https://bitbucket.org/shop/old.git'), repo('mob', 'https://github.com/shop/mob'), repo('lib', 'https://gitlab.com/shop/lib'), repo('noci', 'https://github.com/shop/noci')],
    checkouts: { api, web, old, mob, lib, noci },
  };
  const out = await ciStatus(ws, fake);
  assert.deepEqual(calls.sort(), [
    'api: gh run list --limit 100 --json name,status,conclusion,headBranch,createdAt,url,workflowName',
    'lib: glab ci list -F json -P 50', 'mob: gh run list --limit 100 --json name,status,conclusion,headBranch,createdAt,url,workflowName', 'web: glab ci list -F json -P 50',
  ], 'only the repos on a forge with its pipelines ask; one without pipelines is not asked about');
  const by = Object.fromEntries(out.map((r) => [r.repo, r]));
  assert.deepEqual(by.api.pipelines.map((p) => [p.file, p.last?.state, p.last?.branch]), [
    ['.github/workflows/ci.yml', 'running', 'refunds'], ['.github/workflows/nightly.yml', 'passed', 'main'], ['.github/workflows/release.yml', undefined, undefined],
  ], 'by its name, or its path when it has none; the newest run; a workflow Laru did not read (pages) is not shown');
  assert.deepEqual(by.web.pipelines.map((p) => [p.file, p.last?.state, p.last?.url]), [['.gitlab-ci.yml', 'passed', 'https://git.acme.test/shop/web/-/pipelines/9']]);
  assert.deepEqual([by.old.skipped?.key, by.mob.skipped?.key, by.lib.skipped?.key, by.noci], ['unsupported', 'gh-auth', 'glab-missing', undefined]);
  assert.match(by.mob.skipped!.why, /gh auth login/);
  assert.deepEqual(by.mob.pipelines.map((p) => p.file), ['.github/workflows/ci.yml'], 'its pipelines still listed, with no run');
});

test('a pipeline runs here with act or gitlab-ci-local when this machine has them; what it lacks is said', (t) => {
  const bin = dir(), home = dir(), api = dir(), web = dir(), old = dir();
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  t.after(() => { for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  Object.assign(process.env, { PATH: bin, HOME: home, XDG_CONFIG_HOME: join(home, 'xdg') });
  put(api, { '.github/workflows/ci.yml': `name: CI\non: [push]\n${JOB}`, '.github/workflows/pr.yml': `on: { pull_request: {} }\n${JOB}` });
  put(web, { '.gitlab-ci.yml': 'unit:\n  script: [npm test]\n' });
  put(old, { Jenkinsfile: "pipeline { stages { stage('Build') { steps { sh 'mvn package' } } } }" });
  const ws = { repos: [repo('api', 'https://github.com/shop/api'), repo('web', 'https://gitlab.com/shop/web'), repo('old', 'https://bitbucket.org/shop/old'), repo('gone', 'https://github.com/shop/gone')], checkouts: { api, web, old } };

  assert.equal(ciLocalPlan(ws, 'api', { file: '.github/workflows/ci.yml' }).skipped?.key, 'act-missing');
  put(bin, { act: '', 'gitlab-ci-local': '' });
  assert.equal(ciLocalPlan(ws, 'api', { file: '.github/workflows/ci.yml' }).skipped?.key, 'act-unconfigured', 'act would ask for its image with no terminal to answer');
  put(home, { 'xdg/act/actrc': '-P ubuntu-latest=catthehacker/ubuntu:act-latest\n' });
  const step = (r: ReturnType<typeof ciLocalPlan>) => r.plan && [r.plan.tool, r.plan.project, r.plan.name, r.plan.steps.map((s) => [s.cmd, ...s.args].join(' '))];
  assert.deepEqual(step(ciLocalPlan(ws, 'api', { file: '.github/workflows/ci.yml' })), ['act', api, 'api:.github/workflows/ci.yml', ['act -W .github/workflows/ci.yml']]);
  assert.deepEqual(step(ciLocalPlan(ws, 'api', { file: '.github/workflows/pr.yml' }))?.[3], ['act pull_request -W .github/workflows/pr.yml'], 'for the event it runs on');
  assert.deepEqual(step(ciLocalPlan(ws, 'api', { file: '.github/workflows/pr.yml', job: 'test' }))?.[3], ['act -W .github/workflows/pr.yml -j test'], 'a job alone, whatever starts it');
  assert.deepEqual(step(ciLocalPlan(ws, 'web')), ['gitlab-ci-local', web, 'web:.gitlab-ci.yml', ['gitlab-ci-local']], 'its one pipeline needs no file');
  assert.deepEqual(step(ciLocalPlan(ws, 'web', { job: 'unit' }))?.[3], ['gitlab-ci-local unit']);
  assert.equal(ciLocalPlan(ws, 'old', { file: 'Jenkinsfile' }).skipped?.key, 'not-local');
  assert.throws(() => ciLocalPlan(ws, 'api'), /several pipelines; say which with its file: \.github\/workflows\/ci\.yml, \.github\/workflows\/pr\.yml/);
  assert.throws(() => ciLocalPlan(ws, 'api', { file: '.github/workflows/nope.yml' }), /no pipeline \.github\/workflows\/nope\.yml in api/);
  assert.throws(() => ciLocalPlan(ws, 'old'), /no GitHub Actions workflow or \.gitlab-ci\.yml/);
  assert.throws(() => ciLocalPlan(ws, 'web', { job: '--privileged' }), /not a flag/);
  assert.throws(() => ciLocalPlan(ws, 'gone'), /not cloned/);
  assert.throws(() => ciLocalPlan(ws, 'nope'), /no such project/);
});
