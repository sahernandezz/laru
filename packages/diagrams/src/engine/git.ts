/** The branches and releases of a repository (`gitGraph`) as a scene: each branch a lane, each commit a dot on it. */
import { bodyOf } from './source.ts';
import { textWidth, wrap } from './text.ts';
import type { Scene, SceneEdge, SceneNode, Tone } from './scene.ts';

const TONES: Tone[] = ['subject', 'part', 'actor', 'channel', 'gate', 'runtime', 'zone'];
const LANE = 96;

/** A commit's label: its hash cut to seven, its message after it, as much as fits. */
const label = (id: string) => id.replace(/^([0-9a-f]{7})[0-9a-f]+\b/, '$1');

export function gitScene(code: string): Scene {
  // the trunk is main unless the text names it, as Mermaid reads it: `mainBranchName` in its init or its front matter
  const trunk = /mainBranchName['"]?\s*:\s*['"]?([\w./-]+)/.exec(code)?.[1] ?? 'main', { title, lines } = bodyOf(code);
  const lanes = [trunk], nodes: SceneNode[] = [], edges: SceneEdge[] = [], tip = new Map<string, string>(), tone = (b: string) => TONES[Math.max(0, lanes.indexOf(b)) % TONES.length];
  let branch = trunk, x = 0, n = 0;
  const join = (from: string, to: string) => edges.push({ id: `e${edges.length + 1}`, from, to, points: [], head: 'none' });
  const commit = (name: string, tag: string | undefined, type: string | undefined, extra?: string) => {
    const id = `c${n++}`, words = wrap(label(name), 118, 11, true, 3), w = Math.max(40, ...words.map((l) => textWidth(l, 11, true) + 10)), prev = nodes.at(-1);
    x += prev ? Math.max(78, (w + prev.w) / 2 + 14) : 0;
    nodes.push({ id, form: 'dot', tone: type === 'REVERSE' ? 'gate' : tone(branch), name: name || id, lines: words, x: x - w / 2, y: lanes.indexOf(branch) * LANE, w, h: 34 + Math.max(1, words.length) * 14, emphasis: type === 'HIGHLIGHT', ...(tag ? { badge: { text: tag, tone: 'ok' } } : {}), facts: [['branch', branch], ...(extra ? [['merges', extra] as [string, string]] : []), ...(tag ? [['tag', tag] as [string, string]] : [])] });
    const last = tip.get(branch);
    if (last) join(last, id);
    tip.set(branch, id);
    return id;
  };
  for (const raw of lines) {
    const l = raw.trim(), q = (k: string) => new RegExp(`${k}:\\s*(?:"([^"]*)"|(\\S+))`).exec(l)?.slice(1).find((v) => v !== undefined);
    if (!l || /^gitGraph\b/.test(l) || l.startsWith('%%') || /^title\s/.test(l)) continue;
    const m = /^(branch|checkout|switch|merge)\s+(\S+)/.exec(l), b = m?.[2].replace(/^"|"$/g, '') ?? '';
    if (/^commit\b/.test(l)) commit(q('id') ?? '', q('tag'), q('type'));
    else if (m?.[1] === 'branch') { if (lanes.includes(b)) throw new Error(`gitGraph: branch ${b} is created twice`); lanes.push(b); const at = tip.get(branch); if (at) tip.set(b, at); branch = b; }
    else if (m && !lanes.includes(b)) throw new Error(`gitGraph: ${m[1] === 'merge' ? 'merge' : 'checkout'} of ${b}, a branch that does not exist${m[1] !== 'merge' && trunk === 'main' ? ` (the trunk is main; another one is named with %%{init: {"gitGraph": {"mainBranchName": "${b}"}}}%%)` : ''}`);
    else if (m?.[1] === 'merge') { const other = tip.get(b); if (!other) throw new Error(`gitGraph: ${b} has no commits to merge`); join(other, commit(q('id') ?? '', q('tag'), q('type'), b)); }
    else if (m) branch = b;
    else throw new Error(`gitGraph: «${l.split(/\s/)[0]}» is not read`);
  }
  if (!nodes.length) throw new Error('a repository with no commits draws nothing');
  // each branch's name at the start of its lane
  const head = Math.max(0, ...lanes.map((b) => textWidth(b, 14, true))) + 44;
  const names: SceneNode[] = lanes.map((b, i) => ({ id: `b-${b}`, form: 'pill', tone: tone(b), name: b, lines: [b], x: 0, y: i * LANE - 1, w: textWidth(b, 14, true) + 36, h: 36 }));
  const first = nodes[0];
  for (const c of nodes) c.x += head + Math.max(26, first.w / 2);
  const all = [...names, ...nodes], by = new Map(all.map((c) => [c.id, c])), center = (c: SceneNode) => ({ x: c.x + c.w / 2, y: c.y + 17 });
  for (const b of lanes) { const own = nodes.find((c) => c.y === lanes.indexOf(b) * LANE); if (own) edges.push({ id: `b-${b}`, from: `b-${b}`, to: own.id, points: [], head: 'none', dashed: true }); }
  for (const e of edges) {
    const a = by.get(e.from)!, b = by.get(e.to)!, p = a.form === 'pill' ? { x: a.x + a.w, y: a.y + 18 } : center(a), q = center(b);
    const s = Math.sign(q.y - p.y);
    // up or down to the other lane by a bend: a branch leaves at once, a merge arrives at the end
    e.points = !s ? [{ x: p.x + (a.form === 'pill' ? 0 : 14), y: p.y }, { x: q.x - 14, y: q.y }] : s > 0 ? [{ x: p.x, y: p.y + 14 }, { x: p.x, y: q.y }, { x: q.x - 14, y: q.y }] : [{ x: p.x + 14, y: p.y }, { x: q.x, y: p.y }, { x: q.x, y: q.y + 14 }];
  }
  const w = Math.max(...all.map((c) => c.x + c.w)), h = Math.max(...all.map((c) => c.y + c.h));
  for (const c of all) { c.x += 28; c.y += 34; }
  for (const e of edges) e.points = e.points.map((p) => ({ x: p.x + 28, y: p.y + 34 }));
  return { kind: 'versioning', title, w: Math.round(w + 56), h: Math.round(h + 56), groups: [], nodes: all, edges };
}
