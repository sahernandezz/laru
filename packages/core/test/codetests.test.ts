import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { coverageDir, coveragePlan, firstErrors, javaOf, jdks, parseJestJson, parseJunit, reportsDir, runPlan, runTests, statesOf, stateDir, testFiles, testLines, testPlan, withStates, type Workspace } from '../src/index.ts';

const write = (root: string, files: Record<string, string>) => { for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), c); } };
/** A workspace with one checkout, `shop`, holding these files. */
function shop(files: Record<string, string>) {
  const tmp = mkdtempSync(join(tmpdir(), 'laru-codetests-')), checkout = join(tmp, 'shop');
  write(checkout, files);
  mkdirSync(join(tmp, 'ws'), { recursive: true });
  return { ws: { root: join(tmp, 'ws'), checkouts: { shop: checkout } } as unknown as Workspace, checkout };
}

const SUREFIRE = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="3.0.2" name="acme.RefundTest" time="0.4" tests="5" errors="1" skipped="1" failures="1">
  <properties><property name="java.version" value="25"/><property name="line.separator" value="&#10;"/></properties>
  <testcase name="creates" classname="acme.RefundTest" time="0.012"/>
  <testcase name="rejects" classname="acme.RefundTest" time="0.2"><failure message="expected: &lt;409&gt; but was: &lt;200&gt;" type="org.opentest4j.AssertionFailedError"><![CDATA[org.opentest4j.AssertionFailedError: expected: <409> but was: <200>
	at acme.RefundTest.rejects(RefundTest.java:30)]]></failure></testcase>
  <testcase name="crashes" classname="acme.RefundTest" time="0.001"><error type="java.lang.NullPointerException"><![CDATA[java.lang.NullPointerException: refund is null
	at acme.Refund.total(Refund.java:12)]]></error></testcase>
  <testcase name="later" classname="acme.RefundTest" time="0"><skipped/></testcase>
  <testcase name="amounts(int)[1]" classname="acme.RefundTest" time="0.001"/>
  <testcase name="amounts(int)[2]" classname="acme.RefundTest" time="0.002"><failure message="2 &gt; 1"/></testcase>
