/**
 * The libraries each service runs with, against OSV's database, matched on this machine: npm's as its lockfile resolved
 * them (a dependency's dependency too), Maven's as its pom says or as the tree its own tool resolved on demand; what
 * has no version written is said, not guessed.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { affects, auditLines, auditWorkspace, lastAudit, lockPackages, mavenCmp, semverCmp, zipEntries, type Graph, type Workspace } from '../src/index.ts';
import { jvmTree, treeFile } from '../src/vulns.ts';
import { treePlan } from '../src/codetests.ts';

/** A zip as OSV publishes it: deflated entries, and with ZIP64 end records when asked (its npm zip has them). */
function zip(files: Record<string, string>, zip64 = false): Buffer {
  const locals: Buffer[] = [], central: Buffer[] = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text)), n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, n, data); central.push(ch, n); off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central), count = Object.keys(files).length;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(zip64 ? 0xffff : count, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(zip64 ? 0xffffffff : off, 16);
  if (!zip64) return Buffer.concat([...locals, cd, end]);
  const z = Buffer.alloc(56); z.writeUInt32LE(0x06064b50, 0); z.writeBigUInt64LE(BigInt(count), 32); z.writeBigUInt64LE(BigInt(off), 48);
  const loc = Buffer.alloc(20); loc.writeUInt32LE(0x07064b50, 0); loc.writeBigUInt64LE(BigInt(off + cd.length), 8);
  return Buffer.concat([...locals, cd, z, loc, end]);
}

const entry = (id: string, eco: string, name: string, events: object[], extra: object = {}) => JSON.stringify({ id, summary: `${name} is unsafe`, affected: [{ package: { ecosystem: eco, name }, ranges: [{ type: eco === 'npm' ? 'SEMVER' : 'ECOSYSTEM', events }] }], ...extra });
const NPM = zip({
  'GHSA-lodash.json': entry('GHSA-lodash', 'npm', 'lodash', [{ introduced: '0' }, { fixed: '4.17.21' }], { database_specific: { severity: 'HIGH' }, aliases: ['CVE-2021-23337'] }),
  'GHSA-minimist.json': entry('GHSA-minimist', 'npm', 'minimist', [{ introduced: '0' }, { fixed: '1.2.6' }], { database_specific: { severity: 'CRITICAL' } }),
  'GHSA-express.json': entry('GHSA-express', 'npm', 'express', [{ introduced: '0' }], { withdrawn: '2026-01-01T00:00:00Z' }),
  'MAL-2026-1.json': entry('MAL-2026-1', 'npm', 'left-pad', [{ introduced: '0' }]),
  'GHSA-other.json': entry('GHSA-other', 'npm', 'not-used', [{ introduced: '0' }]),
}, true);
const MAVEN = zip({
  'GHSA-jackson.json': entry('GHSA-jackson', 'Maven', 'com.fasterxml.jackson.core:jackson-databind', [{ introduced: '2.13.0' }, { fixed: '2.13.4.2' }], { database_specific: { severity: 'MODERATE' } }),
  'GHSA-slf4j.json': entry('GHSA-slf4j', 'Maven', 'org.slf4j:slf4j-api', [{ introduced: '1.0' }, { last_affected: '1.7.36' }]),
});

test('versions compare as each ecosystem orders them', () => {
  assert.ok(semverCmp('4.17.20', '4.17.21') < 0 && semverCmp('1.10.0', '1.9.9') > 0 && semverCmp('2.0.0-rc.1', '2.0.0') < 0 && semverCmp('1.0.0-alpha.2', '1.0.0-alpha.10') < 0 && semverCmp('1.0.0-alpha', '1.0.0-alpha.1') < 0);
  assert.ok(mavenCmp('2.13.4', '2.13.4.2') < 0 && mavenCmp('2.13.10', '2.13.4.2') > 0 && mavenCmp('1.0-SNAPSHOT', '1.0') < 0 && mavenCmp('1.0-rc1', '1.0') < 0 && mavenCmp('1.0.Final', '1.0') === 0 && mavenCmp('1.0-alpha', '1.0.1') < 0);
  const e = { id: 'x', affected: [{ package: { ecosystem: 'npm', name: 'a' }, versions: ['1.0.3'], ranges: [{ type: 'SEMVER', events: [{ fixed: '2.0.0' }, { introduced: '1.5.0' }] }] }] };
  assert.deepEqual([affects(e, 'npm', 'a', '1.0.3'), affects(e, 'npm', 'a', '1.6.0'), affects(e, 'npm', 'a', '1.2.0'), affects(e, 'npm', 'a', '2.0.0')], [{ fixed: '2.0.0' }, { fixed: '2.0.0' }, null, null], 'a listed version, or one inside a range, whatever order its events come in');
  assert.deepEqual([...zipEntries(MAVEN)].map((z) => z.name), ['GHSA-jackson.json', 'GHSA-slf4j.json']);
});

