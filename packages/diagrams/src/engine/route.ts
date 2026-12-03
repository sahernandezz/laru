/**
 * How an arrow gets from one piece to another: right angles, never through a third piece, with as few turns as it can,
 * off the lanes other arrows took. A search over the lines that pass beside the pieces, so a piece dragged anywhere is
 * routed again just the same.
 */
import type { Box, Point } from './scene.ts';

export type Side = 'left' | 'right' | 'top' | 'bottom';
export interface RouteEnd { id: string; box: Box }
export interface Wire { id: string; from: string; to: string; /** its label: as wide and as tall as it is drawn */ words?: { w: number; h: number } }
export interface RouteOptions { dir: 'TB' | 'LR'; /** the part of a piece its arrows touch, when it is not all of it */ faces?: Map<string, Box>; /** soft grounds an arrow would rather not cross: a frame's name */ soft?: Box[]; /** frames: an arrow meets their edge, and others go through them */ through?: Set<string>; /** pieces stand in columns (in rows, going down): an arrow between two of one goes round by their side */ column?: boolean; /** the most lines kept between two pieces */ lanes?: number }

const STUB = 18, CLEAR = 14;
const mid = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const normal: Record<Side, Point> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } };

/** The sides two pieces face each other by: along the way the drawing reads when there is room, else across it. */
function sides(a: Box, b: Box, dir: 'TB' | 'LR', column = false): [Side, Side] {
  const gapR = b.x - (a.x + a.w), gapL = a.x - (b.x + b.w), gapD = b.y - (a.y + a.h), gapU = a.y - (b.y + b.h);
  const flat: [Side, Side] | undefined = gapR >= STUB ? ['right', 'left'] : gapL >= STUB ? ['left', 'right'] : undefined;
  const tall: [Side, Side] | undefined = gapD >= STUB ? ['bottom', 'top'] : gapU >= STUB ? ['top', 'bottom'] : undefined;
  if (dir === 'LR') return flat ?? (column ? undefined : tall) ?? ['right', 'right'];
  return tall ?? (column ? undefined : flat) ?? ['bottom', 'bottom'];
}

