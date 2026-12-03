/**
 * A board: pieces whose column is already known (who is called by nobody, what they call, what they keep), each column
 * ordered to cross the fewest arrows and, when the pieces belong to several applications, a band for each. The same
 * placing, routing and labels as every diagram; a board with a label that finds no place of its own is laid out again
 * with more room where it goes.
 */
import { labelSize } from './build.ts';
import { inColumns, type Item } from './layout.ts';
import { pathOf, wired } from './route.ts';
import type { Box, Point } from './scene.ts';

export interface BoardLink { id: string; from: string; to: string; label?: string }
export interface BoardOptions {
  /** down: each column is a row, under the one that calls it; a board in bands always goes across */
  dir?: 'LR' | 'TB';
  /** the least room between two columns, and between two pieces of one */
  gap: number;
  row: number;
  /** room before the first column, above the first row and around the whole */
  left: number;
  top: number;
  edge: number;
  /** how wide a label may be before it breaks into lines */
  words?: number;
  /** the band of each piece, in order; none: no bands */
  bandOf?: (id: string) => number;
  band?: { head: number; foot: number; gap: number };
  /** what nothing may be written on: the columns' titles */
  kept?: (x: number[]) => Box[];
  /** each column's order looked for from several starts, not only from the one given */
  search?: boolean;
}
export interface Board {
  at: Map<string, Point>;
  /** where each column starts: from the left, or from the top when it goes down */
  x: number[];
  bands: Array<{ n: number; y: number; h: number }>;
  edges: Map<string, { points: Point[]; d: string; label?: Box & { lines: string[] } }>;
  w: number;
  h: number;
  /** the labels that found no place of their own, after all */
  crowded: string[];
}

const LANE = 11, STUBS = 44;

export function board(columns: Item[][], links: BoardLink[], o: BoardOptions): Board {
  const rank = new Map(columns.flatMap((c, i) => c.map((x) => [x.id, i] as const)));
  const shown = links.filter((l) => rank.has(l.from) && rank.has(l.to) && l.from !== l.to), words = new Map(shown.filter((l) => l.label).map((l) => [l.id, labelSize(l.label!, o.words)]));
  const down = o.dir === 'TB' && !o.bandOf;
  // a gap is as wide as the lanes that turn in it and the widest label of the arrows that end after it (going down, they part sideways: few turn)
  const gapOf = (l: BoardLink) => { const a = rank.get(l.from)!, b = rank.get(l.to)!; return a === b ? a : Math.max(a, b) - 1; };
  const gaps = columns.map((_, i) => { const mine = shown.filter((l) => gapOf(l) === i); return Math.max(o.gap, mine.length ? STUBS + (down ? Math.max(0, mine.length - 3) * 8 : Math.ceil(mine.length / 2) * LANE) + Math.max(0, ...mine.map((l) => words.get(l.id)?.[down ? 'h' : 'w'] ?? 0)) : 0); });
  let row = o.row, best: Board | undefined;
  // a large board is not laid out over and over: it costs seconds
  for (let n = 0; n < (links.length > 60 ? 2 : 5); n++) {
    const b = laid(columns, shown, words, gaps, row, o, down);
    if (!best || b.crowded.length < best.crowded.length) best = b;
    if (!b.crowded.length) break;
    for (const id of b.crowded) { const l = shown.find((x) => x.id === id)!; gaps[gapOf(l)] += down ? 14 : n ? 24 : 40; }
    // two labels one over the other in a gap need rows further apart, not a wider gap
    if (down) row += 22; else if (n % 2) row += 8;
  }
  return best!;
}

function laid(columns: Item[][], links: BoardLink[], words: Map<string, ReturnType<typeof labelSize>>, gaps: number[], row: number, o: BoardOptions, down: boolean): Board {
  const x: number[] = [];
  let at = down ? o.top : o.left;
  columns.forEach((c, i) => { x.push(at); at += Math.max(0, ...c.map((k) => (down ? k.h : k.w))) + gaps[i]; });
  const { y, spans } = inColumns(columns, links, row, o.bandOf, down, o.search), top: number[] = [], bands: Board['bands'] = [], pad = o.bandOf && o.band ? o.band : { head: 0, foot: 0, gap: 0 };
  let y0 = o.top;
  spans.forEach((h, n) => { top.push(y0 + pad.head); if (!h) return; if (o.bandOf) bands.push({ n, y: y0, h: pad.head + h + pad.foot }); y0 += pad.head + h + pad.foot + pad.gap; });
  const boxes = new Map<string, Box>(columns.flatMap((c, i) => c.map((k) => [k.id, down ? { x: o.left + y.get(k.id)!, y: x[i], w: k.w, h: k.h } : { x: x[i], y: top[o.bandOf?.(k.id) ?? 0] + y.get(k.id)!, w: k.w, h: k.h }] as const)));
  const kept = o.kept?.(x) ?? [];
  const r = wired(links.map((l) => ({ id: l.id, from: l.from, to: l.to, ...(words.has(l.id) ? { words: words.get(l.id)! } : {}) })), boxes, { dir: down ? 'TB' : 'LR', column: true, lanes: 12, soft: kept }, [...boxes.values(), ...kept]);
  const edges: Board['edges'] = new Map(links.map((l) => {
    const points = r.paths.get(l.id) ?? [], p = r.at.get(l.id), s = words.get(l.id);
    return [l.id, { points, d: pathOf(points), ...(p && s ? { label: { x: p.x - s.w / 2, y: p.y - s.h / 2, w: s.w, h: s.h, lines: s.lines } } : {}) }] as const;
  }));
  const right = Math.max(...[...boxes.values()].map((b) => b.x + b.w), ...[...edges.values()].flatMap((e) => [...e.points.map((p) => p.x), e.label ? e.label.x + e.label.w : 0]));
  const low = Math.max(...[...boxes.values()].map((b) => b.y + b.h), ...bands.map((b) => b.y + b.h), ...[...edges.values()].flatMap((e) => [...e.points.map((p) => p.y), e.label ? e.label.y + e.label.h : 0]));
  return { at: new Map([...boxes].map(([id, b]) => [id, { x: b.x, y: b.y }])), x, bands, edges, w: Math.round(right + o.edge), h: Math.round(low + o.edge), crowded: [...r.crowded] };
}
