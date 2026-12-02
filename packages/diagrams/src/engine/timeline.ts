/** A roadmap (`gantt`) as a scene: the calendar across, each phase a lane, each task a bar where its dates put it. */
import type { BuildOptions } from './build.ts';
import { bodyOf } from './source.ts';
import type { Mark, Scene, SceneEdge, SceneGroup, SceneNode, Tone } from './scene.ts';
import { textWidth } from './text.ts';

const DAY = 86_400_000;
type State = 'done' | 'active' | 'crit' | 'todo';
interface Task { id: string; name: string; section: number; start: number; days: number; state: State; milestone: boolean; after?: string }
const TONE: Record<State, Tone> = { done: 'runtime', active: 'part', crit: 'gate', todo: 'frame' };
const SPAN: Record<string, number> = { d: 1, w: 7, m: 30, y: 365 };

/** The tasks a text says, each with its days; what cannot be read says which line and why. */
export function tasksOf(code: string): { title: string; sections: string[]; tasks: Task[] } {
  const { title, lines } = bodyOf(code);
  const tasks: Task[] = [], sections: string[] = [], byId = new Map<string, Task>();
  const date = (tok: string, n: number) => {
    const t = Date.parse(tok);
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== tok) throw new Error(`gantt line ${n}: «${tok}» is not a date`);
    return t / DAY;
  };
  for (const [i, raw] of lines.entries()) {
    const l = raw.trim(), n = i + 1;
    if (!l || l.startsWith('%%') || /^(gantt|title|axisFormat|todayMarker)\b/.test(l)) continue;
    const fmt = /^dateFormat\s+(.+)$/.exec(l), sec = /^section\s+(.+)$/.exec(l);
    // a format or a calendar this reader does not apply would draw dates that are not the ones written
    if (fmt) { if (fmt[1].trim() !== 'YYYY-MM-DD') throw new Error(`gantt line ${n}: dateFormat ${fmt[1].trim()} is not read (only YYYY-MM-DD)`); continue; }
    if (/^(excludes|includes|weekend|tickInterval)\b/.test(l)) throw new Error(`gantt line ${n}: «${l.split(/\s/)[0]}» changes the dates and is not read`);
    if (sec) { sections.push(sec[1].trim()); continue; }
    const m = /^(.+?)\s*:\s*(.*)$/.exec(l);
    if (!m) throw new Error(`gantt line ${n} not understood: ${l}`);
    let state: State = 'todo', id = '', start: number | undefined, end: number | undefined, days: number | undefined, milestone = false, after: string | undefined;
    for (const tok of m[2].split(',').map((x) => x.trim()).filter(Boolean)) {
      const rel = /^after\s+([\w-]+)$/.exec(tok)?.[1], span = /^(\d+)([dwmy])$/.exec(tok);
      if (tok === 'milestone') milestone = true;
      else if (tok === 'done' || tok === 'active' || tok === 'crit') state = tok;
      else if (/^\d{4}-\d{2}-\d{2}$/.test(tok)) { if (start === undefined) start = date(tok, n); else end = date(tok, n); }
      else if (rel) { const p = byId.get(rel); if (!p) throw new Error(`gantt line ${n}: «${tok}» names a task that is not above it`); start = p.start + p.days; after = rel; }
      else if (span) days = Number(span[1]) * SPAN[span[2]];
      else if (/^[\w-]+$/.test(tok) && !id) id = tok;
      else throw new Error(`gantt line ${n}: «${tok}» is not a tag, an id, a date or a duration`);
    }
    const prev = tasks.at(-1);
    // a task starts where the one above ended; a first task with no date has nowhere to start
    if (start === undefined && !prev) throw new Error(`gantt line ${n}: «${m[1].trim()}» has no start date`);
    const from = start ?? prev!.start + prev!.days;
    if (end !== undefined && end < from) throw new Error(`gantt line ${n}: «${m[1].trim()}» ends before it starts`);
    const task: Task = { id: id || `t${tasks.length + 1}`, name: m[1].trim(), section: sections.length - 1, start: from, days: end !== undefined ? Math.max(1, end - from) : milestone ? 0 : days ?? 1, state, milestone, ...(after ? { after } : {}) };
    tasks.push(task);
    if (id) byId.set(id, task);
  }
  if (!tasks.length) throw new Error('a roadmap with no tasks draws nothing');
  return { title, sections, tasks };
}

const ROW = 38, BAR = 26, MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const day = (d: number) => new Date(d * DAY).toISOString().slice(0, 10);

