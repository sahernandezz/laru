/**
 * What the viewer of diagrams works out from a scene, apart from the page: what lights with a piece, the order its
 * arrows are played in, what a piece's card says, and the frame that fits a drawing.
 */
import type { Logo, Scene } from '@laru/diagrams';
import { tr } from './i18n.ts';

/** Words that name no technology of their own. */
const VAGUE = new Set(['docker', 'web', 'service', 'infra', 'relational', 'queue', 'file', 'document', 'cache', 'http', 'java8', 'app', 'api']);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The logo of what a piece says it runs on: `PostgreSQL 16`, `Java 21, Quarkus` (the last thing named is the most its own). */
export function logoFinder(m: { LOGOS: Record<string, Logo>; ALIASES: Record<string, string> } | null): ((name: string) => Logo | undefined) | undefined {
  if (!m) return undefined;
  const memo = new Map<string, Logo | undefined>();
  return (name) => {
    if (memo.has(name)) return memo.get(name);
    const words = [name, ...name.split(/[\s,/·()]+/).reverse()].flatMap((w) => [norm(w), norm(w).replace(/\d+$/, '')]);
    const key = words.map((w) => (VAGUE.has(w) ? undefined : m.ALIASES[w])).find(Boolean), logo = key ? m.LOGOS[key] : undefined;
    memo.set(name, logo);
    return logo;
  };
}

/** What lights with a piece, a frame or an arrow: itself, the arrows that touch it and what is at their other end. */
export function related(scene: Scene, id: string): Set<string> {
  const out = new Set([id]), edge = scene.edges.find((e) => e.id === id);
  if (edge) return new Set([id, edge.from, edge.to]);
  if (scene.groups.some((g) => g.id === id)) {
    const parent = new Map([...scene.groups, ...scene.nodes].map((x) => [x.id, x.parent]));
    for (const x of [...scene.groups, ...scene.nodes]) for (let p = x.parent, k = 0; p && k < 30; p = parent.get(p), k++) if (p === id) out.add(x.id);
    for (const e of scene.edges) if (out.has(e.from) && out.has(e.to)) out.add(e.id);
    return out;
  }
  for (const e of scene.edges) if (e.from === id || e.to === id) { out.add(e.id); out.add(e.from); out.add(e.to); }
  return out;
}

/** The arrows in the order they are told: the scene's own, else from where nothing arrives, following them. */
export function playOrder(scene: { nodes: Array<{ id: string }>; edges: Array<{ id: string; from: string; to: string }>; order?: string[] }): string[] {
  if (scene.order?.length) return scene.order;
  const into = new Set(scene.edges.map((e) => e.to)), out: string[] = [], seen = new Set<string>();
  const queue = [...scene.nodes.filter((n) => !into.has(n.id)), ...scene.nodes].map((n) => n.id), done = new Set<string>();
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    if (done.has(id)) continue;
    done.add(id);
    const next: string[] = [];
    for (const e of scene.edges) if (e.from === id && !seen.has(e.id)) { seen.add(e.id); out.push(e.id); next.push(e.to); }
    queue.splice(i + 1, 0, ...next);
  }
  for (const e of scene.edges) if (!seen.has(e.id)) out.push(e.id);
  return out;
}