/** Every arrow's two ends: spread along the side they leave by, in the order of where they go, so they do not cross at the piece. */
export function ports(wires: Wire[], boxes: Map<string, Box>, dir: 'TB' | 'LR', faces?: Map<string, Box>, column = false): Map<string, [Point, Side, Point, Side]> {
  const faceOf = (id: string) => faces?.get(id) ?? boxes.get(id)!;
  // a tile's words are under it: an arrow down leaves from them, not through them
  const foot = (id: string, face: Box) => { const b = boxes.get(id)!; return face.y === b.y ? b.y + b.h : face.y + face.h; };
  // what stands over a whole face (a person's head) is met from above
  const head = (id: string, face: Box) => { const b = boxes.get(id)!; return face.w === b.w ? b.y : face.y; };
  // up and down, lines part as far as their words need
  const ends: Array<{ wire: string; end: 0 | 1; id: string; side: Side; other: Point }> = [];
  for (const w of wires) {
    const a = boxes.get(w.from), b = boxes.get(w.to);
    if (!a || !b) continue;
    const [s, t]: [Side, Side] = w.from === w.to ? ['right', 'top'] : sides(a, b, dir, column);
    ends.push({ wire: w.id, end: 0, id: w.from, side: s, other: mid(faceOf(w.to)) }, { wire: w.id, end: 1, id: w.to, side: t, other: mid(faceOf(w.from)) });
  }
  const out = new Map<string, [Point, Side, Point, Side]>();
  const at = new Map<string, { p: Point; side: Side }>();
  for (const group of Map.groupBy(ends, (e) => `${e.id} ${e.side}`).values()) {
    const b = faceOf(group[0].id), side = group[0].side, upright = side === 'left' || side === 'right';
    group.sort((x, y) => (upright ? x.other.y - y.other.y : x.other.x - y.other.x));
    const span = (upright ? b.h : b.w) < 60 && b.w < 60 ? 0 : (upright ? b.h : b.w) * 0.62, n = group.length, step = Math.min(upright ? 26 : 70, n > 1 ? span / (n - 1) : 0);
    group.forEach((e, i) => {
      // one arrow alone leaves opposite where it goes when that is still on its side: a straight line, not a step
      const c = upright ? b.y + b.h / 2 : b.x + b.w / 2, o = upright ? e.other.y : e.other.x, reach = (upright ? b.h : b.w) * 0.3;
      const t = n === 1 ? (Math.abs(o - c) <= reach ? o : c) : c + (i - (n - 1) / 2) * step;
      const p = side === 'left' ? { x: b.x, y: t } : side === 'right' ? { x: b.x + b.w, y: t } : side === 'top' ? { x: t, y: head(group[0].id, b) } : { x: t, y: foot(group[0].id, b) };
      at.set(`${e.wire} ${e.end}`, { p, side });
    });
  }
  const alone = new Map([...Map.groupBy(ends, (e) => `${e.id} ${e.side}`).values()].flatMap((g) => g.map((e) => [`${e.wire} ${e.end}`, g.length === 1] as const)));
  for (const w of wires) {
    const a = at.get(`${w.id} 0`), b = at.get(`${w.id} 1`);
    if (!a || !b) continue;
    // an end alone on its side moves to face the other when it can: a straight line, not a step
    const upright = a.side === 'left' || a.side === 'right', axis = upright ? 'y' : 'x';
    if (w.from !== w.to && upright === (b.side === 'left' || b.side === 'right') && a.p[axis] !== b.p[axis]) {
      const reach = (id: string) => { const x = faceOf(id); return upright ? [x.y + Math.min(14, x.h / 3), x.y + x.h - Math.min(14, x.h / 3)] : [x.x + Math.min(20, x.w / 3), x.x + x.w - Math.min(20, x.w / 3)]; };
      const [a0, a1] = reach(w.from), [b0, b1] = reach(w.to), both = alone.get(`${w.id} 0`) && alone.get(`${w.id} 1`), lo = Math.max(a0, b0), hi = Math.min(a1, b1);
      if (both && lo <= hi) a.p[axis] = b.p[axis] = Math.round(Math.max(lo, Math.min(hi, (a.p[axis] + b.p[axis]) / 2)));
      else if (alone.get(`${w.id} 1`) && a.p[axis] >= b0 && a.p[axis] <= b1) b.p[axis] = a.p[axis];
      else if (alone.get(`${w.id} 0`) && b.p[axis] >= a0 && b.p[axis] <= a1) a.p[axis] = b.p[axis];
    }
    out.set(w.id, [a.p, a.side, b.p, b.side]);
  }
  return out;
}

/** The corners of a path: points on a straight line between two others dropped. */
export function corners(all: Point[]): Point[] {
  const ps = all.filter((p, i) => !i || p.x !== all[i - 1].x || p.y !== all[i - 1].y);
  return ps.filter((p, i) => { const a = ps[i - 1], b = ps[i + 1]; return !a || !b || !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y)); });
}

class Heap {
  private ks: number[] = [];
  private vs: number[] = [];
  get size() { return this.vs.length; }
  push(k: number, v: number) {
    let i = this.vs.length;
    this.ks.push(k); this.vs.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (this.ks[p] <= k) break; this.ks[i] = this.ks[p]; this.vs[i] = this.vs[p]; i = p; }
    this.ks[i] = k; this.vs[i] = v;
  }
  pop(): number {
    const top = this.vs[0], k = this.ks.pop()!, v = this.vs.pop()!, n = this.vs.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && this.ks[c + 1] < this.ks[c]) c++; if (this.ks[c] >= k) break; this.ks[i] = this.ks[c]; this.vs[i] = this.vs[c]; i = c; }
      this.ks[i] = k; this.vs[i] = v;
    }
    return top;
  }
}

/** Lines to run along: beside every piece, at every end, and in the middle of each wide gap. */
function lines(values: number[], most: number): number[] {
  const v = [...new Set(values.map((x) => Math.round(x * 2) / 2))].sort((a, b) => a - b), out: number[] = [];
  v.forEach((x, i) => { out.push(x); const next = v[i + 1]; if (next !== undefined && next - x > 28) { const n = Math.min(most, Math.floor((next - x) / (most > 4 ? 11 : 14))); for (let k = 1; k < n; k++) out.push(x + ((next - x) * k) / n); } });
  return out;
}

