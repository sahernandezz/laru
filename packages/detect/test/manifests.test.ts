/** Each ecosystem's manifest says its libraries the same way: name, version as written, and what only tests or tools use. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectFile, isRelevant, type Finding } from '../src/index.ts';

const libs = (path: string, src: string) => detectFile(path, src).filter((f): f is Extract<Finding, { kind: 'dependency' }> => f.kind === 'dependency').map((d) => `${d.ecosystem} ${d.name}${d.version ? ` ${d.version}` : ''}${d.scope ? ` (${d.scope})` : ''}`);

test('Python: requirements and pyproject, PEP 508 and Poetry', () => {
  assert.deepEqual(libs('api/requirements.txt', '# web\nFastAPI==0.110.0\nuvicorn[standard]>=0.29\n-r base.txt\ngit+https://x/y.git\nzope.interface==6.1 ; python_version > "3.8"\n'), ['pypi fastapi 0.110.0', 'pypi uvicorn >=0.29', 'pypi zope-interface 6.1']);
  assert.deepEqual(libs('api/requirements-dev.txt', 'pytest==8.1.1\n'), ['pypi pytest 8.1.1 (dev)']);
  assert.deepEqual(libs('api/pyproject.toml', '[project]\nname = "api"\ndependencies = [\n  "Django==5.0.4",\n  "requests>=2",\n]\n\n[tool.poetry.dependencies]\npython = "^3.12"\ncelery = "^5.3"\nboto3 = { version = "1.34.1", extras = ["crt"] }\n\n[tool.poetry.group.dev.dependencies]\nruff = "0.4.1"\n'),
    ['pypi django 5.0.4', 'pypi requests >=2', 'pypi celery ^5.3', 'pypi boto3 1.34.1', 'pypi ruff 0.4.1 (dev)']);
});

test('Go, .NET, Ruby, PHP, Rust and Gradle', () => {
  assert.deepEqual(libs('svc/go.mod', 'module acme/svc\n\ngo 1.22\n\nrequire github.com/gin-gonic/gin v1.9.1\n\nrequire (\n\tgolang.org/x/net v0.23.0 // indirect\n\tgithub.com/lib/pq v1.10.9\n)\n'),
    ['go github.com/gin-gonic/gin v1.9.1', 'go golang.org/x/net v0.23.0 (indirect)', 'go github.com/lib/pq v1.10.9']);
  assert.deepEqual(libs('Api/Api.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web"><ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.1" /><PackageReference Include="Serilog">\n<Version>3.1.1</Version></PackageReference></ItemGroup></Project>'),
    ['nuget Newtonsoft.Json 13.0.1', 'nuget Serilog 3.1.1']);
  assert.deepEqual(libs('web/Gemfile', "source 'https://rubygems.org'\ngem 'rails', '~> 7.1.3'\ngem \"pg\"\ngroup :development, :test do\n  gem 'rspec-rails'\nend\ngem 'puma', '6.4.2'\n"),
    ['rubygems rails ~> 7.1.3', 'rubygems pg', 'rubygems rspec-rails (dev)', 'rubygems puma 6.4.2']);
  assert.deepEqual(libs('app/composer.json', '{"require":{"php":"^8.2","ext-json":"*","laravel/framework":"^11.0"},"require-dev":{"phpunit/phpunit":"10.5.0"}}'),
    ['packagist laravel/framework ^11.0', 'packagist phpunit/phpunit 10.5.0 (dev)']);
  assert.deepEqual(libs('cli/Cargo.toml', '[package]\nname = "cli"\nversion = "0.1.0"\n\n[dependencies]\nserde = { version = "1.0.197", features = ["derive"] }\ntokio = "1.37"\nlocal = { path = "../local" }\n\n[dev-dependencies]\ninsta = "1.38.0"\n'),
    ['cargo serde 1.0.197', 'cargo tokio 1.37', 'cargo local', 'cargo insta 1.38.0 (dev)']);
  assert.deepEqual(libs('jobs/build.gradle.kts', 'plugins { java }\ndependencies {\n  implementation("com.fasterxml.jackson.core:jackson-databind:2.13.4")\n  api \'org.slf4j:slf4j-api:2.0.9\'\n  testImplementation("org.junit.jupiter:junit-jupiter:5.10.2")\n  compileOnly("org.projectlombok:lombok")\n  developmentOnly("org.springframework.boot:spring-boot-devtools")\n  testCompileOnly("org.projectlombok:lombok")\n  testAnnotationProcessor("org.projectlombok:lombok")\n}\n'),
    ['maven com.fasterxml.jackson.core:jackson-databind 2.13.4', 'maven org.slf4j:slf4j-api 2.0.9', 'maven org.junit.jupiter:junit-jupiter 5.10.2 (test)', 'maven org.projectlombok:lombok (provided)', 'maven org.springframework.boot:spring-boot-devtools (dev)', 'maven org.projectlombok:lombok (test)', 'maven org.projectlombok:lombok (test)']);
  const boot = detectFile('api/build.gradle', "plugins {\n  id 'java'\n  id 'org.springframework.boot' version '3.4.1'\n  id 'io.spring.dependency-management' version '1.1.7'\n}\ndependencies {\n  implementation 'org.springframework.boot:spring-boot-starter-web'\n  implementation 'io.jsonwebtoken:jjwt-api:0.12.6'\n}\n").filter((f): f is Extract<Finding, { kind: 'dependency' }> => f.kind === 'dependency');
  assert.deepEqual(boot.map((d) => d.managedBy), ['spring-boot-dependencies 3.4.1', undefined], 'Boot\'s BOM fixes a version not written');
  assert.ok(['a/requirements.txt', 'a/go.mod', 'b/X.csproj', 'Gemfile', 'composer.json', 'Cargo.toml', 'pyproject.toml'].every(isRelevant));
  assert.ok(!isRelevant('vendor/acme/lib/composer.json'), 'what is vendored is a dependency, not the project');
});

const tests = (path: string, src: string) => detectFile(path, src).filter((f): f is Extract<Finding, { kind: 'tests' }> => f.kind === 'tests').map((t) => `${t.level} ${t.count}: ${t.cases?.map((c) => `${c.name}@${c.line}`).join(', ')}${t.title ? ` «${t.title}»` : ''}`);

test('the tests of every language: each case by its name and line, and its level by where it lives and what it uses', () => {
  assert.deepEqual(tests('py/tests/test_cart.py', 'import pytest\n\nclass TestCart:\n    def test_total(self):\n        pass\n\n    async def test_empty(self):\n        pass\n\ndef helper():\n    pass\n'), ['unit 2: test_total@4, test_empty@7 «TestCart»']);
  assert.deepEqual(tests('py/tests/integration/test_api.py', 'def test_orders(client):\n    pass\n'), ['integration 1: test_orders@1']);
  assert.deepEqual(tests('svc/price/price_test.go', 'package price\n\nfunc TestTotal(t *testing.T) {}\nfunc helper() {}\nfunc TestDiscount(t *testing.T) {}\n'), ['unit 2: TestTotal@3, TestDiscount@5']);
  assert.deepEqual(tests('svc/store/store_test.go', '//go:build integration\n\npackage store\n\nfunc TestSave(t *testing.T) {}\n'), ['integration 1: TestSave@5']);
  assert.deepEqual(tests('net/tests/Shop.Tests/PriceTests.cs', 'public class PriceTests\n{\n    [Fact]\n    public void Adds() {}\n    [Theory]\n    [InlineData(1)]\n    public async Task Discounts(int a) {}\n    public void NotATest() {}\n}\n'), ['unit 2: Adds@3, Discounts@5 «PriceTests»']);
  assert.deepEqual(tests('net/tests/Shop.IntegrationTests/ApiTests.cs', 'public class ApiTests : IClassFixture<WebApplicationFactory<Program>>\n{\n    [Fact] public async Task GetsOrders() {}\n}\n'), ['integration 1: GetsOrders@3 «ApiTests»']);
  assert.deepEqual(tests('rb/spec/models/cart_spec.rb', "RSpec.describe Cart do\n  it 'totals its lines' do\n  end\n  it \"is empty at first\" do\n  end\nend\n"), ['unit 2: totals its lines@2, is empty at first@4 «Cart»']);
  assert.deepEqual(tests('rb/test/cart_test.rb', 'class CartTest < Minitest::Test\n  def test_total\n  end\nend\n'), ['unit 1: test_total@2']);
  assert.deepEqual(tests('rb/spec/system/checkout_spec.rb', "describe 'checkout' do\n  it 'pays' do\n  end\nend\n"), ['e2e 1: pays@2 «checkout»']);
  assert.deepEqual(tests('php/tests/Unit/CartTest.php', '<?php\nclass CartTest extends TestCase\n{\n    public function testTotal(): void {}\n    #[Test]\n    public function emptyCart(): void {}\n    public function setUp(): void {}\n}\n'), ['unit 2: testTotal@4, emptyCart@5 «CartTest»']);
  assert.deepEqual(tests('php/tests/Feature/OrdersTest.php', '<?php\nclass OrdersTest extends TestCase\n{\n    use RefreshDatabase;\n    public function test_lists_orders(): void {}\n}\n'), ['integration 1: test_lists_orders@5 «OrdersTest»']);
  assert.deepEqual(tests('rs/src/price.rs', 'pub fn total() {}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn adds() {}\n    #[tokio::test]\n    async fn waits() {}\n}\n'), ['unit 2: adds@5, waits@7']);
  assert.deepEqual(tests('rs/tests/api.rs', '#[test]\nfn serves() {}\n'), ['integration 1: serves@1']);
  assert.deepEqual(tests('app/src/test/kotlin/acme/PriceTest.kt', 'class PriceTest {\n    @Test\n    fun `adds two`() {}\n    @Test @DisplayName("x")\n    fun discounts() {}\n}\n'), ['unit 2: `adds two`@2, discounts@4 «PriceTest»']);
  assert.deepEqual(tests('rs/src/lib.rs', 'pub fn x() {}\n'), [], 'a file without tests says nothing');
});
