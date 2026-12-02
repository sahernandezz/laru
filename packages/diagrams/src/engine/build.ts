/** A diagram's model as a scene: each piece with its silhouette, its words and its size, laid out and wired. */
import { SKINS, type DiagramKind, type SkinRole } from '../kinds.ts';
import { isGroupShape, type DiagramModel, type DiagramNode } from '../model.ts';
import { iconOf, type Provider } from './icons.ts';
import { arrange, type Item, type Link } from './layout.ts';
import { wired } from './route.ts';
import type { Box, Form, GroupStyle, Point, Scene, SceneEdge, SceneGroup, SceneNode, Tone } from './scene.ts';
import { textWidth, wrap } from './text.ts';

export interface BuildOptions {
  /** turns the drawing, whatever it was written in */
  dir?: 'TB' | 'LR';
  /** laid out for the isometric view: every piece takes a square of the ground */
  iso?: boolean;
  /** whether a technology's logo will be drawn for a name: the piece keeps room for it */
  logo?: (name: string) => boolean;
}

/* ------------------------------------------------------------------ what a piece looks like */

const FORM: Record<SkinRole['form'], Form> = {
  rect: 'card', rounded: 'card', stadium: 'pill', cylinder: 'cylinder', queue: 'pipe', person: 'person', boundary: 'card', class: 'table', terminal: 'dot', entity: 'table',
  diamond: 'diamond', hexagon: 'hexagon', node: 'host', chevron: 'chevron', pipe: 'pipe', document: 'document',
};
/** An address out there: smtp.gmail.com. */
const DOMAIN = /^[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|dev|app|cloud)$/i;
/** A glyph by what a piece says it is made of. */
const MADE_OF: Array<[RegExp, string]> = [
  [/kafka|kinesis|event ?hub|stream/i, 'stream'], [/rabbit|sqs|queue|cola|broker|mq\b/i, 'queue'], [/redis|memcached|cache|caché/i, 'cache'], [/mongo|document|firestore|couch/i, 'documentdb'], [/elastic|opensearch|solr|b[uú]squeda/i, 'search'],
  [/postgres|mysql|maria|oracle|sql ?server|database|base de datos|\bbd\b|\bdb\b|aurora|rds/i, 'database'], [/s3|minio|bucket|blob|object stor/i, 'bucket'], [/react|next|vue|angular|svelte|html|browser|navegador|\bweb\b|front/i, 'web'],
  [/android|ios|mobile|m[oó]vil|flutter|swift/i, 'mobile'], [/lambda|function|funci[oó]n/i, 'lambda'], [/kubernetes|k8s/i, 'kubernetes'], [/docker|container|contenedor/i, 'container'], [/nginx|gateway|proxy|traefik|envoy|balanc/i, 'gateway'],
  [/smtp|mail|correo|email/i, 'mail'], [DOMAIN, 'internet'], [/jenkins|pipeline|github actions|gitlab|ci\b/i, 'pipeline'], [/auth|oauth|keycloak|identity|login|cognito/i, 'identity'], [/cdn|cloudfront/i, 'cdn'], [/dns/i, 'dns'], [/vault|secret/i, 'vault'],
  [/grafana|prometheus|monitor|datadog/i, 'monitor'], [/internet/i, 'internet'], [/firewall|waf/i, 'firewall'], [/user|usuario|customer|cliente|person|visit(?:or|ante)|developer|desarrollador|operador\b|operator\b/i, 'user'], [/back-?end|servidor|server|spring|java|quarkus|node|express|nest|django|flask|fastapi|python|go\b|golang|\.net|rails|api|service|servicio/i, 'service'],
];
const guess = (...texts: Array<string | undefined>) => { const s = texts.filter(Boolean).join(' '); return MADE_OF.find(([re]) => re.test(s))?.[1]; };

