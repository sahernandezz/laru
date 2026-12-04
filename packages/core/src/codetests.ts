/**
 * How a project's own tests did (unit and integration, beside its code), by their newest report: the JUnit XML Maven
 * (surefire, failsafe) and Gradle leave beside the code, and the report Laru asks Vitest or Jest for when it runs them.
 * Each case Laru read from the code takes its state there, and a report older than the test file says so. And how to
 * run them: the project's own tool, on this machine, in its checkout.
 */
import { execFile, type spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { delimiter, dirname, join, relative, resolve, sep } from 'node:path';
import { loadExtraction } from './extract.ts';
import type { LiveTest } from './knowledge/live.ts';
import { stateDir, type Workspace } from './workspace.ts';
import { within } from './registry.ts';

export type CaseStatus = 'passed' | 'failed' | 'skipped';
export interface CaseState { status: CaseStatus; ms?: number; message?: string }
/** A test file's newest report: which, when it was written, whether the file changed after it, each case's state by its name. */
export interface FileState { report: string; at: number; stale: boolean; cases: Record<string, CaseState> }
/** One case as a report says it. */
export interface Reported { file?: string; classname: string; name: string; ms?: number; status: CaseStatus; message?: string }

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const unxml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITY[e] ?? m));
/** A tag's attributes; a value may hold `>`, which XML allows unescaped there. */
const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], unxml(m[2] ?? m[3] ?? '')]));
const TAG = `((?:[^>"']|"[^"]*"|'[^']*')*?)`;
/** What a failure says, without its stack: the lines before the first `at` frame, blank ones dropped. */
const said = (t: string) => t.split(/\n\s+at /)[0].trim().replace(/\n\s*\n/g, '\n').slice(0, 500);

/** The cases of a JUnit XML report (Maven, Gradle, Vitest's junit reporter), and when it was written when it says. */
export function parseJunit(xml: string): { at?: number; cases: Reported[] } {
  const suite = new RegExp(`<testsuite\\b${TAG}>`).exec(xml);
  // Gradle and Maven write it in UTC with no zone: read as local time it lands hours off, in the future west of Greenwich
  const ts = suite ? attrs(suite[1]).timestamp ?? '' : '';
  const at = ts ? Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(ts) ? ts : `${ts}Z`) : NaN;
  const cases: Reported[] = [];
  for (const m of xml.matchAll(new RegExp(`<testcase\\b${TAG}(\\/>|>([\\s\\S]*?)<\\/testcase>)`, 'g'))) {
    const a = attrs(m[1]), body = m[3] ?? '';
    const bad = new RegExp(`<(failure|error)\\b${TAG}(?:\\/>|>([\\s\\S]*?)<\\/\\1>)`).exec(body);
    const skip = new RegExp(`<skipped\\b${TAG}\\/?>`).exec(body);
    const status: CaseStatus = bad ? 'failed' : skip ? 'skipped' : 'passed';
    // a skip may say why (JUnit 5, Laru's contract tests)
    const message = bad ? said(attrs(bad[2]).message || unxml((bad[3] ?? '').replace(/<!\[CDATA\[|\]\]>/g, ''))) : skip ? said(attrs(skip[1]).message ?? '') : '';
    cases.push({ classname: a.classname ?? '', name: a.name ?? '', ...(a.time ? { ms: Math.round(Number(a.time) * 1000) } : {}), status, ...(message ? { message } : {}), ...(a.file ? { file: a.file } : {}) });
  }
  return { ...(Number.isFinite(at) ? { at } : {}), cases };
}

/** The cases of Jest's JSON report (`--json`): each file's assertions with their suites, state and first failure line. */
export function parseJestJson(text: string): { at?: number; cases: Reported[] } {
  const r = JSON.parse(text) as { startTime?: number; testResults?: Array<{ name: string; assertionResults?: Array<{ ancestorTitles?: string[]; title: string; status: string; duration?: number | null; failureMessages?: string[] }> }> };
  return {
    ...(r.startTime ? { at: r.startTime } : {}),
    cases: (r.testResults ?? []).flatMap((f) => (f.assertionResults ?? []).map((x): Reported => ({
      file: f.name, classname: f.name, name: [...(x.ancestorTitles ?? []), x.title].join(' > '),
      status: x.status === 'passed' ? 'passed' : x.status === 'failed' ? 'failed' : 'skipped',
      ...(typeof x.duration === 'number' ? { ms: x.duration } : {}), ...(x.failureMessages?.[0] ? { message: said(x.failureMessages[0]) } : {}),
    }))),
  };
}

/** The cases of a .NET TRX report (`dotnet test --logger trx`): each result by its test's class and method. */
export function parseTrx(xml: string): { at?: number; cases: Reported[] } {
  const cls = new Map([...xml.matchAll(/<UnitTest\b[^>]*\bid="([^"]+)"[^>]*>[\s\S]*?<TestMethod\b[^>]*\bclassName="([^"]+)"[^>]*\bname="([^"]+)"/g)].map((m) => [m[1], { classname: m[2], name: m[3] }]));
  const cases = [...xml.matchAll(/<UnitTestResult\b([^>]*?)(?:\/>|>([\s\S]*?)<\/UnitTestResult>)/g)].map((m): Reported => {
    const a = attrs(m[1]), t = cls.get(a.testId ?? ''), out = a.outcome ?? '';
    const d = /^(\d+):(\d+):([\d.]+)$/.exec(a.duration ?? '');
    const message = /<Message>([\s\S]*?)<\/Message>/.exec(m[2] ?? '')?.[1];
    return { classname: t?.classname ?? '', name: t?.name ?? a.testName ?? '', status: out === 'Passed' ? 'passed' : out === 'Failed' ? 'failed' : 'skipped', ...(d ? { ms: Math.round(((Number(d[1]) * 60 + Number(d[2])) * 60 + Number(d[3])) * 1000) } : {}), ...(message ? { message: said(unxml(message)) } : {}) };
  });
  const at = Date.parse(/<Times\b[^>]*\bfinish="([^"]+)"/.exec(xml)?.[1] ?? '');
  return { ...(Number.isFinite(at) ? { at } : {}), cases };
}

