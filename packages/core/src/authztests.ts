/**
 * Authorization tests (docs/seguridad-plan.md, 6) against an env that runs: each contract operation sent with no session
 * and as each identity the applied scenario made, and what the app did set against the operation's «Auth». The request
 * is the operation's example or, without one, what a flow's browser sent it in the last runs; a session is the flows'
 * own sign-in sent again with each identity's email and password, carried the way their browser carried it. An
 * operation that lets in who its «Auth» leaves out is a finding (`authz-open`). Mutations are sent too: only on an env
 * that can be thrown away, which the runtime checks.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bodyFields } from './canary.ts';
import { pathRe, RUNNING, send, type EnvView, type Sent } from './contracttests.ts';
import type { Graph } from './graph.ts';
import type { Row } from './knowledge/piece.ts';
import { authzMatrix, nameClass, type AuthzOp, type Need } from './knowledge/security.ts';
import type { Knowledge } from './knowledge/store.ts';
import { stateDir, type Workspace } from './workspace.ts';

export interface AuthzIdentity { name: string; email?: string; username?: string; password?: string }
type Ex = { from: string; to: string; kind: string; method?: string; path?: string; query?: string; reqHeaders?: Record<string, string>; resHeaders?: Record<string, string>; req?: { text?: string }; res?: { text?: string } };
export interface AuthzTrace { participants?: Array<{ id: string; type?: string; node?: string }>; exchanges: Ex[] }
export type AuthzGot = 'allowed' | 'denied' | 'unclear';
/** One operation sent as one caller: `who` is `anon` or an identity; `expected` whether its «Auth» lets that caller in (undefined: it does not say). */
/** `sent`: the request as it went, kept for a call let in where its «Auth» says no, to replay as an abuse case */
export interface AuthzCall { contract: string; op: string; service: string; who: string; role?: string; expected?: boolean; got: AuthzGot; status: number; request: string; sent?: Sent }
export interface AuthzRun {
  env: string; at: string;
  identities: Array<{ name: string; role?: string; signedIn: boolean; why?: string }>;
  calls: AuthzCall[];
  /** the operations it could not send, and why */
  untried: Array<{ contract: string; op: string; why: string }>;
}

const JWT = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/;
const TOKEN_KEY = /^(?:access_?|id_?)?token$|^jwt$/i;
/** What a GraphQL error or a body says when the app refuses who calls (Spring, Apollo, NestJS, and in Spanish). */
const DENIED = /unauthori[sz]ed|forbidden|access(?: is)? denied|not authenticated|unauthenticated|not authori[sz]ed|no autorizado|acceso denegado|sin permiso/i;
const roleWord = (r: string) => r.toLowerCase().replace(/^role_/, '');

/** A session token in a sign-in's answer: a JWT anywhere, or the value of a field named token. */
export function tokenIn(text: string): string | undefined {
  const jwt = JWT.exec(text)?.[0];
  if (jwt) return jwt;
  try {
    let found: string | undefined;
    const walk = (x: unknown): void => { if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (!found && typeof v === 'string' && TOKEN_KEY.test(k)) found = v; else walk(v); } };
    walk(JSON.parse(text));
    return found;
  } catch { return undefined; }
}

/** An identity's role: as its scenario's «Given» row says it (`ana, …, rol USER`), else as its token's claims do. */
export function roleOf(name: string, given: Row[], token?: string): string | undefined {
  const row = given.find((r) => r.kind === 'identity' && String(r.what ?? '').trim().toLowerCase().startsWith(name.toLowerCase()));
  const said = row && /\brol(?:e|es)?\b\s*:?\s*([A-Za-z_][\w-]*)/i.exec(String(row.what))?.[1];
  if (said) return roleWord(said);
  const payload = token && JWT.test(token) ? token.split('.')[1] : undefined;
  if (!payload) return undefined;
  try {
    const c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    for (const k of ['role', 'roles', 'authorities', 'groups', 'scope']) {
      const v = c[k], first = Array.isArray(v) ? v[0] : typeof v === 'string' ? v.split(/[\s,]+/)[0] : undefined;
      const word = typeof first === 'string' ? first : (first as { authority?: string } | undefined)?.authority;
      if (word) return roleWord(word);
    }
  } catch { /* not a token Laru can read */ }
  return undefined;
}