/** Every arrow's path. Past what is worth a search, an elbow. */
export function routeAll(wires: Wire[], boxes: Map<string, Box>, o: RouteOptions): Map<string, Point[]> {
  const out = new Map<string, Point[]>(), ends = ports(wires, boxes, o.dir, o.faces, o.column), wireOf = new Map(wires.map((w) => [w.id, w]));
  const stub = (p: Point, s: Side, by = STUB): Point => ({ x: p.x + normal[s].x * by, y: p.y + normal[s].y * by });
  /** Where an arrow comes out of the piece, its words included. */
  const door = (id: string, p: Point, s: Side): Point => { const b = boxes.get(id)!; return stub(s === 'left' ? { x: b.x, y: p.y } : s === 'right' ? { x: b.x + b.w, y: p.y } : s === 'top' ? { x: p.x, y: b.y } : { x: p.x, y: b.y + b.h }, s); };
  const elbow = (a: Point, sa: Side, b: Point, sb: Side, p: Point, q: Point) => {
    const m = sa === 'left' || sa === 'right' ? [{ x: (p.x + q.x) / 2, y: p.y }, { x: (p.x + q.x) / 2, y: q.y }] : [{ x: p.x, y: (p.y + q.y) / 2 }, { x: q.x, y: (p.y + q.y) / 2 }];
    return corners([a, p, ...m, q, b]);
  };
  const doors = [...ends].flatMap(([id, [a, s, b, t]]) => { const w = wireOf.get(id)!; return [door(w.from, a, s), door(w.to, b, t)]; });
  const obstacles = [...boxes.entries()].filter(([id]) => !o.through?.has(id));
  // beside a piece, where its arrows come out: no line so near another that two arrows would read as one
  const grid = (lanes: number) => [lines([...obstacles.flatMap(([, b]) => [b.x - STUB, b.x + b.w + STUB]), ...doors.map((p) => p.x)], lanes), lines([...obstacles.flatMap(([, b]) => [b.y - STUB, b.y + b.h + STUB]), ...doors.map((p) => p.y)], lanes)] as const;
  let lanes = o.lanes ?? 4, [xs, ys] = grid(lanes);
  // a drawing of many pieces keeps fewer lanes between them: its search costs seconds otherwise
  while (lanes > 1 && xs.length * ys.length * wires.length > 900_000) [xs, ys] = grid(--lanes);
  const W = xs.length, H = ys.length;
  // ponytail: past this many crossings of lines a search costs seconds; such a drawing takes plain elbows
  if (W * H > 160_000 || wires.length > 160) { for (const w of wires) { const e = ends.get(w.id); if (e) out.set(w.id, elbow(...e, door(w.from, e[0], e[1]), door(w.to, e[2], e[3]))); } return out; }

  const near = (arr: number[], v: number) => { let lo = 0, hi = arr.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < v) lo = m + 1; else hi = m; } return lo > 0 && Math.abs(arr[lo - 1] - v) < Math.abs(arr[lo] - v) ? lo - 1 : lo; };
  // a step along a line is closed when it goes through a piece, and dear over a soft ground
  const right = new Uint8Array(W * H), down = new Uint8Array(W * H), dear = new Uint8Array(W * H);
  const M = CLEAR - 6;
  for (const [, b] of obstacles) {
    const x0 = b.x - M, x1 = b.x + b.w + M, y0 = b.y - M, y1 = b.y + b.h + M;
    for (let j = 0; j < H; j++) if (ys[j] > y0 && ys[j] < y1) for (let i = 0; i + 1 < W; i++) if (xs[i + 1] > x0 && xs[i] < x1) right[j * W + i] = 1;
    for (let i = 0; i < W; i++) if (xs[i] > x0 && xs[i] < x1) for (let j = 0; j + 1 < H; j++) if (ys[j + 1] > y0 && ys[j] < y1) down[j * W + i] = 1;
  }
  for (const s of o.soft ?? []) for (let j = 0; j < H; j++) if (ys[j] > s.y && ys[j] < s.y + s.h) for (let i = 0; i < W; i++) if (xs[i] > s.x && xs[i] < s.x + s.w) dear[j * W + i] = 1;
  // what other arrows run along, and the lines so near that two would read as one, or leave no room for their words
  const usedR = new Uint8Array(W * H), usedD = new Uint8Array(W * H), nearR = new Uint8Array(W * H), nearD = new Uint8Array(W * H);
  const beside = (arr: number[], i: number, near: number): number[] => { const out: number[] = []; for (const s of [-1, 1]) for (let k = i + s; k >= 0 && k < arr.length && Math.abs(arr[k] - arr[i]) < near; k += s) out.push(k); return out; };

  const cost = new Float64Array(W * H * 4), seen = new Uint32Array(W * H * 4), came = new Int32Array(W * H * 4);
  let turn = 0;
  const tall = o.dir === 'TB', fan = (p: Point) => [...ends.values()].filter(([a, , b]) => Math.hypot(a.x - p.x, a.y - p.y) < 90 || Math.hypot(b.x - p.x, b.y - p.y) < 90).length;
  const search = (a: Point, sa: Side, b: Point, sb: Side, s: Point, t: Point, bend: Point, air: number): Point[] | undefined => {
    turn++;
    const si = near(xs, s.x), sj = near(ys, s.y), ti = near(xs, t.x), tj = near(ys, t.y);
    const DIR: Record<Side, number> = { right: 0, left: 1, bottom: 2, top: 3 }, last = DIR[{ left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[sb] as Side];
    const heap = new Heap(), h = (i: number, j: number) => Math.abs(xs[i] - xs[ti]) + Math.abs(ys[j] - ys[tj]);
    const start = (sj * W + si) * 4 + DIR[sa];
    cost[start] = 0; seen[start] = turn; came[start] = -1;
    heap.push(h(si, sj), start);
    for (let n = 0; heap.size && n < 60_000; n++) {
      const v = heap.pop(), d = v & 3, k = v >> 2, i = k % W, j = (k - i) / W;
      if (i === ti && j === tj) {
        const ps: Point[] = [];
        for (let x = v; x >= 0; x = came[x]) { const q = x >> 2, qi = q % W; ps.push({ x: xs[qi], y: ys[(q - qi) / W] }); }
        ps.reverse();
        for (let x = v, p = came[v]; p >= 0; x = p, p = came[p]) {
          const q = x >> 2, r = p >> 2;
          const m = Math.min(q, r), mi = m % W, mj = (m - mi) / W;
          if (Math.abs(q - r) === 1) { usedR[m] = 1; for (const y of beside(ys, mj, 15)) nearR[y * W + mi] = 1; } else { usedD[m] = 1; for (const x of beside(xs, mi, air)) nearD[mj * W + x] = 1; }
        }
        return corners([a, ...ps, b]);
      }
      const base = cost[v];
      for (let nd = 0; nd < 4; nd++) {
        if ((nd ^ 1) === d) continue;
        const ni = nd === 0 ? i + 1 : nd === 1 ? i - 1 : i, nj = nd === 2 ? j + 1 : nd === 3 ? j - 1 : j;
        if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
        const seg = nd === 0 ? k : nd === 1 ? k - 1 : nd === 2 ? k : k - W, flat = nd < 2;
        if (flat ? right[seg] : down[seg]) continue;
        const len = flat ? Math.abs(xs[ni] - xs[i]) : Math.abs(ys[nj] - ys[j]);
        // of two ways as long, the one that turns by the end that fans out: each arrow's label has its own straight stretch
        let c = base + len + (nd === d ? 0 : 46) + (flat === tall ? Math.abs(tall ? ys[j] - bend.y : xs[i] - bend.x) * len * 0.0004 : 0);
        if (flat ? usedR[seg] : usedD[seg]) c += len * 8 + 1200; else if (flat ? nearR[seg] : nearD[seg]) c += len * 1.5;
        // crossing another arrow, and running over a frame's name
        if (flat ? usedD[nj * W + ni] : usedR[nj * W + ni]) c += 34;
        if (dear[nj * W + ni]) c += 60;
        if (ni === ti && nj === tj && nd !== last) c += 46;
        const w = (nj * W + ni) * 4 + nd;
        if (seen[w] === turn && cost[w] <= c) continue;
        seen[w] = turn; cost[w] = c; came[w] = v;
        heap.push(c + h(ni, nj), w);
      }
    }
    return undefined;
  };
  // the short ones first: they have the fewest ways round
  const dist = (w: Wire) => { const e = ends.get(w.id); return e ? Math.abs(e[0].x - e[2].x) + Math.abs(e[0].y - e[2].y) : 0; };
  for (const w of [...wires].sort((a, b) => dist(a) - dist(b))) {
    const e = ends.get(w.id);
    if (!e) continue;
    const p = door(w.from, e[0], e[1]), q = door(w.to, e[2], e[3]), path = w.from === w.to ? loop(boxes.get(w.from)!) : search(...e, p, q, fan(e[0]) >= fan(e[2]) ? p : q, e[1] === e[3] && w.words ? w.words.w / 2 + 5 : 11) ?? elbow(...e, p, q);
    out.set(w.id, straighten(path));
  }
  return out;
}

