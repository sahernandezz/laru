/** The authorization tests against an env Laru runs (core's authztests.ts): only on one that can be thrown away. */
import { lastFlowTraces, loadGraph, loadKnowledge, testAuthz, type AuthzProgress, type AuthzRun, type Row, type Workspace } from '@laru/core';
import { isInstance } from './env.ts';
import { appliedOn, scenarioState } from './scenarios.ts';
import { EnvError, status } from './up.ts';

/**
 * Every contract operation sent as nobody and as each identity of the scenario applied on the env, set against its
 * «Auth». It sends mutations too, so it runs on a flow's env (`f-<flow>`) or on one the caller says can be thrown away.
 */
export async function testAuthzOn(ws: Workspace, env: string, o: { disposable?: boolean; each?: AuthzProgress } = {}): Promise<AuthzRun> {
  if (!isInstance(env) && !o.disposable) throw new EnvError(`${env} is not a flow's env: the authorization tests send every operation, mutations included, as nobody and as each identity. Run them on a flow's env (laru flow env <flow>), or say ${env} can be thrown away (--disposable)`);
  const s = await status(ws, env);
  if (s.state === 'absent' || s.state === 'stopped' || s.state === 'unknown') throw new EnvError(`${env} is ${s.state}; bring it up first: laru up ${env}`);
  const k = loadKnowledge(ws), applied = appliedOn(ws, env);
  let g = null;
  try { g = loadGraph(ws); } catch { /* no map: the operations' services by their names */ }
  const given = applied ? ((k.byId.get(`scn:${applied.slug}`)?.fields.given ?? []) as Row[]) : [];
  return testAuthz(ws, k, g, env, s, { identities: applied ? scenarioState(ws, env, applied.slug)?.identities ?? [] : [], given, traces: lastFlowTraces(ws), each: o.each });
}
