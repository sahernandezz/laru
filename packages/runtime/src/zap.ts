/**
 * Active DAST with OWASP ZAP against an env Laru runs (core's zaptests.ts). ZAP runs in a pinned container on the env's
 * own network, its scope the env's services, its plan on stdin and its report back on stdout; a flow's session goes in
 * its environment, never on a command line. `-silent`: ZAP asks nothing of anyone (no update check, no news, no
 * telemetry). Only on an env that can be thrown away.
 */
import { lastFlowTraces, loadGraph, loadKnowledge, readZapReport, saveZap, signInAll, zapPlan, zapTargets, type Row, type Workspace, type ZapRun } from '@laru/core';
import { docker, dockerStream, LABEL, workspaceKey } from './docker.ts';
import { isInstance, projectName } from './env.ts';
import { addressOf, tapConfig } from './load.ts';
import { appliedOn, scenarioState } from './scenarios.ts';
import { EnvError, status } from './up.ts';

/** ZAP 2.17.0 (stable), by the digest of its multi-platform index: a tag can be moved, a digest cannot. */
export const ZAP_IMAGE = 'zaproxy/zap-stable:2.17.0@sha256:9624669db72f54d86c4b46a7064518bd9bf79d8c61a4c31befa9923489f328af';
const MARK = 'LARU-ZAP-REPORT';
// ponytail: one budget for every API's active scan; a --minutes flag when one needs longer
const MINUTES = 15;

/** ZAP's scan of every operation with a request, with a flow's session (an admin's when one signed in), on a flow's env or one said disposable. */
export async function testZapOn(ws: Workspace, env: string, o: { disposable?: boolean; each?: (line: string) => void } = {}): Promise<ZapRun> {
  if (!isInstance(env) && !o.disposable) throw new EnvError(`${env} is not a flow's env: ZAP attacks every input of every operation, writes included. Run it on a flow's env (laru flow env <flow>), or say ${env} can be thrown away (--disposable)`);
  const s = await status(ws, env);
  if (s.state === 'absent' || s.state === 'stopped' || s.state === 'unknown') throw new EnvError(`${env} is ${s.state}; bring it up first: laru up ${env}`);
  const k = loadKnowledge(ws), applied = appliedOn(ws, env), given = applied ? ((k.byId.get(`scn:${applied.slug}`)?.fields.given ?? []) as Row[]) : [];
  let g = null;
  try { g = loadGraph(ws); } catch { /* no map: the operations' services by their names */ }
  const traces = lastFlowTraces(ws), cfg = tapConfig(ws, env);
  const { targets, skipped } = zapTargets(k, g, traces, (pid) => addressOf(cfg, pid)?.base);
  if (!targets.length) throw new EnvError(`no contract operation has a request ZAP can start from in ${env}: give it an example, or play a flow that makes it`);
  const { sessions, identities } = await signInAll(env, s, { identities: applied ? scenarioState(ws, env, applied.slug)?.identities ?? [] : [], given, traces });
  const [as, session] = [...sessions].sort(([, a], [, b]) => Number(/admin/i.test(b.role ?? '')) - Number(/admin/i.test(a.role ?? '')))[0] ?? [];
  const [header, value] = Object.entries(session?.headers ?? {})[0] ?? [];
  const run: ZapRun = { env, at: new Date().toISOString(), image: ZAP_IMAGE, ...(as ? { as } : {}), identities, ops: targets.length, skipped, minutes: MINUTES, alerts: [] };
  const log = o.each ?? (() => undefined);
  if (!(await docker(['image', 'inspect', ZAP_IMAGE]).then(() => true, () => false)) && (await dockerStream(['pull', '--quiet', ZAP_IMAGE], log)) !== 0) throw new EnvError(`could not pull ${ZAP_IMAGE}`);
  const report: string[] = [];
  let past = false;
  // ponytail: no timeout of Laru's own; ZAP's budgets end it (each request, the passive wait, the active scan)
  const code = await dockerStream(['run', '--rm', '-i', '--network', projectName(ws, env),
    '--label', `${LABEL.workspace}=${workspaceKey(ws)}`, '--label', `${LABEL.app}=${ws.app}`, '--label', `${LABEL.env}=${env}`, '--label', `${LABEL.tool}=zap`,
    ...(value ? ['-e', 'ZAP_AUTH_HEADER', '-e', 'ZAP_AUTH_HEADER_VALUE'] : []),
    '--entrypoint', 'sh', ZAP_IMAGE, '-c', `cat > /tmp/plan.yaml && /zap/zap.sh -cmd -silent -autorun /tmp/plan.yaml; echo; echo ${MARK}; cat /tmp/laru-zap.json`],
  (line) => { if (past) report.push(line); else if (line === MARK) past = true; else if (/^Job [\w-]+ (?:started|finished)/.test(line)) log(line); },
  { input: zapPlan(targets, MINUTES), ...(value ? { env: { ZAP_AUTH_HEADER: header, ZAP_AUTH_HEADER_VALUE: value } } : {}) });
  try { run.alerts = readZapReport(report.join('\n'), targets); } catch { run.error = `ZAP gave no report (exit ${code})`; }
  return saveZap(ws, run);
}
