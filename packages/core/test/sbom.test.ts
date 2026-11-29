/**
 * A service's (or a project's) SBOM in CycloneDX 1.5: its libraries at the version their lockfile resolved, in every
 * ecosystem with its own purl, what has no version written listed without one, and its base image as a container.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { imagePurl, purl, sbom, type Graph, type Workspace } from '../src/index.ts';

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
  assert.deepEqual(api.metadata.tools.components, [{ type: 'application', name: 'Laru' }]);

  // a project's: every service in it, each library once
  const all = sbom(ws, g, 'repo:shop');
  assert.equal(all.metadata.component['bom-ref'], 'repo:shop');
  const purls = all.components.map((c) => c.purl);
  for (const p of ['pkg:pypi/django@4.2.0', 'pkg:pypi/sqlparse@0.4.3', 'pkg:golang/github.com/gin-gonic/gin@v1.9.0', 'pkg:nuget/Newtonsoft.Json@12.0.3', 'pkg:gem/rack@2.2.3', 'pkg:composer/guzzlehttp/guzzle@v7.4.0', 'pkg:cargo/tokio@1.18.0', 'pkg:npm/lodash@4.17.20', 'pkg:docker/eclipse-temurin@21-jre-alpine'])
    assert.ok(purls.includes(p), `${p} in the project's SBOM`);
  assert.equal(all.components.length, 4 + 4 + 2 + 1 + 1 + 1 + 1 + 1, 'web, api, py (and what poetry.lock brings), go, net, rb, php, rs; never another project\'s');
  assert.ok(all.dependencies[0].dependsOn.every((r) => purls.includes(r)), 'every ref it names is a component');

  assert.throws(() => sbom(ws, g, 'dep:npm:lodash'), /"dep:npm:lodash" is not a service or a project of the map: give svc:<name> or repo:<name>/);
  assert.throws(() => sbom(ws, g, 'svc:nope'), /not a service or a project/);
});
