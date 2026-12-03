/**
 * The system map: which column each piece stands in — who is called by nobody first, then whom they call, and messaging,
 * data stores and externals last — and, when it holds several applications, its band. Where each one goes, how the edges
 * get there and where their labels sit is the diagram engine's (a board).
 */
import { board, ordering } from '@laru/diagrams';
import { causes, isConsume } from '@laru/trace/chain';
import type { Participant } from '@laru/trace/trace';
import type { Exchange, Fact, FlowInfo, Indexed, MapNode, Trace } from '../api.ts';
import { tr } from './i18n.ts';

export type EdgeKind = 'call' | 'event' | 'store';
export interface MapEdge { id: string; from: string; to: string; kind: EdgeKind; label: string; origin: Fact['origin']; facts: Fact[] }
export interface Placed { node: MapNode; x: number; y: number; col: number }
/**
 * An edge comes with its corners, its path and its label's box, when it has a label. `end`: the point where it meets its
 * target (its last stretch is horizontal); `nw` and `nh`: a node's size.
 */
export interface Layout<E extends MapEdge = MapEdge> {
  nodes: Placed[]; edges: Array<E & { d: string; points: Array<{ x: number; y: number }>; /** how wide its label may be before it breaks into lines */ words?: number; box?: { x: number; y: number; w: number; h: number }; end: [number, number] }>; width: number; height: number; columns: Array<{ x: number; y: number; title: string }>;
  nw: number; nh: number;
  /** a band per application, top to bottom, when the map holds more than one; none otherwise */
  bands: Array<{ y: number; h: number; title: string }>;
}

export const NODE_W = 216, NODE_H = 60;
const NODE_BOX = { w: NODE_W, h: NODE_H }, GAP = 120, EDGE = 24;
const ROW_GAP = 26, TOP = 44, BAND_HEAD = 26, BAND_GAP = 14, BELOW = 26;

const serviceOf = (g: Indexed, id: string): string | undefined => {
  const n = g.nodes.get(id);
  return n?.type === 'service' ? n.id : n?.type === 'endpoint' ? n.service : undefined;
};

/**
 * The node a map address shows: a table or a topic is shown by the store that contains it, an endpoint by its service,
 * and a piece the map now reads as another kind (svc:postgres-replica, a store since its image is postgres's) by its new id.
 */
export function homeOf(g: Indexed, id: string): string {
  const n = g.nodes.get(id);
  if (!n && /^(svc|ds|ext):/.test(id)) return ['svc', 'ds', 'ext'].map((p) => `${p}:${id.slice(id.indexOf(':') + 1)}`).find((x) => g.nodes.has(x)) ?? id;
  if (n?.type === 'endpoint') return n.service ?? id;
  return n?.type === 'table' || n?.type === 'topic' ? g.in(id).find((f) => f.p === 'contains')?.s ?? id : id;
}

/** The piece that documents a node: the one with its id, or one written under the id it had before the map read it as another kind (homeOf). */
export const pieceOn = <P extends { id: string }>(g: Indexed, pieces: P[] | undefined, id: string): P | undefined =>
  pieces?.find((p) => p.id === id) ?? pieces?.find((p) => !g.nodes.has(p.id) && homeOf(g, p.id) === id);

/** Facts folded into one edge per pair and kind: a gateway's forty forwards are one line. */
/** The note of a call read from a datasource's configuration (`spring.datasource.read.url`, a JDBC URL). */
const DATASOURCE = /datasource|jdbc/i;

