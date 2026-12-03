/** The coverage each project's build leaves beside its code, read per project and for the whole application. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appCoverage, buildsOf, coverageDir, coverageLines, coveragePass, filesCovered, parseClover, parseCobertura, parseGoProfile, parseJacoco, parseLcov, parseSimplecov, pct, repoCoverage, stampMeasured } from '../src/index.ts';

const put = (root: string, files: Record<string, string>) => { for (const [f, text] of Object.entries(files)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), text); } };

const JACOCO = `<?xml version="1.0"?><report name="shop">
<package name="acme/returns"><class name="acme/returns/Refunds"/>
<sourcefile name="Refunds.java"><line nr="3" mi="0" ci="4"/><counter type="LINE" missed="2" covered="8"/><counter type="BRANCH" missed="1" covered="3"/></sourcefile>
<sourcefile name="Policy.java"><counter type="LINE" missed="9" covered="1"/></sourcefile>
<counter type="LINE" missed="11" covered="9"/></package>
<counter type="LINE" missed="11" covered="9"/></report>`;
const LCOV = 'TN:\nSF:src/cart.ts\nLF:10\nLH:10\nBRF:4\nBRH:2\nend_of_record\nSF:src/pay.ts\nLF:10\nLH:5\nend_of_record\n';
const COBERTURA = `<coverage line-rate="0.5"><packages><package name="app"><classes>
<class name="a" filename="app/a.py"><lines><line number="1" hits="1"/><line number="2" hits="0" branch="true" condition-coverage="50% (1/2)"/></lines></class>
<class name="b" filename="app/a.py"><lines><line number="2" hits="3"/><line number="3" hits="0"/></lines></class>
</classes></package></packages></coverage>`;

test('each tool\'s report reads the same: lines and branches per file', () => {
  assert.deepEqual(parseJacoco(JACOCO).map((f) => [f.file, f.lines.covered, f.lines.total, f.branches.total]), [['acme/returns/Refunds.java', 8, 10, 4], ['acme/returns/Policy.java', 1, 10, 0]]);
  assert.deepEqual(parseLcov(LCOV).map((f) => [f.file, f.lines.covered, f.lines.total, f.branches.covered]), [['src/cart.ts', 10, 10, 2], ['src/pay.ts', 5, 10, 0]]);
  assert.deepEqual(parseCobertura(COBERTURA).map((f) => [f.file, f.lines.covered, f.lines.total, f.branches.total]), [['app/a.py', 2, 3, 2]], 'a line two classes share counts once, covered when either hit it');
});

test('each project shows the coverage its build left, and the application adds every project\'s lines', () => {
  const shop = mkdtempSync(join(tmpdir(), 'laru-cov-')), web = mkdtempSync(join(tmpdir(), 'laru-cov-')), bare = mkdtempSync(join(tmpdir(), 'laru-cov-'));
  put(shop, { 'pom.xml': '<project/>', 'target/site/jacoco/jacoco.xml': JACOCO, 'py/pyproject.toml': '', 'py/coverage.xml': COBERTURA, 'node_modules/x/package.json': '{}', 'node_modules/x/coverage/lcov.info': LCOV });
  put(web, { 'package.json': '{}', 'coverage/lcov.info': LCOV });
  put(bare, { 'package.json': '{}' });
  const app = appCoverage({ checkouts: { shop, web, bare } });

  const by = (r: string) => app.repos.find((x) => x.repo === r)!;
  assert.deepEqual(by('shop').reports.map((r) => [r.project, r.tool, r.path]), [['', 'jacoco', 'target/site/jacoco/jacoco.xml'], ['py', 'cobertura', 'py/coverage.xml']], 'a dependency\'s report is not the project\'s');
  assert.deepEqual(by('shop').lines, { covered: 11, total: 23 });
  assert.equal(by('shop').reports[0].worst[0].file, 'acme/returns/Policy.java', 'the least covered file first');
  assert.deepEqual([pct(by('web').lines), pct(by('web').branches)], [75, 50]);
  assert.deepEqual(by('bare').reports, [], 'a project with no report says it has none');
  assert.deepEqual(app.lines, { covered: 26, total: 43 });
  assert.equal(pct(app.lines), 60.5);
  assert.deepEqual(appCoverage({ checkouts: { shop, web } }, 'web').repos.map((r) => r.repo), ['web']);
});

test('a JaCoCo aggregate already holds its modules: they are not counted twice', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-cov-'));
  put(root, { 'pom.xml': '', 'target/site/jacoco-aggregate/jacoco.xml': JACOCO, 'returns/pom.xml': '', 'returns/target/site/jacoco/jacoco.xml': JACOCO });
  const r = appCoverage({ checkouts: { shop: root } }).repos[0];
  assert.deepEqual([r.reports.map((x) => x.project), r.lines.total], [[''], 20]);
});

test('the coverage Laru measured is read beside the build\'s own, the newest winning, and says it was Laru', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-cov-')), shop = join(root, 'shop'), ws = { root: join(root, 'ws'), checkouts: { shop } };
  put(shop, { 'web/package.json': '{}', 'web/coverage/lcov.info': 'SF:src/a.ts\nLF:10\nLH:1\nend_of_record\n' });
  utimesSync(join(shop, 'web/coverage/lcov.info'), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  put(coverageDir(ws, 'shop', 'web'), { 'lcov.info': `SF:${join(shop, 'web', 'src', 'a.ts')}\nLF:10\nLH:9\nend_of_record\n` });
  const r = appCoverage(ws).repos[0].reports[0];
  assert.deepEqual([r.byLaru, pct(r.lines), r.worst[0].file], [true, 90, 'src/a.ts'], 'the newer one, its files from the project');
  assert.match(coverageLines(appCoverage(ws).repos[0]).join('\n'), /- web: 90% of 10 lines \(lcov, measured by Laru, [\d-]+ [\d:]+\)\n {2}- src\/a\.ts: 9\/10/);
  utimesSync(join(shop, 'web/coverage/lcov.info'), new Date(), new Date(Date.now() + 60_000));
  assert.equal(appCoverage(ws).repos[0].reports[0].byLaru, undefined, 'a build\'s report written after it wins');
  // a measurement whose tool rewrote nothing (Gradle UP-TO-DATE) still says it is now's
  const later = Date.now() + 120_000;
  stampMeasured(ws, 'shop', shop, join(shop, 'web'), later);
  assert.equal(Math.round(appCoverage(ws).repos[0].reports[0].at / 1000), Math.round(later / 1000), 'its newest report takes the time it was measured');
});

test('every ecosystem\'s report reads the same, and each file is named from the root of the checkout, line by line', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-cov-langs-'));
  put(root, {
    'svc/go.mod': 'module acme/svc\n\ngo 1.22\n', 'svc/handlers/pay.go': 'package handlers\n',
    'svc/coverage.out': 'mode: set\nacme/svc/handlers/pay.go:3.10,5.2 2 1\nacme/svc/handlers/pay.go:7.10,8.2 1 0\n',
    'php/composer.json': '{}', 'php/src/Cart.php': '<?php',
    'php/clover.xml': `<coverage><project><file name="${join(root, 'php/src/Cart.php')}"><line num="3" type="method" count="1"/><line num="4" type="stmt" count="1"/><line num="5" type="stmt" count="0"/><metrics conditionals="2" coveredconditionals="1"/></file></project></coverage>`,
    'rb/Gemfile': '', 'rb/lib/cart.rb': '',
    'rb/coverage/.resultset.json': JSON.stringify({ RSpec: { coverage: { [join(root, 'rb/lib/cart.rb')]: { lines: [null, 1, 0, 2], branches: { if: { then: 1, else: 0 } } } } } }),
    'py/pyproject.toml': '', 'py/app/main.py': '',
    'py/coverage.xml': '<coverage><sources><source>app</source></sources><packages><package><classes><class filename="main.py"><lines><line number="1" hits="1"/><line number="2" hits="0"/></lines></class></classes></package></packages></coverage>',
    'net/Shop.sln': '', 'net/src/Cart.cs': '',
    'net/TestResults/0b1d/coverage.cobertura.xml': `<coverage><sources><source>${join(root, 'net')}/</source></sources><packages><package><classes><class filename="src/Cart.cs"><lines><line number="10" hits="3"/></lines></class></classes></package></packages></coverage>`,
    'jvm/pom.xml': '', 'jvm/src/main/java/acme/Price.java': '',
    'jvm/target/site/jacoco/jacoco.xml': '<report><package name="acme"><sourcefile name="Price.java"><line nr="3" mi="0" ci="2" mb="0" cb="0"/><line nr="4" mi="1" ci="0" mb="0" cb="0"/><counter type="LINE" missed="1" covered="1"/></sourcefile></package></report>',
  });
  assert.deepEqual(parseGoProfile('mode: set\na.go:3.1,4.2 1 1\na.go:4.3,6.2 1 0\n').map((f) => [f.file, f.lines.covered, f.lines.total]), [['a.go', 2, 4]], 'a line a block that ran touches is covered');
  assert.deepEqual(parseClover(`<file name="x.php"><line num="3" type="method" count="1"/><line num="4" type="stmt" count="1"/><line num="5" type="stmt" count="0"/><metrics conditionals="2" coveredconditionals="1"/></file>`).map((f) => [f.lines.covered, f.lines.total, f.branches.covered]), [[1, 2, 1]], 'a method\'s line is not a statement');
  assert.deepEqual(parseSimplecov(JSON.stringify({ a: { coverage: { 'x.rb': { lines: [null, 1, 0] } } }, b: { coverage: { 'x.rb': [null, 0, 4] } } })).map((f) => [f.lines.covered, f.lines.total]), [[2, 2]], 'two suites\' runs of one file join');

  const byLang = Object.fromEntries(repoCoverage('shop', root).reports.map((r) => [r.project, `${r.tool} ${pct(r.lines)}`]));
  assert.deepEqual(byLang, { jvm: 'jacoco 50', net: 'cobertura 100', php: 'clover 50', py: 'cobertura 50', rb: 'simplecov 66.7', svc: 'goprofile 60' });
  const lines = (f: string) => [...(filesCovered(root).get(f) ?? new Map())].sort((a, b) => a[0] - b[0]).map(([n, ran]) => `${n}${ran ? '+' : '-'}`).join(' ');
  assert.equal(lines('svc/handlers/pay.go'), '3+ 4+ 5+ 7- 8-', 'Go names it by its module');
  assert.equal(lines('jvm/src/main/java/acme/Price.java'), '3+ 4-', 'JaCoCo names it by its package');
  assert.equal(lines('py/app/main.py'), '1+ 2-', 'Cobertura from its source');
  assert.equal(lines('net/src/Cart.cs'), '10+', 'coverlet from its results folder');
  assert.equal(lines('php/src/Cart.php'), '4+ 5-');
  assert.equal(lines('rb/lib/cart.rb'), '2+ 3- 4+');
});

test('what changed since the reference, against the coverage: its lines that ran, the ones that did not, and what no report counts', async () => {
  const { execFileSync } = await import('node:child_process');
  const { changedLines, diffCoverage } = await import('../src/index.ts');
  const root = mkdtempSync(join(tmpdir(), 'laru-diffcov-')), repo = join(root, 'shop');
  const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
  put(repo, { 'package.json': '{}', 'src/cart.js': 'export const a = 1;\nexport const b = 2;\n' });
  g('init', '-q'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
  const base = g('rev-parse', 'HEAD');
  writeFileSync(join(repo, 'src/cart.js'), 'export const a = 1;\nexport const b = 3;\nexport function total(xs) {\n  if (!xs.length) return 0;\n  return xs.reduce((s, x) => s + x, 0);\n}\n');
  put(repo, { 'src/pay.go': 'package pay\n', 'README.md': 'docs\n' });
  put(repo, { 'coverage/lcov.info': `SF:${join(repo, 'src/cart.js')}\nDA:1,1\nDA:2,1\nDA:3,1\nDA:4,1\nDA:5,0\nend_of_record\n` });
  assert.deepEqual([...changedLines('+++ b/x.ts\n@@ -1 +1,2 @@\n@@ -9,0 +12 @@\n+++ /dev/null\n@@ -1 +0,0 @@\n').entries()].map(([f, s]) => [f, [...s]]), [['x.ts', [1, 2, 12]]]);
  const ws = { root: join(root, 'ws'), checkouts: { shop: repo }, repos: [{ name: 'shop', source: 'git' }], policies: { cobertura: 90 } } as unknown as Parameters<typeof diffCoverage>[0];
  const d = await diffCoverage(ws, 'shop', base);
  assert.deepEqual(d.files, [{ file: 'src/cart.js', covered: 3, total: 4, uncovered: [5] }], 'line 2 changed and lines 3-5 are new; 6 is no code the report counts');
  assert.deepEqual([d.lines, d.minimum, d.below, d.unmeasured, d.stale], [{ covered: 3, total: 4 }, 90, true, ['src/pay.go'], false], 'a new Go file no report counts is said; a README is not code');
});

test('a check walks each checkout once, however many pieces ask, and a file written since counts outside one', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ks-once-'));
  put(root, { 'api/pom.xml': '<project/>', 'api/node_modules/x/package.json': '{}', 'web/package.json': '{}' });
  const first = buildsOf(root);
  assert.deepEqual(first.map((d) => d.slice(root.length + 1)).sort(), ['api', 'web'], 'a build per folder that has one, never in node_modules');
  assert.equal(buildsOf(root), first, 'remembered: a check asks it once per piece with a test plan');
  put(root, { 'api/coverage/lcov.info': `SF:${join(root, 'api/A.ts')}\nDA:1,1\nend_of_record\n` });
  await coveragePass(async () => {
    const once = filesCovered(root);
    assert.equal(filesCovered(root), once, 'within a check, worked out once');
    assert.equal(once.size, 0, 'A.ts is not there yet');
  });
  put(root, { 'api/A.ts': 'export const a = 1;\n' });
  assert.deepEqual([...filesCovered(root).keys()], ['api/A.ts'], 'outside a check, read fresh');
});
