/**
 * The known vulnerabilities of the libraries each service runs with, in every ecosystem OSV covers that Laru reads: npm,
 * Maven, PyPI, Go, NuGet, RubyGems, Packagist and crates.io. The database comes to this machine (one zip per ecosystem,
 * from osv-vulnerabilities.storage.googleapis.com) and is matched here: nothing of the workspace leaves it, not even a
 * library's name. A version is the one its lockfile resolved (package-lock, pnpm-lock, yarn.lock, poetry.lock, uv.lock,
 * Pipfile.lock, go.mod, packages.lock.json, Gemfile.lock, composer.lock, Cargo.lock), so what a dependency of a
 * dependency brings counts too; Maven's and Gradle's the one their build says, or, once Laru had their own tool resolve
 * the whole tree (on demand), every one the tree holds.
 */
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { inflateRawSync } from 'node:zlib';
import { parse as parseYaml } from 'yaml';
import { runPlan, treePlan } from './codetests.ts';
import type { JobPhase } from './gaps.ts';
import { declaredOf, type Graph } from './graph.ts';
import { laruHome, stateDir, type Workspace } from './workspace.ts';

export type Ecosystem = 'npm' | 'Maven' | 'PyPI' | 'Go' | 'NuGet' | 'RubyGems' | 'Packagist' | 'crates.io';
/** OSV's name of each ecosystem the map's libraries come from. */
export const OSV_ECOSYSTEM: Record<string, Ecosystem> = { npm: 'npm', maven: 'Maven', pypi: 'PyPI', go: 'Go', nuget: 'NuGet', rubygems: 'RubyGems', packagist: 'Packagist', cargo: 'crates.io' };
export interface Vuln { id: string; summary: string; severity: string; aliases?: string[]; fixed?: string }
/** `via`: of one its build does not declare, the declared libraries that bring it, when its resolved tree says so. */
export interface PackageVulns { ecosystem: Ecosystem; name: string; version: string; direct: boolean; vulns: Vuln[]; via?: string[]; /** the lockfile says only the tests and the build bring it in */ dev?: true }
/**
 * Where the version of a library its build declares came from: written in the build (its own or a property's), its
 * lockfile, the tree its own Maven or Gradle resolved, or the Spring Boot its plugin or parent names (one of Boot's own).
 */
export type VersionFrom = 'written' | 'lock' | 'tree' | 'spring-boot';
/**
 * One service: its vulnerable packages, how many were checked, and the libraries whose version is not known here;
 * `versions`: each library its build declares (by its map id) with the version checked and where it came from;
 * `tree`: when its Maven or Gradle resolved the tree its versions came from; `treeFailed`: how resolving it went wrong.
 */
export interface ServiceAudit { packages: PackageVulns[]; checked: number; unresolved: string[]; versions?: Record<string, { version: string; from: VersionFrom }>; tree?: string; treeFailed?: { tool: 'maven' | 'gradle'; code: number; said?: string } }
export interface Audit { at: string; db: Partial<Record<Ecosystem, string>>; services: Record<string, ServiceAudit> }

/* ------------------------------------------------------------------ zip */

/** The entries of a zip held in memory, deflated or stored, ZIP64 counts included (OSV's npm zip has ~200k entries). */
export function* zipEntries(buf: Buffer): Generator<{ name: string; data: () => Buffer; index: number; count: number }> {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip');
  let count = buf.readUInt16LE(eocd + 10), at = buf.readUInt32LE(eocd + 16);
  const loc = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]), eocd);
  if (loc >= 0 && (count === 0xffff || at === 0xffffffff)) {
    const z = Number(buf.readBigUInt64LE(loc + 8));
    count = Number(buf.readBigUInt64LE(z + 32)); at = Number(buf.readBigUInt64LE(z + 48));
  }
  // ponytail: sizes and offsets in 32 bits, so archives under 4 GB (OSV's largest is a few hundred MB)
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), n = buf.readUInt16LE(at + 28), x = buf.readUInt16LE(at + 30), c = buf.readUInt16LE(at + 32), off = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + n);
    at += 46 + n + x + c;
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    yield { name, data: () => (method === 8 ? inflateRawSync(buf.subarray(start, start + size)) : buf.subarray(start, start + size)), index: i, count };
  }
}

/* ------------------------------------------------------------- versions */

/** npm's order: major.minor.patch, a prerelease before its release, its identifiers numeric or not. */
export function semverCmp(a: string, b: string): number {
  const p = (v: string) => { const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([^+]+))?/.exec(v.trim()); return m ? { n: [m[1], m[2] ?? '0', m[3] ?? '0'].map(Number), pre: m[4]?.split('.') ?? [] } : { n: [0, 0, 0], pre: [v] }; };
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] - y.n[i];
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const s = x.pre[i], t = y.pre[i];
    if (s === undefined || t === undefined) return s === undefined ? -1 : 1;
    if (s !== t) return /^\d+$/.test(s) && /^\d+$/.test(t) ? Number(s) - Number(t) : /^\d+$/.test(s) ? -1 : /^\d+$/.test(t) ? 1 : s < t ? -1 : 1;
  }
  return 0;
}