/** An arrow from a piece to itself: out of its right side and back into its top. */
const loop = (b: Box): Point[] => { const r = b.x + b.w, y = b.y + b.h / 3; return [{ x: r, y }, { x: r + 30, y }, { x: r + 30, y: b.y - 26 }, { x: r - b.w / 4, y: b.y - 26 }, { x: r - b.w / 4, y: b.y }]; };

/** A step of a few pixels at the ends of a path (the grid's rounding) made straight. */
function straighten(ps: Point[]): Point[] {
  const out = ps.map((p) => ({ ...p }));
  for (let i = 1; i + 1 < out.length - 1; i++) {
    const a = out[i], b = out[i + 1];
    if (a.x === b.x && Math.abs(a.y - b.y) < 5 && out[i - 1].y === a.y) { if (Math.abs(out[i + 2].y - b.y) < 1 || i + 2 < out.length - 1) out[i + 2].y = a.y; b.y = a.y; }
    else if (a.y === b.y && Math.abs(a.x - b.x) < 5 && out[i - 1].x === a.x) { if (Math.abs(out[i + 2].x - b.x) < 1 || i + 2 < out.length - 1) out[i + 2].x = a.x; b.x = a.x; }
  }
  // the first and last segments leave and arrive square
  const n = out.length;
  if (n > 2) {
    const square = (p: Point, q: Point, r: Point) => { if (p.x === q.x || p.y === q.y) return; if (Math.abs(p.y - q.y) < 1) p.y = q.y; else if (Math.abs(p.x - q.x) < 1) p.x = q.x; else if (q.x === r.x) q.y = p.y; else q.x = p.x; };
    square(out[0], out[1], out[2]); square(out[n - 1], out[n - 2], out[n - 3]);
  }
  return corners(out);
}

