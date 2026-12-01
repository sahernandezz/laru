/**
 * What Laru could not work out is said, one list for all of it, with the command that gets each: libraries whose version
 * no audit resolved, a tree that failed, an audit older than what it read, coverage never measured, a build that cannot
 * be measured, a map read by an older Laru, a gate with nothing to measure. `laru check` and `context` say them too.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DETECTORS_VERSION } from '@laru/detect';
import { addRepo, agentGuide, checkWorkspace, context, gapLines, gaps, initWorkspace, loadGraph, refreshMap, type Audit, type Graph, type Workspace } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

const STARTERS = ['org.springframework.boot:spring-boot-starter-web', 'org.springframework.boot:spring-boot-starter-thymeleaf'];

/** A workspace with a project `shop` (a Gradle service that lets Spring Boot's BOM set its versions, a Vitest front) and its map. */
function setup(o: { audit?: Audit; policies?: Workspace['policies']; detectors?: number } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'laru-gaps-')), shop = join(root, 'shop'), ws = join(root, 'ws');
  const files: Record<string, string> = {
    'api/build.gradle': "plugins { id 'org.springframework.boot' version '3.4.1'; id 'io.spring.dependency-management' version '1.1.7' }\n",
    'web/package.json': JSON.stringify({ devDependencies: { vitest: '3.0.0' } }),
  };
  // written two hours ago: an audit of an hour ago read them as they are
  const before = new Date(Date.now() - 2 * 3600_000);
  for (const [f, t] of Object.entries(files)) { mkdirSync(join(shop, f, '..'), { recursive: true }); writeFileSync(join(shop, f), t); utimesSync(join(shop, f), before, before); }
  // a starter takes Boot's version from the plugin; Lombok, a library Boot's BOM sets that is not Boot's own, does not
  const deps: Array<[string, Record<string, string>]> = [...STARTERS.map((n): [string, Record<string, string>] => [n, { managedBy: 'spring-boot-dependencies 3.4.1' }]), ['org.projectlombok:lombok', { managedBy: 'spring-boot-dependencies 3.4.1', scope: 'provided' }], ['io.jsonwebtoken:jjwt-api', { version: '0.12.6' }]];
  const nodes = new Map<string, object>([['app:shop', { id: 'app:shop', type: 'application' }], ['svc:api', { id: 'svc:api', type: 'service', repo: 'shop', attrs: { dir: 'api' } }], ...deps.map(([name, attrs]): [string, object] => [`dep:maven:${name}`, { id: `dep:maven:${name}`, name, kind: 'maven', attrs }])]);
  const g = { nodes, ofType: (t: string) => [...nodes.values()].filter((n) => (n as { type?: string }).type === t), outOf: (id: string) => (id === 'svc:api' ? deps.map(([n]) => ({ s: id, p: 'depends-on', o: `dep:maven:${n}` })) : []) } as unknown as Graph;
  const w = { root: ws, app: 'shop', repos: [{ name: 'shop', source: 'git' }], checkouts: { shop }, policies: o.policies ?? {} } as unknown as Workspace;
  mkdirSync(join(ws, '.laru', 'extract'), { recursive: true });
  writeFileSync(join(ws, '.laru', 'extract', 'shop.json'), JSON.stringify({ repo: 'shop', detectors: o.detectors ?? DETECTORS_VERSION, files: {}, tree: {} }));
  if (o.audit) writeFileSync(join(ws, '.laru', 'vulnerabilities.json'), JSON.stringify(o.audit));
  return { w, g, shop };
}
const keys = (gs: ReturnType<typeof gaps>) => gs.map((x) => `${x.key} ${x.subject}`);

