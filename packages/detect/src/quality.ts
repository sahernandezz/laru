/**
 * The shape of a file's code, in every language Laru reads: what it imports and the package or namespace it declares
 * (what its imports resolve against), its functions with their length and an approximate cyclomatic complexity (its
 * decision keywords counted), the debt markers of its comments, and its lines as duplication compares them. Pure, as
 * the detectors: the core keeps what they say by blob.
 * ponytail: regexes and bracket counting, not parsers; a macro, a heredoc, or a slash in JSX text read as a regex, can fool them.
 */
import { lineIndex, SKIP_DIR, topLevel } from './text.ts';

export type CodeLang = 'java' | 'kotlin' | 'js' | 'python' | 'go' | 'csharp' | 'ruby' | 'php' | 'rust';
const EXT: Array<[RegExp, CodeLang]> = [
  [/\.java$/, 'java'], [/\.kt$/, 'kotlin'], [/\.(?:[cm]?[jt]s|[jt]sx)$/, 'js'], [/\.py$/, 'python'], [/\.go$/, 'go'],
  [/\.cs$/, 'csharp'], [/\.rb$/, 'ruby'], [/\.php$/, 'php'], [/\.rs$/, 'rust'],
];
/** The language of a file of code; none for anything else (a dependency, a build, a declaration file, a minified one). */
export const codeLang = (path: string): CodeLang | undefined =>
  SKIP_DIR.test('/' + path) || /\.d\.[cm]?ts$|\.min\.js$/.test(path) ? undefined : EXT.find(([re]) => re.test(path))?.[1];
/** The manifests that name what an import points at: a Go module, a JavaScript package, a Rust crate. */
export const MANIFEST = /(^|\/)(go\.mod|package\.json|Cargo\.toml)$/;
/**
 * Test code in any language: the rules and the debt are about the code that runs. A test folder, a .NET test project
 * (`Shop.Tests/`, `Shop.UnitTests/`, `IntegrationTests/`), a Gradle test source set (`src/test/`, `src/integrationTest/`,
 * `src/testFixtures/`), a test file by its name. A `*Spec.java` outside them is code (a JPA Specification).
 */
export const TEST_CODE = /(^|\/)(tests?|spec|__tests__|__mocks__|testdata|e2e)\/|(^|\/)[^/]*(\.\w*Tests?|Tests)\/|(^|\/)src\/(\w*Test\w*|test\w*)\/|[._-](test|spec)\.\w+$|(^|\/)test_[^/]+\.py$|Tests?\.(java|kt|cs|php)$/;

/* ------------------------------ comments and strings ------------------------------ */

