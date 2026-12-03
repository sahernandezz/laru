/**
 * Red-team mode on an env Laru runs (core's redteam.ts): a round is a live session with a deadline, on a flow's env
 * or one said disposable (the attacks write); the agent notes what worked, and stopping it keeps the session as a run
 * and writes each finding as the draft of an abuse case (a flow of kind abuse and its spec), never over one that exists.
 */
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { abuseDraft, knowledgeWrite, lastFlowTraces, loadGraph, loadKnowledge, readRedTeam, saveRedTeam, securityContext, securityInputs, signInRecipe, specPath, stateDir, type AbuseAttack, type RedFinding, type RedTeam, type Replay, type Row, type Workspace } from '@laru/core';
import { isInstance } from './env.ts';
import { addressOf, tapConfig } from './load.ts';
import { appliedOn } from './scenarios.ts';
import { markSession, startSession, stopSession } from './sessions.ts';
import { EnvError } from './up.ts';

/** Opens a round: its session, and how long it lasts (5 to 120 minutes). */
export async function startRedTeam(ws: Workspace, o: { env: string; minutes?: number; goal?: string; disposable?: boolean }): Promise<RedTeam> {
  if (!isInstance(o.env) && !o.disposable) throw new EnvError(`${o.env} is not a flow's env: a red-team round attacks it, writes included. Run it on a flow's env (laru flow env <flow>), or say ${o.env} can be thrown away (--disposable)`);
  const minutes = Math.min(120, Math.max(5, Math.round(o.minutes ?? 30)));
  const run = await startSession(ws, { env: o.env, title: `Equipo rojo${o.goal ? `: ${o.goal}` : ''}` });
  const now = Date.now();
  return saveRedTeam(ws, { session: run.id, env: o.env, ...(o.goal ? { goal: o.goal } : {}), startedAt: new Date(now).toISOString(), until: new Date(now + minutes * 60_000).toISOString(), minutes, found: [] });
}

const roundOf = (ws: Workspace, session: string) => {
  const r = readRedTeam(ws, session);
  if (!r) throw new EnvError(`no red-team round ${session}: redteam_start opens one`);
  return r;
};

/** Notes an attack that worked, with the requests that did it; a round whose time is up takes none. */
export function noteRedTeam(ws: Workspace, session: string, f: Omit<RedFinding, 'n' | 'at' | 'flow'>, now = Date.now()): RedTeam {
  const r = roundOf(ws, session);
  if (r.stoppedAt) throw new EnvError(`round ${session} is stopped`);
  if (now > Date.parse(r.until)) throw new EnvError(`the round's ${r.minutes} minutes are up: redteam_stop keeps what it found`);
  if (!f.requests.length) throw new EnvError('say the requests that did it: each with its service, method and path');
  const n = r.found.length + 1;
  markSession(ws, session, `Ataque logrado ${n}: ${f.what}`);
  r.found.push({ n, at: new Date(now).toISOString(), ...f });
  return saveRedTeam(ws, r);
}

/** Ends a round: its session kept as a run, each finding drafted as an abuse case in «Seguridad» (or in `in`). */
export async function stopRedTeam(ws: Workspace, session: string, o: { in?: string } = {}): Promise<{ round: RedTeam; drafts: Array<{ n: number; id?: string; spec?: string; problem?: string }> }> {
  const r = roundOf(ws, session);
  if (!r.stoppedAt) { await stopSession(ws, session); r.stoppedAt = new Date().toISOString(); }
  const drafts: Array<{ n: number; id?: string; spec?: string; problem?: string }> = [];
  for (const f of r.found.filter((x) => !x.flow)) {
    const w = writeAbuse(ws, { attack: f, origin: `la ronda de equipo rojo ${r.session} en ${r.env}`, env: r.env, key: `redteam:${r.session}:${f.n}`, in: o.in });
    if (w.spec) f.flow = w.id;
    drafts.push({ n: f.n, ...w });
  }
  return { round: saveRedTeam(ws, r), drafts };
}

/**
 * The port a service answers HTTP on inside an env (its first, or 80): in the env it was found on, else in any env of
 * the workspace that was started, which run the same services. None when no env ever started it.
 */
function portIn(ws: Workspace, env: string | undefined, service: string): number | undefined {
  const all = existsSync(join(stateDir(ws), 'envs')) ? readdirSync(join(stateDir(ws), 'envs')) : [];
  for (const e of [...(env ? [env] : []), ...all.filter((x) => x !== env)]) {
    try { const a = addressOf(tapConfig(ws, e), service); if (a) return Number(a.base.split(':').pop()); } catch { /* never started */ }
  }
  return undefined;
}

