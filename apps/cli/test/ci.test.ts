/** `laru gate` and `laru ci` from the CLI, as a CI job runs them: exit codes, the JUnit report, the summary, the pipeline file. */
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { acceptFinding, loadWorkspace, parseJunit, stateDir } from '@laru/core';
import { makeFixture } from '@laru/core/test/fixture';
import { run } from '../src/cli.ts';
import { VERSION } from '../src/version.ts';

const capture = () => {
  const out: string[] = [], err: string[] = [];
  return { io: { log: (s: string) => out.push(s), err: (s: string) => err.push(s) }, out, err };
};

test('laru gate and laru ci exit 1 on a failing gate, say what fails it, and write the JUnit report and the summary', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  assert.equal(await run(['init', root, '--app', 'comercio', '--title', 'Comercio'], capture().io), 0);
  assert.equal(await run(['repo', 'add', fx.billingUrl], capture().io, root), 0);
  appendFileSync(join(root, 'laru.yaml'), 'policies:\n  inestables: true\n');
  const fresh = capture();
  assert.equal(await run(['gate'], fresh.io, root), 0, 'nothing to measure fails nothing');
  assert.match(fresh.out.join('\n'), /· inestables {8}not measured: no flow or test has run here/, 'and is not said passed');
  const sd = stateDir({ root });
  mkdirSync(join(sd, 'runs'), { recursive: true });
  writeFileSync(join(sd, 'runs', 'index.jsonl'), ['passed', 'failed', 'passed'].map((s, i) => JSON.stringify({ run: String(i + 1), flow: 'pagar', status: s, at: '2026-11-01' })).join('\n') + '\n');

  const gate = capture();
  assert.equal(await run(['gate'], gate.io, root), 1);
  assert.match(gate.out.join('\n'), /✓ check {13}\d+ pieces, no errors\n✕ inestables {8}1 unstable tests or flows\n {4}flow:pagar changed result 2 times/);
  const json = capture();
  assert.equal(await run(['gate', '--json'], json.io, root), 1);
  assert.deepEqual((JSON.parse(json.out.join('\n')) as Array<{ name: string; ok: boolean }>).map((x) => [x.name, x.ok]), [['check', true], ['inestables', false]]);

  const ci = capture();
  assert.equal(await run(['ci', '--env', 'local', '--base', '0000000', '--junit', 'out/laru.xml', '--summary', 'out/summary.md'], ci.io, root), 1, 'a failing gate fails the job');
  const said = ci.out.join('\n');
  assert.match(said, /✓ sync {14}1 of 1 projects ready\n✓ map {15}\d+ nodes/);
  assert.match(said, /· flows {13}no flow the change affects: local not brought up/, 'no flow to play: the env is not brought up');
  assert.match(said, /laru ci failed: inestables$/);
  const { cases } = parseJunit(readFileSync(join(root, 'out', 'laru.xml'), 'utf8'));
  assert.deepEqual(cases.map((c) => `${c.classname}.${c.name} ${c.status}`), ['steps.sync passed', 'steps.map passed', 'steps.flows skipped', 'gates.check passed', 'gates.inestables failed']);
  assert.match(readFileSync(join(root, 'out', 'summary.md'), 'utf8'), /^## Laru · Comercio: failed\n[\s\S]*### inestables\n\n- flow:pagar changed result/);

  // In a pipeline that measures more after it, laru ci leaves the gates to laru gate, whose report and summary the job's carry.
  const before = capture();
  assert.equal(await run(['ci', '--no-gates', '--junit', 'out/laru.xml', '--summary', 'out/summary.md'], before.io, root), 0, 'no gate held here');
  assert.ok(!before.out.some((l) => l.includes('inestables')));
  assert.equal(await run(['gate', '--junit', 'out/gates.xml', '--summary', 'out/summary.md'], capture().io, root), 1);
  assert.deepEqual(parseJunit(readFileSync(join(root, 'out', 'gates.xml'), 'utf8')).cases.map((c) => `${c.classname}.${c.name} ${c.status}`), ['gates.check passed', 'gates.inestables failed']);
  assert.match(readFileSync(join(root, 'out', 'summary.md'), 'utf8'), /^## Laru · Comercio: passed\n[\s\S]*\| ✓ \| map \|[\s\S]*\n\n## Laru · Comercio · gates: failed\n[\s\S]*\| ✕ \| inestables \|[\s\S]*### inestables\n/, 'laru ci\'s steps, then the gates');

  acceptFinding(loadWorkspace(root), 'flow-unstable:flow:pagar', { reason: 'En cuarentena', owner: 'Plataforma', until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) });
  const green = capture();
  assert.equal(await run(['ci'], green.io, root), 0);
  assert.equal(green.out.at(-1), '\nlaru ci passed');
  assert.equal(await run(['ci', 'bogus'], capture().io, root), 2);
});