interface Look { form: Form; tone: Tone; icon?: string; dashed?: boolean }
function lookOf(kind: DiagramKind, n: DiagramNode): Look {
  const role = SKINS[kind]?.roles.find((r) => r.shape === n.shape), tone: Tone = role?.tone ?? 'step';
  const svc = iconOf(n.icon);
  if (svc?.tile) return { form: 'service', tone: svc.round ? 'store' : 'runtime', icon: n.icon };
  if (n.icon === 'user') return { form: 'person', tone: 'actor', icon: 'user' };
  if (n.icon === 'internet') return { form: 'card', tone: 'external', icon: 'internet' };
  let form: Form = role ? FORM[role.form] : 'card';
  // on a network only a crossing that is guarded is a gate: who uses it, what runs in it and what is outside are themselves
  if (kind === 'network' && tone === 'gate') {
    const icon = guess(n.technology, n.name);
    if (icon === 'user') return { form: 'person', tone: 'actor', icon };
    if (icon === 'internet' || DOMAIN.test(n.name)) return { form: 'card', tone: 'external', icon, dashed: true };
    if (icon !== 'gateway' && icon !== 'firewall' && !/\b(?:balancer|bastion|vpn|dmz|ingress)\b/i.test(n.name)) return { form, tone: 'runtime', icon: icon ?? 'service' };
  }
  if (kind === 'state' && n.shape === 'state') form = 'pill';
  // what is not a store is never drawn as one, whatever its class has for a box with an icon
  if (form === 'cylinder' && /^pd:(application|process|module|service|domain|external)$/.test(n.icon ?? '')) return { form: 'card', tone: 'subject', icon: n.icon };
  const icon = n.icon && iconOf(n.icon) ? n.icon : n.icon ?? (kind === 'state' || kind === 'process' || kind === 'value-stream' || kind === 'lifecycle' || form === 'diamond' || form === 'dot' || form === 'table' ? undefined
    : form === 'person' ? 'user' : role?.icon ?? guess(n.technology, n.name) ?? DEFAULT_GLYPH[tone]);
  return { form, tone, icon, dashed: tone === 'external' };
}
const DEFAULT_GLYPH: Partial<Record<Tone, string>> = { subject: 'system', external: 'external', runtime: 'service', part: 'component', store: 'database', channel: 'queue', actor: 'user', gate: 'shield' };

/* ------------------------------------------------------------------ how much room it takes */

export const NAME = 14, SUB = 11.5, NOTE = 11.5;
const PAD = 14, TILE = 36;

/** A piece's lines and its size. */
export function sized(n: Omit<SceneNode, 'x' | 'y' | 'w' | 'h' | 'lines'>): SceneNode {
  const sub = n.sub?.trim() || undefined, note = n.note?.trim() || undefined;
  const make = (w: number, h: number, lines: string[], noteLines?: string[]): SceneNode => ({ ...n, sub, note, x: 0, y: 0, w: Math.round(w), h: Math.round(h), lines, ...(noteLines?.length ? { noteLines } : {}) });
  const words = (room: number, max = 3, size = NAME) => wrap(n.name, room, size, true, max);
  const wide = Math.max(textWidth(n.name, NAME, true), textWidth(sub ?? '', SUB), Math.min(textWidth(note ?? '', NOTE), 170));
  switch (n.form) {
    case 'dot': return make(n.name ? Math.max(34, textWidth(n.name, 11, true) + 10) : 34, n.name ? 54 : 34, n.name ? [n.name] : []);
    case 'diamond': { const lines = words(128, 4, 13); const w = Math.max(...lines.map((l) => textWidth(l, 13, true))); return make(Math.max(130, w * 1.55 + 46), Math.max(86, lines.length * 18 * 1.9 + 34), lines); }
    case 'pill': { const lines = words(190, 3); return make(Math.max(96, Math.max(...lines.map((l) => textWidth(l, NAME, true))) + 44 + (n.icon ? 28 : 0)), lines.length * 19 + (sub ? 16 : 0) + 24, lines); }
    case 'service': { const lines = wrap(n.name, 132, 13, true, 2), w = Math.max(112, ...lines.map((l) => textWidth(l, 13, true) + 12), Math.min(150, textWidth(sub ?? '', 11) + 12)); const wide = Math.round(Math.min(158, w)); return { ...make(wide, 56 + 12 + lines.length * 17 + (sub ? 16 : 0) + 8, lines), face: { x: wide / 2 - 33, y: 0, w: 66, h: 56 } }; }
    case 'person': { const lines = words(168, 2), noteLines = note ? wrap(note, 168, NOTE, false, 2) : [], p = make(Math.max(132, Math.min(200, Math.max(...lines.map((l) => textWidth(l, NAME, true)), ...noteLines.map((l) => textWidth(l, NOTE)), 0) + 34)), 40 + 14 + lines.length * 19 + (sub ? 16 : 0) + noteLines.length * 16 + 12, lines, noteLines); return { ...p, face: { x: 0, y: 22, w: p.w, h: p.h - 22 } }; }
    case 'table': {
      const rows = n.rows ?? [], w = Math.max(150, textWidth(n.name, NAME, true) + 40, ...rows.map((r) => textWidth(r.name, 12) + textWidth(r.right ?? '', 11) + (r.key ? 34 : 0) + 46));
      return make(Math.min(360, w), 36 + Math.max(1, rows.length) * 24 + 6, [n.name]);
    }
    case 'card': case 'cylinder': case 'pipe': case 'hexagon': case 'chevron': case 'document': case 'host': case 'bar': case 'actor': {
      const left = n.icon ? TILE + 12 : 0, side = n.form === 'chevron' ? (n.down ? 0 : 22) : n.form === 'hexagon' ? 16 : n.form === 'pipe' ? 16 : n.form === 'host' ? 4 : 0;
      const room = Math.min(210, Math.max(96, wide)), lines = words(room), noteLines = note ? wrap(note, Math.max(room, 130), NOTE, false, 3) : [];
      const text = Math.max(...lines.map((l) => textWidth(l, NAME, true)), textWidth(sub ?? '', SUB), ...noteLines.map((l) => textWidth(l, NOTE)), 72);
      const h = Math.max(n.icon ? TILE : 0, lines.length * 19 + (sub ? 17 : 0) + (noteLines.length ? noteLines.length * 16 + 4 : 0)) + PAD * 2;
      return make(text + left + PAD * 2 + side * 2, h + (n.form === 'cylinder' ? 16 : n.down ? 12 : 0), lines, noteLines);
    }
  }
}

