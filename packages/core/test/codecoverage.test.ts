/** The coverage each project's build leaves beside its code, read per project and for the whole application. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appCoverage, coverageDir, coverageLines, parseCobertura, parseJacoco, parseLcov, pct } from '../src/index.ts';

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
});
