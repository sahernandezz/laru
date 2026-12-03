/**
 * How much of each project's code its own tests run, from the coverage report its build leaves beside the code, in
 * the format of its ecosystem: JaCoCo (Maven, Gradle), lcov (Vitest, Jest, c8, cargo-llvm-cov, most tools), Cobertura
 * (coverage.py, coverlet for .NET, tarpaulin), Go's cover profile, Clover (PHPUnit) and SimpleCov (Ruby). Read, never
 * produced here: a project with no report says so, and `coveragePlan` measures it.
 */
import { existsSync, readdirSync, readFileSync, statSync, utimesSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { coverageDir } from './codetests.ts';
import { loadExtraction } from './extract.ts';
import { gitOf } from './folder.ts';
import { git } from './git.ts';
import type { Workspace } from './workspace.ts';

export interface Counted { covered: number; total: number }
export type CoverageTool = 'jacoco' | 'lcov' | 'cobertura' | 'goprofile' | 'clover' | 'simplecov';
export interface CoverageReport {
  /** the folder of its build, from the root of the checkout ('' for the root) */
  project: string;
  tool: CoverageTool;
  /** the report, from the root of the checkout; where Laru keeps it when Laru measured it */
  path: string;
  /** Laru ran the tests that wrote it (`laru tests coverage`) */
  byLaru?: boolean;
  /** when it was written (ms) */
  at: number;
  lines: Counted;
  branches?: Counted;
  /** files: the least covered first, at most WORST of them */
  worst: Array<{ file: string } & Counted>;
  files: number;
}
export interface RepoCoverage { repo: string; reports: CoverageReport[]; lines: Counted; branches?: Counted }
export interface AppCoverage { repos: RepoCoverage[]; lines: Counted; branches?: Counted }
/** One file of a report: its lines and branches, and each line it counts, ran or not. */
export interface FileCoverage { file: string; lines: Counted; branches: Counted; hit: Map<number, boolean> }

const WORST = 15;
/** Where each tool leaves its report, from the folder of a build. */
const REPORTS: Array<[string, CoverageTool]> = [
  ['target/site/jacoco-aggregate/jacoco.xml', 'jacoco'], ['target/site/jacoco/jacoco.xml', 'jacoco'], ['build/reports/jacoco/test/jacocoTestReport.xml', 'jacoco'],
  ['coverage/lcov.info', 'lcov'], ['lcov.info', 'lcov'], ['coverage.lcov', 'lcov'], ['coverage/cobertura-coverage.xml', 'cobertura'], ['coverage.xml', 'cobertura'], ['cobertura.xml', 'cobertura'],
  ['coverage.out', 'goprofile'], ['cover.out', 'goprofile'], ['clover.xml', 'clover'], ['build/logs/clover.xml', 'clover'], ['coverage/clover.xml', 'clover'],
  ['coverage/.resultset.json', 'simplecov'], ['coverage/coverage.xml', 'cobertura'],
];
/** What Laru leaves in its own folder of a build when it measures it (`coveragePlan`). */
const LARU_REPORTS: Array<[string, CoverageTool]> = [['lcov.info', 'lcov'], ['coverage.xml', 'cobertura'], ['coverage.out', 'goprofile'], ['clover.xml', 'clover'], ['.resultset.json', 'simplecov']];
/** A folder with one of these holds a build of its own. */
export const BUILD = /^(pom\.xml|build\.gradle(\.kts)?|package\.json|pyproject\.toml|setup\.py|setup\.cfg|requirements\.txt|go\.mod|[\w.-]+\.(sln|csproj|fsproj|vbproj)|Gemfile|composer\.json|Cargo\.toml)$/;

const sum = (xs: Counted[]): Counted => xs.reduce((a, b) => ({ covered: a.covered + b.covered, total: a.total + b.total }), { covered: 0, total: 0 });
const some = (c: Counted) => (c.total ? c : undefined);
const count = (hit: Map<number, boolean>): Counted => ({ covered: [...hit.values()].filter(Boolean).length, total: hit.size });
const fileOf = (files: Map<string, FileCoverage>, name: string) => files.get(name) ?? files.set(name, { file: name, lines: { covered: 0, total: 0 }, branches: { covered: 0, total: 0 }, hit: new Map() }).get(name)!;

/** lcov: each file (`SF`), its lines (`DA:line,hits`) and branches (`BRF`, `BRH`). */
export function parseLcov(text: string): FileCoverage[] {
  const out: FileCoverage[] = [];
  let cur: FileCoverage | undefined;
  for (const l of text.split('\n')) {
    const k = l.slice(0, l.indexOf(':')), v = l.slice(l.indexOf(':') + 1).trim();
    if (k === 'SF') out.push((cur = { file: v, lines: { covered: 0, total: 0 }, branches: { covered: 0, total: 0 }, hit: new Map() }));
    else if (cur && k === 'DA') { const [n, h] = v.split(','); cur.hit.set(Number(n), (cur.hit.get(Number(n)) ?? false) || Number(h) > 0); }
    else if (cur && k === 'LF') cur.lines.total = Number(v);
    else if (cur && k === 'LH') cur.lines.covered = Number(v);
    else if (cur && k === 'BRF') cur.branches.total = Number(v);
    else if (cur && k === 'BRH') cur.branches.covered = Number(v);
  }
  for (const f of out) if (!f.lines.total && f.hit.size) f.lines = count(f.hit);
  return out;
}

/** JaCoCo XML: each source file as `package/File.java`, its LINE and BRANCH counters and its lines (`ci` covered instructions). */
export function parseJacoco(xml: string): FileCoverage[] {
  const out: FileCoverage[] = [];
  for (const p of xml.matchAll(/<package\s+name="([^"]*)"\s*>([\s\S]*?)<\/package>/g)) {
    for (const f of p[2].matchAll(/<sourcefile\s+name="([^"]*)"\s*>([\s\S]*?)<\/sourcefile>/g)) {
      const counter = (type: string): Counted => { const c = new RegExp(`<counter\\s+type="${type}"\\s+missed="(\\d+)"\\s+covered="(\\d+)"`).exec(f[2]); return c ? { covered: Number(c[2]), total: Number(c[1]) + Number(c[2]) } : { covered: 0, total: 0 }; };
      const hit = new Map([...f[2].matchAll(/<line\s+nr="(\d+)"\s+mi="\d+"\s+ci="(\d+)"/g)].map((l) => [Number(l[1]), Number(l[2]) > 0] as [number, boolean]));
      out.push({ file: p[1] ? `${p[1]}/${f[1]}` : f[1], lines: counter('LINE'), branches: counter('BRANCH'), hit });
    }
  }
  return out;
}

