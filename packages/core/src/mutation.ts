/**
 * Mutation testing of what changed: how many of the mutants each ecosystem's own tool makes of the changed files its
 * tests kill, read from that tool's report (Stryker's mutation-testing-report JSON for JavaScript, TypeScript and .NET,
 * PIT's mutations.xml, mutmut's meta files, Infection's JSON log, cargo-mutants' outcomes.json, gremlins' JSON, and what
 * go-mutesting and mutant print), kept in Laru's state with each surviving mutant: a test still to write.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { changedSince, isCode, repoPath } from './codecoverage.ts';
import { filesIn, mutationPlan, unxml, type MutationTool, type TestPlan } from './codetests.ts';
import { stateDir, type Workspace } from './workspace.ts';
import { within } from './registry.ts';

export type MutantStatus = 'killed' | 'survived' | 'no-coverage' | 'timeout' | 'invalid' | 'ignored';
/** One mutant as its tool says it: where, by which mutator, what it changed, and whether the tests noticed. */
export interface Mutant { file: string; line?: number; mutator: string; status: MutantStatus; description?: string }
export interface MutationCounts { killed: number; survived: number; noCoverage: number; timeout: number; invalid: number }
/** A mutant the tests did not kill: one they ran and passed with it, or one no test runs (`uncovered`). */
export interface Survivor { file: string; line?: number; mutator: string; description?: string; uncovered?: boolean }
export interface MutationReport {
  /** the folder of its build, from the root of the checkout ('' for the root) */
  project: string;
  tool: MutationTool;
  /** the commit what changed is measured from */
  base: string;
  at: number;
  /** each changed file it mutated, with its counts */
  files: Array<{ file: string } & MutationCounts>;
  survivors: Survivor[];
  counts: MutationCounts;
}
export interface RepoMutation { repo: string; reports: MutationReport[]; counts: MutationCounts; score?: number; minimum?: number; below: boolean }

const ZERO: MutationCounts = { killed: 0, survived: 0, noCoverage: 0, timeout: 0, invalid: 0 };
const KEY: Record<Exclude<MutantStatus, 'ignored'>, keyof MutationCounts> = { killed: 'killed', survived: 'survived', 'no-coverage': 'noCoverage', timeout: 'timeout', invalid: 'invalid' };
/** Killed (or timed out) of the mutants that are valid: the tools' own score. */
export const mutationScore = (c: MutationCounts) => { const valid = c.killed + c.timeout + c.survived + c.noCoverage; return valid ? Math.round(((c.killed + c.timeout) / valid) * 1000) / 10 : undefined; };
const add = (a: MutationCounts, b: MutationCounts): MutationCounts => ({ killed: a.killed + b.killed, survived: a.survived + b.survived, noCoverage: a.noCoverage + b.noCoverage, timeout: a.timeout + b.timeout, invalid: a.invalid + b.invalid });
/** The first line a unified diff's hunk changes, from its header's line on the old side. */
const firstChange = (lines: string[], at: number) => { let n = Number(/^@@ -(\d+)/.exec(lines[at])![1]); for (const l of lines.slice(at + 1)) { if (l[0] !== ' ') return n; n++; } return n; };

/** Stryker's mutation-testing-report JSON (StrykerJS, Stryker.NET): each file's mutants, named from its project root. */
const STRYKER: Record<string, MutantStatus> = { Killed: 'killed', Timeout: 'timeout', Survived: 'survived', NoCoverage: 'no-coverage', CompileError: 'invalid', RuntimeError: 'invalid' };
export function parseStrykerJson(text: string): Mutant[] {
  const r = JSON.parse(text) as { projectRoot?: string; files?: Record<string, { mutants?: Array<{ mutatorName: string; replacement?: string; status: string; location?: { start?: { line?: number } } }> }> };
  return Object.entries(r.files ?? {}).flatMap(([file, f]) => (f.mutants ?? []).map((m) => ({
    file: r.projectRoot && !isAbsolute(file) ? join(r.projectRoot, file) : file, line: m.location?.start?.line, mutator: m.mutatorName, status: STRYKER[m.status] ?? 'ignored', ...(m.replacement !== undefined ? { description: m.replacement } : {}),
  })));
}