export function edgesOf(g: Indexed): MapEdge[] {
  const by = new Map<string, MapEdge>();
  const add = (from: string | undefined, to: string | undefined, kind: EdgeKind, f: Fact, label: string) => {
    if (!from || !to || from === to) return;
    const id = `${kind}|${from}|${to}`;
    const e = by.get(id) ?? by.set(id, { id, from, to, kind, label: '', origin: 'derived', facts: [] }).get(id)!;
    e.facts.push(f);
    if (f.origin === 'extracted') e.origin = 'extracted';
    if (kind === 'event' && !e.label.split(', ').includes(label)) e.label = e.label ? `${e.label}, ${label}` : label;
  };
  for (const f of g.map.facts) {
    // A datasource's URL that names a service (a database replica run as a container) is SQL to a store, not HTTP.
    if (f.p === 'calls' && g.nodes.get(f.o)?.type === 'service' && DATASOURCE.test(f.note ?? '')) {
      add(serviceOf(g, f.s), f.o, 'store', f, '');
      continue;
    }
    // A call recorded `through` a gateway is the gateway's path told end to end: the drawing already shows both hops.
    if ((f.p === 'calls' || f.p === 'forwards-to') && !f.note?.startsWith('through ')) {
      const to = g.nodes.get(f.o);
      if (to && (to.type === 'service' || to.type === 'endpoint')) add(serviceOf(g, f.s), serviceOf(g, f.o), 'call', f, '');
    }
    // a call to a system outside (the mail server the code sends through) is drawn as what the service uses
    if ((f.p === 'uses' || (f.p === 'calls' && g.nodes.get(f.o)?.type === 'external')) && g.nodes.get(f.s)?.type === 'service') add(f.s, f.o, 'store', f, '');
  }
  for (const t of g.map.nodes.filter((n) => n.type === 'topic')) {
    const pubs = g.in(t.id).filter((f) => f.p === 'publishes'), subs = g.in(t.id).filter((f) => f.p === 'consumes');
    for (const p of pubs) for (const s of subs) add(p.s, s.s, 'event', s, t.name);
  }
  for (const e of by.values()) if (e.kind === 'call') { const n = new Set(e.facts.map((f) => f.o)).size; e.label = `${n} ${n === 1 ? 'endpoint' : 'endpoints'}`; }
  return [...by.values()];
}

export const ACTORS = tr('Actores'), NO_GROUP = tr('Sin grupo'), SHARED = tr('Compartido');
/**
 * The application each piece belongs to: its repo's group. One with no repo (an external) takes the group of whoever
 * uses it, or «Compartido» when several do. In order: the actors first, the groups as laru.yaml lists their repos,
 * «Sin grupo» and «Compartido» last.
 */
export function groupsOf(g: Indexed, edges: MapEdge[]): { of: Map<string, string>; order: string[] } {
  const byRepo = new Map(g.map.repos.map((r) => [r.name, r.group]));
  // A service's own `group` (laru.yaml) wins over its project's; its endpoints go with it.
  const own = (n: MapNode): string | undefined => (n.attrs?.group as string | undefined) ?? (n.service ? (g.nodes.get(n.service)?.attrs?.group as string | undefined) : undefined);
  const of = new Map<string, string>();
  for (const n of g.map.nodes) if (n.kind === 'actor') of.set(n.id, ACTORS); else if (own(n) || n.repo) of.set(n.id, own(n) ?? byRepo.get(n.repo!) ?? NO_GROUP);
  for (const n of g.map.nodes) {
    if (of.has(n.id)) continue;
    const users = new Set(edges.filter((e) => e.to === n.id || e.from === n.id).map((e) => of.get(e.to === n.id ? e.from : e.to)).filter((x) => x && x !== ACTORS && x !== NO_GROUP));
    of.set(n.id, users.size === 1 ? [...users][0]! : users.size ? SHARED : NO_GROUP);
  }
  return { of, order: [...new Set([ACTORS, ...namedGroups(g), NO_GROUP, SHARED])] };
}

/** The applications laru.yaml names: projects' `group`, then services' own. */
const namedGroups = (g: Indexed): string[] => [...new Set([...g.map.repos.map((r) => r.group), ...g.map.nodes.map((n) => n.attrs?.group as string | undefined)].filter((x): x is string => Boolean(x)))];

/** Each piece's application when the workspace names more than one (`group` in laru.yaml); undefined otherwise. */
export function appsOf(g: Indexed): Map<string, string> | undefined {
  return namedGroups(g).length > 1 ? groupsOf(g, edgesOf(g)).of : undefined;
}

/**
 * `keep`: every store and external has its place, edges or not (the full map), or those it says yes to; else only the
 * ones an edge reaches, and those only the Terraform declares: infrastructure no code uses yet.
 * `bands`: a horizontal band per application when the map holds more than one; the columns stay, each split by band.
 * `dir`: down, each column a row (a narrow frame; a map in bands always goes across). `row`: the least room between two
 * pieces of a column. `words`: how wide a label may be before it breaks into lines. `size`, `gap` and `left`: a node's box, the least room between two columns and before the first (cards that say more
 * than a name, and room on the left for what comes in from outside).
 */
