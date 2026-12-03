/**
 * The security map: the application as an attacker sees it. Each service, store and external system in its trust zone
 * (Internet, the perimeter, the inside, the data, and the systems outside), from the least trusted to the most, with
 * how risky it is and why; the connections between them, those that cross a trust boundary told apart; the sensitive
 * data each store keeps and each connection carries; and the way in from Internet to that data, when there is one.
 * Laid out by the diagram engine, column by zone, each connection with the words a view gives it.
 */
import { board } from '@laru/diagrams';
import type { Indexed, MapNode, SecurityContext } from '../api.ts';
import { tr } from './i18n.ts';
import { edgesOf, homeOf, type Layout, type MapEdge } from './sysmap.ts';

export type SecZone = 'internet' | 'perimeter' | 'internal' | 'data' | 'outside';
export type Level = 'critical' | 'high' | 'medium' | 'low' | 'unknown';
export type DataClass = 'secret' | 'financial' | 'personal';
/** One reason a piece is risky: what, how grave, and the part of «Seguridad» that has it. */
export interface Reason { tone: 'err' | 'warn'; text: string; part: string }
export interface SecPiece {
  id: string; name: string; node: MapNode; zone: SecZone; declared: boolean; level: Level;
  /** the reasons, the gravest first */
  why: Reason[];
  /** its threats: open (or whose evidence fails) and all */
  threats: { open: number; all: number; stride: string[] };
  /** endpoints that ask for nobody, of how many */
  open: number; endpoints: number;
  libs: { vulnerable: number; grave: number };
  /** ports it publishes on the host */
  ports: number[];
  /** the sensitive columns it keeps (a store), by class */
  keeps: Record<DataClass, number>;
}
export interface SecLink extends MapEdge {
  /** it crosses a trust boundary: out to a less trusted zone, in to the next, or skipping one on the way in */
  crossing?: 'out' | 'in' | 'skips';
  /** the endpoints that ask for nobody at its end, when it comes in from Internet or a call */
  open?: number;
  /** the classes of data it carries */
  carries: DataClass[];
  /** it comes from Internet to a port the piece should not publish */
  exposed?: boolean;
  /** it is a step of the way in from Internet to the data */
  attack?: boolean;
}
export interface SecModel { pieces: SecPiece[]; links: SecLink[]; attack: string[] }

export const INTERNET = 'internet:attacker';
const RANK: Record<SecZone, number> = { internet: 0, perimeter: 1, internal: 2, data: 3, outside: 4 };
const GRAVE_STRIDE = new Set(['spoofing', 'tampering', 'information-disclosure', 'elevation-of-privilege']);
const ORDER: Level[] = ['critical', 'high', 'medium', 'low', 'unknown'];
export const worse = (a: Level, b: Level): Level => (ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b);
const CLASSES: DataClass[] = ['secret', 'financial', 'personal'];
const isClass = (c: string): c is DataClass => (CLASSES as string[]).includes(c);

/** The piece a finding, a threat or a table belongs to: its node, the service of an endpoint, the store of a table, the service whose code holds a file. */
function pieceOf(g: Indexed, subject: string, ids: Set<string>): string | undefined {
  const own = subject.split(' -> ')[0].trim(), home = homeOf(g, own);
  if (ids.has(home)) return home;
  // `repo:dir/file`: the service whose code is under that folder
  const [repo, path = ''] = subject.split(':');
  return [...ids].find((id) => { const n = g.nodes.get(id); return n?.repo === repo && typeof n.attrs?.dir === 'string' && path.startsWith(`${n.attrs.dir}/`); });
}

