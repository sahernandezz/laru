/**
 * The architecture, drawn: every piece a card that says how it stands, every edge what it carries and the traffic the
 * runs saw (points that run along it, faster while a run is live), and three ways of showing the same drawing: all of
 * it, its quality, or the security system of the architecture (SecurityLayer.tsx). On a phone, the same cards as a
 * list, and the drawing behind a button.
 */
import { FlaskConical, LayoutDashboard, Network, ShieldCheck } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { EnvSummary, FlowInfo, Indexed, MapNode, Seen, SystemHealth } from '../api.ts';
import { MapCanvas } from './MapCanvas.tsx';
import { Edges } from './MapEdges.tsx';
import { cardModels, type CardModel } from './cards.ts';
import { gateLine, NodeCard } from './NodeCard.tsx';
import { gatesOf, rowsOut, SecurityLayer, type Gate } from './SecurityLayer.tsx';
import { Origin, Segmented } from './ui.tsx';
import { plural } from '../lib/es.ts';
import { href } from '../lib/route.ts';
import { edgesOf, groupsOf, layout, type EdgeKind, type Layout, type MapEdge } from '../lib/sysmap.ts';
import { capaQuery, edgeProtocol, haloNodes, speaks, type Capa, type GateTone } from '../lib/system.ts';
import { tr } from '../lib/i18n.ts';

/** What a hover or a focus lights: a card and its neighbours, or the pieces a number is about. */
export interface Spot {
  nodes: Set<string>;
  focus?: string;
}
type Lay = Layout<MapEdge>;

const KIND_LABEL: Record<EdgeKind, string> = {
  call: tr('Llamadas HTTP'),
  event: tr('Eventos'),
  store: tr('Almacenes y externos'),
};
const SIZE = { w: 200, h: 116 };
export const CAPA_OPTIONS: Array<{ key: Capa; label: ReactNode }> = [
  {
    key: 'todo',
    label: (
      <>
        <LayoutDashboard size={14} aria-hidden="true" />
        {tr('Todo')}
      </>
    ),
  },
  {
    key: 'calidad',
    label: (
      <>
        <FlaskConical size={14} aria-hidden="true" />
        {tr('Calidad')}
      </>
    ),
  },
  {
    key: 'seguridad',
    label: (
      <>
        <ShieldCheck size={14} aria-hidden="true" />
        {tr('Seguridad')}
      </>
    ),
  },
];

/** A phone's width: the drawing gives way to its cards as a list. */
const PHONE = '(max-width: 600px)';
const onPhone = (f: () => void) => {
  const q = matchMedia(PHONE);
  q.addEventListener('change', f);
  return () => q.removeEventListener('change', f);
};
const useNarrow = () =>
  useSyncExternalStore(
    onPhone,
    () => matchMedia(PHONE).matches,
    () => false,
  );

const LEGEND = (
  <>
    <span className="ly ly-a">
      <i className="mc-lg-dots" />
      {tr('Los puntos que corren son el tráfico que vieron los runs')} · {tr('las líneas atenuadas son deducidas')} ·{' '}
      {tr('anillo: líneas que ejecutan sus pruebas (referencia de Laru: verde desde 80 %, ámbar desde 50 %)')}
    </span>
    <span className="ly ly-q">
      <i className="mc-lg-q" />
      {tr('Línea verde: los flujos que pasan por ella pasaron en su último run; roja: uno falló')} ·{' '}
      {tr('anillo: líneas que ejecutan sus pruebas (referencia de Laru: verde desde 80 %, ámbar desde 50 %)')}
    </span>
    <span className="ly ly-s">
      {tr('Candado: dónde una conexión sale del sistema o entra desde Internet')} ·{' '}
      {tr('rojo: amenaza abierta sin mitigación escrita')} ·{' '}
      {tr('ámbar: abierta menor, sugerida sin modelar o solo documentada')} · {tr('verde: todo mitigado o aceptado')} ·{' '}
      {tr('gris: sin modelar ni medir')}
    </span>
  </>
);

/**
 * The layout, once per map and set of pieces: every edge labelled with what it carries first, so the layout keeps room
 * for it; a store or an external with no edge placed only when it has something to say.
 */
