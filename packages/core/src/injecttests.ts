/**
 * Injection guided by the traces (docs/seguridad-plan.md, 8). The last runs say which parameter of each request reaches
 * a query (its value inside a SQL literal the app sent), an outgoing URL (to an external system) or comes back in the
 * answer; only those are tried, each with the payloads of where it goes, against an env that can be thrown away: a quote
 * and a true/false pair for SQL, an address on this machine for an outgoing URL, template expressions for an answer.
 * What the app does with them (a database error, a different answer to true and false, a connection it tried, an
 * expression it evaluated) is a finding (`injection`), with the payload and the query or address the value reached.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { signInAll, swap, typeHeader, urlIn, verdict, type AuthzIdentity, type AuthzRun, type AuthzTrace } from './authztests.ts';
import { bodyFields } from './canary.ts';
import { send, type EnvView, type Sent } from './contracttests.ts';
import type { Row } from './knowledge/piece.ts';
import { nameClass } from './knowledge/security.ts';
import { stateDir, type Workspace } from './workspace.ts';

type Ex = AuthzTrace['exchanges'][number] & { endpoint?: string; t0?: number };
export type SinkKind = 'sql' | 'url' | 'reflected';
/** Where a parameter's value went: a query (`at` its table), an outgoing URL (`at` the external) or the answer. */
export interface Sink { kind: SinkKind; at: string; text: string }
/** A parameter of a request the browser sent, with the request to send again and where its value went. */
export interface Tainted { op: string; service: string; pid: string; method: string; target: string; body?: string; type?: string; field: string; value: string; sinks: Sink[] }
/** `sent`: the request with the payload, kept for a hit, to replay as an abuse case (a true/false pair keeps none: it takes both answers) */
export interface InjectTry { op: string; service: string; field: string; kind: SinkKind; payload: string; hit: boolean; status: number; evidence?: string; sent?: Sent }
export interface InjectRun { env: string; at: string; identities: AuthzRun['identities']; tries: InjectTry[]; skipped: Array<{ op: string; field: string; why: string }> }

