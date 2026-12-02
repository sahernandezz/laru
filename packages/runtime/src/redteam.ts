/**
 * Red-team mode on an env Laru runs (core's redteam.ts): a round is a live session with a deadline, on a flow's env
 * or one said disposable (the attacks write); the agent notes what worked, and stopping it keeps the session as a run
 * and writes each finding as the draft of an abuse case (a flow of kind abuse and its spec), never over one that exists.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { abuseDraft, knowledgeWrite, loadKnowledge, readRedTeam, saveRedTeam, specPath, type RedFinding, type RedTeam, type Workspace } from '@laru/core';
import { isInstance } from './env.ts';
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

/** Ends a round: its session kept as a run, each finding drafted as an abuse case in `in` (a module, or the application). */
export async function stopRedTeam(ws: Workspace, session: string, o: { in: string }): Promise<{ round: RedTeam; drafts: Array<{ n: number; id?: string; spec?: string; problem?: string }> }> {
  const r = roundOf(ws, session);
  if (!r.stoppedAt) { await stopSession(ws, session); r.stoppedAt = new Date().toISOString(); }
  const drafts: Array<{ n: number; id?: string; spec?: string; problem?: string }> = [];
  for (const f of r.found.filter((x) => !x.flow)) {
    const title = `Abuso: ${f.what}`.slice(0, 90), d = abuseDraft(f, r);
    const w = knowledgeWrite(ws, { type: 'flow', in: o.in, title, kind: 'abuse', status: 'draft', summary: `Lo que logró la ronda de equipo rojo ${r.session}: ${f.what}. Pasa cuando la app lo rechaza.`, meta: d.needs.length ? { needs: d.needs } : undefined, fields: d.fields });
    if (!w.ok) { drafts.push({ n: f.n, id: w.id, problem: w.issues.map((i) => i.message).join('; ') }); continue; }
    const piece = loadKnowledge(ws).byId.get(w.id)!, rel = specPath(piece), file = join(ws.root, rel);
    if (existsSync(file)) { drafts.push({ n: f.n, id: w.id, problem: `${rel} already exists; a draft never overwrites a spec` }); continue; }
    writeFileSync(file, d.spec(title));
    f.flow = w.id;
    drafts.push({ n: f.n, id: w.id, spec: rel });
  }
  return { round: saveRedTeam(ws, r), drafts };
}
