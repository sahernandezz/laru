/**
 * Where everything goes: layers along the arrows, each frame laid out on its own and then treated as one piece of the
 * frame that holds it. Cycles are broken by the order things were written; long arrows keep a lane through the layers
 * they cross; each layer is ordered to cross the fewest arrows and placed under what it is joined to.
 */
export interface Item { id: string; w: number; h: number }
export interface Link { from: string; to: string; /** the room its label asks between its layers */ room?: number }
export interface Placed { x: number; y: number }
export interface LayoutOptions { dir: 'TB' | 'LR'; gap?: number; rank?: number; /** the shape aimed at when nothing is joined: width over height */ ratio?: number }

interface Cell { id: string; w: number; h: number; rank: number; pos: number; dummy?: boolean }

/** The links that make a cycle, turned round, so every link goes forward. */
function acyclic(ids: string[], links: Link[]): Link[] {
  const out = new Map(ids.map((id) => [id, [] as Link[]]));
  for (const l of links) out.get(l.from)!.push(l);
  const state = new Map<string, 1 | 2>(), back = new Set<Link>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const l of out.get(id)!) { const s = state.get(l.to); if (s === 1) back.add(l); else if (!s) visit(l.to); }
    state.set(id, 2);
  };
  // what nothing points at is where a reader starts
  const into = new Set(links.map((l) => l.to));
  for (const id of [...ids.filter((x) => !into.has(x)), ...ids]) if (!state.get(id)) visit(id);
  return links.map((l) => (back.has(l) ? { ...l, from: l.to, to: l.from } : l));
}

/** Each piece's layer: after everything that points at it, and no further from what it points at than it needs to be. */
function rankOf(ids: string[], links: Link[]): Map<string, number> {
  const into = new Map(ids.map((id) => [id, [] as string[]])), out = new Map(ids.map((id) => [id, [] as string[]]));
  for (const l of links) { into.get(l.to)!.push(l.from); out.get(l.from)!.push(l.to); }
  const rank = new Map<string, number>();
  const depth = (id: string): number => { const r = rank.get(id); if (r !== undefined) return r; rank.set(id, 0); const d = Math.max(-1, ...into.get(id)!.map(depth)) + 1; rank.set(id, d); return d; };
  ids.forEach(depth);
  for (const id of [...ids].sort((a, b) => rank.get(b)! - rank.get(a)!)) {
    const next = out.get(id)!.map((x) => rank.get(x)!);
    if (next.length && !into.get(id)!.length) rank.set(id, Math.min(...next) - 1);
  }
  const low = Math.min(...rank.values());
  return new Map([...rank].map(([id, r]) => [id, r - low]));
}

