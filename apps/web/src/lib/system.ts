/**
 * The architecture's home, as rules: what each edge carries and how much of it the runs saw, the tone of a gate where a
 * connection leaves the system or comes in from the Internet, a service's auth shield, a piece's STRIDE strip, which
 * pieces breathe a halo, and every card said in words for whoever does not see it. Pure, so it is tested.
 */
import type { FlowInfo, Indexed, MapNode, NodeHealth, Seen, SystemHealth } from '../api.ts';
import { KIND, kindOf, pct, plural } from './es.ts';
import { tr } from './i18n.ts';
import { queryOf } from './route.ts';
import type { MapEdge } from './sysmap.ts';

/** A way of showing the same drawing: everything, quality, the security system of the architecture, or how it is deployed («Infraestructura»'s alone: the home does not offer it). */
export type Capa = 'todo' | 'calidad' | 'seguridad' | 'despliegue';
export const CAPAS: Capa[] = ['todo', 'calidad', 'seguridad'];
export const capaOf = (hash: string): Capa => {
  const c = queryOf(hash).get('capa');
  return c === 'calidad' || c === 'seguridad' ? c : 'todo';
};
/** The address's `?capa=`, none for «Todo» nor for a layer the home does not offer. */
export const capaQuery = (c: Capa) => (c === 'todo' || !CAPAS.includes(c) ? '' : `?capa=${c}`);

export type GateTone = 'err' | 'run' | 'ok' | 'idle';
type Row = NodeHealth['threats'][number];
type Stride = Row['stride'];
export const STRIDE: Array<[Stride, string]> = [
  ['spoofing', 'S'],
  ['tampering', 'T'],
  ['repudiation', 'R'],
  ['information-disclosure', 'I'],
  ['denial-of-service', 'D'],
  ['elevation-of-privilege', 'E'],
];
export const STRIDE_WORD: Record<Stride, string> = {
  spoofing: tr('suplantación'),
  tampering: tr('manipulación'),
  repudiation: tr('repudio'),
  'information-disclosure': tr('fuga de información'),
  'denial-of-service': tr('denegación de servicio'),
  'elevation-of-privilege': tr('escalada de privilegios'),
};
/** What a person or a caller can do with it unchecked: open with no written mitigation, it is the gravest. */
const GRAVE = new Set<Stride>(['spoofing', 'tampering', 'information-disclosure', 'elevation-of-privilege']);
const bare = (r: Row) => r.status === 'open' && !r.mitigation;
/** The open rows of spoofing or escalation with nothing written: what turns a shield red and a card's corner. */
export const bareAuth = (rows: Row[]) =>
  rows.filter((r) => bare(r) && (r.stride === 'spoofing' || r.stride === 'elevation-of-privilege')).length;

/* ------------------------------------------------------------------ edges */

/** What an edge carries, short, as its label: GraphQL or HTTP, its topics, SQL (and whether it writes or reads), SMTP… */
export function edgeProtocol(g: Indexed, e: MapEdge): string {
  const to = g.nodes.get(e.to),
    notes = e.facts.map((f) => f.note ?? '').join(' ');
  const role = /\.write\./.test(notes) ? tr('SQL · escribe') : /\.read\./.test(notes) ? tr('SQL · lee') : undefined;
  if (e.kind === 'event') return e.label;
  if (role && (to?.kind === 'relational' || /datasource|jdbc/i.test(notes))) return role;
  if (e.kind === 'call') return callProtocol(g, e);
  return to ? storeProtocol(to, notes) : '';
}

/** A call: GraphQL when every endpoint it reaches is one, else HTTP. */
function callProtocol(g: Indexed, e: MapEdge): string {
  const eps = e.facts.map((f) => g.nodes.get(f.o)).filter((n): n is MapNode => n?.type === 'endpoint');
  return eps.length && eps.every((n) => /\/graphql$/.test(String(n.attrs?.path ?? n.name))) ? 'GraphQL' : 'HTTP';
}

/** What a service uses: an external by how it speaks (SMTP, else HTTPS), a store by its kind. */
function storeProtocol(to: MapNode, notes: string): string {
  if (to.type === 'external') {
    if (to.attrs?.messaging) return String(to.attrs.messaging).toUpperCase();
    return /\bmail\b|smtp/i.test(`${notes} ${to.name}`) ? 'SMTP' : 'HTTPS';
  }
  if (to.kind === 'relational' || /datasource|jdbc/i.test(notes)) return /depends_on/.test(notes) ? tr('depende de') : 'SQL';
  if (to.kind === 'queue' || to.kind === 'stream' || to.kind === 'broker') return tr('mensajes');
  return KIND[to.kind ?? ''] ?? to.kind ?? '';
}

