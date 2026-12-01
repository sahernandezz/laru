/**
 * Sessions and tokens (docs/seguridad-plan.md, 9) against an env that runs. With a session signed in the way the flows
 * sign in, and a request of the flows whose answer depends on it (the probe), it tries what an attacker does with a
 * token: a JWT with `alg: none`, one with a wrong signature, the key that signs them among the secrets written in the
 * code, one that expired an hour ago, the token after its sign-out; and it guesses: wrong passwords in a row against the
 * sign-in, wrong codes against a recovery or one-time code. Each weakness is a finding (`session-weak`).
 */
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { signInAll, signInOf, swap, typeHeader, urlIn, verdict, type AuthzIdentity, type AuthzRun, type AuthzTrace } from './authztests.ts';
import { bodyFields } from './canary.ts';
import { send, type EnvView } from './contracttests.ts';
import { alike } from './injecttests.ts';
import type { Row } from './knowledge/piece.ts';
import { stateDir, type Workspace } from './workspace.ts';

export type SessionCheck = 'alg-none' | 'bad-signature' | 'key-in-code' | 'expired' | 'logout' | 'brute-login' | 'brute-code';
export interface SessionResult { check: SessionCheck; result: 'weak' | 'ok' | 'skipped'; detail: string }
export interface SessionRun { env: string; at: string; service?: string; identities: AuthzRun['identities']; probe?: string; results: SessionResult[] }

const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]*/;
const HMAC: Record<string, string> = { HS256: 'sha256', HS384: 'sha384', HS512: 'sha512' };
/** An answer that says the app is counting: too many tries, a lock, wait. */
const LIMIT = /too many|rate.?limit|locked|blocked|try again later|demasiad|bloquead|intenta(?:lo)? (?:de nuevo )?más tarde/i;
const TRIES = 12;

const gqlQuery = (text = '') => { try { return String((JSON.parse(text) as { query?: unknown }).query ?? ''); } catch { return ''; } };
/** A request that only reads: a GET, or a GraphQL query. */
const reads = (e: AuthzTrace['exchanges'][number]) => e.method === 'GET' || (e.method === 'POST' && /^\s*(?:query\b|\{)/.test(gqlQuery(e.req?.text)));
/** A request that carries a session: a JWT in a header, or a cookie. */
const carries = (e: AuthzTrace['exchanges'][number]) => Object.values(e.reqHeaders ?? {}).some((v) => JWT.test(v)) || Boolean(e.reqHeaders?.cookie);
/** A key as a JWT library may take it: its text, or the bytes its base64 or hex writes. */
const keyForms = (v: string): Buffer[] => [Buffer.from(v, 'utf8'), ...(/^[A-Za-z0-9+/_-]+=*$/.test(v) && v.length % 4 !== 1 ? [Buffer.from(v, 'base64')] : []), ...(/^(?:[0-9a-f]{2})+$/i.test(v) ? [Buffer.from(v, 'hex')] : [])];
const sign = (alg: string, key: Buffer, data: string) => createHmac(HMAC[alg], key).update(data).digest('base64url');

/** Which secret written in the code signs a JWT (HS256/384/512), checked on this machine. */
export function keyOf(token: string, keys: Array<{ where: string; value: string }>): { where: string; key: Buffer } | undefined {
  const [h, p, sig] = token.split('.');
  let alg: string;
  try { alg = String((JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: string }).alg); } catch { return undefined; }
  if (!HMAC[alg]) return undefined;
  for (const k of keys) for (const key of keyForms(k.value)) if (sign(alg, key, `${h}.${p}`) === sig) return { where: k.where, key };
  return undefined;
}

/** A wrong value of the same shape: digits for digits, letters and digits otherwise. */
const wrongLike = (v: string, i: number) => (/^\d+$/.test(v) ? String((Number(v.slice(-6) || 0) + 7919 * (i + 1)) % 10 ** Math.min(v.length, 9)).padStart(v.length, '0') : `${randomBytes(Math.max(4, Math.ceil(v.length / 2))).toString('hex').slice(0, Math.max(v.length, 6))}`);

