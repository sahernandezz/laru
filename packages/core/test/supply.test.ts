/** The supply chain, on files written here: licences against a policy, POMs and their parents, lockfiles' integrity, names close to well-known ones. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { auditSupply, computeFindings, DEFAULT_DENY, Graph, initWorkspace, licenseBreaks, lockIntegrity, pomLicense, readSupply, saveSupply, securityContext, securityText, spdx, supplyLines, typosquatOf } from '../src/index.ts';

test('a licence as SPDX names it, and whether a policy refuses it: every alternative of an OR, any part of an AND', () => {
  assert.deepEqual(['The Apache Software License, Version 2.0', 'MIT License', 'GNU Lesser General Public License', 'GNU General Public License, version 2 with the Classpath Exception', 'GNU Affero General Public License v3', 'Eclipse Public License v2.0', 'New BSD License', 'Weird-1.0'].map(spdx),
    ['Apache-2.0', 'MIT', 'LGPL', 'GPL-2.0-with-classpath-exception', 'AGPL-3.0', 'EPL-2.0', 'BSD-3-Clause', 'Weird-1.0']);
  const def = { deny: DEFAULT_DENY, default: true };
  assert.deepEqual(['MIT', 'GPL-3.0', 'MIT OR GPL-3.0', 'MIT AND GPL-3.0', 'LGPL-2.1', 'GPL-2.0-with-classpath-exception', 'AGPL-3.0'].map((l) => licenseBreaks(l, def) ?? '-'), ['-', 'denied', '-', 'denied', '-', '-', 'denied']);
  const allow = { deny: [], allow: ['MIT', 'Apache-2.0'], default: false };
  assert.deepEqual(['MIT', 'EPL-2.0', 'EPL-2.0 OR Apache-2.0'].map((l) => licenseBreaks(l, allow) ?? '-'), ['-', 'not-allowed', '-']);
});

test('a Maven artifact\'s licence from its POM in the local repository, its parent\'s when it says none', () => {
  const m2 = mkdtempSync(join(tmpdir(), 'laru-m2-')), pom = (g: string, a: string, v: string, body: string) => { const d = join(m2, ...g.split('.'), a, v); mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${a}-${v}.pom`), `<project>${body}</project>`); };
  pom('org.acme', 'parent', '1', '<licenses><license><name>The Apache License, Version 2.0</name></license></licenses>');
  pom('org.acme', 'lib', '2', '<parent><groupId>org.acme</groupId><artifactId>parent</artifactId><version>1</version></parent>');
  pom('org.acme', 'dual', '1', '<licenses><license><name>EPL 2.0</name></license><license><name>GPL2 w/ CPE</name></license></licenses>');
  assert.deepEqual([pomLicense(m2, 'org.acme', 'lib', '2'), pomLicense(m2, 'org.acme', 'dual', '1'), pomLicense(m2, 'org.acme', 'none', '1')], ['Apache-2.0', 'EPL-2.0 OR GPL-2.0-with-classpath-exception', undefined]);
});

test('a lockfile\'s integrity: packages with no hash, over plain http, from git or a folder', () => {
  const npm = JSON.stringify({ packages: { '': {}, 'node_modules/a': { version: '1', resolved: 'https://registry.npmjs.org/a', integrity: 'sha512-x' }, 'node_modules/b': { version: '1', resolved: 'http://evil/b.tgz', integrity: 'sha512-y' }, 'node_modules/c': { version: '1', resolved: 'git+https://github.com/x/c.git' }, 'node_modules/d': { version: '1' }, 'node_modules/e': { version: '1', link: true } } });
  assert.deepEqual(lockIntegrity('package-lock.json', npm), { noHash: ['d'], http: ['b'], elsewhere: ['c'] });
  const pnpm = "lockfileVersion: '9.0'\npackages:\n  a@1.0.0:\n    resolution: {integrity: sha512-x}\n  b@1.0.0:\n    resolution: {tarball: 'http://evil/b.tgz'}\n  c@1.0.0:\n    resolution: {type: git, repo: 'https://github.com/x/c'}\n  '@s/d@1.0.0':\n    resolution: {}\n";
  assert.deepEqual(lockIntegrity('pnpm-lock.yaml', pnpm), { noHash: ['@s/d'], http: ['b'], elsewhere: ['c'] });
  const yarn = 'a@^1:\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/a"\n  integrity sha512-x\n\n"b@^1":\n  version "1.0.0"\n  resolved "http://evil/b.tgz"\n\nc@^1:\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/c"\n';
  assert.deepEqual(lockIntegrity('yarn.lock', yarn), { noHash: ['c'], http: ['b'], elsewhere: [] });
});

test('a direct dependency one letter from a well-known package; the package itself, a scoped type and another ecosystem are not', () => {
  assert.deepEqual(['lodahs', 'expresss', 'reqeusts', 'lodash', '@types/lodash', 'axois', 'react-routerr-dom', 'my-lib'].map((n) => typosquatOf(n === 'reqeusts' ? 'PyPI' : 'npm', n) ?? '-'), ['lodash', 'express', 'requests', '-', '-', 'axios', 'react-router-dom', '-']);
  assert.equal(typosquatOf('Maven', 'org.x:lodahs'), undefined);
});

test('the whole check: licences of what runs (dev left out), the lockfile, a typosquat, findings and lines', async () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-supply-')), repo = join(root, 'shop');
  mkdirSync(join(repo, 'web', 'node_modules', 'gpl-lib'), { recursive: true });
  mkdirSync(join(repo, 'web', 'node_modules', '.pnpm', '@s+pkg@2.0.0', 'node_modules', '@s', 'pkg'), { recursive: true });
  writeFileSync(join(repo, 'web', 'package.json'), JSON.stringify({ name: 'web', dependencies: { 'gpl-lib': '1', lodahs: '1', '@s/pkg': '2' }, devDependencies: { 'dev-tool': '1' } }));
  writeFileSync(join(repo, 'web', 'node_modules', 'gpl-lib', 'package.json'), JSON.stringify({ license: 'GPL-3.0' }));
  writeFileSync(join(repo, 'web', 'node_modules', '.pnpm', '@s+pkg@2.0.0', 'node_modules', '@s', 'pkg', 'package.json'), JSON.stringify({ license: { type: 'MIT' } }));
  writeFileSync(join(repo, 'web', 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: { 'gpl-lib': '1', lodahs: '1', '@s/pkg': '2' }, devDependencies: { 'dev-tool': '1' } },
    'node_modules/gpl-lib': { version: '1.0.0', integrity: 'sha512-a' }, 'node_modules/lodahs': { version: '1.0.0', license: 'ISC', integrity: 'sha512-b' }, 'node_modules/@s/pkg': { version: '2.0.0', integrity: 'sha512-c' }, 'node_modules/dev-tool': { version: '1.0.0', dev: true, license: 'AGPL-3.0' }, 'node_modules/plain': { version: '1.0.0', resolved: 'http://evil/plain.tgz' } } }));
  mkdirSync(join(repo, 'api'), { recursive: true });
  writeFileSync(join(repo, 'api', 'package.json'), JSON.stringify({ name: 'api' }));
  const ws = { ...initWorkspace(join(root, 'ws'), { app: 'tienda', title: 'Tienda' }), checkouts: { shop: repo } };
  const dep = (n: string) => ({ id: `dep:npm:${n}`, type: 'dependency' as const, name: n, kind: 'npm' });
  const g = new Graph({ version: 1, app: 'tienda', builtAt: '', repos: [], nodes: [
    { id: 'svc:web', type: 'service', name: 'web', repo: 'shop', attrs: { dir: 'web' } }, { id: 'svc:api', type: 'service', name: 'api', repo: 'shop', attrs: { dir: 'api' } },
    dep('gpl-lib'), dep('lodahs'), dep('@s/pkg'), dep('dev-tool'), dep('express'),
  ], facts: ['gpl-lib', 'lodahs', '@s/pkg', 'dev-tool'].map((n) => ({ s: 'svc:web', p: 'depends-on' as const, o: `dep:npm:${n}`, origin: 'extracted' as const })).concat([{ s: 'svc:api', p: 'depends-on', o: 'dep:npm:express', origin: 'extracted' }]) } as never);
  const r = auditSupply(ws, g, { m2: join(root, 'm2'), now: '2026-12-02T10:00:00.000Z' });
  assert.deepEqual([r.packages, r.licensed, r.byLicense], [4, 3, { 'GPL': 1, ISC: 1, MIT: 1 }], 'dev-tool is the tests\' and the build\'s: left out');
  assert.deepEqual(r.issues.map((i) => `${i.severity} ${i.kind} ${i.service} ${i.name ?? i.file ?? ''}`), [
    'error license svc:web gpl-lib', 'warning typosquat svc:web lodahs', 'info license svc:web ', 'error lock svc:web http',
    'warning lock svc:web no-hash', 'warning no-lock svc:api api/package.json',
  ]);
  saveSupply(ws, r);
  assert.equal(readSupply(ws)?.issues.length, 6);
  const k = { pieces: [], byId: new Map(), issues: [] } as never;
  const f = (await computeFindings(ws, null, k)).filter((x) => x.type === 'supply-chain');
  assert.deepEqual(f.map((x) => `${x.severity} ${x.key}`), ['error supply-chain:svc:web:license:gpl-lib', 'warning supply-chain:svc:web:typosquat:lodahs', 'error supply-chain:svc:web:lock:web/package-lock.json:http', 'warning supply-chain:svc:web:lock:web/package-lock.json:no-hash', 'warning supply-chain:svc:api:no-lock:api/package.json']);
  assert.match(f[0].message, /^gpl-lib 1\.0\.0 is under GPL-3\.0, which the default policy refuses$/);
  const lines = supplyLines(r);
  assert.match(lines[0], /4 libraries, 3 with a licence known here \(GPL 1, ISC 1, MIT 1\); policy \(default\) refuses AGPL-3\.0, GPL, SSPL-1\.0$/);
  assert.match(supplyLines(undefined)[0], /not checked yet/);
  assert.match(supplyLines({ ...r, issues: [] }).at(-1)!, /nothing refused/);
  assert.match(securityText(securityContext(k, g, null, f, 'svc:api', { supply: r })), /## Supply chain[\s\S]*no-lock svc:api/);
  // the workspace's own policy
  const strict = auditSupply({ ...ws, policies: { licencias: { permitidas: ['MIT'] } } }, g, { m2: join(root, 'm2') });
  assert.deepEqual(strict.issues.filter((i) => i.kind === 'license' && i.severity !== 'info').map((i) => `${i.severity} ${i.name}`), ['warning gpl-lib', 'warning lodahs']);
});

test('policies.licencias in laru.yaml: lists of licences, read as written; anything else is refused naming the key', async () => {
  const { appendFileSync } = await import('node:fs');
  const { loadWorkspace } = await import('../src/index.ts');
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-lic-')), { app: 'tienda' });
  appendFileSync(join(ws.root, 'laru.yaml'), 'policies:\n  licencias:\n    prohibidas: [GPL-3.0, AGPL-3.0]\n    permitidas: [MIT, Apache-2.0]\n');
  assert.deepEqual(loadWorkspace(ws.root).policies?.licencias, { prohibidas: ['GPL-3.0', 'AGPL-3.0'], permitidas: ['MIT', 'Apache-2.0'] });
  const bad = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-lic-')), { app: 'tienda' });
  appendFileSync(join(bad.root, 'laru.yaml'), 'policies:\n  licencias:\n    prohibidas: GPL\n');
  assert.throws(() => loadWorkspace(bad.root), /policies\.licencias: prohibidas and permitidas: lists of licences/);
});
