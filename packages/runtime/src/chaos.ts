/**
 * Chaos that verifies threats (core's chaostests.ts): for each threat of denial of service, its piece taken down in a
 * flow's env (the tap's `down`: every connection to it cut, new ones refused, whatever a scenario's faults say) while the
 * flows whose last run used it play again, then brought back. Their run is kept apart (`chaos`), so each flow's last
 * result stays its last normal run. Only on an env that can be thrown away: the flows write, and the env loses a piece.
 */
import { arrow, chaosTargets, lastFlowTraces, loadGraph, loadKnowledge, runIndex, saveChaos, type ChaosResult, type Workspace } from '@laru/core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isInstance } from './env.ts';
import { tapConfig } from './load.ts';
import { readRules, setDown } from './rules.ts';
import { runFlows, runsDir } from './runs.ts';
import { EnvError, status } from './up.ts';

/** The tap reads its rules within a second: a little more, so the piece is down before the first flow starts. */
const SETTLE_MS = 1500;

/** Each threat of denial of service (or the one on `element`) with its piece down while its flows play. */
export async function testChaosOn(ws: Workspace, env: string, o: { disposable?: boolean; element?: string; each?: (line: string) => void } = {}): Promise<ChaosResult[]> {
  if (!isInstance(env) && !o.disposable) throw new EnvError(`${env} is not a flow's env: chaos takes pieces of it down and plays flows that write. Run it on a flow's env (laru flow env <flow>), or say ${env} can be thrown away (--disposable)`);
  const s = await status(ws, env);
  // whole and ready: a run that has to bring it up again writes the tap's rules anew, and the piece would come back
  if (s.state !== 'ready') throw new EnvError(`${env} is ${s.state}; chaos needs it ready, every service up: laru up ${env}`);
  const k = loadKnowledge(ws);
  let g = null;
  try { g = loadGraph(ws); } catch { /* no map: the pieces by the names the threats give */ }
  const last = new Map<string, string>();
  for (const r of runIndex(ws)) last.set(r.flow, r.status);
  const want = o.element && arrow(o.element);
  const targets = chaosTargets(k, g, lastFlowTraces(ws), last).filter((t) => !want || t.element === want || t.piece === want || t.service === want);
  if (!targets.length) throw new EnvError(want ? `no threat of denial of service on ${want} in the threat model` : 'no threat of denial of service in the threat model: write one (STRIDE denial-of-service) on the piece whose fall you fear');
  const cfg = tapConfig(ws, env), log = o.each ?? (() => undefined);
  // a piece a chaos run left down (its process was stopped) comes back first
  for (const svc of readRules(ws, env).down ?? []) setDown(ws, env, svc, false);
  const out: ChaosResult[] = [];
  for (const t of targets) {
    const base = { ...t, env, at: new Date().toISOString(), tested: [] };
    const skipped = !t.flows.length ? `no flow that passed its last run used ${t.piece}` : !cfg.routes.some((r) => r.svc === t.service) ? `the tap does not stand in front of ${t.service} in ${env}` : undefined;
    if (skipped) { out.push({ ...base, skipped, outcome: 'skipped' }); log(`${t.piece}: ${skipped}`); continue; }
    log(`${t.piece} down: playing ${t.flows.join(', ')}`);
    setDown(ws, env, t.service, true);
    let run;
    try {
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      run = await runFlows(ws, { env, flows: t.flows, cache: false, chaos: t.piece, confirm: o.disposable }); // a disposable env takes its flows' scenarios without asking
    } finally {
      setDown(ws, env, t.service, false);
    }
    // the step it stopped at, by the words of its flow.md
    const stepOf = (flow: string, n?: number) => (n ? String(((k.byId.get(`flow:${flow}`)?.fields.steps ?? []) as Array<{ step?: string }>)[n - 1]?.step ?? `step ${n}`) : undefined);
    const tested = t.flows.map((flow) => ({ flow, status: run.results[flow]?.status ?? 'error', ...(stepOf(flow, run.results[flow]?.failedStep) ? { failedStep: stepOf(flow, run.results[flow]?.failedStep) } : {}) }));
    // what the tap cut while it was down: none means the flows never reached it, or a tap older than `down` never cut it
    const cut = (() => { try { return readFileSync(join(runsDir(ws), run.id, 'raw', 'traffic.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { svc?: string; fault?: string }).filter((x) => x.svc === t.service && x.fault).length; } catch { return 0; } })();
    if (!cut) {
      const skipped = `nothing tried to reach ${t.service} while it was down: the flows no longer use it, or the env's tap runs older code (bring ${env} down and up again)`;
      out.push({ ...base, run: run.id, tested, skipped, outcome: 'skipped' });
      log(`${t.piece}: ${skipped}`);
      continue;
    }
    const outcome = tested.every((x) => x.status === 'passed') ? 'held' : 'broke';
    out.push({ ...base, run: run.id, tested, outcome });
    log(`${t.piece}: ${outcome === 'held' ? 'every flow passed without it' : `${tested.filter((x) => x.status !== 'passed').map((x) => x.flow).join(', ')} failed without it`} (run ${run.id})`);
  }
  saveChaos(ws, out);
  return out;
}
