/**
 * How much of each project's code its own tests run, from the coverage report its build leaves beside the code:
 * JaCoCo (Maven, Gradle), lcov (Vitest, Jest, c8, most JavaScript tools) and Cobertura (coverage.py and others).
 * Read, never produced: a project with no report is said to have none, with how to get one.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { coverageDir } from './codetests.ts';
import type { Workspace } from './workspace.ts';

export interface Counted { covered: number; total: number }
export interface CoverageReport {
  /** the folder of its build, from the root of the checkout ('' for the root) */
  project: string;
  tool: 'jacoco' | 'lcov' | 'cobertura';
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

const WORST = 15;
/** Where each tool leaves its report, from the folder of a build. */
const REPORTS: Array<[string, CoverageReport['tool']]> = [
  ['target/site/jacoco-aggregate/jacoco.xml', 'jacoco'], ['target/site/jacoco/jacoco.xml', 'jacoco'], ['build/reports/jacoco/test/jacocoTestReport.xml', 'jacoco'],
  ['coverage/lcov.info', 'lcov'], ['lcov.info', 'lcov'], ['coverage/cobertura-coverage.xml', 'cobertura'], ['coverage.xml', 'cobertura'],
];
const BUILD = /^(pom\.xml|build\.gradle(\.kts)?|package\.json|pyproject\.toml|setup\.py|setup\.cfg)$/;

const sum = (xs: Counted[]): Counted => xs.reduce((a, b) => ({ covered: a.covered + b.covered, total: a.total + b.total }), { covered: 0, total: 0 });
const some = (c: Counted) => (c.total ? c : undefined);

/** Each file of an lcov report with its lines and branches. */
export function parseLcov(text: string): Array<{ file: string; lines: Counted; branches: Counted }> {
  const out: Array<{ file: string; lines: Counted; branches: Counted }> = [];
  let cur: (typeof out)[number] | undefined;
  for (const l of text.split('\n')) {
    const [k, v] = [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()];
    if (k === 'SF') out.push((cur = { file: v, lines: { covered: 0, total: 0 }, branches: { covered: 0, total: 0 } }));
    else if (cur && k === 'LF') cur.lines.total = Number(v);
    else if (cur && k === 'LH') cur.lines.covered = Number(v);
    else if (cur && k === 'BRF') cur.branches.total = Number(v);
    else if (cur && k === 'BRH') cur.branches.covered = Number(v);
  }
  return out;
}

/** Each source file of a JaCoCo XML report, as `package/File.java`, with its LINE and BRANCH counters. */
export function parseJacoco(xml: string): Array<{ file: string; lines: Counted; branches: Counted }> {
  const out: Array<{ file: string; lines: Counted; branches: Counted }> = [];
  for (const p of xml.matchAll(/<package\s+name="([^"]*)"\s*>([\s\S]*?)<\/package>/g)) {
    for (const f of p[2].matchAll(/<sourcefile\s+name="([^"]*)"\s*>([\s\S]*?)<\/sourcefile>/g)) {
      const counter = (type: string): Counted => { const c = new RegExp(`<counter\\s+type="${type}"\\s+missed="(\\d+)"\\s+covered="(\\d+)"`).exec(f[2]); return c ? { covered: Number(c[2]), total: Number(c[1]) + Number(c[2]) } : { covered: 0, total: 0 }; };
      out.push({ file: p[1] ? `${p[1]}/${f[1]}` : f[1], lines: counter('LINE'), branches: counter('BRANCH') });
    }
  }
  return out;
}