function useArchitecture(g: Indexed, sys: SystemHealth | null | undefined, sel?: MapNode) {
  const all = useMemo(() => edgesOf(g).map((e) => ({ ...e, label: edgeProtocol(g, e) })), [g]);
  const kept = useMemo(
    () =>
      g.map.nodes
        .filter((n) => (n.type === 'datastore' || n.type === 'external') && speaks(sys, n.id))
        .map((n) => n.id)
        .join('\n'),
    [g, sys],
  );
  const lone = sel && !all.some((e) => e.from === sel.id || e.to === sel.id) ? sel.id : undefined;
  const lay = useMemo(() => {
    const k = new Set(kept.split('\n'));
    return layout(g, all, { bands: true, sel: lone, keep: (n) => k.has(n.id), size: SIZE, gap: 88, left: 72 });
  }, [g, all, kept, lone]);
  const apps = useMemo(() => groupsOf(g, all).of, [g, all]);
  return { all, lay, apps };
}

interface ToolbarProps {
  capa: Capa;
  onCapa: (c: Capa) => void;
  show: Record<EdgeKind, boolean>;
  onShow: (k: EdgeKind) => void;
  derived: boolean;
  onDerived: () => void;
  projects: string[];
  project: string;
  onProject: (p: string) => void;
}

/** The layer, then which connections show, then the project when there are several. */
function Toolbar(p: ToolbarProps) {
  return (
    <div className="mc-toolbar">
      <Segmented label={tr('Capa')} value={p.capa} onChange={p.onCapa} options={CAPA_OPTIONS} className="seg mc-capa" />
      <div className="mc-filters" role="group" aria-label={tr('Qué conexiones se ven')}>
        {(Object.keys(KIND_LABEL) as EdgeKind[]).map((k) => (
          <button key={k} type="button" className="btn sm" aria-pressed={p.show[k]} onClick={() => p.onShow(k)}>
            <svg className="lg" width="22" height="8" aria-hidden="true">
              <path
                d="M1 4H21"
                style={{
                  stroke: 'currentColor',
                  strokeWidth: 1.5,
                  strokeDasharray: k === 'event' ? '5 4' : k === 'store' ? '1.5 3.5' : undefined,
                }}
              />
            </svg>
            {KIND_LABEL[k]}
          </button>
        ))}
        <button type="button" className="btn sm" aria-pressed={p.derived} onClick={p.onDerived}>
          <Origin of="derived" label={false} />
          {tr('Deducidas')}
        </button>
        {p.projects.length > 1 && (
          <Segmented
            label={tr('Proyecto')}
            value={p.project}
            onChange={p.onProject}
            options={[{ key: '', label: tr('Todos') }, ...p.projects.map((x) => ({ key: x, label: x }))]}
          />
        )}
      </div>
    </div>
  );
}

/** What a phone's card adds in words, for what the drawing says in lines: where it connects, and in «Seguridad», its gates. */
function linesOf(
  g: Indexed,
  id: string,
  edges: MapEdge[],
  gates: Gate[],
  sys: SystemHealth | null | undefined,
  capa: Capa,
) {
  const out = edges.filter((e) => e.from === id).map((e) => `→ ${g.nodes.get(e.to)?.name ?? e.to} · ${e.label}`);
  if (capa !== 'seguridad') return out;
  return [
    ...out,
    ...gates
      .filter((x) => x.from === id)
      .map((x) => {
        const r = rowsOut(sys, x.from, x.to);
        return gateLine(g.nodes.get(x.to)?.name ?? x.to, x.tone, r.rows, r.sug);
      }),
  ];
}

/** The cards in reading order: column by column, top to bottom (the order of the tab key too). */
const readingOrder = (lay: Lay) => [...lay.nodes].sort((a, b) => a.col - b.col || a.y - b.y);

export interface SystemMapProps {
  g: Indexed;
  capa: Capa;
  onCapa: (c: Capa) => void;
  sel?: MapNode;
  sys?: SystemHealth | null;
  flows?: FlowInfo[];
  seen?: Seen;
  envs?: EnvSummary[];
  live: Set<string>;
  spot: Spot | null;
  onSpot: (s: Spot | null) => void;
  projects: string[];
  project: string;
  onProject: (p: string) => void;
  onClose: () => void;
  intro: boolean;
  foot?: ReactNode;
}

/** Plays the edges' draw-in once when the page's intro starts, and pauses every animation while the drawing is offscreen. */
function useMotion(intro: boolean) {
  const [drawing, setDrawing] = useState(false);
  useEffect(() => {
    if (intro) setDrawing(true);
  }, [intro]);
  useEffect(() => {
    if (!drawing) return;
    const t = setTimeout(() => setDrawing(false), 1400);
    return () => clearTimeout(t);
  }, [drawing]);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver !== 'function') return;
    const io = new IntersectionObserver(([x]) =>
      x.isIntersecting ? el.removeAttribute('data-still') : el.setAttribute('data-still', ''),
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { drawing, root };
}