const QUALIFIER = ['dev', 'alpha', 'beta', 'milestone', 'rc', 'snapshot', '', 'sp', 'post'];
const qualifier = (q: string) => { const k = ({ a: 'alpha', b: 'beta', m: 'milestone', cr: 'rc', c: 'rc', pre: 'alpha', preview: 'alpha', ga: '', final: '', release: '' } as Record<string, string>)[q] ?? q; const i = QUALIFIER.indexOf(k); return i < 0 ? QUALIFIER.length : i; };
/** Maven's order, as its ComparableVersion reads it in the usual cases: numbers as numbers, then its qualifiers; PEP 440's and RubyGems' read the same way (dev, a, b, rc, post; pre). */
// ponytail: the usual cases; an exotic qualifier sorts after a release, by its text
export function mavenCmp(a: string, b: string): number {
  const parts = (v: string) => v.toLowerCase().split(/[.-]|(?<=\d)(?=[a-z])|(?<=[a-z])(?=\d)/).filter(Boolean);
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const s = x[i] ?? '', t = y[i] ?? '', ns = /^\d+$/.test(s), nt = /^\d+$/.test(t);
    if (ns && nt) { if (Number(s) !== Number(t)) return Number(s) - Number(t); continue; }
    if (ns !== nt) return ns ? (t === '' || qualifier(t) < qualifier('') ? 1 : -1) : (s === '' || qualifier(s) < qualifier('') ? -1 : 1);
    if (qualifier(s) !== qualifier(t)) return qualifier(s) - qualifier(t);
    if (s !== t && qualifier(s) === QUALIFIER.length) return s < t ? -1 : 1;
  }
  return 0;
}

interface OsvEvent { introduced?: string; fixed?: string; last_affected?: string; limit?: string }
interface OsvAffected { package?: { ecosystem?: string; name?: string }; ranges?: Array<{ type?: string; events?: OsvEvent[] }>; versions?: string[] }
interface OsvEntry { id: string; summary?: string; details?: string; aliases?: string[]; withdrawn?: string; affected?: OsvAffected[]; database_specific?: { severity?: string } }

/** How an ecosystem orders its versions: semver's, or Maven's way of numbers and qualifiers (PEP 440 and RubyGems read alike). */
const cmpOf = (eco: Ecosystem) => (eco === 'Maven' || eco === 'PyPI' || eco === 'RubyGems' ? mavenCmp : semverCmp);
/** A name as its registry compares it: PyPI's without case nor `_`/`.`, NuGet's without case. */
export const normName = (eco: Ecosystem, n: string) => (eco === 'PyPI' ? n.toLowerCase().replace(/[-_.]+/g, '-') : eco === 'NuGet' ? n.toLowerCase() : n);
/** A version as OSV writes it: Go's and Composer's without their `v`. */
const normVersion = (eco: Ecosystem, v: string) => (eco === 'Go' || eco === 'Packagist' ? v.replace(/^v(?=\d)/, '') : v);

/** Whether one of an entry's affected packages takes this version, and the version that fixes it when one does. */
export function affects(e: OsvEntry, eco: Ecosystem, name: string, raw: string): { fixed?: string } | null {
  const cmp = cmpOf(eco), version = normVersion(eco, raw);
  for (const a of e.affected ?? []) {
    if (a.package?.ecosystem !== eco || normName(eco, a.package?.name ?? '') !== normName(eco, name)) continue;
    if (a.versions?.includes(version)) return { fixed: fixedOf(a, cmp, version) };
    for (const r of a.ranges ?? []) {
      if (r.type === 'GIT') continue;
      const at = (ev: OsvEvent) => ev.introduced ?? ev.fixed ?? ev.last_affected ?? ev.limit ?? '0';
      const evs = [...(r.events ?? [])].sort((x, y) => (at(x) === '0' ? -1 : at(y) === '0' ? 1 : cmp(at(x), at(y))));
      let hit = false;
      for (const ev of evs) {
        if (ev.introduced !== undefined && (ev.introduced === '0' || cmp(version, ev.introduced) >= 0)) hit = true;
        else if (ev.fixed !== undefined && cmp(version, ev.fixed) >= 0) hit = false;
        else if (ev.last_affected !== undefined && cmp(version, ev.last_affected) > 0) hit = false;
        else if (ev.limit !== undefined && cmp(version, ev.limit) >= 0) hit = false;
      }
      if (hit) return { fixed: fixedOf(a, cmp, version) };
    }
  }
  return null;
}
/** The lowest fixed version above this one, of the ranges of an affected package. */
const fixedOf = (a: OsvAffected, cmp: (x: string, y: string) => number, version: string) =>
  (a.ranges ?? []).flatMap((r) => (r.events ?? []).map((e) => e.fixed).filter((f): f is string => !!f && cmp(f, version) > 0)).sort(cmp)[0];

const severityOf = (e: OsvEntry) => (e.id.startsWith('MAL-') ? 'MALICIOUS' : (e.database_specific?.severity ?? 'UNKNOWN').toUpperCase().replace('MODERATE', 'MEDIUM'));

/* ------------------------------------------------------------- lockfiles */

/**
 * What a lockfile resolved; `dev` when the lockfile says only the tests and the build bring it in, `nested` when it is
 * another package's own copy and not the one the project itself installs (Next's postcss 8.4.31 beside the app's 8.5.6).
 */