export function layout<E extends MapEdge>(g: Indexed, edges: E[], o: { keep?: boolean | ((n: MapNode) => boolean); bands?: boolean; sel?: string; size?: { w: number; h: number }; gap?: number; left?: number; row?: number; words?: number; dir?: 'LR' | 'TB' } = {}): Layout<E> {
  const NODE_W = o.size?.w ?? NODE_BOX.w, NODE_H = o.size?.h ?? NODE_BOX.h, COL_GAP = o.gap ?? GAP, LEFT = o.left ?? EDGE;
  const kept = (n: MapNode) => (typeof o.keep === 'function' ? o.keep(n) : Boolean(o.keep));
  const services = g.map.nodes.filter((n) => n.type === 'service');
  // the selected one stays even with no edge: a map that dims everything and shows nothing selected says nothing
  const stores = g.map.nodes.filter((n) => (n.type === 'datastore' || n.type === 'external') && (kept(n) || n.id === o.sel || n.attrs?.source === 'terraform' || edges.some((e) => e.to === n.id || e.from === n.id)));
  // a service reached as a store (a replica read over SQL) ranks after whoever reads it, as one it calls
  const calls = edges.filter((e) => e.kind === 'call' || (e.kind === 'store' && g.nodes.get(e.to)?.type === 'service'));

  // Rank: longest chain of calls reaching the service. A cycle is cut where a walk from the entrances closes it (the
  // people first, then the fronts they open, then the services nobody calls), so whoever they reach first stays ahead;
  // cut where a walk happened to start, a backend its frontend calls back and forth stood at the entrance.
  const back = new Set<MapEdge>();
  const state = new Map<string, 'on' | 'done'>();
  const walk = (id: string) => {
    state.set(id, 'on');
    for (const e of calls.filter((c) => c.from === id)) {
      if (state.get(e.to) === 'on') back.add(e);
      else if (!state.has(e.to)) walk(e.to);
    }
    state.set(id, 'done');
  };
  const entrances = [...services.filter((s) => s.kind === 'actor'), ...services.filter((s) => s.kind === 'web' || s.kind === 'mobile'), ...services.filter((s) => !calls.some((e) => e.to === s.id))];
  for (const s of [...entrances, ...services]) if (!state.has(s.id)) walk(s.id);
  const forward = calls.filter((e) => !back.has(e));
  const rank = new Map<string, number>();
  const visit = (id: string): number => {
    if (rank.has(id)) return rank.get(id)!;
    const callers = forward.filter((e) => e.to === id);
    const r = callers.length ? Math.max(...callers.map((e) => visit(e.from) + 1)) : 0;
    rank.set(id, r);
    return r;
  };
  for (const s of services) visit(s.id);
  // A service nobody calls and that calls nobody sits after whoever publishes what it consumes.
  const lonely = services.filter((s) => !calls.some((e) => e.from === s.id || e.to === s.id));
  for (let pass = 0; pass < 3; pass++) {
    for (const s of lonely) {
      const pubs = edges.filter((e) => e.kind === 'event' && e.to === s.id && !lonely.includes(g.nodes.get(e.from)!)).map((e) => rank.get(e.from) ?? 0);
      rank.set(s.id, pubs.length ? Math.max(...pubs) + 1 : Math.max(1, ...[...rank.values()]));
    }
  }
  const lastService = Math.max(0, ...services.map((s) => rank.get(s.id) ?? 0));
  // What is not a service has a column of its own by what it is, never one heap: messaging, then data, then the
  // systems of others, the order a request reaches them.
  const after = (n: MapNode) => (n.type === 'external' ? 3 : n.kind === 'queue' || n.kind === 'stream' || n.kind === 'broker' ? 1 : 2);
  for (const s of stores) rank.set(s.id, lastService + after(s));
  // Ranks no node took become no column: when no service calls another, none ranks 0, and a hole in `cols` (which
  // map() skips) would leave its sizes undefined and every position NaN.
  const taken = [...new Set(rank.values())].sort((a, b) => a - b);
  for (const [id, r] of rank) rank.set(id, taken.indexOf(r));

  const cols: MapNode[][] = [];
  for (const n of [...services, ...stores]) (cols[rank.get(n.id)!] ??= []).push(n);
  for (const c of cols) c?.sort((a, b) => a.name.localeCompare(b.name));
  // the same links whatever the order they came in, so the same map is laid out the same
  const links = edges.filter((e) => rank.has(e.from) && rank.has(e.to)).map((e) => ({ id: e.id, from: e.from, to: e.to, label: e.label })).sort((a, b) => a.id.localeCompare(b.id));

  /*
   * A column holds at most MAX_ROWS pieces: past that it splits into columns of the same level, side by side, each piece
   * staying with what it connects to (the engine's order). A browser that calls nine services directly made one column
   * nine boxes tall, which nobody reads at a glance.
   */
  const down = o.dir === 'TB' && !(o.bands && namedGroups(g).length > 1), MAX_ROWS = down ? 3 : 5;
  const grp = o.bands && namedGroups(g).length > 1 ? groupsOf(g, edges) : undefined;
  const title = (x: number, t: string) => ({ x, y: 10, w: t.length * 7 + 8, h: 20 });
  const TITLE: Record<number, string> = { [lastService + 1]: tr('Mensajería'), [lastService + 2]: tr('Datos'), [lastService + 3]: tr('Sistemas externos') };
  const laid = (order: string[][], search: boolean) => {
    const titleOf: number[] = [], split: MapNode[][] = [];
    order.forEach((ids, ci) => {
      const parts = Math.max(1, Math.ceil(ids.length / MAX_ROWS)), per = Math.ceil(ids.length / parts);
      for (let k = 0; k < parts; k++) { split.push(ids.slice(k * per, (k + 1) * per).map((id) => g.nodes.get(id) ?? cols[ci].find((n) => n.id === id)!)); titleOf.push(k === 0 ? ci : -1); }
    });
    const titles = split.map((_, ci) => {
      // titled by the rank each column stands for, not by its place once the empty ones are gone; a column split in parts
      // is titled once, over its first
      const r = titleOf[ci] < 0 ? undefined : taken[titleOf[ci]];
      return r === undefined ? '' : TITLE[r] ?? (r === 0 ? tr('Entrada') : tr('Servicios, nivel {r}', { r }));
    });
    const b = board(split.map((c) => c.map((n) => ({ id: n.id, w: NODE_W, h: NODE_H }))), links, {
      gap: COL_GAP, row: o.row ?? ROW_GAP, words: o.words, left: LEFT, top: TOP, edge: EDGE, search, ...(down ? { dir: 'TB' as const } : {}), kept: (xs) => xs.flatMap((x, i) => (titles[i] ? [down ? { ...title(LEFT, titles[i]), y: x - 24 } : title(x, titles[i])] : [])),
      ...(grp ? { bandOf: (id: string) => grp.order.indexOf(grp.of.get(id)!), band: { head: BAND_HEAD, foot: 10, gap: BAND_GAP } } : {}),
    });
    return { split, titles, b };
  };
  // The order whose arrows cross least, unless it leaves more labels with no place of their own than the first order a
  // sweep settles into: a map with fewer crossings and words over others' lines is not easier to read.
  const ids = cols.map((c) => c.map((n) => n.id)), least = ordering(ids, links, true), first = ordering(ids, links);
  let best = laid(least, true);
  if (best.b.crowded.length && JSON.stringify(least) !== JSON.stringify(first)) { const other = laid(first, false); if (other.b.crowded.length < best.b.crowded.length) best = other; }
  const { split, titles, b } = best;
  const placed = split.flatMap((c, col) => c.map((node): Placed => ({ node, col, ...b.at.get(node.id)! })));
  const routed = edges.flatMap((e) => { const r = b.edges.get(e.id); return r?.points.length ? [{ ...e, d: r.d, points: r.points, ...(r.label ? { box: r.label, words: o.words } : {}), end: [r.points.at(-1)!.x, r.points.at(-1)!.y] as [number, number] }] : []; });
  return { nodes: placed, edges: routed, width: b.w, height: b.h + BELOW, columns: split.map((_, i) => (down ? { x: LEFT, y: b.x[i] - 10, title: titles[i] } : { x: b.x[i], y: 24, title: titles[i] })), bands: b.bands.map((x) => ({ y: x.y, h: x.h, title: grp!.order[x.n] })), nw: NODE_W, nh: NODE_H };
}

