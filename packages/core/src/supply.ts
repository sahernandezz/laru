/**
 * The supply chain (docs/seguridad-plan.md, 19), from what is on this machine and nothing asked of anyone: each
 * service's libraries at the version their lockfile resolved, with the licence their own files say (npm's
 * `node_modules/<name>/package.json` or its package-lock; Maven's POM in the local repository, its parents too)
 * against the workspace's policy (`policies.licencias` in laru.yaml); its lockfiles' integrity (a package with no
 * hash, or fetched over http, from git or a folder; a manifest with no lockfile); and its direct dependencies whose
 * name is one letter from a well-known package's (typosquatting). Base images with no version are the infrastructure
 * check's (iac.ts: Trivy's and the compose one).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { Graph } from './graph.ts';
import { lockedOf, normName, OSV_ECOSYSTEM, treeFile } from './vulns.ts';
import { stateDir, type Workspace } from './workspace.ts';

export type SupplyKind = 'license' | 'lock' | 'no-lock' | 'typosquat';
export interface SupplyIssue { kind: SupplyKind; service: string; severity: 'error' | 'warning' | 'info'; message: string; file?: string; name?: string }
export interface SupplyRun {
  at: string;
  /** the licences refused (and the only ones allowed, when the policy lists them); `default` when laru.yaml says none */
  policy: { deny: string[]; allow?: string[]; default: boolean };
  /** libraries read (those only the tests and the build use left out of the licences), how many with a licence known here, and by licence */
  packages: number; licensed: number; byLicense: Record<string, number>;
  issues: SupplyIssue[];
}

/* ------------------------------------------------------------------ licences */

// ponytail: a licence by its words, in the usual ways POMs and package.json write it; one written otherwise stays as written
const SPDX: Array<[RegExp, string]> = [
  [/\b(?:affero|agpl)/i, 'AGPL-3.0'], [/server side public|\bsspl/i, 'SSPL-1.0'],
  [/\blesser\b|\blgpl|library general/i, 'LGPL'], [/classpath.?exception|\bcpe\b/i, 'GPL-2.0-with-classpath-exception'], [/\bgpl|general public licen[cs]e/i, 'GPL'],
  [/apache/i, 'Apache-2.0'], [/^0bsd$/i, '0BSD'], [/\bmit\b/i, 'MIT'], [/\bisc\b/i, 'ISC'],
  [/bsd.?3|new bsd|revised bsd|modified bsd/i, 'BSD-3-Clause'], [/bsd.?2|simplified bsd|freebsd/i, 'BSD-2-Clause'], [/\bbsd\b/i, 'BSD'],
  [/eclipse public licen[cs]e.*2|epl.?2/i, 'EPL-2.0'], [/eclipse public|\bepl\b/i, 'EPL-1.0'], [/eclipse distribution|\bedl\b/i, 'EDL-1.0'],
  [/mozilla|\bmpl/i, 'MPL-2.0'], [/\bcddl|common development and distribution/i, 'CDDL-1.0'], [/unlicense/i, 'Unlicense'],
  [/\bcc0|public domain/i, 'CC0-1.0'], [/python software foundation|\bpsf\b/i, 'PSF-2.0'], [/blue ?oak/i, 'BlueOak-1.0.0'],
];
/** A licence as SPDX names it, when its words say which; else as written. */
export const spdx = (raw: string): string => { const t = raw.trim().replace(/^\(|\)$/g, ''); return SPDX.find(([re]) => re.test(t))?.[1] ?? t; };
/** Strong copyleft and network-use licences: what a workspace with no policy refuses. */
export const DEFAULT_DENY = ['AGPL-3.0', 'GPL', 'SSPL-1.0'];

/**
 * Whether a licence (an SPDX expression: `MIT OR Apache-2.0`) breaks the policy: refused when every alternative has a
 * part the policy refuses, or that its allowed list (when it has one) leaves out. `undefined`: it keeps it.
 */
export function licenseBreaks(license: string, policy: SupplyRun['policy']): 'denied' | 'not-allowed' | undefined {
  const deny = new Set(policy.deny.map(spdx)), allow = policy.allow && new Set(policy.allow.map(spdx));
  const verdicts = license.split(/\s+OR\s+/i).map((alt) => {
    const parts = alt.split(/\s+AND\s+/i).map(spdx);
    return parts.some((p) => deny.has(p)) ? 'denied' as const : allow && parts.some((p) => !allow.has(p)) ? 'not-allowed' as const : undefined;
  });
  return verdicts.every(Boolean) ? (verdicts.includes('denied') ? 'denied' : 'not-allowed') : undefined;
}