/** Whether a flow's last run went through both ends of an edge. */
const bothIn = (f: FlowInfo, e: Pick<MapEdge, 'from' | 'to'>) =>
  Boolean(f.last?.nodes.includes(e.from) && f.last.nodes.includes(e.to));

/**
 * How much of an edge the last runs saw: the calls to its endpoints, the messages of its topics, the exchanges with an
 * external; a store is only seen or not (a flow's last run went through both ends).
 */
export function edgeTraffic(
  e: MapEdge,
  g: Indexed,
  seen: Seen | undefined,
  flows: FlowInfo[] | undefined,
): { n?: number; seen: boolean } {
  const through = (flows ?? []).some((f) => bothIn(f, e));
  const sum = (xs: Array<{ count: number } | undefined>) => xs.reduce((n, x) => n + (x?.count ?? 0), 0);
  if (e.kind === 'call') {
    const n = sum([...new Set(e.facts.map((f) => f.o))].map((id) => seen?.endpoints[id]));
    return n ? { n, seen: true } : { seen: through };
  }
  if (e.kind === 'event') {
    const n = sum(e.label.split(', ').map((t) => seen?.topics[t]));
    return n ? { n, seen: true } : { seen: through };
  }
  const to = g.nodes.get(e.to);
  if (to?.type === 'external') {
    const n = seen?.targets[to.name]?.count ?? 0;
    return n ? { n, seen: true } : { seen: through };
  }
  return { seen: through };
}

/** The gap between two particles: dense for busy edges, sparse for the few; none when the runs never saw it. */
export const particleGap = (t: { n?: number; seen: boolean }): 14 | 22 | 40 | undefined =>
  !t.seen ? undefined : t.n === undefined ? 22 : t.n >= 100 ? 14 : t.n >= 10 ? 22 : 40;

/** The flows over an edge in their last run: red when one failed, green when some passed and none failed. */
export function edgeQuality(
  e: Pick<MapEdge, 'from' | 'to'>,
  flows: FlowInfo[] | undefined,
): { tone: 'ok' | 'err' | 'idle'; passed: number; failed: number } {
  const over = (flows ?? []).filter((f) => bothIn(f, e));
  const failed = over.filter((f) => f.last?.status === 'failed').length,
    passed = over.filter((f) => f.last?.status === 'passed').length;
  return { tone: failed ? 'err' : passed ? 'ok' : 'idle', passed, failed };
}

/* ------------------------------------------------------------------ security */

/**
 * A gate's tone: red, an open row of the gravest kinds with no written mitigation (or the DAST's errors on an entry);
 * amber, any other open row, a suggestion nobody modelled, or for an entry the DAST's warnings or endpoints with no auth
 * in their code; green, rows that are all mitigated or accepted, or an entry the DAST measured and found clean; grey,
 * nothing modelled and nothing measured.
 */
export function gateTone(
  rows: Row[],
  suggested: unknown[],
  extra: { err?: boolean; warn?: boolean; clean?: boolean } = {},
): GateTone {
  if (extra.err || rows.some((r) => bare(r) && GRAVE.has(r.stride))) return 'err';
  if (rows.some((r) => r.status === 'open') || suggested.length || extra.warn) return 'run';
  if (rows.length || extra.clean) return 'ok';
  return 'idle';
}

/** A gate's tone in words, as narrow as its rule: red only for the gravest kinds (gateTone). */
export const GATE_WORD: Record<GateTone, string> = {
  err: tr('suplantación, manipulación, fuga o escalada abierta sin mitigación escrita'),
  run: tr('riesgo abierto'),
  ok: tr('mitigado o aceptado'),
  idle: tr('sin modelar ni medir'),
};

/** A threat's status in a word. */
export const STATUS_WORD: Record<Row['status'], string> = {
  open: tr('abierta'),
  mitigated: tr('mitigada'),
  accepted: tr('aceptada'),
};

/** A gate's rows in a few words: «denegación de servicio abierta · fuga de información mitigada». */
export function rowsText(rows: Row[], suggested: unknown[]): string {
  const said = rows.map((r) => `${STRIDE_WORD[r.stride]} ${STATUS_WORD[r.status]}`);
  if (suggested.length)
    said.push(plural(suggested.length, tr('amenaza sugerida sin modelar'), tr('amenazas sugeridas sin modelar')));
  return [...new Set(said)].join(' · ');
}

/**
 * A service's auth shield: red when an open row of spoofing or escalation has no mitigation; green when the code of every
 * endpoint says what it asks, and some ask; grey when it was not measured.
 */