/** An edge of a flow's map: the exchanges it folds, how many went wrong, and whether the code knows it. */
export interface FlowEdge extends MapEdge {
  /** the exchanges it stands for, in time order */
  ex: string[];
  n: number;
  sse: number;
  /** the failing hop and the non-ok exchanges of the failed step */
  failed: number;
  /** the other exchanges that did not end well (an expected 400 in a step that passed) */
  errors: number;
  /** it holds the failing hop, or a non-ok exchange of the failed step */
  bad: boolean;
  tables: string[];
  /** false when the code does not have it: seen, never read */
  inMap: boolean;
}

/** The node a participant is drawn as. */
export const nodeIdOf = (id: string, p: Participant | undefined) => (!p ? `service:${id}` : ACTOR[p.type] ? `actor:${p.type}` : p.node ?? `${p.type}:${p.id}`);
const ACTOR: Record<string, string> = { browser: tr('Navegador'), runner: tr('Prueba'), host: tr('Tu máquina') };
/**
 * A map with nothing read: a trace is drawn from its own participants. An app by URL has no code Laru reads, and its
 * runs and sessions still show who the browser talked to.
 */
export const NO_MAP: Indexed = { map: { version: 1, app: '', builtAt: '', repos: [], nodes: [], facts: [] }, nodes: new Map(), out: () => [], in: () => [] };