test('every service\'s libraries against OSV, matched here: the lockfile\'s versions, the pom\'s, and what has none said', async () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-vulns-')), shop = join(root, 'shop');
  mkdirSync(join(shop, 'web'), { recursive: true }); mkdirSync(join(shop, 'tool'), { recursive: true });
  writeFileSync(join(shop, 'web', 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/lodash': { version: '4.17.20' }, 'node_modules/express': { version: '5.0.0' }, 'node_modules/express/node_modules/minimist': { version: '1.2.5' }, 'node_modules/express/node_modules/lodash': { version: '4.17.10' } } }));
  const nodes = new Map<string, object>([
    ['svc:web', { id: 'svc:web', type: 'service', repo: 'shop', attrs: { dir: 'web' } }], ['svc:tool', { id: 'svc:tool', type: 'service', repo: 'shop', attrs: { dir: 'tool' } }],
    ['svc:api', { id: 'svc:api', type: 'service', repo: 'shop', attrs: { dir: 'api' } }], ['svc:bare', { id: 'svc:bare', type: 'service', repo: 'shop', attrs: { dir: 'bare' } }],
    ['dep:npm:lodash', { id: 'dep:npm:lodash', name: 'lodash', kind: 'npm', attrs: { version: '^4.17.0' } }], ['dep:npm:express', { id: 'dep:npm:express', name: 'express', kind: 'npm', attrs: { version: '^5.0.0' } }],
    ['dep:npm:left-pad', { id: 'dep:npm:left-pad', name: 'left-pad', kind: 'npm', attrs: { version: '1.3.0' } }], ['dep:npm:chalk', { id: 'dep:npm:chalk', name: 'chalk', kind: 'npm', attrs: { version: '^5' } }],
    ['dep:maven:com.fasterxml.jackson.core:jackson-databind', { id: 'dep:maven:com.fasterxml.jackson.core:jackson-databind', name: 'com.fasterxml.jackson.core:jackson-databind', kind: 'maven', attrs: { version: '2.13.4' } }],
    ['dep:maven:org.slf4j:slf4j-api', { id: 'dep:maven:org.slf4j:slf4j-api', name: 'org.slf4j:slf4j-api', kind: 'maven', attrs: { version: '2.0.9' } }],
    ['dep:maven:org.acme:internal', { id: 'dep:maven:org.acme:internal', name: 'org.acme:internal', kind: 'maven', attrs: { version: '${acme.version}' } }],
  ]);
  const deps: Record<string, string[]> = { 'svc:web': ['dep:npm:lodash', 'dep:npm:express'], 'svc:tool': ['dep:npm:left-pad', 'dep:npm:chalk'], 'svc:api': ['dep:maven:com.fasterxml.jackson.core:jackson-databind', 'dep:maven:org.slf4j:slf4j-api', 'dep:maven:org.acme:internal'], 'svc:bare': [] };
  const g = { nodes, ofType: () => [...nodes.values()].filter((n) => (n as { type?: string }).type === 'service'), outOf: (id: string) => (deps[id] ?? []).map((o) => ({ s: id, p: 'depends-on', o })) } as unknown as Graph;
  const ws = { root: join(root, 'ws'), checkouts: { shop } } as unknown as Workspace;
  const fetched: string[] = [];
  const get = async (url: string, to: string) => { fetched.push(url.split('/').at(-2)!); writeFileSync(to, url.includes('/npm/') ? NPM : MAVEN); };
  const opts = { dir: join(root, 'osv'), get };

  const a = await auditWorkspace(ws, g, opts);
  const vulns = (svc: string) => a.services[svc].packages.map((p) => `${p.name}@${p.version}${p.direct ? '' : ' (transitive)'}: ${p.vulns.map((v) => `${v.id} ${v.severity}${v.fixed ? ` → ${v.fixed}` : ''}`).join(', ')}`);
  assert.deepEqual(vulns('svc:web'), ['lodash@4.17.20: GHSA-lodash HIGH → 4.17.21', 'minimist@1.2.5 (transitive): GHSA-minimist CRITICAL → 1.2.6', 'lodash@4.17.10 (transitive): GHSA-lodash HIGH → 4.17.21'], 'the lockfile\'s versions, a dependency\'s dependency too (its own copy of a direct one is its, not the app\'s); a withdrawn entry says nothing');
  assert.deepEqual(vulns('svc:api'), ['com.fasterxml.jackson.core:jackson-databind@2.13.4: GHSA-jackson MEDIUM → 2.13.4.2'], 'slf4j 2.0.9 is past what its entry affects');
  assert.deepEqual(vulns('svc:tool'), ['left-pad@1.3.0: MAL-2026-1 MALICIOUS'], 'with no lockfile, an exact version is checked');
  assert.deepEqual([a.services['svc:tool'].unresolved, a.services['svc:api'].unresolved], [['dep:npm:chalk'], ['dep:maven:org.acme:internal']], 'a range with no lockfile, or a property, is said, not guessed');
  assert.deepEqual([a.services['svc:web'].checked, a.services['svc:api'].checked], [4, 2]);
  assert.ok(!a.services['svc:bare'], 'a service with no libraries is not audited');
  assert.deepEqual(Object.keys(a.db).sort(), ['Maven', 'npm']);
  assert.deepEqual(lastAudit(ws), a, 'the last audit is kept for the pages and the agent');
  await auditWorkspace(ws, g, opts);
  assert.deepEqual(fetched.sort(), ['Maven', 'npm'], 'a database less than a day old is not fetched again');
  await auditWorkspace(ws, g, { ...opts, now: Date.now() + 2 * 24 * 3600_000 });
  assert.equal(fetched.length, 4, 'a day later it is');
});

test('a lockfile of any of the three tools gives the versions it resolved, from the service\'s folder up to its checkout', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-locks-'));
  for (const [d, f, text] of [
    ['pnpm', 'pnpm-lock.yaml', "lockfileVersion: '9.0'\nimporters:\n  app:\n    dependencies:\n      lodash:\n        specifier: ^4.17.0\n        version: 4.17.21\npackages:\n  lodash@4.17.21:\n    resolution: {}\n  lodash@4.17.10:\n    resolution: {}\n  '@babel/core@7.24.0':\n    resolution: {}\n  react-dom@18.2.0(react@18.2.0):\n    resolution: {}\n"],
    ['yarn', 'yarn.lock', '# yarn lockfile v1\n\n"@babel/core@^7.0.0", "@babel/core@^7.1.0":\n  version "7.24.0"\n  resolved "x"\n\nlodash@^4.17.15:\n  version "4.17.21"\n'],
    ['old', 'package-lock.json', JSON.stringify({ lockfileVersion: 1, dependencies: { lodash: { version: '4.17.15' } } })],
    ['pnpm9', 'pnpm-lock.yaml', "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      next:\n        specifier: ^15\n        version: 15.0.0(react@19.0.0)\n      react:\n        specifier: ^19\n        version: 19.0.0\n    devDependencies:\n      eslint:\n        specifier: ^9\n        version: 9.0.0\npackages:\n  next@15.0.0:\n    peerDependencies:\n      react: ^19\n  react@19.0.0: {}\n  undici@7.0.0: {}\n  eslint@9.0.0: {}\n  brace-expansion@2.0.0: {}\nsnapshots:\n  next@15.0.0(react@19.0.0):\n    dependencies:\n      react: 19.0.0\n      undici: 7.0.0\n  react@19.0.0: {}\n  undici@7.0.0: {}\n  eslint@9.0.0:\n    dependencies:\n      brace-expansion: 2.0.0\n      undici: 7.0.0\n  brace-expansion@2.0.0: {}\n"],
    ['v3', 'package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: {
      '': { dependencies: { next: '15' }, devDependencies: { vitest: '3' } },
      'node_modules/next': { version: '15.0.0', dependencies: { postcss: '8.4.31', nanoid: '3' } },
      'node_modules/next/node_modules/postcss': { version: '8.4.31', dependencies: { nanoid: '3' } },
      'node_modules/nanoid': { version: '3.3.7' },
      'node_modules/vitest': { version: '3.0.0', dev: true, dependencies: { vite: '6' } },
      'node_modules/vite': { version: '6.0.0', dev: true, dependencies: { nanoid: '3' } },
    } })],
  ]) { mkdirSync(join(root, d, 'app'), { recursive: true }); writeFileSync(join(root, d, f), text); }
  assert.deepEqual(lockPackages(join(root, 'pnpm', 'app'), root), [{ name: 'lodash', version: '4.17.21' }, { name: 'lodash', version: '4.17.10', nested: true }, { name: '@babel/core', version: '7.24.0' }, { name: 'react-dom', version: '18.2.0' }], 'another copy than the one its importer resolves is nested');
  assert.deepEqual(lockPackages(join(root, 'yarn', 'app'), root), [{ name: '@babel/core', version: '7.24.0' }, { name: 'lodash', version: '4.17.21' }]);
  assert.deepEqual(lockPackages(join(root, 'old', 'app'), root), [{ name: 'lodash', version: '4.17.15' }]);
  assert.deepEqual(lockPackages(join(root, 'v3', 'app'), root), [
    { name: 'next', version: '15.0.0' }, { name: 'postcss', version: '8.4.31', nested: true, via: ['next'] }, { name: 'nanoid', version: '3.3.7', via: ['next', 'vitest'] },
    { name: 'vitest', version: '3.0.0', dev: true }, { name: 'vite', version: '6.0.0', dev: true, via: ['vitest'] },
  ], 'what each declared library brings, found where Node finds it');
  assert.deepEqual(lockPackages(join(root, 'pnpm9', 'app'), root), [{ name: 'next', version: '15.0.0' }, { name: 'react', version: '19.0.0' }, { name: 'undici', version: '7.0.0', via: ['next', 'eslint'] }, { name: 'eslint', version: '9.0.0', dev: true }, { name: 'brace-expansion', version: '2.0.0', dev: true, via: ['eslint'] }],
    'pnpm\'s by its snapshots; a peer is the project\'s own, not brought; what only devDependencies bring is dev, what a dependency brings too is not');
  assert.equal(lockPackages(join(root, 'pnpm', 'app'), join(root, 'pnpm', 'app')), null, 'never above the checkout');
});