/** Several wrong tries in a row: limited when one is refused as too many, or the answers change (a lock, a captcha). */
async function guess(send1: (i: number) => Promise<{ status: number; text: string }>): Promise<{ limited: boolean; status: number }> {
  const answers: Array<{ status: number; text: string }> = [];
  for (let i = 0; i < TRIES; i++) answers.push(await send1(i));
  const first = answers[0];
  return { limited: answers.some((a) => a.status === 429 || LIMIT.test(a.text) || a.status !== first.status), status: first.status };
}

/** Every check, as the first identity whose session a request of the flows depends on; the run kept as the newest. */
export async function testSessions(ws: Workspace, env: string, view: EnvView, o: { identities: AuthzIdentity[]; given: Row[]; traces: AuthzTrace[]; keys: Array<{ where: string; value: string }> }): Promise<SessionRun> {
  const urlOf = urlIn(view), signIn = signInOf(o.traces), { sessions, identities } = await signInAll(env, view, o);
  const svc = signIn ? o.traces.flatMap((t) => t.participants ?? []).find((p) => p.id === signIn.pid)?.node ?? `svc:${signIn.pid}` : undefined;
  const run: SessionRun = { env, at: new Date().toISOString(), ...(svc ? { service: svc } : {}), identities, results: [] };
  const say = (check: SessionCheck, result: SessionResult['result'], detail: string) => run.results.push({ check, result, detail });
  const at = (pid: string, target: string) => `${urlOf(pid) ?? ''}${target}`;

  // the probe: a request a browser sent with its session, not one that writes, whose answer changes without it
  const candidates = o.traces.flatMap((t) => {
    const browsers = new Set((t.participants ?? []).filter((p) => p.type === 'browser').map((p) => p.id));
    return t.exchanges.filter((e) => e.kind === 'http' && browsers.has(e.from) && e.path && urlOf(e.to) && reads(e) && carries(e));
  });

  let probe: { e: AuthzTrace['exchanges'][number]; headers: Record<string, string>; valid: { status: number; text: string }; anon: { status: number; text: string }; name: string } | undefined;
  const call = async (e: AuthzTrace['exchanges'][number], h: Record<string, string>) => { try { return await send(at(e.to, `${e.path}${e.query ? `?${e.query}` : ''}`), e.method ?? 'GET', e.req?.text, { ...typeHeader({ type: e.reqHeaders?.['content-type'] }), ...h }); } catch { return { status: 0, text: '' }; } };
  for (const e of candidates.slice(0, 20)) {
    const anon = await call(e, {});
    for (const [name, s] of sessions) {
      const valid = await call(e, s.headers);
      if (verdict(valid, /graphql/i.test(e.path!)) === 'allowed' && (verdict(anon, /graphql/i.test(e.path!)) === 'denied' || !alike(anon, valid))) { probe = { e, headers: s.headers, valid, anon, name }; break; }
    }
    if (probe) break;
  }
  const label = probe ? `${probe.e.method} ${probe.e.path}` : undefined;
  if (label) run.probe = `${label} as ${probe!.name}`;
  const header = probe && Object.entries(probe.headers).find(([, v]) => JWT.test(v));
  const token = header?.[1].match(JWT)?.[0];
  const works = async (value: string) => { const a = await call(probe!.e, { ...probe!.headers, [header![0]]: header![1].replace(token!, value) }); return verdict(a, /graphql/i.test(probe!.e.path!)) === 'allowed' && alike(a, probe!.valid) && !alike(a, probe!.anon); };

  const noProbe = !sessions.size ? 'no identity could sign in' : 'no request of the flows answers otherwise without its session';
  if (!probe || !token) {
    const why = !probe ? noProbe : 'the session is not a JWT';
    for (const c of ['alg-none', 'bad-signature', 'key-in-code', 'expired'] as const) say(c, 'skipped', why);
  } else {
    const [h, p] = token.split('.') as [string, string];
    say('alg-none', (await works(`${b64({ alg: 'none', typ: 'JWT' })}.${p}.`)) ? 'weak' : 'ok', `a token with alg "none" and no signature, on ${label}`);
    say('bad-signature', (await works(`${h}.${p}.${createHmac('sha256', randomBytes(32)).update(`${h}.${p}`).digest('base64url')}`)) ? 'weak' : 'ok', `a token signed with another key, on ${label}`);
    const known = keyOf(token, o.keys);
    let alg = '';
    try { alg = String((JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: string }).alg); } catch { /* checked above: it signed in */ }
    say('key-in-code', known ? 'weak' : 'ok', known ? `the session tokens are signed with the key written in ${known.where}: anyone with the code can forge one for any account` : HMAC[alg] ? `none of the ${o.keys.length} secrets written in the code signs them` : `signed with ${alg}, a key pair`);
    if (!known) say('expired', 'skipped', 'needs the signing key to make an expired token');
    else {
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>, now = Math.floor(Date.now() / 1000);
      const old = b64({ ...claims, iat: now - 7200, exp: now - 3600 });
      say('expired', (await works(`${h}.${old}.${sign(alg, known.key, `${h}.${old}`)}`)) ? 'weak' : 'ok', `a token that expired an hour ago, signed with its key, on ${label}`);
    }
  }

  // the session after its sign-out, when a flow signs out against the server
  const out = o.traces.flatMap((t) => t.exchanges).find((e) => e.kind === 'http' && /log-?out|sign-?out/i.test(`${e.path ?? ''} ${e.req?.text ?? ''}`));
  if (!out) say('logout', 'skipped', 'no flow signs out against the server: a token lives until it expires');
  else if (!probe) say('logout', 'skipped', noProbe);
  else {
    await call(out, probe.headers);
    const still = await call(probe.e, probe.headers);
    say('logout', alike(still, probe.valid) && verdict(still, /graphql/i.test(probe.e.path!)) === 'allowed' ? 'weak' : 'ok', `${out.method} ${out.path}, then ${label} with the same session`);
  }

  // guessing: wrong passwords against the sign-in, wrong codes against a recovery or one-time code
  const who = o.identities.find((i) => i.email ?? i.username);
  if (!signIn || !urlOf(signIn.pid) || !who) say('brute-login', 'skipped', !signIn ? 'no flow signs in with an email and a password' : !who ? 'no identity to try' : `${signIn.pid} does not run in ${env}`);
  else {
    const g = await guess((i) => send(at(signIn.pid, signIn.req.target), signIn.req.method, swap(swap(signIn.req.body!, signIn.user, (who.email ?? who.username)!), signIn.password, `${wrongLike('abcdefgh', i)}-x`), typeHeader(signIn.req)).catch(() => ({ status: 0, text: '' })));
    say('brute-login', g.limited ? 'ok' : 'weak', `${TRIES} wrong passwords in a row for ${who.name} at ${signIn.req.method} ${signIn.req.target}${g.limited ? ': the app counted them' : ` were answered alike (${g.status}), with no limit or lock`}`);
  }
  const codeReq = o.traces.flatMap((t) => t.exchanges).map((e) => ({ e, f: bodyFields(e.req?.text ?? '').find(([k]) => /^(?:code|codigo|c[oó]digo|otp|pin|verification_?code|recovery_?code|codeRecovery|recoveryCode)$/i.test(k)) }))
    .find(({ e, f }) => f && e.kind === 'http' && /recover|reset|verif|otp|2fa|mfa|code/i.test(e.path ?? '') && urlOf(e.to));
  if (!codeReq) say('brute-code', 'skipped', 'no flow sends a recovery or one-time code');
  else {
    const { e, f } = codeReq as { e: AuthzTrace['exchanges'][number]; f: [string, string] };
    const g = await guess((i) => call({ ...e, req: { text: swap(e.req!.text!, f[1], wrongLike(f[1], i)) } }, {}));
    say('brute-code', g.limited ? 'ok' : 'weak', `${TRIES} wrong codes in a row at ${e.method} ${e.path}${g.limited ? ': the app counted them' : ` were answered alike (${g.status}), with no limit or lock: a code can be guessed`}`);
  }
  mkdirSync(join(stateDir(ws), 'security'), { recursive: true });
  writeFileSync(join(stateDir(ws), 'security', 'session.json'), JSON.stringify(run, null, 2));
  return run;
}

/** The newest sessions run, if any. */
export function readSessions(ws: Pick<Workspace, 'root'>): SessionRun | undefined {
  const f = join(stateDir(ws), 'security', 'session.json');
  try { return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as SessionRun) : undefined; } catch { return undefined; }
}