/** Cobertura XML: each file (a line is covered when a class that holds it hit it), its branches, and the sources its names start from. */
export function parseCobertura(xml: string): FileCoverage[] & { sources?: string[] } {
  const files = new Map<string, FileCoverage>();
  for (const c of xml.matchAll(/<class\b[^>]*\bfilename="([^"]*)"[^>]*>([\s\S]*?)<\/class>/g)) {
    const f = fileOf(files, c[1]);
    for (const l of c[2].matchAll(/<line\b([^>]*?)\/?>/g)) {
      const n = /\bnumber="(\d+)"/.exec(l[1])?.[1], hits = Number(/\bhits="(\d+)"/.exec(l[1])?.[1] ?? 0);
      if (!n) continue;
      f.hit.set(Number(n), (f.hit.get(Number(n)) ?? false) || hits > 0);
      const cond = /condition-coverage="[^"(]*\((\d+)\/(\d+)\)"/.exec(l[1]);
      if (cond) { f.branches.covered += Number(cond[1]); f.branches.total += Number(cond[2]); }
    }
  }
  const out = [...files.values()].map((f) => ({ ...f, lines: count(f.hit) })) as FileCoverage[] & { sources?: string[] };
  out.sources = [...xml.matchAll(/<source>([^<]*)<\/source>/g)].map((m) => m[1].trim());
  return out;
}

