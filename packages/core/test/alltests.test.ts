/**
 * A project's tests in every language, run by Laru with each tool's own report (or what it prints, read into one), each
 * case matched to its file; and the cases that change their mind with their code unchanged.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { cargoCases, goJsonCases, junitXml, parseJunit, parseRspecJson, parseTrx, recordRun, reportsDir, testPlan, unstableTests, withStates, type Workspace } from '../src/index.ts';

const put = (root: string, files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), t); } };
function shop(files: Record<string, string>) {
  const tmp = mkdtempSync(join(tmpdir(), 'laru-alltests-')), checkout = join(tmp, 'shop');
  put(checkout, files);
  return { ws: { root: join(tmp, 'ws'), checkouts: { shop: checkout } } as unknown as Workspace, checkout };
}

test('what each tool says of its cases reads the same: TRX, RSpec\'s JSON, go test -json, cargo test, and back as JUnit', () => {
  const trx = parseTrx('<TestRun><Times finish="2026-11-29T10:00:00Z"/><TestDefinitions><UnitTest name="Adds" id="a"><TestMethod className="Shop.Tests.PriceTests" name="Adds"/></UnitTest><UnitTest name="Fails" id="b"><TestMethod className="Shop.Tests.PriceTests" name="Fails"/></UnitTest></TestDefinitions><Results><UnitTestResult testId="a" testName="Adds" outcome="Passed" duration="00:00:00.012"/><UnitTestResult testId="b" testName="Fails" outcome="Failed"><Output><ErrorInfo><Message>Assert.Equal() Failure</Message></ErrorInfo></Output></UnitTestResult></Results></TestRun>');
  assert.deepEqual(trx.cases.map((c) => `${c.classname}.${c.name} ${c.status}${c.ms !== undefined ? ` ${c.ms}` : ''}${c.message ? ` «${c.message}»` : ''}`), ['Shop.Tests.PriceTests.Adds passed 12', 'Shop.Tests.PriceTests.Fails failed «Assert.Equal() Failure»']);
  assert.equal(trx.at, Date.parse('2026-11-29T10:00:00Z'));
  assert.deepEqual(parseRspecJson(JSON.stringify({ examples: [{ file_path: './spec/cart_spec.rb', description: 'totals', status: 'failed', exception: { message: 'expected 3' } }] })).cases.map((c) => [c.file, c.name, c.status, c.message]), [['spec/cart_spec.rb', 'totals', 'failed', 'expected 3']]);
  const go = goJsonCases([
    '{"Action":"run","Package":"acme/svc/price","Test":"TestTotal"}', '{"Action":"pass","Package":"acme/svc/price","Test":"TestTotal","Elapsed":0.01}',
    '{"Action":"output","Package":"acme/svc/price","Test":"TestDiscount","Output":"=== RUN   TestDiscount\\n"}', '{"Action":"output","Package":"acme/svc/price","Test":"TestDiscount","Output":"    price_test.go:13: got 190\\n"}',
    '{"Action":"fail","Package":"acme/svc/price","Test":"TestDiscount"}', 'not json',
  ]);
  assert.deepEqual(go.map((c) => `${c.name} ${c.status}${c.message ? ` «${c.message}»` : ''}`), ['TestTotal passed', 'TestDiscount failed «price_test.go:13: got 190»'], 'its control lines are not its message');
  const rs = cargoCases(['   Running unittests src/lib.rs (target/debug/deps/x)', 'test price::tests::adds ... ok', 'test price::tests::slow ... ignored', '     Running tests/api.rs (target/debug/deps/api)', 'test serves ... FAILED']);
  assert.deepEqual(rs.map((c) => `${c.classname} ${c.name} ${c.status}`), ['src/lib.rs price::tests::adds passed', 'src/lib.rs price::tests::slow skipped', 'tests/api.rs serves failed']);
  assert.deepEqual(parseJunit(junitXml(go)).cases.map((c) => [c.classname, c.name, c.status]), go.map((c) => [c.classname, c.name, c.status]), 'what Laru writes, Laru reads');
});

test('each language\'s tests run with its own tool, only these files, with a report Laru reads', () => {
  const { ws, checkout } = shop({
    'py/pyproject.toml': '', 'py/tests/test_cart.py': '', 'svc/go.mod': 'module acme/svc\n', 'svc/price/price_test.go': 'func TestTotal(t *testing.T) {}\nfunc TestDiscount(t *testing.T) {}\n',
    'net/tests/Shop.Tests.csproj': '', 'net/tests/PriceTests.cs': '', 'rb/Gemfile': "gem 'rspec'\n", 'rb/spec/cart_spec.rb': '', 'php/composer.json': '{}', 'php/tests/CartTest.php': '', 'rs/Cargo.toml': '', 'rs/tests/api.rs': '',
  });
  const plans = Object.fromEntries(testPlan(ws, ['shop:py/tests/test_cart.py', 'shop:svc/price/price_test.go', 'shop:net/tests/PriceTests.cs', 'shop:rb/spec/cart_spec.rb', 'shop:php/tests/CartTest.php', 'shop:rs/tests/api.rs']).map((p) => [p.tool, p]));
  const r = (d: string) => reportsDir(ws, 'shop', d);
  assert.deepEqual(plans.pytest.steps[0].args.slice(0, 4), ['-m', 'pytest', '-q', 'tests/test_cart.py']);
  assert.match(plans.pytest.steps[0].args[4], new RegExp(`^--junitxml=${r('py').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/\\d+\\.xml$`));
  assert.deepEqual([plans.go.steps[0].args, plans.go.parse?.kind], [['test', '-json', '-run', '^(TestTotal|TestDiscount)$', './price'], 'go-json'], 'Go runs only these tests, by name, and its output is its report');
  assert.deepEqual(plans.dotnet.steps[0].args.slice(0, 2), ['test', '--filter']);
  assert.equal(plans.dotnet.steps[0].args[2], 'FullyQualifiedName~PriceTests');
  assert.deepEqual(plans.rspec.steps[0].args.slice(0, 3), ['exec', 'rspec', 'spec/cart_spec.rb']);
  assert.deepEqual(plans.phpunit.steps[0].args.slice(0, 2), ['vendor/bin/phpunit', '--log-junit']);
  assert.deepEqual([plans.cargo.steps[0].args, plans.cargo.parse?.kind], [['test', '--color', 'never'], 'cargo']);
  assert.ok(checkout);
});

test('each case takes its state from its language\'s report, matched to its file; a case that flips with its file unchanged is unstable', () => {
  const { ws, checkout } = shop({
    'py/pyproject.toml': '', 'py/tests/test_cart.py': 'def test_total(): pass\n', 'svc/go.mod': 'module acme/svc\n', 'svc/price/price_test.go': '', 'rs/Cargo.toml': '', 'rs/src/price.rs': '',
    'net/tests/T.csproj': '', 'net/tests/PriceTests.cs': '', 'rb/Gemfile': '', 'rb/spec/cart_spec.rb': '', 'php/composer.json': '', 'php/tests/CartTest.php': '',
  });
  put(reportsDir(ws, 'shop', 'py'), { '1.xml': '<testsuite><testcase classname="tests.test_cart" name="test_total"/><testcase classname="tests.test_other" name="test_total"><failure message="no"/></testcase></testsuite>' });
  put(reportsDir(ws, 'shop', 'svc'), { '1.xml': junitXml([{ classname: 'acme/svc/price', name: 'TestTotal', status: 'failed', message: 'got 2' }]) });
  put(reportsDir(ws, 'shop', 'rs'), { '1.xml': junitXml([{ classname: 'src/lib.rs', name: 'price::tests::adds', status: 'passed' }]) });
  put(reportsDir(ws, 'shop', 'net/tests'), { '1.trx': '<TestRun><TestDefinitions><UnitTest id="a"><TestMethod className="Shop.PriceTests" name="Adds"/></UnitTest></TestDefinitions><Results><UnitTestResult testId="a" outcome="Passed"/></Results></TestRun>' });
  put(reportsDir(ws, 'shop', 'rb'), { '1.json': JSON.stringify({ examples: [{ file_path: './spec/cart_spec.rb', description: 'totals', status: 'passed' }] }) });
  put(reportsDir(ws, 'shop', 'php'), { '1.xml': `<testsuite><testcase file="${join(checkout, 'php/tests/CartTest.php')}" classname="Tests\\CartTest" name="testTotal"/></testsuite>` });
  const files = [['py/tests/test_cart.py', 'test_total'], ['svc/price/price_test.go', 'TestTotal'], ['rs/src/price.rs', 'adds'], ['net/tests/PriceTests.cs', 'Adds'], ['rb/spec/cart_spec.rb', 'totals'], ['php/tests/CartTest.php', 'testTotal']]
    .map(([f, c]) => ({ file: `shop:${f}`, level: 'unit', count: 1, cases: [{ name: c, line: 1 }] }));
  const states = withStates(ws, files).map((f) => `${f.file.split('/').pop()} ${Object.values(f.state?.cases ?? {}).map((c) => c.status).join(',') || 'none'}`);
  assert.deepEqual(states, ['test_cart.py passed', 'price_test.go failed', 'price.rs passed', 'PriceTests.cs passed', 'cart_spec.rb passed', 'CartTest.php passed'], 'a case of another module with the same name is not this one\'s');

  const py = files[0];
  for (const [i, s] of ['passed', 'failed', 'passed', 'failed'].entries()) {
    put(reportsDir(ws, 'shop', 'py'), { [`${10 + i}.xml`]: `<testsuite timestamp="${new Date(Date.now() + 60_000 * (i + 1)).toISOString()}"><testcase classname="tests.test_cart" name="test_total">${s === 'failed' ? '<failure message="flaky"/>' : ''}</testcase></testsuite>` });
    recordRun(ws, [py]);
    recordRun(ws, [py]);
  }
  assert.deepEqual(unstableTests(ws), [{ file: 'shop:py/tests/test_cart.py', name: 'test_total', flips: 3, statuses: ['passed', 'failed', 'passed', 'failed'] }], 'each report once, however often it is read');
  put(checkout, { 'py/tests/test_cart.py': 'def test_total(): assert True\n' });
  put(reportsDir(ws, 'shop', 'py'), { '20.xml': `<testsuite timestamp="${new Date(Date.now() + 600_000).toISOString()}"><testcase classname="tests.test_cart" name="test_total"/></testsuite>` });
  recordRun(ws, [py]);
  assert.deepEqual(unstableTests(ws), [], 'its file changed: what it did before says nothing of it now');
});