/* ------------------------------------------------------------------ the ground a frame is */

const providerIn = (model: DiagramModel): Provider | undefined => { for (const n of model.nodes) { const p = iconOf(n.icon)?.provider; if (p && p !== 'k8s') return p; } return undefined; };
/** What ground a written frame is, by its name and by the cloud its pieces wear. */
export function styleOf(kind: DiagramKind, name: string, icon: string | undefined, provider: Provider | undefined): GroupStyle {
  if (icon && /^group:/.test(icon)) return icon.slice(6) as GroupStyle;
  if (kind === 'process' || kind === 'value-stream' || kind === 'packages') return 'lane';
  if (kind !== 'deployment' && kind !== 'network' && kind !== 'environment-map') return kind === 'roadmap' ? 'lane' : 'zone';
  const s = name.toLowerCase();
  if (/namespace|espacio de nombres/.test(s)) return 'k8s-namespace';
  if (/\bkubernetes\b|\bk8s\b|cl[uú]ster|\beks\b|\baks\b|\bgke\b/.test(s)) return provider === 'aws' ? 'aws-cluster' : provider === 'azure' ? 'azure-cluster' : provider === 'gcp' ? 'gcp-cluster' : 'k8s';
  if (/docker|compose|red puente|bridge/.test(s)) return 'docker';
  if (/host|servidor|server|m[aá]quina|\bvm\b|rack/.test(s)) return 'host';
  if (/vpc|vnet|virtual network|red virtual/.test(s)) return provider === 'azure' ? 'azure-vnet' : provider === 'gcp' ? 'gcp-vpc' : 'aws-vpc';
  if (/subnet|subred/.test(s)) return provider === 'azure' ? 'azure-subnet' : provider === 'gcp' ? 'gcp-subnet' : /p[uú]blic/.test(s) ? 'aws-public' : 'aws-private';
  if (/regi[oó]n/.test(s)) return provider === 'azure' ? 'azure' : provider === 'gcp' ? 'gcp' : 'aws-region';
  if (/resource group|grupo de recursos/.test(s)) return 'azure-group';
  if (/internet|usuarios|users/.test(s)) return 'frame';
  return kind === 'environment-map' ? 'site' : 'zone';
}

/* ------------------------------------------------------------------ the whole */

interface Padding { side: number; top: number; bottom: number }
const PADDING: Padding = { side: 22, top: 44, bottom: 22 }, GROUND_PADDING: Padding = { side: 34, top: 30, bottom: 62 };
const CARD_MARK: Record<string, string> = { '||': 'one', 'o|': 'zero-one', '|o': 'zero-one', '}o': 'zero-many', 'o{': 'zero-many', '}|': 'many', '|{': 'many' };

