/** The classes of a piece of code as a scene. */
import { bodyOf } from './source.ts';
import { fit, labelSize, place, sized, wire, type BuildOptions } from './build.ts';
import type { Scene, SceneEdge, SceneNode } from './scene.ts';

interface ClassBox { name: string; stereotype: string; members: string[] }
interface Relation { from: string; to: string; arrow: string; label: string; fromCard: string; toCard: string }

/** The classes and their relations a text says; a line it does not read is said, never drawn as if it were not there. */
export function classesOf(code: string): { title: string; classes: ClassBox[]; relations: Relation[]; dir?: 'TB' | 'LR' } {
  const { title, lines } = bodyOf(code), classes = new Map<string, ClassBox>(), relations: Relation[] = [];
  let open: ClassBox | undefined, dir: 'TB' | 'LR' | undefined;
  const box = (name: string) => classes.get(name) ?? classes.set(name, { name, stereotype: '', members: [] }).get(name)!;
  for (const [n, raw] of lines.entries()) {
    const l = raw.trim(), way = /^direction\s+(TB|BT|LR|RL)$/.exec(l)?.[1];
    if (!l || /^classDiagram(-v2)?$/.test(l) || l.startsWith('%%') || /^title\s/.test(l)) continue;
    if (way) { dir = way === 'LR' || way === 'RL' ? 'LR' : 'TB'; continue; }
    const kind = /^<<(.+)>>(?:\s+(\w+))?$/.exec(l);
    if (open) { if (l === '}') open = undefined; else if (kind) open.stereotype = kind[1]; else open.members.push(l); continue; }
    if (kind?.[2]) { box(kind[2]).stereotype = kind[1]; continue; }
    const c = /^class\s+(\w+)(?:~[^~]*~)?\s*(\{)?$/.exec(l);
    if (c) { const b = box(c[1]); if (c[2]) open = b; continue; }
    // `Order : +string id` is a member written outside the braces
    const m = /^(\w+)\s*:\s*(.+)$/.exec(l);
    if (m && !/(--|\.\.)/.test(l)) { box(m[1]).members.push(m[2].trim()); continue; }
    const r = /^(\w+)\s+(?:"([^"]*)"\s+)?([<|*o]*(?:--|\.\.)[>|*o]*)\s+(?:"([^"]*)"\s+)?(\w+)(?:\s*:\s*(.*))?$/.exec(l);
    if (r) { box(r[1]); box(r[5]); relations.push({ from: r[1], to: r[5], arrow: r[3], fromCard: r[2] ?? '', toCard: r[4] ?? '', label: r[6]?.trim() ?? '' }); continue; }
    throw new Error(`classDiagram line ${n + 1} not understood: ${l}`);
  }
  if (open) throw new Error(`classDiagram: the class ${open.name} is never closed with }`);
  if (!classes.size) throw new Error('a class diagram with no classes draws nothing');
  return { title, classes: [...classes.values()], relations, ...(dir ? { dir } : {}) };
}

/** How a relation is drawn by its arrow: a triangle faces the parent, a diamond the whole, an open head what it uses. */
function endsOf(arrow: string): Pick<SceneEdge, 'head' | 'tail' | 'dashed'> {
  const [a, b] = arrow.split(/--|\.\./), mark = (s = '') => (s.includes('|') ? 'triangle' : s.includes('*') ? 'diamond' : s.includes('o') ? 'hollow' : /[<>]/.test(s) ? 'open' : undefined);
  const tail = mark(a), head = mark(b);
  return { head: head ?? 'none', ...(tail && tail !== 'open' ? { tail } : {}), ...(arrow.includes('..') ? { dashed: true } : {}) };
}

export function classScene(code: string, o: BuildOptions = {}): Scene {
  const model = classesOf(code), dir = o.dir ?? model.dir ?? 'TB';
  const nodes: SceneNode[] = model.classes.map((c) => sized({
    id: c.name, form: 'table', tone: /interface/i.test(c.stereotype) ? 'zone' : /enum/i.test(c.stereotype) ? 'channel' : /service|controller/i.test(c.stereotype) ? 'runtime' : 'part', name: c.name, icon: /interface/i.test(c.stereotype) ? 'component' : 'code',
    rows: [...(c.stereotype ? [{ name: `«${c.stereotype}»` }] : []), ...c.members.map((m) => ({ name: m }))],
  }));
  const edges: SceneEdge[] = model.relations.map((r, i) => ({ id: `e${i + 1}`, from: r.from, to: r.to, points: [], ...endsOf(r.arrow), ...(r.label ? { label: r.label } : {}), ...(r.fromCard ? { fromCard: r.fromCard } : {}), ...(r.toCard ? { toCard: r.toCard } : {}) }));
  const scene: Scene = { kind: 'c4-code', title: model.title, w: 0, h: 0, groups: [], nodes, edges };
  place(nodes, [], edges.map((e) => ({ from: e.from, to: e.to, ...(e.label ? { room: labelSize(e.label).h + 52 } : {}) })), dir, { gap: 48, rank: 70 });
  wire(scene, dir);
  fit(scene);
  return scene;
}