/** The order of each layer that crosses the fewest arrows, by sweeping barycentres and swapping neighbours. */
function ordered(layers: Cell[][], edges: Array<[string, string]>, search = false): void {
  const up = new Map<string, string[]>(), down = new Map<string, string[]>();
  for (const [a, b] of edges) { (down.get(a) ?? down.set(a, []).get(a)!).push(b); (up.get(b) ?? up.set(b, []).get(b)!).push(a); }
  const at = new Map<string, number>();
  const index = () => layers.forEach((l) => l.forEach((c, i) => at.set(c.id, i)));
  const crossings = () => {
    let n = 0;
    for (let i = 1; i < layers.length; i++) {
      const pairs = layers[i].flatMap((c) => (up.get(c.id) ?? []).map((u): [number, number] => [at.get(u)!, at.get(c.id)!])).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
      for (let a = 0; a < pairs.length; a++) for (let b = a + 1; b < pairs.length; b++) if (pairs[a][0] < pairs[b][0] && pairs[a][1] > pairs[b][1]) n++;
    }
    return n;
  };
  /** The crossings of two neighbours' links, `a` before `b`. */
  const between = (a: Cell, b: Cell) => [up, down].reduce((n, side) => { for (const u of side.get(a.id) ?? []) for (const v of side.get(b.id) ?? []) if (at.get(u)! > at.get(v)!) n++; return n; }, 0);
  const first = layers.map((l) => [...l]), cells = first.flat().length;
  let best = first, least = Infinity;
  // A sweep stays in the first order it settles into, crossings and all: with `search`, a small drawing starts over from
  // a few other orders (the same ones every time, so the same drawing comes out the same) and keeps the one that crosses least.
  // ponytail: restarts only up to 200 cells; a larger drawing keeps one sweep, a smarter search if it ever needs one
  for (let t = 0; t < (search && cells <= 200 ? 16 : 1) && least > 0; t++) {
    layers.splice(0, layers.length, ...first.map((l, i) => (t ? shuffled(l, t * 7919 + i) : [...l])));
    index();
    const start = crossings();
    if (start < least) { least = start; best = layers.map((l) => [...l]); }
    for (let pass = 0; pass < 12 && least > 0; pass++) {
      const side = pass % 2 ? down : up, seq = pass % 2 ? layers.map((_, i) => layers.length - 1 - i) : layers.map((_, i) => i);
      for (const i of seq) {
        const mid = (c: Cell, k: number) => { const ns = (side.get(c.id) ?? []).map((x) => at.get(x)!); return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : k; };
        layers[i] = layers[i].map((c, k) => [c, mid(c, k), k] as const).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([c]) => c);
        layers[i].forEach((c, k) => at.set(c.id, k));
      }
      // neighbours swapped while it helps: only the links of the two can cross less
      for (const l of layers) for (let k = 1; k < l.length; k++) {
        const [a, b] = [l[k - 1], l[k]];
        if (between(b, a) >= between(a, b)) continue;
        [l[k - 1], l[k]] = [b, a];
        at.set(b.id, k - 1); at.set(a.id, k);
      }
      const n = crossings();
      if (n < least) { least = n; best = layers.map((l) => [...l]); }
    }
  }
  layers.splice(0, layers.length, ...best);
}