/** Lays the pieces of every frame out, innermost first, each frame then one piece of the one that holds it. */
export function place(nodes: SceneNode[], groups: SceneGroup[], links: Link[], dir: 'TB' | 'LR', o: { gap?: number; rank?: number; ratio?: number; pad?: Padding } = {}): { w: number; h: number } {
  const { pad = PADDING, ...spread } = o;
  const parent = new Map<string, string | undefined>([...nodes.map((n) => [n.id, n.parent] as const), ...groups.map((g) => [g.id, g.parent] as const)]);
  const chain = (id: string) => { const out: string[] = [id]; for (let p = parent.get(id); p && !out.includes(p); p = parent.get(p)) out.push(p); return out; };
  const inside = (id: string | undefined) => [...groups.filter((g) => g.parent === id), ...nodes.filter((n) => n.parent === id)];
  const local = new Map<string, { x: number; y: number }>();
  // a few pieces whose arrows all leave their frame stand in one line across the way they go: none has to pass another
  const tied = (id: string): boolean => { const ids = new Set(inside(id).map((k) => k.id)); return ids.size <= 4 && [...ids].every((k) => links.some((l) => (l.from === k) !== (l.to === k) && !(ids.has(l.from) && ids.has(l.to)))); };
  const lay = (id: string | undefined): { w: number; h: number } => {
    const kids = inside(id), items: Item[] = kids.map((k) => { if (!('style' in k)) return k; const r = lay(k.id), title = textWidth(k.name, 11.5, true) + (k.icon ? 34 : 14) + 34; k.w = Math.max(r.w + pad.side * 2, title); k.h = r.h + pad.top + pad.bottom; return k; });
    const here = new Set(kids.map((k) => k.id));
    // an arrow joins, at this level, the two pieces that hold its ends
    const lifted = links.flatMap((l): Link[] => { const a = chain(l.from).find((x) => here.has(x)), b = chain(l.to).find((x) => here.has(x)); return a && b && a !== b ? [{ from: a, to: b, room: l.room }] : []; });
    // what nothing joins inside a frame stacks across the way the arrows go
    const r = arrange(items, lifted, { dir, ...(id !== undefined ? { ratio: tied(id) ? (dir === 'LR' ? 0.01 : 100) : dir === 'LR' ? 0.7 : 2.4 } : {}), ...spread });
    for (const [k, p] of r.at) local.set(k, p);
    return r;
  };
  const size = lay(undefined);
  const abs = (id: string | undefined, x: number, y: number) => {
    for (const k of inside(id)) {
      const p = local.get(k.id) ?? { x: 0, y: 0 };
      k.x = Math.round(x + p.x); k.y = Math.round(y + p.y);
      if ('style' in k) { const r = extent(inside(k.id), local); abs(k.id, k.x + (k.w - r.w) / 2, k.y + pad.top); }
    }
  };
  abs(undefined, 0, 0);
  return size;
}
const extent = (kids: Array<{ id: string; w: number }>, at: Map<string, Point>) => ({ w: kids.length ? Math.max(...kids.map((k) => (at.get(k.id)?.x ?? 0) + k.w)) : 0 });

export const LABEL = 11.5;
export const labelSize = (s: string, room = 190) => { const lines = wrap(s, room, LABEL, false, 3); return { lines, w: Math.max(...lines.map((l) => textWidth(l, LABEL))) + 16, h: lines.length * 15 + 7 }; };

