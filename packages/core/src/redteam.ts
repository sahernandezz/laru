/**
 * Red-team mode (docs/seguridad-plan.md, 22): the agent attacks the app running in a disposable env, against the clock,
 * inside a live session that records every hop. It starts from a plan this module writes from what Laru knows (the open
 * threats, the endpoints that ask for nobody, the operations with no «Auth», the inputs that reach a query, the threats
 * no abuse case attempts yet); each attack that works is noted with the requests that did it, and when the round ends
 * each one becomes the draft of an abuse case: a flow of kind abuse whose spec replays it and passes when the app
 * refuses it.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { signInOf, swap, type AuthzTrace } from './authztests.ts';
import { GQL_FAILED, INSIDES } from './fuzztests.ts';
import type { FieldValue } from './knowledge/piece.ts';
import type { SecurityContext } from './security.ts';
import { stateDir, type Workspace } from './workspace.ts';

/**
 * A request as the agent sent it: to which service of the env, as whom (an identity of the scenario), with what body.
 * Replayed in an abuse case, the app holds when it refuses it; `check` safe: when it answers without failing inside;
 * `hide`: when its answer does not show that (a regex); `check` todo: what shows it is written by hand.
 */
export interface RedRequest { service: string; port?: number; method: string; path: string; body?: string; type?: string; as?: string; got?: number; check?: 'safe' | 'todo'; hide?: string }
export interface RedFinding { n: number; at: string; what: string; threat?: string; requests: RedRequest[]; flow?: string }
export interface RedTeam { session: string; env: string; goal?: string; startedAt: string; until: string; minutes: number; found: RedFinding[]; stoppedAt?: string }