const LEX: Record<CodeLang, RegExp> = {
  java: /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
  kotlin: /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
  csharp: /\/\*[\s\S]*?\*\/|\/\/[^\n]*|@"(?:""|[^"])*"|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
  // a regex literal where an expression starts (after an operator, a bracket, `=>` or `return`) is read as a string: its `{` or `` ` `` is none
  js: /\/\*[\s\S]*?\*\/|\/\/[^\n]*|(?<=(?:[=(,:;!&|?[]|=>|\b(?:return|case|typeof|yield|await|throw))\s*)\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*|`(?:\\[\s\S]|[^\\`])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
  go: /\/\*[\s\S]*?\*\/|\/\/[^\n]*|`[^`]*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
  rust: /\/\*[\s\S]*?\*\/|\/\/[^\n]*|\br(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\])*"|'(?:\\.|[^'\\\n])'/g,
  php: /\/\*[\s\S]*?\*\/|(?:\/\/|#(?!\[))[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g,
  python: /#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
  ruby: /#[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g,
};
interface Lexed { text: string; code: string; comments: string[] }
/** The source with its comments blanked (`text`), and its strings too (`code`): offsets and lines stay true. */
function lex(lang: CodeLang, src: string): Lexed {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  let text = '', code = '', at = 0;
  const comments: string[] = [];
  for (const m of src.matchAll(LEX[lang])) {
    const s = m[0], gap = src.slice(at, m.index), comment = /^(\/\/|\/\*|#)/.test(s);
    if (comment) comments.push(s);
    text += gap + (comment ? blank(s) : s);
    code += gap + blank(s);
    at = m.index + s.length;
  }
  return { text: text + src.slice(at), code: code + src.slice(at), comments };
}

/* ------------------------------ imports ------------------------------ */

export interface CodeImports {
  /** each import as written (`com.acme.orders.Order`, `./orders`, `crate::orders::Order`) with its line */
  imports: Array<[string, number]>;
  /** the package or namespace the file declares; for a manifest, the module, package or crate it names */
  declares: string[];
}

/** `crate::a::{b, c::{d, self}}` as the paths it names: `crate::a::b`, `crate::a::c::d`, `crate::a::c`. */
function rustUses(tree: string): string[] {
  const s = tree.replace(/\s+as\s+\w+/g, '').replace(/\s+/g, '');
  const open = s.indexOf('{');
  if (open < 0) return [s.replace(/::(\*|self)$/, '')];
  return topLevel(s.slice(open + 1, s.lastIndexOf('}'))).flatMap((part) => rustUses(s.slice(0, open) + part));
}

/** What a file imports and what it declares, in its own language's words. */
export function importsIn(path: string, src: string): CodeImports {
  const out: CodeImports = { imports: [], declares: [] };
  const manifest = MANIFEST.exec(path)?.[2];
  if (manifest === 'go.mod') { const m = /^module\s+(\S+)/m.exec(src); if (m) out.declares.push(m[1]); return out; }
  if (manifest === 'Cargo.toml') { const m = /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/ms.exec(src); if (m) out.declares.push(m[1]); return out; }
  if (manifest === 'package.json') {
    try { const name = (JSON.parse(src) as { name?: unknown }).name; if (typeof name === 'string') out.declares.push(name); } catch { /* not JSON: it names nothing */ }
    return out;
  }
  const lang = codeLang(path);
  if (!lang) return out;
  const { text, code } = lex(lang, src);
  const lineOf = lineIndex(src);
  const add = (spec: string, at: number) => { if (spec.trim()) out.imports.push([spec.trim(), lineOf(at)]); };
  // the specifier is a string in JavaScript, Go, Ruby and a PHP require (`text` keeps strings); a name everywhere else (`code` blanks them, docstrings too)
  const each = (re: RegExp, s: string, f: (m: RegExpExecArray) => void) => { for (const m of s.matchAll(re)) f(m); };
  switch (lang) {
    case 'java':
    case 'kotlin':
      each(/^[ \t]*import[ \t]+(?:static[ \t]+)?([\w`]+(?:\.[\w`]+)*(?:\.\*)?)/gm, code, (m) => add(m[1].replace(/`/g, ''), m.index));
      each(/^[ \t]*package[ \t]+([\w.]+)/gm, code, (m) => out.declares.push(m[1]));
      break;
    case 'js':
      each(/(?<![.\w$])(?:from|import|require)\s*\(?\s*(['"`])([^'"`\n]+)\1/g, text, (m) => add(m[2], m.index));
      break;
    case 'python':
      each(/^[ \t]*import[ \t]+([\w.]+(?:[ \t]+as[ \t]+\w+)?(?:[ \t]*,[ \t]*[\w.]+(?:[ \t]+as[ \t]+\w+)?)*)/gm, code, (m) => { for (const x of m[1].split(',')) add(x.replace(/\s+as\s+\w+\s*$/, ''), m.index); });
      each(/^[ \t]*from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n]+)/gm, code, (m) => {
        const mod = m[1];
        for (const n of m[2].replace(/[()\\]/g, ' ').split(',').map((x) => x.trim().split(/\s+/)[0]).filter(Boolean)) add(n === '*' ? mod : /^\.+$/.test(mod) ? mod + n : `${mod}.${n}`, m.index);
      });
      break;
    case 'go':
      each(/^[ \t]*import[ \t]*\(([^)]*)\)/gm, text, (m) => { const base = m.index + m[0].indexOf('(') + 1; for (const q of m[1].matchAll(/"([^"\n]+)"/g)) add(q[1], base + q.index); });
      each(/^[ \t]*import[ \t]+(?:[\w.]+[ \t]+)?"([^"\n]+)"/gm, text, (m) => add(m[1], m.index));
      break;
    case 'csharp':
      each(/^[ \t]*(?:global[ \t]+)?using[ \t]+(?:static[ \t]+)?(?:\w+[ \t]*=[ \t]*)?([\w.]+)[ \t]*;/gm, code, (m) => add(m[1], m.index));
      each(/^[ \t]*namespace[ \t]+([\w.]+)/gm, code, (m) => out.declares.push(m[1]));
      break;
    case 'php':
      // `use A\B;`, `use A\{B, C as D};`, `use function A\f;`; a trait's `use X;` inside a class names no namespace
      each(/^[ \t]*use[ \t]+(?:function[ \t]+|const[ \t]+)?([\\\w][^;]*);/gm, code, (m) => {
        const body = m[1].replace(/\s+/g, ' '), group = /^([\\\w]+)\\\{([^}]*)\}/.exec(body);
        for (const n of group ? group[2].split(',').map((x) => `${group[1]}\\${x.trim()}`) : body.split(',')) {
          const s = n.trim().replace(/\s+as\s+\w+$/i, '').replace(/^\\/, '');
          if (s.includes('\\')) add(s, m.index);
        }
      });
      each(/\b(?:require|include)(?:_once)?\b[ \t(]*(__DIR__[ \t]*\.[ \t]*)?(['"])([^'"\n]+\.php)\2/g, text, (m) => add(m[1] ? `.${m[3].startsWith('/') ? '' : '/'}${m[3]}` : m[3], m.index));
      each(/^[ \t]*namespace[ \t]+([\w\\]+)[ \t]*[;{]/gm, code, (m) => out.declares.push(m[1]));
      break;
    case 'ruby':
      each(/^[ \t]*require_relative[ \t(]*(['"])([^'"\n]+)\1/gm, text, (m) => add(m[2].startsWith('.') ? m[2] : `./${m[2]}`, m.index));
      each(/^[ \t]*require[ \t(]+(['"])([^'"\n]+)\1/gm, text, (m) => add(m[2], m.index));
      break;
    case 'rust':
      each(/^[ \t]*(?:pub(?:\([^)]*\))?[ \t]+)?use[ \t]+([^;]+);/gm, code, (m) => { for (const s of rustUses(m[1])) add(s, m.index); });
      // `mod orders;` is the file of the module beside it
      each(/^[ \t]*(?:pub(?:\([^)]*\))?[ \t]+)?mod[ \t]+(\w+)[ \t]*;/gm, code, (m) => add(`self::${m[1]}`, m.index));
      break;
  }
  out.imports.sort((a, b) => a[1] - b[1]);
  return out;
}

/* ------------------------------ functions and complexity ------------------------------ */

export interface CodeFunction { name: string; line: number; length: number; complexity: number }
export interface CodeMetrics {
  lines: number;
  /** lines with code: neither blank nor only a comment */
  code: number;
  functions: CodeFunction[];
  /** the debt markers its comments carry, by marker */
  markers: Record<string, number>;
}

// spelled so this file carries none of the markers it counts
const MARKER = /\b(TO[D]O|FIX[M]E|HAC[K])\b/g;
/** What adds a path through a function: a branch, a loop, a case, a catch, a short-circuit. */
const DECISION: Record<CodeLang, RegExp> = {
  java: /\b(?:if|for|while|case|catch)\b|&&|\|\|/g,
  kotlin: /\b(?:if|for|while|catch)\b|&&|\|\||->/g,
  js: /\b(?:if|for|while|case|catch)\b|&&|\|\||\?\?/g,
  go: /\b(?:if|for|case)\b|&&|\|\|/g,
  csharp: /\b(?:if|for|foreach|while|case|catch)\b|&&|\|\||\?\?/g,
  php: /\b(?:if|elseif|for|foreach|while|case|catch)\b|&&|\|\||\?\?/g,
  rust: /\b(?:if|for|while)\b|&&|\|\||=>/g,
  python: /\b(?:if|elif|for|while|except|and|or)\b/g,
  ruby: /\b(?:if|elsif|unless|while|until|for|when|rescue|and|or)\b|&&|\|\|/g,
};
interface Span { name: string; line: number; length: number; start: number; end: number }
const NOT_A_NAME = new Set(['if', 'for', 'foreach', 'while', 'switch', 'catch', 'synchronized', 'using', 'lock', 'fixed', 'return', 'else', 'do', 'try', 'when', 'elseif', 'base', 'this', 'super', 'typeof', 'sizeof', 'nameof', 'checked', 'unchecked', 'await', 'throw', 'yield', 'use', 'match', 'new', 'function']);
const NOT_AFTER = new Set(['new', 'class', 'record', 'struct', 'interface', 'enum', 'object', 'extends', 'implements']);

/** The function a `{` opens, from what comes before it since the last `;`, `{` or `}`: its name and where it starts. */
function opens(lang: CodeLang, head: string): { name: string; at: number } | undefined {
  if (lang === 'go') {
    const m = /\bfunc\b\s*(?:\([^)]*\)\s*)?(\w*)\s*(?:\[[^\]]*\]\s*)?\([^)]*\)\s*(?:\([^)]*\)|[\w.*[\]]+)?\s*$/.exec(head);
    return m ? { name: m[1] || '(anonymous)', at: m.index } : undefined;
  }
  if (lang === 'rust') {
    const m = [...head.matchAll(/\bfn\s+(\w+)/g)].pop();
    return m ? { name: m[1], at: m.index } : undefined;
  }
  // an arrow function: `const total = (items) => {`, a callback `items.map((x) => {`
  if (lang === 'js' && /=>\s*$/.test(head)) {
    const m = /([\w$]+)\s*[:=]\s*(?:async\s*)?(?:\([^()]*\)|[\w$]+)\s*(?::[^()=]*)?=>\s*$/.exec(head);
    return { name: m?.[1] ?? '(anonymous)', at: m?.index ?? head.lastIndexOf('=>') };
  }
  // a signature: a name, its parameters, and only a return type, `throws` or `where` after them
  const last = head.lastIndexOf(')');
  if (last < 0 || !/^\s*(?:(?:throws|where)\s[^(){}]*|:\s*[^(){}=;]*)?$/.test(head.slice(last + 1))) return undefined;
  let depth = 0, open = -1;
  for (let i = last; i >= 0 && open < 0; i--) if (head[i] === ')') depth++; else if (head[i] === '(' && --depth === 0) open = i;
  if (open < 0) return undefined;
  const before = head.slice(0, open).replace(/\s*<[^<>]*>\s*$/, '');
  const m = /([\w$]+)\s*$/.exec(before);
  if (!m || before[m.index - 1] === '.' || before[m.index - 1] === '@' || NOT_AFTER.has(/(\S+)\s*$/.exec(before.slice(0, m.index))?.[1] ?? '')) return undefined;
  // Kotlin and PHP say `fun` and `function`; a call with a trailing lambda (`transaction(db) {`) is no function
  if (lang === 'kotlin' && !/\bfun\b/.test(before)) return undefined;
  if (lang === 'php' && !/\bfunction\b/.test(head)) return undefined;
  if (!NOT_A_NAME.has(m[1])) return { name: m[1], at: m.index };
  return (lang === 'js' || lang === 'php') && /\bfunction\b/.test(head) ? { name: '(anonymous)', at: head.search(/\bfunction\b/) } : undefined;
}

function braceFunctions(lang: CodeLang, { code, text }: Lexed, lineOf: (o: number) => number): Span[] {
  // `sig` is the code as signatures are read back: TypeScript's object return types blanked once they close
  const out: Span[] = [], stack: number[] = [], sig = code.split('');
  for (let i = 0; i < code.length; i++) {
    if (code[i] === '{') { stack.push(i); continue; }
    if (code[i] !== '}' || !stack.length) continue;
    const open = stack.pop()!;
    // back to the last `;`, `{` or `}` outside parentheses: a destructured parameter (`({ id }: P)`) or Go's `chan struct{}` is the signature's
    let from = open - 1;
    for (let depth = 0; from >= 0 && open - from < 600; from--) {
      const c = sig[from];
      if (c === ')') depth++;
      else if (c === '(') depth--;
      else if (depth <= 0 && ';{}'.includes(c)) break;
    }
    const head = sig.slice(from + 1, open).join('');
    // a `{` after `):` (`): { ok: boolean } {`, `): Promise<{ id: string }>`) is an object type of the signature, not a block
    if (lang === 'js' && /\)\s*:(?:[^{}();=]*[|&<,])?\s*$/.test(text.slice(from + 1, open))) { for (let x = open; x <= i; x++) if (sig[x] !== '\n') sig[x] = ' '; continue; }
    const f = opens(lang, head);
    if (!f) continue;
    const line = lineOf(from + 1 + f.at);
    out.push({ name: f.name, line, length: lineOf(i) - line + 1, start: open, end: i });
  }
  return out;
}

/** Python's and Ruby's functions, by their indentation: a body is what is indented under its `def` (Ruby: up to its `end`). */
function indentFunctions(lang: CodeLang, code: string): Span[] {
  const lines = code.split('\n'), starts = [0];
  for (const l of lines) starts.push(starts[starts.length - 1] + l.length + 1);
  const indent = (l: string) => /^[ \t]*/.exec(l)![0].length;
  const out: Span[] = [];
  lines.forEach((l, i) => {
    const m = (lang === 'python' ? /^([ \t]*)(?:async[ \t]+)?def[ \t]+(\w+)/ : /^([ \t]*)def[ \t]+(?:self\.)?([\w?!=]+)/).exec(l);
    if (!m) return;
    let end = i;
    if (lang === 'python') {
      // the signature may take several lines; the body is what is indented deeper than its `def`
      for (let depth = (l.match(/\(/g) ?? []).length - (l.match(/\)/g) ?? []).length; depth > 0 && end + 1 < lines.length; ) { end++; depth += (lines[end].match(/\(/g) ?? []).length - (lines[end].match(/\)/g) ?? []).length; }
      for (let j = end + 1; j < lines.length; j++) { if (!lines[j].trim()) continue; if (indent(lines[j]) <= m[1].length) break; end = j; }
    } else if (!/\bend\s*$|^\s*def\s+[\w?!.]+(\([^)]*\))?\s*=/.test(l)) {
      const close = new RegExp(`^${m[1]}end\\b`);
      end = lines.findIndex((x, j) => j > i && close.test(x));
      if (end < 0) end = lines.length - 1;
    }
    out.push({ name: m[2], line: i + 1, length: end - i + 1, start: starts[i], end: starts[end] + lines[end].length });
  });
  return out;
}

/** Size, functions (each with its length and its decisions counted, an approximate cyclomatic complexity) and debt markers. */
export function metricsIn(path: string, src: string): CodeMetrics {
  const lines = src.split('\n').length - (src.endsWith('\n') ? 1 : 0);
  const lang = codeLang(path);
  if (!lang) return { lines, code: 0, functions: [], markers: {} };
  const lexed = lex(lang, src), { code, comments } = lexed;
  const markers: Record<string, number> = {};
  for (const c of comments) for (const m of c.matchAll(MARKER)) markers[m[1]] = (markers[m[1]] ?? 0) + 1;
  // Go's empty `interface{}` and `struct{}` are types, not blocks: a `func Any() interface{} {` is one function
  const braces = lang === 'go' ? { ...lexed, code: code.replace(/\b(?:interface|struct)\s*\{\s*\}/g, (t) => t.replace(/[{}]/g, ' ')) } : lexed;
  const spans = lang === 'python' || lang === 'ruby' ? indentFunctions(lang, code) : braceFunctions(lang, braces, lineIndex(src));
  // each decision counts in the innermost function that holds it: the one that starts last
  const complexity = spans.map(() => 1);
  for (const m of code.matchAll(DECISION[lang])) {
    let best = -1;
    spans.forEach((s, i) => { if (s.start <= m.index && m.index < s.end && (best < 0 || s.start > spans[best].start)) best = i; });
    if (best >= 0) complexity[best]++;
  }
  return {
    lines,
    code: code.split('\n').filter((l) => l.trim()).length,
    functions: spans.map((s, i) => ({ name: s.name, line: s.line, length: s.length, complexity: complexity[i] })).sort((a, b) => a.line - b.line),
    markers,
  };
}

/* ------------------------------ duplication ------------------------------ */

/** A file's lines as duplication compares them: comments out, spaces collapsed; blanks, lone brackets and imports skipped. */
export function codeLines(path: string, src: string): Array<[number, string]> {
  const lang = codeLang(path);
  if (!lang) return [];
  return lex(lang, src).text.split('\n').flatMap((l, i): Array<[number, string]> => {
    const t = l.trim().replace(/\s+/g, ' ');
    return /^[{}()[\];,\s]*$/.test(t) || /^(end|import|from|package|using|use|require|require_relative|namespace|mod)\b/.test(t) ? [] : [[i + 1, t]];
  });
}

export interface DupBlock { file: string; line: number; end: number; lines: number; also: { file: string; line: number } }

/**
 * Blocks of `size` or more lines that repeat within a set of files (normalized windows compared): the lines they cover,
 * and each copy once, said against where the block appears first.
 */
export function duplicatedBlocks(files: Array<{ file: string; lines: Array<[number, string]> }>, size = 6): { lines: number; blocks: DupBlock[] } {
  const keys = files.map((f) => f.lines.slice(0, Math.max(0, f.lines.length - size + 1)).map((_, i) => f.lines.slice(i, i + size).map((l) => l[1]).join('\n')));
  const at = new Map<string, Array<[number, number]>>();
  keys.forEach((ks, fi) => ks.forEach((k, i) => {
    const list = at.get(k);
    if (!list) at.set(k, [[fi, i]]);
    else if (!list.some(([g, j]) => g === fi && Math.abs(j - i) < size)) list.push([fi, i]); // a run that repeats itself is no copy
  }));
  const twin = (fi: number, i: number) => { const list = at.get(keys[fi][i])!; return list.length > 1 && list.some(([g, j]) => g === fi && j === i) ? list.find(([g, j]) => g !== fi || j !== i) : undefined; };
  let lines = 0;
  const blocks: DupBlock[] = [];
  files.forEach((f, fi) => {
    const covered = new Set<number>();
    for (let i = 0; i < keys[fi].length; i++) {
      const other = twin(fi, i);
      if (!other) continue;
      let j = i;
      while (j + 1 < keys[fi].length && twin(fi, j + 1)) j++;
      for (let x = i; x < j + size; x++) covered.add(x);
      const [g, k] = other;
      if (g < fi || (g === fi && k < i)) blocks.push({ file: f.file, line: f.lines[i][0], end: f.lines[j + size - 1][0], lines: j - i + size, also: { file: files[g].file, line: files[g].lines[k][0] } });
      i = j;
    }
    lines += covered.size;
  });
  return { lines, blocks: blocks.sort((a, b) => b.lines - a.lines) };
}