const sub = (g: Indexed, nodes: MapNode[]): Indexed => ({ map: { ...g.map, nodes, facts: [] }, nodes: new Map(nodes.map((n) => [n.id, n])), out: () => [], in: () => [] });
const few = (xs: string[]) => (xs.length > 2 ? `${xs.slice(0, 2).join(', ')} +${xs.length - 2}` : xs.join(', '));

/**
 * A trace drawn on the map: its participants' nodes, with the browser, the test and the host as actors in front, and
 * its exchanges folded into one edge per pair and kind. A stream counts on the call that opened it; a Kafka message
 * published by A and consumed by B is an event from A to B.
 */
export function flowGraph(g: Indexed, trace: Pick<Trace, 'participants' | 'exchanges' | 'failure'>): { sub: Indexed; edges: FlowEdge[] } {
  const nodeOf = new Map<string, MapNode>();
  for (const p of trace.participants) {
    const id = ACTOR[p.type] ? `actor:${p.type}` : p.node ?? `${p.type}:${p.id}`;
    nodeOf.set(p.id, g.nodes.get(id) ?? { id, type: p.type === 'datastore' || p.type === 'external' ? p.type : 'service', name: ACTOR[p.type] ?? p.name, kind: ACTOR[p.type] ? 'actor' : p.kind });
  }
  const node = (id: string) => nodeOf.get(id) ?? nodeOf.set(id, { id: `service:${id}`, type: 'service', name: id }).get(id)!;
  const isStore = (n: MapNode) => n.type === 'datastore' || n.type === 'external';
  const f = trace.failure;
  const isBad = (e: Exchange) => Boolean(f) && (e.id === f!.exchange || (!e.ok && e.step === f!.step));

  const by = new Map<string, FlowEdge & { sql: number; http: number; tcp: number; names: string[]; topics: string[] }>();
  const add = (kind: EdgeKind, a: MapNode, b: MapNode, e: Exchange) => {
    if (a.id === b.id) return;
    const id = `${kind}|${a.id}|${b.id}`;
    const x = by.get(id) ?? by.set(id, { id, from: a.id, to: b.id, kind, label: '', origin: 'derived', facts: [], ex: [], n: 0, sse: 0, failed: 0, errors: 0, bad: false, tables: [], inMap: true, sql: 0, http: 0, tcp: 0, names: [], topics: [] }).get(id)!;
    if (x.ex.includes(e.id)) return;
    x.ex.push(e.id);
    if (e.origin === 'observed') x.origin = 'observed';
    if (e.kind === 'sse') x.sse++; else x.n++;
    if (isBad(e)) { x.failed++; x.bad = true; } else if (!e.ok) x.errors++;
    if (e.kind === 'sql') x.sql++; else if (e.kind === 'tcp') x.tcp++; else x.http++;
    if (e.table && !x.tables.includes(e.table)) x.tables.push(e.table);
    const bucket = e.kind === 'http' && isStore(b) ? e.path?.split('/')[1] : undefined;
    for (const name of [e.table?.split('.').pop(), bucket]) if (name && !x.names.includes(name)) x.names.push(name);
    if (e.topic && !x.topics.includes(e.topic)) x.topics.push(e.topic);
  };

  const sorted = [...trace.exchanges].sort((p, q) => p.t0 - q.t0);
  const kafka = sorted.filter((e) => e.kind === 'kafka');
  for (const e of sorted) {
    if (e.kind === 'kafka') continue;
    const a = node(e.from), b = node(e.to);
    // SQL is to a store, even one the map reads as a service (a replica run as a container), as edgesOf draws it
    add((isStore(b) || e.kind === 'sql') && e.kind !== 'sse' ? 'store' : 'call', a, b, e);
  }
  // Kafka: a publish (A → broker) and a consume (broker → B) of the same topic are one event, A → B.
  for (const es of Map.groupBy(kafka, (e) => e.topic ?? e.label).values()) {
    const pubs = es.filter((e) => isStore(node(e.to))), subs = es.filter((e) => isStore(node(e.from)));
    for (const s of subs) {
      if (!pubs.length) add('event', node(s.from), node(s.to), s);
      for (const p of pubs) if (node(p.to).id === node(s.from).id) { add('event', node(p.from), node(s.to), p); add('event', node(p.from), node(s.to), s); }
    }
    if (!subs.length) for (const p of pubs) add('event', node(p.from), node(p.to), p);
  }

  const known = new Set(edgesOf(g).map((e) => e.id));
  const edges = [...by.values()].map(({ sql, http, tcp, names, topics, ...e }): FlowEdge => {
    const what = e.kind === 'event' ? topics.join(', ')
      : e.kind === 'store' ? [[sql && `${sql} SQL`, http && `${http} HTTP`, tcp && (tcp === 1 ? tr('1 conexión') : tr('{tcp} conexiones', { tcp }))].filter(Boolean).join(' + '), few(names)].filter(Boolean).join(' · ')
      : e.n ? `${e.n}${e.sse ? ` · +${e.sse} SSE` : ''}` : `${e.sse} SSE`;
    const inMap = known.has(e.id) || !g.nodes.has(e.from) || !g.nodes.has(e.to);
    const errs = `${e.failed ? ` · ${e.failed} ${e.failed === 1 ? tr('falló') : tr('fallaron')}` : ''}${e.errors ? tr(' · {errors} con error', { errors: e.errors }) : ''}`;
    return { ...e, inMap, label: `${what}${errs}${inMap ? '' : tr(' · no está en el código')}` };
  });
  const used = new Set(edges.flatMap((e) => [e.from, e.to]));
  return { sub: sub(g, [...new Map([...nodeOf.values()].filter((n) => used.has(n.id)).map((n) => [n.id, n])).values()]), edges };
}

