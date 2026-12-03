/**
 * Reproducir (docs/seguridad-plan.md, 7): every vulnerability Laru found that an abuse case can replay, from what each
 * test kept of it: an operation that let in who its «Auth» leaves out, an injection that hit, an input the fuzzer broke
 * the app with, a ZAP alert, a weak session, an attack of a red-team round, a threat no abuse case attempts. Each comes
 * as the attack an abuse case is drafted from (redteam.ts' abuseDraft): the requests as they went, with what the app
 * must do to hold; what no request can show is left to write by hand. Its abuse case names it by its key (`replays:`),
 * and that case's last run says whether the app still falls for it.
 */
import { CONNECT, SQL_ERROR } from './injecttests.ts';
import type { AbuseAttack, RedRequest } from './redteam.ts';
import type { Sent } from './contracttests.ts';
import type { SecurityContext } from './security.ts';

export type ReplaySource = 'authz' | 'injection' | 'fuzz' | 'zap' | 'session' | 'redteam' | 'threat';
export interface Replay {
  key: string; source: ReplaySource;
  /** what was found, in its test's own terms: the operation and its input, who got in, the kind, the alert's name, the round's words */
  op?: string; field?: string; kind?: string; who?: string; name?: string; risk?: string; detail?: string;
  /** the env it was found on */
  env?: string;
  /** the threat it is about, a row of the model */
  threat?: { architecture: string; index: number; stride: string; element: string; text: string };
  /** where it was found, as a phrase for its abuse case's goal */
  origin: string;
  /** the attack its abuse case is drafted from */
  attack: AbuseAttack;
  /** its abuse case, and how that case's last run went: failed while the app still falls for it (or the case is still to write) */
  flow?: string; last?: string;
}

const STRIDE_ES: Record<string, string> = { spoofing: 'suplantación', tampering: 'manipulación', repudiation: 'repudio', 'information-disclosure': 'revelación de información', 'denial-of-service': 'denegación de servicio', 'elevation-of-privilege': 'elevación de privilegios' };
const SINK_ES: Record<string, string> = { sql: 'inyección SQL', url: 'la app llama a la dirección que se le manda (SSRF)', reflected: 'una plantilla evalúa lo que se le manda' };
const SESSION_ES: Record<string, string> = { 'alg-none': 'acepta un token con alg none, sin firma', 'bad-signature': 'acepta un token firmado con otra clave', 'key-in-code': 'la clave que firma los tokens está escrita en el código', expired: 'acepta un token caducado', logout: 'un token sigue valiendo después de cerrar la sesión', 'brute-login': 'deja probar contraseñas sin límite', 'brute-code': 'deja probar códigos sin límite' };
/** What the fuzzer sends (fuzztests.ts' changes), as an abuse case's Spanish says it. */
const FUZZ_ES: Record<string, string> = { 'a number where it takes text': 'un número donde va texto', 'a text of 10 000 characters': 'un texto de 10 000 caracteres', 'quotes, brackets and a NUL byte': 'comillas, corchetes y un byte NUL', 'a text where it takes a number': 'texto donde va un número', 'a number past 64 bits': 'un número de más de 64 bits', 'a negative number': 'un número negativo', 'a text where it takes true or false': 'texto donde va verdadero o falso', 'a field it does not declare': 'un campo que no declara', null: 'null' };
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A request a test kept, as an abuse case sends it: to the env's service by its name there (a node's name without one). */
const request = (s: Sent, node: string, more: Partial<RedRequest> = {}): RedRequest =>
  ({ service: s.service ?? node.replace(/^\w+:/, ''), method: s.method, path: s.target, ...(s.body ? { body: s.body } : {}), ...(s.type ? { type: s.type } : {}), ...(s.as ? { as: s.as } : {}), ...more });