type Locked = Array<{ name: string; version: string; dev?: true; nested?: true; via?: string[] }>;
const devOnly = (dev: unknown) => (dev === true ? { dev: true as const } : {});

/** Every package a lockfile resolved, with its version: package-lock.json, pnpm-lock.yaml or yarn.lock, the first found. */
// package-lock's `devOptional` is not dev-only: installing without dev still brings it in as an optional dependency
export function lockPackages(dir: string, stop: string): Locked | null {
  for (let d = dir; ; d = dirname(d)) {
    const at = (f: string) => join(d, f);
    try {
      if (existsSync(at('package-lock.json'))) {
        type Pkg = { version?: string; name?: string; dev?: boolean; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
        const l = JSON.parse(readFileSync(at('package-lock.json'), 'utf8')) as { packages?: Record<string, Pkg>; dependencies?: Record<string, { version?: string; dev?: boolean }> };
        if (l.packages) {
          const pk = l.packages, root = pk[''] ?? {};
          // a dependency where Node finds it: its own node_modules, then its parents'
          const at = (from: string, dep: string): string | undefined => {
            for (let p = from; ; p = p.includes('/node_modules/') ? p.slice(0, p.lastIndexOf('/node_modules/')) : '') {
              const k = `${p ? `${p}/` : ''}node_modules/${dep}`;
              if (pk[k]) return k;
              if (!p) return undefined;
            }
          };
          const via = viaOf(Object.keys({ ...root.dependencies, ...root.devDependencies, ...root.optionalDependencies }).map((t) => [t, at('', t)]),
            (k) => Object.keys({ ...pk[k].dependencies, ...pk[k].optionalDependencies }).flatMap((d) => at(k, d) ?? []), (k) => k);
          return Object.entries(l.packages).filter(([k, v]) => k.includes('node_modules/') && v.version).map(([k, v]) => ({ name: v.name ?? k.slice(k.lastIndexOf('node_modules/') + 13), version: v.version!, ...devOnly(v.dev), ...(k.indexOf('node_modules/') !== k.lastIndexOf('node_modules/') ? { nested: true as const } : {}), ...(via.get(k)?.size ? { via: [...via.get(k)!] } : {}) }));
        }
        return Object.entries(l.dependencies ?? {}).filter(([, v]) => v.version).map(([name, v]) => ({ name, version: v.version!, ...devOnly(v.dev) }));
      }
      if (existsSync(at('pnpm-lock.yaml'))) {
        // up to lockfile 6 a package says `dev`; 9 says it only per importer
        type Deps = Record<string, string | { version?: string }>;
        type Node = { dev?: boolean; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string>; peerDependencies?: Record<string, string> } | null;
        const l = parseYaml(readFileSync(at('pnpm-lock.yaml'), 'utf8')) as { packages?: Record<string, Node>; snapshots?: Record<string, Node>; importers?: Record<string, Record<string, Deps>> } & Record<string, Deps>;
        // the versions the project itself resolves, by its importer (at the top up to lockfile 5): another version of one of them is a nested copy
        const own = new Map<string, string>(), raw: Array<[string, string]> = [], importer = l.importers?.[relative(d, dir) || '.'] ?? l.importers?.['.'] ?? l;
        for (const deps of ['dependencies', 'devDependencies', 'optionalDependencies'].map((x) => importer[x])) for (const [n, v] of Object.entries(deps ?? {})) { const ver = typeof v === 'string' ? v : v?.version; if (ver) { own.set(n, ver.replace(/\(.*$/, '')); raw.push([n, ver]); } }
        const NAME = /^\/?((?:@[^/@]+\/)?[^/@]+)[@/]([^(@/]+)/, id = (k: string) => { const m = NAME.exec(k); return m ? `${m[1]}@${m[2]}` : k; };
        // what each depends on: lockfile 9 says it in its snapshots (keyed with their peers), up to 6 in its packages; a
        // peer the project declares is its own (tailwindcss-animate does not bring tailwindcss), one it does not was installed for it
        const graph = l.snapshots ?? l.packages ?? {}, node = (n: string, v: string) => [`${n}@${v}`, `/${n}@${v}`, `/${n}/${v}`].find((k) => graph[k] !== undefined);
        const peer = (k: string, n: string) => own.has(n) && Boolean(l.packages?.[id(k)]?.peerDependencies?.[n] ?? graph[k]?.peerDependencies?.[n]);
        const via = viaOf(raw.map(([n, v]) => [n, node(n, v)]), (k) => Object.entries({ ...graph[k]?.dependencies, ...graph[k]?.optionalDependencies }).flatMap(([n, v]) => (peer(k, n) ? [] : node(n, String(v)) ?? [])), id);
        // lockfile 9 says dev per importer only: a package only devDependencies bring (itself one, or through them all) is dev
        const prod = new Set(Object.keys({ ...importer.dependencies, ...importer.optionalDependencies })), devs = new Set(Object.keys(importer.devDependencies ?? {}));
        const dev = (name: string, by: Set<string> | undefined, said: unknown) => said === true || (by?.size ? [...by].every((r) => devs.has(r) && !prod.has(r)) : devs.has(name) && !prod.has(name));
        return Object.entries(l.packages ?? {}).flatMap(([k, v]) => { const m = NAME.exec(k), by = via.get(id(k)); return m ? [{ name: m[1], version: m[2], ...devOnly(dev(m[1], by, v?.dev)), ...(own.has(m[1]) && own.get(m[1]) !== m[2] ? { nested: true as const } : {}), ...(by?.size ? { via: [...by] } : {}) }] : []; });
      }
      if (existsSync(at('yarn.lock'))) {
        const out: Locked = [];
        for (const m of readFileSync(at('yarn.lock'), 'utf8').matchAll(/^"?((?:@[^@\s"]+\/)?[^@\s",]+)@[^\n]*:\n(?:[ \t]+[^\n]*\n)*?[ \t]+version:?\s+"?([^"\s]+)"?/gm)) out.push({ name: m[1], version: m[2] });
        return out;
      }
    } catch { return null; }
    if (d === stop || dirname(d) === d || !d.startsWith(stop)) return null;
  }
}

/**
 * For each package a lockfile resolved (by `id` of its key), the libraries the project declares that bring it in: from
 * each one (its name and its key), down what each package it reaches depends on (`deps`, as keys).
 */
function viaOf(tops: Array<[string, string | undefined]>, deps: (k: string) => string[], id: (k: string) => string): Map<string, Set<string>> {
  const via = new Map<string, Set<string>>();
  for (const [top, start] of tops) {
    if (!start) continue;
    const seen = new Set([start]), todo = [start];
    while (todo.length) for (const d of deps(todo.pop()!)) {
      if (seen.has(d)) continue;
      seen.add(d);
      todo.push(d);
      via.set(id(d), (via.get(id(d)) ?? new Set()).add(top));
    }
  }
  return via;
}

/** The first of a lockfile's names from a folder up to its checkout, read as `read` says; null when there is none. */
function upwards<T>(dir: string, stop: string, names: string[], read: (file: string, text: string) => T): T | null {
  for (let d = dir; ; d = dirname(d)) {
    for (const n of names) if (existsSync(join(d, n))) { try { return read(n, readFileSync(join(d, n), 'utf8')); } catch { return null; } }
    if (d === stop || dirname(d) === d || !d.startsWith(stop)) return null;
  }
}
/** `[[package]]` tables with a name and a version: poetry.lock, uv.lock, Cargo.lock; poetry's dev ones by their `category` (lock 1) or their `groups` with no `main` (lock 2). */
const tomlPackages = (text: string): Locked => text.split(/^\[\[package\]\]\s*$/m).slice(1).flatMap((block) => {
  const b = block.split(/^\[/m)[0], n = /^name\s*=\s*"([^"]+)"/m.exec(b)?.[1], v = /^version\s*=\s*"([^"]+)"/m.exec(b)?.[1], groups = /^groups\s*=\s*\[([^\]]*)\]/m.exec(b)?.[1];
  return n && v ? [{ name: n, version: v, ...devOnly(/^category\s*=\s*"dev"/m.test(b) || (groups !== undefined && !/"main"/.test(groups))) }] : [];
});
const LOCKS: Partial<Record<Ecosystem, [string[], (file: string, text: string) => Locked]>> = {
  PyPI: [['poetry.lock', 'uv.lock', 'Pipfile.lock'], (f, t) => f === 'Pipfile.lock'
    ? Object.entries(JSON.parse(t) as Record<string, Record<string, { version?: string }>>).filter(([, g]) => typeof g === 'object').flatMap(([group, g]) => Object.entries(g).filter(([, x]) => typeof x?.version === 'string').map(([name, x]) => ({ name, version: x.version!.replace(/^==/, ''), ...devOnly(group === 'develop') })))
    : tomlPackages(t)],
  Go: [['go.mod'], (_f, t) => [...t.matchAll(/^(?:require\s+|\s+)([^\s/()][^\s()]*\/[^\s()]+)\s+(v[^\s]+)/gm)].map((m) => ({ name: m[1], version: m[2] }))],
  NuGet: [['packages.lock.json'], (_f, t) => Object.values((JSON.parse(t) as { dependencies?: Record<string, Record<string, { resolved?: string }>> }).dependencies ?? {}).flatMap((fw) => Object.entries(fw).filter(([, x]) => x.resolved).map(([name, x]) => ({ name, version: x.resolved! })))],
  RubyGems: [['Gemfile.lock'], (_f, t) => [...t.matchAll(/^ {4}([\w.-]+) \(([^)]+)\)$/gm)].map((m) => ({ name: m[1], version: m[2].replace(/-(?=[a-z])[\w-]*$/, '') }))],
  Packagist: [['composer.lock'], (_f, t) => { const l = JSON.parse(t) as { packages?: Array<{ name: string; version: string }>; 'packages-dev'?: Array<{ name: string; version: string }> }; return [...(l.packages ?? []).map((x) => ({ name: x.name, version: x.version })), ...(l['packages-dev'] ?? []).map((x) => ({ name: x.name, version: x.version, dev: true as const }))]; }],
  'crates.io': [['Cargo.lock'], (_f, t) => tomlPackages(t)],
};
/**
 * A JVM build's resolved tree as Laru keeps it: Maven's dependency:tree (`+- g:a:jar:1.0:compile`; its first line, the
 * project, has no scope) or :list, or Gradle's dependencies (`+--- g:a:1.0 -> 1.1`). What hangs below a library at the
 * top of the tree, one its build declares, says it in `via`.
 */
export function jvmTree(text: string): Locked {
  const out = new Map<string, { name: string; version: string; via?: string[] }>();
  let top: string | undefined;
  for (const l of text.split('\n')) {
    const mvn = /^[\s|+\\-]*([\w.-]+):([\w.-]+):[\w-]+(?::[\w.-]+)?:([\w.+-]+):(?:compile|runtime|provided|test|system)\b/.exec(l);
    // Gradle: the version it took (`-> 1.1`) over the one asked; a constraint (c) or what it did not resolve (n) is none
    const gr = mvn ? null : /^[|\s]*[+\\]--- ([\w.-]+):([\w.-]+)(?::([\w.+-]+))?(.*)$/.exec(l);
    const version = mvn?.[3] ?? (gr && !/\((c|n)\)|FAILED/.test(gr[4]) ? (/ -> ([\w.+-]+)/.exec(gr[4])?.[1] ?? gr[3]) : undefined);
    const m = mvn ?? gr;
    // a branch of the tree: Maven's `+- `, Gradle's `+--- `, with nothing before it at the top (a project of the build too)
    const branch = /^([|\s]*)[+\\]-(?:--)? (.*)$/.exec(l);
    if (!branch) top = undefined;
    else if (!branch[1]) top = m ? `${m[1]}:${m[2]}` : branch[2].trim();
    if (!m || !version) continue;
    const name = `${m[1]}:${m[2]}`, key = `${name}@${version}`, at = out.get(key) ?? { name, version };
    if (branch?.[1] && top && !at.via?.includes(top)) at.via = [...(at.via ?? []), top];
    out.set(key, at);
  }
  return [...out.values()];
}
/** Where Laru keeps the tree a service's Maven or Gradle resolved: its state, out of the code. */
export const treeFile = (ws: Pick<Workspace, 'root'>, repo: string, dir: string) => join(stateDir(ws), 'dependency-trees', repo, `${(dir.replace(/^\.$/, '') || '_').replace(/[\\/]/g, '~')}.txt`);
const JVM_BUILDS = ['pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts', 'gradle.properties'];
// and Gradle's version catalogs (gradle/libs.versions.toml), where a modern build keeps its versions
const buildsIn = (d: string) => [...JVM_BUILDS, ...(existsSync(join(d, 'gradle')) && statSync(join(d, 'gradle')).isDirectory() ? readdirSync(join(d, 'gradle')).filter((f) => f.endsWith('.versions.toml')).map((f) => join('gradle', f)) : [])];
/** Whether a tree was resolved after every build file from the service's folder up to its checkout last changed. */
function fresh(tree: string, dir: string, stop: string): boolean {
  if (!existsSync(tree)) return false;
  const at = statSync(tree).mtimeMs;
  for (let d = dir; ; d = dirname(d)) {
    if (buildsIn(d).some((b) => existsSync(join(d, b)) && statSync(join(d, b)).mtimeMs > at)) return false;
    if (d === stop || dirname(d) === d || !d.startsWith(stop)) return true;
  }
}
/** What a service's lockfile resolved in an ecosystem, from its folder up to its checkout (Maven's: the tree its build resolved, while newer than its build); null when it has none. */
export function lockedOf(eco: Ecosystem, dir: string, stop: string, tree?: string): Locked | null {
  if (eco === 'npm') return lockPackages(dir, stop);
  if (eco === 'Maven') return tree && fresh(tree, dir, stop) ? jvmTree(readFileSync(tree, 'utf8')) : null;
  const l = LOCKS[eco];
  return l ? upwards(dir, stop, l[0], l[1]) : null;
}

/** A service's whole tree, resolved by its own Maven or Gradle into `to`; how it went wrong when it did. */
async function resolveTree(repo: string, checkout: string, project: string, to: string, o: AuditProgress & { service: string }): Promise<ServiceAudit['treeFailed']> {
  const part = `${to}.part`, plan = treePlan(repo, checkout, project, part);
  if (!plan) return undefined;
  mkdirSync(dirname(to), { recursive: true });
  o.step?.({ key: 'tree', service: o.service, tool: plan.tool });
  const said: string[] = [];
  const code = await runPlan(plan, (l) => { o.line?.(l); if (l !== plan.note && !l.startsWith('$ ')) said.push(l); });
  if (!code && existsSync(part)) { renameSync(part, to); return undefined; }
  rmSync(part, { force: true });
  // Gradle says why after «What went wrong», Maven on its first [ERROR]
  const wrong = said.findIndex((l) => /What went wrong/.test(l)), why = (wrong >= 0 ? said[wrong + 1] : undefined) ?? said.find((l) => l.includes('[ERROR]')) ?? said.at(-1);
  return { tool: plan.tool === 'gradle' ? 'gradle' : 'maven', code, ...(why ? { said: why.trim().slice(0, 300) } : {}) };
}

/* -------------------------------------------------------------- the audit */

const DB_URL = (eco: Ecosystem) => `https://osv-vulnerabilities.storage.googleapis.com/${eco}/all.zip`;
const DB_DAY = 24 * 3600_000;
export type Download = (url: string, to: string) => Promise<void>;
const download: Download = async (url, to) => {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`OSV database: ${res.status} at ${url}`);
  await pipeline(Readable.fromWeb(res.body as ReadableStream), createWriteStream(to));
};

/** OSV's zip of an ecosystem in Laru's home, fetched again once it is a day old. */
export async function osvDatabase(eco: Ecosystem, opts: { dir?: string; get?: Download; now?: number } & AuditProgress = {}): Promise<string> {
  const dir = opts.dir ?? join(laruHome(), 'osv'), file = join(dir, `${eco}.zip`);
  if (existsSync(file) && (opts.now ?? Date.now()) - statSync(file).mtimeMs < DB_DAY) return file;
  opts.step?.({ key: 'download', what: eco });
  mkdirSync(dir, { recursive: true });
  await (opts.get ?? download)(DB_URL(eco), `${file}.part`);
  renameSync(`${file}.part`, file);
  return file;
}

export const SEVERITIES = ['MALICIOUS', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'];
const worst = (p: PackageVulns) => Math.min(...p.vulns.map((v) => (SEVERITIES.indexOf(v.severity) + 1 || SEVERITIES.length)));
/** The audit in lines, for the CLI and the agent: each service with its vulnerable packages, the worst first. */
export function auditLines(a: Audit, only?: string): string[] {
  return Object.entries(a.services).filter(([s]) => !only || s === only).flatMap(([s, x]) => [
    ...(only ? [] : [`${s}: ${x.packages.length ? `${x.packages.length} vulnerable of ${x.checked} checked` : `none of ${x.checked} checked is vulnerable`}${x.unresolved.length ? `; ${x.unresolved.length} with no version written here (${x.unresolved.map((d) => d.replace(/^dep:[^:]+:/, '')).join(', ')})${x.unresolved.some((d) => d.startsWith('dep:maven:')) && !x.tree ? ': laru deps audit --resolve reads them from its build' : ''}` : ''}${x.tree ? `; versions from the tree its build resolved ${x.tree.slice(0, 16).replace('T', ' ')}` : ''}${x.treeFailed ? `; its ${x.treeFailed.tool === 'gradle' ? 'Gradle' : 'Maven'} could not resolve its tree (exit ${x.treeFailed.code}${x.treeFailed.said ? `: ${x.treeFailed.said}` : ''})` : ''}`]),
    ...[...x.packages].sort((p, q) => worst(p) - worst(q)).map((p) => `- ${p.name} ${p.version}${p.direct ? '' : ` (transitive${p.via?.length ? `, through ${p.via.join(', ')}` : ''})`}: ${p.vulns.map((v) => `${v.id} ${v.severity}${v.fixed ? `, fixed in ${v.fixed}` : ''}`).join('; ')}`),
  ]);
}

/**
 * The version written whole, not a range: what can be matched without a lockfile; undefined when it is a range. npm's
 * and Cargo's are semver's: `1.2` is a range there, and Cargo's bare `1.2.3` is `^1.2.3`, so only its `=1.2.3` is one.
 */
export const exact = (eco: Ecosystem, v: string): string | undefined => {
  const semver = /^\d+\.\d+\.\d+(-[\w.-]+)?(\+[\w.-]+)?$/;
  if (eco === 'npm') { const x = v.replace(/^=?v?/, ''); return semver.test(x) ? x : undefined; }
  if (eco === 'crates.io') { const x = /^=\s*(.+)$/.exec(v)?.[1]; return x && semver.test(x) ? x : undefined; }
  return (eco === 'Maven' ? !!v && !v.includes('${') && !/[[\](),]/.test(v) : eco === 'Go' ? /^v\d+\.\d+\.\d+/.test(v) : /^v?\d+(\.\d+)+([-.+]?[\w.]+)?$/.test(v) && !/[<>=^~*|, ]/.test(v)) ? v : undefined;
};

const auditFile = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'vulnerabilities.json');
/** The last audit of this workspace, or null when none was run. */
export function lastAudit(ws: Pick<Workspace, 'root'>): Audit | null {
  try { return JSON.parse(readFileSync(auditFile(ws), 'utf8')) as Audit; } catch { return null; }
}

/** What an audit says as it goes: the phase it is in (with how far, when it counts), and each line its tools print. */
export interface AuditProgress { step?: (phase: JobPhase, done?: number, total?: number) => void; line?: (text: string) => void }

/** The version Spring Boot's plugin or parent (`spring-boot-dependencies 3.4.1`) gives one of Boot's own libraries that writes none. */
export const bootVersion = (name: string, managedBy: unknown): string | undefined =>
  name.startsWith('org.springframework.boot:') ? exact('Maven', /^spring-boot-(?:dependencies|starter-parent) (\S+)$/.exec(String(managedBy ?? ''))?.[1] ?? '') : undefined;

/**
 * Every service's libraries against OSV: npm's as its lockfile resolved them (its dependencies' own too), Maven's and
 * Gradle's as their build says them, or as the tree their own tool resolved: `resolve` (every service, or these) has it
 * resolve that tree first, into Laru's state; `needed`, only those that declare a library with no version of its own
 * (a BOM or a parent fixes it) and have no tree newer than their build. A library whose version is still not known (a
 * range with no lockfile, a property, a BOM whose tree could not be resolved) is said, not guessed; one of Spring Boot's
 * own takes the version of Boot its build names.
 */
export async function auditWorkspace(ws: Workspace, g: Graph, opts: { dir?: string; get?: Download; now?: number; resolve?: true | 'needed' | string[] } & AuditProgress = {}): Promise<Audit> {
  const wanted: Array<{ service: string; eco: Ecosystem; name: string; version: string; direct: boolean; via?: string[]; dev?: true }> = [];
  const services: Record<string, ServiceAudit> = {};
  for (const s of g.ofType('service')) {
    const deps = g.outOf(s.id).filter((f) => f.p === 'depends-on' && f.o.startsWith('dep:')).map((f) => ({ ...g.nodes.get(f.o)!, attrs: declaredOf(g, f) })).filter((d) => d.id && OSV_ECOSYSTEM[d.kind ?? '']);
    if (!deps.length) continue;
    const a: ServiceAudit = (services[s.id] = { packages: [], checked: 0, unresolved: [], versions: {} });
    const checkout = s.repo ? ws.checkouts?.[s.repo] : undefined;
    for (const eco of [...new Set(deps.map((d) => OSV_ECOSYSTEM[d.kind!]))]) {
      const mine = deps.filter((d) => OSV_ECOSYSTEM[d.kind!] === eco), direct = new Set(mine.map((d) => normName(eco, d.name)));
      const dir = String(s.attrs?.dir ?? ''), tree = checkout && eco === 'Maven' ? treeFile(ws, s.repo!, dir) : undefined;
      const written = (d: (typeof mine)[number]) => exact(eco, String(d.attrs?.version ?? '').trim());
      const resolve = !!tree && (opts.resolve === true || (Array.isArray(opts.resolve) && opts.resolve.includes(s.id)) || (opts.resolve === 'needed' && mine.some((d) => !written(d)) && !fresh(tree, join(checkout!, dir), checkout!)));
      if (resolve) { const failed = await resolveTree(s.repo!, checkout!, join(checkout!, dir), tree, { ...opts, service: s.id }); if (failed) a.treeFailed = failed; }
      const lock = checkout ? lockedOf(eco, join(checkout, dir), checkout, tree) : null;
      if (tree && lock?.length) a.tree = new Date(statSync(tree).mtimeMs).toISOString();
      const from: VersionFrom = eco === 'Maven' ? 'tree' : 'lock';
      for (const p of lock ?? []) {
        const name = normName(eco, p.name), own = direct.has(name) && !p.nested;
        wanted.push({ service: s.id, eco, name, version: p.version, direct: own, ...(p.via && !own ? { via: p.via } : {}), ...(p.dev ? { dev: true as const } : {}) });
        if (own) for (const d of mine.filter((x) => normName(eco, x.name) === name)) a.versions![d.id] ??= { version: p.version, from };
      }
      // a lockfile holds them all; a JVM tree (Gradle's runtime classpath) may lack what only its tests use, read as its build writes it
      if (lock?.length && eco !== 'Maven') continue;
      const held = new Set(lock?.map((p) => normName(eco, p.name)));
      for (const d of mine.filter((x) => !held.has(normName(eco, x.name)))) {
        const v = written(d), boot = v ? undefined : eco === 'Maven' ? bootVersion(d.name, d.attrs?.managedBy) : undefined;
        if (v ?? boot) { wanted.push({ service: s.id, eco, name: normName(eco, d.name), version: (v ?? boot)!, direct: true }); a.versions![d.id] = { version: (v ?? boot)!, from: v ? 'written' : 'spring-boot' }; }
        else a.unresolved.push(d.id);
      }
    }
  }
  const db: Audit['db'] = {};
  for (const eco of [...new Set(wanted.map((w) => w.eco))]) {
    const names = new Set(wanted.filter((w) => w.eco === eco).map((w) => w.name));
    const zip = await osvDatabase(eco, opts);
    db[eco] = new Date(statSync(zip).mtimeMs).toISOString();
    const entries: OsvEntry[] = [];
    // ponytail: the whole zip in memory (npm's is ~220 MB); read it by parts if that ever weighs
    for (const z of zipEntries(readFileSync(zip))) {
      // how far through the database, now and then: it is most of an audit's time
      // and the event loop gets a turn: a status asked meanwhile is answered, so the page sees the match go
      if (z.index % 2000 === 0) { opts.step?.({ key: 'match', what: eco, libraries: names.size }, z.index, z.count); await new Promise((r) => setImmediate(r)); }
      if (!z.name.endsWith('.json')) continue;
      const text = z.data().toString('utf8');
      // most entries name none of these packages: reading the names in the text spares parsing them
      if (![...text.matchAll(/"name":\s*"([^"]+)"/g)].some((m) => names.has(normName(eco, m[1])))) continue;
      const e = JSON.parse(text) as OsvEntry;
      if (!e.withdrawn && e.affected?.some((x) => x.package?.ecosystem === eco && names.has(normName(eco, x.package?.name ?? '')))) entries.push(e);
    }
    for (const w of wanted.filter((x) => x.eco === eco)) {
      const a = services[w.service];
      a.checked++;
      const vulns = entries.flatMap((e) => { const hit = affects(e, eco, w.name, w.version); return hit ? [{ id: e.id, summary: e.summary ?? e.details?.slice(0, 160) ?? '', severity: severityOf(e), ...(e.aliases?.length ? { aliases: e.aliases } : {}), ...(hit.fixed ? { fixed: hit.fixed } : {}) }] : []; });
      if (!vulns.length) continue;
      // the same version installed in two places: one row, brought by what brings either
      const had = a.packages.find((p) => p.ecosystem === eco && p.name === w.name && p.version === w.version);
      if (!had) a.packages.push({ ecosystem: eco, name: w.name, version: w.version, direct: w.direct, vulns, ...(w.via ? { via: w.via } : {}), ...(w.dev ? { dev: true as const } : {}) });
      else if (w.via && !had.direct) had.via = [...new Set([...(had.via ?? []), ...w.via])];
    }
  }
  const audit: Audit = { at: new Date(opts.now ?? Date.now()).toISOString(), db, services };
  mkdirSync(stateDir(ws), { recursive: true });
  writeFileSync(auditFile(ws), JSON.stringify(audit));
  return audit;
}

/**
 * The services whose libraries changed after the last audit: a lockfile or a JVM build file, from the service's folder
 * up to its checkout, newer than it. An audit older than what it read says what was, not what is.
 */
export function auditStale(ws: Pick<Workspace, 'checkouts'>, g: Graph, a: Audit): string[] {
  const at = Date.parse(a.at), files = [...JVM_BUILDS, 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', ...Object.values(LOCKS).flatMap((l) => l[0])];
  return Object.keys(a.services).filter((id) => {
    const s = g.nodes.get(id), checkout = s?.repo ? ws.checkouts?.[s.repo] : undefined;
    if (!checkout) return false;
    for (let d = join(checkout, String(s!.attrs?.dir ?? '')); ; d = dirname(d)) {
      if (files.some((f) => { try { return statSync(join(d, f)).mtimeMs > at; } catch { return false; /* not there */ } })) return true;
      if (d === checkout || dirname(d) === d || !d.startsWith(checkout)) return false;
    }
  });
}

/* --------------------------------------------------------------- images */

/** A vulnerability Trivy found in an image: its id (a CVE, a GHSA), the package that has it and the version that fixes it. */
export interface ImageVuln { id: string; pkg: string; version: string; severity: string; fixed?: string; title?: string }
/** An image Laru built for an env, as Trivy read it: its tag and digest, its OS, its counts by severity and each vulnerability, the worst first. */
export interface ImageScan { image: string; at: string; digest?: string; os?: string; counts: Record<string, number>; vulns: ImageVuln[]; error?: string }
/** Each env's images by the service built into them (`svc:<name>`), as their last scan found them. */
export interface ImageAudit { envs: Record<string, Record<string, ImageScan>> }

export const imageAuditFile = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'images.json');
/** The last image scans of this workspace, or null when none was run. */
export function lastImageAudit(ws: Pick<Workspace, 'root'>): ImageAudit | null {
  try { return JSON.parse(readFileSync(imageAuditFile(ws), 'utf8')) as ImageAudit; } catch { return null; }
}

const CRITICAL_SHOWN = 10;
/** A service's images in lines, for the CLI and the agent: each one (the envs that build it) with its counts, then its critical vulnerabilities. */
export function imageAuditLines(a: ImageAudit, svc: string): string[] {
  const images = new Map<string, { envs: string[]; scan: ImageScan }>();
  for (const [env, s] of Object.entries(a.envs)) {
    const x = s[svc];
    if (x) { const k = `${x.image} ${x.digest ?? ''}`; images.set(k, { envs: [...(images.get(k)?.envs ?? []), env], scan: x }); }
  }
  return [...images.values()].flatMap(({ envs, scan: x }) => {
    const head = `- ${envs.join(', ')}: ${x.image}${x.digest || x.os ? ` (${[x.digest?.slice(0, 19), x.os].filter(Boolean).join(', ')})` : ''}, scanned ${x.at.slice(0, 16).replace('T', ' ')}`;
    if (x.error) return [`${head}: could not be scanned: ${x.error}`];
    const counts = SEVERITIES.filter((s) => x.counts[s]).map((s) => `${x.counts[s]} ${s.toLowerCase()}`);
    const critical = x.vulns.filter((v) => v.severity === 'CRITICAL');
    return [`${head}: ${counts.join(', ') || 'no known vulnerability'}`,
      ...critical.slice(0, CRITICAL_SHOWN).map((v) => `  - ${v.id} CRITICAL in ${v.pkg} ${v.version}${v.fixed ? `, fixed in ${v.fixed}` : ', no fix yet'}`),
      ...(critical.length > CRITICAL_SHOWN ? [`  - … ${critical.length - CRITICAL_SHOWN} more critical`] : [])];
  });
}