/** Whether an operation's «Auth» lets a caller in: anyone, anyone signed in, or one of its roles; undefined when it does not say. */
export function expects(d: Need | undefined, role: string | undefined, anon: boolean): boolean | undefined {
  if (!d) return undefined;
  if (d.need === 'none') return true;
  if (anon) return false;
  if (d.need === 'required') return true;
  return role ? (d.roles ?? []).some((r) => roleWord(r) === role) : undefined;
}

/** What an answer says of who called: let in, refused, or unclear (the request itself was wrong, or the app failed). */
export function verdict(a: { status: number; text: string }, graphql: boolean): AuthzGot {
  if (a.status === 401 || a.status === 403) return 'denied';
  if (a.status < 200 || a.status >= 300) return 'unclear';
  if (!graphql) return 'allowed';
  try {
    const b = JSON.parse(a.text) as { data?: Record<string, unknown> | null; errors?: unknown[] };
    if ((b.errors ?? []).some((e) => DENIED.test(JSON.stringify(e)))) return 'denied';
    return !b.errors?.length && b.data && Object.values(b.data).some((v) => v !== null) ? 'allowed' : 'unclear';
  } catch { return 'unclear'; }
}

interface Req { method: string; target: string; body?: string; type?: string }
/** The request to send an operation: its example, else what a browser sent it in the last runs (a GraphQL one by its name). */
export function requestOf(o: AuthzOp, pid: string, traces: AuthzTrace[]): Req | undefined {
  const example = (o.example ?? '').replace(/`/g, '').trim().replace(new RegExp(`^${o.method}\\s+`, 'i'), '');
  const [, target, rest = ''] = /^(\/\S*)\s*([\s\S]*)$/.exec(example) ?? [];
  if (target && pathRe(o.path).test(target.split('?')[0])) return { method: o.method, target, ...(rest.trim() ? { body: rest.trim() } : {}) };
  const name = /^(?:query|mutation|subscription) (\w+)$/.exec(o.op)?.[1];
  for (const t of traces) {
    const browsers = new Set((t.participants ?? []).filter((p) => p.type === 'browser').map((p) => p.id));
    const e = t.exchanges.find((x) => x.kind === 'http' && browsers.has(x.from) && x.to === pid && x.method === o.method && !!x.path && pathRe(o.path).test(x.path)
      && (!name || new RegExp(`\\b${name}\\b`).test(x.req?.text ?? '')));
    if (e) return { method: o.method, target: `${e.path}${e.query ? `?${e.query}` : ''}`, ...(e.req?.text ? { body: e.req.text } : {}), ...(e.reqHeaders?.['content-type'] ? { type: e.reqHeaders['content-type'] } : {}) };
  }
  return undefined;
}

/** How the flows sign in: the request that sends an email or user name with a password and gets a session back, and how the browser carried it after. */
interface SignIn { pid: string; req: Req; user: string; password: string; carry: { header: string; prefix: string } | 'cookie' }
/** A request that signs in by its path or its GraphQL field; one that registers, or changes or recovers a password, also answers a session but is no sign-in. */
const LOGIN = /log-?in|sign-?in|authenticat/i, NOT_LOGIN = /regist|sign-?up|creat|change|reset|recover|update/i;
export function signInOf(traces: AuthzTrace[]): SignIn | undefined {
  const found: SignIn[] = [];
  for (const t of traces) {
    const browsers = new Set((t.participants ?? []).filter((p) => p.type === 'browser').map((p) => p.id));
    for (const [i, e] of t.exchanges.entries()) {
      if (e.kind !== 'http' || !browsers.has(e.from) || !e.req?.text || !e.path) continue;
      const f = bodyFields(e.req.text);
      const password = f.find(([k]) => nameClass(k) === 'secret' && /pass|pwd|contrase|clave/i.test(k))?.[1], user = f.find(([k]) => /mail|correo|user|login|usuario/i.test(k))?.[1];
      if (!password || !user) continue;
      const token = tokenIn(e.res?.text ?? ''), cookie = e.resHeaders?.['set-cookie'];
      if (!token && !cookie) continue;
      const later = t.exchanges.slice(i + 1).filter((x) => x.from === e.from);
      const header = token ? later.flatMap((x) => Object.entries(x.reqHeaders ?? {})).find(([, v]) => v.includes(token)) : undefined;
      const carry = header ? { header: header[0], prefix: header[1].slice(0, header[1].indexOf(token!)) } : !token && cookie ? 'cookie' as const : { header: 'authorization', prefix: 'Bearer ' };
      found.push({ pid: e.to, req: { method: e.method ?? 'POST', target: `${e.path}${e.query ? `?${e.query}` : ''}`, body: e.req.text, ...(e.reqHeaders?.['content-type'] ? { type: e.reqHeaders['content-type'] } : {}) }, user, password, carry });
    }
  }
  const field = (body = '') => { try { const q = (JSON.parse(body) as { query?: unknown }).query; return typeof q === 'string' ? /\{\s*(\w+)/.exec(q)?.[1] ?? '' : ''; } catch { return ''; } };
  const what = (x: SignIn) => `${x.req.target} ${field(x.req.body)}`;
  return found.find((x) => LOGIN.test(what(x))) ?? found.find((x) => !NOT_LOGIN.test(what(x)));
}

/** What an answer says went wrong: its first GraphQL error, or its message. */
const refusal = (text: string): string | undefined => {
  try { const b = JSON.parse(text) as { errors?: Array<{ message?: string }>; message?: string; error?: string }; return b.errors?.[0]?.message ?? b.message ?? b.error; } catch { return undefined; }
};
export const swap = (text: string, from: string, to: string) => text.split(JSON.stringify(from).slice(1, -1)).join(JSON.stringify(to).slice(1, -1));

export type AuthzProgress = (c: AuthzCall, done: number, total: number) => void;

/** Where an env answers each participant of the traces over HTTP, if it runs there. */
export const urlIn = (view: EnvView) => (pid: string) => (view.services.some((s) => s.service === pid && RUNNING.has(s.health)) ? view.addresses.find((a) => a.service === pid && a.url.startsWith('http:'))?.url.replace(/\/$/, '') : undefined);
export const typeHeader = (r: { type?: string }): Record<string, string> => (r.type ? { 'content-type': r.type } : {});
export type Sessions = Map<string, { role?: string; headers: Record<string, string> }>;

/** Each identity signed in the way the flows sign in: its session, or why it has none. */
export async function signInAll(env: string, view: EnvView, o: { identities: AuthzIdentity[]; given: Row[]; traces: AuthzTrace[] }): Promise<{ sessions: Sessions; identities: AuthzRun['identities'] }> {
  const urlOf = urlIn(view), identities: AuthzRun['identities'] = [];
  const signIn = signInOf(o.traces), sessions: Sessions = new Map();
  for (const id of o.identities) {
    const login = id.email ?? id.username, base = signIn && urlOf(signIn.pid);
    const said = roleOf(id.name, o.given), say = (why: string) => identities.push({ name: id.name, ...(said ? { role: said } : {}), signedIn: false, why });
    if (!signIn) { say('no flow signs in with an email and a password in the last runs'); continue; }
    if (!base) { say(`${signIn.pid} does not run in ${env}`); continue; }
    if (!login || !id.password) { say('its scenario does not give its email and password'); continue; }
    try {
      const body = swap(swap(signIn.req.body!, signIn.user, login), signIn.password, id.password);
      const a = await send(`${base}${signIn.req.target}`, signIn.req.method, body, typeHeader(signIn.req));
      const token = tokenIn(a.text), sc = a.headers['set-cookie'], cookie = (Array.isArray(sc) ? sc : sc ? [String(sc)] : []).map((c) => c.split(';')[0]).join('; ');
      if (signIn.carry === 'cookie' ? !cookie : !token) { const said = refusal(a.text)?.split(id.password).join('…'); say(`its sign-in answered ${a.status}${said ? `: «${said}»` : ' with no session'}`); continue; }
      const role = roleOf(id.name, o.given, token);
      sessions.set(id.name, { ...(role ? { role } : {}), headers: signIn.carry === 'cookie' ? { cookie } : { [signIn.carry.header]: `${signIn.carry.prefix}${token}` } });
      identities.push({ name: id.name, ...(role ? { role } : {}), signedIn: true });
    } catch (e) { say(`no answer to its sign-in: ${(e as Error).message}`); }
  }
  return { sessions, identities };
}

/** Every operation with a request, as nobody and as each identity that could sign in; the run kept as the newest. */
export async function testAuthz(ws: Workspace, k: Pick<Knowledge, 'pieces'>, g: Graph | null, env: string, view: EnvView, o: { identities: AuthzIdentity[]; given: Row[]; traces: AuthzTrace[]; each?: AuthzProgress }): Promise<AuthzRun> {
  const run: AuthzRun = { env, at: new Date().toISOString(), identities: [], calls: [], untried: [] };
  const urlOf = urlIn(view), headers = typeHeader;
  const pidOf = (svc: string) => o.traces.flatMap((t) => t.participants ?? []).find((p) => p.node === svc)?.id ?? svc.replace(/^svc:/, '');

  // each identity's session, from the flows' own sign-in
  const { sessions, identities } = await signInAll(env, view, o);
  run.identities = identities;

  const { ops } = authzMatrix(k, g);
  const plan = ops.flatMap((op) => {
    const pid = pidOf(op.service ?? ''), base = urlOf(pid), req = base ? requestOf(op, pid, o.traces) : undefined;
    if (!base || !req) { run.untried.push({ contract: op.contract, op: op.op, why: !base ? `${pid || 'its service'} does not run in ${env}` : 'no example and no flow sends it' }); return []; }
    return [{ op, base, req, pid }];
  });
  const total = plan.length * (1 + sessions.size);
  for (const { op, base, req, pid } of plan) {
    for (const [who, s] of [['anon', undefined] as const, ...sessions]) {
      let a: { status: number; text: string };
      try { a = await send(`${base}${req.target}`, req.method, req.body, { ...headers(req), ...s?.headers }); } catch { a = { status: 0, text: '' }; }
      const expected = expects(op.declared, s?.role, !s);
      const call: AuthzCall = {
        contract: op.contract, op: op.op, service: op.service ?? '', who, ...(s?.role ? { role: s.role } : {}), ...(expected !== undefined ? { expected } : {}),
        got: verdict(a, /graphql/i.test(op.path)), status: a.status, request: `${req.method} ${req.target}`,
      };
      if (expected === false && call.got === 'allowed') call.sent = { service: pid, method: req.method, target: req.target, ...(req.body ? { body: req.body } : {}), ...(req.type ? { type: req.type } : {}), ...(s ? { as: who } : {}) };
      run.calls.push(call);
      o.each?.(call, run.calls.length, total);
    }
  }
  mkdirSync(join(stateDir(ws), 'security'), { recursive: true });
  writeFileSync(join(stateDir(ws), 'security', 'authz.json'), JSON.stringify(run, null, 2));
  return run;
}

/** The newest authorization run, if any. */
export function readAuthz(ws: Pick<Workspace, 'root'>): AuthzRun | undefined {
  const f = join(stateDir(ws), 'security', 'authz.json');
  try { return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as AuthzRun) : undefined; } catch { return undefined; }
}

/** The calls an operation's «Auth» says must be refused and the app let in. */
export const openCalls = (r: AuthzRun | undefined) => (r?.calls ?? []).filter((c) => c.expected === false && c.got === 'allowed');