test('every ecosystem is audited by its own lockfile, names and versions as its registry compares them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-vulns-langs-')), shop = join(root, 'shop');
  const files: Record<string, string> = {
    'py/poetry.lock': '[[package]]\nname = "Django"\nversion = "4.2.0"\ndescription = "x"\n\n[[package]]\nname = "sqlparse"\nversion = "0.4.3"\n',
    'go/go.mod': 'module acme/go\n\nrequire github.com/gin-gonic/gin v1.9.0\n\nrequire (\n\tgolang.org/x/net v0.17.0 // indirect\n)\n',
    'net/packages.lock.json': JSON.stringify({ version: 1, dependencies: { 'net8.0': { 'Newtonsoft.Json': { type: 'Direct', resolved: '12.0.3' } } } }),
    'rb/Gemfile.lock': 'GEM\n  remote: https://rubygems.org/\n  specs:\n    nokogiri (1.13.0-arm64-darwin)\n      racc (~> 1.4)\n    rack (2.2.3)\n\nPLATFORMS\n  arm64-darwin\n',
    'php/composer.lock': JSON.stringify({ packages: [{ name: 'guzzlehttp/guzzle', version: 'v7.4.0' }] }),
    'rs/Cargo.lock': '# auto\n[[package]]\nname = "tokio"\nversion = "1.18.0"\nsource = "x"\n',
  };
  for (const [f, t] of Object.entries(files)) { mkdirSync(join(shop, f, '..'), { recursive: true }); writeFileSync(join(shop, f), t); }
  const svc = (id: string, dir: string, deps: Array<[string, string, string]>) => [[id, { id, type: 'service', repo: 'shop', attrs: { dir } }], ...deps.map(([kind, name, version]) => [`dep:${kind}:${name}`, { id: `dep:${kind}:${name}`, name, kind, attrs: { version } }])] as Array<[string, object]>;
  const plan: Record<string, Array<[string, string, string]>> = {
    'svc:py': [['pypi', 'django', '^4.2']], 'svc:go': [['go', 'github.com/gin-gonic/gin', 'v1.9.0']], 'svc:net': [['nuget', 'Newtonsoft.Json', '12.0.3']],
    'svc:rb': [['rubygems', 'nokogiri', '~> 1.13']], 'svc:php': [['packagist', 'guzzlehttp/guzzle', '^7.4']], 'svc:rs': [['cargo', 'tokio', '1.18']],
  };
  const nodes = new Map<string, object>(Object.entries(plan).flatMap(([id, d]) => svc(id, id.slice(4), d)));
  const g = { nodes, ofType: () => [...nodes.values()].filter((n) => (n as { type?: string }).type === 'service'), outOf: (id: string) => (plan[id] ?? []).map(([k, n]) => ({ s: id, p: 'depends-on', o: `dep:${k}:${n}` })) } as unknown as Graph;
  const db: Record<string, Buffer> = {
    PyPI: zip({ 'a.json': entry('PYSEC-django', 'PyPI', 'django', [{ introduced: '4.2' }, { fixed: '4.2.1' }]), 'b.json': entry('GHSA-sqlparse', 'PyPI', 'SQLParse', [{ introduced: '0' }, { fixed: '0.4.4' }]) }),
    Go: zip({ 'a.json': entry('GO-gin', 'Go', 'github.com/gin-gonic/gin', [{ introduced: '0' }, { fixed: '1.9.1' }]), 'b.json': entry('GO-net', 'Go', 'golang.org/x/net', [{ introduced: '0' }, { fixed: '0.17.0' }]) }),
    NuGet: zip({ 'a.json': entry('GHSA-json', 'NuGet', 'newtonsoft.json', [{ introduced: '0' }, { fixed: '13.0.1' }], { database_specific: { severity: 'HIGH' } }) }),
    RubyGems: zip({ 'a.json': entry('GHSA-noko', 'RubyGems', 'nokogiri', [{ introduced: '0' }, { fixed: '1.13.2' }]), 'b.json': entry('GHSA-rack', 'RubyGems', 'rack', [{ introduced: '2.2.0' }, { fixed: '2.2.3.1' }]) }),
    Packagist: zip({ 'a.json': entry('GHSA-guzzle', 'Packagist', 'guzzlehttp/guzzle', [{ introduced: '7.0.0' }, { fixed: '7.4.5' }]) }),
    'crates.io': zip({ 'a.json': entry('RUSTSEC-tokio', 'crates.io', 'tokio', [{ introduced: '0.0.0-0' }, { fixed: '1.18.4' }]) }),
  };
  const a = await auditWorkspace({ root: join(root, 'ws'), checkouts: { shop } } as unknown as Workspace, g, { dir: join(root, 'osv'), get: async (url, to) => writeFileSync(to, db[decodeURIComponent(url.split('/').at(-2)!)]) });
  const found = (svc: string) => a.services[svc].packages.map((p) => `${p.name}@${p.version}${p.direct ? '' : '*'} ${p.vulns.map((v) => v.id).join(',')}`);
  assert.deepEqual(found('svc:py'), ['django@4.2.0 PYSEC-django', 'sqlparse@0.4.3* GHSA-sqlparse'], 'PyPI compares names without case; a dependency of a dependency from poetry.lock');
  assert.deepEqual(found('svc:go'), ['github.com/gin-gonic/gin@v1.9.0 GO-gin'], 'Go\'s v is not part of the version; golang.org/x/net 0.17.0 is already fixed');
  assert.deepEqual(found('svc:net'), ['newtonsoft.json@12.0.3 GHSA-json'], 'NuGet compares names without case');
  assert.deepEqual(found('svc:rb'), ['nokogiri@1.13.0 GHSA-noko', 'rack@2.2.3* GHSA-rack'], 'a gem\'s platform is not its version');
  assert.deepEqual(found('svc:php'), ['guzzlehttp/guzzle@v7.4.0 GHSA-guzzle']);
  assert.deepEqual(found('svc:rs'), ['tokio@1.18.0 RUSTSEC-tokio']);
  assert.deepEqual(Object.keys(a.db).sort(), ['Go', 'NuGet', 'Packagist', 'PyPI', 'RubyGems', 'crates.io']);
});