/** Go's cover profile: each block of statements with how many times it ran; a line is covered when a block on it ran. */
export function parseGoProfile(text: string): FileCoverage[] {
  const files = new Map<string, FileCoverage>();
  for (const m of text.matchAll(/^(.+?):(\d+)\.\d+,(\d+)\.\d+ (\d+) (\d+)$/gm)) {
    const f = fileOf(files, m[1]), ran = Number(m[5]) > 0;
    for (let n = Number(m[2]); n <= Number(m[3]); n++) f.hit.set(n, (f.hit.get(n) ?? false) || ran);
  }
  return [...files.values()].map((f) => ({ ...f, lines: count(f.hit) }));
}

/** Clover XML (PHPUnit, Istanbul): each file's statement lines and its conditionals. */
export function parseClover(xml: string): FileCoverage[] {
  const out: FileCoverage[] = [];
  for (const m of xml.matchAll(/<file\b[^>]*\bname="([^"]*)"[^>]*>([\s\S]*?)<\/file>/g)) {
    const hit = new Map([...m[2].matchAll(/<line\b([^>]*?)\/>/g)].filter((l) => !/type="method"/.test(l[1])).map((l) => [Number(/num="(\d+)"/.exec(l[1])?.[1]), Number(/count="(\d+)"/.exec(l[1])?.[1] ?? 0) > 0] as [number, boolean]));
    const met = /<metrics\b[^>]*\bconditionals="(\d+)"[^>]*\bcoveredconditionals="(\d+)"/.exec(m[2]);
    out.push({ file: m[1], lines: count(hit), branches: met ? { covered: Number(met[2]), total: Number(met[1]) } : { covered: 0, total: 0 }, hit });
  }
  return out;
}

/** SimpleCov's .resultset.json: each file's lines (null for a line that is not code), and its branches when it kept them. */
export function parseSimplecov(text: string): FileCoverage[] {
  const files = new Map<string, FileCoverage>();
  for (const run of Object.values(JSON.parse(text) as Record<string, { coverage?: Record<string, { lines?: Array<number | null>; branches?: Record<string, Record<string, number>> } | Array<number | null>> }>)) {
    for (const [name, c] of Object.entries(run.coverage ?? {})) {
      const f = fileOf(files, name), lines = Array.isArray(c) ? c : c.lines ?? [];
      lines.forEach((h, i) => { if (h !== null) f.hit.set(i + 1, (f.hit.get(i + 1) ?? false) || h > 0); });
      if (!Array.isArray(c)) for (const b of Object.values(c.branches ?? {})) for (const h of Object.values(b)) { f.branches.total++; if (h > 0) f.branches.covered++; }
    }
  }
  return [...files.values()].map((f) => ({ ...f, lines: count(f.hit) }));
}

const PARSE: Record<CoverageTool, (text: string) => FileCoverage[]> = { jacoco: parseJacoco, lcov: parseLcov, cobertura: parseCobertura, goprofile: parseGoProfile, clover: parseClover, simplecov: parseSimplecov };
/** A report read once while it does not change: a check reads it for every piece of a project. */
const parsed = new Map<string, { at: number; files: FileCoverage[] & { sources?: string[] } }>();
function readReport(abs: string, tool: CoverageTool): FileCoverage[] & { sources?: string[] } {
  const at = statSync(abs).mtimeMs, hit = parsed.get(abs);
  if (hit?.at === at) return hit.files;
  const files = PARSE[tool](readFileSync(abs, 'utf8'));
  if (parsed.size > 200) parsed.clear();
  parsed.set(abs, { at, files });
  return files;
}

/**
 * The folders of a checkout that hold a build of their own. A check asks it once per piece with a test plan, hundreds of
 * times in a row, and the walk holds the service while it reads: remembered 60 s per checkout, each folder read once with
 * its entries' kinds (no stat per entry).
 */
