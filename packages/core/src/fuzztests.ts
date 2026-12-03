/**
 * Fuzzing from the contracts (docs/seguridad-plan.md, 10) against an env that runs. Each contract operation's request
 * (its example, or what a flow's browser sent it) is sent again with one input changed at a time: a value of the wrong
 * type, null, a very long text, an extreme or negative number, and a field it does not declare. A server error, an
 * answer that shows the app's insides (a stack trace, an exception's name, a query) or a wrong value it takes as good
 * is a finding (`fuzz`), with the input and what came back.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { requestOf, signInAll, typeHeader, urlIn, type AuthzIdentity, type AuthzRun, type AuthzTrace } from './authztests.ts';
import { send, type EnvView, type Sent } from './contracttests.ts';
import type { Graph } from './graph.ts';
import { firstLetIn } from './injecttests.ts';
import type { Row } from './knowledge/piece.ts';
import { authzMatrix } from './knowledge/security.ts';
import type { Knowledge } from './knowledge/store.ts';
import { stateDir, type Workspace } from './workspace.ts';

export type FuzzKind = 'server-error' | 'internals' | 'slips';
/** `sent`: the changed request, to replay as an abuse case */
export interface FuzzHit { op: string; contract: string; service: string; field: string; what: string; kind: FuzzKind; status: number; evidence: string; sent?: Sent }
export interface FuzzRun { env: string; at: string; identities: AuthzRun['identities']; ops: number; sent: number; hits: FuzzHit[]; skipped: Array<{ op: string; why: string }> }

/** What an answer shows of the app's insides: a stack frame, an exception's name, a query or a framework's error page. */
export const INSIDES = /\bat [\w$.]+\([\w$]+\.(?:java|kt|scala):\d+\)|Traceback \(most recent call last\)|\bat .+ \(.+\.(?:js|ts|mjs):\d+:\d+\)|\b(?:java\.lang|javax?|org\.(?:springframework|hibernate|postgresql))\.[\w.]+(?:Exception|Error)\b|SQLSTATE|Whitelabel Error Page|Werkzeug Debugger|DEBUG = True/;
/** A GraphQL server's own word for an exception it did not handle, answered with a 200. */
export const GQL_FAILED = /"classification"\s*:\s*"INTERNAL_ERROR"/;
const EXTRA = 'laruFuzzExtra', EXTRA_VALUE = 'laru-extra-7f3';
const MAX_FIELDS = 8;

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
/** The changes one value takes, by its type: [what was sent, the value]. */
function changes(v: Json): Array<[string, Json]> {
  if (typeof v === 'string') return [['a number where it takes text', 12345], ['null', null], ['a text of 10 000 characters', 'A'.repeat(10_000)], ['quotes, brackets and a NUL byte', '\'"<>{}%\u0000']];
  if (typeof v === 'number') return [['a text where it takes a number', 'laru-fuzz'], ['null', null], ['a number past 64 bits', 1e20], ['a negative number', -1]];
  if (typeof v === 'boolean') return [['a text where it takes true or false', 'laru-fuzz'], ['null', null]];
  return [];
}
/** Each leaf of a JSON value with its path, objects and arrays walked. */
function leaves(x: Json, path: string[] = []): Array<{ path: string[]; value: Json }> {
  if (x && typeof x === 'object') return Object.entries(x).flatMap(([k, v]) => leaves(v, [...path, k]));
  return [{ path, value: x }];
}
const setAt = (x: Json, path: string[], v: Json): Json => {
  if (!path.length) return v;
  const [k, ...rest] = path as [string, ...string[]];
  if (Array.isArray(x)) return x.map((y, i) => (String(i) === k ? setAt(y, rest, v) : y));
  return { ...(x as Record<string, Json>), [k]: setAt((x as Record<string, Json>)[k] ?? null, rest, v) };
};
const named = (path: string[]) => path.filter((p) => !/^\d+$/.test(p)).at(-1) ?? path.join('.');

interface Variant { field: string; what: string; target: string; body?: string; slips?: (a: { status: number; text: string }) => boolean }
/**
 * The request changed one input at a time: in a JSON body (a GraphQL one by its variables, or its inline arguments when
 * it has none), in its query string, and once with a field it does not declare.
 */