const tag = (xml: string, t: string) => [...xml.matchAll(new RegExp(`<${t}>\\s*([^<]*?)\\s*</${t}>`, 'g'))].map((m) => m[1]);
/** A Maven artifact's licence from its POM in the local repository (`~/.m2`), its parents' when it says none. */
export function pomLicense(m2: string, group: string, artifact: string, version: string, depth = 0): string | undefined {
  const f = join(m2, ...group.split('.'), artifact, version, `${artifact}-${version}.pom`);
  if (depth > 6 || !existsSync(f)) return undefined;
  const xml = readFileSync(f, 'utf8'), licences = /<licenses>([\s\S]*?)<\/licenses>/.exec(xml)?.[1];
  const names = licences ? tag(licences, 'name') : [];
  if (names.length) return names.map(spdx).join(' OR ');
  const parent = /<parent>([\s\S]*?)<\/parent>/.exec(xml)?.[1];
  return parent ? pomLicense(m2, tag(parent, 'groupId')[0] ?? '', tag(parent, 'artifactId')[0] ?? '', tag(parent, 'version')[0] ?? '', depth + 1) : undefined;
}
const json = (f: string): Record<string, unknown> | undefined => { try { return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>) : undefined; } catch { return undefined; } };
const npmLicense = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as { type?: unknown }).type === 'string' ? (v as { type: string }).type : Array.isArray(v) ? v.map(npmLicense).filter(Boolean).join(' OR ') || undefined : undefined;

/** An npm package's licence as installed: at the top of node_modules, else in pnpm's store (`.pnpm/<name, / as +>@<version>…`). */
function installedLicense(at: string, name: string, version: string, store: Map<string, string[]>): string | undefined {
  const top = npmLicense(json(join(at, 'node_modules', name, 'package.json'))?.license);
  if (top) return top;
  const pnpm = join(at, 'node_modules', '.pnpm');
  if (!store.has(pnpm)) { try { store.set(pnpm, readdirSync(pnpm)); } catch { store.set(pnpm, []); } }
  const entry = store.get(pnpm)!.find((e) => e === `${name.replace('/', '+')}@${version}` || e.startsWith(`${name.replace('/', '+')}@${version}_`) || e.startsWith(`${name.replace('/', '+')}@${version}(`));
  return entry ? npmLicense(json(join(pnpm, entry, 'node_modules', name, 'package.json'))?.license) : undefined;
}

/* --------------------------------------------------------- lockfiles' integrity */

/** What a lockfile says of where its packages come from: those with no hash, and those fetched over http, from git or a folder. */
export function lockIntegrity(file: string, text: string): { noHash: string[]; http: string[]; elsewhere: string[] } {
  const out = { noHash: [] as string[], http: [] as string[], elsewhere: [] as string[] };
  const at = (name: string, resolved: string | undefined, integrity: unknown, local = false) => {
    if (local) return;
    if (resolved?.startsWith('http:')) out.http.push(name);
    else if (resolved && /^(?:git\+|git:|github:|file:|link:)/.test(resolved)) out.elsewhere.push(name);
    else if (!integrity) out.noHash.push(name);
  };
  if (file.endsWith('package-lock.json')) {
    const l = JSON.parse(text) as { packages?: Record<string, { version?: string; resolved?: string; integrity?: string; link?: boolean; dev?: boolean }> };
    for (const [k, v] of Object.entries(l.packages ?? {})) if (k && v.version) at(k.slice(k.lastIndexOf('node_modules/') + 13), v.resolved, v.integrity, v.link === true);
  } else if (file.endsWith('pnpm-lock.yaml')) {
    const l = parseYaml(text) as { packages?: Record<string, { resolution?: { integrity?: string; tarball?: string; type?: string; repo?: string; directory?: string } }> };
    for (const [k, v] of Object.entries(l.packages ?? {})) {
      const r = v?.resolution ?? {};
      at(k.replace(/^\//, '').replace(/[@/][^@/]+$/, ''), r.tarball ?? (r.type === 'git' ? `git+${r.repo ?? ''}` : r.type === 'directory' ? `file:${r.directory ?? ''}` : undefined), r.integrity);
    }
  } else if (file.endsWith('yarn.lock')) {
    for (const block of text.split(/\n(?=\S)/)) {
      const name = /^"?(@?[^@\s"]+)@/.exec(block)?.[1], resolved = /\n\s+resolved\s+"?([^"\s]+)/.exec(block)?.[1];
      if (name && /\n\s+version\s/.test(block)) at(name, resolved, /\n\s+(?:integrity|checksum)\s/.test(block));
    }
  }
  return out;
}

/* ------------------------------------------------------------------ typosquatting */