/** The arrows of a placed scene, wired again: after a layout, or while a piece is dragged. The ones whose label found no place of its own. */
export function wire(scene: Scene, dir: 'TB' | 'LR'): Set<string> {
  const boxes = new Map<string, Box>(scene.nodes.map((n) => [n.id, n])), faces = new Map<string, Box>(scene.nodes.flatMap((n) => (n.face ? [[n.id, { x: n.x + n.face.x, y: n.y + n.face.y, w: n.face.w, h: n.face.h }] as const] : [])));
  // an arrow to a frame meets its edge
  for (const g of scene.groups) if (scene.edges.some((e) => e.from === g.id || e.to === g.id)) boxes.set(g.id, g);
  const wires = scene.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, ...(e.label ? { words: labelSize(e.label) } : {}) }));
  const r = wired(wires, boxes, { dir, faces, through: new Set(scene.groups.map((g) => g.id)), soft: scene.groups.map((g) => ({ x: g.x, y: g.y, w: Math.min(g.w, textWidth(g.name, 11.5, true) + 50), h: 34 })) }, scene.nodes);
  for (const e of scene.edges) { e.points = r.paths.get(e.id) ?? []; delete e.at; const at = r.at.get(e.id); if (at) e.at = at; }
  return r.crowded;
}
export function fit(scene: Scene, margin = 28): void {
  const xs: number[] = [], ys: number[] = [];
  const box = (b: Box) => { xs.push(b.x, b.x + b.w); ys.push(b.y, b.y + b.h); };
  scene.nodes.forEach(box); scene.groups.forEach(box);
  for (const e of scene.edges) { e.points.forEach((p) => { xs.push(p.x); ys.push(p.y); }); if (e.label && e.at) { const s = labelSize(e.label); box({ x: e.at.x - s.w / 2, y: e.at.y - s.h / 2, w: s.w, h: s.h }); } }
  if (!xs.length) { scene.w = 320; scene.h = 120; return; }
  const dx = margin - Math.min(...xs), dy = margin - Math.min(...ys);
  for (const b of [...scene.nodes, ...scene.groups]) { b.x += dx; b.y += dy; }
  for (const e of scene.edges) { e.points = e.points.map((p) => ({ x: p.x + dx, y: p.y + dy })); if (e.at) e.at = { x: e.at.x + dx, y: e.at.y + dy }; }
  scene.w = Math.round(Math.max(...xs) + dx + margin); scene.h = Math.round(Math.max(...ys) + dy + margin);
}