/** The same items in an order of their own for each seed: always that order for that seed. */
function shuffled<T>(xs: T[], seed: number): T[] {
  const out = [...xs];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) { s = (s * 1103515245 + 12345) & 0x7fffffff; const j = s % (i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/** Places a layer as near as it can to where each cell wants to be, keeping its order and the air between cells. */
export function settle(wanted: number[], widths: number[], gap: number): number[] {
  // each block moves as one: adjacent cells that want to overlap are averaged until none do
  const offset: number[] = [];
  let run = 0;
  widths.forEach((w) => { offset.push(run); run += w + gap; });
  const blocks: Array<{ sum: number; n: number }> = [];
  const sizes: number[] = [];
  wanted.forEach((x, i) => {
    blocks.push({ sum: x - widths[i] / 2 - offset[i], n: 1 });
    sizes.push(1);
    while (blocks.length > 1 && blocks.at(-2)!.sum / blocks.at(-2)!.n > blocks.at(-1)!.sum / blocks.at(-1)!.n) {
      const b = blocks.pop()!, s = sizes.pop()!;
      blocks.at(-1)!.sum += b.sum; blocks.at(-1)!.n += b.n; sizes[sizes.length - 1] += s;
    }
  });
  const out: number[] = [];
  let i = 0;
  blocks.forEach((b, k) => { for (let n = 0; n < sizes[k]; n++, i++) out.push(b.sum / b.n + offset[i] + widths[i] / 2); });
  return out;
}

/** The connected parts, in the order they were written. */
function parts(ids: string[], links: Link[]): string[][] {
  const near = new Map(ids.map((id) => [id, [] as string[]]));
  for (const l of links) { near.get(l.from)!.push(l.to); near.get(l.to)!.push(l.from); }
  const seen = new Set<string>();
  return ids.flatMap((id) => {
    if (seen.has(id)) return [];
    const part: string[] = [], todo = [id];
    seen.add(id);
    while (todo.length) { const x = todo.pop()!; part.push(x); for (const y of near.get(x)!) if (!seen.has(y)) { seen.add(y); todo.push(y); } }
    return [ids.filter((x) => part.includes(x))];
  });
}

/** The layers of some pieces, a long link keeping a lane in each one it crosses, in the order that crosses the fewest links. */
function inLayers(items: Item[], links: Link[], rank: Map<string, number>, depth: number, across: (i: Item) => number, along: (i: Item) => number, search = false): { layers: Cell[][]; edges: Array<[string, string]> } {
  const layers: Cell[][] = Array.from({ length: depth }, () => []), edges: Array<[string, string]> = [];
  for (const i of items) layers[rank.get(i.id)!].push({ id: i.id, w: across(i), h: along(i), rank: rank.get(i.id)!, pos: 0 });
  links.forEach((l, n) => {
    let prev = l.from;
    for (let r = rank.get(l.from)! + 1; r < rank.get(l.to)!; r++) { const id = `\0${n}:${r}`; layers[r].push({ id, w: 14, h: 0, rank: r, pos: 0, dummy: true }); edges.push([prev, id]); prev = id; }
    if (rank.get(l.from) !== rank.get(l.to)) edges.push([prev, l.to]);
  });
  ordered(layers, edges, search);
  return { layers, edges };
}

/** Each cell across its layer: beside what it is joined to, as straight as the order and the air between cells allow. */
function across(layers: Cell[][], edges: Array<[string, string]>, gap: number): void {
  const cell = new Map(layers.flat().map((c) => [c.id, c])), near = new Map<string, string[]>();
  for (const [a, b] of edges) { (near.get(a) ?? near.set(a, []).get(a)!).push(b); (near.get(b) ?? near.set(b, []).get(b)!).push(a); }
  for (const l of layers) { let x = 0; for (const c of l) { c.pos = x + c.w / 2; x += c.w + gap; } }
  for (let pass = 0; pass < 24; pass++) {
    const seq = pass % 2 ? [...layers].reverse() : layers;
    seq.forEach((l, k) => {
      const prev = k ? seq[k - 1] : undefined;
      const want = l.map((c) => { const ns = (near.get(c.id) ?? []).map((x) => cell.get(x)!).filter((x) => pass > 16 || !prev || prev.includes(x)); return ns.length ? ns.reduce((s, x) => s + x.pos, 0) / ns.length : c.pos; });
      settle(want, l.map((c) => c.w), gap).forEach((x, i) => { l[i].pos = x; });
    });
  }
}

function connected(items: Item[], links: Link[], o: Required<LayoutOptions>): { at: Map<string, Placed>; w: number; h: number } {
  const ids = items.map((i) => i.id), flat = o.dir === 'LR', ls = acyclic(ids, links), rank = rankOf(ids, ls), depth = Math.max(...rank.values()) + 1;
  // along: the way the arrows go; across: the other
  const { layers, edges } = inLayers(items, ls, rank, depth, (i) => (flat ? i.h : i.w), (i) => (flat ? i.w : i.h)), room = Array.from({ length: depth }, () => 0);
  for (const l of ls) { const r = rank.get(l.from)!; if (l.room && rank.get(l.to)! - r === 1) room[r] = Math.max(room[r], l.room); }
  across(layers, edges, o.gap);
  const low = Math.min(...layers.flat().map((c) => c.pos - c.w / 2)), at = new Map<string, Placed>();
  let y = 0;
  layers.forEach((l, r) => {
    const tall = Math.max(0, ...l.map((c) => c.h));
    for (const c of l) if (!c.dummy) { const a = c.pos - c.w / 2 - low, b = y + (tall - c.h) / 2; at.set(c.id, flat ? { x: b, y: a } : { x: a, y: b }); }
    y += tall + (r < depth - 1 ? Math.max(o.rank, room[r]) : 0);
  });
  const wide = Math.max(...layers.flat().map((c) => c.pos + c.w / 2)) - low;
  return { at, w: flat ? y : wide, h: flat ? wide : y };
}

/** Blocks placed in rows, aiming at a shape: what is joined to nothing, or the parts nothing joins. */
export function pack(items: Item[], gap: number, ratio: number): { at: Map<string, Placed>; w: number; h: number } {
  const area = items.reduce((s, i) => s + (i.w + gap) * (i.h + gap), 0), target = Math.max(Math.sqrt(area * ratio), ...items.map((i) => i.w));
  const at = new Map<string, Placed>();
  let x = 0, y = 0, tall = 0, wide = 0;
  for (const i of items) {
    if (x > 0 && x + i.w > target + 1) { x = 0; y += tall + gap; tall = 0; }
    at.set(i.id, { x, y });
    x += i.w + gap; tall = Math.max(tall, i.h); wide = Math.max(wide, x - gap);
  }
  return { at, w: wide, h: y + tall };
}

/** The pieces of one frame: what is joined in layers, the parts nothing joins side by side. */
export function arrange(items: Item[], links: Link[], options: LayoutOptions): { at: Map<string, Placed>; w: number; h: number } {
  const o = { gap: 36, rank: 64, ratio: 1.7, ...options };
  if (!items.length) return { at: new Map(), w: 0, h: 0 };
  const known = new Set(items.map((i) => i.id)), ls = links.filter((l) => l.from !== l.to && known.has(l.from) && known.has(l.to));
  const all = parts(items.map((i) => i.id), ls), by = new Map(items.map((i) => [i.id, i]));
  const joined = all.filter((p) => p.length > 1), alone = all.filter((p) => p.length === 1).map((p) => by.get(p[0])!);
  const blocks = joined.map((p, n) => ({ id: `\0${n}`, ids: new Set(p), ...connected(p.map((id) => by.get(id)!), ls.filter((l) => p.includes(l.from)), o) }));
  if (alone.length) blocks.push({ id: '\0alone', ids: new Set(alone.map((i) => i.id)), ...pack(alone, o.gap, joined.length ? 2.4 : o.ratio) });
  // several parts stack across the arrows: under one another when these go right, side by side when they go down
  const outer = blocks.length > 1 ? pack(blocks, o.gap * 1.4, o.dir === 'LR' ? 0.6 : 2.2) : { at: new Map([[blocks[0].id, { x: 0, y: 0 }]]), w: blocks[0].w, h: blocks[0].h };
  const at = new Map<string, Placed>();
  for (const b of blocks) { const p = outer.at.get(b.id)!; for (const [id, q] of b.at) at.set(id, { x: p.x + q.x, y: p.y + q.y }); }
  return { at, w: outer.w, h: outer.h };
}

/** The order of each given layer that crosses the fewest links: what a column holds, top to bottom. `search`: looked for from several starts. */
export function ordering(columns: string[][], links: Link[], search = false): string[][] {
  const rank = new Map(columns.flatMap((c, i) => c.map((id) => [id, i] as const))), items = columns.flat().map((id) => ({ id, w: 1, h: 1 }));
  return inLayers(items, forward(links, rank), rank, columns.length, () => 1, () => 1, search).layers.map((l) => l.filter((c) => !c.dummy).map((c) => c.id));
}
/** The links between two of the given layers, each the way the layers go. */
const forward = (links: Link[], rank: Map<string, number>): Link[] => links.filter((l) => rank.has(l.from) && rank.has(l.to) && rank.get(l.from) !== rank.get(l.to)).map((l) => (rank.get(l.from)! > rank.get(l.to)! ? { ...l, from: l.to, to: l.from } : l));

/** Pieces whose column (whose row, when it goes `down`) is already known, each one in order and each piece beside what it is joined to; with bands, every band its own rows. */
export function inColumns(columns: Item[][], links: Link[], gap: number, bandOf?: (id: string) => number, down = false, search = false): { y: Map<string, number>; spans: number[] } {
  const rank = new Map(columns.flatMap((c, i) => c.map((x) => [x.id, i] as const))), items = columns.flat(), of = (id: string) => bandOf?.(id) ?? 0;
  const y = new Map<string, number>(), spans: number[] = [];
  for (let b = 0; b <= Math.max(0, ...items.map((i) => of(i.id))); b++) {
    const mine = items.filter((i) => of(i.id) === b), { layers, edges } = inLayers(mine, forward(links.filter((l) => of(l.from) === b && of(l.to) === b), rank), rank, columns.length, (i) => (down ? i.w : i.h), (i) => (down ? i.h : i.w), search);
    across(layers, edges, gap);
    const cells = layers.flat().filter((c) => !c.dummy), low = Math.min(...cells.map((c) => c.pos - c.w / 2));
    for (const c of cells) y.set(c.id, Math.round(c.pos - c.w / 2 - low));
    spans.push(cells.length ? Math.round(Math.max(...cells.map((c) => c.pos + c.w / 2)) - low) : 0);
  }
  return { y, spans };
}