test('laru ci init writes the workspace\'s own pipeline at the root of its git, once unless --force', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  assert.equal(await run(['init', root, '--app', 'comercio'], capture().io), 0);
  assert.equal(await run(['ci', 'init'], capture().io, root), 2, 'which CI it is for');
  const c = capture();
  assert.equal(await run(['ci', 'init', '--github'], c.io, root), 0);
  assert.match(c.out[0], /laru\.yml: laru ci, with no env \(no test plan names one\)/);
  const file = join(root, '.github', 'workflows', 'laru.yml');
  assert.match(readFileSync(file, 'utf8'), /run: laru ci --no-gates --junit laru-junit\.xml --summary "\$GITHUB_STEP_SUMMARY"/);
  const again = capture();
  assert.equal(await run(['ci', 'init', '--github'], again.io, root), 1);
  assert.match(again.err[0], /already exists; --force writes it again/);
  assert.equal(await run(['ci', 'init', '--github', '--env', 'local', '--force'], capture().io, root), 0);
  assert.match(readFileSync(file, 'utf8'), /laru ci --env local --yes/);
  assert.match(readFileSync(file, 'utf8'), new RegExp(`git clone --depth 1 --branch v${VERSION.replace(/\./g, '\\.')} `), 'Laru at the version that wrote it');
  assert.match(readFileSync(file, 'utf8'), /\n {8}run: laru gate --junit laru-gates\.xml --summary "\$GITHUB_STEP_SUMMARY"\n/, 'the gates last');
  for (const [flag, name] of [['--gitlab', '.gitlab-ci.yml'], ['--jenkins', 'Jenkinsfile'], ['--azure', 'azure-pipelines.yml'], ['--bitbucket', 'bitbucket-pipelines.yml']]) {
    assert.equal(await run(['ci', 'init', flag], capture().io, root), 0, flag);
    assert.match(readFileSync(join(root, name), 'utf8'), /laru gate/, name);
  }
  const help = capture();
  assert.equal(await run(['ci', '--help'], help.io, root), 0);
  assert.equal(help.out.join('\n').split('\n').length, 4, 'laru ci, ci init, ci status and ci local');
});

test('laru tests mutation --since-verified mutates what laru.lock has not verified: a CI clone is at the commit its map read', async () => {
  const fx = makeFixture();
  const seed = join(fx.tmp, 'seed', 'portal'), verified = fx.sh(seed, 'rev-parse', 'HEAD');
  fx.write(seed, { 'src/server.ts': 'export {};\n' });
  fx.sh(seed, 'commit', '--quiet', '-am', 'feat: a change');
  fx.sh(seed, 'push', '--quiet', fx.portalUrl.replace('file://', ''), 'main');
  const root = join(fx.tmp, 'ws');
  assert.equal(await run(['init', root, '--app', 'comercio'], capture().io), 0);
  assert.equal(await run(['repo', 'add', fx.portalUrl], capture().io, root), 0);
  assert.equal(await run(['map'], capture().io, root), 0);
  const since = capture();
  assert.equal(await run(['tests', 'mutation', 'portal'], since.io, root), 0);
  assert.match(since.out.at(-1)!, /nothing to mutate$/, 'since the map read it, a fresh clone changed nothing');
  const never = capture();
  assert.equal(await run(['tests', 'mutation', 'portal', '--since-verified'], never.io, root), 1);
  assert.equal(never.err[0], 'laru.lock has no verified commit of portal: laru verify');
  writeFileSync(join(root, 'laru.lock'), `repos:\n  portal: ${verified}\n`);
  const m = capture();
  assert.equal(await run(['tests', 'mutation', 'portal', '--since-verified'], m.io, root), 1, 'the change is there to mutate (its build lacks Stryker here)');
  assert.match(m.err.join('\n'), /^portal:\.: Stryker mutates JavaScript and TypeScript/m);
});
