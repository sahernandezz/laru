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
  acceptFinding, addRepo, CI_TOOLS, ciFlows, ciJunit, ciPassed, ciPipeline, ciSteps, ciSummary, gates, initWorkspace, jenkins, junitXml, knowledgeWrite, loadGraph, loadKnowledge, loadSpecs, loadWorkspace, openApiChanges, parseJunit, pipelinesOf, planEnv, refreshMap,
  saveLoadResult, stateDir, syncRepos, WorkspaceError, type Audit, type CiReport, type CiTool, type Knowledge,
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
  acceptFinding(ws, r.secretos.failures[0].match(/\((secret-in-code:[^)]+)\)$/)![1], { reason: 'Es la contraseña de la base de datos local', owner: 'Plataforma', until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) });
  acceptFinding(ws, 'flow-unstable:flow:pagar', { reason: 'En cuarentena hasta arreglar la pasarela simulada', owner: 'Plataforma', until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) });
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

const V = '0.1.0-beta.24';
type GhStep = { name?: string; run?: string; uses?: string; if?: string; env?: Record<string, string>; with?: Record<string, unknown>; 'continue-on-error'?: boolean };

test('the workspace\'s own pipeline on GitHub and GitLab: Node, Laru at its own version, laru ci with the env its test plans name, laru gate last; read back as a Laru job', () => {
  const plan = (environments: string, status = 'active') => ({ type: 'test-plan', status, fields: { environments } });
  const k = (...pieces: Array<ReturnType<typeof plan>>) => ({ pieces }) as unknown as Pick<Knowledge, 'pieces'>;
  assert.equal(planEnv(k(plan('Los contratos corren en el entorno `full`; los flujos en local-pagos.')), ['local', 'full', 'local-pagos']), 'full', 'the first env of the workspace a plan names, by its whole name');
  assert.equal(planEnv(k(plan('Todo en qa.', 'deprecated'), plan('Sin entorno.')), ['qa']), undefined, 'a deprecated plan names nothing');
  const gate = [{ name: 'laru gate', run: 'laru gate' }];

  const gh = ciPipeline({ tool: 'github', env: 'local', branch: 'main', dir: '', version: V, steps: gate });
  assert.equal(gh.file, '.github/workflows/laru.yml');
  const y = parse(gh.text) as { on: { push: { branches: string[] } }; jobs: { laru: { env?: Record<string, string>; steps: GhStep[] } } };
  assert.deepEqual(y.on.push.branches, ['main']);
  const steps = y.jobs.laru.steps;
  // each action by the commit its tag was at, the tag beside: a tag can be moved, a commit cannot
  assert.deepEqual(steps.filter((s) => s.uses).map((s) => s.uses), [
    'actions/checkout@11d5960a326750d5838078e36cf38b85af677262', 'pnpm/action-setup@fc06bc1257f339d1d5d8b3a19a8cae5388b55320', 'actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020',
    'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02', 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02',
  ]);
  assert.match(gh.text, /- uses: actions\/checkout@[0-9a-f]{40} # v4\.4\.0\n/);
  assert.ok(steps.some((s) => s.uses?.startsWith('actions/setup-node@') && s.with?.['node-version'] === 24));
  // Laru at the version that wrote the file, by its tag, never what its default branch has that day
  assert.match(steps.find((s) => s.run?.includes('git clone'))!.run!, new RegExp(`git clone --depth 1 --branch v${V.replace(/\./g, '\\.')} https://github\\.com/sahernandezz/laru\\.git "\\$RUNNER_TEMP/laru"\n.*\npnpm install --frozen-lockfile\npnpm --dir apps/cli link --global\npnpm exec playwright install --with-deps chromium`));
  assert.equal(steps.find((s) => s.name === 'laru ci')!.run, 'laru ci --env local --yes --base "${{ github.event.pull_request.base.sha || github.event.before }}" --evidence laru-evidence --no-gates --junit laru-junit.xml --summary "$GITHUB_STEP_SUMMARY"', 'the gates left to laru gate: a step after measures what some hold');
  assert.deepEqual(steps.find((s) => s.name === 'laru gate'), { name: 'laru gate', run: 'laru gate --junit laru-gates.xml --summary "$GITHUB_STEP_SUMMARY"' }, 'the gates last, with everything measured, in the job\'s report and summary');
  assert.deepEqual(steps.find((s) => s.with?.name === 'laru-junit')!.with!.path, 'laru-junit.xml\nlaru-gates.xml\n', 'both reports');
  assert.ok(steps.findIndex((s) => s.name === 'laru ci') < steps.findIndex((s) => s.name === 'laru gate'));
  // The env's vault secrets: the key from a CI secret, into a file (a runner has no keychain), when the vault has any.
  assert.deepEqual(y.jobs.laru.env, { LARU_VAULT_KEYSTORE: 'file' });
  const vault = steps.find((s) => s.name === 'the vault key')!;
  assert.deepEqual([vault.env, vault.run], [{ LARU_VAULT_KEY: '${{ secrets.LARU_VAULT_KEY }}' }, 'if [ -f "vault/secrets.enc" ]; then printf %s "$LARU_VAULT_KEY" | laru vault key import; fi']);
  assert.ok(steps.indexOf(vault) < steps.findIndex((s) => s.name === 'laru ci'), 'before laru ci');
  // A failed flow's masked evidence outlives the job's machine.
  assert.deepEqual(steps.at(-1), { uses: 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02', if: 'failure()', with: { name: 'laru-evidence', path: 'laru-evidence/', 'if-no-files-found': 'ignore' } });
  const bare = parse(ciPipeline({ tool: 'github', branch: 'trunk', dir: 'docs/laru', version: V, steps: [{ name: 'laru gate', run: 'laru -C "docs/laru" gate' }] }).text) as typeof y;
  assert.equal(bare.jobs.laru.steps.find((s) => s.name === 'laru ci')!.run, 'laru -C "docs/laru" ci --no-gates --junit laru-junit.xml --summary "$GITHUB_STEP_SUMMARY"', 'no env: no flows and no browser; the workspace in a folder of its git');
  assert.ok(!bare.jobs.laru.steps.some((s) => s.run?.includes('playwright') || s.run?.includes('vault')));
  const inFolder = parse(ciPipeline({ tool: 'github', env: 'local', branch: 'main', dir: 'docs/laru', version: V, steps: gate }).text) as typeof y;
  assert.equal(inFolder.jobs.laru.steps.find((s) => s.name === 'the vault key')!.run, 'if [ -f "docs/laru/vault/secrets.enc" ]; then printf %s "$LARU_VAULT_KEY" | laru -C "docs/laru" vault key import; fi');

  const gl = ciPipeline({ tool: 'gitlab', branch: 'main', dir: '', version: V, steps: gate });
  const job = (parse(gl.text) as { laru: { image?: string; variables: Record<string, string>; script: string[]; artifacts: { paths: string[]; reports: { junit: string[] } } } }).laru;
  assert.deepEqual([gl.file, job.image, job.artifacts.reports.junit, job.script.at(-2), job.script.at(-1)], ['.gitlab-ci.yml', 'node:24', ['laru-junit.xml', 'laru-gates.xml'], 'laru ci --no-gates --junit laru-junit.xml --summary laru-summary.md', 'laru gate --junit laru-gates.xml --summary laru-summary.md']);
  assert.ok(job.script.some((l) => l.includes(`git clone --depth 1 --branch v${V} `)));
  assert.deepEqual([job.variables, job.artifacts.paths], [{ GIT_DEPTH: '0' }, ['laru-summary.md']]);
  const glEnv = ciPipeline({ tool: 'gitlab', env: 'local', branch: 'main', dir: '', version: V, steps: gate });
  const withEnv = (parse(glEnv.text) as { laru: typeof job }).laru;
  assert.equal(withEnv.image, undefined, 'an env needs Docker on the job\'s own machine: a shell runner, not an image');
  assert.match(glEnv.text, /a shell runner with Node 24, pnpm 10, Docker/);
  assert.equal(withEnv.script.at(-2), 'laru ci --env local --yes --base "${CI_MERGE_REQUEST_DIFF_BASE_SHA:-$CI_COMMIT_BEFORE_SHA}" --evidence laru-evidence --no-gates --junit laru-junit.xml --summary laru-summary.md');
  assert.deepEqual([withEnv.variables, withEnv.artifacts.paths, withEnv.script.at(-3)], [{ GIT_DEPTH: '0', LARU_VAULT_KEYSTORE: 'file' }, ['laru-summary.md', 'laru-evidence/'], 'if [ -f "vault/secrets.enc" ]; then printf %s "$LARU_VAULT_KEY" | laru vault key import; fi']);
  assert.match(glEnv.text, /a masked CI\/CD variable LARU_VAULT_KEY holds/);
});

test('the pipeline follows the documentation: contract and load tests on the env, mutation and the images\' audit when a policy asks, breaking changes when there are contracts, laru gate last', () => {
  const piece = (type: string, fields: Record<string, unknown> = {}, status = 'active') => ({ type, status, fields });
  const k = (...pieces: Array<ReturnType<typeof piece>>) => ({ pieces }) as unknown as Pick<Knowledge, 'pieces'>;
  const repos = [{ name: 'shop', source: 'git' }, { name: 'docs', source: 'folder' }] as never;
  const run = (ws: { policies?: object }, docs: Pick<Knowledge, 'pieces'>, env?: string, dir?: string) => ciSteps({ repos, ...ws }, docs, env, dir).map((x) => `${x.run}${x.policy ? ` [${x.policy}]` : ''}`);
  assert.deepEqual(run({}, k()), ['laru gate'], 'nothing declared: the gates alone');
  const plan = piece('test-plan', { scope: [{ target: 'svc:shop-api', levels: 'unitarias y de contrato' }], load: [{ target: 'POST /refunds', service: 'svc:shop-api', load: '20 VU', duration: '1m' }] });
  const docs = k(piece('contract'), plan);
  assert.deepEqual(run({}, docs, 'local'), ['laru up local', 'laru test contracts local', 'laru test load local', 'laru docs contract-changes', 'laru gate'], 'each stops the job when it fails: no policy holds it');
  assert.deepEqual(run({ policies: { contratos: true, slo: true, mutacion: 70, imagenes: 'high', incompatibles: true } }, docs, 'local', 'docs/laru'), [
    'laru -C "docs/laru" up local', 'laru -C "docs/laru" test contracts local [contratos]', 'laru -C "docs/laru" test load local [slo]', 'laru -C "docs/laru" images audit local [imagenes]',
    'laru -C "docs/laru" tests mutation shop --since-verified [mutacion]', 'laru -C "docs/laru" docs contract-changes [incompatibles]', 'laru -C "docs/laru" gate',
  ], 'a policy holds each: laru gate decides; mutation of what laru.lock has not verified in each git project, never of a folder');
  assert.deepEqual(run({ policies: { imagenes: 'high', carga: false } }, docs), ['laru docs contract-changes', 'laru gate'], 'no env: nothing runs against one; carga: false holds nothing');
  assert.deepEqual(run({}, k(piece('contract', {}, 'deprecated'), piece('test-plan', { scope: [{ target: 'x', levels: 'contract' }] })), 'local'), ['laru gate'], 'a deprecated contract asks nothing');
  assert.deepEqual(run({}, k(piece('test-plan', { scope: [{ target: 'x', levels: 'e2e' }] }), piece('contract')), 'local'), ['laru docs contract-changes', 'laru gate'], 'contracts with no plan at the contract level: their changes only');
});

test('the pipeline for each CI Laru reads: GitHub Actions, GitLab CI, Jenkins, Azure Pipelines and Bitbucket Pipelines, a step a policy holds never stopping the job', () => {
  const steps = [{ name: 'up local', run: 'laru up local' }, { name: 'contract tests', run: 'laru test contracts local', policy: 'contratos' }, { name: 'breaking changes', run: 'laru docs contract-changes' }, { name: 'laru gate', run: 'laru gate' }];
  const of = (tool: CiTool, env?: string) => ciPipeline({ tool, ...(env ? { env } : {}), branch: 'main', dir: '', version: V, steps });

  const gh = (parse(of('github', 'local').text) as { jobs: { laru: { steps: GhStep[] } } }).jobs.laru.steps;
  assert.deepEqual(gh.filter((s) => s.run?.startsWith('laru ') && s.name !== 'laru ci').map((s) => [s.name, s.run, s['continue-on-error'] ?? false]), [
    ['up local', 'laru up local', false], ['contract tests', 'laru test contracts local', true], ['breaking changes', 'laru docs contract-changes', false], ['laru gate', 'laru gate --junit laru-gates.xml --summary "$GITHUB_STEP_SUMMARY"', false],
  ]);
  assert.match(of('github', 'local').text, /continue-on-error: true # policies\.contratos: laru gate decides/);
  assert.match(of('github', 'local').text, /^# Then what the documentation asks: up local, contract tests, breaking changes; a step whose result a policy holds\n# does not stop the job/m);
  assert.deepEqual((parse(of('gitlab', 'local').text) as { laru: { script: string[] } }).laru.script.slice(-4), ['laru up local', 'laru test contracts local || true', 'laru docs contract-changes', 'laru gate --junit laru-gates.xml --summary laru-summary.md']);

  // a workspace documented in Spanish gets its pipeline's comments in Spanish, whatever the CI; what runs is the same
  for (const tool of CI_TOOLS) {
    const en = of(tool, 'local').text, es = ciPipeline({ tool, env: 'local', branch: 'main', dir: '', version: V, steps, lang: 'es' }).text;
    const notes = (text: string) => text.split('\n').filter((l) => /^\s*(#|\/\/) /.test(l) && !/^\s*(#|\/\/)\s{2}/.test(l));
    assert.match(es, /El pipeline de Laru de este workspace/, tool);
    assert.ok(!notes(es).some((l) => /\b(the|runs|holds|which|decides)\b/.test(l)), `${tool}: ${notes(es).join('\n')}`);
    assert.equal(es.split('\n').filter((l) => !/^\s*(#|\/\/)/.test(l)).map((l) => l.replace(/ # .*$/, '')).join('\n'), en.split('\n').filter((l) => !/^\s*(#|\/\/)/.test(l)).map((l) => l.replace(/ # .*$/, '')).join('\n'), tool);
  }

  const jf = of('jenkins', 'local');
  assert.equal(jf.file, 'Jenkinsfile');
  assert.deepEqual(jenkins(jf.text).jobs.map((j) => j.name), [`install Laru ${V}`, 'the vault key', 'laru ci', 'up local', 'contract tests', 'breaking changes', 'laru gate'], 'a stage for each, in order');
  // an agent keeps its workspace: what a build before measured goes, and laru ci holds none of the gates a stage after measures
  assert.match(jf.text, /stage\('laru ci'\) \{\n {6}steps \{\n {8}\/\/ .*\n {8}sh 'rm -rf \.laru laru-evidence laru-junit\.xml laru-gates\.xml laru-summary\.md'\n {8}sh 'laru ci --env local --yes --base "\$\{GIT_PREVIOUS_SUCCESSFUL_COMMIT:-\}" --evidence laru-evidence --no-gates --junit laru-junit\.xml --summary laru-summary\.md'\n/);
  assert.match(ciPipeline({ tool: 'jenkins', branch: 'main', dir: 'docs/laru', version: V, steps }).text, /sh 'rm -rf "docs\/laru\/\.laru" laru-evidence /, 'the workspace\'s state, in its folder');
  assert.match(jf.text, /stage\('laru gate'\) \{\n {6}steps \{\n {8}sh 'laru gate --junit laru-gates\.xml --summary laru-summary\.md'\n/);
  assert.match(jf.text, /\/\/ policies\.contratos: laru gate decides\n {8}catchError\(buildResult: 'SUCCESS', stageResult: 'UNSTABLE'\) \{ sh 'laru test contracts local' \}/, 'unstable, not failed: the gate decides');
  assert.match(jf.text, new RegExp(`git clone --depth 1 --branch v${V.replace(/\./g, '\\.')} `));
  assert.match(jf.text, /withCredentials\(\[string\(credentialsId: 'LARU_VAULT_KEY', variable: 'LARU_VAULT_KEY'\)\]\) \{\n {10}sh 'if \[ -f "vault\/secrets\.enc" \]; then printf %s "\$LARU_VAULT_KEY" \| laru vault key import; fi'/);
  assert.match(jf.text, /junit allowEmptyResults: true, testResults: 'laru-junit\.xml,laru-gates\.xml'/);
  assert.ok(!of('jenkins').text.includes('vault') && !of('jenkins').text.includes('laru-evidence/**'), 'no env: no vault, no evidence');

  const az = of('azure', 'local'), ay = parse(az.text) as { trigger: { branches: { include: string[] } }; jobs: Array<{ job: string; variables?: Record<string, string>; steps: Array<{ checkout?: string; fetchDepth?: number; fetchTags?: boolean; clean?: boolean; script?: string; displayName?: string; task?: string; continueOnError?: boolean; condition?: string; env?: Record<string, string>; inputs?: Record<string, string> }> }> };
  assert.deepEqual([az.file, ay.trigger.branches.include, ay.jobs[0].variables], ['azure-pipelines.yml', ['main'], { LARU_VAULT_KEYSTORE: 'file' }]);
  const azs = ay.jobs[0].steps;
  assert.deepEqual(azs.filter((s) => s.script?.startsWith('laru ') && s.displayName !== 'laru ci').map((s) => [s.displayName, s.script, s.continueOnError ?? false]), [
    ['up local', 'laru up local', false], ['contract tests', 'laru test contracts local', true], ['breaking changes', 'laru docs contract-changes', false], ['laru gate', 'laru gate --junit laru-gates.xml --summary laru-summary.md', false],
  ]);
  assert.equal(azs.find((s) => s.displayName === 'laru ci')!.script, 'laru ci --env local --yes --base "${SYSTEM_PULLREQUEST_TARGETBRANCH:+origin/${SYSTEM_PULLREQUEST_TARGETBRANCH#refs/heads/}}" --evidence laru-evidence --no-gates --junit laru-junit.xml --summary laru-summary.md');
  // Azure fetches no tag unless asked: the breaking changes are against the last tag
  assert.deepEqual(azs[0], { checkout: 'self', fetchDepth: 0, fetchTags: true, clean: true });
  assert.ok(azs.findIndex((s) => s.displayName === 'the summary') > azs.findIndex((s) => s.displayName === 'laru gate'), 'the summary uploaded with the gates in it');
  assert.deepEqual(azs.find((s) => s.displayName === 'the vault key')!.env, { LARU_VAULT_KEY: '$(LARU_VAULT_KEY)' }, 'a secret variable reaches a script only when mapped');
  assert.ok(azs.some((s) => s.task === 'PublishTestResults@2' && s.condition === 'succeededOrFailed()' && s.inputs?.testResultsFiles === 'laru-*.xml'));
  assert.match(azs.find((s) => s.displayName === `install Laru ${V}`)!.script!, /echo "##vso\[task\.prependpath\]\$PNPM_HOME"/, 'laru on the PATH of the steps after');

  const bb = of('bitbucket', 'local'), by = parse(bb.text) as { image?: string; definitions: { steps: Array<{ step: { 'runs-on'?: string[]; script: string[]; artifacts: string[] } }> }; pipelines: { 'pull-requests': Record<string, unknown>; branches: Record<string, Array<{ step: { script: string[] } }>> } };
  const step = by.definitions.steps[0].step;
  assert.deepEqual([bb.file, by.image, step['runs-on'], step.artifacts], ['bitbucket-pipelines.yml', undefined, ['self.hosted', 'linux.shell'], ['laru-summary.md', 'laru-evidence/**']]);
  assert.deepEqual(step.script.slice(-5), ['laru ci --env local --yes --base "${BITBUCKET_PR_DESTINATION_BRANCH:+origin/$BITBUCKET_PR_DESTINATION_BRANCH}" --evidence laru-evidence --no-gates --junit test-results/laru-junit.xml --summary laru-summary.md', 'laru up local', 'laru test contracts local || true', 'laru docs contract-changes', 'laru gate --junit test-results/laru-gates.xml --summary laru-summary.md']);
  assert.deepEqual(by.pipelines.branches.main[0].step.script, step.script, 'the same step on a push to its branch and on a pull request');
  assert.deepEqual((parse(of('bitbucket').text) as { image: string }).image, 'node:24');

  // Laru reads each file it wrote as a pipeline whose jobs run Laru, as it reads a project's.
  const dir = mkdtempSync(join(tmpdir(), 'laru-pipeline-'));
  for (const tool of CI_TOOLS) { const p = of(tool, 'local'); mkdirSync(join(dir, p.file, '..'), { recursive: true }); writeFileSync(join(dir, p.file), p.text); }
  assert.deepEqual(pipelinesOf({ checkouts: { ws: dir } }).map((p) => [p.tool, p.jobs.some((j) => j.does.includes('laru'))]), [['github', true], ['gitlab', true], ['azure', true], ['bitbucket', true], ['jenkins', true]]);
});

test('every other policy is a gate over what Laru last measured here: mutation, images, screenshots, pages, contracts, breaking changes, load, SLOs and DAST', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'shop', title: 'Shop', docsLanguage: 'es' });
  const write = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, x); assert.ok(r.ok, JSON.stringify(r.issues)); };
  write({ type: 'application', title: 'Shop', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pedidos'] } });
  write({ type: 'module', in: 'app:shop', title: 'Pedidos', kind: 'feature', status: 'active', summary: 'Pedidos.', fields: { purpose: 'Pedir.' } });
  write({ type: 'flow', in: 'mod:pedidos', title: 'Pedir', status: 'active', summary: 'Se pide.', fields: { goal: 'Pedido.', actors: ['Cliente'], steps: [{ step: 'Pedir', actor: 'Cliente', expected: 'Hecho' }] } });
  const contract = (v2: boolean) => write({ type: 'contract', in: 'app:shop', id: 'ctr:returns-api', title: 'Returns API', status: 'active', summary: 'Lo que el portal llama para devolver.', fields: {
    purpose: 'Devolver un pedido.', auth: 'El token del cliente.',
    operations: [{ method: 'POST', path: '/returns', service: 'svc:shop-api', summary: 'Pedir una devolución', request: `Body \`{ orderId: UUID${v2 ? ', channel: string' : ''} }\``, response: '201 with `{ id }`' }],
  } });
  contract(false);
  write({ type: 'test-plan', in: 'app:shop', title: 'Carga', status: 'active', summary: 'Cuánto aguanta.', fields: { strategy: 'Carga.', scope: [{ target: 'app:shop', levels: 'e2e' }], environments: 'Local.', criteria: 'Presupuestos.', load: [{ target: 'POST /returns', service: 'svc:shop-api', load: '20 VU', duration: '1m', p95: '300 ms', errors: '1 %' }] } });
  write({ type: 'infrastructure', in: 'app:shop', title: 'Producción', status: 'active', summary: 'Dónde corre.', fields: { envs: [{ env: 'prod', purpose: 'Clientes' }], slo: [{ target: 'svc:shop-api', p95: '400 ms' }] } });
  ws.repos = [{ name: 'shop', url: 'file:///nowhere', branch: 'main', source: 'git' }] as typeof ws.repos;
  ws.policies = { mutacion: 80, imagenes: 'high', visual: 0.5, a11y: 'moderate', lcp: 2500, cls: 0.1, inp: 200, incompatibles: true, carga: true, slo: true, contratos: true, dast: true };
  const by = async () => Object.fromEntries((await gates(ws, null)).map((x) => [x.name, x]));

  // A fresh machine: each is said not measured, and why, never passed.
  const fresh = await by();
  assert.deepEqual(Object.values(fresh).slice(1).map((x) => [x.name, x.ok, x.skipped, x.unmeasured]), [
    ['mutacion', true, true, 'no-mutation'], ['imagenes', true, true, 'no-image'], ['visual', true, true, 'no-visual'], ['a11y', true, true, 'no-axe'], ['lcp', true, true, 'no-vital'], ['cls', true, true, 'no-vital'], ['inp', true, true, 'no-vital'],
    ['incompatibles', true, true, 'no-tag'], ['carga', true, true, 'no-load-run'], ['slo', true, true, 'no-slo-requests'], ['contratos', true, true, 'no-contract-run'], ['dast', true, true, 'no-flow-run'],
  ]);
  assert.equal(fresh.incompatibles.summary, 'not measured: no contract has a last version to compare with (no tag)');

  // What Laru kept here: a mutation run, an image scan, a run of the flow with its pages measured and its screenshots compared,
  // a contract tested against an env, a load test; a tag the contract has changed since.
  const sd = stateDir(ws), put = (file: string, body: unknown) => { mkdirSync(join(sd, file, '..'), { recursive: true }); writeFileSync(join(sd, file), typeof body === 'string' ? body : JSON.stringify(body)); };
  put('mutation/shop.json', { reports: [{ project: '', tool: 'stryker', base: 'a'.repeat(40), at: Date.parse('2026-11-29'), files: [], survivors: [{ file: 'src/discount.ts', line: 3, mutator: 'ConditionalExpression' }], counts: { killed: 6, survived: 3, noCoverage: 1, timeout: 0, invalid: 0 } }] });
  const scan = { image: 'ks-shop/shop-api:1', at: '2026-11-29T10:00:00.000Z', digest: 'sha256:aa', counts: { CRITICAL: 1, HIGH: 1 }, vulns: [{ id: 'CVE-1', pkg: 'openssl', version: '3.0.1', severity: 'CRITICAL', fixed: '3.0.2' }, { id: 'CVE-2', pkg: 'zlib', version: '1.2', severity: 'HIGH' }] };
  put('images.json', { envs: { local: { 'svc:shop-api': scan, 'svc:web': { image: 'ks-shop/web:1', at: scan.at, counts: {}, vulns: [], error: 'not on this machine: the next laru up builds it' } }, qa: { 'svc:shop-api': scan } } });
  const flow = loadKnowledge(ws).byId.get('flow:pedir')!;
  mkdirSync(join(ws.root, flow.dir, 'visual'), { recursive: true });
  writeFileSync(join(ws.root, flow.dir, 'behavior.yaml'), 'approved:\n  run: "5"\n');
  put('runs/index.jsonl', JSON.stringify({ run: '7', flow: 'pedir', status: 'passed', at: '2026-11-29' }) + '\n');
  put('runs/7/flows/pedir/visual-diff.json', { flow: 'pedir', run: '7', approvedRun: '5', threshold: 0.5, steps: [{ n: 1, step: 'Pedir', pct: 3.2, drift: true }] });
  mkdirSync(join(ws.root, 'envs'), { recursive: true });
  writeFileSync(join(ws.root, 'envs', 'qa.yaml'), 'url: https://qa.shop.example\n');
  put('runs/7/flows/pedir/trace.json', {
    flow: 'pedir', run: '7', env: 'qa', participants: [{ id: 'browser' }, { id: 'qa.shop.example', type: 'service' }],
    steps: [{ n: 1, title: 'Pedir', a11y: [{ id: 'color-contrast', impact: 'serious', help: 'Elements must have sufficient color contrast', nodes: 2, targets: ['.btn'] }], vitals: { lcp: 3100, cls: 0.02, nav: true } }],
    exchanges: [{ id: 'q1', kind: 'http', from: 'browser', to: 'qa.shop.example', method: 'GET', path: '/', status: 200, t0: 0, resHeaders: { 'content-type': 'text/html', 'content-security-policy': "frame-ancestors 'self'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' } }],
  });
  put('contract-tests/local/returns-api.xml', junitXml([{ classname: 'ctr:returns-api', name: 'POST /returns', status: 'failed', message: 'answered 500, the contract declares 201' }], Date.parse('2026-11-29')));
  const tp = loadKnowledge(ws).byId.get('tp:carga')!;
  saveLoadResult(ws, tp.id, loadSpecs(tp)[0].key, { at: '2026-11-29T10:00:00.000Z', env: 'local', p95: 412.5, errorRate: 0.4, rps: 81.2, requests: 4872 });
  fx.sh(ws.root, 'add', '-A');
  fx.sh(ws.root, 'commit', '--quiet', '-m', 'docs: the returns API');
  fx.sh(ws.root, 'tag', 'v1.0.0');
  contract(true);

  let r = await by();
  assert.deepEqual(Object.values(r).slice(1).map((x) => [x.name, x.ok, Boolean(x.skipped)]), [
    ['mutacion', false, false], ['imagenes', false, false], ['visual', false, false], ['a11y', false, false], ['lcp', false, false], ['cls', true, false], ['inp', true, true],
    ['incompatibles', false, false], ['carga', false, false], ['slo', false, false], ['contratos', false, false], ['dast', false, false],
  ]);
  assert.deepEqual(r.mutacion.failures, ['shop: 60% of 10 mutants killed (minimum 80%: below it)', 'shop: src/discount.ts:3 ConditionalExpression: survived']);
  assert.deepEqual(r.imagenes.failures, ['local svc:shop-api, qa svc:shop-api (ks-shop/shop-api:1): 1 above high: CVE-1 CRITICAL in openssl 3.0.1, fixed in 3.0.2'], 'an image two envs build, once; one not scanned is not measured');
  assert.equal(r.imagenes.summary, '1 images with one above high');
  assert.match(r.visual.failures[0], /^flow:pedir: 1 step\(s\) look different from the screenshots approved in run 5, in run 7; first, step «Pedir»: 3\.2% of its pixels \(visual-drift:flow:pedir\)$/);
  assert.deepEqual(r.a11y.failures, ['flow:pedir, step 1 «Pedir»: color-contrast (serious), Elements must have sufficient color contrast; 2 element(s), first .btn (a11y-violation:flow:pedir:color-contrast)']);
  assert.deepEqual(r.lcp.failures, ['flow:pedir, step 1 «Pedir»: LCP 3100 ms, over the budget of 2500 ms (policies.lcp) (web-vital-over-budget:flow:pedir:lcp)'], 'each vital its own gate');
  assert.deepEqual([r.cls.summary, r.inp.unmeasured], ['every page\'s CLS within 0.1', 'no-vital']);
  assert.deepEqual(r.incompatibles.failures, ['ctr:returns-api (since v1.0.0): POST /returns: the request now requires `channel`']);
  assert.deepEqual(r.carga.failures, ['POST /returns on svc:shop-api, 20 VU for 60 s: p95 412.5 ms (budget 300 ms, OVER IT), errors 0.4% (budget 1%), 81.2 rps over 4872 requests, in local at 2026-11-29T10:00']);
  assert.match(r.slo.failures[0], /^svc:shop-api: asks p95 ≤ 400 ms; not measured: no request of the last 10 runs reached it; under load \(POST \/returns, in local at 2026-11-29T10:00\): p95 412\.5 ms BREACHED/, 'its load test measured it');
  assert.deepEqual(r.contratos.failures, ['POST /returns on local breaks ctr:returns-api: answered 500, the contract declares 201 (contract-broken:ctr:returns-api:POST /returns)']);
  assert.ok(r.dast.failures.includes('env:qa answers GET / over HTTPS without Strict-Transport-Security (dast-hsts:env:qa)'), r.dast.failures.join('\n'));

  // What holds it again: a lower bar, the change released, a finding accepted with its reason.
  fx.sh(ws.root, 'add', '-A');
  fx.sh(ws.root, 'commit', '--quiet', '-m', 'docs: channel');
  fx.sh(ws.root, 'tag', 'v2.0.0');
  for (const f of r.dast.failures) acceptFinding(ws, f.match(/\((dast-[^)]+)\)$/)![1], { reason: 'El gateway las pone en producción', owner: 'Plataforma', until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) });
  acceptFinding(ws, 'contract-broken:ctr:returns-api:POST /returns', { reason: 'El entorno local no tiene la pasarela', owner: 'Plataforma', until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) });
  ws.policies = { ...ws.policies, mutacion: 60, imagenes: 'none' };
  r = await by();
  assert.deepEqual([r.mutacion.ok, r.mutacion.summary], [true, 'mutants killed: shop 60% (minimum 60%)']);
  assert.equal(r.imagenes.failures.length, 1, 'none allowed: the high one too, in the same image');
  assert.deepEqual([r.incompatibles.ok, r.incompatibles.summary], [true, 'no breaking change since their last tag in ctr:returns-api'], 'each contract compared, named');
  assert.ok(r.contratos.ok && r.dast.ok, 'accepted with a reason');
});

test('laru.yaml says the newer gate policies with the value each takes, and names the field that does not', () => {
  const root = join(mkdtempSync(join(tmpdir(), 'laru-gates-')), 'ws');
  initWorkspace(root, { app: 'shop' });
  const load = (policies: string) => { writeFileSync(join(root, 'laru.yaml'), `app: shop\npolicies:\n${policies}`); return loadWorkspace(root).policies; };
  assert.deepEqual(load('  imagenes: medium\n  incompatibles: true\n  carga: true\n  slo: false\n  contratos: true\n  dast: true\n'), { imagenes: 'medium', incompatibles: true, carga: true, slo: false, contratos: true, dast: true });
  assert.throws(() => load('  imagenes: critical\n'), (e: WorkspaceError) => e.at === 'policies.imagenes');
  for (const name of ['incompatibles', 'carga', 'slo', 'contratos', 'dast']) assert.throws(() => load(`  ${name}: yes please\n`), (e: WorkspaceError) => e.at === `policies.${name}`, name);
});

test('incompatibles is measured only on a contract compared: a tagged project with no OpenAPI file and no contract piece is not a pass', async () => {
  const fx = makeFixture();
  const seed = join(fx.tmp, 'seed', 'billing');
  fx.sh(seed, 'tag', 'v1.0.0');
  fx.sh(seed, 'push', '--quiet', '--tags', fx.billingUrl.replace('file://', ''), 'main');
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  await addRepo(ws, fx.billingUrl);
  await syncRepos(ws, { fetch: true });
  await refreshMap(ws);
  assert.equal(openApiChanges(ws, 'billing'), null, 'a tag, but no OpenAPI file at it nor now: nothing compared');
  ws.policies = { incompatibles: true };
  const [, g] = await gates(ws, null);
  assert.deepEqual([g.name, g.ok, g.skipped, g.unmeasured, g.summary], ['incompatibles', true, true, 'no-contract', 'not measured: no contract piece, nor an OpenAPI file in a project at its last tag']);
  // an OpenAPI file since the tag: compared, and named
  fx.write(seed, { 'openapi.yaml': "openapi: 3.0.0\ninfo: { title: Billing, version: '1' }\npaths:\n  /refunds:\n    post:\n      responses: { '201': { description: ok } }\n" });
  fx.sh(seed, 'add', '-A');
  fx.sh(seed, 'commit', '--quiet', '-m', 'docs: the API');
  fx.sh(seed, 'push', '--quiet', fx.billingUrl.replace('file://', ''), 'main');
  await syncRepos(ws, { fetch: true });
  await refreshMap(ws);
  const [, h] = await gates(ws, null);
  assert.deepEqual([h.ok, h.skipped, h.summary], [true, undefined, 'no breaking change since their last tag in repo:billing']);
});