const builds = new Map<string, { at: number; dirs: string[] }>();
export function buildsOf(root: string): string[] {
  const hit = builds.get(root);
  if (hit && Date.now() - hit.at < 60_000) return hit.dirs;
  const dirs: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    const entries = readdirSync(dir, { withFileTypes: true });
    if (entries.some((e) => BUILD.test(e.name))) dirs.push(dir);
    for (const e of entries) if (e.isDirectory() && !/^(node_modules|target|build|dist|coverage|vendor|bin|obj|TestResults|\.\w+)$/.test(e.name)) walk(join(dir, e.name), depth + 1);
  };
  try { if (existsSync(root)) walk(root, 0); } catch { /* an unreadable folder has no build */ }
  builds.set(root, { at: Date.now(), dirs });
  return dirs;
}

/** The newest report of a build: its tool's, in its usual places, or the one Laru left when it measured it. */
function newestReport(dir: string, laruDir?: string): { abs: string; tool: CoverageTool; byLaru: boolean } | undefined {
  const dotnet = (base: string, byLaru: boolean) => { try { return readdirSync(base).map((d) => ({ abs: join(base, d, 'coverage.cobertura.xml'), tool: 'cobertura' as const, byLaru })); } catch { return []; } };
  return [
    ...REPORTS.map(([p, tool]) => ({ abs: join(dir, p), tool, byLaru: false })), ...dotnet(join(dir, 'TestResults'), false),
    ...(laruDir ? [...LARU_REPORTS.map(([p, tool]) => ({ abs: join(laruDir, p), tool, byLaru: true })), ...dotnet(join(laruDir, 'dotnet'), true)] : []),
  ].filter((r) => existsSync(r.abs)).sort((a, b) => statSync(b.abs).mtimeMs - statSync(a.abs).mtimeMs)[0];
}

/**
 * A report's file as the checkout names it: an absolute path, or one from the build's folder, from one of the report's
 * sources, from a JVM source root (JaCoCo names `acme/Price.java`) or from a Go module's path (`acme/svc/x.go`).
 */
export function repoPath(name: string, dir: string, root: string, sources: string[] = []): string | undefined {
  const goMod = (() => { try { return /^module\s+(\S+)/m.exec(readFileSync(join(dir, 'go.mod'), 'utf8'))?.[1]; } catch { return undefined; } })();
  const tries = isAbsolute(name) ? [name] : [
    join(dir, name), ...sources.map((s) => (isAbsolute(s) ? join(s, name) : join(dir, s, name))),
    ...['src/main/java', 'src/main/kotlin', 'src/main/scala', 'src'].map((s) => join(dir, s, name)),
    ...(goMod && name.startsWith(`${goMod}/`) ? [join(dir, name.slice(goMod.length + 1))] : []),
  ];
  const hit = tries.find((t) => existsSync(t));
  return hit ? relative(root, hit).split('\\').join('/') : undefined;
}

/** Each file a checkout's newest reports cover, named from the root of the checkout, with each line it counts: what a change or a module is measured against. */
/**
 * Within one check, a checkout's covered files are worked out once: the check asks them once per piece with a test plan,
 * and each file of a report is looked for on disk. Outside a check they are read fresh, so a file written since counts.
 */
let pass: Map<string, Map<string, Map<number, boolean>>> | undefined;
export async function coveragePass<T>(fn: () => Promise<T>): Promise<T> {
  if (pass) return fn();
  pass = new Map();
  try { return await fn(); } finally { pass = undefined; }
}
export function filesCovered(root: string, laru?: (project: string) => string): Map<string, Map<number, boolean>> {
  const hit = pass?.get(root);
  if (hit) return hit;
  const out = new Map<string, Map<number, boolean>>();
  for (const dir of buildsOf(root)) {
    const rel = relative(root, dir).split('\\').join('/'), found = newestReport(dir, laru?.(rel));
    if (!found) continue;
    let files: FileCoverage[] & { sources?: string[] };
    try { files = readReport(found.abs, found.tool); } catch { continue; }
    for (const f of files) { const p = repoPath(f.file, dir, root, files.sources); if (p) out.set(p, f.hit); }
  }
  pass?.set(root, out);
  return out;
}

/**
 * A build whose tests Laru just ran with coverage, and passed: its newest report says it was measured now, even when its
 * tool left the file as it was (Gradle's test task UP-TO-DATE rewrites nothing), so it never reads as hours old.
 */