/** The application as an attacker sees it: every piece in its zone with its risk, the links, the way in. */
export function securityModel(g: Indexed, c: SecurityContext): SecModel {
  const zones = new Map(c.zones.elements.map((z) => [z.element, z]));
  const nodes = g.map.nodes.filter((n) => (n.type === 'service' || n.type === 'datastore' || n.type === 'external') && n.kind !== 'actor' && zones.has(n.id));
  const ids = new Set(nodes.map((n) => n.id));
  const findings = c.findings.flatMap((f) => { const id = pieceOf(g, f.subject, ids); return id ? [{ ...f, id }] : []; });
  // the sensitive columns, table by table, with the store that keeps each table
  const tables = new Map<string, { store?: string; classes: DataClass[] }>();
  for (const col of c.data.columns) if (isClass(col.class)) {
    const t = tables.get(col.table) ?? tables.set(col.table, { store: pieceOf(g, `tbl:${col.table}`, ids), classes: [] }).get(col.table)!;
    if (!t.classes.includes(col.class)) t.classes.push(col.class);
  }
  const pieces = nodes.map((node): SecPiece => {
    const z = zones.get(node.id)!, zone: SecZone = node.type === 'external' && z.zone === 'internet' ? 'outside' : z.zone;
    const threats = c.threats.rows.filter((r) => pieceOf(g, r.element, ids) === node.id), open = threats.filter((r) => r.status === 'open' || r.proven === 'failing');
    const surface = c.surface.find((s) => s.service === node.id), lib = c.libraries.find((l) => l.service === node.id);
    const mine = findings.filter((f) => f.id === node.id);
    const keeps = { secret: 0, financial: 0, personal: 0 };
    for (const col of c.data.columns) if (isClass(col.class) && tables.get(col.table)?.store === node.id) keeps[col.class]++;
    const why: Reason[] = [];
    const say = (tone: Reason['tone'], text: string, part: string) => why.push({ tone, text, part });
    if (mine.some((f) => f.type === 'secret-in-code')) say('err', tr('secreto escrito en su código'), 'code');
    if (mine.some((f) => f.type === 'zone-exposed')) say(zone === 'data' ? 'err' : 'warn', tr('publica {p} en el anfitrión', { p: z.ports.join(', ') }), 'zones');
    for (const [type, text] of [['authz-open', tr('deja entrar a quien su «Auth» no deja')], ['injection', tr('una inyección acierta')], ['session-weak', tr('sesiones débiles')], ['canary-leak', tr('un dato sensible se le escapa')]] as const)
      if (mine.some((f) => f.type === type)) say('err', text, type === 'authz-open' ? 'authz' : type === 'canary-leak' ? 'data' : 'code');
    const grave = open.filter((r) => GRAVE_STRIDE.has(r.stride) && !r.mitigation);
    if (grave.length) say('err', tr('{n} amenazas graves sin mitigar', { n: grave.length }), 'threats');
    else if (open.length) say('warn', tr('{n} amenazas abiertas', { n: open.length }), 'threats');
    if (lib?.grave) say('err', tr('{n} librerías con vulnerabilidades graves', { n: lib.grave }), 'libs');
    else if (lib?.vulnerable) say('warn', tr('{n} librerías vulnerables', { n: lib.vulnerable }), 'libs');
    if (surface?.open.length) say(zone === 'perimeter' ? 'warn' : 'err', tr('{n} de {all} endpoints sin auth', { n: surface.open.length, all: surface.endpoints }), 'authz');
    for (const [type, text] of [['zap', tr('ZAP levantó alertas')], ['fuzz', tr('una entrada inválida la rompe')], ['excess-data-exposure', tr('envía datos de más')]] as const)
      if (mine.some((f) => f.type === type)) say('warn', text, type === 'excess-data-exposure' ? 'data' : 'code');
    if (mine.some((f) => f.type.startsWith('dast-'))) say('warn', tr('cabeceras de seguridad que faltan'), 'code');
    const errs = why.filter((w) => w.tone === 'err').length;
    const measured = threats.length > 0 || Boolean(lib) || Boolean(surface) || mine.length > 0;
    const level: Level = errs >= 2 || (errs && (zone === 'perimeter' || keeps.secret)) ? 'critical' : errs ? 'high' : why.length ? 'medium' : measured ? 'low' : 'unknown';
    why.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'err' ? -1 : 1));
    return { id: node.id, name: node.name, node, zone, declared: z.declared, level, why, threats: { open: open.length, all: threats.length, stride: [...new Set(open.map((r) => r.stride))] },
      open: surface?.open.length ?? 0, endpoints: surface?.endpoints ?? 0, libs: { vulnerable: lib?.vulnerable ?? 0, grave: lib?.grave ?? 0 }, ports: z.ports, keeps };
  });
  const at = new Map(pieces.map((p) => [p.id, p]));

  // the connections, and what each crosses and carries
  const links: SecLink[] = edgesOf(g).filter((e) => at.has(e.from) && at.has(e.to)).map((e) => {
    const a = at.get(e.from)!, b = at.get(e.to)!, ra = RANK[a.zone], rb = RANK[b.zone];
    const crossing = a.zone === b.zone ? undefined : b.zone === 'outside' || rb < ra ? 'out' : rb - ra > 1 ? 'skips' : 'in';
    const carries = CLASSES.filter((k) => [...tables].some(([name, t]) => t.store === b.id && t.classes.includes(k) && (c.data.tables[name]?.reads.includes(a.id) || c.data.tables[name]?.writes.includes(a.id))));
    return { ...e, ...(crossing ? { crossing } : {}), ...(e.kind === 'call' && b.open ? { open: b.open } : {}), carries };
  });
  // the ways in from Internet: what receives calls from outside, and what publishes a port it should not
  const attacker: MapNode = { id: INTERNET, type: 'service', kind: 'actor', name: tr('Internet') };
  const entries = pieces.filter((p) => p.zone === 'perimeter' || (p.ports.length && p.zone !== 'outside'));
  for (const p of entries) {
    const exposed = p.zone !== 'perimeter';
    links.push({ id: `entry|${p.id}`, from: INTERNET, to: p.id, kind: 'call', label: exposed ? tr('puerto {p}', { p: p.ports.join(', ') }) : p.open ? tr('{n} sin auth', { n: p.open }) : p.node.kind === 'web' ? tr('la web') : '', origin: 'derived', facts: [],
      crossing: exposed && p.zone === 'data' ? 'skips' : 'in', ...(exposed ? { exposed } : {}), ...(p.open ? { open: p.open } : {}), carries: [] });
  }

  // the way in to the data: from Internet, through what asks for nobody (or publishes its port), to a store that keeps secrets or personal data
  const valuable = (p: SecPiece) => p.keeps.secret + p.keeps.financial + p.keeps.personal > 0;
  // an attacker goes in by what is published or asks for nobody, and through what the piece it holds can call
  const passable = (l: SecLink) => (l.from === INTERNET ? Boolean(l.exposed || l.open || at.get(l.to)?.node.kind === 'web') : l.kind !== 'call' || Boolean(l.open));
  const prev = new Map<string, SecLink>(), queue = [INTERNET], seen = new Set(queue);
  let goal: string | undefined;
  while (queue.length && !goal) {
    const id = queue.shift()!;
    for (const l of links.filter((x) => x.from === id && passable(x) && !seen.has(x.to))) {
      seen.add(l.to); prev.set(l.to, l); queue.push(l.to);
      if (valuable(at.get(l.to)!)) { goal = l.to; break; }
    }
  }
  const attack: string[] = [];
  for (let id = goal; id && id !== INTERNET; id = prev.get(id)?.from) { attack.unshift(id); prev.get(id)!.attack = true; }
  if (goal) attack.unshift(INTERNET);
  return { pieces: [{ id: INTERNET, name: attacker.name, node: attacker, zone: 'internet', declared: true, level: 'unknown', why: [], threats: { open: 0, all: 0, stride: [] }, open: 0, endpoints: 0, libs: { vulnerable: 0, grave: 0 }, ports: [], keeps: { secret: 0, financial: 0, personal: 0 } }, ...pieces], links, attack };
}