/** What is lit: a hover or a focus first, else the selected piece and its neighbours; and a card's light as a stable function. */
function useLight(shown: MapEdge[], spot: Spot | null, sel: MapNode | undefined, onSpot: (s: Spot | null) => void) {
  const focus = spot?.focus ?? (spot ? undefined : sel?.id);
  const lit =
    spot && !spot.focus
      ? spot.nodes
      : focus
        ? new Set([focus, ...shown.filter((e) => e.from === focus || e.to === focus).flatMap((e) => [e.from, e.to])])
        : null;
  const hot = (e: MapEdge) => (focus ? e.from === focus || e.to === focus : Boolean(lit?.has(e.from) && lit.has(e.to)));
  // a stable function for every card: a hover re-renders only the cards whose light changes
  const spotRef = useRef(onSpot);
  spotRef.current = onSpot;
  const [setFocus] = useState(
    () => (id: string | null) => spotRef.current(id ? { nodes: new Set([id]), focus: id } : null),
  );
  return { lit, hot, setFocus };
}

/** The cards' models, the gates and the halos: computed once per change of the data, never per hover. */
function useCards(p: SystemMapProps, lay: Lay) {
  const { g, sys, flows, capa } = p;
  const gates = useMemo(() => gatesOf(lay, g, sys, flows), [lay, g, sys, flows]);
  const exits = useMemo(() => {
    const m = new Map<string, Array<{ to: string; tone: GateTone }>>();
    for (const x of gates.filter((y) => y.from !== 'internet'))
      m.set(x.from, [...(m.get(x.from) ?? []), { to: g.nodes.get(x.to)?.name ?? x.to, tone: x.tone }]);
    return m;
  }, [gates, g]);
  const several = g.map.repos.length > 1 || p.projects.length > 1;
  const models = useMemo(
    () => cardModels({ g, sys, flows, envs: p.envs, seen: p.seen, several, exits }),
    [g, sys, flows, p.envs, p.seen, several, exits],
  );
  const halos = useMemo(() => new Set(haloNodes(sys, flows, g, capa)), [sys, flows, g, capa]);
  const gateTo = useMemo(
    () => new Map(gates.filter((x) => x.from !== 'internet').map((x) => [`${x.from}>${x.to}`, x.tone])),
    [gates],
  );
  return { gates, models, halos, gateTo };
}

interface CardCtx {
  p: SystemMapProps;
  lay: Lay;
  models: Map<string, CardModel>;
  halos: Set<string>;
  lit: Set<string> | null;
  onSpot: (id: string | null) => void;
  lines: (id: string) => string[];
}

/** A piece as its card, on the drawing or in the phone's list. */
function cardOf(c: CardCtx, n: Lay['nodes'][number], list?: boolean) {
  const m = c.models.get(n.node.id),
    { p } = c;
  if (!m) return null;
  const at = { x: n.x, y: n.y, w: c.lay.nw, h: c.lay.nh, col: n.col };
  const state = {
    sel: p.sel?.id === n.node.id,
    dim: Boolean(c.lit && !c.lit.has(n.node.id)),
    halo: c.halos.has(n.node.id),
  };
  const to = href('map', n.node.id) + capaQuery(p.capa);
  return (
    <NodeCard
      key={n.node.id}
      m={m}
      {...at}
      {...state}
      to={to}
      arch={p.sys?.architecture ?? null}
      onSpot={c.onSpot}
      descId={`mc-w-${n.node.id}`}
      g={p.g}
      list={list}
      lines={list ? c.lines(n.node.id) : undefined}
    />
  );
}

interface View {
  lay: Lay;
  order: Lay['nodes'];
  card: (n: Lay['nodes'][number], list?: boolean) => ReactNode;
  gates: Gate[];
  shown: Lay['edges'];
  gateTo: Map<string, GateTone>;
  lit: Set<string> | null;
  hot: (e: MapEdge) => boolean;
  drawing: boolean;
  apps: Map<string, string>;
}