/** A path with its corners rounded. */
export function pathOf(ps: Point[], r = 10): string {
  if (ps.length < 2) return '';
  let d = `M${n(ps[0].x)} ${n(ps[0].y)}`;
  for (let i = 1; i < ps.length - 1; i++) {
    const a = ps[i - 1], p = ps[i], b = ps[i + 1], la = Math.hypot(p.x - a.x, p.y - a.y), lb = Math.hypot(b.x - p.x, b.y - p.y), k = Math.min(r, la / 2, lb / 2);
    if (k < 0.5) { d += `L${n(p.x)} ${n(p.y)}`; continue; }
    d += `L${n(p.x - ((p.x - a.x) / la) * k)} ${n(p.y - ((p.y - a.y) / la) * k)}Q${n(p.x)} ${n(p.y)} ${n(p.x + ((b.x - p.x) / lb) * k)} ${n(p.y + ((b.y - p.y) / lb) * k)}`;
  }
  const z = ps.at(-1)!;
  return `${d}L${n(z.x)} ${n(z.y)}`;
}
const n = (x: number) => Math.round(x * 10) / 10;

const cross = (a: Box, b: Box, m = 0) => a.x - m < b.x + b.w && b.x < a.x + a.w + m && a.y - m < b.y + b.h && b.y < a.y + a.h + m;
const segments = (ps: Point[]): Box[] => ps.slice(1).map((p, i) => ({ x: Math.min(p.x, ps[i].x), y: Math.min(p.y, ps[i].y), w: Math.abs(p.x - ps[i].x), h: Math.abs(p.y - ps[i].y) }));