/**
 * An attack written as the draft of an abuse case: a flow of kind abuse in «Seguridad» (the application's security/,
 * or `in`), its requests sent to each service by its port in the env it was found on, its identities signed in the way
 * the flows sign in (with the scenario applied there), and its spec beside it; never over a spec that exists. `key`
 * names the vulnerability it replays; `threat` gets the case in its «Evidencia».
 */
export function writeAbuse(ws: Workspace, o: { attack: AbuseAttack; origin: string; env?: string; key?: string; in?: string; threat?: { architecture: string; index: number } }): { id?: string; spec?: string; problem?: string } {
  const k = loadKnowledge(ws), app = k.pieces.find((p) => p.type === 'application');
  const attack = { ...o.attack, requests: o.attack.requests.map((q) => { const port = q.port ?? portIn(ws, o.env, q.service); return { ...q, ...(port ? { port } : {}) }; }) };
  const signs = attack.requests.some((q) => q.as), signIn = signs ? signInRecipe(lastFlowTraces(ws), (pid) => portIn(ws, o.env, pid)) : undefined;
  const applied = signs && o.env ? appliedOn(ws, o.env) : null;
  const d = abuseDraft(attack, o.origin, { signIn });
  const title = upTo(`Abuso: ${attack.what}`, 90);
  const meta = { ...(d.needs.length ? { needs: d.needs } : {}), ...(applied ? { scenario: `scn:${applied.slug}` } : {}), ...(o.key ? { replays: o.key } : {}) };
  const w = knowledgeWrite(ws, { type: 'flow', in: o.in ?? app?.id, title, kind: 'abuse', status: 'draft', summary: `Repite lo que encontró ${o.origin}: ${attack.what}. Falla mientras la app lo deja pasar y pasa cuando lo rechaza.`, meta, fields: d.fields });
  if (!w.ok) return { id: w.id, problem: w.issues.filter((i) => i.level === 'error').map((i) => i.message).join('; ') || 'not written' };
  const piece = loadKnowledge(ws).byId.get(w.id)!, rel = specPath(piece), file = join(ws.root, rel);
  if (existsSync(file)) return { id: w.id, problem: `${rel} already exists; a draft never overwrites a spec` };
  writeFileSync(file, d.spec(title));
  if (o.threat) linkThreat(ws, o.threat, w.id);
  return { id: w.id, spec: rel };
}

/** A text of up to `n` characters, cut where a word ends. */
function upTo(s: string, n: number): string {
  if (s.length <= n) return s;
  const space = s.lastIndexOf(' ', n - 1);
  return `${s.slice(0, space > n / 2 ? space : n - 1).replace(/[\s·:,;]+$/, '')}…`;
}

/** The abuse case added to a threat's «Evidencia», so the threat counts as proven when the case passes. */
function linkThreat(ws: Workspace, t: { architecture: string; index: number }, flow: string) {
  const p = loadKnowledge(ws).byId.get(t.architecture);
  const rows = [...((p?.fields.threats ?? []) as Row[])], r = rows[t.index];
  if (!p || !r || String(r.evidence ?? '').includes(flow)) return;
  rows[t.index] = { ...r, evidence: [String(r.evidence ?? '').trim(), flow].filter(Boolean).join(', ') };
  knowledgeWrite(ws, { type: p.type, id: p.id, title: p.title, kind: p.kind, status: p.status, summary: p.summary, owner: p.owner, anchors: p.anchors, meta: p.meta, relations: p.relations, fields: { ...p.fields, threats: rows } });
}

/** Every vulnerability an abuse case can replay, as security_context says them. */
export async function replays(ws: Workspace): Promise<Replay[]> {
  const k = loadKnowledge(ws);
  let g = null;
  try { g = loadGraph(ws); } catch { /* no map: the services by their names */ }
  return securityContext(k, g, null, [], undefined, await securityInputs(ws, k)).replays;
}

/** The abuse case of one vulnerability (by its key, as replays lists it), written in «Seguridad»; one that has a case keeps it. */
export async function writeReplay(ws: Workspace, key: string, o: { in?: string } = {}): Promise<{ replay: Replay; id?: string; spec?: string; problem?: string }> {
  const r = (await replays(ws)).find((x) => x.key === key);
  if (!r) throw new EnvError(`no vulnerability ${key} to replay: security_replay lists them`);
  if (r.flow) return { replay: r, id: r.flow, problem: `${r.flow} already replays it` };
  const w = writeAbuse(ws, { attack: r.attack, origin: r.origin, env: r.env, key, in: o.in, ...(r.threat ? { threat: r.threat } : {}) });
  // a red-team finding keeps its case in its round too
  const [, session, n] = key.split(':');
  const round = r.source === 'redteam' ? readRedTeam(ws, session) : undefined, f = round?.found.find((x) => x.n === Number(n));
  if (round && f && w.spec) { f.flow = w.id; saveRedTeam(ws, round); }
  return { replay: r, ...w };
}