// ponytail: the most used packages of npm and PyPI, as a fixed list; a package famous since, or of another ecosystem, is not compared
const POPULAR: Partial<Record<string, string[]>> = {
  npm: 'react react-dom next vue angular express lodash axios moment dayjs typescript webpack vite babel-loader eslint prettier jest mocha chai vitest jsonwebtoken bcrypt bcryptjs dotenv cors body-parser cookie-parser helmet morgan multer mongoose sequelize prisma pg mysql mysql2 redis ioredis uuid nanoid chalk commander yargs inquirer debug ws socket.io nodemailer passport bootstrap tailwindcss postcss autoprefixer sass styled-components classnames clsx zod yup joi formik react-router react-router-dom redux react-redux zustand rxjs graphql graphql-request apollo-server @apollo/client node-fetch cross-env rimraf glob minimist semver request superagent qs underscore async bluebird immer date-fns luxon marked dompurify sharp puppeteer playwright cheerio esbuild rollup ts-node nodemon concurrently husky lint-staged electron three d3 chart.js lucide-react framer-motion swr react-query'.split(' '),
  PyPI: 'requests numpy pandas django flask fastapi sqlalchemy pydantic boto3 urllib3 setuptools pytest scipy matplotlib pillow cryptography pyyaml jinja2 click celery redis psycopg2 psycopg2-binary uvicorn gunicorn aiohttp httpx beautifulsoup4 lxml selenium scikit-learn tensorflow torch openai python-dotenv black flake8 mypy pyjwt bcrypt paramiko colorama tqdm rich typer'.split(' '),
};
/** Damerau-Levenshtein distance, at most 2 (more reads as 3). */
function near(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
/** The well-known package a dependency's name is one letter from (two for a long name), if any: `lodahs` is `lodash`'s. */
export function typosquatOf(eco: string, name: string): string | undefined {
  const list = POPULAR[eco], n = name.toLowerCase().replace(/_/g, '-');
  if (!list || list.includes(n) || n.startsWith('@types/')) return undefined;
  return list.find((p) => n.length >= 4 && near(n, p) <= (p.length >= 10 ? 2 : 1));
}

/* ------------------------------------------------------------------ the check */

const LOCKS = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'npm-shrinkwrap.json'];
/** Every service's libraries, lockfiles and direct dependencies against the policy; `m2` is the local Maven repository. */
export function auditSupply(ws: Workspace, g: Graph, o: { m2?: string; now?: string } = {}): SupplyRun {
  const m2 = o.m2 ?? join(homedir(), '.m2', 'repository');
  const said = ws.policies?.licencias;
  const policy: SupplyRun['policy'] = said ? { deny: said.prohibidas ?? [], ...(said.permitidas ? { allow: said.permitidas } : {}), default: false } : { deny: DEFAULT_DENY, default: true };
  const run: SupplyRun = { at: o.now ?? new Date().toISOString(), policy, packages: 0, licensed: 0, byLicense: {}, issues: [] };
  const seenLock = new Set<string>(), store = new Map<string, string[]>();
  for (const s of g.ofType('service')) {
    const checkout = s.repo ? ws.checkouts?.[s.repo] : undefined;
    if (!checkout) continue;
    const dir = String(s.attrs?.dir ?? '').replace(/^\.$/, ''), at = join(checkout, dir);
    const deps = g.outOf(s.id).filter((f) => f.p === 'depends-on' && f.o.startsWith('dep:')).flatMap((f) => { const d = g.nodes.get(f.o); return d?.kind ? [{ name: d.name, kind: d.kind }] : []; });
    const unknown: string[] = [];
    for (const kind of new Set(deps.map((d) => d.kind))) {
      const eco = OSV_ECOSYSTEM[kind];
      if (!eco) continue;
      // licences: what it runs (what only the tests and the build use is not shipped)
      const tree = eco === 'Maven' && s.repo ? treeFile(ws, s.repo, dir) : undefined;
      const lock = (lockedOf(eco, at, checkout, tree) ?? []).filter((p) => !p.dev && !p.nested);
      const pkgLock = eco === 'npm' ? (json(join(at, 'package-lock.json'))?.packages as Record<string, { license?: unknown }> | undefined) : undefined;
      for (const p of lock) {
        const name = normName(eco, p.name);
        const license = eco === 'npm' ? installedLicense(at, name, p.version, store) ?? npmLicense(pkgLock?.[`node_modules/${name}`]?.license)
          : eco === 'Maven' ? pomLicense(m2, name.split(':')[0], name.split(':')[1] ?? '', p.version) : undefined;
        run.packages++;
        if (!license) { unknown.push(name); continue; }
        run.licensed++;
        for (const l of license.split(/\s+OR\s+/i).slice(0, 1)) run.byLicense[spdx(l)] = (run.byLicense[spdx(l)] ?? 0) + 1;
        const broke = licenseBreaks(license, policy);
        if (broke) run.issues.push({ kind: 'license', service: s.id, name, severity: broke === 'denied' ? 'error' : 'warning', message: `${name} ${p.version} is under ${license}, which the ${policy.default ? 'default ' : ''}policy ${broke === 'denied' ? 'refuses' : 'does not allow'}` });
      }
      // typosquatting: a direct dependency named one letter from a well-known one
      for (const d of deps.filter((x) => x.kind === kind)) {
        const like = typosquatOf(eco, d.name);
        if (like) run.issues.push({ kind: 'typosquat', service: s.id, name: d.name, severity: 'warning', message: `${d.name} is one letter from ${like}, a well-known package: make sure it is the one meant` });
      }
    }
    if (unknown.length) run.issues.push({ kind: 'license', service: s.id, severity: 'info', message: `${unknown.length} libraries with no licence on this machine (${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ', …' : ''}): install them (node_modules) or resolve the Maven tree (laru deps audit --resolve)` });
    // lockfiles: npm's ecosystem has them; a manifest with none resolves anew on each install
    if (existsSync(join(at, 'package.json'))) {
      const lockFile = LOCKS.map((f) => join(at, f)).find(existsSync) ?? LOCKS.map((f) => join(checkout, f)).find(existsSync);
      if (!lockFile) run.issues.push({ kind: 'no-lock', service: s.id, file: `${dir ? `${dir}/` : ''}package.json`, severity: 'warning', message: `${dir || s.name} has a package.json and no lockfile: each install resolves its libraries anew, to whatever is published that day` });
      else if (!seenLock.has(lockFile)) {
        seenLock.add(lockFile);
        const rel = lockFile.slice(checkout.length + 1);
        let r;
        try { r = lockIntegrity(lockFile, readFileSync(lockFile, 'utf8')); } catch { r = undefined; }
        const some = (xs: string[]) => `${xs.slice(0, 5).join(', ')}${xs.length > 5 ? ', …' : ''}`;
        if (r?.http.length) run.issues.push({ kind: 'lock', service: s.id, file: rel, name: 'http', severity: 'error', message: `${rel} fetches ${r.http.length} packages over plain http (${some(r.http)}): anyone on the way can swap them` });
        if (r?.elsewhere.length) run.issues.push({ kind: 'lock', service: s.id, file: rel, name: 'git-or-folder', severity: 'warning', message: `${rel} takes ${r.elsewhere.length} packages from git or a folder, not the registry (${some(r.elsewhere)}): no hash checks them` });
        if (r?.noHash.length) run.issues.push({ kind: 'lock', service: s.id, file: rel, name: 'no-hash', severity: 'warning', message: `${rel} has ${r.noHash.length} packages with no integrity hash (${some(r.noHash)}): what is downloaded is not checked against what was locked` });
      }
    }
  }
  return run;
}