test('a JVM build\'s tree reads as Maven\'s dependency:tree or :list writes it and as Gradle prints it, each library once at the version it took, and the declared one that brings it', () => {
  assert.deepEqual(jvmTree([
    'org.acme:shop:jar:1.0-SNAPSHOT', '+- org.acme:common:jar:1.0-SNAPSHOT:compile', '|  \\- com.google.guava:guava:jar:32.0.0-jre:compile', '\\- org.acme:opt:jar:2.1:runtime (optional)',
    '', 'The following files have been resolved:', '   org.yaml:snakeyaml:jar:1.33:compile -- module org.yaml.snakeyaml', '   io.netty:netty-transport-native-epoll:jar:linux-x86_64:4.1.100.Final:runtime', '   none',
    '+--- com.fasterxml.jackson.core:jackson-databind:2.13.0 -> 2.13.4', '|    \\--- org.yaml:snakeyaml:1.33 (*)', '+--- org.acme:pinned:{strictly 1.0} -> 1.0', '+--- org.acme:constraint:2.0 (c)',
    '+--- org.acme:absent:3.0 (n)', '\\--- project :common', '     \\--- org.acme:managed -> 4.1',
  ].join('\n')), [
    { name: 'org.acme:common', version: '1.0-SNAPSHOT' }, { name: 'com.google.guava:guava', version: '32.0.0-jre', via: ['org.acme:common'] }, { name: 'org.acme:opt', version: '2.1' },
    // :list says no parent; Gradle's tree, the library above it
    { name: 'org.yaml:snakeyaml', version: '1.33', via: ['com.fasterxml.jackson.core:jackson-databind'] }, { name: 'io.netty:netty-transport-native-epoll', version: '4.1.100.Final' }, { name: 'com.fasterxml.jackson.core:jackson-databind', version: '2.13.4' },
    { name: 'org.acme:pinned', version: '1.0' }, { name: 'org.acme:managed', version: '4.1', via: ['project :common'] },
  ]);
});

