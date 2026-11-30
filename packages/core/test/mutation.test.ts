import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  mutationDir, mutationLines, mutationPlan, parseCargoMutants, parseGoMutesting, parseGremlinsJson, parseInfectionJson, parseMutantOutput, parseMutmutMeta, parsePitXml, parseStrykerJson,
  planMutation, recordMutation, repoMutation, runPlan, stateDir, type TestPlan, type Workspace,
} from '../src/index.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/mutation/${name}`, import.meta.url), 'utf8');
const write = (root: string, files: Record<string, string>) => { for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), c); } };
/** A workspace with one checkout, `shop`, holding these files. */
function shop(files: Record<string, string>, policies?: Workspace['policies']) {
  const tmp = mkdtempSync(join(tmpdir(), 'laru-mutation-')), checkout = join(tmp, 'shop');
  write(checkout, files);
  mkdirSync(join(tmp, 'ws'), { recursive: true });
  return { ws: { root: join(tmp, 'ws'), checkouts: { shop: checkout }, repos: [{ name: 'shop', source: 'git' }], ...(policies ? { policies } : {}) } as unknown as Workspace, checkout };
}
const brief = (ms: Array<{ file: string; line?: number; mutator: string; status: string }>) => ms.map((m) => `${m.file}:${m.line ?? '-'} ${m.mutator} ${m.status}`);

test("Stryker's report: each mutant by file from its project root, killed, survived, uncovered, timed out or invalid", () => {
  const ms = parseStrykerJson(fixture('stryker.json'));
  assert.deepEqual(brief(ms), [
    '/work/shop/web/src/cart.ts:2 ConditionalExpression survived', '/work/shop/web/src/cart.ts:2 BooleanLiteral killed', '/work/shop/web/src/cart.ts:3 ArithmeticOperator killed',
    '/work/shop/web/src/cart.ts:3 BlockStatement no-coverage', '/work/shop/web/src/cart.ts:1 StringLiteral invalid', '/work/shop/web/src/cart.ts:3 ArrayDeclaration timeout', '/work/shop/web/src/cart.ts:3 EqualityOperator ignored',
  ]);
  assert.equal(ms[0].description, 'false', 'what the mutant put there');
  assert.equal(parseStrykerJson('{"files":{"/net/Shop/Price.cs":{"mutants":[{"mutatorName":"Equality","status":"Survived","location":{"start":{"line":4}}}]}}}')[0].file, '/net/Shop/Price.cs', "Stryker.NET's absolute names stay as they are");
});

test("PIT's mutations.xml, mutmut's meta, Infection's log, cargo-mutants' outcomes and gremlins' JSON, each mutant with its place and mutator", () => {
  const pit = parsePitXml(fixture('mutations.xml'));
  assert.deepEqual(brief(pit), ['acme/shop/Refund.java:12 MathMutator killed', 'acme/shop/Refund.java:20 ConditionalsBoundaryMutator survived', 'acme/shop/Refund.java:31 EmptyObjectReturnValsMutator no-coverage', 'acme/shop/Refund.java:40 IncrementsMutator timeout', 'acme/shop/Ledger.java:7 VoidMethodCallMutator survived'], "an inner class is its file's; its package says its folder");
  assert.equal(pit[2].description, 'replaced return value with "" for acme/shop/Refund::label');
  assert.deepEqual(brief(parseMutmutMeta('src/shop/price.py', fixture('price.py.meta'))), ['src/shop/price.py:3 total #1 killed', 'src/shop/price.py:4 total #2 survived', 'src/shop/price.py:9 Cart.add #1 no-coverage', 'src/shop/price.py:5 total #3 timeout'], 'a mutant not checked yet has no result');
  assert.deepEqual(brief(parseInfectionJson(fixture('infection.json'))), ['/work/shop/php/src/Refund.php:9 Plus killed', '/work/shop/php/src/Refund.php:7 PublicVisibility killed', '/work/shop/php/src/Refund.php:22 Increment timeout', '/work/shop/php/src/Refund.php:14 GreaterThan survived', '/work/shop/php/src/Refund.php:30 MethodCallRemoval no-coverage']);
  const cargo = parseCargoMutants(fixture('outcomes.json'));
  assert.deepEqual(brief(cargo), ['src/price.rs:3 FnValue killed', 'src/price.rs:3 BinaryOperator survived', 'src/price.rs:8 FnValue invalid'], 'the baseline is no mutant');
  assert.equal(cargo[1].description, 'replace + with - in total');
  assert.deepEqual(brief(parseGremlinsJson(fixture('gremlins.json'))), ['price.go:5 CONDITIONALS_NEGATION killed', 'price.go:8 ARITHMETIC_BASE survived', 'price.go:12 CONDITIONALS_BOUNDARY no-coverage', 'price.go:14 INCREMENT_DECREMENT invalid', 'price.go:16 INVERT_NEGATIVES timeout']);
});