export interface Card { id: string; name: string; kind: 'node' | 'group' | 'edge'; sub?: string; note?: string; icon?: string; ref?: string; facts: Array<[string, string]>; into: Array<{ edge: string; id: string; name: string; label?: string }>; from: Array<{ edge: string; id: string; name: string; label?: string }>; holds: Array<{ id: string; name: string }> }
/** What the card of a piece, a frame or an arrow says. */
export function cardOf(scene: Scene, id: string): Card | undefined {
  const names = new Map([...scene.nodes, ...scene.groups].map((x) => [x.id, x.name])), name = (x: string) => names.get(x) ?? x;
  const e = scene.edges.find((x) => x.id === id);
  if (e) return { id, name: e.label ?? `${name(e.from)} → ${name(e.to)}`, kind: 'edge', facts: [], into: [{ edge: id, id: e.from, name: name(e.from) }], from: [{ edge: id, id: e.to, name: name(e.to) }], holds: [] };
  const n = scene.nodes.find((x) => x.id === id), g = n ? undefined : scene.groups.find((x) => x.id === id), x = n ?? g;
  if (!x) return undefined;
  return {
    id, name: x.name, kind: n ? 'node' : 'group', ...(n?.sub ? { sub: n.sub } : {}), ...(n?.note ? { note: n.note } : {}), ...(x.icon ? { icon: x.icon } : {}), ...(x.ref ? { ref: x.ref } : {}), facts: x.facts ?? [],
    into: scene.edges.filter((y) => y.to === id && y.from !== id).map((y) => ({ edge: y.id, id: y.from, name: name(y.from), ...(y.label ? { label: y.label } : {}) })),
    from: scene.edges.filter((y) => y.from === id).map((y) => ({ edge: y.id, id: y.to, name: name(y.to), ...(y.label ? { label: y.label } : {}) })),
    holds: g ? [...scene.groups, ...scene.nodes].filter((y) => y.parent === id).map((y) => ({ id: y.id, name: y.name })) : [],
  };
}

export interface View { s: number; x: number; y: number }
/** The scale the names of a drawing still read at. */
export const READABLE = 0.75;
/** Where a drawing opens: whole and in the middle, never cut. With a `floor`, one that would not read past it opens at it, from where it starts. */
export function fitted(w: number, h: number, frame: { width: number; height: number }, floor = 0): View {
  // never past its own size by itself: its text would outgrow the page's around it
  const whole = Math.min(frame.width / w, frame.height / h, 1), s = Math.max(whole, Math.min(floor, 1));
  return { s, x: w * s > frame.width ? 0 : (frame.width - w * s) / 2, y: h * s > frame.height ? 0 : (frame.height - h * s) / 2 };
}
/** The height a drawing asks of the page: its own at the width there is, up to `max`, or past it while it would not read. */
export const heightFor = (size: { w: number; h: number }, width: number, max: number): number => Math.round(Math.max(160, Math.min(size.h * Math.min(1, (width || size.w) / size.w), Math.max(max, size.h * READABLE))));
/** Which way round a drawing is shown: as it is written when it reads whole in its frame, else turned when that comes out larger. */
export function bestWay<T extends { w: number; h: number }>(own: T, turned: () => T, frame: { w: number; h: number }): T {
  const k = (x: T) => Math.min(frame.w / x.w, frame.h / x.h, 1);
  if (!frame.w || k(own) >= 0.65) return own;
  const other = turned();
  return k(other) > k(own) * 1.15 ? other : own;
}

/** The name of something known of a piece, in the reader's language; one Laru has no words for is shown as it is. */
export const factName = (k: string): string => ({
  branch: tr('Rama'), merges: tr('Fusiona'), tag: tr('Versión'), from: tr('Desde'), until: tr('Hasta'), type: tr('Recurso'), region: tr('Región'), size: tr('Tamaño'), cpu: tr('CPU'), memory: tr('Memoria'), replicas: tr('Réplicas'), file: tr('Fichero'), cidr: tr('Red'),
  engine: tr('Motor'), version: tr('Versión'), image: tr('Imagen'), ports: tr('Puertos'), namespace: tr('Espacio de nombres'), host: tr('Dirección'), zone: tr('Zona'), runtime: tr('Entorno de ejecución'), storage: tr('Almacenamiento'), public: tr('Pública'), encrypted: tr('Cifrado'), volume: tr('Volumen'), module: tr('Módulo'), kind: tr('Clase'), service: tr('Servicio'), account: tr('Cuenta'), count: tr('Cuántos'),
}[k] ?? k);