/** The drawing: the canvas with its cards over it, the security layer under them in «Seguridad», and the edges. */
function Drawing({ p, v }: { p: SystemMapProps; v: View }) {
  const { lay, gates, shown } = v;
  const label = tr('Mapa del sistema, {plural}', { plural: plural(lay.nodes.length, tr('pieza'), tr('piezas')) });
  const overlay = (
    <ul className="mc-cards" role="list">
      {v.order.map((n) => v.card(n))}
    </ul>
  );
  const guarded = gates.filter((x) => x.from === 'internet' || shown.some((e) => e.from === x.from && e.to === x.to));
  return (
    <MapCanvas
      lay={lay}
      label={label}
      keep={p.sel?.id}
      onBackground={p.onClose}
      className={p.sel ? 'with-sheet' : undefined}
      legend={LEGEND}
      overlay={overlay}
    >
      {p.capa === 'seguridad' && <SecurityLayer lay={lay} gates={guarded} />}
      <Edges
        g={p.g}
        lay={lay}
        shown={shown}
        flows={p.flows}
        seen={p.seen}
        live={p.live}
        gateTo={v.gateTo}
        lit={v.lit}
        hot={v.hot}
        drawing={v.drawing}
        apps={v.apps}
      />
    </MapCanvas>
  );
}

export function SystemMap(p: SystemMapProps) {
  const { g, capa, sel, sys } = p;
  const [show, setShow] = useState<Record<EdgeKind, boolean>>({ call: true, event: true, store: true });
  const [derived, setDerived] = useState(true),
    [open, setOpen] = useState(false);
  const narrow = useNarrow(),
    { drawing, root } = useMotion(p.intro);
  const { all, lay, apps } = useArchitecture(g, sys, sel);
  const visible = (e: MapEdge) => show[e.kind] && (derived || e.origin !== 'derived');
  const shown = lay.edges.filter(visible);
  const { gates, models, halos, gateTo } = useCards(p, lay);
  const { lit, hot, setFocus } = useLight(shown, p.spot, sel, p.onSpot);
  const order = readingOrder(lay);
  const ctx: CardCtx = {
    p,
    lay,
    models,
    halos,
    lit,
    onSpot: setFocus,
    lines: (id) => linesOf(g, id, all.filter(visible), gates, sys, capa),
  };
  const card = (n: Lay['nodes'][number], list?: boolean) => cardOf(ctx, n, list);
  const view: View = { lay, order, card, gates, shown, gateTo, lit, hot, drawing, apps };
  const drawingEl = <Drawing p={p} v={view} />;
  const toolbar = {
    capa,
    onCapa: p.onCapa,
    show,
    derived,
    projects: p.projects,
    project: p.project,
    onProject: p.onProject,
  };
  return (
    <section className={`mc-diagram${p.intro ? ' mc-intro' : ''}`} ref={root} aria-label={tr('La arquitectura')}>
      <Toolbar
        {...toolbar}
        onShow={(k) => setShow((s) => ({ ...s, [k]: !s[k] }))}
        onDerived={() => setDerived((d) => !d)}
      />
      {narrow ? (
        <>
          <CardList
            lay={lay}
            order={order}
            card={card}
            sel={sel}
            lit={lit}
            open={open}
            onOpen={() => setOpen((x) => !x)}
          />
          {open && drawingEl}
        </>
      ) : (
        drawingEl
      )}
      {p.foot}
    </section>
  );
}

/** On a phone: the cards as a list, under the column each sits in, and the drawing behind a button. */
function CardList({
  lay,
  order,
  card,
  sel,
  lit,
  open,
  onOpen,
}: {
  lay: Lay;
  order: Lay['nodes'];
  card: (n: Lay['nodes'][number], list?: boolean) => ReactNode;
  sel?: MapNode;
  lit: Set<string> | null;
  open: boolean;
  onOpen: () => void;
}) {
  const cols = [...lay.columns].sort((a, b) => b.x - a.x);
  const groups = [...Map.groupBy(order, (n) => cols.find((c) => c.x <= n.x && c.title)?.title ?? '')];
  // with a piece open, the list keeps it and its neighbours
  const kept = (id: string) => !sel || !lit || lit.has(id);
  return (
    <div className="mc-list">
      {groups.map(([title, ns]) => (
        <section key={title} aria-label={title}>
          <h3 className="mc-col-h">{title}</h3>
          <ul className="mc-cards list" role="list">
            {ns.filter((n) => kept(n.node.id)).map((n) => card(n, true))}
          </ul>
        </section>
      ))}
      <button type="button" className="btn sm mc-reveal" aria-expanded={open} onClick={onOpen}>
        <Network />
        {open ? tr('Ocultar el diagrama') : tr('Ver el diagrama')}
      </button>
    </div>
  );
}