/** Each file of a Cobertura XML report with its lines (a line is covered when it was hit) and its branches. */
export function parseCobertura(xml: string): Array<{ file: string; lines: Counted; branches: Counted }> {
  const files = new Map<string, { hit: Map<string, boolean>; branches: Counted }>();
  for (const c of xml.matchAll(/<class\b[^>]*\bfilename="([^"]*)"[^>]*>([\s\S]*?)<\/class>/g)) {
    const f = files.get(c[1]) ?? files.set(c[1], { hit: new Map(), branches: { covered: 0, total: 0 } }).get(c[1])!;
    for (const l of c[2].matchAll(/<line\b([^>]*?)\/?>/g)) {
      const n = /\bnumber="(\d+)"/.exec(l[1])?.[1], hits = Number(/\bhits="(\d+)"/.exec(l[1])?.[1] ?? 0);
      if (!n) continue;
      f.hit.set(n, (f.hit.get(n) ?? false) || hits > 0);
      const cond = /condition-coverage="[^"(]*\((\d+)\/(\d+)\)"/.exec(l[1]);
      if (cond) { f.branches.covered += Number(cond[1]); f.branches.total += Number(cond[2]); }
    }
  }
  return [...files].map(([file, f]) => ({ file, lines: { covered: [...f.hit.values()].filter(Boolean).length, total: f.hit.size }, branches: f.branches }));
}

const PARSE = { jacoco: parseJacoco, lcov: parseLcov, cobertura: parseCobertura };

/** The coverage reports of one checkout: one per build that has one, the newest of its tool's and the one Laru measured. */
export function repoCoverage(repo: string, root: string, laru?: (project: string) => string): RepoCoverage {
  const builds: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    const names = readdirSync(dir);
    if (names.some((n) => BUILD.test(n))) builds.push(dir);
    for (const n of names) if (!/^(node_modules|target|build|dist|coverage|\.\w+)$/.test(n) && statSync(join(dir, n)).isDirectory()) walk(join(dir, n), depth + 1);
  };
  try { if (existsSync(root)) walk(root, 0); } catch { /* an unreadable folder has no report */ }
  const reports: CoverageReport[] = [];
  for (const dir of builds) {
    const rel = (f: string) => relative(root, f).split('\\').join('/');
    const found = [...REPORTS.map(([p, tool]) => ({ abs: join(dir, p), tool, byLaru: false })), ...(laru ? [{ abs: join(laru(rel(dir)), 'lcov.info'), tool: 'lcov' as const, byLaru: true }] : [])]
      .filter((r) => existsSync(r.abs)).sort((a, b) => statSync(b.abs).mtimeMs - statSync(a.abs).mtimeMs)[0];
    if (!found) continue;
    let files: ReturnType<typeof parseLcov>;
    try { files = PARSE[found.tool](readFileSync(found.abs, 'utf8')); } catch { continue; }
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

/** Every project of the workspace with its coverage, and the application's as a whole (lines of every report). */
export function appCoverage(ws: Pick<Workspace, 'checkouts'> & Partial<Pick<Workspace, 'root'>>, only?: string): AppCoverage {
  const repos = Object.entries(ws.checkouts ?? {}).filter(([r, dir]) => dir && (!only || r === only)).map(([r, dir]) => repoCoverage(r, dir, ws.root ? (p) => coverageDir({ root: ws.root! }, r, p) : undefined));
  const branches = some(sum(repos.flatMap((r) => (r.branches ? [r.branches] : []))));
  return { repos, lines: sum(repos.map((r) => r.lines)), ...(branches ? { branches } : {}) };
}

/** A project's coverage in lines, for the CLI and the agent: one per report, its least covered files under it. */
export const coverageLines = (r: RepoCoverage, worst = 5) => r.reports.flatMap((x) => [
  `- ${x.project || '.'}: ${pct(x.lines)}% of ${x.lines.total} lines${x.branches ? `, ${pct(x.branches)}% of branches` : ''} (${x.tool}, ${x.byLaru ? 'measured by Laru' : x.path}, ${new Date(x.at).toISOString().slice(0, 16).replace('T', ' ')})`,
  ...x.worst.slice(0, worst).map((f) => `  - ${f.file}: ${f.covered}/${f.total}`),
]);

export const pct = (c?: Counted) => (c?.total ? Math.round((c.covered / c.total) * 1000) / 10 : undefined);