/** Every vulnerability an abuse case can replay, with the case that does, the gravest kinds first. */
export function replaysOf(c: Pick<SecurityContext, 'authz' | 'injection' | 'fuzz' | 'zap' | 'sessions' | 'redTeams' | 'abuse'>): Replay[] {
  const out: Replay[] = [];
  // authorization: each operation and caller let in where its «Auth» says no
  const t = c.authz.tested;
  for (const x of (t?.calls ?? []).filter((y) => y.expected === false && y.got === 'allowed')) {
    const who = x.who === 'anon' ? 'quien no tiene sesión' : `${x.who}${x.role ? ` (${x.role})` : ''}`;
    const [method = 'GET', path = '/'] = x.request.split(' ');
    out.push({ key: `authz:${x.op}:${x.who}`, source: 'authz', op: x.op, who: x.who, env: t!.env, origin: `las pruebas de autorización en ${t!.env}`,
      attack: { what: `${x.op} deja entrar a ${who} y su «Auth» no lo permite`, requests: [x.sent ? request(x.sent, x.service, { got: x.status }) : { service: x.service.replace(/^\w+:/, ''), method, path, got: x.status, ...(x.who !== 'anon' ? { as: x.who } : {}) }] } });
  }
  // injection: the payload sent again; the app holds when the answer no longer shows what gave it away
  const i = c.injection.tested, hit = new Set<string>();
  for (const x of (i?.tries ?? []).filter((y) => y.hit)) {
    const key = `inject:${x.op}:${x.field}:${x.kind}`;
    if (hit.has(key)) continue;
    hit.add(key);
    const hide = x.kind === 'sql' ? SQL_ERROR.source : x.kind === 'url' ? CONNECT.source : '1337';
    out.push({ key, source: 'injection', op: x.op, field: x.field, kind: x.kind, ...(x.evidence ? { detail: x.evidence } : {}), env: i!.env, origin: `las pruebas de inyección en ${i!.env}`,
      attack: { what: `${x.op} · ${x.field}: ${SINK_ES[x.kind] ?? x.kind}`, requests: x.sent ? [request(x.sent, x.service, { hide })] : [],
        byHand: `manda en ${x.field} la pareja ${x.payload} y comprueba que las dos respuestas son iguales: la consulta no debe leerlo como SQL` } });
  }
  // fuzzing: the broken input sent again; the app holds when it answers without failing inside (or refuses an input it took)
  const f = c.fuzz;
  for (const x of f?.hits ?? []) out.push({ key: `fuzz:${x.op}:${x.field}:${x.kind}`, source: 'fuzz', op: x.op, field: x.field, kind: x.kind, detail: x.what, env: f!.env, origin: `el fuzzing en ${f!.env}`,
    attack: { what: `${x.op} · ${x.field} con ${FUZZ_ES[x.what] ?? x.what}: ${x.kind === 'slips' ? 'acepta un dato que no debe' : x.kind === 'internals' ? 'muestra su interior' : 'falla en el servidor'}`,
      requests: x.sent ? [request(x.sent, x.service, { got: x.status, ...(x.kind === 'slips' ? {} : { check: 'safe' as const }) })] : [], byHand: `manda en ${x.field} ${FUZZ_ES[x.what] ?? x.what} y comprueba que la app responde sin fallar` } });
  // ZAP: each place of a high or medium alert, what it sent sent again; it holds when the answer no longer shows ZAP's evidence
  const z = c.zap?.error ? undefined : c.zap;
  for (const a of (z?.alerts ?? []).filter((y) => y.risk === 'High' || y.risk === 'Medium')) for (const at of a.at) {
    const where = at.op ?? `${at.method} ${at.path}`;
    out.push({ key: `zap:${a.ref}:${where}:${at.param ?? ''}`, source: 'zap', name: a.name, risk: a.risk, op: where, ...(at.param ? { field: at.param } : {}), ...(at.attack ? { detail: at.attack } : {}), env: z!.env, origin: `el escaneo de ZAP en ${z!.env}`,
      attack: { what: `${a.name} en ${where}${at.param ? ` · ${at.param}` : ''}`, requests: [{ service: at.service.replace(/^\w+:/, ''), method: at.method, path: at.path, ...(at.body ? { body: at.body } : {}), ...(at.type ? { type: at.type } : {}), ...(z!.as ? { as: z!.as } : {}),
        ...(at.evidence ? { hide: esc(at.evidence) } : { check: 'todo' as const }) }] } });
  }
  // sessions: a forged or stale token is not a request a test kept: its case is written by hand
  const s = c.sessions;
  for (const x of (s?.results ?? []).filter((y) => y.result === 'weak')) out.push({ key: `session:${x.check}`, source: 'session', kind: x.check, detail: x.detail, env: s!.env, origin: `las pruebas de sesión en ${s!.env}`,
    attack: { what: `La sesión ${SESSION_ES[x.check] ?? x.check}`, requests: [], byHand: `${SESSION_ES[x.check] ?? x.check}: ${x.detail}. Repite el ataque y comprueba que la app lo rechaza` } });
  // red team: each attack that worked, its requests as the agent sent them
  for (const r of c.redTeams ?? []) for (const x of r.found) out.push({ key: `redteam:${r.session}:${x.n}`, source: 'redteam', detail: x.what, env: r.env, origin: `la ronda de equipo rojo ${r.session} en ${r.env}`, ...(x.flow ? { flow: x.flow } : {}),
    attack: { what: x.what, ...(x.threat ? { threat: x.threat } : {}), requests: x.requests } });
  // the threats no abuse case attempts: their case is written by hand, from the threat; a denial of service is proven by chaos (its piece taken down), not by an attack
  for (const x of c.abuse.uncovered.filter((y) => y.stride !== 'denial-of-service')) out.push({ key: `threat:${x.architecture}#${x.index}`, source: 'threat', threat: { architecture: x.architecture, index: x.index, stride: x.stride, element: x.element, text: x.threat }, origin: `el modelo de amenazas (${x.architecture})`,
    attack: { what: `${STRIDE_ES[x.stride] ?? x.stride} sobre ${x.element}: ${x.threat}`, threat: `${x.stride} on ${x.element}`, requests: [], byHand: `intenta el ataque («${x.threat}») por el API y comprueba que la app lo rechaza` } });
  const byKey = new Map(c.abuse.cases.flatMap((a) => (a.replays ? [[a.replays, a] as const] : [])));
  const lastOf = new Map(c.abuse.cases.map((a) => [a.id, a.last]));
  return out.map((r) => {
    const flow = byKey.get(r.key)?.id ?? r.flow, last = flow ? lastOf.get(flow) : undefined;
    return { ...r, ...(flow ? { flow } : {}), ...(last ? { last } : {}) };
  });
}

/** The replays as lines for the agent: each with its key, what it is and how its case stands. */
export function replayLines(rs: Replay[]): string[] {
  const state = (r: Replay) => (!r.flow ? 'no abuse case yet' : r.last === 'passed' ? `${r.flow}: the app refuses it` : r.last === 'failed' ? `${r.flow}: NOT refused in its last run (or its case is still to write)` : `${r.flow}: not run yet`);
  const out = [`## Vulnerabilities an abuse case can replay: ${rs.length}, ${rs.filter((r) => !r.flow).length} with no case, ${rs.filter((r) => r.last === 'failed').length} still reproduce`];
  for (const r of rs) out.push(`- [${r.source}] ${r.key}: ${r.attack.what}${r.attack.requests.length ? '' : ' (written by hand)'} → ${state(r)}`);
  if (rs.some((r) => !r.flow)) out.push('security_replay with a key writes its abuse case in «Seguridad» (docs/security/), a flow that fails while the app falls for it and passes once it refuses it.');
  return out;
}