</testsuite>`;

test('a JUnit report says each case: passed, failed with its first line, an error as a failure, skipped', () => {
  const r = parseJunit(SUREFIRE);
  assert.equal(r.at, undefined, 'surefire 3 writes no timestamp: the file time stands for it');
  assert.deepEqual(r.cases.map((c) => `${c.name}:${c.status}`), ['creates:passed', 'rejects:failed', 'crashes:failed', 'later:skipped', 'amounts(int)[1]:passed', 'amounts(int)[2]:failed']);
  assert.equal(r.cases[1].message, 'expected: <409> but was: <200>');
  assert.equal(r.cases[2].message, 'java.lang.NullPointerException: refund is null', 'no message attribute: the first line of the trace');
  assert.equal(r.cases[1].ms, 200);
  // AssertJ starts its message with a line break and says what it expected over two lines
  assert.equal(parseJunit('<testsuite><testcase name="a"><failure message="&#10;expected: 409&#10; but was: 200"/></testcase></testsuite>').cases[0].message, 'expected: 409\n but was: 200');
  // Vitest's junit reporter writes when, and a name may hold `>` unescaped in an attribute
  const v = parseJunit('<testsuites><testsuite name="src/a.spec.ts" timestamp="2026-11-20T10:00:00.000Z" tests="1"><testcase classname="src/a.spec.ts" name="Cart > adds when total > 0" time="0.003"></testcase></testsuite></testsuites>');
  assert.equal(v.at, Date.parse('2026-11-20T10:00:00.000Z'));
  assert.deepEqual(v.cases.map((c) => [c.classname, c.name, c.status]), [['src/a.spec.ts', 'Cart > adds when total > 0', 'passed']]);
  assert.equal(parseJunit('<testsuite name="a" timestamp="2026-11-30T18:26:46"><testcase name="b"/></testsuite>').at, Date.parse('2026-11-30T18:26:46Z'), 'Gradle writes UTC with no zone: never read as local time');
  assert.equal(parseJunit('<testsuite name="a" timestamp="2026-11-30T13:26:46-05:00"><testcase name="b"/></testsuite>').at, Date.parse('2026-11-30T18:26:46Z'));
});

test("Jest's JSON report says each case with its suites, and a pending one is skipped", () => {
  const r = parseJestJson(JSON.stringify({ startTime: 1700000000000, testResults: [{ name: '/w/web/src/cart.test.js', assertionResults: [
    { ancestorTitles: ['Cart'], title: 'adds', status: 'passed', duration: 4 },
    { ancestorTitles: ['Cart'], title: 'removes', status: 'failed', duration: 2, failureMessages: ['Error: expect(received).toBe(expected)\n    at …'] },
    { ancestorTitles: [], title: 'todo', status: 'pending' },
  ] }] }));
  assert.equal(r.at, 1700000000000);
  assert.deepEqual(r.cases.map((c) => `${c.name}:${c.status}:${c.message ?? ''}`), ['Cart > adds:passed:', 'Cart > removes:failed:Error: expect(received).toBe(expected)', 'todo:skipped:']);
});

test('each case read from the code takes its state by its method, its title or its text; a parameterized one fails if any play did', () => {
  const r = parseJunit(SUREFIRE).cases;
  const cases = [{ name: 'creates', line: 10 }, { name: 'rejects', line: 20 }, { name: 'amounts', line: 40 }, { name: 'never', line: 50 }];
  const s = statesOf(cases, r);
  assert.deepEqual(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.status])), { creates: 'passed', rejects: 'failed', amounts: 'failed' }, 'a case no report names has no state');
  assert.equal(s.amounts.message, '2 > 1');
  // a report that writes the @DisplayName, and a JavaScript case after its suites
  assert.equal(statesOf([{ name: 'login_ok', line: 3, title: 'Entra con su clave' }], [{ classname: 'x', name: 'Entra con su clave', status: 'passed' }]).login_ok?.status, 'passed');
  assert.equal(statesOf([{ name: 'adds when total > 0', line: 3 }], [{ classname: 'src/a.spec.ts', name: 'Cart > adds when total > 0', status: 'failed' }])['adds when total > 0']?.status, 'failed');
});

test("a test file takes its state from its newest report, says when it changed after it, and a file with none comes back as it was", () => {
  const { ws, checkout } = shop({
    'api/pom.xml': '<project/>', 'api/src/test/java/acme/RefundTest.java': 'class RefundTest {}', 'api/src/test/java/acme/OtherTest.java': 'class OtherTest {}',
    'api/target/surefire-reports/TEST-acme.RefundTest.xml': SUREFIRE,
    'web/package.json': '{"devDependencies":{"vitest":"4"}}', 'web/src/a.spec.ts': "it('adds when total > 0')",
  });
  write(reportsDir(ws, 'shop', 'web'), { '1.xml': '<testsuite name="src/a.spec.ts"><testcase classname="src/a.spec.ts" name="Cart &gt; adds when total &gt; 0"/></testsuite>' });
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(checkout, 'api/src/test/java/acme/RefundTest.java'), old, old);
  utimesSync(join(checkout, 'web/src/a.spec.ts'), old, old);
  const files = [
    { file: 'shop:api/src/test/java/acme/RefundTest.java', cases: [{ name: 'creates', line: 1 }, { name: 'rejects', line: 2 }] },
    { file: 'shop:api/src/test/java/acme/OtherTest.java', cases: [{ name: 'x', line: 1 }] },
    { file: 'shop:web/src/a.spec.ts', cases: [{ name: 'adds when total > 0', line: 1 }] },
    { file: 'docs/flows/pagar/pagar.spec.ts', cases: [{ name: 'paga', line: 1 }] },
  ];
  const [refund, other, web, flow] = withStates(ws, files);
  assert.equal(refund.state?.stale, false);
  assert.equal(refund.state?.report, join(checkout, 'api/target/surefire-reports/TEST-acme.RefundTest.xml'));
  assert.deepEqual(Object.values(refund.state?.cases ?? {}).map((c) => c.status), ['passed', 'failed']);
  assert.equal(other.state, undefined, 'no report of it');
  assert.equal(web.state?.cases['adds when total > 0']?.status, 'passed', "the report Laru asked Vitest for");
  assert.equal(flow, files[3], "a flow's own spec is not a project's test");
  // the test file changed after its report
  const now = new Date(Date.now() + 5_000);
  utimesSync(join(checkout, 'api/src/test/java/acme/RefundTest.java'), now, now);
  assert.equal(withStates(ws, files)[0].state?.stale, true);
});

test("each project's tests run with its own tool: Maven (surefire and failsafe), Gradle by source set, Vitest itself or through Angular's builder, Jest", () => {
  const { ws, checkout } = shop({
    'api/pom.xml': '<project/>', 'api/mvnw': '#!/bin/sh', 'api/src/test/java/acme/RefundTest.java': '', 'api/src/test/java/acme/RefundIT.java': '', 'api/src/test/java/acme/PayTest.java': '',
    'jobs/build.gradle.kts': '', 'jobs/src/test/kotlin/acme/JobTest.kt': '', 'jobs/src/integrationTest/java/acme/JobFlowTest.java': '',
    'web/package.json': '{"scripts":{"test":"ng test --no-watch"},"devDependencies":{"vitest":"4"}}', 'web/package-lock.json': '{}', 'web/vitest.config.ts': 'export default {}', 'web/src/a.spec.ts': '',
    'web/angular.json': JSON.stringify({ projects: { shell: { root: '', architect: { test: { builder: '@analogjs/vitest-angular:test', options: { config: 'vitest.config.ts' } } } } } }),
    'ng/package.json': '{"devDependencies":{"vitest":"4"}}', 'ng/pnpm-lock.yaml': '', 'ng/projects/admin/src/b.spec.ts': '',
    'ng/angular.json': JSON.stringify({ projects: { shell: { root: '', architect: { test: { builder: '@angular/build:unit-test' } } }, admin: { root: 'projects/admin', architect: { test: { builder: '@angular/build:unit-test' } } } } }),
    'old/package.json': '{"devDependencies":{"jest":"29"}}', 'old/node_modules/.keep': '', 'old/src/cart.test.js': '',
    'bare/package.json': '{}', 'bare/x.test.js': '',
  });
  const [maven, gradle] = testPlan(ws, ['shop:api/src/test/java/acme/RefundTest.java', 'shop:api/src/test/java/acme/RefundIT.java', 'shop:jobs/src/test/kotlin/acme/JobTest.kt', 'shop:jobs/src/integrationTest/java/acme/JobFlowTest.java', 'shop:api/src/test/java/acme/PayTest.java']);
  assert.equal(maven.name, 'shop:api');
  assert.equal(maven.files.length, 3, 'one plan per project, with all its files');
  assert.deepEqual(maven.steps, [{ cmd: 'sh', args: [join(checkout, 'api/mvnw'), '-B', 'verify', '-Dtest=RefundTest,PayTest', '-Dsurefire.failIfNoSpecifiedTests=false', '-Dit.test=RefundIT', '-Dfailsafe.failIfNoSpecifiedTests=false'] }]);
  assert.deepEqual(testPlan(ws, ['shop:api/src/test/java/acme/RefundTest.java'])[0].steps[0].args.slice(1, 3), ['-B', 'test'], 'no integration test: test is enough');
  assert.deepEqual(gradle.steps, [{ cmd: 'gradle', args: ['test', '--tests', 'acme.JobTest', 'integrationTest', '--tests', 'acme.JobFlowTest'] }]);

  // Analog's builder starts Vitest with the project's config and adds nothing: Vitest itself, as it would
  const [vitest] = testPlan(ws, ['shop:web/src/a.spec.ts']);
  assert.deepEqual(vitest.steps.map((s) => [s.cmd, ...s.args].join(' ')), ['npm install --no-save', `npx vitest run --config=${join(checkout, 'web/.laru-vitest.config.mts')}`], 'installs first, never writing its lock');
  assert.deepEqual(vitest.env, { TEST: 'true' }, 'what the builder sets');
  assert.match(vitest.write!.text, /import base from "\.\/vitest\.config\.ts"/);
  assert.match(vitest.write!.text, /include: \["src\/a\.spec\.ts"\]/);
  assert.ok(vitest.write!.text.includes(JSON.stringify(reportsDir(ws, 'shop', 'web')).slice(0, -1)), 'its report where Laru reads it');
  // Angular's own builder runs Vitest from its options: the project that holds the file, its files from its root, junit first
  const [ng] = testPlan(ws, ['shop:ng/projects/admin/src/b.spec.ts']);
  assert.equal(ng.write, undefined);
  assert.deepEqual(ng.steps.map((s) => [s.cmd, ...s.args].join(' ').replace(/--output-file=\S+/, '--output-file=…')), ['pnpm install --frozen-lockfile', 'npx ng test admin --no-watch --reporters=junit --reporters=default --output-file=… --include=src/b.spec.ts']);
  assert.ok(ng.steps[1].args.find((a) => a.startsWith('--output-file='))!.startsWith(`--output-file=${reportsDir(ws, 'shop', 'ng')}`));

  const [jest] = testPlan(ws, ['shop:old/src/cart.test.js']);
  assert.equal(jest.steps.length, 1, 'already installed');
  assert.deepEqual(jest.steps[0].args.filter((a) => !a.startsWith('--outputFile')), ['jest', '--ci', '--json', 'src/cart.test.js']);

  assert.throws(() => testPlan(ws, ['shop:bare/x.test.js']), /shop:bare uses neither Vitest nor Jest/);
  assert.throws(() => testPlan(ws, ['other:src/test/java/X.java']), /other is not cloned/);
  assert.throws(() => testPlan(ws, ['shop:../../etc/src/test/java/X.java']), /is in no (Maven or Gradle )?project/, 'nothing outside the checkout');
});

test("a run's first errors say why it failed: not a build's help nor npm's usage", () => {
  const e = firstErrors();
  for (const l of ['[INFO] Building api 1.0', '[ERROR] COMPILATION ERROR : ', '[ERROR] src/main/java/A.java:[32,40] \';\' expected', '[ERROR] -> [Help 1]', '[ERROR] ', '[ERROR] To see the full stack trace of the errors, re-run Maven with the -e switch.',
    'npm error code EUSAGE', 'npm error', "npm error Invalid: lock file's @emnapi/wasi-threads@1.2.1 does not satisfy @emnapi/wasi-threads@1.2.3", 'npm error Usage:', 'npm error npm ci', 'npm error [--install-strategy <hoisted|nested>]', 'npm error aliases: clean-install, ic',
    'npm error A complete log of this run can be found in: /x.log', ' FAIL  src/a.spec.ts > Cart > adds', 'AssertionError: expected false to be true', '  ✓ src/b.spec.ts (4 tests)']) e.push(l);
  assert.deepEqual(e.lines, ['[ERROR] COMPILATION ERROR : ', "[ERROR] src/main/java/A.java:[32,40] ';' expected", 'npm error code EUSAGE', "npm error Invalid: lock file's @emnapi/wasi-threads@1.2.1 does not satisfy @emnapi/wasi-threads@1.2.3", ' FAIL  src/a.spec.ts > Cart > adds', 'AssertionError: expected false to be true']);
});

test("a Gradle build that fails says why: what went wrong, not only that it failed", () => {
  const e = firstErrors();
  for (const l of ['> Task :compileJava', 'FAILURE: Build failed with an exception.', '', '* Where:', "Initialization script '/x/.laru-coverage.gradle' line: 1", '', '* What went wrong:', "Failed to apply plugin 'org.gradle.jacoco'.", '> class DefaultGradle_Decorated cannot be cast to class Project', '', '* Try:', '> Run with --stacktrace option to get the stack trace.', 'BUILD FAILED in 2s']) e.push(l);
  assert.deepEqual(e.lines, ['FAILURE: Build failed with an exception.', "Failed to apply plugin 'org.gradle.jacoco'.", '> class DefaultGradle_Decorated cannot be cast to class Project']);
});

test('a JVM project runs with the Java it asks for, the newest JDK of that version the machine has', () => {
  const { checkout } = shop({
    'boot/pom.xml': '<project><properties><java.version>21</java.version></properties></project>',
    'plain/pom.xml': '<project><properties><jdk>1.8</jdk><maven.compiler.source>${jdk}</maven.compiler.source></properties><build><sources><source>src/it/java</source></sources></build></project>',
    'kts/build.gradle.kts': 'java { toolchain { languageVersion = JavaLanguageVersion.of(17) } }',
    'groovy/build.gradle': "sourceCompatibility = '11'",
    'none/pom.xml': '<project/>',
    'odd/pom.xml': '<project><properties><jdk+lts>17</jdk+lts><java.version>${jdk+lts}</java.version></properties></project>',
  });
  assert.deepEqual(['boot', 'plain', 'kts', 'groovy', 'none', 'odd'].map((p) => javaOf(join(checkout, p))), [21, 8, 17, 11, undefined, 17], 'a property named with a pattern\'s characters is read by its name');
  // JDKs as macOS, Homebrew and Linux lay them out, each said by its release file
  const roots = mkdtempSync(join(tmpdir(), 'laru-jdks-'));
  const jdk = (dir: string, v: string) => write(roots, { [`${dir}/release`]: `IMPLEMENTOR="x"\nJAVA_VERSION="${v}"\n`, [`${dir}/bin/java`]: '' });
  jdk('mac/corretto-21.0.9/Contents/Home', '21.0.9');
  jdk('mac/corretto-21.0.10/Contents/Home', '21.0.10');
  jdk('brew/openjdk@17/libexec/openjdk.jdk/Contents/Home', '17.0.2');
  jdk('linux/java-8-openjdk', '1.8.0_402');
  write(roots, { 'mac/broken/Contents/Home/release': 'JAVA_VERSION="25"' });
  const found = jdks(['mac', 'brew', 'linux', 'nowhere'].map((r) => join(roots, r)));
  assert.deepEqual([...found].sort(([a], [b]) => a - b), [[8, join(roots, 'linux/java-8-openjdk')], [17, join(roots, 'brew/openjdk@17/libexec/openjdk.jdk/Contents/Home')], [21, join(roots, 'mac/corretto-21.0.10/Contents/Home')]], 'the newest patch; a folder with no bin is no JDK');
});

test('a run says its commands and their output line by line, stops at the first that fails, and removes the config it wrote', async () => {
  const { checkout } = shop({ 'p/x': '' });
  const lines: string[] = [];
  const config = join(checkout, 'p/.laru-vitest.config.mts');
  const code = await runPlan({ project: join(checkout, 'p'), name: 'shop:p', tool: 'vitest', files: [], write: { path: config, text: 'x' }, steps: [
    { cmd: process.execPath, args: ['-e', "console.log('uno\\n\\x1b[32mdos\\x1b[0m'); console.error(require('path').join(process.cwd(), 'src/A.java') + ':3 tres'); process.exit(require('fs').existsSync('.laru-vitest.config.mts') ? 3 : 0)"] },
    { cmd: process.execPath, args: ['-e', "console.log('never')"] },
  ] }, (l) => lines.push(l));
  assert.equal(code, 3, 'the config was there while it ran');
  assert.deepEqual(lines.slice(1).sort(), ['dos', 'src/A.java:3 tres', 'uno'], 'without colors nor the path to the project; stdout and stderr both');
  assert.match(lines[0], /^\$ /);
  assert.ok(!lines.includes('never'));
  assert.equal(existsSync(config), false);
  assert.equal(await runPlan({ project: join(checkout, 'p'), name: 'shop:p', tool: 'maven', files: [], steps: [{ cmd: 'laru-no-such-tool', args: [] }] }, (l) => lines.push(l)), 127, 'a tool not installed says so');
});

test("an agent reads each test file's state as lines: how many pass and fail, the failing ones with why, how old its report is", () => {
  const now = Date.parse('2026-11-23T12:00:00Z');
  const lines = testLines([
    { file: 'shop:api/RefundTest.java', level: 'unit', count: 3, cases: [{ name: 'creates', line: 4 }, { name: 'rejects', line: 9 }, { name: 'later', line: 14 }],
      state: { report: 'r.xml', at: now - 3 * 3600_000, stale: true, cases: { creates: { status: 'passed' }, rejects: { status: 'failed', message: 'expected 400\n  at Refund' } } } },
    { file: 'shop:web/a.spec.ts', level: 'unit', count: 1, cases: [{ name: 'adds', line: 2 }] },
  ], now);
  assert.equal(lines[0], '- shop:api/RefundTest.java (unit): 1 pass, 1 fail, 1 with no result — its report 3 h ago, and the file changed after it\n  failing rejects:9 — expected 400');
  assert.equal(lines[1], '- shop:web/a.spec.ts (unit): adds:2; no report: not run here yet');
});

test('only test files Laru read from the code are known: a run of any other runs nothing and says which', async () => {
  const { ws } = shop({ 'api/pom.xml': '<project/>', 'api/src/test/java/acme/RefundTest.java': 'class RefundTest {}' });
  write(join(stateDir(ws), 'extract'), { 'shop.json': JSON.stringify({ repo: 'shop', commit: 'c', ref: 'main', detectors: 1, tree: {}, files: { 'api/src/test/java/acme/RefundTest.java': { findings: [{ kind: 'tests', level: 'unit', count: 1, cases: [{ name: 'creates', line: 3 }] }] } } }) });
  assert.deepEqual(testFiles(ws, ['shop:api/src/test/java/acme/RefundTest.java', 'shop:api/pom.xml', 'nope']), { known: [{ file: 'shop:api/src/test/java/acme/RefundTest.java', level: 'unit', count: 1, cases: [{ name: 'creates', line: 3 }] }], unknown: ['shop:api/pom.xml', 'nope'] });
  const r = await runTests(ws, ['shop:api/pom.xml']);
  assert.equal(r.ok, false);
  assert.match(r.text, /^Not test files Laru read from the code: shop:api\/pom\.xml/);
});

test("a project's coverage runs all its tests with coverage, each build with its own tool; one Laru cannot measure says why", () => {
  const { ws, checkout } = shop({
    'api/pom.xml': '<project/>', 'api/mvnw': '#!/bin/sh', 'api/returns/pom.xml': '<project/>',
    'jobs/settings.gradle.kts': '', 'jobs/build.gradle.kts': '', 'jobs/worker/build.gradle.kts': '',
    'web/package.json': '{"devDependencies":{"vitest":"4","@vitest/coverage-v8":"4"}}', 'web/node_modules/x/package.json': '{"devDependencies":{"jest":"29"}}',
    'old/package.json': '{"devDependencies":{"jest":"29"}}', 'old/node_modules/.keep': '',
    'bare/package.json': '{"devDependencies":{"vitest":"4"}}', 'docs/package.json': '{}', 'fresh/package.json': '{"devDependencies":{"jest":"29"}}', 'fresh/yarn.lock': '',
  });
  const { plans, skipped } = coveragePlan(ws, 'shop');
  const by = (name: string) => plans.find((p) => p.name === name)!;
  assert.deepEqual(plans.map((p) => `${p.name} ${p.tool}`).sort(), ['shop:api maven', 'shop:fresh jest', 'shop:jobs gradle', 'shop:old jest', 'shop:web vitest'], 'a module is run by its parent build; a dependency in node_modules is not a project');
  assert.deepEqual(by('shop:api').steps, [{ cmd: 'sh', args: [join(checkout, 'api/mvnw'), '-B', 'org.jacoco:jacoco-maven-plugin:0.8.13:prepare-agent', 'test', 'org.jacoco:jacoco-maven-plugin:0.8.13:report', '-Dmaven.test.failure.ignore=true'] }], 'JaCoCo by its coordinates: the pom is not touched');
  const gradle = by('shop:jobs');
  assert.deepEqual([gradle.steps[0], gradle.write?.path], [{ cmd: 'gradle', args: ['--init-script', join(checkout, 'jobs/.laru-jacoco.gradle'), 'test', '--continue'] }, join(checkout, 'jobs/.laru-jacoco.gradle')]);
  assert.match(gradle.write!.text, /allprojects \{ p -> p\.plugins\.withId\('java'\) \{ p\.apply plugin: 'jacoco'; p\.tasks\.named\('test'\)[\s\S]*xml\.required = true/, 'every call names its project: bare, Gradle resolves it on the script');
  const out = coverageDir(ws, 'shop', 'web');
  assert.ok(out.startsWith(stateDir(ws)), 'a JavaScript project\'s lcov goes to Laru\'s state, out of its code');
  assert.deepEqual(by('shop:web').steps.at(-1), { cmd: 'npx', args: ['vitest', 'run', '--coverage.enabled=true', '--coverage.provider=v8', '--coverage.reporter=lcov', `--coverage.reportsDirectory=${out}`] });
  assert.deepEqual(by('shop:fresh').steps[0], { cmd: 'yarn', args: ['install', '--frozen-lockfile'] }, 'its dependencies first, with its lock\'s tool, when they are not installed');
  assert.deepEqual(by('shop:old').steps, [{ cmd: 'npx', args: ['jest', '--ci', '--passWithNoTests', '--coverage', '--coverageReporters=lcov', `--coverageDirectory=${coverageDir(ws, 'shop', 'old')}`] }]);
  assert.deepEqual(skipped.map((s) => [s.name, s.key]), [['shop:bare', 'vitest-no-coverage']]);
  assert.match(skipped[0].why, /@vitest\/coverage-v8/);
  assert.throws(() => coveragePlan(ws, 'nope'), /not cloned/);
});

test('coverage is measured in every ecosystem with its own tool; what a build lacks to be measured is said', () => {
  const { ws, checkout } = shop({
    'py/pyproject.toml': '[project]\ndependencies = []\n[project.optional-dependencies]\ndev = ["pytest-cov>=5"]\n', 'py/.venv/bin/python': '',
    'py2/requirements-dev.txt': 'pytest\ncoverage==7.5\n', 'py3/requirements.txt': 'flask\n',
    'svc/go.mod': 'module acme/svc\n',
    'net/Shop.sln': '', 'net/tests/Shop.Tests.csproj': '<PackageReference Include="coverlet.collector" Version="6.0.0" />', 'net/src/Shop.csproj': '', 'net2/Api.csproj': '',
    'rb/Gemfile': "gem 'rails'\ngroup :test do\n  gem 'rspec-rails'\n  gem 'simplecov', require: false\nend\n", 'rb2/Gemfile': "gem 'sinatra'\n",
    'php/composer.json': '{"require-dev":{"phpunit/phpunit":"^10"}}', 'php/vendor/.keep': '',
    'rs/Cargo.toml': '[package]\nname = "rs"\n',
  });
  const { plans, skipped } = coveragePlan(ws, 'shop');
  const by = (name: string) => plans.find((p) => p.name === name)!, out = (d: string) => coverageDir(ws, 'shop', d);
  assert.deepEqual(by('shop:py').steps, [{ cmd: join(checkout, 'py/.venv/bin/python'), args: ['-m', 'pytest', '--cov=.', `--cov-report=xml:${join(out('py'), 'coverage.xml')}`] }], 'its own virtualenv, with pytest-cov');
  assert.deepEqual(by('shop:py2').steps.map((s) => s.args.slice(0, 3).join(' ')), ['-m coverage run', '-m coverage xml'], 'with coverage alone: run, then its XML');
  assert.deepEqual(by('shop:svc').steps, [{ cmd: 'go', args: ['test', './...', `-coverprofile=${join(out('svc'), 'coverage.out')}`] }]);
  assert.deepEqual(by('shop:net').steps, [{ cmd: 'dotnet', args: ['test', '--collect:XPlat Code Coverage', '--results-directory', join(out('net'), 'dotnet')] }], 'a solution runs its test projects; one inside it is not apart');
  const rb = by('shop:rb');
  assert.deepEqual([rb.tool, rb.steps[0].args, rb.env?.RUBYOPT], ['rspec', ['exec', 'rspec'], `-r${join(out('rb'), 'laru_simplecov.rb')}`], 'SimpleCov loaded before the specs, their helper untouched');
  assert.match(rb.write!.text, /SimpleCov\.coverage_dir\(".*"\)\nSimpleCov\.start/);
  assert.deepEqual([by('shop:php').steps, by('shop:php').env], [[{ cmd: 'php', args: ['vendor/bin/phpunit', '--coverage-clover', join(out('php'), 'clover.xml')] }], { XDEBUG_MODE: 'coverage' }]);
  const reasons = Object.fromEntries(skipped.map((s) => [s.name, s.key]));
  assert.deepEqual(reasons, { 'shop:py3': 'python-no-coverage', 'shop:net2': 'dotnet-no-coverlet', 'shop:rb2': 'ruby-no-simplecov', ...(by('shop:rs') ? {} : { 'shop:rs': 'rust-no-llvm-cov' }) });
});
