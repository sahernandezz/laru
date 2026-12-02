/**
 * The architecture as it is built and the debt its code carries, read from every project at its reference branch, in
 * every language Laru reads. Each file's imports are resolved to the workspace's files (and so to the modules their
 * anchors draw) and checked against the «Reglas de dependencias» of the Architecture piece; each module's code is
 * measured: its size, its functions' length and complexity, its duplicated blocks and its debt markers. What each blob
 * says is kept by blob (indexes of `cache.ts`), so only what changed is read again; a module's own `context` reads just
 * its files, and keeps nothing (an index drops what a run did not ask for).
 */
import { posix } from 'node:path';
import { codeLang, codeLines, duplicatedBlocks, importsIn, metricsIn, MANIFEST, TEST_CODE, type CodeLang, type DupBlock } from '@laru/detect';
import { cacheOf, sha1, type Cache } from './cache.ts';
import { BUILD } from './codecoverage.ts';
import { loadExtraction, MAX_BYTES } from './extract.ts';
import { gitOf } from './folder.ts';
import { readBlobsSync } from './git.ts';
import type { Graph } from './graph.ts';
import type { Workspace } from './workspace.ts';
import { scopeFiles } from './knowledge/coverage.ts';
import type { Row } from './knowledge/piece.ts';
import { globRe, type Knowledge } from './knowledge/store.ts';
import { serviceFiles } from './knowledge/testplan.ts';

/** What one file says, kept by its blob: imports with their line, what it declares, size, functions and markers. */
interface Facts { i: Array<[string, number]>; d: string[]; l: number; c: number; f: Array<[string, number, number, number]>; m: Record<string, number> }
const FACTS = 'quality-2';
const split = (key: string) => { const i = key.indexOf(':'); return { repo: key.slice(0, i), path: key.slice(i + 1) }; };

/** Every file of code (and every manifest imports name) of every project, by `repo:path`. `only` narrows it and leaves the index as it was. */
function factsOf(ws: Workspace, only?: Set<string>): Map<string, Facts> {
  const index = cacheOf<Facts>(ws, 'code-facts');
  const out = new Map<string, Facts>();
  for (const r of ws.repos) {
    const ex = loadExtraction(ws, r.name), checkout = ws.checkouts?.[r.name];
    if (!ex || !checkout) continue;
    const todo: Array<[string, string]> = [];
    for (const [path, blob] of Object.entries(ex.tree)) {
      if (!(codeLang(path) || MANIFEST.test(path)) || (only && !only.has(`${r.name}:${path}`))) continue;
      const hit = index.get(blob, `${FACTS}:${codeLang(path) ?? path.split('/').pop()}`);
      if (hit) out.set(`${r.name}:${path}`, hit);
      else todo.push([path, blob]);
    }
    const read = todo.length ? readBlobsSync(checkout, [...new Set(todo.map(([, b]) => b))], gitOf(ws, r.name).env) : new Map<string, string>();
    for (const [path, blob] of todo) {
      const text = read.get(blob);
      if (text === undefined) continue;
      // past the size the extraction reads, a file is generated or data: it is not measured
      const { imports, declares } = text.length > MAX_BYTES ? { imports: [], declares: [] } : importsIn(path, text);
      const m = text.length > MAX_BYTES ? { lines: 0, code: 0, functions: [], markers: {} } : metricsIn(path, text);
      const facts: Facts = { i: imports, d: declares, l: m.lines, c: m.code, f: m.functions.map((f) => [f.name, f.line, f.length, f.complexity]), m: m.markers };
      index.set(blob, `${FACTS}:${codeLang(path) ?? path.split('/').pop()}`, facts);
      out.set(`${r.name}:${path}`, facts);
    }
  }
  if (!only) index.save();
  return out;
}

/** Each file of code's imports as written, with their line, by `repo:path` (read once per blob, as the debt and architecture checks read them). */
export const codeImports = (ws: Workspace): Map<string, Array<[string, number]>> => new Map([...factsOf(ws)].map(([k, f]) => [k, f.i]));

/* ------------------------------ imports, resolved ------------------------------ */

export interface CodeFile { repo: string; path: string; imports: Array<[string, number]>; declares: string[] }
/** One import of a file (`repo:path`) and the workspace files it reaches; one that reaches none is a library's. */
export interface ImportEdge { from: string; line: number; spec: string; to: string[] }