test('what go-mutesting and mutant print: each mutant by the file its copy names and the line its diff changes; mutant counts its kills apart', () => {
  assert.deepEqual(brief(parseGoMutesting(fixture('go-mutesting.txt'), ['shop/price.go', 'shop/cart.go'])), ['shop/price.go:- go-mutesting killed', 'shop/price.go:9 go-mutesting survived', 'shop/price.go:- go-mutesting killed']);
  const ms = parseMutantOutput(fixture('mutant.txt'));
  assert.deepEqual(brief(ms.filter((m) => m.file)), ['/work/shop/rb/lib/shop/price.rb:5 Shop::Price#total survived'], 'the line the diff changes, from the subject\'s own');
  assert.deepEqual([ms.filter((m) => m.status === 'killed').length, ms.filter((m) => m.status === 'timeout').length], [8, 1]);
});

test('each changed file is mutated by its ecosystem\'s own tool, only those files; what a build lacks is said', () => {
  const { ws, checkout } = shop({
    'web/package.json': '{"devDependencies":{"@stryker-mutator/core":"8","@stryker-mutator/vitest-runner":"8","vitest":"3"}}', 'web/node_modules/.keep': '', 'web/stryker.config.json': '{"testRunner":"vitest"}',
    'bare/package.json': '{"devDependencies":{"jest":"29"}}', 'mono/package.json': '{"devDependencies":{"@stryker-mutator/core":"8"}}', 'mono/packages/a/package.json': '{"devDependencies":{"vitest":"3"}}',
    'api/pom.xml': '<project><dependencies><dependency><artifactId>junit</artifactId></dependency></dependencies></project>', 'api/mvnw': '#!/bin/sh',
    'boot/pom.xml': '<project><dependencies><dependency><artifactId>spring-boot-starter-test</artifactId></dependency></dependencies></project>',
    'jobs/settings.gradle.kts': '', 'jobs/build.gradle.kts': 'tasks.test { useJUnitPlatform() }',
    'py/pyproject.toml': '[project.optional-dependencies]\ndev = ["pytest", "mutmut>=3"]\n', 'py/.venv/bin/python': '', 'py2/requirements.txt': 'flask\n',
    'php/composer.json': '{"require-dev":{"infection/infection":"^0.29","phpunit/phpunit":"^11"}}', 'php/vendor/.keep': '',
    'rb/Gemfile': "gem 'mutant-rspec'\n", 'rb/.mutant.yml': 'usage: opensource\n', 'rb2/Gemfile': "gem 'rspec'\n",
    'svc/go.mod': 'module acme.example/svc\n', 'rs/Cargo.toml': '[package]\nname = "rs"\n', 'net/Shop.csproj': '',
  });
  const changed = ['web/src/cart.ts', 'web/app/(shop)/[id]/page.tsx', 'bare/src/a.js', 'mono/packages/a/src/x.ts', 'api/src/main/java/acme/shop/Refund.java', 'boot/src/main/java/acme/Boot.java', 'jobs/worker/src/main/kotlin/acme/jobs/Sweep.kt',
    'py/src/shop/price.py', 'py/src/shop/__init__.py', 'py2/app.py', 'php/src/Refund.php', 'rb/lib/shop/gift_card.rb', 'rb2/lib/x.rb', 'svc/price.go', 'rs/src/price.rs', 'net/Price.cs'];
  // no code to mutate: a build's config, a tool's copies and outputs, a Python project's fixtures and migrations
  const tooling = ['web/vite.config.ts', 'web/.eslintrc.cjs', 'web/dist/cart.js', 'web/.stryker-tmp/sandbox-1/src/cart.ts', 'py/mutants/src/shop/price.py', 'py/conftest.py', 'py/src/shop/migrations/0001_initial.py'];
  const { plans, skipped, unplanned } = mutationPlan(ws, 'shop', [...changed, ...tooling, 'tools/gen.py', 'jobs/src/main/scala/acme/Job.scala'], 'abc1234');
  const by = (name: string) => plans.find((p) => p.name === name)!, out = (d: string) => mutationDir(ws, 'shop', d);
  assert.deepEqual(plans.map((p) => `${p.name} ${p.tool}`).filter((p) => !/^shop:(svc|rs|net) /.test(p)).sort(), ['shop:api pit', 'shop:jobs pit', 'shop:mono/packages/a stryker', 'shop:php infection', 'shop:py mutmut', 'shop:rb mutant', 'shop:web stryker'], "a monorepo's package with Stryker at its root");
  assert.deepEqual(unplanned, ['tools/gen.py', 'jobs/src/main/scala/acme/Job.scala'], 'changed code no build of its language holds is named');

  const web = by('shop:web');
  assert.deepEqual([web.steps, web.write?.path, web.mutation?.files], [[{ cmd: 'npx', args: ['stryker', 'run', join(checkout, 'web/.laru-stryker.config.mjs')] }], join(checkout, 'web/.laru-stryker.config.mjs'), ['web/src/cart.ts', 'web/app/(shop)/[id]/page.tsx']], 'only the changed code, not its config');
  assert.match(web.write!.text, /JSON\.parse\(readFileSync\(new URL\("\.\/stryker\.config\.json"[\s\S]*mutate: \["src\/cart\.ts","app\/\\\\\(shop\\\\\)\/\\\\\[id\\\\\]\/page\.tsx"\][\s\S]*fileName: ".*mutation\.json"/, "the project's own config, with what changed (a glob of itself only) and a JSON report in Laru's state");
  assert.ok(web.mutation!.report.startsWith(stateDir(ws)));

  assert.deepEqual(by('shop:api').steps, [{ cmd: 'sh', args: [join(checkout, 'api/mvnw'), '-B', 'test-compile', 'org.pitest:pitest-maven:1.30.2:mutationCoverage', '-DtargetClasses=acme.shop.Refund,acme.shop.Refund$*', '-DtargetTests=acme.shop.*', '-DoutputFormats=XML', '-DtimestampedReports=false', '-DfailWhenNoMutations=false'] }], 'PIT by its coordinates: the pom untouched');
  const jobs = by('shop:jobs');
  assert.deepEqual(jobs.steps, [{ cmd: 'gradle', args: ['--init-script', join(checkout, 'jobs/.laru-pitest.gradle'), 'pitest', '--continue'] }]);
  assert.match(jobs.write!.text, /classpath 'info\.solidsoft\.gradle\.pitest:gradle-pitest-plugin:[\d.]+'[\s\S]*allprojects \{ p -> p\.plugins\.withId\('java'\) \{ p\.apply plugin: info\.solidsoft\.gradle\.pitest\.PitestPlugin; p\.pitest \{ targetClasses = \['acme\.jobs\.Sweep', 'acme\.jobs\.Sweep\$\*', 'acme\.jobs\.SweepKt'\]; targetTests = \['acme\.jobs\.\*'\];[\s\S]*junit5PluginVersion = '[\d.]+'/, 'an init script applies PIT, with JUnit 5 when its tests use it');

  assert.deepEqual(by('shop:py').steps, [{ cmd: join(checkout, 'py/.venv/bin/python'), args: ['-m', 'mutmut', 'run', 'shop.price.x*', 'shop.x*'] }], "these modules' mutants, by mutmut's names");
  assert.deepEqual(by('shop:php').steps.at(-1), { cmd: 'php', args: ['vendor/bin/infection', '--filter=src/Refund.php', `--logger-json=${join(out('php'), 'infection.json')}`, '--no-progress', '--no-interaction'] });
  assert.deepEqual([by('shop:rb').steps, by('shop:rb').print], [[{ cmd: 'bundle', args: ['exec', 'mutant', 'run', '--since', 'abc1234', '--', 'Shop::GiftCard*'] }], join(out('rb'), 'mutant.txt')], 'its subjects by the constants of the files, since the reference');

  // a tool this machine has in its own folder (~/go/bin, ~/.cargo/bin, ~/.dotnet/tools) plans it instead
  assert.deepEqual(Object.fromEntries(skipped.map((s) => [s.name, s.key])), {
    'shop:bare': 'stryker-missing', 'shop:boot': 'pit-junit5', 'shop:py2': 'python-no-mutmut', 'shop:rb2': 'ruby-no-mutant',
    ...(by('shop:svc') ? {} : { 'shop:svc': 'go-no-mutation' }), ...(by('shop:rs') ? {} : { 'shop:rs': 'rust-no-mutants' }), ...(by('shop:net') ? {} : { 'shop:net': 'dotnet-no-stryker' }),
  });
  assert.throws(() => mutationPlan(ws, 'nope', [], 'abc'), /not cloned/);
});

test('Go with gremlins or go-mutesting, Rust with cargo-mutants and .NET with Stryker.NET, when this machine has them', () => {
  const bin = mkdtempSync(join(tmpdir(), 'laru-bin-')), home = mkdtempSync(join(tmpdir(), 'laru-home-')), { PATH: path, HOME: was } = process.env;
  for (const t of ['gremlins', 'cargo-mutants']) writeFileSync(join(bin, t), '');
  const { ws } = shop({ 'svc/go.mod': 'module acme.example/svc\n', 'rs/Cargo.toml': '[package]\nname = "rs"\n', 'net/Shop.sln': '', 'net/.config/dotnet-tools.json': '{"tools":{"dotnet-stryker":{"version":"4.4.0"}}}', 'net2/Shop.csproj': '' });
  process.env.PATH = bin;
  process.env.HOME = home;
  try {
    const { plans, skipped } = mutationPlan(ws, 'shop', ['svc/price.go', 'svc/price_test.go', 'rs/src/price.rs', 'net/src/Shop/Price.cs'], 'abc1234');
    const by = (name: string) => plans.find((p) => p.name === name)!, out = (d: string) => mutationDir(ws, 'shop', d);
    assert.deepEqual(skipped, []);
    assert.deepEqual(by('shop:svc').steps, [{ cmd: join(bin, 'gremlins'), args: ['unleash', '--diff=abc1234', `--output=${join(out('svc'), 'gremlins.json')}`, '.'] }], "gremlins' own diff from the reference");
    assert.deepEqual(by('shop:rs').steps, [{ cmd: 'cargo', args: ['mutants', '--file', 'src/price.rs', '--output', out('rs')] }]);
    const stryker = ['--mutate', '**/Price.cs', '--reporter', 'json', '--reporter', 'progress', '--output'];
    assert.deepEqual([by('shop:net').steps, by('shop:net').mutation?.report], [[{ cmd: 'dotnet', args: ['tool', 'restore'] }, { cmd: 'dotnet', args: ['stryker', ...stryker, out('net')] }], join(out('net'), 'reports', 'mutation-report.json')], "the project's own dotnet-stryker, restored first: a fresh clone has none");
    rmSync(join(bin, 'gremlins'));
    writeFileSync(join(bin, 'go-mutesting'), '');
    const go = mutationPlan(ws, 'shop', ['svc/price.go'], 'abc1234').plans[0];
    assert.deepEqual([go.steps, go.print], [[{ cmd: join(bin, 'go-mutesting'), args: ['./price.go'] }], join(out('svc'), 'go-mutesting.txt')], 'without gremlins, go-mutesting on the changed files');
    // in the folder its tool installs to, which a desktop app's PATH lacks: by its path
    rmSync(join(bin, 'go-mutesting'));
    write(home, { 'go/bin/gremlins': '', '.dotnet/tools/dotnet-stryker': '' });
    const own = mutationPlan(ws, 'shop', ['svc/price.go', 'net2/Price.cs'], 'abc1234').plans;
    assert.deepEqual(own.map((p) => p.steps[0].cmd), [join(home, 'go/bin/gremlins'), join(home, '.dotnet/tools/dotnet-stryker')]);
    assert.deepEqual(own[1].steps, [{ cmd: join(home, '.dotnet/tools/dotnet-stryker'), args: [...stryker, out('net2')] }]);
  } finally { process.env.PATH = path; process.env.HOME = was; }
});

test('a run is kept in Laru\'s state: the files it was asked to mutate, their counts, each survivor, and the minimum of the workspace', () => {
  const { ws, checkout } = shop({
    'web/package.json': '{"devDependencies":{"@stryker-mutator/core":"8"}}', 'web/node_modules/.keep': '', 'web/src/cart.ts': 'x', 'web/src/other.ts': 'x',
    'api/pom.xml': '<project/>', 'api/refunds/pom.xml': '<project/>', 'api/refunds/src/main/java/acme/shop/Refund.java': 'class Refund {}', 'api/refunds/src/main/java/acme/shop/Ledger.java': 'class Ledger {}',
  }, { mutacion: 75 });
  const { plans } = mutationPlan(ws, 'shop', ['web/src/cart.ts', 'api/refunds/src/main/java/acme/shop/Refund.java'], 'abc1234');
  const web = plans.find((p) => p.tool === 'stryker')!, pit = plans.find((p) => p.tool === 'pit')!;
  assert.equal(recordMutation(ws, web), undefined, 'no report this time: nothing is kept');
  // what Stryker would write: the fixture, named from this project, with a file nobody asked for
  const report = JSON.parse(fixture('stryker.json')) as { projectRoot: string; files: Record<string, unknown> };
  report.projectRoot = realpathSync(join(checkout, 'web')); // as the tool sees its folder: macOS's temp folder is a link
  report.files['src/other.ts'] = report.files['src/cart.ts'];
  write(dirname(web.mutation!.report), { 'mutation.json': JSON.stringify(report) });
  const r = recordMutation(ws, web)!;
  assert.deepEqual([r.project, r.tool, r.base, r.files.map((f) => f.file)], ['web', 'stryker', 'abc1234', ['web/src/cart.ts']], 'only what it was asked to mutate');
  assert.deepEqual(r.counts, { killed: 2, survived: 1, noCoverage: 1, timeout: 1, invalid: 1 }, 'an ignored mutant does not count');
  assert.deepEqual(r.survivors, [{ file: 'web/src/cart.ts', line: 2, mutator: 'ConditionalExpression', description: 'false' }, { file: 'web/src/cart.ts', line: 3, mutator: 'BlockStatement', description: '{}', uncovered: true }]);
  // PIT leaves each module's report beside its code
  write(join(checkout, 'api/refunds/target/pit-reports'), { 'mutations.xml': fixture('mutations.xml') });
  assert.deepEqual(recordMutation(ws, pit)?.files, [{ file: 'api/refunds/src/main/java/acme/shop/Refund.java', killed: 1, survived: 1, noCoverage: 1, timeout: 1, invalid: 0 }], "a module's classes by its source root; Ledger was not asked for");
  const all = repoMutation(ws, 'shop');
  assert.deepEqual([all.reports.map((x) => x.project), all.counts, all.score, all.minimum, all.below], [['web', 'api'], { killed: 3, survived: 2, noCoverage: 2, timeout: 2, invalid: 1 }, 55.6, 75, true], 'killed and timed out of the valid ones');
  recordMutation(ws, web);
  assert.deepEqual(repoMutation(ws, 'shop').reports.map((x) => x.project), ['api', 'web'], "a build's new run replaces its last");
  const lines = mutationLines(repoMutation(ws, 'shop')).join('\n');
  assert.match(lines, /^55\.6% of 9 mutants killed \(minimum 75%: below it\)\n- api: [\s\S]*\n- web: 60% of 5 mutants killed \(Stryker, what changed since abc1234, [\d-]+ [\d:]+\)\n {2}- web\/src\/cart\.ts:2 ConditionalExpression \(false\): survived\n {2}- web\/src\/cart\.ts:3 BlockStatement \(\{\}\): no test runs it/);
  assert.deepEqual(mutationLines(repoMutation({ root: ws.root }, 'nope')), [], 'nothing run, nothing said');
  assert.deepEqual(repoMutation({ root: ws.root }, 'nope'), { repo: 'nope', reports: [], counts: { killed: 0, survived: 0, noCoverage: 0, timeout: 0, invalid: 0 }, below: false }, 'without a run or a policy, nothing is below');
});

test('mutmut keeps its meta beside the code, and what a tool only prints is kept as its report', async () => {
  const { ws, checkout } = shop({ 'py/pyproject.toml': '[tool.mutmut]\n', 'py/requirements-dev.txt': 'mutmut\n', 'py/src/shop/price.py': 'x', 'py/src/shop/cart.py': 'x', 'rb/Gemfile': "gem 'mutant'\n", 'rb/.mutant.yml': '', 'rb/lib/shop/price.rb': 'x' });
  const { plans } = mutationPlan(ws, 'shop', ['py/src/shop/price.py', 'rb/lib/shop/price.rb'], 'abc1234');
  const py = plans.find((p) => p.tool === 'mutmut')!, rb = plans.find((p) => p.tool === 'mutant')!;
  // a meta an earlier run left is no report of this one: a run that failed before its mutants wrote none
  write(join(checkout, 'py/mutants/src/shop'), { 'price.py.meta': fixture('price.py.meta') });
  utimesSync(join(checkout, 'py/mutants/src/shop/price.py.meta'), new Date(0), new Date(0));
  assert.equal(recordMutation(ws, py), undefined);
  write(join(checkout, 'py/mutants/src/shop'), { 'price.py.meta': fixture('price.py.meta'), 'cart.py.meta': fixture('price.py.meta') });
  assert.deepEqual(recordMutation(ws, py)?.counts, { killed: 1, survived: 1, noCoverage: 1, timeout: 1, invalid: 0 }, 'the meta of a file not asked for is left out');
  // mutant only prints: runPlan keeps it, as the tool said it
  const said = fixture('mutant.txt').replace('/work/shop/rb', join(checkout, 'rb'));
  const plan: TestPlan = { ...rb, steps: [{ cmd: process.execPath, args: ['-e', `process.stdout.write(${JSON.stringify(said)}); process.exit(1)`] }] };
  assert.equal(await runPlan(plan, () => undefined), 1, 'alive mutants end it with 1');
  await runPlan({ ...plan, steps: [{ cmd: process.execPath, args: ['-e', 'console.error("panic: boom"); process.exit(2)'] }] }, () => undefined);
  assert.equal(recordMutation(ws, plan), undefined, 'a tool that crashed printed no mutant: no report');
  await runPlan(plan, () => undefined);
  const r = recordMutation(ws, plan)!;
  assert.deepEqual([r.counts, r.files, r.survivors], [{ killed: 8, survived: 1, noCoverage: 0, timeout: 1, invalid: 0 }, [{ file: 'rb/lib/shop/price.rb', killed: 0, survived: 1, noCoverage: 0, timeout: 0, invalid: 0 }], [{ file: 'rb/lib/shop/price.rb', line: 5, mutator: 'Shop::Price#total' }]]);
  // a blank line of its diff is one of its lines: kept as it printed it, the line it changes is where it is
  const blank = ['evil:Shop::Price#total:' + join(checkout, 'rb/lib/shop/price.rb') + ':4:2f8e1', '@@ -1,5 +1,5 @@', ' def total', ' ', '-  items.sum(&:amount)', '+  items.sum', ' end', 'Kills:  0'].join('\n');
  await runPlan({ ...plan, steps: [{ cmd: process.execPath, args: ['-e', `console.log(${JSON.stringify(blank)})`] }] }, () => undefined);
  assert.deepEqual(recordMutation(ws, plan)?.survivors, [{ file: 'rb/lib/shop/price.rb', line: 6, mutator: 'Shop::Price#total' }]);
});

test('what changed since the reference is what is mutated: code, not its tests', async () => {
  const { ws, checkout } = shop({ 'package.json': '{"devDependencies":{"@stryker-mutator/core":"8"}}', 'node_modules/.keep': '', 'src/cart.js': 'export const a = 1;\n', 'src/cart.test.js': 'test()\n', '.gitignore': 'node_modules\n' });
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: checkout, encoding: 'utf8' }).trim();
  g('init', '-q'); g('add', '-A'); g('commit', '-qm', 'base');
  const base = g('rev-parse', 'HEAD');
  assert.deepEqual((await planMutation(ws, 'shop', base)).plans, [], 'nothing changed, nothing to mutate');
  write(checkout, { 'src/cart.js': 'export const a = 2;\n', 'src/cart.test.js': 'test(2)\n', 'src/pay.js': 'export {}\n', 'README.md': '# shop\n', 'scripts/gen.py': 'x = 1\n' });
  const p = await planMutation(ws, 'shop', base);
  assert.deepEqual([p.base, p.plans.map((x) => x.mutation?.files), p.unplanned], [base, [['src/cart.js', 'src/pay.js']], ['scripts/gen.py']], 'a changed file and a new one; the test is what kills them, a README is no code');
  // what Laru keeps of a run goes when the next one starts and its build has nothing to mutate since its reference
  write(dirname(p.plans[0].mutation!.report), { 'mutation.json': JSON.stringify({ projectRoot: realpathSync(checkout), files: { 'src/cart.js': { mutants: [{ mutatorName: 'NumericLiteral', status: 'Killed', location: { start: { line: 1 } } }] } } }) });
  assert.equal(recordMutation(ws, p.plans[0])?.counts.killed, 1);
  await planMutation(ws, 'shop', base);
  assert.equal(repoMutation(ws, 'shop').reports.length, 1, 'still changed since the same reference: its last run stands');
  g('add', '-A'); g('commit', '-qm', 'next');
  await planMutation(ws, 'shop', g('rev-parse', 'HEAD'));
  assert.deepEqual(repoMutation(ws, 'shop').reports, [], 'nothing changed since the new reference: a run of the old one says nothing of it');
});
