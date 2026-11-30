/**
 * The quality gates: the check's errors and each policy laru.yaml declares, measured on a real workspace; the CI job's
 * JUnit report and Markdown summary; the workspace's own pipeline file. The secret here is put together when the test
 * runs, so no line of this file has the shape of one (CONSTRAINTS.md, E3).
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import {
  acceptFinding, addRepo, ciFlows, ciJunit, ciPassed, ciPipeline, ciSummary, gates, initWorkspace, knowledgeWrite, loadGraph, loadWorkspace, parseJunit, pipelinesOf, planEnv, refreshMap, stateDir, syncRepos,
  WorkspaceError, type Audit, type CiReport, type Knowledge,
} from '../src/index.ts';
import { makeFixture } from './fixture.ts';

const PASS = ['Zq9', '!vL2', '#pX7w'].join('');

test('each policy declared is a gate, measured now: what fails it is said, and an accepted finding no longer does', async () => {
  const fx = makeFixture();
  const seed = join(fx.tmp, 'seed', 'billing');
  fx.write(seed, { 'api/src/main/resources/application.properties': `quarkus.datasource.password=${PASS}\n` });
  fx.sh(seed, 'add', '-A');
  fx.sh(seed, 'commit', '--quiet', '-m', 'oops');
  fx.sh(seed, 'push', '--quiet', fx.billingUrl.replace('file://', ''), 'main');
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await syncRepos(ws);
  await refreshMap(ws);
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }).ok);
  const g = loadGraph(ws);

  const only = await gates(ws, g);
  assert.deepEqual(only.map((x) => [x.name, x.ok]), [['check', true]], 'with no policy, the check alone');

  // What a fresh CI job has: no coverage report and no run history. Nothing measured is not passed.
  ws.policies = { cobertura: 80, inestables: true };
  const fresh = async () => (await gates(ws, g)).slice(1).map((x) => [x.name, x.ok, Boolean(x.skipped), x.summary]);
  assert.deepEqual(await fresh(), [
    ['cobertura', true, true, 'not measured: no coverage report (the projects\' tests have not run here: laru tests coverage <repo>)'],
    ['inestables', true, true, 'not measured: no flow or test has run here the 3 times that tell one that flips'],
  ]);
  // A report and nothing changed; one result of a flow, as the shared evidence imports: still nothing to measure.
  const checkout = ws.checkouts.billing, file = 'api/src/main/java/acme/Discount.java';
  fx.write(checkout, { 'api/coverage/lcov.info': `SF:${join(checkout, file)}\nDA:1,1\nDA:2,0\nend_of_record\n` });
  const sd = stateDir(ws);
  mkdirSync(join(sd, 'runs'), { recursive: true });
  writeFileSync(join(sd, 'runs', 'index.jsonl'), JSON.stringify({ run: '1', flow: 'pagar', status: 'passed', at: '2026-11-01' }) + '\n');
  assert.deepEqual((await fresh()).map((x) => x[3]), ['not measured: no changed line a coverage report counts', 'not measured: no flow or test has run here the 3 times that tell one that flips']);

  // A change its tests half run: a new class the report ran one of its two lines of.
  fx.write(checkout, { [file]: 'class Discount {\n  int off() { return 0; }\n}\n' });
  // A flow that flips, and the audit that found libraries' vulnerabilities.
  writeFileSync(join(sd, 'runs', 'index.jsonl'), ['passed', 'failed', 'passed'].map((s, i) => JSON.stringify({ run: String(i + 1), flow: 'pagar', status: s, at: '2026-11-01' })).join('\n') + '\n');
  ws.policies = { documento: 90, cobertura: 80, vulnerabilidades: 'medium', secretos: true, inestables: true };

  const by = async () => Object.fromEntries((await gates(ws, g)).map((x) => [x.name, x]));
  let r = await by();
  assert.deepEqual(Object.keys(r), ['check', 'documento', 'cobertura', 'vulnerabilidades', 'secretos', 'inestables'], 'the check first, then the policies in their order');
  assert.ok(r.check.ok, 'a note under the policy is its gate\'s, not the check\'s');
  assert.ok(!r.documento.ok && r.documento.failures.some((f) => f.startsWith('app:comercio note: ')), r.documento.failures.join('\n'));
  assert.deepEqual([r.cobertura.ok, Boolean(r.cobertura.skipped), r.cobertura.summary], [false, false, 'billing under 80% of the changed lines']);
  assert.deepEqual(r.cobertura.failures, ['billing: its tests run 50% of the 2 changed lines', `billing/${file}: lines 2 did not run`]);
  assert.deepEqual([r.vulnerabilidades.ok, r.vulnerabilidades.failures], [false, ['no audit yet: laru deps audit']], 'no audit is no pass');
  assert.ok(!r.secretos.ok && r.secretos.failures.length === 1 && r.secretos.failures[0].includes('application.properties:1 holds a secret (config-secret)'));
  assert.ok(!r.secretos.failures[0].includes(PASS), 'the value is never said');
  assert.deepEqual(r.inestables.failures, ['flow:pagar changed result 2 times in its last 3 runs (passed failed passed) (flow-unstable:flow:pagar)']);

  const audit: Audit = { at: '2026-11-28T10:00:00.000Z', db: { Maven: '2026-11-28' }, services: { 'svc:billing-api': { checked: 4, unresolved: [], packages: [
    { ecosystem: 'Maven', name: 'jackson-databind', version: '2.9.0', direct: true, vulns: [{ id: 'GHSA-a', summary: '', severity: 'HIGH', fixed: '2.9.10' }, { id: 'GHSA-b', summary: '', severity: 'LOW' }] },
    { ecosystem: 'Maven', name: 'snakeyaml', version: '1.0', direct: false, vulns: [{ id: 'GHSA-c', summary: '', severity: 'UNKNOWN' }] },
    { ecosystem: 'Maven', name: 'commons-text', version: '1.9', direct: true, vulns: [{ id: 'GHSA-d', summary: '', severity: 'MEDIUM' }] },
  ] } } };
  writeFileSync(join(sd, 'vulnerabilities.json'), JSON.stringify(audit));
  acceptFinding(ws, r.secretos.failures[0].match(/\((secret-in-code:[^)]+)\)$/)![1], { reason: 'Es la contraseña de la base de datos local' });
  acceptFinding(ws, 'flow-unstable:flow:pagar', { reason: 'En cuarentena hasta arreglar la pasarela simulada' });
  r = await by();
  assert.deepEqual(r.vulnerabilidades.failures, ['svc:billing-api: jackson-databind 2.9.0: GHSA-a HIGH, fixed in 2.9.10', 'svc:billing-api: snakeyaml 1.0 (transitive): GHSA-c UNKNOWN'], 'above medium: only what is above, an unknown severity as high');
  assert.ok(r.secretos.ok && r.inestables.ok && !r.inestables.skipped, 'accepted with a reason: quarantined');
  ws.policies = { vulnerabilidades: 'high' };
  assert.deepEqual((await gates(ws, g)).map((x) => [x.name, x.ok, x.summary]), [['check', true, '2 pieces, no errors'], ['vulnerabilidades', true, 'none above high (audited 2026-11-28)']]);
  ws.policies = { vulnerabilidades: 'none' };
  assert.equal((await gates(ws, g))[1].failures.length, 3, 'none allowed: every vulnerable library');
});

test('laru.yaml says each gate policy with the value it takes, and names the field that does not', () => {
  const root = join(mkdtempSync(join(tmpdir(), 'laru-gates-')), 'ws');
  initWorkspace(root, { app: 'shop' });
  const load = (policies: string) => { writeFileSync(join(root, 'laru.yaml'), `app: shop\npolicies:\n${policies}`); return loadWorkspace(root).policies; };
  assert.deepEqual(load('  vulnerabilidades: low\n  secretos: true\n  inestables: false\n  cobertura: 85\n'), { vulnerabilidades: 'low', secretos: true, inestables: false, cobertura: 85 });
  assert.throws(() => load('  vulnerabilidades: severe\n'), (e: WorkspaceError) => e.at === 'policies.vulnerabilidades');
  assert.throws(() => load('  secretos: si\n'), (e: WorkspaceError) => e.at === 'policies.secretos');
  assert.throws(() => load('  inestables: 1\n'), (e: WorkspaceError) => e.at === 'policies.inestables');
});

test('the CI job as a JUnit report and as a Markdown summary: a case per step, gate and flow; what fails each, said', () => {
  const report: CiReport = {
    title: 'Tienda', env: 'local',
    steps: [{ name: 'sync', ok: true, summary: '2 of 2 projects ready', failures: [], ms: 1200 }, { name: 'map', ok: true, summary: '40 nodes', failures: [], ms: 300 }],
    gates: [{ name: 'check', ok: true, summary: '12 pieces, no errors', failures: [] }, { name: 'cobertura', ok: false, summary: 'shop under 80% | of the changed lines', failures: ['shop: its tests run 50% of the 2 changed lines', 'shop/src/a.ts: lines 2 did not run <here>'] }],
    flows: [{ name: 'devolver', ok: true, summary: 'passed', failures: [], ms: 9000 }, { name: 'pagar', ok: false, skipped: true, summary: 'skipped', failures: [] }],
  };
  assert.equal(ciPassed(report), false);
  const { at, cases } = parseJunit(ciJunit(report, Date.parse('2026-11-29')));
  assert.equal(at, Date.parse('2026-11-29'));
  assert.deepEqual(cases.map((c) => [c.classname, c.name, c.status]), [['steps', 'sync', 'passed'], ['steps', 'map', 'passed'], ['gates', 'check', 'passed'], ['gates', 'cobertura', 'failed'], ['flows', 'devolver', 'passed'], ['flows', 'pagar', 'skipped']]);
  assert.equal(cases[3].message, 'shop under 80% | of the changed lines; shop: its tests run 50% of the 2 changed lines; shop/src/a.ts: lines 2 did not run <here>', 'what fails it, in its failure');
  assert.equal(cases[0].ms, 1200);
  const md = ciSummary(report);
  assert.match(md, /^## Laru · Tienda: failed\n/);
  assert.ok(md.includes('| ✕ | cobertura | shop under 80% \\| of the changed lines |'), 'a | in a cell does not break the table');
  assert.ok(md.includes('| | Flow on local | |') && md.includes('| · | pagar | skipped |'));
  assert.ok(md.includes('### cobertura\n\n- shop: its tests run 50% of the 2 changed lines\n- shop/src/a.ts: lines 2 did not run &lt;here>'), md);
  assert.equal(ciPassed({ ...report, gates: report.gates.slice(0, 1) }), true, 'a skipped flow fails nothing');

  const flows = ciFlows({ id: '12', results: { devolver: { status: 'passed', ms: 9000 }, pagar: { status: 'failed', steps: 6, failedStep: 4 }, cobrar: { status: 'cached', cachedFrom: '9' }, otro: { status: 'skipped' } } });
  assert.deepEqual(flows.map((f) => [f.name, f.ok, Boolean(f.skipped), f.summary, f.failures]), [
    ['devolver', true, false, 'passed', []], ['pagar', false, false, 'failed at step 4 of 6', ['its evidence: laru runs show 12 --flow pagar']],
    ['cobrar', true, false, 'passed before with the same inputs (run 9)', []], ['otro', false, true, 'skipped', []],
  ]);
  assert.deepEqual(ciFlows({ id: '12', results: { pagar: { status: 'failed' } } }, { pagar: 'laru-evidence/pagar' })[0].failures, ['its evidence, masked: laru-evidence/pagar'], 'in CI, the artifact that outlives the job\'s machine');
});

test('the workspace\'s own pipeline: Node, Laru as its README installs it, and laru ci with the env its test plans name, read back as a Laru job', () => {
  const plan = (environments: string, status = 'active') => ({ type: 'test-plan', status, fields: { environments } });
  const k = (...pieces: Array<ReturnType<typeof plan>>) => ({ pieces }) as unknown as Pick<Knowledge, 'pieces'>;
  assert.equal(planEnv(k(plan('Los contratos corren en el entorno `full`; los flujos en local-pagos.')), ['local', 'full', 'local-pagos']), 'full', 'the first env of the workspace a plan names, by its whole name');
  assert.equal(planEnv(k(plan('Todo en qa.', 'deprecated'), plan('Sin entorno.')), ['qa']), undefined, 'a deprecated plan names nothing');

  const gh = ciPipeline({ tool: 'github', env: 'local', branch: 'main', dir: '' });
  assert.equal(gh.file, '.github/workflows/laru.yml');
  const y = parse(gh.text) as { on: { push: { branches: string[] } }; jobs: { laru: { env?: Record<string, string>; steps: Array<{ name?: string; run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, unknown> }> } } };
  assert.deepEqual(y.on.push.branches, ['main']);
  const steps = y.jobs.laru.steps;
  assert.ok(steps.some((s) => s.uses === 'actions/setup-node@v4' && s.with?.['node-version'] === 24));
  assert.match(steps.find((s) => s.run?.includes('git clone'))!.run!, /git clone --depth 1 https:\/\/github\.com\/sahernandezz\/laru\.git "\$RUNNER_TEMP\/laru"\n.*\npnpm install --frozen-lockfile\npnpm --dir apps\/cli link --global\npnpm exec playwright install --with-deps chromium/);
  assert.equal(steps.find((s) => s.run?.startsWith('laru '))!.run, 'laru ci --env local --yes --base "${{ github.event.pull_request.base.sha || github.event.before }}" --evidence laru-evidence --junit laru-junit.xml --summary "$GITHUB_STEP_SUMMARY"');
  // The env's vault secrets: the key from a CI secret, into a file (a runner has no keychain), when the vault has any.
  assert.deepEqual(y.jobs.laru.env, { LARU_VAULT_KEYSTORE: 'file' });
  const vault = steps.find((s) => s.name === 'the vault key')!;
  assert.deepEqual([vault.env, vault.run], [{ LARU_VAULT_KEY: '${{ secrets.LARU_VAULT_KEY }}' }, 'if [ -f "vault/secrets.enc" ]; then printf %s "$LARU_VAULT_KEY" | laru vault key import; fi']);
  assert.ok(steps.indexOf(vault) < steps.findIndex((s) => s.run?.startsWith('laru ')), 'before laru ci');
  // A failed flow's masked evidence outlives the job's machine.
  assert.deepEqual(steps.at(-1), { uses: 'actions/upload-artifact@v4', if: 'failure()', with: { name: 'laru-evidence', path: 'laru-evidence/', 'if-no-files-found': 'ignore' } });
  const bare = parse(ciPipeline({ tool: 'github', branch: 'trunk', dir: 'docs/laru' }).text) as typeof y;
  assert.equal(bare.jobs.laru.steps.find((s) => s.run?.startsWith('laru '))!.run, 'laru -C "docs/laru" ci --junit laru-junit.xml --summary "$GITHUB_STEP_SUMMARY"', 'no env: no flows and no browser; the workspace in a folder of its git');
  assert.ok(!bare.jobs.laru.steps.some((s) => s.run?.includes('playwright') || s.run?.includes('vault')));
  const inFolder = parse(ciPipeline({ tool: 'github', env: 'local', branch: 'main', dir: 'docs/laru' }).text) as typeof y;
  assert.equal(inFolder.jobs.laru.steps.find((s) => s.name === 'the vault key')!.run, 'if [ -f "docs/laru/vault/secrets.enc" ]; then printf %s "$LARU_VAULT_KEY" | laru -C "docs/laru" vault key import; fi');

  const gl = ciPipeline({ tool: 'gitlab', branch: 'main', dir: '' });
  const job = (parse(gl.text) as { laru: { image?: string; variables: Record<string, string>; script: string[]; artifacts: { paths: string[]; reports: { junit: string } } } }).laru;
  assert.deepEqual([gl.file, job.image, job.artifacts.reports.junit, job.script.at(-1)], ['.gitlab-ci.yml', 'node:24', 'laru-junit.xml', 'laru ci --junit laru-junit.xml --summary laru-summary.md']);
  assert.deepEqual([job.variables, job.artifacts.paths], [{ GIT_DEPTH: '0' }, ['laru-summary.md']]);
  const glEnv = ciPipeline({ tool: 'gitlab', env: 'local', branch: 'main', dir: '' });
  const withEnv = (parse(glEnv.text) as { laru: typeof job }).laru;
  assert.equal(withEnv.image, undefined, 'an env needs Docker on the job\'s own machine: a shell runner, not an image');
  assert.match(glEnv.text, /a shell runner with Node 24, pnpm 10, Docker/);
  assert.equal(withEnv.script.at(-1), 'laru ci --env local --yes --base "${CI_MERGE_REQUEST_DIFF_BASE_SHA:-$CI_COMMIT_BEFORE_SHA}" --evidence laru-evidence --junit laru-junit.xml --summary laru-summary.md');
  assert.deepEqual([withEnv.variables, withEnv.artifacts.paths, withEnv.script.at(-2)], [{ GIT_DEPTH: '0', LARU_VAULT_KEYSTORE: 'file' }, ['laru-summary.md', 'laru-evidence/'], 'if [ -f "vault/secrets.enc" ]; then printf %s "$LARU_VAULT_KEY" | laru vault key import; fi']);
  assert.match(glEnv.text, /a masked CI\/CD variable LARU_VAULT_KEY holds/);

  // Laru reads the file it wrote as a pipeline whose job runs Laru, as it reads a project's.
  const dir = mkdtempSync(join(tmpdir(), 'laru-pipeline-'));
  for (const p of [gh, glEnv]) { mkdirSync(join(dir, p.file, '..'), { recursive: true }); writeFileSync(join(dir, p.file), p.text); }
  assert.deepEqual(pipelinesOf({ checkouts: { ws: dir } }).map((p) => [p.tool, p.jobs.map((j) => j.does.includes('laru'))]), [['github', [true]], ['gitlab', [true]]]);
});