const dir = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const join = (...ps: string[]) => { const n = posix.normalize(ps.filter(Boolean).join('/')); return n === '.' ? '' : n; };
const push = (m: Map<string, string[]>, k: string, v: string) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
// how near a folder is to a file: one it lies under (the deepest), then the one sharing most folders with it
const near = (root: string, from: string) => { const a = root ? root.split('/') : [], b = from.split('/'); let n = 0; while (n < a.length && a[n] === b[n]) n++; return n === a.length ? 100 + n : n; };
const FAMILY: Partial<Record<CodeLang, string>> = { java: 'jvm', kotlin: 'jvm', csharp: 'cs', php: 'php' };
const JS_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte'];
/** Python's standard library, which Python finds before any project: sys.stdlib_module_names of 3.10 to 3.14, and its `test`. */
const PY_STDLIB = new Set(('abc aifc annotationlib antigravity argparse array ast asynchat asyncio asyncore atexit audioop base64 bdb binascii binhex bisect builtins bz2 cProfile calendar cgi cgitb chunk cmath cmd code codecs codeop collections colorsys compileall compression concurrent configparser contextlib contextvars copy copyreg crypt csv ctypes curses dataclasses datetime dbm decimal difflib dis distutils doctest email encodings ensurepip enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http idlelib imaplib imghdr imp importlib inspect io ipaddress itertools json keyword lib2to3 linecache locale logging lzma mailbox mailcap marshal math mimetypes mmap modulefinder msilib msvcrt multiprocessing netrc nis nntplib nt ntpath nturl2path numbers opcode operator optparse os ossaudiodev pathlib pdb pickle pickletools pipes pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc pydoc_data pyexpat queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtpd smtplib sndhdr socket socketserver spwd sqlite3 sre_compile sre_constants sre_parse ssl stat statistics string stringprep struct subprocess sunau symtable sys sysconfig syslog tabnanny tarfile telnetlib tempfile termios test textwrap this threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle turtledemo types typing unicodedata unittest urllib uu uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo').split(' '));

/**
 * Each import resolved as its language resolves it: by the package or namespace files declare (Java, Kotlin, C#, PHP),
 * by path (JavaScript and TypeScript relative imports, `@/`, a package of the workspace; Python's relative imports and
 * source roots; Ruby's `require_relative` and load path; PHP's `require`), by module (Go's `go.mod`) and by crate and
 * module file (Rust). `trees` holds every file of each project, so an import of a file that is no code (`.vue`) resolves too.
 * Where two services hold the same name (`acme.config.Security`, `app/db.py`), the importer's own wins: its build's
 * folder, then its project, then the others (Java, Kotlin, C#, PHP); its project's package.json name, Go module or Rust
 * crate nearest it; the source root nearest it (Python, Ruby). What its project does not hold is another project's (each,
 * when several hold it): by package or namespace, by Go module or Rust crate, a Python package at that project's root or
 * src/ (none of the standard library's), a Ruby file of its gem's lib/.
 */