export function variants(target: string, body?: string): Variant[] {
  const out: Variant[] = [];
  const [path, query] = target.split('?', 2);
  for (const [k, v] of new URLSearchParams(query ?? '')) {
    for (const [what, x] of changes(/^-?\d+(?:\.\d+)?$/.test(v) ? Number(v) : v)) {
      const ps = new URLSearchParams(query); ps.set(k, x === null ? '' : String(x));
      out.push({ field: k, what, target: `${path}?${ps}`, ...(body !== undefined ? { body } : {}) });
    }
  }
  let doc: Json | undefined;
  try { doc = body ? (JSON.parse(body) as Json) : undefined; } catch { doc = undefined; }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return out;
  const gql = typeof (doc as Record<string, Json>).query === 'string', vars = (doc as Record<string, Json>).variables;
  const root: string[] = gql ? ['variables'] : [], within = gql ? vars : doc;
  if (gql && (!vars || typeof vars !== 'object' || !leaves(vars).length)) {
    // inline arguments: each `name: "text"` or `name: 12` of the document, changed in its text
    const q = String((doc as Record<string, Json>).query);
    for (const m of q.matchAll(/(\w+)\s*:\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?)/g)) {
      const value = m[2].startsWith('"') ? (JSON.parse(m[2]) as string) : Number(m[2]);
      for (const [what, x] of changes(value)) out.push({ field: m[1], what, target, body: JSON.stringify({ ...(doc as object), query: q.replace(m[0], `${m[1]}: ${JSON.stringify(x)}`) }) });
    }
    return out;
  }
  if (within && typeof within === 'object') {
    for (const l of leaves(within).slice(0, MAX_FIELDS))
      for (const [what, x] of changes(l.value)) out.push({ field: named(l.path), what, target, body: JSON.stringify(setAt(doc, [...root, ...l.path], x)), ...(typeof l.value === 'number' && x === 'laru-fuzz' ? { slips: (a) => a.status < 300 && !/"errors"\s*:\s*\[\s*\{/.test(a.text) } : {}) });
    // a field it does not declare: taken, it comes back in the answer
    const top = gql ? Object.keys(within).find((k) => (within as Record<string, Json>)[k] && typeof (within as Record<string, Json>)[k] === 'object' && !Array.isArray((within as Record<string, Json>)[k])) : undefined;
    const at = top ? [...root, top] : root, holder = (top ? (within as Record<string, Json>)[top] : within) as Record<string, Json>;
    out.push({ field: EXTRA, what: 'a field it does not declare', target, body: JSON.stringify(setAt(doc, at, { ...holder, [EXTRA]: EXTRA_VALUE })), slips: (a) => a.status < 300 && a.text.includes(EXTRA_VALUE) });
  }
  return out;
}

const cut = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n)}…` : s);
/** What an answer says went wrong: a server error, the app's insides shown, or a wrong input taken. */
export function judge(a: { status: number; text: string }, slips?: (a: { status: number; text: string }) => boolean): { kind: FuzzKind; evidence: string } | undefined {
  const insides = INSIDES.exec(a.text);
  if (a.status >= 500 || GQL_FAILED.test(a.text)) return { kind: 'server-error', evidence: cut(insides ? a.text.slice(Math.max(0, insides.index - 40)) : a.text) };
  if (insides) return { kind: 'internals', evidence: cut(a.text.slice(Math.max(0, insides.index - 40))) };
  if (slips?.(a)) return { kind: 'slips', evidence: cut(a.text) };
  return undefined;
}

export type FuzzProgress = (op: string, sent: number) => void;

/** Every operation with a request, one input changed at a time, as the first caller the app lets in; the run kept as the newest. */
export async function testFuzz(ws: Workspace, k: Pick<Knowledge, 'pieces'>, g: Graph | null, env: string, view: EnvView, o: { identities: AuthzIdentity[]; given: Row[]; traces: AuthzTrace[]; each?: FuzzProgress }): Promise<FuzzRun> {
  const urlOf = urlIn(view), { sessions, identities } = await signInAll(env, view, o);
  const run: FuzzRun = { env, at: new Date().toISOString(), identities, ops: 0, sent: 0, hits: [], skipped: [] };
  const callers = [{}, ...[...sessions.values()].map((s) => s.headers)];
  const pidOf = (svc: string) => o.traces.flatMap((t) => t.participants ?? []).find((p) => p.node === svc)?.id ?? svc.replace(/^svc:/, '');
  for (const op of authzMatrix(k, g).ops) {
    const pid = pidOf(op.service ?? ''), base = urlOf(pid), req = base ? requestOf(op, pid, o.traces) : undefined;
    if (!base || !req) { run.skipped.push({ op: op.op, why: !base ? `${pid || 'its service'} does not run in ${env}` : 'no example and no flow sends it' }); continue; }
    const graphql = /graphql/i.test(op.path);
    const call = async (target: string, body: string | undefined, h: Record<string, string>) => { run.sent++; try { return await send(`${base}${target}`, req.method, body, { ...typeHeader(req), ...h }); } catch { return { status: 0, text: '' }; } };
    const first = await firstLetIn(callers, (h) => call(req.target, req.body, h), graphql);
    if (!first) { run.skipped.push({ op: op.op, why: 'no caller gets an answer to the request as it was sent' }); continue; }
    run.ops++;
    const found = new Set<string>(), as = [...sessions].find(([, s]) => s.headers === first.who)?.[0];
    for (const v of variants(req.target, req.body)) {
      const a = await call(v.target, v.body, first.who), j = judge(a, v.slips);
      o.each?.(op.op, run.sent);
      // one finding per input and what went wrong: the first change that shows it
      if (j && !found.has(`${v.field}|${j.kind}`)) { found.add(`${v.field}|${j.kind}`); run.hits.push({ op: op.op, contract: op.contract, service: op.service ?? '', field: v.field, what: v.what, kind: j.kind, status: a.status, evidence: j.evidence,
        sent: { service: pid, method: req.method, target: v.target, ...(v.body ? { body: v.body } : {}), ...(req.type ? { type: req.type } : {}), ...(as ? { as } : {}) } }); }
    }
  }
  mkdirSync(join(stateDir(ws), 'security'), { recursive: true });
  writeFileSync(join(stateDir(ws), 'security', 'fuzz.json'), JSON.stringify(run, null, 2));
  return run;
}

/** The newest fuzzing run, if any. */
export function readFuzz(ws: Pick<Workspace, 'root'>): FuzzRun | undefined {
  const f = join(stateDir(ws), 'security', 'fuzz.json');
  try { return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as FuzzRun) : undefined; } catch { return undefined; }
}
