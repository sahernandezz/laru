/** `laru gate` and `laru ci` from the CLI, as a CI job runs them: exit codes, the JUnit report, the summary, the pipeline file. */
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { acceptFinding, loadWorkspace, parseJunit, stateDir } from '@laru/core';
import { makeFixture } from '../../../packages/core/test/fixture.ts';
import { run } from '../src/cli.ts';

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

  acceptFinding(loadWorkspace(root), 'flow-unstable:flow:pagar', { reason: 'En cuarentena' });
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
  assert.match(readFileSync(file, 'utf8'), /run: laru ci --junit laru-junit\.xml --summary "\$GITHUB_STEP_SUMMARY"/);
  const again = capture();
  assert.equal(await run(['ci', 'init', '--github'], again.io, root), 1);
  assert.match(again.err[0], /already exists; --force writes it again/);
  assert.equal(await run(['ci', 'init', '--github', '--env', 'local', '--force'], capture().io, root), 0);
  assert.match(readFileSync(file, 'utf8'), /laru ci --env local --yes/);
  assert.equal(await run(['ci', 'init', '--gitlab'], capture().io, root), 0);
  assert.ok(existsSync(join(root, '.gitlab-ci.yml')));
  const help = capture();
  assert.equal(await run(['ci', '--help'], help.io, root), 0);
  assert.equal(help.out.join('\n').split('\n').length, 4, 'laru ci, ci init, ci status and ci local');
});