test('a Spring Boot build with no audit: the audit is owed, and the versions its BOM sets, but not its starters\' (the plugin names Boot\'s)', () => {
  const { w, g } = setup();
  const gs = gaps(w, g);
  assert.deepEqual(keys(gs), ['no-audit app:shop', 'versions svc:api']);
  const v = gs[1];
  assert.deepEqual([v.what, v.command, v.auto, v.params], ['the version of 1 library (org.projectlombok:lombok)', 'laru deps audit --resolve', { job: 'audit', body: { resolve: ['svc:api'] } }, { service: 'svc:api', n: 1, libraries: 'org.projectlombok:lombok' }]);
  assert.deepEqual(gs[0].auto, { job: 'audit' }, 'the page\'s own audit resolves the tree of what has no version');
  assert.match(gapLines(gs)[1], /^- svc:api: the version of 1 library \(org\.projectlombok:lombok\): its build has a BOM or a parent set them, and its tree has not been resolved here\. Run `laru deps audit --resolve`, then rely on it$/);
});

test('a tree that could not be resolved says its cause; an audit that resolved them all leaves nothing owed', () => {
  const failed: Audit = { at: new Date().toISOString(), db: {}, services: { 'svc:api': { packages: [], checked: 3, unresolved: ['dep:maven:org.projectlombok:lombok'], treeFailed: { tool: 'gradle', code: 1, said: 'Could not resolve all files for configuration' } } } };
  const { w: fw, g: fg } = setup({ audit: failed }), gs = gaps(fw, fg);
  assert.deepEqual(keys(gs), ['tree-failed svc:api']);
  assert.equal(gs[0].why, 'its Gradle could not resolve its tree (exit 1: Could not resolve all files for configuration)');
  assert.deepEqual(gs[0].params, { service: 'svc:api', n: 1, libraries: 'org.projectlombok:lombok', tool: 'Gradle', code: 1, said: 'Could not resolve all files for configuration' });

  const all: Audit = { at: new Date(Date.now() + 60_000).toISOString(), db: {}, services: { 'svc:api': { packages: [], checked: 4, unresolved: [], tree: new Date().toISOString() } } };
  const { w, g } = setup({ audit: all });
  assert.deepEqual(gaps(w, g), []);
});

test('an audit older than the build it read is owed again; a library its resolved tree does not hold is said, with no command that would not get it', () => {
  const at = new Date(Date.now() - 3600_000).toISOString();
  const { w, g, shop } = setup({ audit: { at, db: {}, services: { 'svc:api': { packages: [], checked: 3, unresolved: ['dep:maven:org.projectlombok:lombok'], tree: at } } } });
  assert.deepEqual(keys(gaps(w, g)), ['versions svc:api']);
  assert.equal(gaps(w, g)[0].command, undefined, 'its tree was resolved: resolving it again would not say it');
  const later = new Date(Date.now() + 1000);
  utimesSync(join(shop, 'api', 'build.gradle'), later, later);
  const gs = gaps(w, g);
  assert.deepEqual(keys(gs), ['stale-audit svc:api', 'versions svc:api'], 'its build changed: the audit is owed and what it said no longer holds');
  assert.deepEqual([gs[0].command, gs[0].auto, gs[1].command], ['laru deps audit', { job: 'audit' }, 'laru deps audit --resolve']);
});

test('the coverage a policy asks for and no report has, a build that cannot be measured or mutated, and a map read by an older Laru', () => {
  const { w, g } = setup({ audit: { at: new Date(Date.now() + 60_000).toISOString(), db: {}, services: {} }, policies: { cobertura: 80, mutacion: 60 }, detectors: DETECTORS_VERSION - 1 });
  const gs = gaps(w, g);
  assert.deepEqual(keys(gs), ['old-map repo:shop', 'versions svc:api', 'no-coverage repo:shop', 'coverage-tool repo:shop', 'mutation-tool repo:shop']);
  assert.deepEqual([gs[0].command, gs[0].auto], ['laru map', { job: 'map' }]);
  assert.deepEqual([gs[2].command, gs[2].auto], ['laru tests coverage shop', { job: 'coverage', body: { repo: 'shop' } }]);
  assert.deepEqual([gs[3].params.lacks, gs[3].params.build], ['vitest-no-coverage', 'shop:web']);
  assert.deepEqual([gs[4].params.lacks, gs[4].params.build], ['stryker-missing', 'shop:web'], 'the tool a build lacks to be mutated, whatever changed');
});