/**
 * Where a label sits: on its own line, in a straight stretch it fits on, off every piece and every other label, and with
 * no other line under it or beside it, so it never reads as a neighbour's. `clear` is false when there is no such place.
 */
export function labelSpot(ps: Point[], size: { w: number; h: number }, taken: Box[], others: Box[]): Point & { clear: boolean } {
  // ponytail: the first of the best by a score; a label with no clear place keeps the least bad one
  let best: (Point & { clear: boolean; score: number }) | undefined;
  const area = { x: Math.min(...ps.map((p) => p.x)) - size.w, y: Math.min(...ps.map((p) => p.y)) - size.h, w: 0, h: 0 };
  area.w = Math.max(...ps.map((p) => p.x)) + size.w - area.x; area.h = Math.max(...ps.map((p) => p.y)) + size.h - area.y;
  const boxes = taken.filter((b) => cross(area, b)), lines = others.filter((b) => cross(area, b, 12));
  for (let i = 0; i + 1 < ps.length; i++) {
    const a = ps[i], b = ps[i + 1], len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y), flat = a.y === b.y, half = (flat ? size.w : size.h) / 2, n = Math.max(6, Math.min(40, Math.round(len / 8)));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      // clear of its own head, and of the piece it leaves
      const head = i + 2 === ps.length && len * (1 - t) < half + 14, tail = i === 0 && len * t < half + 4;
      // on its line; else beside it, nearer to it than to any other
      for (const side of [0, 1, -1]) {
        const off = side * (flat ? size.h / 2 + 5 : size.w / 2 + 5), p = { x: a.x + (b.x - a.x) * t + (flat ? 0 : off), y: a.y + (b.y - a.y) * t + (flat ? off : 0) }, box = { x: p.x - size.w / 2, y: p.y - size.h / 2, w: size.w, h: size.h };
        const hit = boxes.filter((o) => cross(box, o, 4)).length, cut = lines.filter((o) => cross(box, o, side ? 8 : 3)).length, clear = !hit && !cut && !head && !tail;
        const score = hit * 1000 + cut * 150 + Number(head || tail) * 200 + Math.abs(side) * 160 - Math.min(len, 240) * (flat ? 1 : 0.7) + Math.abs(t - 0.5) * 60 + (flat && len < size.w + 36 ? 130 : 0) + (!flat && len < size.h + 14 ? 90 : 0);
        if (!best || (clear && !best.clear) || (clear === best.clear && score < best.score)) best = { ...p, clear, score };
      }
    }
  }
  return best ?? { ...ps[0], clear: false };
}

/** Every arrow of a drawing: its path, where its label sits, and which labels found no place of their own. */
export function wired(wires: Wire[], boxes: Map<string, Box>, o: RouteOptions, taken: Box[]): { paths: Map<string, Point[]>; at: Map<string, Point>; crowded: Set<string> } {
  const paths = routeAll(wires, boxes, o), at = new Map<string, Point>(), crowded = new Set<string>(), cut = new Map([...paths].map(([id, ps]) => [id, segments(ps)])), kept = [...taken];
  const length = (id: string) => (cut.get(id) ?? []).reduce((n, s) => n + s.w + s.h, 0);
  // the shortest first: they have the least room
  for (const w of [...wires].sort((a, b) => length(a.id) - length(b.id))) {
    const ps = paths.get(w.id);
    if (!w.words || !ps?.length) continue;
    const p = labelSpot(ps, w.words, kept, [...cut].flatMap(([id, ss]) => (id === w.id ? [] : ss)));
    if (!p.clear) crowded.add(w.id);
    at.set(w.id, { x: Math.round(p.x), y: Math.round(p.y) });
    kept.push({ x: p.x - w.words.w / 2, y: p.y - w.words.h / 2, w: w.words.w, h: w.words.h });
  }
  return { paths, at, crowded };
}
