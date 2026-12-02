/**
 * The edges of the architecture: each line with its arrow (coloured by the flows over it in «Calidad»), the points of the
 * traffic the runs saw running along it, its draw-in once per page load, and its short label over it. Its long form, with
 * how much of it the runs saw and the flows over it, is its tooltip; the sheets' «Conexiones» are its list equivalent.
 */
import type { FlowInfo, Indexed, Seen } from '../api.ts';
import { EdgeLabel } from './MapCanvas.tsx';
import { plural } from '../lib/es.ts';
import { ACTORS, NO_GROUP, SHARED, type EdgeKind, type Layout, type MapEdge } from '../lib/sysmap.ts';
import { edgeQuality, edgeTraffic, particleGap, type GateTone } from '../lib/system.ts';
import { tr } from '../lib/i18n.ts';

type Lay = Layout<MapEdge>;
type Edge = Lay['edges'][number];
/** Past this many, an edge's points stand still: the drawing stays light. */
const MAX_FLOWING = 40;

export interface EdgesProps {
  g: Indexed;
  lay: Lay;
  shown: Edge[];
  flows?: FlowInfo[];
  seen?: Seen;
  live: Set<string>;
  gateTo: Map<string, GateTone>;
  lit: Set<string> | null;
  hot: (e: MapEdge) => boolean;
  drawing: boolean;
  apps: Map<string, string>;
}

/** An edge's long form, for its tooltip: what it carries, how much of it the runs saw, the flows over it. */
function edgeTitle(
  g: Indexed,
  e: Edge,
  t: { n?: number; seen: boolean },
  flows: FlowInfo[] | undefined,
  apps: Map<string, string>,
  across: boolean,
  mock: string | undefined,
) {
  const q = edgeQuality(e, flows);
  const eps =
    e.kind === 'call'
      ? [...new Set(e.facts.map((f) => (g.nodes.get(f.o)?.type === 'endpoint' ? g.nodes.get(f.o)!.name : '')))]
          .filter(Boolean)
          .slice(0, 3)
          .join(', ')
      : '';
  const unit: Record<EdgeKind, [string, string]> = {
    call: [tr('llamada'), tr('llamadas')],
    event: [tr('mensaje'), tr('mensajes')],
    store: [tr('intercambio'), tr('intercambios')],
  };
  const seen =
    (t.n !== undefined
      ? tr('{n} en los últimos runs', { n: plural(t.n, ...unit[e.kind]) })
      : t.seen
        ? tr('visto en los últimos runs')
        : tr('ningún run lo vio')) + (t.seen && mock ? ` ${tr('a su mock ({mock})', { mock })}` : '');
  const over =
    q.passed + q.failed
      ? `${plural(q.passed + q.failed, tr('flujo pasó por aquí en su último run'), tr('flujos pasaron por aquí en su último run'))}${q.failed ? `, ${plural(q.failed, tr('falló'), tr('fallaron'))}` : ''}`
      : '';
  const a = apps.get(e.from),
    b = apps.get(e.to);
  return [
    `${g.nodes.get(e.from)?.name} → ${g.nodes.get(e.to)?.name}`,
    e.label,
    eps,
    seen,
    over,
    e.origin === 'derived' ? tr('deducido') : tr('extraído'),
    across ? tr('entre proyectos') : '',
    a && b && a !== b ? tr('de {a} a {b}', { a, b }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The edges: each line with its arrow, the points of its traffic, its draw-in once, and its short label over it. */
export function Edges({ g, lay, shown, flows, seen, live, gateTo, lit, hot, drawing, apps }: EdgesProps) {
  const named = (x?: string) => Boolean(x) && ![ACTORS, NO_GROUP, SHARED].includes(x!);
  const xapp = (e: MapEdge) =>
    lay.bands.length > 0 && named(apps.get(e.from)) && named(apps.get(e.to)) && apps.get(e.from) !== apps.get(e.to);
  const across = (e: MapEdge) => {
    const a = g.nodes.get(e.from)?.repo,
      b = g.nodes.get(e.to)?.repo;
    return Boolean(a && b && a !== b);
  };
  const traffic = new Map(shown.map((e) => [e.id, edgeTraffic(e, g, seen, flows)]));
  // what the runs sent to an external went to Laru's mock of it, not to the real one
  const mockOf = (e: Edge) => {
    const to = g.nodes.get(e.to);
    return to?.type === 'external' ? seen?.targets[to.name]?.mock : undefined;
  };
  const flowing = shown.filter((e) => particleGap(traffic.get(e.id)!)).slice(0, MAX_FLOWING);
  const colOf = new Map(lay.nodes.map((n) => [n.node.id, n.col]));
  // the long form, on the line and on its label alike: the label is where a pointer lands
  const title = (e: Edge) => edgeTitle(g, e, traffic.get(e.id)!, flows, apps, across(e), mockOf(e));
  const cls = (e: Edge) =>
    [
      `e ${e.kind}`,
      e.origin === 'derived' && 'derived',
      across(e) && 'across',
      xapp(e) && 'xapp',
      `q-${edgeQuality(e, flows).tone}`,
      hot(e) ? 'hot' : lit && 'dim',
    ]
      .filter(Boolean)
      .join(' ');
  const flow = (e: Edge) => {
    const gate = gateTo.get(`${e.from}>${e.to}`);
    return [
      `mc-flow t${particleGap(traffic.get(e.id)!)}`,
      e.kind === 'event' && 'ev',
      live.has(e.from) && live.has(e.to) && 'live',
      gate && `g-${gate}`,
      lit && !hot(e) && 'dim',
    ]
      .filter(Boolean)
      .join(' ');
  };
  return (
    <g aria-hidden="true">
      {shown.map((e) => (
        <path key={e.id} d={e.d} className={cls(e)} markerEnd={hot(e) ? 'url(#arrow-acc)' : 'url(#arrow)'}>
          <title>{title(e)}</title>
        </path>
      ))}
      {flowing.map((e) => (
        <path key={`f${e.id}`} d={e.d} className={flow(e)} />
      ))}
      {drawing &&
        shown.map((e) => (
          <path
            key={`d${e.id}`}
            d={e.d}
            pathLength={1}
            className="mc-draw"
            style={{ animationDelay: `${200 + (colOf.get(e.from) ?? 0) * 70}ms` }}
          />
        ))}
      {shown.map((e) => (
        <g key={`l${e.id}`} className={[gateTo.has(`${e.from}>${e.to}`) && 'gated', lit && !hot(e) && 'dim'].filter(Boolean).join(' ') || undefined}>
          {e.box && <title>{title(e)}</title>}
          <EdgeLabel e={e} className={hot(e) ? 'hot' : ''} />
        </g>
      ))}
    </g>
  );
}