export function stampMeasured(ws: Pick<Workspace, 'root'>, repo: string, checkout: string, project: string, now = Date.now()): void {
  const found = newestReport(project, coverageDir(ws, repo, relative(checkout, project).split('\\').join('/')));
  if (found) utimesSync(found.abs, now / 1000, now / 1000);
}

/** The coverage reports of one checkout: one per build that has one, the newest of its tool's and the one Laru measured. */
export function repoCoverage(repo: string, root: string, laru?: (project: string) => string): RepoCoverage {
  const reports: CoverageReport[] = [];
  for (const dir of buildsOf(root)) {
    const rel = (f: string) => relative(root, f).split('\\').join('/');
    const found = newestReport(dir, laru?.(rel(dir)));
    if (!found) continue;
    let files: FileCoverage[];
    try { files = readReport(found.abs, found.tool); } catch { continue; }
    if (!files.length) continue;
    reports.push({
      project: rel(dir), tool: found.tool, path: found.byLaru ? found.abs : rel(found.abs), ...(found.byLaru ? { byLaru: true } : {}), at: statSync(found.abs).mtimeMs,
      lines: sum(files.map((f) => f.lines)), ...(some(sum(files.map((f) => f.branches))) ? { branches: sum(files.map((f) => f.branches)) } : {}),
      worst: files.filter((f) => f.lines.total).sort((a, b) => a.lines.covered / a.lines.total - b.lines.covered / b.lines.total || b.lines.total - a.lines.total).slice(0, WORST)
        .map((f) => ({ file: f.file.startsWith(dir) ? relative(dir, f.file).split('\\').join('/') : f.file, ...f.lines })),
      files: files.length,
    });
  }
  // a JaCoCo aggregate already holds the modules below it: counting both would count them twice
  const aggregates = reports.filter((r) => r.path.endsWith('jacoco-aggregate/jacoco.xml'));
  const kept = reports.filter((r) => !aggregates.some((a) => a !== r && (a.project === '' || `${r.project}/`.startsWith(`${a.project}/`))));
  const branches = some(sum(kept.flatMap((r) => (r.branches ? [r.branches] : []))));
  return { repo, reports: kept, lines: sum(kept.map((r) => r.lines)), ...(branches ? { branches } : {}) };
}

/** Where Laru keeps what it measured of a checkout's builds, when the workspace has a root. */
export const laruCoverage = (ws: Partial<Pick<Workspace, 'root'>>, repo: string) => (ws.root ? (p: string) => coverageDir({ root: ws.root! }, repo, p) : undefined);

/** Every project of the workspace with its coverage, and the application's as a whole (lines of every report). */
export function appCoverage(ws: Pick<Workspace, 'checkouts'> & Partial<Pick<Workspace, 'root'>>, only?: string): AppCoverage {
  const repos = Object.entries(ws.checkouts ?? {}).filter(([r, dir]) => dir && (!only || r === only)).map(([r, dir]) => repoCoverage(r, dir, laruCoverage(ws, r)));
  const branches = some(sum(repos.flatMap((r) => (r.branches ? [r.branches] : []))));
  return { repos, lines: sum(repos.map((r) => r.lines)), ...(branches ? { branches } : {}) };
}

/** A project's coverage in lines, for the CLI and the agent: one per report, its least covered files under it. */
export const coverageLines = (r: RepoCoverage, worst = 5) => r.reports.flatMap((x) => [
  `- ${x.project || '.'}: ${pct(x.lines)}% of ${x.lines.total} lines${x.branches ? `, ${pct(x.branches)}% of branches` : ''} (${x.tool}, ${x.byLaru ? 'measured by Laru' : x.path}, ${new Date(x.at).toISOString().slice(0, 16).replace('T', ' ')})`,
  ...x.worst.slice(0, worst).map((f) => `  - ${f.file}: ${f.covered}/${f.total}`),
]);

export const pct = (c?: Counted) => (c?.total ? Math.round((c.covered / c.total) * 1000) / 10 : undefined);