const dir = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'security', 'redteam');
export function saveRedTeam(ws: Pick<Workspace, 'root'>, r: RedTeam): RedTeam {
  mkdirSync(dir(ws), { recursive: true });
  writeFileSync(join(dir(ws), `${r.session}.json`), JSON.stringify(r, null, 2));
  return r;
}
export function readRedTeam(ws: Pick<Workspace, 'root'>, session: string): RedTeam | undefined {
  const f = join(dir(ws), `${session.replace(/[^\w-]/g, '')}.json`);
  try { return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as RedTeam) : undefined; } catch { return undefined; }
}
/** Every round, the newest first. */
export function redTeams(ws: Pick<Workspace, 'root'>): RedTeam[] {
  if (!existsSync(dir(ws))) return [];
  return readdirSync(dir(ws)).filter((f) => f.endsWith('.json')).flatMap((f) => { const r = readRedTeam(ws, f.slice(0, -5)); return r ? [r] : []; }).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
/** Minutes left of a round at `now` (0 when its time is up). */
export const minutesLeft = (r: RedTeam, now = Date.now()) => Math.max(0, Math.ceil((Date.parse(r.until) - now) / 60_000));

/**
 * The plan of attack, the most promising first: what the model says is open, what the code leaves open, what the
 * contracts do not guard, where an input reaches a query, the threats no abuse case attempts; with the rules of the round.
 */
export function redTeamBrief(c: SecurityContext, r: Pick<RedTeam, 'session' | 'env' | 'until' | 'minutes' | 'goal'>, o: { addresses: string[]; who: string[] }): string {
  const targets: string[] = [];
  for (const t of c.threats.rows.filter((x) => x.status === 'open' || x.proven === 'failing')) targets.push(`threat ${t.stride} on ${t.element}: ${t.threat.length > 160 ? `${t.threat.slice(0, 160)}…` : t.threat}`);
  for (const s of c.surface.filter((x) => x.open.length)) targets.push(`${s.name} takes ${s.open.length} endpoints with no auth in its code: ${s.open.slice(0, 6).join(', ')}${s.open.length > 6 ? ', …' : ''}`);
  const loose = c.authz.ops.filter((x) => !x.declared);
  if (loose.length) targets.push(`${loose.length} operations whose contract says nobody may or may not call them (no «Auth»): ${loose.slice(0, 8).map((x) => x.op).join(', ')}${loose.length > 8 ? ', …' : ''}: try each without a session and as each role`);
  for (const x of (c.authz.tested?.calls ?? []).filter((y) => y.expected === false && y.got === 'allowed').slice(0, 5)) targets.push(`the authorization tests saw ${x.op} let ${x.who} in: what can be done with it?`);
  for (const x of c.injection.reach.slice(0, 6)) targets.push(`${x.op} · ${x.field} reaches ${x.sinks.map((s) => s.kind).join(', ')}: injection`);
  for (const t of c.abuse.uncovered.slice(0, 6)) targets.push(`no abuse case attempts yet: ${t.stride} on ${t.element}`);
  const out = [
    `Red-team round ${r.session} on ${r.env}${r.goal ? `: ${r.goal}` : ''}; ${r.minutes} minutes, until ${r.until.slice(11, 16)} UTC.`,
    'Rules: attack only this env (its addresses below), never anything outside it; the session records every hop. Before each attempt, session_mark what you try; each attack that works, redteam_found with the requests that did it (service, method, path, body, as whom). When the time is up, or you are done, redteam_stop: each finding becomes an abuse case to fill in.',
    `The env: ${o.addresses.join(', ') || '(no address: env_status)'}`,
    `Who can sign in: ${o.who.join(', ') || 'nobody the scenario says (scenario_list)'}; their passwords are the scenario's, never written here.`,
    '', 'Where to look first:', ...targets.slice(0, 20).map((t, i) => `${i + 1}. ${t}`),
  ];
  if (!targets.length) out.push('(nothing open known: start from the attack surface, security_context part surface)');
  return out.join('\n');
}

const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}'`;
/** A JSON value as source: a run of one character as long as a fuzzer sends, made with repeat(). */
const lit = (v: unknown): string => (typeof v === 'string' ? (/^(.)\1{63,}$/s.test(v) ? `${quote(v[0])}.repeat(${v.length})` : quote(v))
  : Array.isArray(v) ? `[${v.map(lit).join(', ')}]`
  : v && typeof v === 'object' ? `{ ${Object.entries(v).map(([k, x]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : quote(k)}: ${lit(x)}`).join(', ')} }`
  : JSON.stringify(v));
/** A body as the spec sends it: a JSON one as an object (Playwright sends it as JSON), anything else as it is. */
const bodyLit = (b: string) => { try { return { data: lit(JSON.parse(b)), json: true }; } catch { return { data: quote(b), json: false }; } };
/** What shows an answer is the app's insides failing: a server error page, a stack, GraphQL's unhandled error. */
const UNSAFE = `${INSIDES.source}|${GQL_FAILED.source}`;

/** How the app signs in by its API, read off the flows' own sign-in: the request with «user» and «password» in its body, and how the session travels after. */
export interface SignInRecipe { service: string; port?: number; method: string; path: string; body: string; type?: string; carry: { header: string; prefix: string } | 'cookie' }
/**
 * How the flows sign in, as an abuse case's spec does it: their last sign-in by the API with the email and password
 * left as «user» and «password», sent to its service's port (`portOf`). None when no flow signs in that way, or when
 * its values cannot be told apart in its body: a spec never carries an identity's password, nor signs everyone in as one.
 */
export function signInRecipe(traces: AuthzTrace[], portOf: (service: string) => number | undefined): SignInRecipe | undefined {
  const s = signInOf(traces);
  if (!s?.req.body) return undefined;
  // as JSON writes them, or as a form does
  const out = (b: string, v: string, as: string) => swap(b, v, as).split(encodeURIComponent(v)).join(as);
  const body = out(out(s.req.body, s.user, '«user»'), s.password, '«password»');
  // a value left in it would be written, or sign everyone in as whoever the flow was
  if (!body.includes('«user»') || !body.includes('«password»')) return undefined;
  const port = portOf(s.pid);
  return { service: s.pid, ...(port ? { port } : {}), method: s.req.method, path: s.req.target, body, ...(s.req.type ? { type: s.req.type } : {}), carry: s.carry };
}

/** What an abuse case is about: what was found, the threat it proves, the requests that replay it; `byHand`, what is left to write by hand. */
export interface AbuseAttack { what: string; threat?: string; requests: RedRequest[]; byHand?: string }

const expected = (q: RedRequest) => (q.check === 'todo' ? 'Por escribir: qué muestra que la app ya no cae' : q.check === 'safe' ? 'La app responde sin un error del servidor ni mostrar su interior' : q.hide ? 'La respuesta no muestra la señal del ataque' : 'La app lo rechaza (un 4xx o un error), y nada cambia');
/**
 * An attack as the draft of an abuse case: its flow's fields (the attack as steps, each with what the app must do) and
 * its spec, which sends each request through the API as the identity that sent it (signed in the way the flows sign
 * in, when `signIn` says how) and passes when the app holds: it refuses it, answers without failing inside, or does not
 * show the attack's sign. `origin` says where it was found, as a phrase.
 */
export function abuseDraft(f: AbuseAttack, origin: string, o: { signIn?: SignInRecipe } = {}): { fields: Record<string, FieldValue>; needs: string[]; spec: (title: string) => string } {
  const needs = [...new Set(f.requests.map((q) => `svc:${q.service}`))];
  const who = [...new Set(f.requests.map((q) => q.as).filter((x): x is string => Boolean(x)))];
  const steps = f.requests.length ? f.requests.map((q) => ({ step: `${q.method} ${q.path.length > 80 ? `${q.path.slice(0, 80)}…` : q.path}${q.as ? ` como ${q.as}` : ' sin sesión'}`, actor: q.as ?? 'Atacante', service: `svc:${q.service}`, expected: expected(q) }))
    : [{ step: 'El ataque, por escribir', actor: 'Atacante', expected: f.byHand ?? 'La app lo rechaza' }];
  const fields: Record<string, FieldValue> = {
    goal: `El ataque que encontró ${origin}: ${f.what}.${f.threat ? ` Amenaza: ${f.threat}.` : ''} Falla mientras la app lo deja pasar y pasa cuando lo rechaza.`,
    actors: [...who.map((w) => `${w} (identidad del escenario)`), ...(f.requests.some((q) => !q.as) || !f.requests.length ? ['Atacante sin sesión'] : [])],
    steps,
  };
  const v = (s: string) => s.replace(/\W/g, '_');
  const spec = (title: string) => {
    const todo = !f.requests.length || f.requests.some((q) => q.check === 'todo') || (who.length > 0 && !o.signIn);
    const lines = [
      `// Caso de abuso: el ataque que encontró ${origin}, por el API. Falla mientras la app lo deja pasar y pasa cuando lo rechaza.`,
      `import { ${f.requests.some((q) => q.check !== 'todo') ? 'expect, ' : ''}${who.length && o.signIn ? 'signIn, ' : ''}step, story${todo ? ', todo' : ''} } from '@laru/flow';`,
      '',
      ...(who.length && o.signIn ? [`const SIGN_IN = ${lit(o.signIn)};`, ''] : []),
      `story(${quote(title)}, async ({ api${who.length ? ', given' : ''} }) => {`,
    ];
    for (const w of who) {
      lines.push(o.signIn ? `  const as_${v(w)} = await signIn(api, SIGN_IN, given.identity(${quote(w)}));`
        : `  // todo: no flow signs in with an email and a password in the last runs: sign ${w} in and keep the headers that carry its session\n  const as_${v(w)}: Record<string, string> = todo();`);
    }
    if (!f.requests.length) lines.push(`  await step('El ataque, por escribir', async () => {`, `    // todo: ${f.byHand ?? f.what}`, '    todo();', '  });');
    for (const [i, q] of f.requests.entries()) {
      const svc = `api_${v(q.service)}`, b = q.body ? bodyLit(q.body) : undefined;
      const headers = [...(q.as ? [`...as_${v(q.as)}`] : []), ...(b && !b.json && q.type ? [`'content-type': ${quote(q.type)}`] : [])];
      const said = `${q.method} ${q.path.length > 80 ? `${q.path.slice(0, 80)}…` : q.path}${q.got ? ` (en la prueba respondió ${q.got})` : ''}`;
      lines.push(`  await step(${quote(steps[i].step)}, async () => {`, `    const ${svc} = await api(${quote(q.service)}${q.port ? `, ${q.port}` : ''});`,
        `    const res = await ${svc}.fetch(${quote(q.path)}, { method: ${quote(q.method)}${b ? `, data: ${b.data}` : ''}${headers.length ? `, headers: { ${headers.join(', ')} }` : ''} });`,
        '    const text = await res.text();');
      if (q.check === 'todo') lines.push(`    // todo: what in the answer shows the app still falls for it${q.got ? ` (in the test it answered ${q.got})` : ''}`, '    todo();');
      else if (q.check === 'safe') lines.push(`    expect(res.status() < 500 && !new RegExp(${quote(UNSAFE)}).test(text), ${quote(`la app debe responder ${said} sin un error del servidor ni mostrar su interior`)}).toBe(true);`);
      else if (q.hide) lines.push(`    expect(text, ${quote(`la respuesta a ${said} no debe mostrar la señal del ataque`)}).not.toMatch(new RegExp(${quote(q.hide)}, 'i'));`);
      // refused: a 4xx or 5xx, or GraphQL's own way, a 200 whose body carries errors
      else lines.push(`    expect(res.status() >= 400 || /"errors"\s*:\s*\[\s*\{/.test(text), ${quote(`la app debe rechazar ${said}`)}).toBe(true);`);
      lines.push('  });');
    }
    lines.push('});', '');
    return lines.join('\n');
  };
  return { fields, needs, spec };
}

/** A round as lines: its time, and each finding with its abuse case. */
export function redTeamLines(r: RedTeam, now = Date.now()): string[] {
  const out = [`## Red-team round ${r.session} on ${r.env}${r.goal ? ` (${r.goal})` : ''}: ${r.stoppedAt ? `stopped ${r.stoppedAt.slice(0, 16)}` : `${minutesLeft(r, now)} of ${r.minutes} minutes left`}, ${r.found.length} attacks that worked`];
  for (const f of r.found) out.push(`- ${f.n}. ${f.what}${f.threat ? ` (${f.threat})` : ''}: ${f.requests.map((q) => `${q.method} ${q.path}${q.as ? ` as ${q.as}` : ''}${q.got ? ` → ${q.got}` : ''}`).join(', ')}${f.flow ? ` → ${f.flow}` : ''}`);
  return out;
}