/** The cases of RSpec's JSON formatter (`--format json`): each example by its file, its description and its status. */
export function parseRspecJson(text: string): { at?: number; cases: Reported[] } {
  const r = JSON.parse(text) as { examples?: Array<{ file_path?: string; description?: string; full_description?: string; status?: string; run_time?: number; exception?: { message?: string } }> };
  return { cases: (r.examples ?? []).map((e) => ({ file: (e.file_path ?? '').replace(/^\.\//, ''), classname: (e.file_path ?? '').replace(/^\.\//, ''), name: e.description ?? e.full_description ?? '', status: e.status === 'passed' ? 'passed' : e.status === 'failed' ? 'failed' : 'skipped', ...(e.run_time !== undefined ? { ms: Math.round(e.run_time * 1000) } : {}), ...(e.exception?.message ? { message: said(e.exception.message) } : {}) })) };
}

/** `go test -json`'s events, as cases: each test's last action, with what it printed when it failed. */
export function goJsonCases(lines: string[]): Reported[] {
  const out = new Map<string, Reported>(), printed = new Map<string, string[]>();
  for (const l of lines) {
    let e: { Action?: string; Package?: string; Test?: string; Elapsed?: number; Output?: string };
    try { e = JSON.parse(l); } catch { continue; }
    if (!e.Test) continue;
    const key = `${e.Package}/${e.Test}`;
    if (e.Action === 'output' && e.Output) (printed.get(key) ?? printed.set(key, []).get(key)!).push(e.Output);
    if (e.Action === 'pass' || e.Action === 'fail' || e.Action === 'skip') out.set(key, { classname: e.Package ?? '', name: e.Test, status: e.Action === 'pass' ? 'passed' : e.Action === 'fail' ? 'failed' : 'skipped', ...(e.Elapsed !== undefined ? { ms: Math.round(e.Elapsed * 1000) } : {}), ...(e.Action === 'fail' ? { message: said((printed.get(key) ?? []).filter((o) => !/^\s*(=== (RUN|PAUSE|CONT|NAME)|--- (FAIL|PASS|SKIP))\b/.test(o)).join('')) } : {}) });
  }
  return [...out.values()];
}

/** `cargo test`'s lines, as cases: each `test path::name ... ok`, its file the binary it ran in (`Running tests/api.rs`). */
export function cargoCases(lines: string[]): Reported[] {
  const out: Reported[] = [];
  let bin = '';
  for (const l of lines) {
    const r = /^\s*Running (?:unittests )?(\S+)/.exec(l);
    if (r) { bin = r[1]; continue; }
    const t = /^test (\S+) \.\.\. (ok|FAILED|ignored)\b/.exec(l);
    if (t) out.push({ classname: bin, name: t[1], status: t[2] === 'ok' ? 'passed' : t[2] === 'FAILED' ? 'failed' : 'skipped' });
  }
  return out;
}

// a line break kept as one, which an attribute would otherwise turn into a space
const esc = (s: string) => s.replace(/[&<>"\n]/g, (c) => `&${({ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', '\n': '#10' } as Record<string, string>)[c]};`);
/** Cases written as a JUnit report, where Laru reads every run's: what a tool without one of its own said in its output. */
export const junitXml = (cases: Reported[], at = Date.now()) => `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="laru" timestamp="${new Date(at).toISOString()}" tests="${cases.length}">\n${cases.map((c) => `  <testcase classname="${esc(c.classname)}" name="${esc(c.name)}"${c.ms !== undefined ? ` time="${c.ms / 1000}"` : ''}>${c.status === 'failed' ? `<failure message="${esc(c.message ?? '')}"/>` : c.status === 'skipped' ? `<skipped${c.message ? ` message="${esc(c.message)}"` : ''}/>` : ''}</testcase>`).join('\n')}\n</testsuite>\n`;

/** A case's name as reports write it, plain: no parameters (`login(String)`), no repetition (`[2]`), any case. */
const norm = (s: string) => s.replace(/\s*\[\d+\]$/, '').replace(/\(.*\)$/, '').trim().toLowerCase();

/**
 * Each case Laru read from the code with its state in a report: by its method or its `it`'s text, or its title
 * (@DisplayName, which a report may write instead). A case played several times (parameterized) failed if any did.
 */
export function statesOf(cases: LiveTest['cases'], reported: Reported[]): Record<string, CaseState> {
  const out: Record<string, CaseState> = {};
  for (const c of cases) {
    const keys = [c.name, c.title].filter((k): k is string => Boolean(k)).map(norm);
    // a JavaScript case comes after its suites (`UserService > debería…`), and its own words may hold ` > ` too
    const hits = reported.filter((r) => { const n = norm(r.name); return keys.some((k) => n === k || n.endsWith(` > ${k}`) || n.endsWith(`::${k}`)); });
    if (!hits.length) continue;
    const failed = hits.find((h) => h.status === 'failed'), ms = hits.reduce((n, h) => n + (h.ms ?? 0), 0);
    out[c.name] = { status: failed ? 'failed' : hits.every((h) => h.status === 'skipped') ? 'skipped' : 'passed', ...(hits.some((h) => h.ms !== undefined) ? { ms } : {}), ...(failed?.message ? { message: failed.message } : {}) };
  }
  return out;
}

const JAVA_BUILD = ['pom.xml', 'build.gradle', 'build.gradle.kts'];
type TestLang = 'jvm' | 'js' | 'python' | 'go' | 'dotnet' | 'ruby' | 'php' | 'rust';
/** A test file's language, and the files that make a folder its project. */
const LANGS: Array<[RegExp, TestLang, (names: string[]) => boolean]> = [
  [/\.py$/, 'python', (n) => n.some((x) => /^(pyproject\.toml|setup\.py|setup\.cfg|pytest\.ini|tox\.ini|requirements[\w.-]*\.txt)$/.test(x))],
  [/_test\.go$/, 'go', (n) => n.includes('go.mod')],
  [/\.(cs|fs|vb)$/, 'dotnet', (n) => n.some((x) => /\.(cs|fs|vb)proj$/.test(x))],
  [/\.rb$/, 'ruby', (n) => n.includes('Gemfile')],
  [/\.php$/, 'php', (n) => n.includes('composer.json')],
  [/\.rs$/, 'rust', (n) => n.includes('Cargo.toml')],
];
/**
 * How a tool starts on every system: on Windows npx, npm, pnpm, yarn, mvn and gradle are .cmd scripts that spawn alone
 * cannot run (it ends with ENOENT, 127); cross-spawn finds them on the PATH and quotes their arguments for cmd. Elsewhere
 * it is spawn itself.
 */
const launch = createRequire(import.meta.url)('cross-spawn') as typeof spawn;

/**
 * A build tool's step: the project's wrapper when it has one (`mvnw`, `gradlew`), as this system runs it (`sh mvnw` here;
 * `mvnw.cmd` or `gradlew.bat` on Windows, which has no `sh`), else the tool on the PATH. `platform`, `has`: Windows in a test.
 */
export function toolStep(wrapper: string | undefined, tool: string, args: string[], platform: NodeJS.Platform = process.platform, has: (f: string) => boolean = existsSync): { cmd: string; args: string[] } {
  if (!wrapper) return { cmd: tool, args };
  if (platform !== 'win32') return { cmd: 'sh', args: [wrapper, ...args] };
  const win = [`${wrapper}.cmd`, `${wrapper}.bat`].find(has);
  return win ? { cmd: win, args } : { cmd: tool, args };
}

/** The nearest folder, from a file up to its checkout, that the test says is its project. */
function projectWhere(checkout: string, file: string, is: (names: string[]) => boolean): string | undefined {
  for (let d = dirname(file); within(d, checkout); d = dirname(d)) {
    try { if (is(readdirSync(d))) return d; } catch { /* gone */ }
    if (within(checkout, d)) break;
  }
  return undefined;
}
/** A JVM test's source set and class, from where it lives (`src/test/java/com/x/FooTest.java` is `test`, `com.x.FooTest`). */
const JVM_TEST = /(?:^|\/)src\/([\w-]+)\/(?:java|kotlin)\/(.+)\.(?:java|kt)$/;
/** The folder of the nearest of `builds` above a file, up to its checkout: the project its tests belong to. */
function projectOf(checkout: string, file: string, builds: string[]): string | undefined {
  for (let d = dirname(file); within(d, checkout); d = dirname(d)) {
    if (builds.some((b) => existsSync(join(d, b)))) return d;
    if (within(checkout, d)) break;
  }
  return undefined;
}
/** The first of `name` from a folder up to the checkout (a build tool's wrapper: `mvnw`, `gradlew`), or the first folder `name` says yes to. */
function upward(from: string, checkout: string, name: string | ((dir: string) => boolean)): string | undefined {
  for (let d = from; within(d, checkout); d = dirname(d)) {
    if (typeof name === 'string' ? existsSync(join(d, name)) : name(d)) return typeof name === 'string' ? join(d, name) : d;
    if (within(checkout, d)) break;
  }
  return undefined;
}
const posix = (p: string) => p.split(sep).join('/');
const newestFirst = (files: string[]) => files.filter((f) => existsSync(f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
/** Where Laru keeps the reports it asked a JavaScript runner for, one per run, of a project of a repo. */
export const reportsDir = (ws: Pick<Workspace, 'root'>, repo: string, dir: string) => join(stateDir(ws), 'test-reports', repo, (dir || '_').replace(/[\\/]/g, '~'));
/** Reports kept per project: a run's report holds only the files it ran, so a file's newest may be a few runs back. */
const KEEP = 20;

/** Whether a reported case is of one test file, as each language's report names it. */
function caseOf(lang: TestLang, project: string, rel: string, abs: string): (r: Reported) => boolean {
  const stem = rel.split('/').pop()!.replace(/\.\w+$/, '');
  if (lang === 'python') { const mod = rel.replace(/\.py$/, '').split('/').join('.'); return (r) => r.file?.endsWith(rel) || r.classname === mod || r.classname.startsWith(`${mod}.`); }
  if (lang === 'go') {
    const mod = (() => { try { return /^module\s+(\S+)/m.exec(readFileSync(join(project, 'go.mod'), 'utf8'))?.[1] ?? ''; } catch { return ''; } })(), pkg = posix(dirname(rel));
    const want = pkg === '.' ? mod : `${mod}/${pkg}`;
    return (r) => r.classname === want;
  }
  if (lang === 'dotnet') return (r) => r.classname.split('.').pop() === stem;
  if (lang === 'ruby') return (r) => r.file === rel;
  if (lang === 'php') return (r) => r.file === abs || (r.file ?? '').endsWith(`/${rel}`) || r.classname.split('\\').pop() === stem;
  // Rust: an integration test file is its own binary; a unit test runs in the crate's, named by its module's path
  return (r) => r.classname === rel || (/(^|\/)src\/(lib|main)\.rs$/.test(r.classname) && rel.startsWith('src/') && (stem === 'lib' || stem === 'main' ? !r.name.includes('::') || r.name.startsWith('tests::') : r.name.split('::')[0] === stem));
}

/** A test file's newest report and its cases, or nothing when no report of it exists. */
function reportOf(ws: Workspace, repo: string, checkout: string, path: string): { report: string; at: number; cases: Reported[] } | undefined {
  const abs = join(checkout, path), jvm = JVM_TEST.exec(path);
  if (jvm) {
    const project = projectOf(checkout, abs, JAVA_BUILD);
    if (!project) return undefined;
    const cls = jvm[2].replace(/\//g, '.'), results = join(project, 'build', 'test-results');
    const report = newestFirst([
      join(project, 'target', 'surefire-reports', `TEST-${cls}.xml`), join(project, 'target', 'failsafe-reports', `TEST-${cls}.xml`),
      ...(existsSync(results) ? readdirSync(results).map((task) => join(results, task, `TEST-${cls}.xml`)) : []),
    ])[0];
    if (!report) return undefined;
    const r = parseJunit(readFileSync(report, 'utf8'));
    return { report, at: r.at ?? statSync(report).mtimeMs, cases: r.cases };
  }
  const other = LANGS.find(([re]) => re.test(path));
  if (other) {
    const project = projectWhere(checkout, abs, other[2]);
    if (!project) return undefined;
    const rel = posix(relative(project, abs)), own = reportsDir(ws, repo, posix(relative(checkout, project))), mine = caseOf(other[1], project, rel, abs);
    for (const report of newestFirst(existsSync(own) ? readdirSync(own).map((f) => join(own, f)) : [])) {
      let r: { at?: number; cases: Reported[] };
      try { const t = readFileSync(report, 'utf8'); r = report.endsWith('.trx') ? parseTrx(t) : report.endsWith('.json') ? parseRspecJson(t) : parseJunit(t); } catch { continue; }
      const cases = r.cases.filter(mine);
      if (cases.length) return { report, at: r.at ?? statSync(report).mtimeMs, cases };
    }
    return undefined;
  }
  const project = projectOf(checkout, abs, ['package.json']);
  if (!project) return undefined;
  const rel = posix(relative(project, abs)), own = reportsDir(ws, repo, posix(relative(checkout, project)));
  const mine = (r: Reported) => r.classname === rel || r.file === abs || r.classname === abs || abs.endsWith(`/${r.classname}`);
  for (const report of newestFirst([...(existsSync(own) ? readdirSync(own).map((f) => join(own, f)) : []), join(project, 'junit.xml')])) {
    let r: { at?: number; cases: Reported[] };
    try { r = report.endsWith('.json') ? parseJestJson(readFileSync(report, 'utf8')) : parseJunit(readFileSync(report, 'utf8')); } catch { continue; }
    const cases = r.cases.filter(mine);
    if (cases.length) return { report, at: r.at ?? statSync(report).mtimeMs, cases };
  }
  return undefined;
}

/** Test files with their state in their newest report; a file with no report, or of no checkout here, comes back as it was. */
export function withStates<T extends Pick<LiveTest, 'file' | 'cases'>>(ws: Workspace, files: T[]): Array<T & { state?: FileState }> {
  return files.map((f) => {
    const i = f.file.indexOf(':'), repo = f.file.slice(0, i), path = f.file.slice(i + 1), checkout = i > 0 ? ws.checkouts[repo] : undefined;
    if (!checkout || !existsSync(checkout)) return f;
    let got: ReturnType<typeof reportOf>;
    try { got = reportOf(ws, repo, checkout, path); } catch { return f; }
    if (!got) return f;
    const abs = join(checkout, path), changed = existsSync(abs) ? statSync(abs).mtimeMs : 0;
    return { ...f, state: { report: got.report, at: got.at, stale: changed > got.at + 1000, cases: statesOf(f.cases, got.cases) } };
  });
}

/**
 * How to run some test files of one project: its folder, the commands in order, and a config file to write first
 * (Vitest's), then remove. `name` is the project as the screens say it (`repo:folder`).
 */
export interface TestPlan { project: string; name: string; tool: 'maven' | 'gradle' | 'vitest' | 'jest' | 'pytest' | 'go' | 'dotnet' | 'rspec' | 'minitest' | 'phpunit' | 'cargo' | 'act' | 'gitlab-ci-local' | MutationTool;
  /** a tool with no report of its own: what it prints is read into one (`go test -json`, `cargo test`) */
  parse?: { kind: 'go-json' | 'cargo'; to: string }; files: string[]; steps: Array<{ cmd: string; args: string[] }>; write?: { path: string; text: string }; reports?: string; env?: Record<string, string>; note?: string;
  /** what it prints, kept as it is in this file: the report of a mutation tool that writes none (`mutant`, `go-mutesting`), Gradle's dependency tree */
  print?: string;
  /** a mutation run of what changed in a project since `base`: its tool, the files it mutates (from the checkout) and where its report lands (a file, or the build's folder its tool writes in), when it started */
  mutation?: { repo: string; tool: MutationTool; base: string; files: string[]; report: string; since: number } }
/** The mutation tool of each ecosystem. */
export type MutationTool = 'stryker' | 'stryker-net' | 'pit' | 'mutmut' | 'infection' | 'cargo-mutants' | 'gremlins' | 'go-mutesting' | 'mutant';

/** The JDK a JVM project asks for, as an IDE would: another one may not build it (Lombok on a newer Java writes no getters). */
function javaEnv(project: string): Pick<TestPlan, 'env' | 'note'> {
  const want = javaOf(project), jdk = want ? jdks().get(want) : undefined;
  return jdk ? { env: { JAVA_HOME: jdk, PATH: `${join(jdk, 'bin')}${delimiter}${process.env.PATH ?? ''}` }, note: `Java ${want}, el que pide el proyecto: ${jdk}` }
    : want ? { note: `El proyecto pide Java ${want} y esta máquina no lo tiene: se usa el que haya por defecto` } : {};
}
/** Its dependencies, when they are not installed: its lock's own tool; npm ci refuses a lock out of step with package.json, install follows it where it can and --no-save leaves it as it is. */
const installSteps = (project: string) => (existsSync(join(project, 'node_modules')) ? [] : [existsSync(join(project, 'pnpm-lock.yaml')) ? { cmd: 'pnpm', args: ['install', '--frozen-lockfile'] }
  : existsSync(join(project, 'yarn.lock')) ? { cmd: 'yarn', args: ['install', '--frozen-lockfile'] } : { cmd: 'npm', args: ['install', '--no-save'] }]);

const major = (v?: string) => { const m = v?.match(/^(?:1\.)?(\d+)/); return m ? Number(m[1]) : undefined; };
/** The Java a JVM project asks for: Maven's compiler release, java.version or source; Gradle's toolchain or compatibility. */
export function javaOf(project: string): number | undefined {
  if (existsSync(join(project, 'pom.xml'))) {
    const x = readFileSync(join(project, 'pom.xml'), 'utf8');
    const prop = (name: string, depth = 0): string | undefined => { const tag = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), v = x.match(new RegExp(`<${tag}>\\s*([^<\\s]+)\\s*</`))?.[1]; const ref = v?.match(/^\$\{(.+)\}$/); return ref ? (depth < 5 ? prop(ref[1], depth + 1) : undefined) : v; };
    return ['maven.compiler.release', 'java.version', 'maven.compiler.source', 'release', 'source'].map((n) => major(prop(n))).find(Boolean);
  }
  const f = ['build.gradle.kts', 'build.gradle'].map((b) => join(project, b)).find(existsSync);
  const x = f ? readFileSync(f, 'utf8') : '';
  return major(x.match(/JavaLanguageVersion\.of\(\s*(\d+)\s*\)/)?.[1] ?? x.match(/JavaVersion\.VERSION_(?:1_)?(\d+)/)?.[1] ?? x.match(/(?:source|target)Compatibility\s*=\s*['"]?(1\.\d+|\d+)/)?.[1]);
}
/** Where JDKs are installed: macOS's, Linux's, Homebrew's, SDKMAN's, asdf's and IntelliJ's. */
const JDK_ROOTS = ['/Library/Java/JavaVirtualMachines', join(homedir(), 'Library/Java/JavaVirtualMachines'), '/usr/lib/jvm', '/opt/homebrew/opt', '/usr/local/opt', join(homedir(), '.sdkman/candidates/java'), join(homedir(), '.asdf/installs/java'), join(homedir(), '.jdks')];
/** The newest JDK of each major version this machine has, by its `release` file. */
export function jdks(roots = JDK_ROOTS): Map<number, string> {
  const found: Array<{ v: string; home: string }> = [];
  for (const r of roots.filter((x) => existsSync(x))) {
    for (const d of readdirSync(r)) {
      const home = [join(r, d, 'Contents', 'Home'), join(r, d, 'libexec', 'openjdk.jdk', 'Contents', 'Home'), join(r, d)].find((h) => existsSync(join(h, 'release')) && existsSync(join(h, 'bin')));
      const v = home && readFileSync(join(home, 'release'), 'utf8').match(/^JAVA_VERSION="([^"]+)"/m)?.[1];
      if (home && v) found.push({ v, home });
    }
  }
  found.sort((a, b) => b.v.localeCompare(a.v, undefined, { numeric: true }));
  const out = new Map<number, string>();
  for (const j of found) { const m = major(j.v); if (m && !out.has(m)) out.set(m, j.home); }
  return out;
}

/** What `ng test` runs for a file of an Angular workspace: the builder of the project whose root holds it, its name and root. */
function ngTestOf(project: string, rel: string): { builder: string; name?: string; root: string } | undefined {
  const file = join(project, 'angular.json');
  if (!existsSync(file)) return undefined;
  let a: { projects?: Record<string, { root?: string; architect?: Record<string, { builder?: string }>; targets?: Record<string, { builder?: string }> }> };
  try { a = JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; }
  const all = Object.entries(a.projects ?? {}), mine = all.filter(([, p]) => !p.root || rel.startsWith(`${p.root.replace(/\/$/, '')}/`)).sort(([, x], [, y]) => (y.root ?? '').length - (x.root ?? '').length)[0];
  const builder = mine && (mine[1].architect ?? mine[1].targets)?.test?.builder;
  return builder ? { builder, root: (mine[1].root ?? '').replace(/\/$/, ''), ...(all.length > 1 ? { name: mine[0] } : {}) } : undefined;
}

/**
 * How to run test files, one plan per project they belong to, with the project's own tool on this machine: Maven or
 * Gradle (their reports are written beside the code), Vitest (through `ng test` when Angular's own builder runs it,
 * else itself) or Jest, which write a report where Laru reads it. Dependencies not installed yet are installed first, as
 * the project's lock file says. Throws, in words, when Laru cannot tell how.
 */
export function testPlan(ws: Workspace, files: string[]): TestPlan[] {
  const groups = new Map<string, { repo: string; checkout: string; jvm: boolean; lang: TestLang; files: Array<{ file: string; path: string; abs: string }> }>();
  for (const file of files) {
    const i = file.indexOf(':'), repo = file.slice(0, i), path = file.slice(i + 1), checkout = i > 0 ? ws.checkouts[repo] : undefined;
    if (!checkout || !existsSync(checkout)) throw new Error(`${repo || file} is not cloned on this machine`);
    const abs = join(checkout, path), jvm = JVM_TEST.test(path), other = jvm ? undefined : LANGS.find(([re]) => re.test(path));
    const project = other ? projectWhere(checkout, abs, other[2]) : projectOf(checkout, abs, jvm ? JAVA_BUILD : ['package.json']);
    if (!project) throw new Error(jvm ? `${path} is in no Maven or Gradle project` : other ? `${path} is in no ${other[1]} project` : `${path} is in no project with a package.json`);
    const lang: TestLang = jvm ? 'jvm' : other ? other[1] : 'js';
    const g = groups.get(`${lang}:${project}`) ?? groups.set(`${lang}:${project}`, { repo, checkout, jvm, lang, files: [] }).get(`${lang}:${project}`)!;
    g.files.push({ file, path, abs });
  }
  return [...groups].map(([key, g]): TestPlan => {
    const project = key.slice(key.indexOf(':') + 1);
    const dir = posix(relative(g.checkout, project)), base = { project, name: `${g.repo}:${dir || '.'}`, files: g.files.map((f) => f.file) };
    if (g.lang !== 'jvm' && g.lang !== 'js') return otherPlan(ws, g.repo, g.lang, project, dir, base, g.files);
    if (g.jvm) {
      const tests = g.files.map((f) => { const m = JVM_TEST.exec(f.path)!; return { set: m[1], cls: m[2].replace(/\//g, '.') }; });
      const java = javaEnv(project);
      const simple = (cls: string) => cls.split('.').at(-1)!;
      if (existsSync(join(project, 'pom.xml'))) {
        // an integration test (*IT) is failsafe's, in verify; the others surefire's, in test
        const its = tests.filter((t) => /IT$/.test(simple(t.cls))).map((t) => simple(t.cls)), units = tests.map((t) => simple(t.cls)).filter((c) => !its.includes(c));
        const wrapper = upward(project, g.checkout, 'mvnw');
        const args = ['-B', its.length ? 'verify' : 'test', `-Dtest=${units.join(',') || 'none'}`, '-Dsurefire.failIfNoSpecifiedTests=false', ...(its.length ? [`-Dit.test=${its.join(',')}`, '-Dfailsafe.failIfNoSpecifiedTests=false'] : [])];
        return { ...base, ...java, tool: 'maven', steps: [toolStep(wrapper, 'mvn', args)] };
      }
      // Gradle runs each source set's tests with its task: src/test is `test`, src/integrationTest is `integrationTest`
      const sets = [...new Set(tests.map((t) => t.set))], wrapper = upward(project, g.checkout, 'gradlew');
      const args = sets.flatMap((s) => [s, ...tests.filter((t) => t.set === s).flatMap((t) => ['--tests', t.cls])]);
      return { ...base, ...java, tool: 'gradle', steps: [toolStep(wrapper, 'gradle', args)] };
    }
    const pkg = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8')) as { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const deps = { ...pkg.dependencies, ...pkg.devDependencies }, rels = g.files.map((f) => posix(relative(project, f.abs)));
    const reports = reportsDir(ws, g.repo, dir), report = join(reports, String(Date.now()));
    const install = installSteps(project);
    if (deps.vitest) {
      const ng = ngTestOf(project, rels[0]);
      // Angular's own builder runs Vitest itself, from its options: these files, and the junit report first, where Laru reads it
      if (ng?.builder === '@angular/build:unit-test') {
        const inside = (rel: string) => (ng.root ? posix(relative(ng.root, rel)) : rel);
        return { ...base, tool: 'vitest', reports, steps: [...install, { cmd: 'npx', args: ['ng', 'test', ...(ng.name ? [ng.name] : []), '--no-watch', '--reporters=junit', '--reporters=default', `--output-file=${report}.xml`, ...rels.map((r) => `--include=${inside(r)}`)] }] };
      }
      // any other (Analog's starts Vitest with the project's config and adds nothing): Vitest itself, with the project's config,
      // only these files and Laru's report
      const own = ['vitest.config.ts', 'vitest.config.mts', 'vitest.config.js', 'vitest.config.mjs', 'vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs'].find((f) => existsSync(join(project, f)));
      const config = join(project, '.laru-vitest.config.mts');
      const text = [
        '// Written by Laru to run these tests with a JUnit report, and removed when they end.',
        ...(own ? [`import base from ${JSON.stringify(`./${own}`)};`, "const b = typeof base === 'function' ? await base({ mode: 'test', command: 'serve' }) : base;"] : ['const b = {};']),
        `export default { ...b, test: { ...(b.test ?? {}), include: ${JSON.stringify(rels)}, reporters: ['default', 'junit'], outputFile: { ...(b.test?.outputFile ?? {}), junit: ${JSON.stringify(`${report}.xml`)} } } };`,
        '',
      ].join('\n');
      return { ...base, tool: 'vitest', steps: [...install, { cmd: 'npx', args: ['vitest', 'run', `--config=${config}`] }], write: { path: config, text }, reports, ...(ng?.builder.startsWith('@analogjs/') ? { env: { TEST: 'true' } } : {}) };
    }
    if (deps.jest) return { ...base, tool: 'jest', steps: [...install, { cmd: 'npx', args: ['jest', '--ci', '--json', `--outputFile=${report}.json`, ...rels] }], reports };
    throw new Error(`${base.name} uses neither Vitest nor Jest: Laru cannot run its tests yet`);
  });
}

/** The reactor a Maven module is built in: up from it while the pom above lists it among its modules. */
function reactorOf(project: string, checkout: string): string {
  let root = project;
  for (let d = dirname(project); (d === checkout || d.startsWith(checkout + sep)) && existsSync(join(d, 'pom.xml')); d = dirname(d)) {
    const pom = readFileSync(join(d, 'pom.xml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    if (![...pom.matchAll(/<module>\s*([^<]+?)\s*<\/module>/g)].some((m) => resolve(d, m[1]) === root)) break;
    root = d;
  }
  return root;
}

/**
 * How to resolve a JVM build's whole dependency tree with its own tool, into `to` (Laru's state, out of the code): Maven's
 * dependency:tree, which needs no artifact built (a sibling module of its reactor is not installed: it is resolved from
 * the reactor root, `-pl` the module `-am`, whose tree is written last), Gradle's dependencies of the classpath it runs
 * with (what it prints). Null when the folder is neither.
 */
export function treePlan(repo: string, checkout: string, project: string, to: string): TestPlan | null {
  const base = { project, name: `${repo}:${posix(relative(checkout, project)) || '.'}`, files: [] as string[], ...javaEnv(project) };
  if (existsSync(join(project, 'pom.xml'))) {
    const root = reactorOf(project, checkout), wrapper = upward(project, checkout, 'mvnw');
    const args = ['-B', '-q', ...(root === project ? [] : ['-f', join(root, 'pom.xml'), '-pl', posix(relative(root, project)), '-am']), 'dependency:tree', `-DoutputFile=${to}`];
    return { ...base, tool: 'maven', steps: [toolStep(wrapper, 'mvn', args)] };
  }
  const build = ['build.gradle', 'build.gradle.kts'].map((f) => join(project, f)).find((f) => existsSync(f));
  if (!build) return null;
  // the java plugin's every configuration: what it runs with, what only compiles it (Lombok, an annotation processor) and
  // what only its tests use, as Maven's tree has every scope. Android's runs per variant and Kotlin Multiplatform's per
  // target, each with many: their runtime one.
  // ponytail: release and the `jvm` target; a flavored variant (freeRelease) or another target's name fails, and says so
  const text = readFileSync(build, 'utf8');
  const conf = /com\.android\.(?:application|library)|android[-.](?:application|library)\b/.test(text) ? 'releaseRuntimeClasspath' : /multiplatform/i.test(text) ? 'jvmRuntimeClasspath' : undefined;
  const wrapper = upward(project, checkout, 'gradlew'), args = ['-q', 'dependencies', ...(conf ? ['--configuration', conf] : [])];
  return { ...base, tool: 'gradle', print: to, steps: [toolStep(wrapper, 'gradle', args)] };
}

/** Where Laru keeps the coverage report of a build whose tests it ran with coverage, when its tool does not leave it in the build's own folder: beside its test reports, out of its code. */
export const coverageDir = (ws: Pick<Workspace, 'root'>, repo: string, dir: string) => join(stateDir(ws), 'coverage', repo, (dir || '_').replace(/[\\/]/g, '~'));
// ponytail: one JaCoCo for every Maven project; a Java newer than it knows needs the next one here
const JACOCO = 'org.jacoco:jacoco-maven-plugin:0.8.13';
/** Applied to every Gradle project that builds Java: JaCoCo, its report after the tests, in XML where Laru reads it. */
const GRADLE_JACOCO = [
  '// Written by Laru to measure the coverage of these tests, and removed when they end.',
  // each call names its project: bare, inside these closures, they resolve to the script's Gradle, not the Project
  "allprojects { p -> p.plugins.withId('java') { p.apply plugin: 'jacoco'; p.tasks.named('test') { finalizedBy 'jacocoTestReport' }; p.tasks.named('jacocoTestReport') { reports { xml.required = true } } } }",
  '',
].join('\n');

/** Why Laru could not measure a build, by a code the pages say in their language. */
export type CoverageSkip = { name: string; key: string; why: string };
/** Where a command is on this machine: on its PATH, or in the folder its tool installs to (`~/.cargo/bin`, `~/go/bin`, `~/.dotnet/tools`), which an app opened from the desktop may not have on its PATH. */
export const onPath = (cmd: string) => [...(process.env.PATH ?? '').split(delimiter), join(homedir(), '.cargo', 'bin'), join(homedir(), 'go', 'bin'), join(homedir(), '.dotnet', 'tools')].filter(Boolean).map((d) => join(d, cmd)).find((f) => existsSync(f));
const read = (f: string) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };

/** Folders a build's walk never enters: dependencies, outputs, environments and hidden ones. */
const NOT_BUILD = /^(node_modules|target|build|dist|coverage|vendor|bin|obj|TestResults|venv|mutants|\.[\w.-]+)$/;
/** Each build of a checkout by its ecosystem, by the files that make a folder one; one inside another of the same is its module (npm's are each their own). */
function ecosystemBuilds(checkout: string): Array<{ dir: string; eco: string }> {
  const MARK: Array<[string, (names: string[]) => boolean]> = [
    ['maven', (n) => n.includes('pom.xml')], ['gradle', (n) => n.some((x) => /^(build|settings)\.gradle(\.kts)?$/.test(x))], ['npm', (n) => n.includes('package.json')],
    ['go', (n) => n.includes('go.mod')], ['dotnet', (n) => n.some((x) => /\.(sln|csproj|fsproj|vbproj)$/.test(x))], ['python', (n) => n.some((x) => /^(pyproject\.toml|setup\.py|setup\.cfg|requirements[\w.-]*\.txt)$/.test(x))],
    ['ruby', (n) => n.includes('Gemfile')], ['php', (n) => n.includes('composer.json')], ['rust', (n) => n.includes('Cargo.toml')],
  ];
  const builds: Array<{ dir: string; eco: string }> = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    const names = readdirSync(dir);
    for (const [eco, is] of MARK) if (is(names) && (eco === 'npm' || !builds.some((b) => b.eco === eco && dir.startsWith(b.dir + sep)))) builds.push({ dir, eco });
    for (const n of names) if (!NOT_BUILD.test(n) && statSync(join(dir, n)).isDirectory()) walk(join(dir, n), depth + 1);
  };
  walk(checkout, 0);
  return builds;
}

/**
 * How to measure a project's coverage: every test of each of its builds, run by its own tool with coverage on, in any
 * of its ecosystems. Maven with JaCoCo's agent and report (its pom untouched), Gradle with an init script that applies
 * JaCoCo, Vitest with the coverage provider the project has, Jest with its own, pytest with pytest-cov or coverage, Go
 * with its cover profile, .NET with coverlet, Ruby with SimpleCov loaded before its tests, PHPUnit with Clover and Rust
 * with cargo-llvm-cov. The whole suite, never a few files: a part of it would say less of the code than its tests
 * cover. What Laru writes of its own (a JavaScript, Python, Go, .NET, Ruby, PHP or Rust report) goes to its state, out
 * of the code. A build Laru cannot measure is said, with what it lacks.
 */
export function coveragePlan(ws: Workspace, repo: string): { plans: TestPlan[]; skipped: CoverageSkip[] } {
  const checkout = ws.checkouts?.[repo];
  if (!checkout || !existsSync(checkout)) throw new Error(`${repo} is not cloned on this machine`);
  // each ecosystem by the files that make a folder a build of it; one inside another of the same is its module
  const builds = ecosystemBuilds(checkout);
  const plans: TestPlan[] = [], skipped: CoverageSkip[] = [];
  for (const { dir: project, eco } of builds) {
    const dir = posix(relative(checkout, project)), base = { project, name: `${repo}:${dir || '.'}`, files: [] as string[] }, out = coverageDir(ws, repo, dir);
    const skip = (key: string, why: string) => skipped.push({ name: base.name, key, why });
    if (eco === 'maven') {
      const wrapper = upward(project, checkout, 'mvnw');
      // the report runs even when a test fails: what ran is still covered
      const args = ['-B', `${JACOCO}:prepare-agent`, 'test', `${JACOCO}:report`, '-Dmaven.test.failure.ignore=true'];
      plans.push({ ...base, ...javaEnv(project), tool: 'maven', steps: [toolStep(wrapper, 'mvn', args)] });
    } else if (eco === 'gradle') {
      const wrapper = upward(project, checkout, 'gradlew'), script = join(project, '.laru-jacoco.gradle');
      const args = ['--init-script', script, 'test', '--continue'];
      plans.push({ ...base, ...javaEnv(project), tool: 'gradle', write: { path: script, text: GRADLE_JACOCO }, steps: [toolStep(wrapper, 'gradle', args)] });
    } else if (eco === 'npm') {
      if (builds.some((b) => b.dir === project && (b.eco === 'maven' || b.eco === 'gradle'))) continue;
      let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      try { pkg = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8')); } catch { continue; }
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (deps.vitest) {
        const provider = deps['@vitest/coverage-v8'] ? 'v8' : deps['@vitest/coverage-istanbul'] ? 'istanbul' : undefined;
        if (!provider) { skip('vitest-no-coverage', 'Vitest measures coverage with @vitest/coverage-v8 (or -istanbul), and the project does not have it: add it to its devDependencies'); continue; }
        plans.push({ ...base, tool: 'vitest', reports: out, steps: [...installSteps(project), { cmd: 'npx', args: ['vitest', 'run', '--coverage.enabled=true', `--coverage.provider=${provider}`, '--coverage.reporter=lcov', `--coverage.reportsDirectory=${out}`] }] });
      } else if (deps.jest) {
        plans.push({ ...base, tool: 'jest', reports: out, steps: [...installSteps(project), { cmd: 'npx', args: ['jest', '--ci', '--passWithNoTests', '--coverage', '--coverageReporters=lcov', `--coverageDirectory=${out}`] }] });
      }
    } else if (eco === 'go') {
      plans.push({ ...base, tool: 'go', reports: out, steps: [{ cmd: 'go', args: ['test', './...', `-coverprofile=${join(out, 'coverage.out')}`] }] });
    } else if (eco === 'dotnet') {
      const projects = readdirSync(project, { recursive: true }).map(String).filter((f) => /\.(cs|fs|vb)proj$/.test(f) && !/(^|[\\/])(bin|obj)[\\/]/.test(f));
      if (!projects.some((f) => /coverlet\.collector/.test(read(join(project, f))))) { skip('dotnet-no-coverlet', 'dotnet test measures coverage with the coverlet.collector package, and no test project of it has it: add it to the test project'); continue; }
      plans.push({ ...base, tool: 'dotnet', reports: join(out, 'dotnet'), steps: [{ cmd: 'dotnet', args: ['test', '--collect:XPlat Code Coverage', '--results-directory', join(out, 'dotnet')] }] });
    } else if (eco === 'python') {
      const declared = ['pyproject.toml', 'setup.cfg', 'setup.py', ...readdirSync(project).filter((f) => /^requirements[\w.-]*\.txt$/.test(f))].map((f) => read(join(project, f))).join('\n').toLowerCase();
      // its own environment when it has one, as its developers run it
      const py = ['.venv/bin/python', 'venv/bin/python', '.venv/Scripts/python.exe'].map((p) => join(project, p)).find((p) => existsSync(p)) ?? 'python3';
      if (/\bpytest-cov\b/.test(declared)) plans.push({ ...base, tool: 'pytest', reports: out, steps: [{ cmd: py, args: ['-m', 'pytest', '--cov=.', `--cov-report=xml:${join(out, 'coverage.xml')}`] }] });
      else if (/(^|[^\w-])coverage\b/.test(declared)) plans.push({ ...base, tool: 'pytest', reports: out, steps: [{ cmd: py, args: ['-m', 'coverage', 'run', '-m', 'pytest'] }, { cmd: py, args: ['-m', 'coverage', 'xml', '-o', join(out, 'coverage.xml')] }] });
      else skip('python-no-coverage', 'pytest measures coverage with pytest-cov (or coverage), and the project declares neither: add pytest-cov to its development dependencies');
    } else if (eco === 'ruby') {
      const gemfile = read(join(project, 'Gemfile'));
      if (!/\bgem\s+['"]simplecov['"]/.test(gemfile)) { skip('ruby-no-simplecov', 'Ruby measures coverage with SimpleCov, and the Gemfile does not have it: add gem \'simplecov\' to its test group'); continue; }
      // SimpleCov started before the tests load, writing to Laru's folder: neither the specs nor their helper are touched
      const start = join(out, 'laru_simplecov.rb');
      plans.push({ ...base, tool: /\bgem\s+['"]rspec/.test(gemfile) ? 'rspec' : 'minitest', reports: out, write: { path: start, text: `require 'simplecov'\nSimpleCov.coverage_dir(${JSON.stringify(out)})\nSimpleCov.start\n` }, env: { RUBYOPT: `-r${start}` },
        steps: [{ cmd: 'bundle', args: /\bgem\s+['"]rspec/.test(gemfile) ? ['exec', 'rspec'] : ['exec', 'rake', 'test'] }] });
    } else if (eco === 'php') {
      if (!/"phpunit\/phpunit"/.test(read(join(project, 'composer.json')))) { skip('php-no-phpunit', 'PHP measures coverage with PHPUnit, and composer.json does not require it'); continue; }
      plans.push({ ...base, tool: 'phpunit', reports: out, env: { XDEBUG_MODE: 'coverage' }, steps: [...(existsSync(join(project, 'vendor')) ? [] : [{ cmd: 'composer', args: ['install', '--no-interaction'] }]), { cmd: 'php', args: ['vendor/bin/phpunit', '--coverage-clover', join(out, 'clover.xml')] }] });
    } else if (eco === 'rust') {
      if (!onPath('cargo-llvm-cov')) { skip('rust-no-llvm-cov', 'Rust measures coverage with cargo-llvm-cov, and this machine does not have it: cargo install cargo-llvm-cov'); continue; }
      plans.push({ ...base, tool: 'cargo', reports: out, steps: [{ cmd: 'cargo', args: ['llvm-cov', '--lcov', '--output-path', join(out, 'lcov.info')] }] });
    }
  }
  return { plans, skipped };
}

/** Where Laru keeps what a mutation tool reports of a build, beside its coverage, out of its code. */
export const mutationDir = (ws: Pick<Workspace, 'root'>, repo: string, dir: string) => join(stateDir(ws), 'mutation', repo, (dir || '_').replace(/[\\/]/g, '~'));
// ponytail: one PIT, one gradle-pitest-plugin and one JUnit 5 plugin for every JVM project; a newer Java may need newer ones here
const PIT = 'org.pitest:pitest-maven:1.30.2', GRADLE_PIT = 'info.solidsoft.gradle.pitest:gradle-pitest-plugin:1.19.0', PIT_JUNIT5 = '1.2.3';
/** What each ecosystem's tool mutates: its own source files (PIT, the classes of a JVM build's main code). */
const MUTATES: Record<string, RegExp> = {
  maven: /(?:^|\/)src\/main\/(?:java|kotlin)\/.+\.(?:java|kt)$/, gradle: /(?:^|\/)src\/main\/(?:java|kotlin)\/.+\.(?:java|kt)$/, npm: /\.[cm]?[jt]sx?$/,
  go: /\.go$/, dotnet: /\.cs$/, python: /\.py$/, ruby: /\.rb$/, php: /\.php$/, rust: /\.rs$/,
};
/** Code no test runs, never mutated: a build's or a tool's config, a Python project's setup and fixtures, migrations. */
const TOOLING = /(^|\/)[^/]*\.config\.[cm]?[jt]s$|(^|\/)\.[\w-]+rc\.[cm]?js$|(^|\/)(conftest|setup|manage)\.py$|(^|\/)(migrations|migrate)\//i;
/** A path as a glob that matches only itself: Stryker reads `mutate` as globs (`app/[id]/page.tsx`). */
const literalGlob = (p: string) => p.replace(/[[\]{}()*?!+@#]/g, '\\$&');
/** Whether a folder's package.json declares Stryker, or its node_modules has it. */
const hasStryker = (dir: string) => {
  if (existsSync(join(dir, 'node_modules', '@stryker-mutator', 'core'))) return true;
  try { const p = JSON.parse(read(join(dir, 'package.json'))) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }; return Boolean({ ...p.dependencies, ...p.devDependencies }['@stryker-mutator/core']); } catch { return false; }
};
const STRYKER_CONFIGS = ['stryker', '.stryker'].flatMap((p) => ['.conf', '.config'].flatMap((x) => ['json', 'js', 'mjs', 'cjs'].map((e) => `${p}${x}.${e}`)));
/** The files under a build named like `name`, out of what a build's walk never enters. */
export function filesIn(dir: string, name: RegExp, depth = 0): string[] {
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  return names.flatMap((n) => (name.test(n) ? [join(dir, n)] : depth < 6 && !NOT_BUILD.test(n) && statSync(join(dir, n)).isDirectory() ? filesIn(join(dir, n), name, depth + 1) : []));
}

/**
 * How to mutation-test what changed in a project: each changed source file (from the checkout, tests aside) to the
 * innermost build of its ecosystem, mutated by that ecosystem's own tool when the project has it: Stryker for
 * JavaScript and TypeScript (its own config, with what changed and a JSON report in Laru's state), PIT for Maven (by
 * its coordinates, or the project's own) and Gradle (an init script that applies its plugin), Stryker.NET, mutmut,
 * Infection, cargo-mutants, gremlins or go-mutesting for Go, and mutant for Ruby. Nothing is installed in the project;
 * what a build lacks is said by a key the pages say in their language, and changed code no build of its language holds
 * (`unplanned`) by its name. A build's outputs, a tool's copies and its config are no code to mutate.
 */
export function mutationPlan(ws: Workspace, repo: string, changed: string[], base: string): { plans: TestPlan[]; skipped: CoverageSkip[]; unplanned: string[] } {
  const checkout = ws.checkouts?.[repo];
  if (!checkout || !existsSync(checkout)) throw new Error(`${repo} is not cloned on this machine`);
  const builds = ecosystemBuilds(checkout), mine = new Map<{ dir: string; eco: string }, string[]>(), unplanned: string[] = [];
  for (const f of changed) {
    if (TOOLING.test(f) || f.split('/').slice(0, -1).some((d) => NOT_BUILD.test(d))) continue;
    const abs = join(checkout, f), b = builds.filter((x) => MUTATES[x.eco].test(f) && abs.startsWith(x.dir + sep)).sort((x, y) => y.dir.length - x.dir.length)[0];
    if (b) mine.set(b, [...(mine.get(b) ?? []), f]); else unplanned.push(f);
  }
  const plans: TestPlan[] = [], skipped: CoverageSkip[] = [];
  for (const [{ dir: project, eco }, files] of mine) {
    const dir = posix(relative(checkout, project)), out = mutationDir(ws, repo, dir), rels = files.map((f) => posix(relative(project, join(checkout, f))));
    const base_ = { project, name: `${repo}:${dir || '.'}`, files: [] as string[] };
    const skip = (key: string, why: string) => skipped.push({ name: base_.name, key, why });
    const mutation = (tool: MutationTool, report: string) => ({ repo, tool, base, files, report, since: Date.now() });
    if (eco === 'maven' || eco === 'gradle') {
      // each changed class with its inner ones (and a Kotlin file's top level); every test of their top packages
      const classes = rels.flatMap((r) => { const m = /src\/main\/(?:java|kotlin)\/(.+)\.(java|kt)$/.exec(r)!, c = m[1].replace(/\//g, '.'); return [c, `${c}$*`, ...(m[2] === 'kt' ? [`${c}Kt`] : [])]; });
      const tests = [...new Set(classes.map((c) => { const p = c.split('.'); return p.length > 1 ? `${p.slice(0, Math.min(2, p.length - 1)).join('.')}.*` : '*'; }))];
      if (eco === 'maven') {
        const poms = filesIn(project, /^pom\.xml$/).map(read).join('\n'), own = /<artifactId>\s*pitest-maven\s*<\/artifactId>/.test(poms);
        if (/junit-jupiter|spring-boot-starter-test/.test(poms) && !/pitest-junit5-plugin/.test(poms)) { skip('pit-junit5', 'PIT runs JUnit 5 tests with pitest-junit5-plugin, a dependency of the pitest-maven plugin: add both to the pom'); continue; }
        const wrapper = upward(project, checkout, 'mvnw');
        // ponytail: a pom that configures targetClasses wins over these; its results are still narrowed to what changed
        const args = ['-B', 'test-compile', `${own ? 'org.pitest:pitest-maven' : PIT}:mutationCoverage`, `-DtargetClasses=${classes.join(',')}`, `-DtargetTests=${tests.join(',')}`, '-DoutputFormats=XML', '-DtimestampedReports=false', '-DfailWhenNoMutations=false'];
        plans.push({ ...base_, ...javaEnv(project), tool: 'pit', mutation: mutation('pit', project), steps: [toolStep(wrapper, 'mvn', args)] });
      } else {
        const scripts = filesIn(project, /^build\.gradle(\.kts)?$/).map(read).join('\n'), own = /info\.solidsoft\.pitest/.test(scripts);
        const list = (xs: string[]) => `[${xs.map((x) => `'${x}'`).join(', ')}]`, script = join(project, '.laru-pitest.gradle');
        const conf = `pitest { targetClasses = ${list(classes)}; targetTests = ${list(tests)}; outputFormats = ['XML']; timestampedReports = false; failWhenNoMutations = false${/useJUnitPlatform|junit-jupiter/.test(scripts) ? `; junit5PluginVersion = '${PIT_JUNIT5}'` : ''} }`;
        const text = ['// Written by Laru to mutate what changed with PIT, and removed when it ends.',
          ...(own ? [`allprojects { p -> p.plugins.withId('info.solidsoft.pitest') { p.${conf} } }`]
            : [`initscript { repositories { gradlePluginPortal() }; dependencies { classpath '${GRADLE_PIT}' } }`, `allprojects { p -> p.plugins.withId('java') { p.apply plugin: info.solidsoft.gradle.pitest.PitestPlugin; p.${conf} } }`]), ''].join('\n');
        const wrapper = upward(project, checkout, 'gradlew'), args = ['--init-script', script, 'pitest', '--continue'];
        plans.push({ ...base_, ...javaEnv(project), tool: 'pit', write: { path: script, text }, mutation: mutation('pit', project), steps: [toolStep(wrapper, 'gradle', args)] });
      }
    } else if (eco === 'npm') {
      // its own, or its workspace's above it (a monorepo declares it once, at its root), declared or installed
      if (!upward(project, checkout, hasStryker)) { skip('stryker-missing', 'Stryker mutates JavaScript and TypeScript, and the project does not have @stryker-mutator/core: add it, with the runner of its tests, to its devDependencies'); continue; }
      // the project's own config, with only what changed and a JSON report where Laru reads it; its sandbox goes even when it fails
      const own = STRYKER_CONFIGS.find((f) => existsSync(join(project, f))), config = join(project, '.laru-stryker.config.mjs'), report = join(out, 'mutation.json');
      const text = ['// Written by Laru to mutate what changed with a JSON report, and removed when it ends.',
        ...(!own ? ['const b = {};'] : own.endsWith('.json') ? ["import { readFileSync } from 'node:fs';", `const b = JSON.parse(readFileSync(new URL(${JSON.stringify(`./${own}`)}, import.meta.url), 'utf8'));`] : [`const b = (await import(${JSON.stringify(`./${own}`)})).default;`]),
        `export default { ...b, mutate: ${JSON.stringify(rels.map(literalGlob))}, reporters: ['clear-text', 'json'], jsonReporter: { fileName: ${JSON.stringify(report)} }, incremental: false, cleanTempDir: 'always' };`, ''].join('\n');
      plans.push({ ...base_, tool: 'stryker', reports: out, write: { path: config, text }, mutation: mutation('stryker', report), steps: [...installSteps(project), { cmd: 'npx', args: ['stryker', 'run', config] }] });
    } else if (eco === 'dotnet') {
      // the project's own (its tool manifest, restored first: a fresh clone has none), else this machine's, by its path
      const own = /dotnet-stryker/.test(read(upward(project, checkout, join('.config', 'dotnet-tools.json')) ?? '')), installed = own ? undefined : onPath('dotnet-stryker');
      if (!own && !installed) { skip('dotnet-no-stryker', 'Stryker.NET mutates .NET code, and neither the project\'s tools (.config/dotnet-tools.json) nor this machine have dotnet-stryker: dotnet tool install dotnet-stryker'); continue; }
      const args = [...rels.flatMap((r) => ['--mutate', `**/${r.split('/').pop()}`]), '--reporter', 'json', '--reporter', 'progress', '--output', out];
      plans.push({ ...base_, tool: 'stryker-net', reports: out, mutation: mutation('stryker-net', join(out, 'reports', 'mutation-report.json')), steps: installed ? [{ cmd: installed, args }] : [{ cmd: 'dotnet', args: ['tool', 'restore'] }, { cmd: 'dotnet', args: ['stryker', ...args] }] });
    } else if (eco === 'python') {
      const declared = ['pyproject.toml', 'setup.cfg', 'setup.py', ...readdirSync(project).filter((f) => /^requirements[\w.-]*\.txt$/.test(f))].map((f) => read(join(project, f))).join('\n').toLowerCase();
      const venv = ['.venv/bin', 'venv/bin', '.venv/Scripts'].map((p) => join(project, p)).find((p) => existsSync(p));
      if (!/(^|[^\w-])mutmut\b/.test(declared) && !(venv && readdirSync(venv).some((f) => /^mutmut(\.exe)?$/.test(f)))) { skip('python-no-mutmut', 'Python mutates with mutmut, and the project does not declare it: add mutmut to its development dependencies'); continue; }
      // mutmut names each mutant by its module and function: these modules' only (`src/shop/price.py` is `shop.price`)
      const names = rels.map((r) => `${r.replace(/\.py$/, '').split('/').join('.').replace(/^src\./, '').replace(/\.__init__$/, '')}.x*`);
      const py = ['.venv/bin/python', 'venv/bin/python', '.venv/Scripts/python.exe'].map((p) => join(project, p)).find((p) => existsSync(p)) ?? 'python3';
      plans.push({ ...base_, tool: 'mutmut', mutation: mutation('mutmut', join(project, 'mutants')), steps: [{ cmd: py, args: ['-m', 'mutmut', 'run', ...names] }] });
    } else if (eco === 'php') {
      if (!/"infection\/infection"/.test(read(join(project, 'composer.json')))) { skip('php-no-infection', 'PHP mutates with Infection, and composer.json does not require infection/infection'); continue; }
      const report = join(out, 'infection.json');
      plans.push({ ...base_, tool: 'infection', reports: out, env: { XDEBUG_MODE: 'coverage' }, mutation: mutation('infection', report),
        steps: [...(existsSync(join(project, 'vendor')) ? [] : [{ cmd: 'composer', args: ['install', '--no-interaction'] }]), { cmd: 'php', args: ['vendor/bin/infection', `--filter=${rels.join(',')}`, `--logger-json=${report}`, '--no-progress', '--no-interaction'] }] });
    } else if (eco === 'rust') {
      if (!onPath('cargo-mutants')) { skip('rust-no-mutants', 'Rust mutates with cargo-mutants, and this machine does not have it: cargo install cargo-mutants'); continue; }
      plans.push({ ...base_, tool: 'cargo-mutants', reports: out, mutation: mutation('cargo-mutants', join(out, 'mutants.out', 'outcomes.json')), steps: [{ cmd: 'cargo', args: ['mutants', ...rels.flatMap((r) => ['--file', r]), '--output', out] }] });
    } else if (eco === 'go') {
      // by the path it was found at: ~/go/bin is often on no PATH
      const gremlins = onPath('gremlins'), mutesting = gremlins ? undefined : onPath('go-mutesting');
      if (gremlins) {
        const report = join(out, 'gremlins.json');
        plans.push({ ...base_, tool: 'gremlins', reports: out, mutation: mutation('gremlins', report), steps: [{ cmd: gremlins, args: ['unleash', `--diff=${base}`, `--output=${report}`, '.'] }] });
      } else if (mutesting) {
        const print = join(out, 'go-mutesting.txt');
        plans.push({ ...base_, tool: 'go-mutesting', reports: out, print, mutation: mutation('go-mutesting', print), steps: [{ cmd: mutesting, args: rels.map((r) => `./${r}`) }] });
      } else skip('go-no-mutation', 'Go mutates with gremlins or go-mutesting, and this machine has neither: go install github.com/go-gremlins/gremlins/cmd/gremlins@latest');
    } else if (eco === 'ruby') {
      if (!/\bgem\s+['"]mutant/.test(read(join(project, 'Gemfile')))) { skip('ruby-no-mutant', 'Ruby mutates with mutant, and the Gemfile does not have it: add gem \'mutant\' and its integration (mutant-rspec or mutant-minitest)'); continue; }
      if (!['.mutant.yml', 'config/mutant.yml', 'mutant.yml'].some((f) => existsSync(join(project, f)))) { skip('ruby-mutant-config', 'mutant reads its integration, its requires and its usage from .mutant.yml, and the project has none: add it'); continue; }
      // its subjects by the constants the files hold by convention (`lib/shop/price.rb` is `Shop::Price`), only what changed since the reference
      const subjects = [...new Set(rels.map((r) => `${r.replace(/^(lib|app\/[\w-]+)\//, '').replace(/\.rb$/, '').split('/').map((p) => p.replace(/(^|_)(\w)/g, (_, _u: string, c: string) => c.toUpperCase())).join('::')}*`))];
      const print = join(out, 'mutant.txt');
      plans.push({ ...base_, tool: 'mutant', reports: out, print, mutation: mutation('mutant', print), steps: [{ cmd: 'bundle', args: ['exec', 'mutant', 'run', '--since', base, '--', ...subjects] }] });
    }
  }
  return { plans, skipped, unplanned };
}

/** A file of each ecosystem's code at the root of a build: what `mutationLacks` asks a plan about. */
const PROBE: Record<string, string> = { maven: 'src/main/java/Probe.java', gradle: 'src/main/java/Probe.java', npm: 'probe.ts', go: 'probe.go', dotnet: 'Probe.cs', python: 'probe.py', ruby: 'probe.rb', php: 'probe.php', rust: 'src/probe.rs' };
/**
 * What each build of a project lacks to be mutated (the tool or plugin to add), whatever changed: the plan of a change
 * to every build, kept only for what it skips.
 */
// ponytail: a probe file per build stands for a change; a check that reads the changed files themselves would not see it
export function mutationLacks(ws: Workspace, repo: string): CoverageSkip[] {
  const checkout = ws.checkouts?.[repo];
  if (!checkout || !existsSync(checkout)) return [];
  return mutationPlan(ws, repo, ecosystemBuilds(checkout).map((b) => posix(join(relative(checkout, b.dir), PROBE[b.eco]))), 'HEAD').skipped;
}

/**
 * How to run some test files of a project in any other language, each with its own tool and a report Laru reads: pytest
 * with a JUnit report, `go test -json` and `cargo test` with what they print, `dotnet test` with a TRX, RSpec with its
 * JSON, PHPUnit with a JUnit report. Minitest leaves none: it runs, and says only whether it passed.
 */
function otherPlan(ws: Workspace, repo: string, lang: TestLang, project: string, dir: string, base: Pick<TestPlan, 'project' | 'name' | 'files'>, files: Array<{ path: string; abs: string }>): TestPlan {
  const reports = reportsDir(ws, repo, dir), report = join(reports, String(Date.now())), rels = files.map((f) => posix(relative(project, f.abs)));
  const read = (f: string) => { try { return readFileSync(join(project, f), 'utf8'); } catch { return ''; } };
  if (lang === 'python') {
    const py = ['.venv/bin/python', 'venv/bin/python', '.venv/Scripts/python.exe'].map((p) => join(project, p)).find((p) => existsSync(p)) ?? 'python3';
    return { ...base, tool: 'pytest', reports, steps: [{ cmd: py, args: ['-m', 'pytest', '-q', ...rels, `--junitxml=${report}.xml`] }] };
  }
  if (lang === 'go') {
    // each package with only these files' tests, by their names
    const byPkg = new Map<string, string[]>();
    for (const f of files) { const pkg = posix(relative(project, dirname(f.abs))) || '.'; const names = [...read(posix(relative(project, f.abs))).matchAll(/^func\s+(Test\w+)\s*\(/gm)].map((m) => m[1]); byPkg.set(pkg, [...(byPkg.get(pkg) ?? []), ...names]); }
    return { ...base, tool: 'go', reports, parse: { kind: 'go-json', to: `${report}.xml` }, steps: [...byPkg].map(([pkg, names]) => ({ cmd: 'go', args: ['test', '-json', ...(names.length ? ['-run', `^(${names.join('|')})$`] : []), `./${pkg === '.' ? '' : pkg}`.replace(/\/$/, '') || '.'] })) };
  }
  if (lang === 'dotnet') {
    const classes = files.map((f) => f.path.split('/').pop()!.replace(/\.\w+$/, ''));
    return { ...base, tool: 'dotnet', reports, steps: [{ cmd: 'dotnet', args: ['test', '--filter', classes.map((c) => `FullyQualifiedName~${c}`).join('|'), '--results-directory', reports, '--logger', `trx;LogFileName=${String(Date.now())}.trx`] }] };
  }
  if (lang === 'ruby') {
    const rspec = /\bgem\s+['"]rspec/.test(read('Gemfile'));
    return rspec ? { ...base, tool: 'rspec', reports, steps: [{ cmd: 'bundle', args: ['exec', 'rspec', ...rels, '--format', 'progress', '--format', 'json', '--out', `${report}.json`] }] }
      : { ...base, tool: 'minitest', note: 'Minitest no deja informe: Laru dice si pasó, no caso a caso', steps: rels.map((r) => ({ cmd: 'bundle', args: ['exec', 'ruby', '-Itest', r] })) };
  }
  if (lang === 'php') return { ...base, tool: 'phpunit', reports, steps: rels.map((r, i) => ({ cmd: 'php', args: ['vendor/bin/phpunit', '--log-junit', `${report}-${i}.xml`, r] })) };
  return { ...base, tool: 'cargo', reports, parse: { kind: 'cargo', to: `${report}.xml` }, steps: [{ cmd: 'cargo', args: ['test', '--color', 'never'] }] };
}

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
/** A mutation tool runs the tests once per mutant: hours, where a run of them takes minutes. */
const MUTATION_TIMEOUT = 6 * 60 * 60_000;

/**
 * The first lines of a run's output that say why it failed, as they come: a build's last lines are its help (Maven's
 * `[Help 1]`), npm's its command's usage, and neither says why.
 */
export function firstErrors(max = 12) {
  const lines: string[] = [];
  let usage = false, why = false;
  return {
    lines,
    push(line: string) {
      // Gradle says why under «* What went wrong:», up to its next «* » section; its «FAILURE» line says only that it failed
      if (/^\* What went wrong:/.test(line)) { why = true; return; }
      if (why && /^\* /.test(line)) why = false;
      if (why) { if (line.trim() && lines.length < max) lines.push(line.slice(0, 400)); return; }
      const npm = /^npm (?:ERR!|error)\s?(.*)$/.exec(line);
      if (npm) {
        if (/^Usage:/.test(npm[1])) usage = true;
        if (usage || !npm[1].trim() || /^A complete log/.test(npm[1])) return;
      } else usage = false;
      if (lines.length < max && (npm || /^\[ERROR\] (?!-> |To see|Re-run|For more|\[Help|$)|^\s*(ERROR|FAIL(URE)?)\b|error TS\d+|^\S*Error: /.test(line))) lines.push(line.slice(0, 400));
    },
  };
}

/**
 * Runs a plan's commands in order in its project, each line of their output to `line`; the exit code of the first that
 * fails, else 0. Its config is removed when it ends, and its project keeps its newest reports only.
 */
export async function runPlan(plan: TestPlan, line: (text: string) => void, timeoutMs = plan.mutation ? MUTATION_TIMEOUT : 30 * 60_000): Promise<number> {
  if (plan.reports) mkdirSync(plan.reports, { recursive: true });
  if (plan.write) writeFileSync(plan.write.path, plan.write.text);
  if (plan.note) line(plan.note);
  const here = [...new Set([plan.project, realpathSync(plan.project)])].sort((a, b) => b.length - a.length); // the longest first: one may end the other
  const printed: string[] = [];
  try {
    for (const s of plan.steps) {
      line(`$ ${s.cmd} ${s.args.join(' ')}`);
      const code = await new Promise<number>((done) => {
        const p = launch(s.cmd, s.args, { cwd: plan.project, env: { ...process.env, ...plan.env, CI: 'true', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        // stopped whole: on Windows the tool runs under cmd, and killing cmd alone leaves the tool (and its JVM) running
        const stop = () => (process.platform === 'win32' && p.pid ? execFile('taskkill', ['/pid', String(p.pid), '/T', '/F'], () => undefined) : p.kill('SIGTERM'));
        // spawn's own `timeout` keeps its timer when the tool is not there (no 'exit'): this one ends with the process
        const slow = setTimeout(() => { line(`${s.cmd} sigue tras ${timeoutMs / 60_000} min: Laru lo detiene`); stop(); }, timeoutMs);
        let rest = '';
        // without colors, and its paths from the project (as given or as the tool sees it, links resolved): `src/main/…` says as much
        const say = (l: string) => { if (plan.parse || plan.print) printed.push(l.replace(ANSI, '')); line(here.reduce((t, root) => t.split(root + sep).join(''), l.replace(ANSI, ''))); };
        // what it prints is kept whole, blank lines too (a diff's blank context line counts); what it says, without them
        const feed = (c: Buffer) => { const ls = (rest + c.toString()).split(/\r?\n/); rest = ls.pop() ?? ''; for (const l of ls) if (l.trim()) say(l); else if (plan.print) printed.push(l); };
        p.stdout.on('data', feed);
        p.stderr.on('data', feed);
        p.on('error', (e) => { clearTimeout(slow); line((e as NodeJS.ErrnoException).code === 'ENOENT' ? `${s.cmd}: not found on this machine; install it or put it on the PATH` : e.message); done(127); });
        p.on('close', (c, signal) => { clearTimeout(slow); if (rest.trim()) say(rest); done(c ?? (signal ? 124 : 1)); });
      });
      if (code) return code;
    }
    return 0;
  } finally {
    // what a tool with no report of its own printed, as one: also when its tests failed
    if (plan.parse) { try { writeFileSync(plan.parse.to, junitXml(plan.parse.kind === 'go-json' ? goJsonCases(printed) : cargoCases(printed))); } catch { /* no report: its cases keep no state */ } }
    if (plan.print) { try { writeFileSync(plan.print, `${printed.join('\n')}\n`); } catch { /* no report: nothing is recorded */ } }
    if (plan.write) rmSync(plan.write.path, { force: true });
    if (plan.reports) for (const old of newestFirst(readdirSync(plan.reports).map((f) => join(plan.reports!, f))).slice(KEEP)) rmSync(old, { force: true, recursive: true });
  }
}

/** The test files Laru read from the code, by `repo:path` as `context` lists them; what is none of them is named apart. */
export function testFiles(ws: Workspace, files: string[]): { known: LiveTest[]; unknown: string[] } {
  const known: LiveTest[] = [], unknown: string[] = [];
  for (const file of files) {
    const i = file.indexOf(':'), f = i > 0 ? loadExtraction(ws, file.slice(0, i))?.files[file.slice(i + 1)]?.findings.find((x) => x.kind === 'tests') : undefined;
    if (f) known.push({ file, level: f.level, count: f.count, cases: f.cases ?? [] }); else unknown.push(file);
  }
  return { known, unknown };
}

/** Each run's result of each case, kept to tell a test that changes its mind from one that changed. */
const historyFile = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'test-history.jsonl');
interface HistoryRow { file: string; report: string; at: number; hash: string; cases: Record<string, CaseStatus> }
export const readHistory = (ws: Pick<Workspace, 'root'>): HistoryRow[] => { try { return readFileSync(historyFile(ws), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as HistoryRow); } catch { return []; } };

/** What a run of these test files said of each case, once per report, with the file's content as it ran. */
export function recordRun(ws: Workspace, files: LiveTest[]): void {
  const seen = new Set(readHistory(ws).map((r) => `${r.file}|${r.report}|${r.at}`)), rows: string[] = [];
  for (const f of withStates(ws, files)) {
    if (!f.state || f.state.stale || seen.has(`${f.file}|${f.state.report}|${f.state.at}`)) continue;
    const i = f.file.indexOf(':'), abs = join(ws.checkouts[f.file.slice(0, i)] ?? '', f.file.slice(i + 1));
    let hash = '';
    try { hash = createHash('sha1').update(readFileSync(abs)).digest('hex').slice(0, 12); } catch { continue; }
    rows.push(JSON.stringify({ file: f.file, report: f.state.report, at: f.state.at, hash, cases: Object.fromEntries(Object.entries(f.state.cases).map(([n, c]) => [n, c.status])) }));
  }
  if (!rows.length) return;
  mkdirSync(stateDir(ws), { recursive: true });
  appendFileSync(historyFile(ws), rows.join('\n') + '\n');
  // ponytail: kept to the newest 5000 rows, rewritten when it doubles
  const all = readHistory(ws);
  if (all.length > 10_000) writeFileSync(historyFile(ws), all.slice(-5000).map((r) => JSON.stringify(r)).join('\n') + '\n');
}

/** The cases that change their mind: 2 changes of result or more in their last 6 runs of the same code (skips do not count). */
export function unstableTests(ws: Pick<Workspace, 'root'>): Array<{ file: string; name: string; flips: number; statuses: CaseStatus[] }> {
  const byFile = new Map<string, HistoryRow[]>();
  for (const r of readHistory(ws)) (byFile.get(r.file) ?? byFile.set(r.file, []).get(r.file)!).push(r);
  const out: Array<{ file: string; name: string; flips: number; statuses: CaseStatus[] }> = [];
  for (const [file, rows] of byFile) {
    const now = rows.at(-1)!.hash, same = rows.filter((r) => r.hash === now).sort((a, b) => a.at - b.at);
    for (const name of new Set(same.flatMap((r) => Object.keys(r.cases)))) {
      const statuses = same.map((r) => r.cases[name]).filter((x): x is CaseStatus => x === 'passed' || x === 'failed').slice(-6);
      const flips = statuses.slice(1).filter((x, i) => x !== statuses[i]).length;
      if (flips >= 2) out.push({ file, name, flips, statuses });
    }
  }
  return out;
}

const ago = (ms: number) => { const m = Math.round(ms / 60_000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
/**
 * Each test file as an agent reads it: how many of its cases pass, fail, were skipped or have no result in its newest
 * report, how old that is (and whether the file changed after it), and each failing case with its message; a file with
 * no report, its cases by name and line.
 */
export function testLines(files: Array<LiveTest & { state?: FileState }>, now = Date.now()): string[] {
  return files.map((t) => {
    if (!t.state) return `- ${t.file} (${t.level}): ${t.cases.slice(0, 6).map((c) => `${c.name}:${c.line}`).join(', ')}${t.cases.length > 6 ? `, … ${t.cases.length - 6} more` : ''}; no report: not run here yet`;
    const states = t.cases.map((c) => t.state!.cases[c.name]?.status), n = (st: CaseStatus) => states.filter((x) => x === st).length, none = states.filter((x) => !x).length;
    const failing = t.cases.filter((c) => t.state!.cases[c.name]?.status === 'failed');
    return [
      `- ${t.file} (${t.level}): ${n('passed')} pass, ${n('failed')} fail${n('skipped') ? `, ${n('skipped')} skipped` : ''}${none ? `, ${none} with no result` : ''} — its report ${ago(now - t.state.at)}${t.state.stale ? ', and the file changed after it' : ''}`,
      ...failing.slice(0, 6).map((c) => `  failing ${c.name}:${c.line}${t.state!.cases[c.name]?.message ? ` — ${t.state!.cases[c.name]!.message!.split('\n')[0].slice(0, 240)}` : ''}`),
      ...(failing.length > 6 ? [`  … ${failing.length - 6} more failing`] : []),
    ].join('\n');
  });
}

/**
 * Runs test files as the person's «Ejecutar» does (testPlan: the project's tool, the JDK its build asks for, its
 * dependencies installed without touching its lock) and says how they went: per project, then each file's state in the
 * report the run left, or the run's first errors when it did not end well. Only files Laru read from the code run.
 */
export async function runTests(ws: Workspace, files: string[], line: (text: string) => void = () => undefined): Promise<{ ok: boolean; text: string }> {
  const { known, unknown } = testFiles(ws, files);
  if (unknown.length) return { ok: false, text: `Not test files Laru read from the code: ${unknown.join(', ')}. \`context\` lists each piece's.` };
  const out: string[] = [];
  let ok = true;
  for (const plan of testPlan(ws, files)) {
    const errors = firstErrors();
    const code = await runPlan(plan, (l) => { errors.push(l); line(l); });
    recordRun(ws, known.filter((t) => plan.files.includes(t.file)));
    if (code !== 0) ok = false;
    out.push(`${plan.name} with ${plan.tool}${plan.note ? ` (${plan.note})` : ''}: ${code === 0 ? 'it passed' : `it ended with ${code}`}`);
    out.push(...testLines(withStates(ws, known.filter((t) => plan.files.includes(t.file)))));
    if (code !== 0 && errors.lines.length) out.push('Its first errors:', ...errors.lines.map((l) => `  ${l}`));
  }
  return { ok, text: out.join('\n') };
}