export const ZONE_TITLE: Record<SecZone, string> = { internet: tr('Internet'), perimeter: tr('Perímetro'), internal: tr('Interno'), data: tr('Datos'), outside: tr('Fuera del sistema') };
/** The map laid out by the engine: a column per zone, the least trusted on the left; the trust boundaries between them. */
export function securityLayout(m: SecModel, size: { w: number; h: number }, labelOf: (l: SecLink) => string = (l) => l.label): Layout<SecLink> & { boundaries: Array<{ x: number; top: number; bottom: number }> } {
  const LEFT = 24, TOP = 48;
  const cols = (Object.keys(RANK) as SecZone[]).map((z) => m.pieces.filter((p) => p.zone === z).sort((a, b) => ORDER.indexOf(a.level) - ORDER.indexOf(b.level) || a.name.localeCompare(b.name))).filter((c) => c.length);
  const b = board(cols.map((c) => c.map((p) => ({ id: p.id, ...size }))), m.links.map((l) => ({ id: l.id, from: l.from, to: l.to, label: labelOf(l) })), { gap: 96, row: 30, left: LEFT, top: TOP, edge: 24, words: 120,
    kept: (xs) => xs.map((x, i) => ({ x, y: 14, w: ZONE_TITLE[cols[i][0].zone].length * 7 + 8, h: 20 })) });
  const nodes = cols.flatMap((c, col) => c.map((p) => ({ node: p.node, col, ...b.at.get(p.id)! })));
  const edges = m.links.flatMap((l) => { const r = b.edges.get(l.id); return r?.points.length ? [{ ...l, label: labelOf(l), d: r.d, points: r.points, ...(r.label ? { box: r.label, words: 120 } : {}), end: [r.points.at(-1)!.x, r.points.at(-1)!.y] as [number, number] }] : []; });
  const boundaries = b.x.slice(1).map((x, i) => ({ x: Math.round((b.x[i] + size.w + x) / 2), top: 10, bottom: b.h + 6 }));
  return { nodes, edges, width: b.w, height: b.h + 20, columns: cols.map((c, i) => ({ x: b.x[i], y: 28, title: ZONE_TITLE[c[0].zone] })), bands: [], nw: size.w, nh: size.h, boundaries };
}