export function shieldTone(auth: NodeHealth['auth'], rows: Row[]): GateTone {
  if (bareAuth(rows)) return 'err';
  if (!auth?.endpoints || auth.code === undefined) return 'idle';
  if (auth.code > 0 && auth.code + auth.open === auth.endpoints) return 'ok';
  return auth.code + auth.open > 0 || auth.contract > 0 ? 'run' : 'idle';
}

/**
 * Why a Spring Security app's auth is not measured: its map was read before Laru read the central rules (`old`: the map's
 * gap, read it again), or Laru could not read them (matchers it cannot resolve).
 */
export const authUnmeasured = (old?: boolean) =>
  old
    ? tr('sin medir: el mapa se leyó antes de que Laru supiera leer la seguridad central; léelo de nuevo')
    : tr('sin medir: Laru no pudo leer la seguridad central (SecurityFilterChain)');

/** Never «sin autenticación»: the code may say nothing because a global filter asks it, and one Laru cannot read is «sin medir». */
export function authText(auth: NodeHealth['auth'], old?: boolean): string {
  if (!auth?.endpoints) return '';
  const said = auth.code === undefined ? 0 : auth.code + auth.open;
  const code =
    auth.code === undefined
      ? authUnmeasured(old)
      : [
          said === auth.endpoints
            ? tr('auth en el código de sus {n} endpoints', { n: auth.endpoints })
            : tr('auth en el código de {said} de {n} endpoints', { said, n: auth.endpoints }),
          auth.open ? plural(auth.open, tr('declarado público'), tr('declarados públicos')) : '',
        ].filter(Boolean).join(', ');
  return auth.contract
    ? tr('{code}; el contrato la documenta en {contract}', { code, contract: auth.contract })
    : tr('{code}; ningún contrato la documenta', { code });
}

export type CellStatus = 'open' | 'accepted' | 'mitigated' | 'none';
/** The six letters of STRIDE, each with the worst status among its rows (open, then accepted, then mitigated) and the rows. */
export function strideCells(rows: Row[]): Array<{ stride: Stride; letter: string; status: CellStatus; rows: Row[] }> {
  const order: CellStatus[] = ['open', 'accepted', 'mitigated'];
  return STRIDE.map(([stride, letter]) => {
    const mine = rows.filter((r) => r.stride === stride);
    return { stride, letter, rows: mine, status: order.find((s) => mine.some((r) => r.status === s)) ?? 'none' };
  });
}

/**
 * The pieces that breathe a halo, at most three: in «Seguridad» the critical ones (critical libraries plus open
 * spoofing or escalation rows with no mitigation), elsewhere only where a flow is failing now.
 */
export function haloNodes(
  sys: SystemHealth | null | undefined,
  flows: FlowInfo[] | undefined,
  g: Indexed,
  capa: Capa,
): string[] {
  if (capa === 'seguridad') {
    const score = (h: NodeHealth) =>
      (h.libs?.worst.CRITICAL ?? 0) +
      (h.libs?.worst.MALICIOUS ?? 0) +
      bareAuth(h.threats);
    return Object.entries(sys?.nodes ?? {})
      .map(([id, h]) => [id, score(h)] as const)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id]) => id);
  }
  if (capa === 'calidad' || capa === 'despliegue') return [];
  const failing = (flows ?? [])
    .filter((f) => f.last?.status === 'failed')
    .map((f) => f.last?.failure?.hop?.to)
    .filter(Boolean);
  return g.map.nodes
    .filter((n) => failing.includes(n.name))
    .slice(0, 3)
    .map((n) => n.id);
}

/** A service the map read code of: it exposes endpoints, declares libraries, or has tests or coverage; a container of someone else's image (a database replica) has none. */
export const hasCode = (g: Indexed, n: MapNode, h?: NodeHealth) =>
  n.type === 'service' &&
  Boolean(n.repo) &&
  (Boolean(h?.coverage || h?.tests || h?.libs) || g.out(n.id).some((f) => f.p === 'exposes' || f.p === 'depends-on'));

/** A store or external with no edge earns its place only when it has something to say: rows, suggestions, secrets, DAST. */
export function speaks(sys: SystemHealth | null | undefined, id: string): boolean {
  const h = sys?.nodes[id];
  if (h && (h.threats.length || h.suggested.length || h.secrets || h.dast)) return true;
  return Object.keys(sys?.pairs ?? {}).some((p) => p.split(' -> ').includes(id));
}

/* ------------------------------------------------------------------ words */

