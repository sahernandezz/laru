/**
 * The application's traceability matrix: every acceptance criterion (a Spec's, a module's) and every use case, with the
 * flow that proves it, the code tests that name it (in any language: by a case's name or its title) and how they last
 * went. Read from the runs and the tests' reports, never written by anyone.
 */
import { withStates } from '../codetests.ts';
import type { Workspace } from '../workspace.ts';
import { flowProof, lastResults, type ProofState, type Reason } from './coverage.ts';
import { liveOf, type LiveTest } from './live.ts';
import type { Row } from './piece.ts';
import { isContainer } from './standard.ts';
import type { Knowledge, Loaded } from './store.ts';

export type TraceStatus = ProofState;
export interface TraceTest { file: string; name: string; line: number; status: 'passed' | 'failed' | 'not-run' }
export interface TraceRow {
  piece: string;
  /** the section it is written in: a Spec's or a module's «Criterios de aceptación», or a module's «Casos de uso» */
  from: 'acceptance' | 'usecases';
  criterion: string;
  flow?: string;
  status: TraceStatus;
  /** why its flow does not prove it, when it does not */
  reason?: Reason;
  /** the flow's last run */
  run?: string;
  at?: string;
  /** the code tests that name it, each with its state in its newest report */
  tests?: TraceTest[];
}

/** Words as a name or a sentence says them: `returnsOnlyThatLine`, `test_returns_only_that_line` and «Returns only that line»
 * alike, and `returns404ForHTTPError` as «Returns 404 for HTTP error». */
const words = (s: string) => ` ${s.normalize('NFD').replace(/\p{M}/gu, '').replace(/(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|(?<=[A-Za-z])(?=\d)|(?<=\d)(?=[A-Za-z])/g, ' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
/** Whether a test's name says a criterion: it starts with its words, after a leading `test` or `should` (Go's `TestX`,
 * pytest's `test_x`); one that only has them inside (`rejectsWhenNotPaid` for «Paid») is about something else. */
const names = (name: string, said: string) => { const n = words(name); return n.startsWith(said) || n.replace(/^ (test|should) /, ' ').startsWith(said); };

/** Every row of the matrix, of the pieces `only` keeps (all of them when it says nothing). */
export function traceability(ws: Workspace, k: Knowledge, only: (p: Loaded) => boolean = () => true): TraceRow[] {
  const last = lastResults(ws);
  const testsOf = new Map<string, LiveTest[]>();
  const own = (p?: Loaded) => (p && isContainer(p.type) && p.anchors?.length ? (testsOf.get(p.id) ?? testsOf.set(p.id, liveOf(ws, k, null, p).tests).get(p.id)!) : []);
  const out: TraceRow[] = [];
  for (const p of k.pieces) {
    if (p.status === 'deprecated' || (p.type !== 'specification' && p.type !== 'module') || !only(p)) continue;
    // a Spec's code is the code of the pieces it changes and of the module it lives in
    const scope = p.type === 'module' ? own(p) : [...new Map([p.parent, ...((p.fields.changes ?? []) as Row[]).map((c) => c.piece)].flatMap((id) => own(k.byId.get(id ?? ''))).map((t) => [t.file, t])).values()];
    const rows: Array<Pick<TraceRow, 'from' | 'criterion' | 'flow'>> = [
      ...((p.fields.acceptance ?? []) as Array<Row | string>).map((c) => (typeof c === 'string' ? { from: 'acceptance' as const, criterion: c } : { from: 'acceptance' as const, criterion: c.criterion, flow: c.flow })),
      ...(p.type === 'module' ? ((p.fields.usecases ?? []) as Row[]).map((u) => ({ from: 'usecases' as const, criterion: u.case, flow: u.flow })) : []),
    ].filter((r) => r.criterion?.trim());
    for (const r of rows) {
      const proof = flowProof(ws, k, last, r.criterion, r.flow || undefined, p.type === 'specification' ? p.path : undefined);
      const said = words(r.criterion);
      const named = scope.map((f) => ({ ...f, cases: f.cases.filter((c) => [c.name, c.title].some((x) => x && names(x, said))) })).filter((f) => f.cases.length);
      const tests = withStates(ws, named).flatMap((f) => f.cases.map((c): TraceTest => {
        const s = f.state?.cases[c.name]?.status;
        return { file: f.file, name: c.title ?? c.name, line: c.line, status: s === 'failed' ? 'failed' : s === 'passed' && !f.state?.stale ? 'passed' : 'not-run' };
      }));
      // a failure anywhere fails it; a flow it can play decides it; with none, its tests do
      const status: TraceStatus = proof.state === 'failing' || tests.some((t) => t.status === 'failed') ? 'failing'
        : proof.state === 'proven' || proof.state === 'not-run' ? proof.state
        : tests.some((t) => t.status === 'passed') ? 'proven' : tests.length ? 'not-run' : proof.state;
      out.push({ piece: p.id, from: r.from, criterion: r.criterion, ...(r.flow ? { flow: r.flow } : {}), status, ...(proof.reason ? { reason: proof.reason } : {}), ...(proof.run ? { run: proof.run } : {}), ...(proof.at ? { at: proof.at } : {}), ...(tests.length ? { tests } : {}) });
    }
  }
  return out;
}

const ORDER: TraceStatus[] = ['failing', 'not-run', 'no-spec', 'no-flow', 'proven'];
const SAID: Record<TraceStatus, string> = { proven: 'proven', failing: 'failing', 'not-run': 'not run', 'no-spec': 'whose flow has no spec', 'no-flow': 'with no flow' };

/** One row as text: its state, its piece, the criterion, its flow and why it does not prove it, the tests that name it. */
export const traceLine = (r: TraceRow) => `- ${r.status} ${r.piece} «${r.criterion}»${r.flow ? ` ← ${r.flow}` : ''}${r.reason ? `: ${r.reason.text}` : ''}${r.tests?.length ? `; tests: ${r.tests.map((t) => `${t.file}:${t.line} ${t.status}`).join(', ')}` : ''}`;

/** How many of each, then what is not proven, failing first, at most `max` of them. */
export function traceSummary(rows: TraceRow[], max = 12): string[] {
  if (!rows.length) return [];
  const n = (s: TraceStatus) => rows.filter((r) => r.status === s).length;
  const open = rows.filter((r) => r.status !== 'proven').sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  return [
    `- ${rows.length} ${rows.length === 1 ? 'criterion or use case' : 'criteria and use cases'}: ${ORDER.filter(n).map((s) => `${n(s)} ${SAID[s]}`).join(', ')}`,
    ...open.slice(0, max).map(traceLine),
    ...(open.length > max ? [`- … ${open.length - max} more not proven: \`laru docs trace\``] : []),
  ];
}