/** `now`: today, for its line; `months`: the names of the twelve months. */
export function timelineScene(code: string, o: BuildOptions & { now?: number; months?: string[] } = {}): Scene {
  const { title, sections, tasks } = tasksOf(code), months = o.months ?? MONTHS;
  const lo = Math.min(...tasks.map((t) => t.start)), hi = Math.max(...tasks.map((t) => t.start + t.days));
  const span = Math.max(14, hi - lo), px = Math.min(14, Math.max(780 / span, 1.6)), left = 28, top = 64;
  const x = (d: number) => Math.round(left + 26 + (d - lo) * px), width = Math.round(span * px);
  const nodes: SceneNode[] = [], groups: SceneGroup[] = [], under: Mark[] = [], over: Mark[] = [];
  let y = top, right = x(hi);
  for (let s = sections.length ? (tasks.some((t) => t.section < 0) ? -1 : 0) : -1; s < Math.max(0, sections.length); s++) {
    const own = tasks.filter((t) => t.section === s);
    if (!own.length) continue;
    const head = s >= 0 ? 38 : 8, g: SceneGroup = { id: `s${s}`, name: sections[s] ?? '', style: 'lane', depth: 0, x: left, y, w: 0, h: head + own.length * ROW + 10 };
    if (s >= 0) groups.push(g);
    own.forEach((t, i) => {
      const bar = { x: x(t.start), y: y + head + i * ROW + (ROW - BAR) / 2 - 4 };
      const facts: Array<[string, string]> = [['from', day(t.start)], ...(t.milestone ? [] : [['until', day(t.start + t.days)] as [string, string]])];
      const point = t.milestone || t.days * px < 28;
      nodes.push(point
        ? { id: t.id, form: 'dot', tone: t.state === 'todo' ? 'channel' : TONE[t.state], name: t.name, lines: [], x: bar.x - 17, y: bar.y - 4, w: 34, h: 34, facts }
        : { id: t.id, form: 'bar', tone: TONE[t.state], name: t.name, lines: [t.name], x: bar.x, y: bar.y, w: Math.max(10, Math.round(t.days * px)), h: BAR, facts, dashed: t.state === 'todo', ...(t.state === 'done' ? { badge: { text: '', tone: 'ok' as const } } : {}) });
      if (point) { over.push({ cls: 'strong', text: t.name, at: { x: bar.x + 22, y: bar.y + 17 } }); right = Math.max(right, bar.x + 28 + textWidth(t.name, 11, true)); }
      else if (textWidth(t.name, 12, true) + 20 > t.days * px) right = Math.max(right, x(t.start + t.days) + 16 + textWidth(t.name, 12, true));
    });
    y += g.h + 14;
  }
  const w = Math.max(left + 26 + width + 26, right + 18);
  for (const g of groups) g.w = w - left;
  // the axis: a line a month, or a quarter when the plan is long
  const first = new Date(lo * DAY), every = span > 500 ? 3 : 1;
  for (let k = 0, d = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1) / DAY; d <= hi + 31 && k < 240; k++) {
    const dt = new Date(d * DAY), m = dt.getUTCMonth();
    if (d >= lo - 3 && m % every === 0 && x(d) < w) { under.push({ cls: 'grid', d: `M${x(d)} ${top - 14}V${y - 6}` }); over.push({ cls: m === 0 || k === 0 ? 'strong' : '', text: m === 0 || k === 0 ? `${months[m]} ${dt.getUTCFullYear()}` : months[m], at: { x: x(d) + 5, y: top - 18 } }); }
    d = Date.UTC(dt.getUTCFullYear(), m + 1, 1) / DAY;
  }
  const now = o.now === undefined ? undefined : o.now / DAY;
  if (now !== undefined && now >= lo && now <= hi) { over.push({ cls: 'today', d: `M${x(now)} ${top - 10}V${y - 6}` }); over.push({ cls: 'today', text: 'hoy', at: { x: x(now), y: y + 8 }, anchor: 'middle' }); }
  const box = new Map(nodes.map((n) => [n.id, n]));
  // what waits for another: from its end, down, to its start
  const edges: SceneEdge[] = tasks.flatMap((t): SceneEdge[] => {
    const a = t.after ? box.get(t.after) : undefined, b = box.get(t.id);
    if (!a || !b) return [];
    const p = { x: a.x + a.w, y: a.y + a.h / 2 }, q = { x: b.x, y: b.y + b.h / 2 }, mx = Math.max(p.x + 10, q.x - 10);
    return [{ id: `d-${t.id}`, from: a.id, to: b.id, head: 'arrow', points: q.x - p.x > 18 ? [p, { x: mx, y: p.y }, { x: mx, y: q.y }, q] : [{ x: a.x + a.w - 8, y: a.y + a.h }, { x: a.x + a.w - 8, y: q.y - 22 }, { x: q.x - 12, y: q.y - 22 }, { x: q.x - 12, y: q.y }, q] }];
  });
  return { kind: 'roadmap', title, w: Math.round(w + 28), h: Math.round(y + 24), groups, nodes, edges, under, over, order: tasks.filter((t) => t.after).map((t) => `d-${t.id}`) };
}