test('a gate that could not measure is a gap of the application, once (the coverage one is the project\'s own); one with nothing to measure is none', () => {
  const { w, g } = setup({ audit: { at: new Date(Date.now() + 60_000).toISOString(), db: {}, services: {} }, policies: { cobertura: 80 } });
  const gs = gaps(w, g, { gates: [
    { name: 'check', summary: '3 pieces, no errors' },
    { name: 'cobertura', summary: 'not measured: no coverage report', unmeasured: 'no-report' },
    { name: 'carga', summary: 'not measured: no test plan has «Carga» rows', unmeasured: 'no-load-rows' },
    { name: 'contratos', summary: 'not measured: no contract has been tested against an env here (laru test contracts <env>)', unmeasured: 'no-contract-run' },
    { name: 'imagenes', summary: 'not measured: no image audit yet (laru images audit <env>)', unmeasured: 'no-image' },
    { name: 'mutacion', summary: 'not measured: no mutation report', unmeasured: 'no-mutation' },
  ] });
  assert.deepEqual(keys(gs), ['versions svc:api', 'no-coverage repo:shop', 'coverage-tool repo:shop', 'gate app:shop', 'gate app:shop', 'gate app:shop']);
  assert.deepEqual(gs.slice(3).map((x) => [x.params.gate, x.why, x.command, x.auto]), [
    ['contratos', 'no contract has been tested against an env here (laru test contracts <env>)', 'laru test contracts <env>', undefined],
    ['imagenes', 'no image audit yet (laru images audit <env>)', 'laru images audit <env>', { job: 'images' }],
    ['mutacion', 'no mutation report', 'laru tests mutation shop', { job: 'mutation', body: { repo: 'shop' } }],
  ], 'with one project, its command names it and the page runs it');
  mkdirSync(join(w.root, 'envs'), { recursive: true });
  writeFileSync(join(w.root, 'envs', 'local.yaml'), 'name: local\n');
  assert.deepEqual(gaps(w, g, { gates: [{ name: 'imagenes', summary: 'not measured: no image audit yet', unmeasured: 'no-image' }] }).at(-1)?.command, 'laru images audit local', 'with one env, it names it');
});

test('laru check warns of each, with its command, and the context of the service and of the application lists them', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  await addRepo(ws, fx.billingUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  const issues = (await checkWorkspace(ws, g)).issues.filter((i) => i.key === 'unmeasured');
  assert.deepEqual(issues.map((i) => [i.id, i.params?.gap, i.params?.command, i.level, i.block]), [
    ['app:comercio', 'no-audit', 'laru deps audit --resolve', 'warning', 'contrast'],
    ['svc:billing-api', 'versions', 'laru deps audit --resolve', 'warning', 'contrast'],
  ], 'its pom writes no version of acme:shared-model and nothing fixes it');
  assert.equal(issues[1].message, 'Laru could not work out the version of 1 library (acme:shared-model): its build has a BOM or a parent set them, and its tree has not been resolved here; `laru deps audit --resolve` gets it');
  const svc = context(g, ws, 'svc:billing-api', 4000), app = context(g, ws, 'app:comercio', 4000);
  assert.match(svc, /## What Laru could not measure \(run the command, then rely on it\) \(1\)\n- svc:billing-api: the version of 1 library \(acme:shared-model\)/);
  assert.match(app, /## What Laru could not measure \(run the command, then rely on it\) \(2\)\n- app:comercio: the known vulnerabilities of the libraries: no vulnerability audit has run here\. Run `laru deps audit --resolve`, then rely on it\n- svc:billing-api/);
  assert.match(agentGuide(ws), /When Laru says it could not measure something .* run the command it names, and only then rely on that result or report it/);
});