export function importEdges(files: CodeFile[], trees: Record<string, string[]>): ImportEdge[] {
  const has = new Set(Object.entries(trees).flatMap(([r, ps]) => ps.map((p) => `${r}:${p}`)));
  // pyMods by `repo|module name`, the paths of the modules of that name
  const byDir = new Map<string, string[]>(), declared = new Map<string, string[]>(), pyMods = new Map<string, string[]>(), rbFiles = new Map<string, string[]>(), pyNames = new Set<string>(), pyGen = new Set<string>();
  // by Go module, package.json name and crate, the `repo:folder` of each that bears it (the crate's src/)
  const goMods = new Map<string, string[]>(), jsPkgs = new Map<string, string[]>(), crates = new Map<string, string[]>();
  const cargoDirs = new Set<string>(), pkgDirs = new Set<string>(), buildDirs = new Set<string>(), gemDirs = new Set<string>(), pyBuilds = new Set<string>();
  for (const [r, ps] of Object.entries(trees)) for (const p of ps) {
    push(byDir, `${r}:${dir(p)}`, `${r}:${p}`);
    if (p.endsWith('.py')) { const mod = p.replace(/(^|\/)__init__\.py$/, '').replace(/\.py$/, ''); push(pyMods, `${r}|${base(mod)}`, mod); }
    // the modules a .proto generates (`orders_pb2`, not committed)
    if (p.endsWith('.proto') && !TEST_CODE.test(p)) { const m = base(p).slice(0, -6).replace(/-/g, '_'); pyGen.add(`${r}:${m}_pb2`); pyGen.add(`${r}:${m}_pb2_grpc`); }
    if (p.endsWith('.rb')) push(rbFiles, base(p), `${r}:${p}`);
    if (p.endsWith('.gemspec')) gemDirs.add(`${r}:${dir(p)}`);
    if (base(p) === 'Cargo.toml') cargoDirs.add(`${r}:${dir(p)}`);
    if (base(p) === 'package.json') pkgDirs.add(`${r}:${dir(p)}`);
    if (BUILD.test(base(p))) buildDirs.add(`${r}:${dir(p)}`);
    if (/^(pyproject\.toml|setup\.py|setup\.cfg|requirements\.txt)$/.test(base(p))) pyBuilds.add(`${r}:${dir(p)}`);
  }
  for (const f of files) for (const name of f.declares) {
    const m = base(f.path), lang = codeLang(f.path);
    if (m === 'go.mod') push(goMods, name, `${f.repo}:${dir(f.path)}`);
    else if (m === 'package.json') push(jsPkgs, name, `${f.repo}:${dir(f.path)}`);
    else if (m === 'Cargo.toml') push(crates, name.replace(/-/g, '_'), `${f.repo}:${join(dir(f.path), 'src')}`);
    else if (lang && FAMILY[lang]) push(declared, `${FAMILY[lang]}|${name.replace(/\\/g, '.')}`, `${f.repo}:${f.path}`);
  }
  const first = (repo: string, cands: string[]) => { const c = cands.find((x) => has.has(`${repo}:${x}`)); return c === undefined ? [] : [`${repo}:${c}`]; };
  const nearest = (dirs: Set<string>, repo: string, path: string) => { for (let d = dir(path); ; d = dir(d)) { if (dirs.has(`${repo}:${d}`)) return d; if (!d) return undefined; } };
  const jsAt = (repo: string, at: string) => first(repo, [at, ...JS_EXT.map((e) => at + e), ...JS_EXT.map((e) => `${at}/index${e}`), at.replace(/\.[cm]?js$/, '.ts'), at.replace(/\.[cm]?js$/, '.tsx')]);
  // of the paths ending in `want`, the one whose source root (what is before `want`) is nearest `from`: a root it lies under (the deepest), then the one sharing most folders with it, then the shortest
  const nearestRoot = (paths: string[], want: string, from: string, keep?: (root: string) => boolean) =>
    paths.flatMap((p) => { if (p !== want && !p.endsWith('/' + want)) return []; const root = p.slice(0, p.length - want.length).replace(/\/$/, ''); return !keep || keep(root) ? [{ p, n: near(root, from) }] : []; })
      .sort((a, b) => b.n - a.n || a.p.length - b.p.length)[0]?.p;
  // the importer's own of what declares a name: those in its build's folder, else in its project, else all
  const own = (f: CodeFile, hits: string[]) => {
    const home = nearest(buildDirs, f.repo, f.path);
    return [`${f.repo}:`, home ? `${f.repo}:${home}/` : ''].reduce((cs, at) => { const kept = cs.filter((k) => k.startsWith(at)); return kept.length ? kept : cs; }, hits);
  };
  // of the folders of the package.json names, Go modules or crates that bear a name, the importer's own: its project's nearest it, else all
  const ownUnit = (f: CodeFile, units: string[]) => {
    const mine = units.filter((k) => split(k).repo === f.repo);
    if (!mine.length) return units;
    const at = (k: string) => near(split(k).path, f.path), best = Math.max(...mine.map(at));
    return mine.filter((k) => at(k) === best);
  };
  const pyAt = (repo: string, at: string, segs: string[]) => { for (let n = segs.length; n >= 0; n--) { const p = join(at, ...segs.slice(0, n)); const hit = first(repo, n ? [`${p}.py`, join(p, '__init__.py')] : [join(p, '__init__.py')]); if (hit.length) return hit; } return []; };
  // an absolute import is read from a source root of `repo`: a folder that is no package itself (`src/`, the project's root)
  const pyIn = (repo: string, segs: string[], from: string, keep: (root: string) => boolean = () => true) => {
    for (let n = segs.length; n > 0; n--) {
      const hit = nearestRoot(pyMods.get(`${repo}|${segs[n - 1]}`) ?? [], segs.slice(0, n).join('/'), from, (root) => (!root || !has.has(`${repo}:${join(root, '__init__.py')}`)) && keep(root));
      if (hit) return first(repo, [`${hit}.py`, join(hit, '__init__.py')]);
    }
    return [];
  };
  const others = (repo: string) => Object.keys(trees).filter((r) => r !== repo);
  // the names its project holds where pyIn takes no root, as a run puts them on the path: a folder of Python code right
  // under one that is no package (a namespace folder), by the build folder it lies under (`repo:home|name`); a module or
  // folder right inside a package a run starts from: the topmost package holding the importer, past namespace folders
  // (`repo:package|name`; one in src/ is installed and imported by its name), or a package with its own Python build file,
  // for the importers of the build above it (`repo:home|name`). A module (`name.py`) answers only `import name` or
  // `from name import x` (spec `name.x`): `from billing.client import X` is never app/billing.py. Anything deeper is
  // imported through its package.
  const pyHome = (repo: string, path: string) => nearest(buildDirs, repo, path) ?? '';
  const pkg = (repo: string, d: string) => !!d && has.has(`${repo}:${d}/__init__.py`);
  const pyTop = (repo: string, path: string) => { const home = pyHome(repo, path); let top = ''; for (let d = dir(path); d && (!home || d === home || d.startsWith(`${home}/`)); d = dir(d)) if (pkg(repo, d)) top = d; return base(dir(top)) === 'src' ? '' : top; };
  const pyKids = new Set<string>(), pyRun = new Set<string>();
  for (const [r, ps] of Object.entries(trees)) for (const p of ps) if (p.endsWith('.py') && !TEST_CODE.test(p)) {
    const home = pyHome(r, p), segs = p.slice(0, -3).split('/');
    for (let i = 0, at = ''; i < segs.length; at = join(at, segs[i++])) {
      const kid = i === segs.length - 1 ? `${segs[i]}.py` : segs[i];
      if (pkg(r, at)) { pyKids.add(`${r}:${at}|${kid}`); if (pyBuilds.has(`${r}:${at}`)) pyRun.add(`${r}:${nearest(buildDirs, r, at) ?? ''}|${kid}`); }
      else if (i < segs.length - 1 && (!home || at === home || at.startsWith(home + '/'))) pyNames.add(`${r}:${home}|${segs[i]}`);
    }
  }

  const resolve = (f: CodeFile, lang: CodeLang, spec: string): string[] => {
    const d = dir(f.path);
    switch (lang) {
      case 'js': {
        if (spec.startsWith('.')) return jsAt(f.repo, join(d, spec));
        if (/^[@~]\//.test(spec)) { const root = nearest(pkgDirs, f.repo, f.path) ?? ''; return [...jsAt(f.repo, join(root, 'src', spec.slice(2))), ...jsAt(f.repo, join(root, spec.slice(2)))].slice(0, 1); }
        const name = [...jsPkgs.keys()].filter((n) => spec === n || spec.startsWith(n + '/')).sort((a, b) => b.length - a.length)[0];
        if (!name) return [];
        const rest = spec.slice(name.length + 1);
        return ownUnit(f, jsPkgs.get(name)!).map(split).flatMap(({ repo, path: at }) => (rest ? [...jsAt(repo, join(at, rest)), ...jsAt(repo, join(at, 'src', rest))] : [...jsAt(repo, join(at, 'src', 'index')), ...jsAt(repo, join(at, 'index'))]).slice(0, 1));
      }
      case 'python': {
        const dots = /^\.*/.exec(spec)![0].length, segs = spec.slice(dots).split('.').filter(Boolean);
        if (dots) { let at = d; for (let i = 1; i < dots; i++) at = dir(at); return pyAt(f.repo, at, segs); }
        const mine = pyIn(f.repo, segs, f.path);
        if (mine.length) return mine;
        // the standard library's comes first; a name a run of its project puts on the path or a module its .proto files generate is its own, found or not
        const s0 = segs[0], { repo } = f, home = `${repo}:${pyHome(repo, f.path)}`;
        const kid = (kids: Set<string>, at: string) => kids.has(`${at}|${s0}`) || (segs.length <= 2 && kids.has(`${at}|${s0}.py`));
        if (PY_STDLIB.has(s0) || pyNames.has(`${home}|${s0}`) || kid(pyRun, home) || kid(pyKids, `${repo}:${pyTop(repo, f.path)}`) || segs.some((s) => pyGen.has(`${repo}:${s}`))) return [];
        // another project's package, at its root or in its src/, as installing that project puts it on the path; of several, each
        const top = (r: string, root: string) => (root === '' || root === 'src') && has.has(`${r}:${join(root, segs[0], '__init__.py')}`);
        return others(f.repo).filter((r) => top(r, '') || top(r, 'src')).flatMap((r) => pyIn(r, segs, f.path, (root) => top(r, root)));
      }
      case 'go': {
        const mod = [...goMods.keys()].filter((m) => spec === m || spec.startsWith(m + '/')).sort((a, b) => b.length - a.length)[0];
        if (!mod) return [];
        return ownUnit(f, goMods.get(mod)!).map(split).flatMap(({ repo, path: at }) => (byDir.get(`${repo}:${join(at, spec.slice(mod.length + 1))}`) ?? []).filter((x) => x.endsWith('.go') && !x.endsWith('_test.go')));
      }
      case 'ruby': {
        if (spec.startsWith('.')) { const p = join(d, spec); return first(f.repo, [p.endsWith('.rb') ? p : `${p}.rb`]); }
        const want = `${spec.replace(/\.rb$/, '')}.rb`, rbs = (rbFiles.get(base(want)) ?? []).map(split);
        const hit = nearestRoot(rbs.filter((x) => x.repo === f.repo).map((x) => x.path), want, f.path);
        if (hit) return [`${f.repo}:${hit}`];
        // another project's gem (a .gemspec beside its lib/, which is on the load path); of several, each
        return others(f.repo).flatMap((r) => { const gem = nearestRoot(rbs.filter((x) => x.repo === r).map((x) => x.path), want, f.path, (root) => /(^|\/)lib$/.test(root) && gemDirs.has(`${r}:${dir(root)}`)); return gem ? [`${r}:${gem}`] : []; });
      }
      case 'rust': {
        const segs = spec.split('::');
        const modDir = /(^|\/)(mod|lib|main)\.rs$/.test(f.path) ? d : join(d, base(f.path).replace(/\.rs$/, ''));
        let roots: string[] = [], i = 1;
        if (segs[0] === 'crate') { const c = nearest(cargoDirs, f.repo, f.path); if (c !== undefined) roots = [`${f.repo}:${join(c, 'src')}`]; }
        else if (segs[0] === 'self') roots = [`${f.repo}:${modDir}`];
        else if (segs[0] === 'super') { let at = modDir; for (i = 0; segs[i] === 'super'; i++) at = dir(at); roots = [`${f.repo}:${at}`]; }
        else roots = ownUnit(f, crates.get(segs[0]) ?? []);
        const rest = segs.slice(i);
        return roots.map(split).flatMap(({ repo, path: at }) => { for (let n = rest.length; n > 0; n--) { const p = join(at, ...rest.slice(0, n)); const hit = first(repo, [`${p}.rs`, join(p, 'mod.rs')]); if (hit.length) return hit; } return []; });
      }
      case 'java':
      case 'kotlin':
      case 'csharp':
      case 'php': {
        if (lang === 'php' && spec.endsWith('.php')) return first(f.repo, [join(d, spec), join(spec)]);
        const segs = spec.replace(/^\\/, '').split(/[.\\]/).filter((s) => s && s !== '*'), L = segs.length;
        const ns = (n: number) => (n > 0 ? declared.get(`${FAMILY[lang]}|${segs.slice(0, n).join('.')}`) ?? [] : []);
        const named = (n: number) => ns(n).filter((k) => base(k).replace(/\.\w+$/, '') === segs[n]);
        // a class of a package (`a.b.C`), a member of it (`a.b.C.m`), a whole package (`a.b.*`, C#'s `using a.b`), a top-level function (Kotlin)
        const tries = spec.endsWith('*') ? [() => ns(L)] : lang === 'csharp' ? [() => ns(L), () => named(L - 1), () => named(L - 2)] : [() => named(L - 1), () => named(L - 2), () => ns(L), () => ns(L - 1)];
        for (const t of tries) { const hit = t(); if (hit.length) return own(f, hit); }
        return [];
      }
    }
  };
  const out: ImportEdge[] = [];
  for (const f of files) {
    const lang = codeLang(f.path), self = `${f.repo}:${f.path}`;
    if (!lang) continue;
    for (const [spec, line] of f.imports) {
      const to = [...new Set(resolve(f, lang, spec))].filter((t) => t !== self);
      if (to.length) out.push({ from: self, line, spec, to });
    }
  }
  return out;
}

/* ------------------------------ dependency rules ------------------------------ */

export interface ArchRule { index: number; from: string; to: string; rule: string; reason?: string; /** files each side names */ files: [number, number] }
export interface ArchViolation { index: number; kind: 'forbidden' | 'allowed'; from: string; to: string; reason?: string; file: string; line: number; spec: string; target: string }
export interface ArchitectureCheck { piece: string; title: string; rules: ArchRule[]; violations: ArchViolation[] }

/** The files a rule's side names: a piece (its anchors, a project's or the application's whole code, a service's folder), `repo:glob`, or a glob in every project. */
function scopeResolver(ws: Workspace, k: Knowledge, g: Graph | null): (sel: string) => Set<string> {
  const memo = new Map<string, Set<string>>();
  const tree = (repo: string) => Object.keys(loadExtraction(ws, repo)?.tree ?? {});
  // a folder named without a glob is everything under it
  const under = (glob: string) => { const re = globRe(glob.replace(/\/$/, '/**')), dirLike = !/[*?]/.test(glob); return (f: string) => re.test(f) || (dirLike && f.startsWith(glob.replace(/\/$/, '') + '/')); };
  return (raw) => {
    const sel = raw.trim().replace(/^`|`$/g, '');
    const hit = memo.get(sel);
    if (hit) return hit;
    const p = k.byId.get(sel), node = g?.nodes.get(sel), anchored = /^([a-z0-9][a-z0-9-]*):(.+)$/.exec(sel);
    const project = /^repo:([a-z0-9][a-z0-9-]*)$/.exec(sel)?.[1];
    let files: string[];
    if (p?.type === 'application') files = ws.repos.flatMap((r) => tree(r.name).map((f) => `${r.name}:${f}`));
    else if (project && ws.repos.some((r) => r.name === project)) files = tree(project).map((f) => `${project}:${f}`);
    else if ((p?.type === 'service' && !p.anchors?.length) || (!p && node?.type === 'service')) files = g ? serviceFiles(ws, g, sel).map((f) => `${f.repo}:${f.file}`) : [];
    else if (p) files = scopeFiles(ws, k, p).map((f) => `${f.repo}:${f.file}`);
    else if (anchored && ws.repos.some((r) => r.name === anchored[1])) { const test = under(anchored[2].replace(/#.*$/, '')); files = tree(anchored[1]).filter(test).map((f) => `${anchored[1]}:${f}`); }
    else { const test = under(sel); files = ws.repos.flatMap((r) => tree(r.name).filter(test).map((f) => `${r.name}:${f}`)); }
    const s = new Set(files);
    memo.set(sel, s);
    return s;
  };
}

/**
 * The «Reglas de dependencias» of each Architecture piece against the imports of the code that runs (tests aside):
 * `forbidden`, no file of From imports one of To; `allowed`, the files of a From import only their own and those of
 * the To its allowed rows name.
 */
export function architectureOf(ws: Workspace, k: Knowledge, g: Graph | null): ArchitectureCheck[] {
  const pieces = k.pieces.filter((p) => p.type === 'architecture' && ((p.fields.rules ?? []) as Row[]).length);
  if (!pieces.length) return [];
  const facts = factsOf(ws);
  const trees = Object.fromEntries(ws.repos.map((r) => [r.name, Object.keys(loadExtraction(ws, r.name)?.tree ?? {})]));
  const edges = importEdges([...facts].map(([key, f]) => ({ ...split(key), imports: f.i, declares: f.d })), trees).filter((e) => !TEST_CODE.test(split(e.from).path));
  const scope = scopeResolver(ws, k, g);
  return pieces.map((p) => {
    // a side written as code (`repo:path/**`) is said without its backticks, as scope() reads it
    const bare = (s?: string) => s?.trim().replace(/^`|`$/g, '') ?? '';
    const rows = (p.fields.rules as Row[]).map((r, index) => ({ index, from: bare(r.from), to: bare(r.to), rule: r.rule?.trim() ?? '', reason: r.reason?.trim() || undefined, F: scope(r.from ?? ''), T: scope(r.to ?? '') }));
    const violations: ArchViolation[] = [], seen = new Set<string>();
    const add = (v: ArchViolation) => { const key = `${v.index}|${v.file}|${v.line}|${v.target}`; if (!seen.has(key)) { seen.add(key); violations.push(v); } };
    for (const r of rows.filter((x) => x.rule === 'forbidden' && x.F.size && x.T.size)) for (const e of edges) {
      const target = r.F.has(e.from) && !r.T.has(e.from) ? e.to.find((t) => r.T.has(t)) : undefined;
      if (target) add({ index: r.index, kind: 'forbidden', from: r.from, to: r.to, reason: r.reason, file: e.from, line: e.line, spec: e.spec, target });
    }
    const allowed = new Map<string, typeof rows>();
    for (const r of rows.filter((x) => x.rule === 'allowed' && x.F.size)) allowed.set(r.from, [...(allowed.get(r.from) ?? []), r]);
    for (const [from, rs] of allowed) {
      const F = rs[0].F, may = (t: string) => F.has(t) || rs.some((r) => r.T.has(t));
      const reason = rs.map((r) => r.reason).filter(Boolean).join('; ') || undefined;
      for (const e of edges) if (F.has(e.from) && !e.to.some(may)) add({ index: rs[0].index, kind: 'allowed', from, to: rs.map((r) => r.to).join(', '), reason, file: e.from, line: e.line, spec: e.spec, target: e.to[0] });
    }
    return {
      piece: p.id, title: p.title,
      rules: rows.map((r) => ({ index: r.index, from: r.from, to: r.to, rule: r.rule, ...(r.reason ? { reason: r.reason } : {}), files: [r.F.size, r.T.size] as [number, number] })),
      violations: violations.sort((a, b) => a.index - b.index || a.file.localeCompare(b.file) || a.line - b.line),
    };
  });
}

/* ------------------------------ technical debt ------------------------------ */

export interface DebtFunction { file: string; name: string; line: number; length: number; complexity: number }
export interface Debt {
  files: number; lines: number; code: number; functions: number;
  /** the functions with the most decisions, the longest ones and the biggest files, worst first */
  complex: DebtFunction[]; longest: DebtFunction[]; largest: Array<{ file: string; code: number }>;
  markers: Record<string, number>;
  duplicated?: { lines: number; blocks: DupBlock[] };
}
export interface AppDebt extends Debt { modules: Array<{ id: string; title: string; code: number; duplicated: number; markers: number; worst: number }> }

const DUP = 'dup-2';
const isCode = (key: string) => { const { path } = split(key); return !!codeLang(path) && !TEST_CODE.test(path); };

function summarize(files: Array<[string, Facts]>, top: number): Debt {
  const fns = files.flatMap(([file, f]) => f.f.map(([name, line, length, complexity]) => ({ file, name, line, length, complexity })));
  const markers: Record<string, number> = {};
  for (const [, f] of files) for (const [m, n] of Object.entries(f.m)) markers[m] = (markers[m] ?? 0) + n;
  return {
    files: files.length, lines: files.reduce((n, [, f]) => n + f.l, 0), code: files.reduce((n, [, f]) => n + f.c, 0), functions: fns.length,
    complex: [...fns].filter((f) => f.complexity > 1).sort((a, b) => b.complexity - a.complexity || b.length - a.length).slice(0, top),
    longest: [...fns].sort((a, b) => b.length - a.length || b.complexity - a.complexity).slice(0, top),
    largest: files.map(([file, f]) => ({ file, code: f.c })).filter((f) => f.code).sort((a, b) => b.code - a.code).slice(0, top),
    markers,
  };
}

/** The blocks repeated within a module's files, kept by the blobs they were read from. */
function duplicationOf(ws: Workspace, index: Cache<{ lines: number; blocks: DupBlock[] }>, id: string, files: string[]): { lines: number; blocks: DupBlock[] } {
  const blobOf = (key: string) => { const { repo, path } = split(key); return loadExtraction(ws, repo)?.tree[path] ?? ''; };
  const key = sha1(`${DUP}\n${files.map((f) => `${f}=${blobOf(f)}`).join('\n')}`);
  const hit = index.get(id, key);
  if (hit) return hit;
  const byRepo = new Map<string, string[]>();
  for (const f of files) push(byRepo, split(f).repo, f);
  const texts: Array<{ file: string; lines: Array<[number, string]> }> = [];
  for (const [repo, keys] of byRepo) {
    if (!ws.checkouts?.[repo]) continue;
    const read = readBlobsSync(ws.checkouts[repo], [...new Set(keys.map(blobOf).filter(Boolean))], gitOf(ws, repo).env);
    for (const f of keys) { const t = read.get(blobOf(f)); if (t !== undefined && t.length <= MAX_BYTES) texts.push({ file: f, lines: codeLines(split(f).path, t) }); }
  }
  const d = duplicatedBlocks(texts);
  const kept = { lines: d.lines, blocks: d.blocks.slice(0, 10) };
  index.set(id, key, kept);
  return kept;
}

/** The debt of each module's code (tests aside), or of one: `only` reads just its files and leaves the indexes as they were. */
export function debtOf(ws: Workspace, k: Knowledge, only?: string, facts?: Map<string, Facts>): Map<string, Debt> {
  const mods = k.pieces.filter((p) => p.type === 'module' && p.anchors?.length && (!only || p.id === only));
  const scope = new Map(mods.map((m) => [m.id, [...new Set(scopeFiles(ws, k, m).map((f) => `${f.repo}:${f.file}`))].filter(isCode)]));
  const all = facts ?? factsOf(ws, only ? new Set(scope.get(only)) : undefined);
  const index = cacheOf<{ lines: number; blocks: DupBlock[] }>(ws, 'duplication');
  const out = new Map<string, Debt>();
  for (const m of mods) {
    const files = scope.get(m.id)!.filter((f) => all.has(f));
    out.set(m.id, { ...summarize(files.map((f) => [f, all.get(f)!]), 5), duplicated: duplicationOf(ws, index, m.id, files) });
  }
  if (!only) index.save();
  return out;
}

/** The worst of the whole application's code: its most complex and longest functions, its biggest files, and its modules by duplication. */
export function appDebt(ws: Workspace, k: Knowledge): AppDebt {
  const facts = factsOf(ws);
  const debt = summarize([...facts].filter(([key]) => isCode(key)), 10);
  const modules = [...debtOf(ws, k, undefined, facts)].map(([id, d]) => ({ id, title: k.byId.get(id)?.title ?? id, code: d.code, duplicated: d.duplicated?.lines ?? 0, markers: Object.values(d.markers).reduce((a, b) => a + b, 0), worst: d.complex[0]?.complexity ?? 0 }));
  return { ...debt, modules: modules.filter((m) => m.code).sort((a, b) => b.duplicated - a.duplicated || b.worst - a.worst || b.markers - a.markers).slice(0, 10) };
}

const fnText = (f: DebtFunction) => `${f.name} at ${f.file}:${f.line} (complexity ${f.complexity}, ${f.length} lines)`;
const markersText = (m: Record<string, number>) => Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ');
/** The debt, as `context` says it: one line each of size, complexity, length, the largest files, duplication and markers. */
export function debtLines(d: Debt, top = 3): string[] {
  if (!d.files) return ['- No code of its own to measure (its anchors find no file of code, tests aside).'];
  return [
    `- Size: ${d.files} files, ${d.code} lines of code (${d.lines} in all), ${d.functions} functions`,
    d.complex.length ? `- Most complex (approximate cyclomatic complexity): ${d.complex.slice(0, top).map(fnText).join('; ')}` : '',
    d.longest.length ? `- Longest: ${d.longest.slice(0, top).map(fnText).join('; ')}` : '',
    d.largest.length ? `- Largest files: ${d.largest.slice(0, top).map((f) => `${f.file} (${f.code} lines of code)`).join('; ')}` : '',
    d.duplicated ? `- Duplicated: ${d.duplicated.lines} lines in blocks of 6 or more${d.duplicated.blocks.length ? `: ${d.duplicated.blocks.slice(0, top).map((b) => `${b.file}:${b.line}-${b.end} repeats ${b.also.file}:${b.also.line}`).join('; ')}` : ''}` : '',
    Object.keys(d.markers).length ? `- Debt markers in its comments: ${markersText(d.markers)}` : '',
  ].filter(Boolean);
}
/** The application's worst offenders, as `context` says them. */
export function appDebtLines(d: AppDebt): string[] {
  return [
    ...debtLines(d, 5),
    ...(d.modules.some((m) => m.duplicated) ? [`- Modules with the most duplicated code: ${d.modules.filter((m) => m.duplicated).slice(0, 5).map((m) => `${m.id} ${m.duplicated} lines`).join(', ')}`] : []),
  ];
}
/** The dependency rules and what breaks them, as `context` says it. */
export function architectureLines(a: ArchitectureCheck, top = 20): string[] {
  return [
    ...a.rules.map((r) => {
      const n = a.violations.filter((v) => v.index === r.index).length;
      const side = !r.files[0] ? `«${r.from}» names no file of the code` : !r.files[1] ? `«${r.to}» names no file of the code` : n ? `BROKEN ${n} times` : 'kept';
      return `- [${r.index + 1}] ${r.from} → ${r.to} ${r.rule}${r.reason ? ` (${r.reason})` : ''}: ${side}`;
    }),
    ...a.violations.slice(0, top).map((v) => `- ${v.file}:${v.line} imports ${v.target} (\`${v.spec}\`): ${v.kind === 'forbidden' ? `${v.from} must not depend on ${v.to}` : `${v.from} may only depend on ${v.to}`}`),
    ...(a.violations.length > top ? [`- … ${a.violations.length - top} more: \`laru check\` lists them all`] : []),
  ];
}