test('Gradle resolves every configuration of the java plugin (what it runs with, compiles with and tests with); Android\'s release variant, Kotlin Multiplatform\'s jvm target', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-tree-plan-'));
  const builds: Record<string, [string, string]> = { plain: ['build.gradle', 'plugins { id "java" }'], droid: ['build.gradle.kts', 'plugins { alias(libs.plugins.android.application) }'], lib: ['build.gradle', "apply plugin: 'com.android.library'"], kmp: ['build.gradle.kts', 'plugins { kotlin("multiplatform") }'] };
  for (const [d, [f, t]] of Object.entries(builds)) { mkdirSync(join(root, d)); writeFileSync(join(root, d, f), t); }
  assert.deepEqual(Object.keys(builds).map((d) => treePlan('shop', root, join(root, d), 'to')!.steps[0].args.at(-1)), ['dependencies', 'releaseRuntimeClasspath', 'releaseRuntimeClasspath', 'jvmRuntimeClasspath']);
});

test('Maven\'s and Gradle\'s whole tree, resolved on demand by their own tool into Laru\'s state, audits what their libraries bring while it is newer than the build', async () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-vulns-tree-')), shop = join(root, 'shop');
  const files: Record<string, string> = {
    'api/pom.xml': '<project/>',
    // the project's own wrapper: what Maven's dependency:tree writes, where Laru asks it to
    'api/mvnw': 'for a in "$@"; do case "$a" in -DoutputFile=*) out="${a#-DoutputFile=}";; esac; done\ncase " $* " in *" dependency:tree "*) ;; *) exit 9;; esac\nprintf "com.shop:api:jar:1.0\\n+- com.fasterxml.jackson.core:jackson-databind:jar:2.13.4:compile\\n|  +- org.yaml:snakeyaml:jar:1.33:runtime\\n" > "$out"\n',
    // a module of a reactor whose sibling is not installed: only the reactor root resolves it, with that sibling's own libraries
    'multi/pom.xml': '<project><modules><!-- <module>old</module> --><module>common</module><module>./web/</module></modules></project>', 'multi/common/pom.xml': '<project/>', 'multi/web/pom.xml': '<project/>',
    'multi/mvnw': 'for a in "$@"; do case "$a" in -DoutputFile=*) out="${a#-DoutputFile=}";; esac; done\ncase " $* " in *"/multi/pom.xml -pl web -am dependency:tree "*) ;; *) echo "[ERROR] Could not find artifact com.shop:common:jar:1.0"; exit 1;; esac\nprintf "com.shop:web:jar:1.0\\n+- com.shop:common:jar:1.0:compile\\n|  +- org.yaml:snakeyaml:jar:1.33:compile\\n" > "$out"\n',
    'gradle/libs.versions.toml': '[versions]\njackson = "2.13.0"\n',
    'app/build.gradle': 'dependencies {\n  implementation "com.fasterxml.jackson.core:jackson-databind:2.13.0"\n  testImplementation "org.slf4j:slf4j-api:1.7.30"\n}\n',
    'app/gradlew': 'echo "runtimeClasspath - Runtime classpath of source set \'main\'."\necho "+--- com.fasterxml.jackson.core:jackson-databind:2.13.0 -> 2.13.4"\necho "|    \\\\--- org.yaml:snakeyaml:1.33"\necho "\\\\--- project :common"\n',
    'broken/pom.xml': '<project/>',
    'broken/mvnw': 'echo "[INFO] Scanning"\necho "[ERROR] Failed to execute goal on project broken: Could not resolve dependencies"\necho "[ERROR] -> [Help 1]"\nexit 1\n',
  };
  for (const [f, t] of Object.entries(files)) { mkdirSync(join(shop, f, '..'), { recursive: true }); writeFileSync(join(shop, f), t); }
  const jackson = 'com.fasterxml.jackson.core:jackson-databind', slf4j = 'org.slf4j:slf4j-api';
  const plan: Record<string, Array<[string, string, string?]>> = { 'svc:api': [[jackson, '${jackson.version}']], 'svc:app': [[jackson, '2.13.0'], [slf4j, '1.7.30', 'test']], 'svc:broken': [[jackson, '2.13.4']], 'svc:multi/web': [['com.shop:common', '1.0']] };
  const nodes = new Map<string, object>(Object.entries(plan).flatMap(([id, d]) => [[id, { id, type: 'service', repo: 'shop', attrs: { dir: id.slice(4) } }], ...d.map(([name, version, scope]) => [`dep:maven:${name}@${id}`, { id: `dep:maven:${name}`, name, kind: 'maven', attrs: { version, scope } }])] as Array<[string, object]>));
  const g = { nodes, ofType: () => [...nodes.values()].filter((n) => (n as { type?: string }).type === 'service'), outOf: (id: string) => (plan[id] ?? []).map(([n]) => ({ s: id, p: 'depends-on', o: `dep:maven:${n}@${id}` })) } as unknown as Graph;
  const ws = { root: join(root, 'ws'), checkouts: { shop } } as unknown as Workspace;
  const db = zip({
    'GHSA-jackson.json': entry('GHSA-jackson', 'Maven', jackson, [{ introduced: '2.13.0' }, { fixed: '2.13.4.2' }]),
    'GHSA-yaml.json': entry('GHSA-yaml', 'Maven', 'org.yaml:snakeyaml', [{ introduced: '0' }, { fixed: '2.0' }]),
    'GHSA-slf4j.json': entry('GHSA-slf4j', 'Maven', slf4j, [{ introduced: '1.0' }, { last_affected: '1.7.36' }]),
  });
  const opts = { dir: join(root, 'osv'), get: async (_url: string, to: string) => writeFileSync(to, db) };
  const found = (a: Awaited<ReturnType<typeof auditWorkspace>>, svc: string) => a.services[svc].packages.map((p) => `${p.name}@${p.version}${p.direct ? '' : '*'}`).sort();

  const before = await auditWorkspace(ws, g, opts);
  assert.deepEqual([found(before, 'svc:api'), before.services['svc:api'].unresolved], [[], [`dep:maven:${jackson}`]], 'unresolved, nothing transitive: the pom alone does not say it');
  assert.deepEqual(found(before, 'svc:app'), [`${jackson}@2.13.0`, `${slf4j}@1.7.30`]);

  const a = await auditWorkspace(ws, g, { ...opts, resolve: true });
  assert.deepEqual([found(a, 'svc:api'), a.services['svc:api'].unresolved], [[`${jackson}@2.13.4`, 'org.yaml:snakeyaml@1.33*'], []], 'the tree says the version its property gave and what it brings');
  assert.deepEqual(found(a, 'svc:app'), [`${jackson}@2.13.4`, `${slf4j}@1.7.30`, 'org.yaml:snakeyaml@1.33*'], 'Gradle\'s version is the one it took; what only its tests use, outside its runtime classpath, as its build writes it');
  assert.deepEqual([found(a, 'svc:multi/web'), a.services['svc:multi/web'].treeFailed], [['org.yaml:snakeyaml@1.33*'], undefined], 'what its sibling module brings, from the reactor root');
  assert.ok(a.services['svc:api'].tree && a.services['svc:app'].tree);
  assert.deepEqual(a.services['svc:broken'].treeFailed, { tool: 'maven', code: 1, said: '[ERROR] Failed to execute goal on project broken: Could not resolve dependencies' });
  assert.deepEqual(found(a, 'svc:broken'), [`${jackson}@2.13.4`], 'a tree that could not be resolved leaves the build\'s own versions');
  assert.match(auditLines(a).find((l) => l.startsWith('svc:broken'))!, /its Maven could not resolve its tree \(exit 1: \[ERROR\] Failed to execute goal/);
  assert.match(auditLines(a).find((l) => l.startsWith('svc:api'))!, /versions from the tree its build resolved/);
  assert.ok(existsSync(treeFile(ws, 'shop', 'api')) && !existsSync(treeFile(ws, 'shop', 'broken')), 'the trees live in Laru\'s state');
  assert.deepEqual(readdirSync(join(shop, 'api')).sort(), ['mvnw', 'pom.xml'], 'nothing is written in the project');

  // a pom changed after its tree: the tree no longer says it, until it is resolved again
  const later = new Date(Date.now() + 60_000);
  utimesSync(join(shop, 'api', 'pom.xml'), later, later);
  const after = await auditWorkspace(ws, g, opts);
  assert.deepEqual([found(after, 'svc:api'), after.services['svc:api'].unresolved, after.services['svc:api'].tree], [[], [`dep:maven:${jackson}`], undefined]);
  assert.equal(found(after, 'svc:app').length, 3, 'the other tree is still newer than its build');
  // nor once Gradle's version catalog changes after it
  utimesSync(join(shop, 'gradle', 'libs.versions.toml'), later, later);
  assert.equal((await auditWorkspace(ws, g, opts)).services['svc:app'].tree, undefined);
});

