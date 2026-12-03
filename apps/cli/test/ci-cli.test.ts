/** `laru ci`: the CI status of each pipeline and a pipeline run here, as the CLI says them. Neither gh, glab nor act runs here: a fake gh answers. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { run } from '../src/cli.ts';

const capture = () => {
  const out: string[] = [], err: string[] = [];
  return { io: { log: (s: string) => out.push(s), err: (s: string) => err.push(s) }, out, err };
};

test('`laru ci` says what a repo it cannot read or run lacks, and its usage', async () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-ci-')));
  process.env.LARU_HOME = join(tmp, 'home');
  const root = join(tmp, 'ws'), billing = join(tmp, 'billing');
  mkdirSync(billing);
  writeFileSync(join(billing, 'Jenkinsfile'), "pipeline { stages { stage('Build') { steps { sh 'mvn package' } } } }");
  const c = capture();
  assert.equal(await run(['init', root, '--app', 'tienda'], c.io), 0);
  assert.equal(await run(['repo', 'add', billing, '--name', 'billing'], c.io, root), 0, c.err.join('\n'));

  const status = capture();
  assert.equal(await run(['ci', 'status'], status.io, root), 0);
  assert.match(status.out.join('\n'), /^billing: Laru reads the CI status of GitHub Actions on GitHub and of GitLab CI on GitLab; billing has Jenkinsfile$/m, 'a folder project has no forge');

  const local = capture();
  assert.equal(await run(['ci', 'local', 'billing', '--file', 'Jenkinsfile'], local.io, root), 1);
  assert.match(local.err.join('\n'), /Laru runs GitHub Actions \(with act\) and GitLab CI \(with gitlab-ci-local\) here; Jenkinsfile is jenkins/);
  assert.equal(await run(['ci', 'local', 'billing'], local.io, root), 1);
  assert.match(local.err.at(-1)!, /billing has no GitHub Actions workflow or \.gitlab-ci\.yml/);

  const bad = capture();
  assert.equal(await run(['ci', 'local'], bad.io, root), 2, '`laru ci` alone is the CI job');
  assert.match(bad.err[0], /^usage: laru ci .*\| ci status \[--json\] \| ci local <repo>/);
});

test('`laru ci status` exits 1 when a pipeline\'s last run failed, with --json too', async (t) => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-ci-')));
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.LARU_HOME = join(tmp, 'home');
  const root = join(tmp, 'ws'), api = join(tmp, 'api'), bin = join(tmp, 'bin');
  mkdirSync(join(api, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(api, '.github', 'workflows', 'ci.yml'), 'name: CI\non: [push]\njobs:\n  unit:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: api });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/shop/api.git'], { cwd: api });
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho '${JSON.stringify([{ workflowName: 'CI', status: 'completed', conclusion: 'failure', headBranch: 'main', createdAt: '2026-11-27T10:00:00Z', url: 'https://github.com/shop/api/actions/runs/2' }])}'\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  process.env.PATH = `${bin}${delimiter}${path}`;
  const c = capture();
  assert.equal(await run(['init', root, '--app', 'tienda'], c.io), 0);
  assert.equal(await run(['repo', 'add', api, '--name', 'api'], c.io, root), 0, c.err.join('\n'));

  const text = capture();
  assert.equal(await run(['ci', 'status'], text.io, root), 1);
  assert.match(text.out.join('\n'), /^- CI \(\.github\/workflows\/ci\.yml\): failed on main, 2026-11-27T10:00:00Z {2}https:\/\/github\.com\/shop\/api\/actions\/runs\/2$/m);
  const json = capture();
  assert.equal(await run(['ci', 'status', '--json'], json.io, root), 1, 'a script reading the JSON keeps the failure');
  assert.equal((JSON.parse(json.out.join('\n')) as Array<{ pipelines: Array<{ last?: { state: string } }> }>)[0].pipelines[0].last?.state, 'failed');
});
