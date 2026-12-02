/**
 * What each piece of the system did in one test, from its trace: what it was asked and what it asked, how long it took to
 * answer, what it stored, and when it was busy. Pure: the map of a flow shows it on its cards.
 */
import type { Exchange, Participant } from '@laru/trace/trace';
import { nodeIdOf } from './sysmap.ts';

export interface PieceRun {
  /** messages that reached it, and those it sent */
  got: number;
  sent: number;
  /** the ones that did not end well, at either end */
  errors: number;
  /** how long it took to answer: the middle one and the slow ones, in ms */
  p50?: number;
  p95?: number;
  reads: number;
  writes: number;
  /** its tables (a store's) or the endpoints it was asked for, by how many messages touched each */
  top: Array<[string, number]>;
  /** what Laru answered in its place, when it was a mock */
  mock?: string;
  /** when each message happened, its kind, and whether it went wrong */
  marks: Array<{ t: number; kind: Exchange['kind']; bad: boolean; id: string }>;
}

const WRITES = /^\s*(?:insert|update|delete|merge|upsert|replace|create|alter|drop|truncate)\b/i;
const at = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];

/** Each piece's part in the test, by its node's id. */
export function pieceRuns(trace: { participants: Participant[]; exchanges: Exchange[] }): Map<string, PieceRun> {
  const parts = new Map(trace.participants.map((p) => [p.id, p])), out = new Map<string, PieceRun>(), took = new Map<string, number[]>(), tops = new Map<string, Map<string, number>>();
  const of = (id: string) => { const n = nodeIdOf(id, parts.get(id)); return [n, out.get(n) ?? out.set(n, { got: 0, sent: 0, errors: 0, reads: 0, writes: 0, top: [], marks: [] }).get(n)!] as const; };
  for (const e of trace.exchanges) {
    const [from, a] = of(e.from), [to, b] = of(e.to);
    if (from === to) continue;
    a.sent++; b.got++;
    const mark = { t: e.t0, kind: e.kind, bad: !e.ok, id: e.id };
    a.marks.push(mark); b.marks.push(mark);
    if (!e.ok) { a.errors++; b.errors++; }
    if (e.kind === 'sql') { if (WRITES.test(e.label)) b.writes++; else b.reads++; }
    if (e.mock) b.mock = e.mock;
    // a stream stays open: how long it lasts is not how long it took to answer
    if (e.t1 !== undefined && e.kind !== 'sse' && e.t1 >= e.t0) (took.get(to) ?? took.set(to, []).get(to)!).push(e.t1 - e.t0);
    const what = e.table?.split('.').pop() ?? e.topic ?? (e.kind === 'http' && !e.asset ? e.path?.split('?')[0] : undefined);
    if (what) { const m = tops.get(to) ?? tops.set(to, new Map()).get(to)!; m.set(what, (m.get(what) ?? 0) + 1); }
  }
  for (const [id, r] of out) {
    const ms = (took.get(id) ?? []).sort((x, y) => x - y);
    if (ms.length) { r.p50 = Math.round(at(ms, 0.5)); r.p95 = Math.round(at(ms, 0.95)); }
    r.top = [...(tops.get(id) ?? [])].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
    r.marks.sort((x, y) => x.t - y.t);
  }
  return out;
}

/** How long a message stays lit after it crossed, and how long the last one does while nothing else crosses, in ms of the clock. */
const HOLD = 1200, REST = 3500;
/** Where the flow is at a moment of its clock: the messages that cross then or just did, the last of them apart; nothing while it rests. `beats`: its messages in time order. */
export function momentOf(beats: Exchange[], now: number): { ids: string[]; main: string } | undefined {
  const past = beats.filter((e) => e.t0 <= now), last = past.at(-1);
  if (!last) return undefined;
  const ids = past.filter((e) => Math.max(e.t0, e.kind === 'sse' ? e.t0 : e.t1 ?? e.t0) > now - HOLD).map((e) => e.id);
  if (ids.length) return { ids, main: ids.at(-1)! };
  return now - last.t0 <= REST ? { ids: [last.id], main: last.id } : undefined;
}
