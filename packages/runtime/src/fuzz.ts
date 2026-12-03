/** Fuzzing the operations against an env Laru runs (core's fuzztests.ts): only on one that can be thrown away. */
import { lastFlowTraces, loadGraph, loadKnowledge, testFuzz, type FuzzRun, type Row, type Workspace } from '@laru/core';
import { isInstance } from './env.ts';
import { appliedOn, scenarioState } from './scenarios.ts';
import { EnvError, status } from './up.ts';

/** Each operation sent with one input changed at a time, on a flow's env or one said disposable. */
export async function testFuzzOn(ws: Workspace, env: string, o: { disposable?: boolean; each?: (op: string, sent: number) => void } = {}): Promise<FuzzRun> {
  if (!isInstance(env) && !o.disposable) throw new EnvError(`${env} is not a flow's env: fuzzing sends every operation with wrong and extreme inputs, writes included. Run it on a flow's env (laru flow env <flow>), or say ${env} can be thrown away (--disposable)`);
  const s = await status(ws, env);
  if (s.state === 'absent' || s.state === 'stopped' || s.state === 'unknown') throw new EnvError(`${env} is ${s.state}; bring it up first: laru up ${env}`);
  const k = loadKnowledge(ws), applied = appliedOn(ws, env), given = applied ? ((k.byId.get(`scn:${applied.slug}`)?.fields.given ?? []) as Row[]) : [];
  let g = null;
  try { g = loadGraph(ws); } catch { /* no map: the operations' services by their names */ }
  return testFuzz(ws, k, g, env, s, { identities: applied ? scenarioState(ws, env, applied.slug)?.identities ?? [] : [], given, traces: lastFlowTraces(ws), each: o.each });
}