export interface DiffCoverage {
  repo: string;
  /** the commit the changes are measured from: the one the map read at the reference branch, or the one asked */
  base: string;
  /** each changed file the reports count, with its changed lines that ran and the ones that did not */
  files: Array<{ file: string; covered: number; total: number; uncovered: number[] }>;
  lines: Counted;
  /** changed files of code no report counts: measured nothing yet */
  unmeasured: string[];
  /** a report older than the change: it says what the tests ran before it */
  stale: boolean;
  minimum: number;
  below: boolean;
}
const CODE = /\.(java|kt|scala|groovy|[cm]?[jt]sx?|py|go|cs|fs|vb|rb|php|rs|swift|dart|ex|exs|clj|c|cc|cpp|h|hpp)$/;
const TEST = /(^|\/)(tests?|spec|__tests__)\/|[._-](test|spec)\.\w+$|Tests?\.\w+$|_test\.go$|(^|\/)test_[^/]+\.py$/;
/** A file of code that is not a test: what coverage and mutation measure. */
export const isCode = (file: string) => CODE.test(file) && !TEST.test(file);

/** The lines of a unified diff's new side, by file: what was added or changed. */
export function changedLines(diff: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  let file: string | undefined;
  for (const l of diff.split('\n')) {
    const f = /^\+\+\+ (?:b\/)?(.+)$/.exec(l);
    if (f) { file = f[1] === '/dev/null' ? undefined : f[1]; continue; }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h && file) { const from = Number(h[1]), n = h[2] === undefined ? 1 : Number(h[2]); const set = out.get(file) ?? out.set(file, new Set()).get(file)!; for (let i = from; i < from + n; i++) set.add(i); }
  }
  return out;
}

/** The lines added or changed in a checkout since the reference the map read (or `base`), committed or not, new files whole. */
export async function changedSince(ws: Workspace, repo: string, base?: string): Promise<{ root: string; base: string; changed: Map<string, Set<number>> }> {
  const root = ws.checkouts?.[repo];
  if (!root || !existsSync(root)) throw new Error(`${repo} is not cloned on this machine`);
  const { env } = gitOf(ws, repo), from = base ?? loadExtraction(ws, repo)?.commit;
  if (!from) throw new Error(`the map has not read ${repo} yet: laru map`);
  const changed = changedLines(await git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', from], env, { raw: true }));
  for (const f of (await git(root, ['ls-files', '--others', '--exclude-standard'], env)).split('\n').filter(Boolean)) {
    try { changed.set(f, new Set(readFileSync(join(root, f), 'utf8').split('\n').map((_, i) => i + 1))); } catch { /* a file that went away */ }
  }
  return { root, base: from, changed };
}

/**
 * How much of what changed its tests run: the lines added or changed in a checkout since the reference the map read
 * (committed or not, new files whole), against the newest coverage reports. The minimum is the workspace's policy
 * `cobertura`, 80 % without one.
 */
export async function diffCoverage(ws: Workspace, repo: string, base?: string): Promise<DiffCoverage> {
  const { root, base: from, changed } = await changedSince(ws, repo, base);
  const hits = filesCovered(root, laruCoverage(ws, repo));
  const files: DiffCoverage['files'] = [], unmeasured: string[] = [];
  for (const [file, lines] of changed) {
    const hit = hits.get(file);
    if (!hit) { if (isCode(file)) unmeasured.push(file); continue; }
    const counted = [...lines].filter((n) => hit.has(n));
    if (!counted.length) continue;
    const uncovered = counted.filter((n) => !hit.get(n)).sort((a, b) => a - b);
    files.push({ file, covered: counted.length - uncovered.length, total: counted.length, uncovered });
  }
  const newest = Math.max(0, ...repoCoverage(repo, root, laruCoverage(ws, repo)).reports.map((r) => r.at));
  const touched = Math.max(0, ...[...changed.keys()].map((f) => { try { return statSync(join(root, f)).mtimeMs; } catch { return 0; } }));
  const lines = sum(files.map((f) => ({ covered: f.covered, total: f.total }))), minimum = ws.policies?.cobertura ?? 80;
  return { repo, base: from, files, lines, unmeasured, stale: newest > 0 && newest < touched, minimum, below: lines.total > 0 && (pct(lines) ?? 0) < minimum };
}
