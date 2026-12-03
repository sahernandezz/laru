/**
 * Chaos that verifies threats (docs/seguridad-plan.md, 12). A threat of denial of service names what could fall: a piece
 * (`ds:replica`) or the far end of a flow (`svc:api -> ext:stripe`). The runtime takes that piece down in a flow's env
 * (the tap cuts every connection to it and refuses new ones, as its fall would) and plays the flows whose last run used
 * it. Those that still pass show the app holds without it; one that fails shows how far its fall reaches. A threat whose
 * flows fail is a finding (`chaos`), unless its risk was accepted; «chaos» in its «Evidence» asks this to hold.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Graph } from './graph.ts';
import type { Row } from './knowledge/piece.ts';
import { arrow, elementOf } from './knowledge/security.ts';
import type { Knowledge } from './knowledge/store.ts';
import { stateDir, type Workspace } from './workspace.ts';

/** A threat of denial of service with what falls: the piece, its name in the env, and the flows whose last run passed using it. */
export interface ChaosTarget {
  architecture: string; index: number; element: string; threat: string; status: string;
  /** the map's id of what falls, and the service the env runs it as */
  piece: string; service: string;
  flows: string[];
  /** flows that used it but whose last run did not pass: failing with it down would say nothing */
  left: Array<{ flow: string; why: string }>;
}
export interface ChaosResult extends ChaosTarget {
  env: string; at: string;
  /** the run that played the flows with it down */
  run?: string;
  tested: Array<{ flow: string; status: string; failedStep?: string }>;
  /** why it was not taken down */
  skipped?: string;
  /** held: every flow passed without it; broke: one did not */
  outcome: 'held' | 'broke' | 'skipped';
}

interface TraceLike { flow: string; participants?: Array<{ id: string; node?: string }> }
const key = (r: Pick<ChaosTarget, 'architecture' | 'index'>) => `${r.architecture}#${r.index}`;

/** Every threat of denial of service with the piece that falls and the flows to play without it (`last`: each flow's last status). */
export function chaosTargets(k: Pick<Knowledge, 'pieces'>, g: Graph | null, traces: TraceLike[], last: Map<string, string>): ChaosTarget[] {
  const out: ChaosTarget[] = [];
  for (const p of k.pieces.filter((x) => x.type === 'architecture'))
    ((p.fields.threats ?? []) as Row[]).forEach((r, index) => {
      if (r.stride !== 'denial-of-service') return;
      const element = arrow(String(r.element ?? ''));
      // by the map's id, or its name: written by hand, `svc:replica` is the map's `ds:replica`
      const raw = ((g && elementOf(g, element)) || element).split(' -> ').at(-1)!, name = raw.replace(/^\w+:/, '');
      const isIt = (x: { id: string; node?: string }) => x.node === raw || x.id === name || x.node?.replace(/^\w+:/, '') === name;
      const by = traces.filter((t) => (t.participants ?? []).some(isIt));
      const hit = by.flatMap((t) => t.participants ?? []).find(isIt);
      const piece = hit?.node ?? raw, service = hit?.id ?? name;
      const used = [...new Set(by.map((t) => t.flow))].sort();
      const passed = (f: string) => last.get(f) === 'passed' || last.get(f) === 'cached';
      out.push({
        architecture: p.id, index, element, threat: String(r.threat ?? ''), status: String(r.status || 'open'), piece, service,
        flows: used.filter(passed), left: used.filter((f) => !passed(f)).map((flow) => ({ flow, why: `its last run ${last.get(flow) ?? 'is unknown'}` })),
      });
    });
  return out;
}

const file = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'security', 'chaos.json');
/** Each threat's newest chaos result, the ones not tested this time kept. */
export function saveChaos(ws: Pick<Workspace, 'root'>, results: ChaosResult[]): ChaosResult[] {
  const now = new Set(results.map(key));
  const all = [...(readChaos(ws) ?? []).filter((r) => !now.has(key(r))), ...results].sort((a, b) => key(a).localeCompare(key(b)));
  mkdirSync(join(stateDir(ws), 'security'), { recursive: true });
  writeFileSync(file(ws), JSON.stringify(all, null, 2));
  return all;
}
export function readChaos(ws: Pick<Workspace, 'root'>): ChaosResult[] | undefined {
  try { return existsSync(file(ws)) ? (JSON.parse(readFileSync(file(ws), 'utf8')) as ChaosResult[]) : undefined; } catch { return undefined; }
}
/** The newest result of a threat row, if it still names the same element (a row moved or edited has none). */
export const chaosOf = (results: ChaosResult[] | undefined, architecture: string, index: number, element: string) =>
  results?.find((r) => r.architecture === architecture && r.index === index && r.element === arrow(element));
/** The results that are findings: flows that failed with the piece down, on a threat (its status now) whose risk was not accepted. */
export const chaosFindings = (k: Pick<Knowledge, 'pieces'>, results: ChaosResult[] | undefined): ChaosResult[] =>
  (results ?? []).flatMap((r) => {
    const row = ((k.pieces.find((p) => p.id === r.architecture)?.fields.threats ?? []) as Row[])[r.index];
    return r.outcome === 'broke' && row && arrow(String(row.element ?? '')) === r.element && row.status !== 'accepted' ? [{ ...r, status: String(row.status || 'open') }] : [];
  });
/** The flows that did not pass with the piece down, each with the step it stopped at. */
export const brokenBy = (r: ChaosResult) => r.tested.filter((x) => x.status !== 'passed' && x.status !== 'cached');