/** An attribute of an entity or a member of a class: its name, its type and its key. */
function rowOf(kind: DiagramKind, text: string): { name: string; right?: string; key?: 'PK' | 'FK' | 'UK' } {
  if (kind === 'c4-code') return { name: text };
  const m = /^(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(text.trim());
  if (!m) return { name: text };
  const key = /\b(PK|FK|UK)\b/.exec(m[3] ?? '')?.[1] as 'PK' | 'FK' | 'UK' | undefined;
  return { name: m[2], right: m[1], ...(key ? { key } : {}) };
}

/** A model placed and wired: again with more room for the labels that found no place of their own, while that leaves fewer. */
export function sceneOf(model: DiagramModel, o: BuildOptions = {}): Scene {
  // from a corner a long strip is lost: the way that makes the squarest ground
  if (o.iso && !o.dir) { const [a, b] = (['LR', 'TB'] as const).map((dir) => sceneOf(model, { ...o, dir })), long = (s: Scene) => Math.abs(Math.log(s.w / s.h)); return long(a) <= long(b) ? a : b; }
  let best = placed(model, o, new Map(), 0), more = new Map<string, number>();
  for (let n = 0; n < 3 && best.crowded.size && !o.iso; n++) {
    more = new Map(more);
    for (const id of best.crowded) more.set(id, (more.get(id) ?? 0) + 34);
    const next = placed(model, o, more, n + 1);
    if (next.crowded.size < best.crowded.size) best = next;
  }
  return best.scene;
}

function placed(model: DiagramModel, o: BuildOptions, more: Map<string, number>, tries: number): { scene: Scene; crowded: Set<string> } {
  const dir = o.dir ?? (model.direction === 'LR' || model.direction === 'RL' ? 'LR' : 'TB');
  const provider = providerIn(model), known = new Set(model.nodes.map((n) => n.id));
  const groups: SceneGroup[] = model.nodes.filter((n) => isGroupShape(n.shape)).map((n) => {
    let depth = 0;
    for (let p = n.parent, seen = 0; p && seen < 20; seen++) { depth++; p = model.nodes.find((x) => x.id === p)?.parent; }
    const style = styleOf(model.kind, n.name, n.icon, provider);
    return { id: n.id, name: n.name, style, depth, x: 0, y: 0, w: 0, h: 0, ...(n.parent && known.has(n.parent) ? { parent: n.parent } : {}), ...(n.ref ? { ref: n.ref } : {}), ...(n.facts ? { facts: n.facts } : {}), ...(GROUP_ICON[style] ? { icon: GROUP_ICON[style] } : {}) };
  });
  const frames = new Set(groups.map((g) => g.id));
  const nodes = model.nodes.filter((n) => !frames.has(n.id)).map((n) => {
    const look = lookOf(model.kind, n), tech = n.technology && o.logo?.(n.technology) ? n.technology : undefined;
    return sized({
      id: n.id, form: look.form, tone: look.tone, name: n.name, ...(n.technology ? { sub: n.technology } : {}), ...(n.description ? { note: n.description } : {}),
      ...(tech && look.form !== 'service' ? { icon: tech } : look.icon ? { icon: look.icon } : {}), ...(tech && iconOf(look.icon)?.provider === 'onprem' ? { logo: tech } : {}), ...(n.facts ? { facts: n.facts } : {}), ...(n.badge ? { badge: n.badge } : {}), ...(look.dashed ? { dashed: true } : {}), ...(look.form === 'chevron' && dir === 'TB' ? { down: true } : {}), ...(n.emphasis ? { emphasis: true } : {}),
      ...(n.attributes ? { rows: n.attributes.map((a) => rowOf(model.kind, a)) } : {}), ...(n.ref ? { ref: n.ref } : {}), ...(n.parent && frames.has(n.parent) ? { parent: n.parent } : {}),
    });
  });
  if (o.iso) for (const n of nodes) { n.w = n.h = 104; n.face = { x: 14, y: 14, w: 76, h: 76 }; }
  const ends = new Set([...nodes.map((n) => n.id), ...frames]);
  const edges: SceneEdge[] = model.edges.filter((e) => ends.has(e.from) && ends.has(e.to)).map((e) => ({
    id: e.id, from: e.from, to: e.to, points: [], head: model.kind === 'data-model' ? 'none' : 'arrow', ...(e.dashed ? { dashed: true } : {}),
    ...(e.label || e.technology ? { label: [e.label, e.technology && `[${e.technology}]`].filter(Boolean).join(' ') } : {}),
    ...(e.fromCard ? { fromCard: CARD_MARK[e.fromCard] ?? e.fromCard } : {}), ...(e.toCard ? { toCard: CARD_MARK[e.toCard] ?? e.toCard } : {}),
  }));
  const scene: Scene = { kind: model.kind, title: model.title, w: 0, h: 0, groups, nodes, edges };
  // the more arrows leave or arrive at a piece, the more room they need to part and to say what they are
  const many = (e: SceneEdge) => Math.max(edges.filter((x) => x.from === e.from).length, edges.filter((x) => x.to === e.to).length) - 1;
  const links: Link[] = edges.map((e) => {
    const s = e.label ? labelSize(e.label) : undefined, n = Math.min(3, many(e));
    return { from: e.from, to: e.to, room: (o.iso ? 92 : s ? (dir === 'LR' ? s.w + 46 : s.h * (1 + Math.min(1, n)) + 56) : 70) + n * 12 + (more.get(e.id) ?? 0) };
  });
  const r = place(nodes, groups, links, dir, o.iso ? { gap: 56, rank: 92, pad: GROUND_PADDING } : { gap: (model.kind === 'data-model' ? 56 : 34) + tries * (dir === 'TB' ? 30 : 12), rank: model.kind === 'data-model' ? 84 : dir === 'LR' ? 78 : 70 });
  scene.w = r.w; scene.h = r.h;
  if (model.direction === 'RL' || model.direction === 'BT') for (const b of [...nodes, ...groups]) { if (dir === 'LR') b.x = scene.w - b.x - b.w; else b.y = scene.h - b.y - b.h; }
  const crowded = wire(scene, dir);
  fit(scene);
  return { scene, crowded };
}

const GROUP_ICON: Partial<Record<GroupStyle, string>> = {
  'aws-region': 'region', 'aws-vpc': 'vpc', 'aws-public': 'publicnet', 'aws-private': 'privatenet', 'aws-cluster': 'containers', aws: 'cloud', azure: 'region', 'azure-group': 'layers', 'azure-vnet': 'vpc', 'azure-subnet': 'subnet', 'azure-cluster': 'kubernetes',
  gcp: 'region', 'gcp-project': 'layers', 'gcp-vpc': 'vpc', 'gcp-subnet': 'subnet', 'gcp-cluster': 'kubernetes', k8s: 'kubernetes', 'k8s-namespace': 'layers', host: 'host', docker: 'docker', site: 'building',
};
