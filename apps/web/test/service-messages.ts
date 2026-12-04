/**
 * The messages the service can send the web: every error its code throws (core, runtime, trace and the HTTP service),
 * every `error:` it answers or keeps without a throw, a project's `problem:` and what a report lists as `problems`, as
 * templates where each `${…}` is `{0}`, `{1}`… in order. One with no words of its own (`${a}: ${b}`, a variable) gives
 * none. Used by service-es.test.ts, which holds the web's Spanish for each.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCES = ['packages/core/src', 'packages/runtime/src', 'packages/trace/src', 'apps/cli/src/daemon.ts'];
const files = (p: string): string[] => (statSync(join(root, p)).isDirectory() ? readdirSync(join(root, p)).flatMap((f) => files(join(p, f))) : p.endsWith('.ts') ? [p] : []);

/** The end of a balanced span that starts after an opening bracket, quotes and template expressions skipped. */
function close(s: string, i: number): number {
  for (let depth = 1; i < s.length; i++) {
    const c = s[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth === 0) return i;
    else if (`'"\``.includes(c)) i = quoted(s, i);
  }
  return i;
}
/** The index of the quote that closes the literal opening at i. */
function quoted(s: string, i: number): number {
  const q = s[i];
  for (i++; i < s.length && s[i] !== q; i++) {
    if (s[i] === '\\') i++;
    else if (q === '`' && s[i] === '$' && s[i + 1] === '{') i = close(s, i + 2);
  }
  return i;
}
/** The literals an argument says as a whole message: itself, or each branch of a ternary. */
function messages(arg: string): string[] {
  const a = arg.trim();
  const lit = /^(['"`])/.exec(a);
  if (lit && quoted(a, 0) === a.length - 1) return [a];
  // cond ? 'x' : 'y' at the top level: each branch
  let depth = 0, q = -1;
  for (let i = 0; i < a.length; i++) {
    const c = a[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (`'"\``.includes(c)) i = quoted(a, i);
    else if (depth === 0 && c === '?' && a[i + 1] !== '?' && a[i + 1] !== '.' && q < 0) q = i;
    else if (depth === 0 && c === ':' && q >= 0) return [...messages(a.slice(q + 1, i)), ...messages(a.slice(i + 1))];
  }
  return [];
}
const ESCAPED: Record<string, string> = { n: '\n', t: '\t' };
/** The string literals an expression holds, at any depth (a `${…}` of a message may say a part of it: `; known: ${x}`). */
function literals(expr: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < expr.length; i++) if (`'"\``.includes(expr[i])) { const end = quoted(expr, i); out.push(expr.slice(i, end + 1)); i = end; }
  return out;
}
/** A literal as the template it gives at run time; `parts` gets what its `${…}` say in words of their own. */
function template(lit: string, parts: string[] = []): string {
  const q = lit[0], body = lit.slice(1, -1);
  if (q !== '`') return body.replace(/\\(.)/g, (_, c: string) => ESCAPED[c] ?? c);
  let out = '', n = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\') { const c = body[++i]; out += ESCAPED[c] ?? c; continue; }
    if (body[i] === '$' && body[i + 1] === '{') { const end = close(body, i + 2); parts.push(...literals(body.slice(i + 2, end))); i = end; out += `{${n++}}`; continue; }
    out += body[i];
  }
  return out;
}
/** The top-level arguments of a call's argument list. */
function args(list: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (`'"\``.includes(c)) i = quoted(list, i);
    else if (c === ',' && depth === 0) { out.push(list.slice(from, i)); from = i + 1; }
  }
  return [...out, list.slice(from)];
}

export function serviceMessages(): string[] {
  const out = new Set<string>();
  const keep = (lit: string) => {
    const parts: string[] = [], t = template(lit, parts);
    if ((t.replace(/\{\d+\}/g, '').match(/[a-záéíóúñ]{2,}/gi) ?? []).length >= 2) out.add(t);
    parts.forEach(keep);
  };
  for (const f of SOURCES.flatMap(files)) {
    const s = readFileSync(join(root, f), 'utf8');
    for (const m of s.matchAll(/throw new ([A-Za-z]*Error)\(/g)) {
      const start = m.index! + m[0].length, all = args(s.slice(start, close(s, start)));
      // HttpError(status, message, …): the message is its second argument
      messages((m[1] === 'HttpError' ? all[1] : all[0]) ?? '').forEach(keep);
    }
    for (const m of s.matchAll(/\b(?:error|problem): (?=['"`])/g)) { const i = m.index! + m[0].length; keep(s.slice(i, quoted(s, i) + 1)); }
    // what a report lists as its problems (a review's: a project not cloned, files not shown)
    for (const m of s.matchAll(/\bproblems\.push\(/g)) { const start = m.index! + m[0].length; messages(args(s.slice(start, close(s, start)))[0] ?? '').forEach(keep); }
  }
  return [...out].sort();
}