/** A map of services that declare Maven libraries, as the audit reads it: each its folder in `shop`, each library with what its build says. */
function jvmMap(plan: Record<string, Array<[string, Record<string, string>]>>): Graph {
  const nodes = new Map<string, object>(Object.entries(plan).flatMap(([id, d]) => [[id, { id, type: 'service', repo: 'shop', attrs: { dir: id.slice(4) } }], ...d.map(([name, attrs]) => [`dep:maven:${name}@${id}`, { id: `dep:maven:${name}`, name, kind: 'maven', attrs }])] as Array<[string, object]>));
  return { nodes, ofType: () => [...nodes.values()].filter((n) => (n as { type?: string }).type === 'service'), outOf: (id: string) => (plan[id] ?? []).map(([n]) => ({ s: id, p: 'depends-on', o: `dep:maven:${n}@${id}` })) } as unknown as Graph;
}

test('a build that lets Spring Boot\'s BOM set its versions has its tree resolved by the audit itself, once while it holds: each library with the version it took and where from, and what brings each vulnerable one', async () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-vulns-boot-')), shop = join(root, 'shop');
  // what Gradle prints for every configuration of a Spring Boot build: Lombok only in its annotation processor's
  const tree = [
    "annotationProcessor - Annotation processors and their dependencies for source set 'main'.", '\\--- org.projectlombok:lombok -> 1.18.36', '',
    "runtimeClasspath - Runtime classpath of source set 'main'.", '+--- org.springframework.boot:spring-boot-starter-thymeleaf -> 3.4.1', '|    \\--- org.thymeleaf:thymeleaf-spring6:3.1.3.RELEASE',
    '|         \\--- org.thymeleaf:thymeleaf:3.1.3.RELEASE', '\\--- org.springframework.boot:spring-boot-starter-web -> 3.4.1', '     \\--- org.apache.tomcat.embed:tomcat-embed-core:10.1.34',
  ];
  const files: Record<string, string> = {
    'boot/build.gradle': "plugins { id 'org.springframework.boot' version '3.4.1'; id 'io.spring.dependency-management' version '1.1.7' }\n",
    'boot/gradlew': `case " $* " in *" dependencies "*) ;; *) exit 9;; esac\ncase " $* " in *" --configuration "*) exit 8;; esac\ncat <<'TREE'\n${tree.join('\n')}\nTREE\n`,
    // a Maven build whose tree cannot be resolved: Boot's own libraries still take the Boot its parent names
    'mvn/pom.xml': '<project/>', 'mvn/mvnw': 'echo "[ERROR] Non-resolvable parent POM"\nexit 1\n',
    // and one whose Maven writes its dependency:tree where Laru asks it to
    'mvnok/pom.xml': '<project/>',
    'mvnok/mvnw': 'for a in "$@"; do case "$a" in -DoutputFile=*) out="${a#-DoutputFile=}";; esac; done\nprintf "com.shop:mvnok:jar:1.0\\n\\\\- org.springframework.boot:spring-boot-starter-web:jar:3.4.1:compile\\n   \\\\- org.apache.tomcat.embed:tomcat-embed-core:jar:10.1.34:compile\\n" > "$out"\n',
  };
  for (const [f, t] of Object.entries(files)) { mkdirSync(join(shop, f, '..'), { recursive: true }); writeFileSync(join(shop, f), t); }
  const boot = { managedBy: 'spring-boot-dependencies 3.4.1' }, parent = { managedBy: 'spring-boot-starter-parent 3.4.1' };
  const g = jvmMap({
    'svc:boot': [['org.springframework.boot:spring-boot-starter-thymeleaf', boot], ['org.springframework.boot:spring-boot-starter-web', boot], ['org.projectlombok:lombok', { ...boot, scope: 'provided' }]],
    'svc:mvn': [['org.springframework.boot:spring-boot-starter-web', parent], ['com.acme:managed', parent]],
    'svc:mvnok': [['org.springframework.boot:spring-boot-starter-web', parent]],
  });
  const ws = { root: join(root, 'ws'), checkouts: { shop } } as unknown as Workspace;
  const db = zip({
    'GHSA-thymeleaf.json': entry('GHSA-thymeleaf', 'Maven', 'org.thymeleaf:thymeleaf', [{ introduced: '0' }, { fixed: '3.1.4.RELEASE' }], { database_specific: { severity: 'CRITICAL' } }),
    'GHSA-tomcat.json': entry('GHSA-tomcat', 'Maven', 'org.apache.tomcat.embed:tomcat-embed-core', [{ introduced: '10.1.0' }, { fixed: '10.1.35' }], { database_specific: { severity: 'HIGH' } }),
  });
  const steps: string[] = [], lines: string[] = [];
  const opts = { dir: join(root, 'osv'), get: async (_url: string, to: string) => writeFileSync(to, db), resolve: 'needed' as const, step: (p: { key: string }, done?: number, total?: number) => steps.push(`${JSON.stringify(p)}${total ? ` ${done}/${total}` : ''}`), line: (l: string) => lines.push(l) };

  const a = await auditWorkspace(ws, g, opts);
  assert.deepEqual(a.services['svc:boot'].versions, {
    'dep:maven:org.springframework.boot:spring-boot-starter-thymeleaf': { version: '3.4.1', from: 'tree' }, 'dep:maven:org.springframework.boot:spring-boot-starter-web': { version: '3.4.1', from: 'tree' },
    'dep:maven:org.projectlombok:lombok': { version: '1.18.36', from: 'tree' },
  }, 'every library its build declares, Lombok too: every configuration of the java plugin');
  assert.deepEqual(a.services['svc:boot'].unresolved, []);
  assert.deepEqual(a.services['svc:boot'].packages.map((p) => [p.name, p.version, p.direct, p.via]), [
    ['org.thymeleaf:thymeleaf', '3.1.3.RELEASE', false, ['org.springframework.boot:spring-boot-starter-thymeleaf']],
    ['org.apache.tomcat.embed:tomcat-embed-core', '10.1.34', false, ['org.springframework.boot:spring-boot-starter-web']],
  ], 'each vulnerable library its starters bring, with the starter that brings it');
  assert.deepEqual([a.services['svc:mvn'].versions, a.services['svc:mvn'].unresolved, a.services['svc:mvn'].treeFailed?.said], [
    { 'dep:maven:org.springframework.boot:spring-boot-starter-web': { version: '3.4.1', from: 'spring-boot' } }, ['dep:maven:com.acme:managed'], '[ERROR] Non-resolvable parent POM',
  ], 'its tree failed: Boot\'s starter takes the Boot of its parent, another library its parent sets stays unknown and says why');
  assert.deepEqual([a.services['svc:mvnok'].versions, a.services['svc:mvnok'].packages.map((p) => [p.name, p.via])], [
    { 'dep:maven:org.springframework.boot:spring-boot-starter-web': { version: '3.4.1', from: 'tree' } }, [['org.apache.tomcat.embed:tomcat-embed-core', ['org.springframework.boot:spring-boot-starter-web']]],
  ], 'Maven\'s tree says the same');
  assert.ok(steps.includes(JSON.stringify({ key: 'tree', service: 'svc:boot', tool: 'gradle' })) && steps.includes(JSON.stringify({ key: 'download', what: 'Maven' })), 'it says each phase as it goes');
  assert.ok(steps.some((s) => s.startsWith(JSON.stringify({ key: 'match', what: 'Maven', libraries: 6 }))), `it says how many libraries it matches: ${steps.join(' | ')}`);
  assert.ok(lines.includes('|         \\--- org.thymeleaf:thymeleaf:3.1.3.RELEASE') && lines.includes('[ERROR] Non-resolvable parent POM'), 'and the lines its tools print');
  assert.match(auditLines(a).find((l) => l.startsWith('- org.thymeleaf'))!, /\(transitive, through org\.springframework\.boot:spring-boot-starter-thymeleaf\)/);
  assert.match(auditLines(a).find((l) => l.startsWith('svc:mvn'))!, /1 with no version written here \(com\.acme:managed\): laru deps audit --resolve reads them from its build/);

  // its tree still newer than its build: not resolved again; the one that failed is tried again
  steps.length = 0;
  const again = await auditWorkspace(ws, g, opts);
  assert.deepEqual([steps.filter((s) => s.includes('"tree"')), again.services['svc:boot'].versions?.['dep:maven:org.projectlombok:lombok']], [[JSON.stringify({ key: 'tree', service: 'svc:mvn', tool: 'maven' })], { version: '1.18.36', from: 'tree' }]);
});
