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
  assert.deepEqual(libs('jobs/build.gradle.kts', 'plugins { java }\ndependencies {\n  implementation("com.fasterxml.jackson.core:jackson-databind:2.13.4")\n  api \'org.slf4j:slf4j-api:2.0.9\'\n  testImplementation("org.junit.jupiter:junit-jupiter:5.10.2")\n  compileOnly("org.projectlombok:lombok")\n}\n'),
    ['maven com.fasterxml.jackson.core:jackson-databind 2.13.4', 'maven org.slf4j:slf4j-api 2.0.9', 'maven org.junit.jupiter:junit-jupiter 5.10.2 (test)', 'maven org.projectlombok:lombok (provided)']);
  assert.ok(['a/requirements.txt', 'a/go.mod', 'b/X.csproj', 'Gemfile', 'composer.json', 'Cargo.toml', 'pyproject.toml'].every(isRelevant));
  assert.ok(!isRelevant('vendor/acme/lib/composer.json'), 'what is vendored is a dependency, not the project');
});
