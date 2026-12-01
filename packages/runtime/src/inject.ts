/** The injection tests against an env Laru runs (core's injecttests.ts): only on one that can be thrown away. */
import { lastFlowTraces, loadKnowledge, testInjection, type InjectProgress, type InjectRun, type Row, type Workspace } from '@laru/core';
import { isInstance } from './env.ts';
import { appliedOn, scenarioState } from './scenarios.ts';
import { EnvError, status } from './up.ts';

/** Each parameter the traces show reaching a query, an outgoing URL or the answer, tried with its payloads on a flow's env or one said disposable. */
export async function testInjectionOn(ws: Workspace, env: string, o: { disposable?: boolean; each?: InjectProgress } = {}): Promise<InjectRun> {
  if (!isInstance(env) && !o.disposable) throw new EnvError(`${env} is not a flow's env: the injection tests send payloads to what the flows send, writes included. Run them on a flow's env (laru flow env <flow>), or say ${env} can be thrown away (--disposable)`);
  const s = await status(ws, env);
  if (s.state === 'absent' || s.state === 'stopped' || s.state === 'unknown') throw new EnvError(`${env} is ${s.state}; bring it up first: laru up ${env}`);
  const applied = appliedOn(ws, env), given = applied ? ((loadKnowledge(ws).byId.get(`scn:${applied.slug}`)?.fields.given ?? []) as Row[]) : [];
  return testInjection(ws, env, s, { identities: applied ? scenarioState(ws, env, applied.slug)?.identities ?? [] : [], given, traces: lastFlowTraces(ws), each: o.each });
}
