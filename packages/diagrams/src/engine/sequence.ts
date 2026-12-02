/** A sequence as a scene: who speaks in a row, each message one step further down, and the blocks that hold them. */
import type { SequenceModel } from '../model.ts';
import { LABEL, labelSize, sized, type BuildOptions } from './build.ts';
import type { Mark, Scene, SceneEdge, SceneNode } from './scene.ts';
import { textWidth, wrap } from './text.ts';

const WHO: Array<[RegExp, string, SceneNode['tone']]> = [
  [/kafka|rabbit|queue|cola|broker|event|topic|bus/i, 'queue', 'channel'], [/redis|cache|caché/i, 'cache', 'store'], [/db|database|base de datos|postgres|mysql|mongo|store|repositor/i, 'database', 'store'],
  [/web|front|browser|navegador|ui\b|app\b|portal/i, 'web', 'part'], [/gateway|proxy|nginx|api/i, 'gateway', 'runtime'], [/auth|identity|login|keycloak/i, 'identity', 'gate'], [/mail|correo|smtp|notif/i, 'mail', 'external'],
];
const START = 76, SELF = 46;

export function sequenceScene(model: SequenceModel, o: BuildOptions = {}): Scene {
  const heads: SceneNode[] = model.participants.map((p) => {
    const w = WHO.find(([re]) => re.test(`${p.id} ${p.label}`)), icon = p.actor ? 'user' : o.logo?.(p.label) ? p.label : w?.[1] ?? 'service';
    const n = sized({ id: p.id, form: 'actor', tone: p.actor ? 'actor' : w?.[2] ?? 'runtime', name: p.label || p.id, icon });
    const lines = wrap(n.name, 150, 14, true, 2);
    return { ...n, lines, w: Math.max(...lines.map((l) => textWidth(l, 14, true))) + 66, h: 26 + lines.length * 19 };
  });
  const at = new Map(heads.map((h, i) => [h.id, i])), top = Math.max(0, ...heads.map((h) => h.h));
  const blocks = model.rows.filter((r) => r.kind === 'block');
  // how far apart two neighbours stand: their own heads, and the widest thing said between them
  const gap = heads.slice(1).map((h, i) => (heads[i].w + h.w) / 2 + 34);
  const ask = (a: number, b: number, w: number) => { const [lo, hi] = a < b ? [a, b] : [b, a], have = gap.slice(lo, hi).reduce((s, x) => s + x, 0); if (have < w) for (let k = lo; k < hi; k++) gap[k] += (w - have) / (hi - lo); };
  const rowsIn = model.rows.filter((r) => r.kind === 'message');
  for (const r of rowsIn) { const a = at.get(r.from), b = at.get(r.to); if (a === undefined || b === undefined) continue; const w = r.text ? labelSize(r.text).w + 56 : 80; if (a === b) { if (a < gap.length) gap[a] = Math.max(gap[a], w + SELF + 10); } else ask(a, b, w); }
  let x = 0;
  heads.forEach((h, i) => { if (i) x += gap[i - 1]; else x = h.w / 2; h.x = Math.round(x - h.w / 2); h.y = Math.round(top - h.h); });
  const mid = (id: string) => { const h = heads[at.get(id)!]; return h.x + h.w / 2; };

  const edges: SceneEdge[] = [], under: Mark[] = [], over: Mark[] = [], order: string[] = [];
  let y = top + 34, n = 0;
  const open: Array<{ keyword: string; text: string; y: number; lo: number; hi: number; parts: Array<{ y: number; text: string }> }> = [];
  const boxes: Array<(typeof open)[number] & { end: number; depth: number }> = [];
  // who is busy: from the call until its answer
  const busy = new Map<string, number[]>(), acts: Array<{ id: string; from: number; to: number; level: number }> = [];
  const half = (id: string) => (busy.get(id)?.length ? 5 : 0);
  const touch = (...xs: number[]) => { for (const b of open) { b.lo = Math.min(b.lo, ...xs); b.hi = Math.max(b.hi, ...xs); } };
  for (const r of model.rows) {
    if (r.kind === 'message') {
      if (!at.has(r.from) || !at.has(r.to)) continue;
      const s = r.text ? labelSize(r.text) : undefined, id = `m${n++}`, answer = r.arrow.startsWith('--'), lost = r.arrow.includes('x'), open2 = r.arrow.endsWith(')');
      y += (s?.h ?? 8) + 18;
      const a = mid(r.from), b = mid(r.to);
      if (!answer && r.from !== r.to) (busy.get(r.to) ?? busy.set(r.to, []).get(r.to)!).push(y);
      const right = b > a, p = a + (right ? half(r.from) : -half(r.from)), q = b - (right ? half(r.to) : -half(r.to));
      const points = r.from === r.to ? [{ x: a + 5, y }, { x: a + SELF, y }, { x: a + SELF, y: y + 22 }, { x: a + 6, y: y + 22 }] : [{ x: p, y }, { x: q, y }];
      edges.push({ id, from: r.from, to: r.to, points, dashed: answer, head: lost || open2 ? 'open' : 'arrow', ...(r.text ? { label: r.text, at: r.from === r.to ? { x: a + SELF + 12 + (s!.w) / 2, y: y + 11 } : { x: (a + b) / 2, y: y - (s!.h) / 2 - 5 } } : {}) });
      order.push(id);
      if (model.autonumber || rowsIn.length > 1) over.push({ cls: 'step', box: { x: (r.from === r.to ? a : p) - 9, y: y - 9, w: 18, h: 18, r: 9 } }, { cls: 'stepn', text: String(n), at: { x: r.from === r.to ? a : p, y: y + 3.500 }, anchor: 'middle' });
      touch(a - 30, r.from === r.to ? a + SELF + 16 + (s?.w ?? 0) : b, b + 30, a + 30, b - 30);
      if (r.from === r.to) y += 24;
      if (answer && r.from !== r.to) { const since = busy.get(r.from)?.pop(); if (since !== undefined) acts.push({ id: r.from, from: since, to: y, level: busy.get(r.from)!.length }); }
    } else if (r.kind === 'note') {
      const who = r.who.split(',').map((w) => w.trim().replace(/^"|"$/g, '')).filter((w) => at.has(w)), xs = who.map(mid);
      if (!xs.length) continue;
      const lines = wrap(r.text, Math.max(150, Math.max(...xs) - Math.min(...xs) + 40), LABEL, false, 4), w = Math.max(90, ...lines.map((l) => textWidth(l, LABEL))) + 26, h = lines.length * 15 + 14;
      y += 16;
      const c = r.placement === 'over' ? (Math.min(...xs) + Math.max(...xs)) / 2 : r.placement === 'left of' ? xs[0] - w / 2 - 14 : xs[0] + w / 2 + 14;
      over.push({ cls: 'note', box: { x: c - w / 2, y, w, h, r: 7 } }, ...lines.map((l, i): Mark => ({ cls: 'strong', text: l, at: { x: c, y: y + 18 + i * 15 }, anchor: 'middle' })));
      touch(c - w / 2 - 10, c + w / 2 + 10);
      y += h;
    } else if (r.kind === 'block') {
      if (r.keyword === 'end') { const b = open.pop(); if (b) { y += 20; boxes.push({ ...b, end: y, depth: open.length }); touch(b.lo - 14, b.hi + 14); y += 4; } }
      else if (['else', 'and', 'option'].includes(r.keyword)) { const b = open.at(-1); if (b) { y += 22; b.parts.push({ y, text: r.text || r.keyword }); y += 14; } }
      else { y += 20; open.push({ keyword: r.keyword, text: r.text, y, lo: Infinity, hi: -Infinity, parts: [] }); y += 24; }
    }
  }
  // a block left open reaches the end
  while (open.length) { const b = open.pop()!; y += 20; boxes.push({ ...b, end: y, depth: open.length }); }
  y += 30;
  for (const [id, since] of busy) for (const [i, f] of since.entries()) acts.push({ id, from: f, to: y - 16, level: i });
  for (const b of boxes.sort((p, q) => p.depth - q.depth)) {
    const lo = Number.isFinite(b.lo) ? b.lo : 0, hi = Number.isFinite(b.hi) ? Math.max(b.hi, lo + textWidth(b.text, LABEL) + 90) : 120, tw = textWidth(b.keyword, 11, true) + 22;
    under.push({ cls: 'block', box: { x: lo, y: b.y, w: hi - lo, h: b.end - b.y, r: 10 } }, { cls: 'tab', d: `M${lo} ${b.y + 10}q0 -10 10 -10H${lo + tw}v12l-9 9H${lo}Z` }, { cls: 'strong', text: b.keyword, at: { x: lo + 10, y: b.y + 15 } });
    if (b.text) over.push({ cls: 'strong', text: `[${b.text}]`, at: { x: lo + tw + 10, y: b.y + 15 } });
    for (const p of b.parts) { under.push({ cls: 'part', d: `M${lo} ${p.y}H${hi}` }); over.push({ cls: 'strong', text: `[${p.text}]`, at: { x: lo + 12, y: p.y + 16 } }); }
  }
  const life: Mark[] = heads.map((h) => ({ cls: 'life', d: `M${h.x + h.w / 2} ${top}V${y}` }));
  const doing: Mark[] = acts.map((a) => ({ cls: 'act', box: { x: mid(a.id) - 5 + a.level * 4, y: a.from, w: 10, h: Math.max(14, a.to - a.from), r: 3 } }));
  const scene: Scene = { kind: 'sequence', title: model.title, w: 0, h: 0, groups: [], nodes: heads, edges, under: [...under, ...life, ...doing], over, order };
  // everything inside the sheet, the marks too
  const xs = [...heads.flatMap((h) => [h.x, h.x + h.w]), ...edges.flatMap((e) => [...e.points.map((p) => p.x), ...(e.at && e.label ? [e.at.x - labelSize(e.label).w / 2, e.at.x + labelSize(e.label).w / 2] : [])]), ...[...under, ...over].flatMap((m) => (m.box ? [m.box.x, m.box.x + m.box.w] : []))];
  const dx = 28 - Math.min(0, ...xs);
  for (const h of heads) { h.x += dx; h.y += 28; }
  for (const e of edges) { e.points = e.points.map((p) => ({ x: p.x + dx, y: p.y + 28 })); if (e.at) e.at = { x: e.at.x + dx, y: e.at.y + 28 }; }
  scene.under = scene.under!.map((m) => moved(m, dx, 28)); scene.over = over.map((m) => moved(m, dx, 28));
  scene.w = Math.round(Math.max(START, ...xs) + dx + 28); scene.h = Math.round(y + 28 + (blocks.length ? 10 : 4));
  return scene;
}
export const moved = (m: Mark, dx: number, dy: number): Mark => ({ ...m, ...(m.box ? { box: { ...m.box, x: m.box.x + dx, y: m.box.y + dy } } : {}), ...(m.at ? { at: { x: m.at.x + dx, y: m.at.y + dy } } : {}), ...(m.d ? { d: m.d.replace(/([MLVH])\s*(-?[\d.]+)(?:\s+(-?[\d.]+))?/g, (_all, c: string, a: string, b?: string) => (c === 'V' ? `V${Number(a) + dy}` : c === 'H' ? `H${Number(a) + dx}` : `${c}${Number(a) + dx} ${Number(b) + dy}`)) } : {}) });