/** Coverage's tone by Laru's own reference (not a policy, which measures the changed lines): green from 80 %, amber from 50 %. */
export const coverTone = (c?: { covered: number; total: number }): 'ok' | 'warn' | 'err' | undefined =>
  !c?.total ? undefined : c.covered / c.total >= 0.8 ? 'ok' : c.covered / c.total >= 0.5 ? 'warn' : 'err';

/** How many of a node's flows passed and failed in their last run. */
export const flowCount = (flows: FlowInfo[] | undefined, id: string) => {
  const mine = (flows ?? []).filter((f) => f.last?.nodes.includes(id));
  return {
    total: mine.length,
    ok: mine.filter((f) => f.last?.status === 'passed').length,
    failed: mine.filter((f) => f.last?.status === 'failed').length,
  };
};

/** A node as one sentence for a screen reader: everything every layer shows of it. */
export function cardWords(
  node: MapNode,
  o: {
    code?: boolean;
    endpoints?: number;
    h?: NodeHealth;
    flows: { total: number; ok: number; failed: number };
    exits?: Array<{ to: string; tone: GateTone; guess?: boolean }>;
    /** its map was read by an older Laru */
    old?: boolean;
  },
): string {
  const { h } = o;
  const kind =
    node.type === 'service' ? tr('servicio') : node.type === 'datastore' ? tr('almacén') : tr('sistema externo');
  const what = [
    node.name,
    `${kind} ${kindOf(node)}`.trim(),
    o.endpoints ? plural(o.endpoints, tr('endpoint'), tr('endpoints')) : '',
  ];
  const flows = o.flows.total
    ? `${plural(o.flows.total, tr('flujo pasa por él'), tr('flujos pasan por él'))}, ${plural(o.flows.ok, tr('salió bien'), tr('salieron bien'))}`
    : tr('ningún flujo pasa por él');
  const exits = (o.exits ?? []).map((x) =>
    tr('salida a {to}: {tone}', { to: x.to, tone: x.guess ? tr('sin modelar (amenaza sugerida)') : GATE_WORD[x.tone] }),
  );
  return [what.filter(Boolean).join(', '), ...(o.code ? codeWords(h) : []), flows, ...riskWords(h, o.old), ...exits]
    .filter(Boolean)
    .join('; ');
}

/** What a service's code says: its coverage, its libraries, its tests. */
function codeWords(h?: NodeHealth): string[] {
  const crit = (h?.libs?.worst.CRITICAL ?? 0) + (h?.libs?.worst.MALICIOUS ?? 0);
  const libs = h?.libs
    ? `${tr('{v} de {c} librerías con vulnerabilidades conocidas', { v: h.libs.vulnerable, c: h.libs.checked })}${crit ? `, ${plural(crit, tr('crítica'), tr('críticas'))}` : ''}`
    : tr('librerías sin auditar');
  const t = h?.tests;
  return [
    h?.coverage ? tr('cobertura {p} % de líneas', { p: pct(h.coverage.lines) ?? '0' }) : tr('cobertura sin medir'),
    libs,
    t ? tr('{p} de {n} pruebas pasan', { p: t.passed, n: t.passed + t.failed + t.skipped + t.none }) : '',
  ];
}

/** The secrets written in its code, where: «secreto escrito en su código: JwtUtils.java:24». */
export const inCodeText = (where: string[]) =>
  where.length === 1
    ? tr('secreto escrito en su código: {where}', { where: where[0] })
    : tr('{n} secretos escritos en su código: {where}', { n: where.length, where: where.join(', ') });

/** The secrets it holds, mid-sentence: those a Secrets piece says it keeps, and those written in its code. */
export const keyText = (h: Pick<NodeHealth, 'secrets' | 'codeSecrets'>) =>
  [h.secrets ? tr('guarda {secrets}', { secrets: h.secrets }) : '', h.codeSecrets?.length ? inCodeText(h.codeSecrets) : '']
    .filter(Boolean)
    .join('; ');

/** What threatens it: open threats, suggestions nobody modelled, its auth, the secrets it holds. */
function riskWords(h?: NodeHealth, old?: boolean): string[] {
  if (!h) return [];
  const open = h.threats.filter((r) => r.status === 'open').length;
  return [
    open ? plural(open, tr('amenaza abierta'), tr('amenazas abiertas')) : '',
    h.suggested.length
      ? plural(h.suggested.length, tr('amenaza sugerida sin modelar'), tr('amenazas sugeridas sin modelar'))
      : '',
    h.auth ? authText(h.auth, old) : '',
    keyText(h),
  ];
}

/** A count as a figure: «13,8 %», «—» when there is nothing to count. */
export const pctText = (c?: { covered: number; total: number }) => (c?.total ? `${pct(c)} %` : '—');
