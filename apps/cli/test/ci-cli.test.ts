/** `laru ci`: the CI status of each pipeline and a pipeline run here, as the CLI says them. Neither gh, glab nor act runs here. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  assert.equal(await run(['ci'], bad.io, root), 2);
  assert.match(bad.err[0], /^usage: laru ci status/);
});