/** One thing to fix: what, on which piece, how grave, and the part of «Seguridad» that has it. */
export interface Fix { tone: 'err' | 'warn'; text: string; where?: string; part: string }
const GRAVE_LIB = new Set(['MALICIOUS', 'CRITICAL', 'HIGH']);
/**
 * What to fix first, the gravest first: the way in to the data, what makes a piece critical, the vulnerabilities that
 * still reproduce, the grave libraries the code uses that have a fix, the accepted risks past their date. At most `max`.
 */
export function firstFixes(m: SecModel, c: SecurityContext, max = 8): { fixes: Fix[]; more: number } {
  const out: Fix[] = [];
  const at = new Map(m.pieces.map((p) => [p.id, p]));
  if (m.attack.length > 1) {
    const goal = at.get(m.attack.at(-1)!)!, door = m.links.find((l) => l.attack && l.from === INTERNET);
    out.push({ tone: 'err', text: door?.exposed ? tr('Cierra el puerto que {name} publica fuera ({p}): es el camino de Internet a sus datos', { name: at.get(door.to)!.name, p: at.get(door.to)!.ports.join(', ') }) : tr('Cierra el camino de Internet a los datos de {name}', { name: goal.name }), where: m.attack.map((id) => at.get(id)!.name).join(' → '), part: door?.exposed ? 'zones' : 'authz' });
  }
  for (const p of m.pieces.filter((x) => x.level === 'critical' || x.level === 'high')) for (const w of p.why.filter((y) => y.tone === 'err')) {
    if (!out.some((f) => f.part === w.part && f.where === p.name && f.text === w.text)) out.push({ tone: 'err', text: w.text, where: p.name, part: w.part });
  }
  const still = c.replays.filter((r) => r.flow && r.last === 'failed' && r.attack.requests.length).length;
  if (still) out.push({ tone: 'err', text: tr('{n} vulnerabilidades se reproducen todavía: su flujo de abuso falla', { n: still }), part: 'replay' });
  for (const l of c.libReach.filter((x) => x.reach === 'used' && GRAVE_LIB.has(x.severity) && x.fixed).slice(0, 3)) out.push({ tone: 'warn', text: tr('Sube {name} {v} a {fixed}: su código la usa', { name: l.name, v: l.version, fixed: l.fixed! }), where: at.get(l.service)?.name, part: 'libs' });
  const expired = c.accepted.filter((r) => r.state === 'expired').length;
  if (expired) out.push({ tone: 'warn', text: tr('{n} riesgos aceptados caducaron: vuelven a estar abiertos', { n: expired }), part: 'accepted' });
  const none = c.replays.filter((r) => !r.flow && r.attack.requests.length).length;
  if (none) out.push({ tone: 'warn', text: tr('{n} vulnerabilidades sin un flujo que las reproduzca', { n: none }), part: 'replay' });
  return { fixes: out.slice(0, max), more: Math.max(0, out.length - max) };
}