const cut = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The first field a GraphQL document asks for: what the request does. */
const gqlField = (body = '') => { try { const q = (JSON.parse(body) as { query?: unknown }).query; return typeof q === 'string' ? /\{\s*(\w+)/.exec(q)?.[1] : undefined; } catch { return undefined; } };
const opOf = (e: Ex) => { const f = e.path?.endsWith('graphql') ? gqlField(e.req?.text) : undefined; return f ? `${e.method ?? 'POST'} ${e.path} ${f}` : (e.endpoint?.split(':').slice(2).join(':') || `${e.method} ${e.path}`); };

/** A value that is an absolute http(s) address, as a URL. */
const urlOr = (v: string) => { try { return /^https?:\/\//.test(v) ? new URL(v) : undefined; } catch { return undefined; } };
/** The parameters a request carries that can be told apart: its body's fields and its query's, no secret, nothing too short to find again. */
function paramsOf(e: Ex): Array<[string, string]> {
  const query = [...new URLSearchParams(e.query ?? '')];
  return [...bodyFields(e.req?.text ?? ''), ...query].filter(([k, v]) => k !== 'operationName' && nameClass(k) !== 'secret' && v.length >= 3 && !/^(?:true|false|null)$/.test(v) && !/^\d{1,3}$/.test(v));
}

/** Each parameter of the browser's requests whose value the traces show reaching a query, an outgoing URL or the answer. */
export function taintedParams(traces: AuthzTrace[]): Tainted[] {
  const out = new Map<string, Tainted>();
  for (const t of traces) {
    const part = new Map((t.participants ?? []).map((p) => [p.id, p]));
    const exs = t.exchanges as Ex[];
    for (const [i, e] of exs.entries()) {
      if (e.kind !== 'http' || part.get(e.from)?.type !== 'browser' || !e.path) continue;
      const later = exs.slice(i + 1).filter((x) => part.get(x.from)?.type !== 'browser');
      for (const [field, value] of paramsOf(e)) {
        const literal = new RegExp(`'[^']*${esc(value.replace(/'/g, "''"))}[^']*'`), sinks: Sink[] = [], u = urlOr(value);
        for (const x of later) {
          if (x.kind === 'sql' && x.req?.text && literal.test(x.req.text)) sinks.push({ kind: 'sql', at: part.get(x.to)?.node ?? x.to, text: cut(x.req.text) });
          const where = `${x.path ?? ''}?${x.query ?? ''}`;
          if (x.kind === 'http' && part.get(x.to)?.type === 'external' && (where.includes(value) || where.includes(encodeURIComponent(value)) || (u && (x.to === u.hostname || part.get(x.to)?.node === `ext:${u.hostname}`) && (x.path || '/') === u.pathname))) sinks.push({ kind: 'url', at: part.get(x.to)?.node ?? x.to, text: cut(`${x.method ?? 'GET'} ${x.path}${x.query ? `?${x.query}` : ''}`) });
        }
        if (e.res?.text?.includes(value)) sinks.push({ kind: 'reflected', at: 'response', text: cut(e.res.text) });
        if (!sinks.length) continue;
        const op = opOf(e), key = `${op}|${field}`;
        if (!out.has(key)) out.set(key, { op, service: part.get(e.to)?.node ?? `svc:${e.to}`, pid: e.to, method: e.method ?? 'GET', target: `${e.path}${e.query ? `?${e.query}` : ''}`, ...(e.req?.text ? { body: e.req.text } : {}), ...(e.reqHeaders?.['content-type'] ? { type: e.reqHeaders['content-type'] } : {}), field, value, sinks: [...new Map(sinks.map((s) => [s.kind, s])).values()] });
      }
    }
  }
  return [...out.values()];
}

/** What a database says when a quote breaks the query it was concatenated into. */
export const SQL_ERROR = /SQL syntax|SQLSTATE|PSQLException|org\.postgresql|ORA-\d{5}|SQLITE_ERROR|MySQLSyntax|syntax error at or near|unterminated quoted string|Unclosed quotation mark|SQLGrammarException|JDBC exception/i;
/** What an app says when it tried to reach an address it was handed. */
export const CONNECT = /connection refused|ECONNREFUSED|Connect to (?:127\.0\.0\.1|localhost):9\b|I\/O error on (?:GET|POST|PUT)|connect timed out/i;
const SSRF = 'http://127.0.0.1:9/laru-ssrf';
/** One value every common template engine evaluates to 1337 (Jinja, Twig, Freemarker, Thymeleaf, ERB, Pug, JS templates). */
const SSTI = '{{7*191}}${7*191}<%= 7*191 %>#{7*191}*{7*191}';
/** Two answers alike: the same status and a length within 3 %. */
export const alike = (a: { status: number; text: string }, b: { status: number; text: string }) => a.status === b.status && Math.abs(a.text.length - b.text.length) <= Math.max(2, a.text.length * 0.03);

/** A parameter's value replaced in its request, where it was: the body (as JSON writes it) or the query. */
function withValue(t: Tainted, v: string): { target: string; body?: string } {
  const [path, query] = t.target.split('?', 2), ps = new URLSearchParams(query ?? '');
  const keys = [...ps].filter(([, x]) => x === t.value).map(([k]) => k);
  for (const k of keys) ps.set(k, v);
  return { target: keys.length ? `${path}?${ps}` : t.target, ...(t.body !== undefined ? { body: swap(t.body, t.value, v) } : {}) };
}

type Answer = { status: number; text: string };
/** The first caller (no session first, then each session) the app answers without refusing or failing, and that answer. */
export async function firstLetIn(callers: Array<Record<string, string>>, call: (h: Record<string, string>) => Promise<Answer>, graphql: boolean): Promise<{ who: Record<string, string>; baseline: Answer } | undefined> {
  for (const h of callers) { const a = await call(h); if (verdict(a, graphql) !== 'denied' && a.status > 0 && a.status < 500) return { who: h, baseline: a }; }
  return undefined;
}

export type InjectProgress = (t: InjectTry, done: number) => void;

/** Every tainted parameter tried with the payloads of where it goes, as the first caller the app lets in; the run kept as the newest. */
export async function testInjection(ws: Workspace, env: string, view: EnvView, o: { identities: AuthzIdentity[]; given: Row[]; traces: AuthzTrace[]; each?: InjectProgress }): Promise<InjectRun> {
  const urlOf = urlIn(view), { sessions, identities } = await signInAll(env, view, o);
  const run: InjectRun = { env, at: new Date().toISOString(), identities, tries: [], skipped: [] };
  const callers = [{}, ...[...sessions.values()].map((s) => s.headers)];
  for (const t of taintedParams(o.traces)) {
    const base = urlOf(t.pid);
    if (!base) { run.skipped.push({ op: t.op, field: t.field, why: `${t.pid} does not run in ${env}` }); continue; }
    const gql = /graphql/i.test(t.target);
    const call = async (v: string, h: Record<string, string>) => { const r = withValue(t, v); try { return await send(`${base}${r.target}`, t.method, r.body, { ...typeHeader(t), ...h }); } catch { return { status: 0, text: '' }; } };
    // the first caller the app lets in with the request as the flow sent it: what changes after is the payload's doing
    const first = await firstLetIn(callers, (h) => call(t.value, h), gql);
    if (!first) { run.skipped.push({ op: t.op, field: t.field, why: 'no caller gets an answer to the request as the flow sent it' }); continue; }
    const { who, baseline } = first, as = [...sessions].find(([, s]) => s.headers === who)?.[0];
    const tried = (kind: SinkKind, payload: string, hit: boolean, a: { status: number; text: string }, evidence?: string) => {
      const r = withValue(t, payload), pair = payload.includes(' / ');
      const x: InjectTry = { op: t.op, service: t.service, field: t.field, kind, payload, hit, status: a.status, ...(hit && evidence ? { evidence } : {}),
        ...(hit && !pair ? { sent: { service: t.pid, method: t.method, target: r.target, ...(r.body ? { body: r.body } : {}), ...(t.type ? { type: t.type } : {}), ...(as ? { as } : {}) } } : {}) };
      run.tries.push(x);
      o.each?.(x, run.tries.length);
    };
    const kinds = new Set(t.sinks.map((s) => s.kind)), numeric = /^-?\d+(?:\.\d+)?$/.test(t.value);
    if (kinds.has('sql')) {
      const quote = await call(`${t.value}'`, who), err = SQL_ERROR.exec(quote.text)?.[0];
      tried('sql', `${t.value}'`, Boolean(err) && !SQL_ERROR.test(baseline.text), quote, err && `the answer says «${err}»; the query it reaches: ${t.sinks.find((s) => s.kind === 'sql')!.text}`);
      const [yes, no] = numeric ? [`${t.value} AND 1=1`, `${t.value} AND 1=2`] : [`${t.value}' AND '1'='1`, `${t.value}' AND '1'='2`];
      const ay = await call(yes, who), an = await call(no, who), hit = alike(ay, baseline) && !alike(an, baseline);
      tried('sql', `${yes} / ${no}`, hit, an, `true answers as the original (${ay.status}, ${ay.text.length} bytes) and false otherwise (${an.status}, ${an.text.length} bytes); the query it reaches: ${t.sinks.find((s) => s.kind === 'sql')!.text}`);
    }
    if (kinds.has('url')) {
      const a = await call(SSRF, who), said = CONNECT.exec(a.text)?.[0];
      tried('url', SSRF, Boolean(said) && !CONNECT.test(baseline.text), a, said && `the answer says «${said}»: the app tried the address it was handed; it reaches ${t.sinks.find((s) => s.kind === 'url')!.at}`);
    }
    if (kinds.has('reflected')) {
      const a = await call(SSTI, who), hit = a.text.includes('1337') && !baseline.text.includes('1337');
      tried('reflected', SSTI, hit, a, 'the answer holds 1337: a template evaluated 7*191');
    }
  }
  mkdirSync(join(stateDir(ws), 'security'), { recursive: true });
  writeFileSync(join(stateDir(ws), 'security', 'inject.json'), JSON.stringify(run, null, 2));
  return run;
}

/** The newest injection run, if any. */
export function readInjection(ws: Pick<Workspace, 'root'>): InjectRun | undefined {
  const f = join(stateDir(ws), 'security', 'inject.json');
  try { return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as InjectRun) : undefined; } catch { return undefined; }
}

/** The tries where the app did what the payload asked. */
export const injectionHits = (r: InjectRun | undefined) => (r?.tries ?? []).filter((t) => t.hit);
