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
import type { FieldValue } from './knowledge/piece.ts';
import type { SecurityContext } from './security.ts';
import { stateDir, type Workspace } from './workspace.ts';

/** A request as the agent sent it: to which service of the env, as whom (an identity of the scenario), with what body. */
export interface RedRequest { service: string; port?: number; method: string; path: string; body?: string; as?: string; got?: number }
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

const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
/**
 * A finding as the draft of an abuse case: its flow's fields (the attack as steps, each expected refused) and its spec,
 * which replays each request through the API as the identity that sent it and passes when the app refuses it (a 4xx or
 * 5xx, or a GraphQL answer with errors).
 */
export function abuseDraft(f: RedFinding, r: Pick<RedTeam, 'session' | 'env'>): { fields: Record<string, FieldValue>; needs: string[]; spec: (title: string) => string } {
  const needs = [...new Set(f.requests.map((q) => `svc:${q.service}`))];
  const who = [...new Set(f.requests.map((q) => q.as).filter((x): x is string => Boolean(x)))];
  const steps = f.requests.map((q) => ({ step: `${q.method} ${q.path}${q.as ? ` como ${q.as}` : ' sin sesión'}`, actor: q.as ?? 'Atacante', service: `svc:${q.service}`, expected: 'La app lo rechaza (un 4xx o un error), y nada cambia' }));
  const fields: Record<string, FieldValue> = {
    goal: `El ataque que encontró la ronda de equipo rojo ${r.session} en ${r.env}: ${f.what}.${f.threat ? ` Amenaza: ${f.threat}.` : ''} Pasa cuando la app lo rechaza.`,
    actors: [...who.map((w) => `${w} (identidad del escenario)`), ...(f.requests.some((q) => !q.as) ? ['Atacante sin sesión'] : [])],
    steps,
  };
  const spec = (title: string) => {
    const lines = [
      `// Caso de abuso de la ronda de equipo rojo ${r.session}: el ataque por el API, que pasa si la app lo rechaza.`,
      '// ponytail: the requests as the round sent them; a step that needs a value from an earlier answer (an id, a token) is filled by hand',
      "import { expect, step, story } from '@laru/flow';",
      '',
      `story(${quote(title)}, async ({ api${who.length ? ', given' : ''} }) => {`,
      ...who.map((w) => `  const ${w.replace(/\W/g, '_')} = given.identity(${quote(w)});`),
    ];
    for (const [i, q] of f.requests.entries()) {
      const svc = `api_${q.service.replace(/\W/g, '_')}`;
      lines.push(`  await step(${quote(steps[i].step)}, async () => {`, `    const ${svc} = await api(${quote(q.service)}${q.port ? `, ${q.port}` : ''});`);
      if (q.as) lines.push(`    // todo: sign ${q.as} in (${q.as.replace(/\W/g, '_')}.email, .password) and send its token in the authorization header`);
      lines.push(`    const res = await ${svc}.fetch(${quote(q.path)}, { method: ${quote(q.method)}${q.body ? `, data: ${q.body.trim().startsWith('{') || q.body.trim().startsWith('[') ? q.body.trim() : quote(q.body)}` : ''} });`,
        // refused: a 4xx or 5xx, or GraphQL's own way, a 200 whose body carries errors
        '    const body = await res.json().catch(() => ({})) as { errors?: unknown[] };',
        `    expect(res.status() >= 400 || (body.errors ?? []).length > 0, ${quote(`la app debe rechazar ${q.method} ${q.path}${q.got ? ` (en la ronda respondió ${q.got})` : ''}`)}).toBe(true);`, '  });');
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