/** A piece of the system: a service, a store or an external (the actors are the test's, not the system's). */
export const isPiece = (n: MapNode) => (n.type === 'service' || n.type === 'datastore' || n.type === 'external') && n.kind !== 'actor';

/** What one test went through on the full map. */
export interface Lit {
  fg: ReturnType<typeof flowGraph>;
  /** the lit edges, each with this test's label and exchanges */
  edges: Map<string, FlowEdge>;
  nodes: Set<string>;
  /** event edges whose deliveries all caused nothing visible */
  quiet: Set<string>;
}

/**
 * A test on the full map: its own edges; the code's store edge between a service and a store it exchanged with (Kafka is
 * drawn as events, so a publish lights file-service → kafka this way); and its nodes, except a consumer whose only part
 * was deliveries that caused nothing visible. An event edge whose deliveries all caused nothing says so.
 */
export function litBy(g: Indexed, trace: Pick<Trace, 'participants' | 'exchanges' | 'failure'>): Lit {
  const fg = flowGraph(g, trace);
  const did = new Set([...causes(trace.exchanges).values()].map((c) => c.parent));
  const by = new Map(trace.exchanges.map((e) => [e.id, e]));
  const idle = (e?: Exchange) => Boolean(e && isConsume(e) && !did.has(e.id));
  const quiet = new Set(fg.edges.filter((e) => e.kind === 'event' && e.ex.some((id) => isConsume(by.get(id)!)) && e.ex.every((id) => !isConsume(by.get(id)!) || idle(by.get(id)))).map((e) => e.id));
  const edges = new Map(fg.edges.map((e) => [e.id, quiet.has(e.id) ? { ...e, label: tr('{label} · sin efecto visible', { label: e.label }) } : e]));
  const parts = new Map(trace.participants.map((p) => [p.id, p]));
  const nodeOf = (id: string) => nodeIdOf(id, parts.get(id));
  const code = new Set(edgesOf(g).filter((e) => e.kind === 'store').map((e) => e.id));
  for (const e of trace.exchanges) {
    if (idle(e)) continue; // a delivery that caused nothing lights neither its consumer nor the way to it
    const a = nodeOf(e.from), b = nodeOf(e.to);
    for (const id of [`store|${a}|${b}`, `store|${b}|${a}`]) {
      if (!code.has(id)) continue;
      const x = edges.get(id);
      if (!x) edges.set(id, { id, from: id.split('|')[1], to: id.split('|')[2], kind: 'store', label: '', origin: 'extracted', facts: [], ex: [e.id], n: 1, sse: 0, failed: 0, errors: 0, bad: false, tables: [], inMap: true });
      else if (!fg.edges.some((f) => f.id === id) && !x.ex.includes(e.id)) { x.ex.push(e.id); x.n++; }
    }
  }
  const nodes = new Set(trace.participants.filter((p) => trace.exchanges.some((e) => (e.from === p.id || e.to === p.id) && !(e.to === p.id && idle(e)))).map((p) => nodeOf(p.id)));
  return { fg, edges, nodes, quiet };
}