/** PIT's mutations.xml: each mutation of a class, its source file by its package (`acme/Price.java`), and whether a test detected it. */
const PIT: Record<string, MutantStatus> = { KILLED: 'killed', TIMED_OUT: 'timeout', MEMORY_ERROR: 'killed', RUN_ERROR: 'killed', SURVIVED: 'survived', NO_COVERAGE: 'no-coverage', NON_VIABLE: 'invalid' };
export function parsePitXml(xml: string): Mutant[] {
  return [...xml.matchAll(/<mutation\b([^>]*)>([\s\S]*?)<\/mutation>/g)].map((m) => {
    const tag = (n: string) => unxml(new RegExp(`<${n}>([^<]*)</${n}>`).exec(m[2])?.[1] ?? '');
    const cls = tag('mutatedClass').replace(/\$.*$/, ''), pkg = cls.includes('.') ? `${cls.slice(0, cls.lastIndexOf('.')).replace(/\./g, '/')}/` : '';
    return { file: pkg + tag('sourceFile'), line: Number(tag('lineNumber')) || undefined, mutator: tag('mutator').split('.').pop()!, status: PIT[/\bstatus=['"](\w+)['"]/.exec(m[1])?.[1] ?? ''] ?? 'ignored', ...(tag('description') ? { description: tag('description') } : {}) };
  });
}

/** mutmut's meta file of a source file: each mutant's exit code (1 killed, 0 survived…) and the span of the code it changes. */
const MUTMUT: Record<string, MutantStatus> = { 1: 'killed', 3: 'killed', 37: 'killed', 0: 'survived', 5: 'no-coverage', 33: 'no-coverage', 34: 'ignored', 36: 'timeout', 24: 'timeout', '-24': 'timeout', 152: 'timeout', 255: 'timeout' };
export function parseMutmutMeta(file: string, text: string): Mutant[] {
  const m = JSON.parse(text) as { exit_code_by_key?: Record<string, number | null>; source_span_by_key?: Record<string, number[]> };
  return Object.entries(m.exit_code_by_key ?? {}).filter(([, c]) => c !== null).map(([key, c]) => ({
    file, line: m.source_span_by_key?.[key]?.[0], status: MUTMUT[String(c)] ?? 'invalid',
    // `shop.price.xǁCartǁadd__mutmut_2` is the second mutant of Cart.add
    mutator: key.slice(key.lastIndexOf('.') + 1).replace(/^x[_ǁ]/, '').replace(/ǁ/g, '.').replace(/__mutmut_(\d+)$/, ' #$1'),
  }));
}

/** Infection's JSON log: its mutants by outcome, each with its mutator, file and line. */
const INFECTION: Array<[string, MutantStatus]> = [['killed', 'killed'], ['killedByStaticAnalysis', 'killed'], ['errored', 'killed'], ['timeouted', 'timeout'], ['escaped', 'survived'], ['uncovered', 'no-coverage'], ['syntaxErrors', 'invalid'], ['ignored', 'ignored']];
export function parseInfectionJson(text: string): Mutant[] {
  const r = JSON.parse(text) as Record<string, Array<{ mutator?: { mutatorName?: string; originalFilePath?: string; originalStartLine?: number } }> | undefined>;
  return INFECTION.flatMap(([k, status]) => (Array.isArray(r[k]) ? r[k] : []).map((x) => ({ file: x.mutator?.originalFilePath ?? '', line: x.mutator?.originalStartLine, mutator: x.mutator?.mutatorName ?? '', status })));
}

/** cargo-mutants' outcomes.json: each mutant scenario (the baseline aside), its genre, place and summary. */
const CARGO: Record<string, MutantStatus> = { CaughtMutant: 'killed', MissedMutant: 'survived', Timeout: 'timeout', Unviable: 'invalid' };
export function parseCargoMutants(text: string): Mutant[] {
  const r = JSON.parse(text) as { outcomes?: Array<{ scenario: string | { Mutant?: { file: string; line?: number; span?: { start?: { line?: number } }; genre?: string; name?: string } }; summary: string }> };
  return (r.outcomes ?? []).flatMap((o) => {
    const m = typeof o.scenario === 'object' ? o.scenario.Mutant : undefined;
    return m ? [{ file: m.file, line: m.span?.start?.line ?? m.line, mutator: m.genre ?? '', status: CARGO[o.summary] ?? 'invalid', ...(m.name ? { description: m.name.replace(/^[^:]+:\d+(:\d+)?:\s*/, '') } : {}) }] : [];
  });
}

/** gremlins' JSON output: each file's mutations, with their type and status. */
const GREMLINS: Record<string, MutantStatus> = { KILLED: 'killed', 'TIMED OUT': 'timeout', LIVED: 'survived', 'NOT COVERED': 'no-coverage', 'NOT VIABLE': 'invalid' };
export function parseGremlinsJson(text: string): Mutant[] {
  const r = JSON.parse(text) as { files?: Array<{ file_name: string; mutations?: Array<{ type: string; status: string; line: number }> }> };
  return (r.files ?? []).flatMap((f) => (f.mutations ?? []).map((m) => ({ file: f.file_name, line: m.line, mutator: m.type, status: GREMLINS[m.status] ?? 'ignored' })));
}

/**
 * What go-mutesting prints: a line per mutant (PASS, the tests killed it; FAIL, it survived) naming its copy
 * (`/tmp/go-mutesting-1/shop/price.go.3`), the diff of a survivor before it. Its file is the one of `files` its copy names.
 */
export function parseGoMutesting(text: string, files: string[]): Mutant[] {
  const lines = text.split('\n'), out: Mutant[] = [];
  let line: number | undefined;
  lines.forEach((l, i) => {
    if (l.startsWith('@@ -')) line ??= firstChange(lines, i);
    const m = /^(PASS|FAIL|SKIP) "(.+?)\.\d+"/.exec(l);
    if (!m) return;
    const file = files.find((f) => m[2].endsWith(`/${f.replace(/^\.\//, '')}`)) ?? files.find((f) => f.split('/').pop() === m[2].split('/').pop()) ?? '';
    out.push({ file, ...(line ? { line } : {}), mutator: 'go-mutesting', status: m[1] === 'PASS' ? 'killed' : m[1] === 'FAIL' ? 'survived' : 'ignored' });
    line = undefined;
  });
  return out;
}

/**
 * What mutant prints: each alive mutation as `evil:<subject>:<file>:<line>:<hash>` with its diff from the subject's own
 * first line, and its totals. Mutant does not say where the killed ones were, so they count with no file.
 */
export function parseMutantOutput(text: string): Mutant[] {
  const lines = text.split('\n'), out: Mutant[] = [];
  lines.forEach((l, i) => {
    const m = /^evil:(.+):(.+?\.rb):(\d+):[0-9a-f]+$/.exec(l);
    if (!m) return;
    const hunk = lines.slice(i + 1, i + 4).findIndex((x) => x.startsWith('@@ -'));
    out.push({ file: m[2], line: Number(m[3]) + (hunk >= 0 ? firstChange(lines, i + 1 + hunk) - 1 : 0), mutator: m[1], status: 'survived' });
  });
  const total = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(text)?.[1] ?? 0);
  return [...out, ...Array.from({ length: total('Kills') }, (): Mutant => ({ file: '', mutator: '', status: 'killed' })), ...Array.from({ length: total('Timeouts') }, (): Mutant => ({ file: '', mutator: '', status: 'timeout' }))];
}

const newer = (f: string, since: number) => existsSync(f) && statSync(f).mtimeMs >= since - 1000;
const readOr = (f: string) => { try { return readFileSync(f, 'utf8'); } catch { return undefined; } };

/** What a mutation run's tool reported, by the folder its file names start from; undefined when it wrote nothing this time. */
function reported(plan: TestPlan, root: string): Array<{ dir: string; mutants: Mutant[] }> | undefined {
  const m = plan.mutation!, one = (parse: (text: string) => Mutant[]) => {
    const mutants = newer(m.report, m.since) ? parse(readOr(m.report) ?? '') : undefined;
    // what a tool printed is a report only when it says some mutant: a crash prints too
    return mutants && (mutants.length || !plan.print) ? [{ dir: plan.project, mutants }] : undefined;
  };
  if (m.tool === 'pit') {
    // each module of the build leaves its own, beside its code
    const mods = [plan.project, ...filesIn(plan.project, /^(pom\.xml|build\.gradle(\.kts)?)$/).map(dirname)];
    const found = [...new Set(mods)].flatMap((d) => ['target/pit-reports/mutations.xml', 'build/reports/pitest/mutations.xml'].map((r) => ({ dir: d, f: join(d, r) }))).filter((x) => newer(x.f, m.since));
    return found.length ? found.map((x) => ({ dir: x.dir, mutants: parsePitXml(readOr(x.f) ?? '') })) : undefined;
  }
  if (m.tool === 'mutmut') {
    // mutmut keeps every file it ever ran, each beside its copy: these files' meta, written by this run
    const metas = m.files.map((f) => relative(plan.project, join(root, f)).split('\\').join('/')).filter((f) => newer(join(m.report, `${f}.meta`), m.since));
    return metas.length ? [{ dir: plan.project, mutants: metas.flatMap((f) => { try { return parseMutmutMeta(f, readOr(join(m.report, `${f}.meta`)) ?? ''); } catch { return []; } }) }] : undefined;
  }
  if (m.tool === 'go-mutesting') return one((t) => parseGoMutesting(t, m.files.map((f) => relative(plan.project, join(root, f)).split('\\').join('/'))));
  const parse: Record<Exclude<MutationTool, 'pit' | 'mutmut' | 'go-mutesting'>, (text: string) => Mutant[]> = { stryker: parseStrykerJson, 'stryker-net': parseStrykerJson, infection: parseInfectionJson, 'cargo-mutants': parseCargoMutants, gremlins: parseGremlinsJson, mutant: parseMutantOutput };
  return one(parse[m.tool]);
}

const recordFile = (ws: Pick<Workspace, 'root'>, repo: string) => join(stateDir(ws), 'mutation', `${repo}.json`);
const recorded = (ws: Pick<Workspace, 'root'>, repo: string): MutationReport[] => { try { return (JSON.parse(readFileSync(recordFile(ws, repo), 'utf8')) as { reports: MutationReport[] }).reports; } catch { return []; } };

/**
 * Keeps what a mutation run reported in Laru's state, in place of its build's last: its mutants in the files it was
 * asked to mutate (a tool may report more), their counts by file and each survivor. Undefined when its tool wrote no
 * report this time.
 */
export function recordMutation(w: Workspace, plan: TestPlan): MutationReport | undefined {
  const m = plan.mutation, root = m && w.checkouts?.[m.repo];
  if (!m || !root) return undefined;
  let got: ReturnType<typeof reported>;
  try { got = reported(plan, root); } catch { return undefined; }
  if (!got) return undefined;
  // a tool may name its files from the checkout's real path (`/private/var/…` for `/var/…`)
  const scoped = new Set(m.files), files = new Map<string, MutationCounts>(), survivors: Survivor[] = [], real = realpathSync(root);
  let counts = ZERO;
  for (const { dir, mutants } of got) {
    for (const x of mutants) {
      const file = x.file ? repoPath(within(x.file, real) && x.file !== real ? join(root, relative(real, x.file)) : x.file, dir, root) : '';
      if (file === undefined || (file && !scoped.has(file)) || x.status === 'ignored') continue;
      const one = { ...ZERO, [KEY[x.status]]: 1 };
      counts = add(counts, one);
      if (file) files.set(file, add(files.get(file) ?? ZERO, one));
      if (x.status === 'survived' || x.status === 'no-coverage') survivors.push({ file, ...(x.line ? { line: x.line } : {}), mutator: x.mutator, ...(x.description ? { description: x.description } : {}), ...(x.status === 'no-coverage' ? { uncovered: true } : {}) });
    }
  }
  survivors.sort((a, b) => a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
  const report: MutationReport = { project: relative(root, plan.project).split('\\').join('/'), tool: m.tool, base: m.base, at: Date.now(), files: [...files].map(([file, c]) => ({ file, ...c })).sort((a, b) => a.file.localeCompare(b.file)), survivors, counts };
  const f = recordFile(w, m.repo);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify({ reports: [...recorded(w, m.repo).filter((r) => r.project !== report.project), report] }));
  return report;
}

/** What Laru keeps of a project's mutation testing: each build's last run, all of them together and the workspace's minimum (`policies.mutacion`, none without it). */
export function repoMutation(ws: Pick<Workspace, 'root'> & Partial<Pick<Workspace, 'policies'>>, repo: string): RepoMutation {
  const reports = recorded(ws, repo), counts = reports.reduce((a, r) => add(a, r.counts), ZERO), score = mutationScore(counts), minimum = ws.policies?.mutacion;
  return { repo, reports, counts, ...(score !== undefined ? { score } : {}), ...(minimum !== undefined ? { minimum } : {}), below: minimum !== undefined && score !== undefined && score < minimum };
}

/**
 * The mutation runs of what changed in a project since the reference the map read (or `base`): one per build with
 * changed code. A run starts here: what Laru kept of another reference, or of a build with nothing to mutate now (its
 * changes undone), says nothing of what changed, and goes.
 */
export async function planMutation(ws: Workspace, repo: string, base?: string): Promise<ReturnType<typeof mutationPlan> & { base: string }> {
  const { root, base: from, changed } = await changedSince(ws, repo, base), plan = mutationPlan(ws, repo, [...changed.keys()].filter(isCode), from);
  const now = new Set(plan.plans.map((p) => relative(root, p.project).split('\\').join('/'))), kept = recorded(ws, repo), still = kept.filter((r) => r.base === from && now.has(r.project));
  if (still.length < kept.length) writeFileSync(recordFile(ws, repo), JSON.stringify({ reports: still }));
  return { base: from, ...plan };
}

const TOOL: Record<MutationTool, string> = { stryker: 'Stryker', 'stryker-net': 'Stryker.NET', pit: 'PIT', mutmut: 'mutmut', infection: 'Infection', 'cargo-mutants': 'cargo-mutants', gremlins: 'gremlins', 'go-mutesting': 'go-mutesting', mutant: 'mutant' };
const killedOf = (c: MutationCounts) => { const score = mutationScore(c); return score === undefined ? 'no valid mutant' : `${score}% of ${c.killed + c.timeout + c.survived + c.noCoverage} mutants killed`; };
/** A project's mutation testing in lines, for the CLI and the agent: all of it against the minimum, then one per build with its surviving mutants under it. */
export const mutationLines = (r: RepoMutation, max = 10) => (!r.reports.length ? [] : [
  `${killedOf(r.counts)}${r.minimum !== undefined ? ` (minimum ${r.minimum}%${r.below ? ': below it' : ''})` : ''}`,
  ...r.reports.flatMap((x) => [
    `- ${x.project || '.'}: ${killedOf(x.counts)} (${TOOL[x.tool]}, what changed since ${x.base.slice(0, 7)}, ${new Date(x.at).toISOString().slice(0, 16).replace('T', ' ')})`,
    ...x.survivors.slice(0, max).map((s) => `  - ${s.file || '?'}${s.line ? `:${s.line}` : ''} ${s.mutator}${s.description ? ` (${s.description})` : ''}: ${s.uncovered ? 'no test runs it' : 'survived'}`),
    ...(x.survivors.length > max ? [`  - and ${x.survivors.length - max} more`] : []),
  ]),
]);
