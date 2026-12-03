/** The session and token tests against an env Laru runs (core's sessiontests.ts): only on one that can be thrown away. */
import { lastFlowTraces, loadKnowledge, secretValues, testSessions, type Row, type SessionRun, type Workspace } from '@laru/core';
import { isInstance } from './env.ts';
import { appliedOn, scenarioState } from './scenarios.ts';
import { EnvError, status } from './up.ts';

/** Forged, stale and signed-out tokens, and guessed passwords and codes, on a flow's env or one said disposable. */
export async function testSessionsOn(ws: Workspace, env: string, o: { disposable?: boolean } = {}): Promise<SessionRun> {
  if (!isInstance(env) && !o.disposable) throw new EnvError(`${env} is not a flow's env: the session tests forge tokens and guess passwords and codes, which can lock accounts. Run them on a flow's env (laru flow env <flow>), or say ${env} can be thrown away (--disposable)`);
  const s = await status(ws, env);
  if (s.state === 'absent' || s.state === 'stopped' || s.state === 'unknown') throw new EnvError(`${env} is ${s.state}; bring it up first: laru up ${env}`);
  const applied = appliedOn(ws, env), given = applied ? ((loadKnowledge(ws).byId.get(`scn:${applied.slug}`)?.fields.given ?? []) as Row[]) : [];
  return testSessions(ws, env, s, { identities: applied ? scenarioState(ws, env, applied.slug)?.identities ?? [] : [], given, traces: lastFlowTraces(ws), keys: await secretValues(ws) });
}