/**
 * The full map of a flow's page: every piece of the system and the actors its tests used; the code's edges merged with
 * what each test drew. Each edge keeps room for the widest label any test gives it, so laid out once, nodes keep their
 * place from the story to its cases and each test writes its own label in that box. `onlyUsed`: only the pieces some
 * test went through, unless none went through any.
 */
export function archGraph(g: Indexed, tests: Array<Pick<Trace, 'participants' | 'exchanges' | 'failure'>>, o: { onlyUsed?: boolean } = {}): { sub: Indexed; edges: MapEdge[]; lits: Lit[]; pieces: MapNode[] } {
  const lits = tests.map((t) => litBy(g, t));
  const pieces = g.map.nodes.filter(isPiece);
  const seen = lits.flatMap((l) => l.fg.sub.map.nodes);
  const nodes = new Map((o.onlyUsed && seen.some(isPiece) ? [] : pieces).map((n) => [n.id, n]));
  for (const n of seen) if (!nodes.has(n.id)) nodes.set(n.id, n);
  const edges = new Map<string, MapEdge>();
  for (const e of edgesOf(g)) if (nodes.has(e.from) && nodes.has(e.to)) edges.set(e.id, { ...e, label: '' });
  for (const l of lits) for (const e of l.edges.values()) {
    const x = edges.get(e.id);
    if (!x || e.label.length > x.label.length) edges.set(e.id, { id: e.id, from: e.from, to: e.to, kind: e.kind, origin: x?.origin ?? e.origin, facts: x?.facts ?? [], label: e.label });
  }
  return { sub: sub(g, [...nodes.values()]), edges: [...edges.values()], lits, pieces };
}

/** What a flow that never ran should touch: what it needs and the services of its steps, with the code's edges among them. */
export function expectedGraph(g: Indexed, flow: Pick<FlowInfo, 'needs' | 'steps'>): { sub: Indexed; edges: MapEdge[] } {
  const ids = new Set([...flow.needs, ...flow.steps.map((s) => s.service ?? '')].filter((id) => g.nodes.has(id)));
  return { sub: sub(g, [...ids].map((id) => g.nodes.get(id)!)), edges: edgesOf(g).filter((e) => ids.has(e.from) && ids.has(e.to)) };
}