const file = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'security', 'supply.json');
export function saveSupply(ws: Pick<Workspace, 'root'>, run: SupplyRun): SupplyRun {
  mkdirSync(join(stateDir(ws), 'security'), { recursive: true });
  writeFileSync(file(ws), JSON.stringify(run, null, 2));
  return run;
}
/** The newest supply chain check, if any. */
export function readSupply(ws: Pick<Workspace, 'root'>): SupplyRun | undefined {
  try { return existsSync(file(ws)) ? (JSON.parse(readFileSync(file(ws), 'utf8')) as SupplyRun) : undefined; } catch { return undefined; }
}

/** The check as lines: the policy, the licences found, and each issue. */
export function supplyLines(r: SupplyRun | undefined): string[] {
  if (!r) return ['## Supply chain: not checked yet: laru security supply reads each library\'s licence, the lockfiles\' integrity and names close to well-known packages, on this machine'];
  const top = Object.entries(r.byLicense).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([l, n]) => `${l} ${n}`).join(', ');
  const out = [`## Supply chain, ${r.at.slice(0, 16)}: ${r.packages} libraries, ${r.licensed} with a licence known here (${top || 'none'}); policy ${r.policy.default ? '(default) ' : ''}refuses ${r.policy.deny.join(', ') || 'nothing'}${r.policy.allow ? `, allows only ${r.policy.allow.join(', ')}` : ''}`];
  for (const i of r.issues) out.push(`- [${i.severity}] ${i.kind} ${i.service}: ${i.message}`);
  if (!r.issues.some((i) => i.severity !== 'info')) out.push('- nothing refused, no lockfile without hashes, no name close to a well-known package');
  return out;
}
