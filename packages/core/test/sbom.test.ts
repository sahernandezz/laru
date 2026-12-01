/**
 * A service's (or a project's) SBOM in CycloneDX 1.5: its libraries at the version their lockfile resolved, in every
 * ecosystem with its own purl, what has no version written listed without one, and its base image as a container.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Finding } from '@laru/detect';
import { buildSystemMap } from '../src/build.ts';
import { exact } from '../src/vulns.ts';
import { Graph, imagePurl, lockPackages, purl, sbom, type Workspace } from '../src/index.ts';

test('each ecosystem\'s purl, as its type writes names and versions', () => {
  assert.deepEqual([
    purl('maven', 'com.fasterxml.jackson.core:jackson-databind', '2.13.4'), purl('npm', '@babel/core', '7.24.0'), purl('npm', 'lodash'),
    purl('pypi', 'Typing_Extensions', '4.9.0'), purl('go', 'github.com/gin-gonic/gin', 'v1.9.0'), purl('nuget', 'Newtonsoft.Json', '12.0.3'),
    purl('rubygems', 'rack', '2.2.3'), purl('packagist', 'Guzzlehttp/Guzzle', 'v7.4.0'), purl('cargo', 'tokio', '1.18.0'), purl('go', 'golang.org/x/net', 'v0.0.0-2023+incompatible'),
  ], [
    'pkg:maven/com.fasterxml.jackson.core/jackson-databind@2.13.4', 'pkg:npm/%40babel/core@7.24.0', 'pkg:npm/lodash',
    'pkg:pypi/typing-extensions@4.9.0', 'pkg:golang/github.com/gin-gonic/gin@v1.9.0', 'pkg:nuget/Newtonsoft.Json@12.0.3',
    'pkg:gem/rack@2.2.3', 'pkg:composer/guzzlehttp/guzzle@v7.4.0', 'pkg:cargo/tokio@1.18.0', 'pkg:golang/golang.org/x/net@v0.0.0-2023%2Bincompatible',
  ]);
  assert.deepEqual(['eclipse-temurin:21-jre-alpine', 'ghcr.io/acme/base:1.2', 'node@sha256:abc123', 'localhost:5000/shop/api', 'python'].map((r) => imagePurl(r).purl), [
    'pkg:docker/eclipse-temurin@21-jre-alpine', 'pkg:docker/acme/base@1.2?repository_url=ghcr.io', 'pkg:docker/node@sha256%3Aabc123',
    'pkg:docker/shop/api@latest?repository_url=localhost%3A5000', 'pkg:docker/python@latest',
  ]);
});

test('a service\'s SBOM: its lockfile\'s versions (a dependency\'s dependency too), its base image, what has no version said without one', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-sbom-')), shop = join(root, 'shop');
  const files: Record<string, string> = {
    'web/package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/lodash': { version: '4.17.20' }, 'node_modules/@babel/core': { version: '7.24.0' }, 'node_modules/lodash/node_modules/minimist': { version: '1.2.5' } } }),
    'py/poetry.lock': '[[package]]\nname = "Django"\nversion = "4.2.0"\n\n[[package]]\nname = "sqlparse"\nversion = "0.4.3"\n',
    'go/go.mod': 'module acme/go\n\nrequire github.com/gin-gonic/gin v1.9.0\n',
    'net/packages.lock.json': JSON.stringify({ version: 1, dependencies: { 'net8.0': { 'Newtonsoft.Json': { type: 'Direct', resolved: '12.0.3' } } } }),
    'rb/Gemfile.lock': 'GEM\n  specs:\n    rack (2.2.3)\n',
    'php/composer.lock': JSON.stringify({ packages: [{ name: 'guzzlehttp/guzzle', version: 'v7.4.0' }] }),
    'rs/Cargo.lock': '[[package]]\nname = "tokio"\nversion = "1.18.0"\n',
  };
  for (const [f, t] of Object.entries(files)) { mkdirSync(join(shop, f, '..'), { recursive: true }); writeFileSync(join(shop, f), t); }
  const plan: Record<string, Array<[string, string, string, string?]>> = {
    'svc:web': [['npm', 'lodash', '^4.17.0'], ['npm', '@babel/core', '^7.0.0', 'dev'], ['npm', 'chalk', '^5']],
    'svc:api': [['maven', 'com.fasterxml.jackson.core:jackson-databind', '2.13.4'], ['maven', 'org.acme:internal', '${acme.version}'], ['maven', 'org.junit.jupiter:junit-jupiter', '5.10.0', 'test']],
    'svc:py': [['pypi', 'django', '^4.2']], 'svc:go': [['go', 'github.com/gin-gonic/gin', 'v1.9.0']], 'svc:net': [['nuget', 'Newtonsoft.Json', '12.0.3']],
    'svc:rb': [['rubygems', 'rack', '~> 2.2']], 'svc:php': [['packagist', 'guzzlehttp/guzzle', '^7.4']], 'svc:rs': [['cargo', 'tokio', '1.18']],
  };
  const nodes = new Map<string, object>([['repo:shop', { id: 'repo:shop', type: 'repository', name: 'shop' }], ['svc:other', { id: 'svc:other', type: 'service', name: 'other', repo: 'elsewhere', attrs: { dir: '.' } }]]);
  for (const [id, deps] of Object.entries(plan)) {
    nodes.set(id, { id, type: 'service', name: id.slice(4), repo: 'shop', attrs: { dir: id.slice(4), ...(id === 'svc:api' ? { base: 'eclipse-temurin:21-jre-alpine' } : {}) } });
    for (const [kind, name, version, scope] of deps) nodes.set(`dep:${kind}:${name}`, { id: `dep:${kind}:${name}`, type: 'dependency', name, kind, attrs: { version, scope } });
  }
  const g = { nodes, ofType: (t: string) => [...nodes.values()].filter((n) => (n as { type?: string }).type === t), outOf: (id: string) => (plan[id] ?? []).map(([k, n]) => ({ s: id, p: 'depends-on', o: `dep:${k}:${n}` })) } as unknown as Graph;
  const ws = { root: join(root, 'ws'), checkouts: { shop } } as unknown as Workspace;

  const web = sbom(ws, g, 'svc:web', { tool: '0.1.0', now: Date.parse('2026-11-29T10:00:00Z') });
  assert.equal(web.bomFormat, 'CycloneDX');
  assert.equal(web.specVersion, '1.5');
  assert.equal(web.version, 1);
  assert.match(web.serialNumber, /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(web.metadata, { timestamp: '2026-11-29T10:00:00.000Z', tools: { components: [{ type: 'application', name: 'Laru', version: '0.1.0' }] }, component: { type: 'application', 'bom-ref': 'svc:web', name: 'web' } });
  assert.deepEqual(web.components, [
    { type: 'library', 'bom-ref': 'pkg:npm/%40babel/core@7.24.0', name: '@babel/core', version: '7.24.0', purl: 'pkg:npm/%40babel/core@7.24.0', scope: 'excluded' },
    { type: 'library', 'bom-ref': 'pkg:npm/chalk', name: 'chalk', purl: 'pkg:npm/chalk', scope: 'required' },
    { type: 'library', 'bom-ref': 'pkg:npm/lodash@4.17.20', name: 'lodash', version: '4.17.20', purl: 'pkg:npm/lodash@4.17.20', scope: 'required' },
    { type: 'library', 'bom-ref': 'pkg:npm/minimist@1.2.5', name: 'minimist', version: '1.2.5', purl: 'pkg:npm/minimist@1.2.5' },
  ], 'the lockfile\'s versions and what it brings along; a range its lockfile does not resolve has no version; what only its build uses is excluded');
  assert.deepEqual(web.dependencies, [{ ref: 'svc:web', dependsOn: ['pkg:npm/%40babel/core@7.24.0', 'pkg:npm/chalk', 'pkg:npm/lodash@4.17.20'] }], 'what it declares is what it depends on');
  assert.equal(new Set(web.components.map((c) => c['bom-ref'])).size, web.components.length, 'every bom-ref once');

  const api = sbom(ws, g, 'svc:api');
  assert.deepEqual(api.components.map((c) => [c.type, c.purl, c.scope]), [
    ['container', 'pkg:docker/eclipse-temurin@21-jre-alpine', undefined],
    ['library', 'pkg:maven/com.fasterxml.jackson.core/jackson-databind@2.13.4', 'required'],
    ['library', 'pkg:maven/org.acme/internal', 'required'],
    ['library', 'pkg:maven/org.junit.jupiter/junit-jupiter@5.10.0', 'excluded'],
  ], 'Maven\'s as its pom says them, a property unresolved here without a version, and the image it builds from');
  assert.ok(api.dependencies[0].dependsOn.includes('pkg:docker/eclipse-temurin@21-jre-alpine'));
  // the tree its last audit resolved: what each library brings, at the version the build took
  mkdirSync(join(root, 'ws', '.laru', 'dependency-trees', 'shop'), { recursive: true });
  writeFileSync(join(root, 'ws', '.laru', 'dependency-trees', 'shop', 'api.txt'), '+--- com.fasterxml.jackson.core:jackson-databind:2.13.4\n|    \\--- org.yaml:snakeyaml:1.33\n');
  assert.deepEqual(sbom(ws, g, 'svc:api').components.map((c) => [c.purl, c.scope]).filter(([p]) => /yaml|databind/.test(String(p))), [
    ['pkg:maven/com.fasterxml.jackson.core/jackson-databind@2.13.4', 'required'], ['pkg:maven/org.yaml/snakeyaml@1.33', undefined],
  ], 'Maven\'s resolved tree brings its own libraries in, as a lockfile does');
  assert.deepEqual(api.metadata.tools.components, [{ type: 'application', name: 'Laru' }]);
  // a version its pom does not write, once an audit resolved its tree: the SBOM says it too
  mkdirSync(join(root, 'ws', '.laru'), { recursive: true });
  writeFileSync(join(root, 'ws', '.laru', 'vulnerabilities.json'), JSON.stringify({ at: '2026-11-29T10:00:00Z', db: {}, services: { 'svc:api': { packages: [], checked: 3, unresolved: [], versions: { 'dep:maven:org.acme:internal': { version: '1.2.3', from: 'tree' } } } } }));
  assert.ok(sbom(ws, g, 'svc:api').components.some((c) => c.purl === 'pkg:maven/org.acme/internal@1.2.3'), 'the version the audit read of its tree');

  // a project's: every service in it, each library once
  const all = sbom(ws, g, 'repo:shop');
  assert.equal(all.metadata.component['bom-ref'], 'repo:shop');
  const purls = all.components.map((c) => c.purl);
  for (const p of ['pkg:pypi/django@4.2.0', 'pkg:pypi/sqlparse@0.4.3', 'pkg:golang/github.com/gin-gonic/gin@v1.9.0', 'pkg:nuget/Newtonsoft.Json@12.0.3', 'pkg:gem/rack@2.2.3', 'pkg:composer/guzzlehttp/guzzle@v7.4.0', 'pkg:cargo/tokio@1.18.0', 'pkg:npm/lodash@4.17.20', 'pkg:docker/eclipse-temurin@21-jre-alpine'])
    assert.ok(purls.includes(p), `${p} in the project's SBOM`);
  assert.equal(all.components.length, 4 + 5 + 2 + 1 + 1 + 1 + 1 + 1, 'web, api (and what its tree brings), py (and what poetry.lock brings), go, net, rb, php, rs; never another project\'s');
  assert.ok(all.dependencies[0].dependsOn.every((r) => purls.includes(r)), 'every ref it names is a component');

  assert.throws(() => sbom(ws, g, 'dep:npm:lodash'), /"dep:npm:lodash" is not a service or a project of the map: give svc:<name> or repo:<name>/);
  assert.throws(() => sbom(ws, g, 'svc:nope'), /not a service or a project/);
});

test('a library two services share is in each one\'s SBOM as that service declares it: its version, and provided as build-only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-sbom-shared-'));
  const dep = (ecosystem: 'maven' | 'npm', name: string, version: string, scope?: string): Finding => ({ kind: 'dependency', ecosystem, name, version, ...(scope ? { scope } : {}) });
  const files: Record<string, Finding[]> = {
    'a/pom.xml': [{ kind: 'service-root', tech: 'spring', name: 'a' }, dep('maven', 'org.postgresql:postgresql', '42.6.0'), dep('maven', 'org.projectlombok:lombok', '1.18.30', 'provided')],
    'b/pom.xml': [{ kind: 'service-root', tech: 'spring', name: 'b' }, dep('maven', 'org.postgresql:postgresql', '42.7.1'), dep('maven', 'org.projectlombok:lombok', '1.18.30')],
    'web/package.json': [{ kind: 'service-root', tech: 'node', name: 'web' }, dep('npm', 'lodash', '^4.17.0', 'dev')],
    'admin/package.json': [{ kind: 'service-root', tech: 'node', name: 'admin' }, dep('npm', 'lodash', '4.17.21')],
  };
  const ws = { root: join(dir, 'ws'), app: 'shop', title: 'Shop', repos: [{ name: 'app', source: 'git', url: 'https://x.test/app.git', branch: 'main', role: 'service' }], services: [], checkouts: { app: dir }, lock: {}, docsLanguage: 'en' } as unknown as Workspace;
  const map = buildSystemMap(ws, [{ repo: 'app', commit: 'c0ffee', ref: 'main', detectors: 0, tree: {}, files: Object.fromEntries(Object.entries(files).map(([p, findings]) => [p, { blob: p, findings }])) }]);
  assert.deepEqual(map.facts.filter((f) => f.o === 'dep:maven:org.postgresql:postgresql').map((f) => [f.s, f.attrs?.version]).sort(), [['svc:a', '42.6.0'], ['svc:b', '42.7.1']], 'each service\'s version on its own fact');
  const g = new Graph(map), libs = (id: string) => sbom(ws, g, id).components.map((c) => [c.purl, c.scope]);
  assert.deepEqual(libs('svc:a'), [['pkg:maven/org.postgresql/postgresql@42.6.0', 'required'], ['pkg:maven/org.projectlombok/lombok@1.18.30', 'excluded']]);
  assert.deepEqual(libs('svc:b'), [['pkg:maven/org.postgresql/postgresql@42.7.1', 'required'], ['pkg:maven/org.projectlombok/lombok@1.18.30', 'required']], 'not the version nor the scope of the service read first');
  assert.deepEqual([libs('svc:web'), libs('svc:admin')], [[['pkg:npm/lodash', 'excluded']], [['pkg:npm/lodash@4.17.21', 'required']]]);
});

test('what its lockfile says only the tests and the build bring in is excluded; a requirement is not a version', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-sbom-dev-')), shop = join(root, 'shop');
  const files: Record<string, string> = {
    'web/package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/lodash': { version: '4.17.20' }, 'node_modules/jest-cli': { version: '29.0.0', dev: true }, 'node_modules/fsevents': { version: '2.3.3', devOptional: true } } }),
    'php/composer.lock': JSON.stringify({ packages: [{ name: 'guzzlehttp/guzzle', version: 'v7.4.0' }], 'packages-dev': [{ name: 'sebastian/diff', version: '5.0.0' }] }),
    'pipenv/Pipfile.lock': JSON.stringify({ _meta: { hash: { sha256: 'x' } }, default: { requests: { version: '==2.31.0' } }, develop: { pytest: { version: '==7.4.0' } } }),
    'poetry1/poetry.lock': '[[package]]\nname = "django"\nversion = "4.2.0"\ncategory = "main"\n\n[[package]]\nname = "pytest"\nversion = "7.4.0"\ncategory = "dev"\n\n[package.dependencies]\ncolorama = "*"\n',
    'poetry2/poetry.lock': '[[package]]\nname = "django"\nversion = "4.2.0"\ngroups = ["main"]\n\n[[package]]\nname = "pytest"\nversion = "7.4.0"\ngroups = ["dev", "lint"]\n',
  };
  for (const [f, t] of Object.entries(files)) { mkdirSync(join(shop, f, '..'), { recursive: true }); writeFileSync(join(shop, f), t); }
  mkdirSync(join(shop, 'rs')); mkdirSync(join(shop, 'js'));
  const plan: Record<string, Array<[string, string, string]>> = {
    'svc:web': [['npm', 'lodash', '^4.17.0']], 'svc:php': [['packagist', 'guzzlehttp/guzzle', '^7.4']], 'svc:pipenv': [['pypi', 'requests', '2.31.0']],
    'svc:poetry1': [['pypi', 'django', '^4.2']], 'svc:poetry2': [['pypi', 'django', '^4.2']],
    'svc:rs': [['cargo', 'tokio', '1.18'], ['cargo', 'serde', '=1.0.190'], ['cargo', 'rand', '0.8.5']], 'svc:js': [['npm', 'chalk', '5.3'], ['npm', 'left-pad', '=1.3.0']],
  };
  const nodes = new Map<string, object>();
  for (const [id, deps] of Object.entries(plan)) {
    nodes.set(id, { id, type: 'service', name: id.slice(4), repo: 'shop', attrs: { dir: id.slice(4) } });
    for (const [kind, name, version] of deps) nodes.set(`dep:${kind}:${name}`, { id: `dep:${kind}:${name}`, type: 'dependency', name, kind, attrs: { version } });
  }
  const g = { nodes, ofType: (t: string) => [...nodes.values()].filter((n) => (n as { type?: string }).type === t), outOf: (id: string) => (plan[id] ?? []).map(([k, n]) => ({ s: id, p: 'depends-on', o: `dep:${k}:${n}` })) } as unknown as Graph;
  const ws = { root: join(root, 'ws'), checkouts: { shop } } as unknown as Workspace;
  const libs = (id: string) => sbom(ws, g, id).components.map((c) => [c.purl, c.scope]);
  assert.deepEqual(libs('svc:web'), [['pkg:npm/fsevents@2.3.3', 'required'], ['pkg:npm/jest-cli@29.0.0', 'excluded'], ['pkg:npm/lodash@4.17.20', 'required']], 'package-lock\'s dev; devOptional is installed without dev too');
  assert.deepEqual(libs('svc:php'), [['pkg:composer/guzzlehttp/guzzle@v7.4.0', 'required'], ['pkg:composer/sebastian/diff@5.0.0', 'excluded']], 'composer\'s packages-dev');
  assert.deepEqual(libs('svc:pipenv'), [['pkg:pypi/pytest@7.4.0', 'excluded'], ['pkg:pypi/requests@2.31.0', 'required']], 'Pipfile.lock\'s develop');
  for (const id of ['svc:poetry1', 'svc:poetry2']) assert.deepEqual(libs(id), [['pkg:pypi/django@4.2.0', 'required'], ['pkg:pypi/pytest@7.4.0', 'excluded']], `${id}: poetry's category, or its groups with no main`);
  assert.deepEqual(libs('svc:rs'), [['pkg:cargo/rand', 'required'], ['pkg:cargo/serde@1.0.190', 'required'], ['pkg:cargo/tokio', 'required']], 'with no Cargo.lock only `=x.y.z` is a version: a bare one is a caret range');
  assert.deepEqual(libs('svc:js'), [['pkg:npm/chalk', 'required'], ['pkg:npm/left-pad@1.3.0', 'required']], 'npm\'s 5.3 is 5.3.x');

  mkdirSync(join(root, 'pnpm'));
  writeFileSync(join(root, 'pnpm', 'pnpm-lock.yaml'), "lockfileVersion: '6.0'\npackages:\n  /lodash@4.17.21:\n    resolution: {}\n    dev: false\n  /vitest@1.0.0:\n    resolution: {}\n    dev: true\n");
  assert.deepEqual(lockPackages(join(root, 'pnpm'), root), [{ name: 'lodash', version: '4.17.21' }, { name: 'vitest', version: '1.0.0', dev: true }], 'pnpm\'s dev, up to its lockfile 6');
});

test('a version written whole, per ecosystem: semver\'s ranges and Cargo\'s caret are not one', () => {
  assert.deepEqual([exact('crates.io', '1.18'), exact('crates.io', '1.18.0'), exact('crates.io', '=1.18.0'), exact('crates.io', '= 1.18.0-rc.1'), exact('crates.io', '=1.18')], [undefined, undefined, '1.18.0', '1.18.0-rc.1', undefined]);
  assert.deepEqual([exact('npm', '1.2'), exact('npm', '1.2.3'), exact('npm', '=v1.2.3'), exact('npm', '^1.2.3'), exact('npm', '1.2.x'), exact('npm', '1.0.0-beta.2')], [undefined, '1.2.3', '1.2.3', undefined, undefined, '1.0.0-beta.2']);
  assert.deepEqual([exact('Maven', '2.13.4'), exact('Maven', '${v}'), exact('Go', 'v1.9.0'), exact('PyPI', '4.2'), exact('RubyGems', '~> 2.2'), exact('Packagist', 'v7.4.0')], ['2.13.4', undefined, 'v1.9.0', '4.2', undefined, 'v7.4.0']);
});
