/**
 * Every kind of test Laru runs or reads, and how the application stands on each: what the Summary of «Pruebas» shows.
 * `ok` needs evidence (it ran, and nothing of it is open); `problems` counts what fails; `pending` what has not run or
 * is not written yet.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { appCoverage, pct } from './codecoverage.ts';
import { withStates } from './codetests.ts';
import { contractReports } from './contracttests.ts';
import { lastTraces, runIndex, type Finding } from './findings.ts';
import { enoughHistory } from './gates.ts';
import type { Graph } from './graph.ts';
import { serviceTests } from './knowledge/live.ts';
import { loadContrast } from './knowledge/loadplan.ts';
import { sloContrast } from './knowledge/slo.ts';
import type { Knowledge } from './knowledge/store.ts';
import { traceability } from './knowledge/traceability.ts';
import { mutationScore, repoMutation } from './mutation.ts';
import { lastVisual } from './visual.ts';
import type { Workspace } from './workspace.ts';

export type TestGroup = 'flows' | 'code' | 'app' | 'screens';
/** `n`: what fails (problems) or is missing (pending), out of `of`; `value`: what was measured, in %. */
export interface TestFeature { key: string; group: TestGroup; state: 'ok' | 'problems' | 'pending'; n?: number; of?: number; value?: number }

/** Laru's own reference for coverage, the one the map's rings turn green at. */
const COVERED = 80;

export function testFeatures(ws: Workspace, k: Knowledge, g: Graph | null, findings: Finding[]): TestFeature[] {
  const open = (...types: string[]) => findings.filter((f) => !f.accepted && types.includes(f.type)).length;
  /** `bad` fails, `miss` has not run or is not written; `of` how many there are: none is pending. */
  const row = (key: string, group: TestGroup, bad: number, miss: number, of: number): TestFeature =>
    ({ key, group, state: bad ? 'problems' : of && !miss ? 'ok' : 'pending', ...(bad || miss ? { n: bad || miss } : {}), ...(of ? { of } : {}) });
  /** What the last runs saw, with `measured` saying whether any of them looked. */
  const seen = (key: string, group: TestGroup, bad: number, measured: boolean): TestFeature => ({ key, group, state: bad ? 'problems' : measured ? 'ok' : 'pending', ...(bad ? { n: bad } : {}) });
  const count = <T>(xs: T[], is: (x: T) => boolean) => xs.filter(is).length;

  const idx = runIndex(ws), last = new Map(idx.map((r) => [r.flow, r.status])), traces = lastTraces(ws, idx);
  // the business journeys: an abuse case is told in «Seguridad», with its threat
  const flows = k.pieces.filter((p) => p.type === 'flow' && p.kind !== 'abuse' && p.status !== 'deprecated'), stateOf = (id: string) => last.get(id.replace(/^flow:/, ''));
  const criteria = traceability(ws, k);
  const endpoints = g?.ofType('endpoint').length ?? 0;

  const files = new Map((g?.ofType('service') ?? []).flatMap((s) => serviceTests(ws, g!, s.id)).map((f) => [f.file, f]));
  const cases = withStates(ws, [...files.values()]).flatMap((f) => f.cases.map((c) => f.state?.cases[c.name]?.status));
  const cov = pct(appCoverage(ws).lines);
  const muts = ws.repos.map((r) => repoMutation(ws, r.name)).filter((m) => m.score !== undefined);
  const score = mutationScore(muts.reduce((a, m) => ({ killed: a.killed + m.counts.killed, survived: a.survived + m.counts.survived, noCoverage: a.noCoverage + m.counts.noCoverage, timeout: a.timeout + m.counts.timeout, invalid: a.invalid + m.counts.invalid }), { killed: 0, survived: 0, noCoverage: 0, timeout: 0, invalid: 0 }));

  const contracts = k.pieces.filter((p) => p.type === 'contract' && p.status !== 'deprecated'), reports = contractReports(ws);
  const reported = new Set(reports.flatMap((r) => r.cases.map((c) => c.contract)));
  const load = k.pieces.filter((p) => p.type === 'test-plan').flatMap((p) => loadContrast(ws, p));
  const slo = k.pieces.filter((p) => p.type === 'infrastructure').flatMap((p) => sloContrast(ws, k, g, p));

  const steps = traces.flatMap((t) => t.steps ?? []);
  const compared = flows.some((f) => lastVisual(ws, f.dir, f.id.replace(/^flow:/, '')));
  const approved = flows.some((f) => existsSync(join(ws.root, f.dir, 'behavior.yaml')));
  return [
    row('flows', 'flows', count(flows, (f) => ['failed', 'error'].includes(stateOf(f.id) ?? '')), count(flows, (f) => !stateOf(f.id)), flows.length),
    row('trace', 'flows', count(criteria, (r) => r.status === 'failing'), count(criteria, (r) => r.status !== 'proven' && r.status !== 'failing'), criteria.length),
    row('endpoints', 'flows', 0, open('untested-endpoint'), endpoints),
    seen('behavior', 'flows', open('behavior-drift'), approved),
    seen('stability', 'flows', open('flow-unstable', 'test-unstable'), enoughHistory(ws)),
    row('code', 'code', count(cases, (c) => c === 'failed'), count(cases, (c) => !c), cases.length),
    { key: 'coverage', group: 'code', state: cov === undefined ? 'pending' : cov < COVERED ? 'problems' : 'ok', ...(cov === undefined ? {} : { value: cov }) },
    { key: 'mutation', group: 'code', state: score === undefined ? 'pending' : muts.some((m) => m.below) ? 'problems' : 'ok', ...(score === undefined ? {} : { value: score }) },
    row('contracts', 'app', count(reports.flatMap((r) => r.cases), (c) => c.status === 'failed'), count(contracts, (c) => !reported.has(c.id)), contracts.length),
    seen('drift', 'app', open('contract-drift', 'undeclared-call'), contracts.length > 0 && traces.length > 0),
    row('load', 'app', count(load, (r) => r.over.length > 0 || Boolean(r.result?.error)), count(load, (r) => !r.result), load.length),
    row('slo', 'app', count(slo, (r) => r.breached.length > 0), count(slo, (r) => !r.got && !r.load?.length), slo.length),
    seen('a11y', 'screens', open('a11y-violation'), steps.some((s) => s.a11y)),
    seen('vitals', 'screens', open('web-vital-over-budget'), steps.some((s) => s.vitals)),
    seen('visual', 'screens', open('visual-drift'), compared),
  ];
}
