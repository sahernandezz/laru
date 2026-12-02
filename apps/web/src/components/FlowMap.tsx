/**
 * A test on the map: every piece it went through as a card of what it did there (what it was asked, how long it took,
 * what it stored, when it was busy), the edges it used, each a button that picks its message. As the flow advances the map goes
 * with it: it lights what is happening, dims the rest, and says it in words. A map of what is expected (a
 * flow that never ran) has no such numbers: its pieces are plain.
 */
import { Server, User } from 'lucide-react';
import { memo, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { Exchange, Indexed, MapNode, Trace } from '../api.ts';
import { bestWay } from '../lib/diagramView.ts';
import { KIND, plural, secs } from '../lib/es.ts';
import { pieceRuns, type PieceRun } from '../lib/flowStats.ts';
import { tr } from '../lib/i18n.ts';
import { stillness } from '../lib/panZoom.ts';
import { layout, type FlowEdge, type Layout, type Lit, type MapEdge } from '../lib/sysmap.ts';
import { EdgeLabel, fitText, ICON, MapCanvas, NodeBox } from './MapCanvas.tsx';
import { TechIcon } from './TechIcon.tsx';

const KIND_LEGEND: Array<[string, string]> = [['call', tr('llamada')], ['event', tr('evento')], ['store', tr('almacén')], ['observed', tr('no está en el código')]];
/** The dash patterns of a map's edges, said in words: colour never says it alone. */
const EdgeLegend = ({ extra }: { extra?: ReactNode }) => (
  <>
    {KIND_LEGEND.map(([k, label]) => <span key={k}><svg className="lg" width="22" height="8" aria-hidden="true"><path d="M1 4H21" className={`e ${k}`} /></svg>{label}</span>)}
    {extra}
  </>
);

/** The most packets that run on a map at once: more than this is a swarm, not a path. */
export const MAX_PACKETS = 24;
const CARD = { w: 204, h: 118 }, BARS = 44;

/** The map of a page: its pieces and its edges, each with room for the widest label any of its tests gives it. */
export interface Arch { sub: Indexed; edges: MapEdge[]; pieces: MapNode[] }

const many = (n: number, one: string, more: string): [string, string] => { const [num, ...word] = plural(n, one, more).split(' '); return [num, word.join(' ')]; };
/** The number a card opens with: what that piece is for. */
function headline(node: MapNode, r: PieceRun): [string, string] {
  if (node.kind === 'actor') return many(r.sent, tr('petición enviada'), tr('peticiones enviadas'));
  if (r.reads + r.writes) return many(r.reads + r.writes, tr('consulta'), tr('consultas'));
  if (node.type === 'datastore') return many(r.got + r.sent, tr('mensaje'), tr('mensajes'));
  if (node.type === 'external') return many(r.got, tr('llamada'), tr('llamadas'));
  return many(r.got, tr('petición'), tr('peticiones'));
}
/** Under it: how long it took to answer, what it read and wrote, whom it asked. */
function detail(node: MapNode, r: PieceRun): string {
  const ms = (n: number) => (n ? secs(n) : tr('< 1 ms')), took = r.p95 === undefined ? '' : `p50 ${ms(r.p50!)} · p95 ${ms(r.p95)}`;
  if (r.reads + r.writes) return [r.reads ? tr('{n} lee', { n: r.reads }) : '', r.writes ? tr('{n} escribe', { n: r.writes }) : '', r.p95 === undefined ? '' : `p95 ${ms(r.p95)}`].filter(Boolean).join(' · ');
  if (node.kind === 'actor') return r.got ? plural(r.got, tr('aviso recibido'), tr('avisos recibidos')) : '';
  return took;
}

/** When a piece was busy along the test: a bar per stretch of it, taller the more messages, red where one went wrong. */
const Strip = memo(function Strip({ marks, total }: { marks: PieceRun['marks']; total: number }) {
  const bars = useMemo(() => {
    const out = Array.from({ length: BARS }, () => ({ n: 0, bad: false, kinds: new Map<Exchange['kind'], number>() }));
    for (const m of marks) { const b = out[Math.min(BARS - 1, Math.max(0, Math.floor((m.t / total) * BARS)))]; b.n++; b.bad ||= m.bad; b.kinds.set(m.kind, (b.kinds.get(m.kind) ?? 0) + 1); }
    return out;
  }, [marks, total]);
  const most = Math.max(1, ...bars.map((b) => b.n));
  return <>{bars.map((b, i) => b.n > 0 && <rect key={i} className={b.bad ? 'bad' : `k-${[...b.kinds].sort((x, y) => y[1] - x[1])[0][0]}`} x={i * 4} width={3} y={18 - 3 - 13 * Math.sqrt(b.n / most)} height={3 + 13 * Math.sqrt(b.n / most)} rx={1} />)}</>;
});

const FONT = '600 14px Geist, ui-sans-serif, system-ui, sans-serif';
function Card({ node, x, y, run, g, on, dim, hot, total, now, onFocus }: { node: MapNode; x: number; y: number; run?: PieceRun; g?: Indexed | null; on: boolean; dim: boolean; hot: boolean; total: number; now?: number; onFocus: (id: string | null) => void }) {
  const Icon = node.kind === 'actor' ? User : ICON[node.type] ?? Server, kind = node.kind === 'actor' ? tr('actor') : KIND[node.kind ?? ''] ?? node.kind ?? '';
  const [num, word] = run ? headline(node, run) : ['', ''], tops = run?.top.slice(0, 2) ?? [], said = run ? [node.name, kind, `${num} ${word}`, detail(node, run), run.errors ? tr('{n} con error', { n: run.errors }) : '', ...run.top.slice(0, 8).map(([t, n]) => `${t}: ${n}`)].filter(Boolean).join('\n') : node.name;
  return (
    <li className={['fm-card', !on && 'untouched', dim && 'dim', hot && 'hot', run?.errors && 'bad'].filter(Boolean).join(' ')} data-node={node.id} style={{ left: x, top: y, width: CARD.w, height: CARD.h }} title={said} onPointerEnter={() => onFocus(node.id)} onPointerLeave={() => onFocus(null)}>
      <div className="fm-h"><TechIcon g={g} node={node} size={18} fallback={Icon} /><b>{fitText(node.name, FONT, 150)}</b></div>
      {on && run ? (
        <>
          <div className="fm-n"><strong>{num}</strong> {word}{run.errors > 0 ? <span className="mc-chip err">{tr('{n} con error', { n: run.errors })}</span> : <span className="fm-kind">{run.mock ? tr('mock') : kind}</span>}</div>
          <div className="fm-d">{detail(node, run) || tops.map(([t]) => t).join(', ')}</div>
          <div className="fm-top">{detail(node, run) ? tops.map(([t, n]) => <span key={t} className="mono"><span>{t}</span>{n > 1 ? ` ${n}` : ''}</span>) : null}</div>
          <svg className="fm-strip" viewBox={`0 0 ${BARS * 4} 18`} preserveAspectRatio="none" aria-hidden="true"><Strip marks={run.marks} total={total} />{now !== undefined && now > 0 && <line className="now" x1={Math.min(1, now / total) * BARS * 4} x2={Math.min(1, now / total) * BARS * 4} y1="0" y2="18" />}</svg>
        </>
      ) : <div className="fm-d">{tr('no lo usó')}</div>}
    </li>
  );
}

export function FlowMap({ arch, lit, trace, sel, hot, path, onPick, follow, expected, g, now, total }: {
  arch: Arch; lit: Pick<Lit, 'edges' | 'nodes' | 'quiet'>; sel?: string; hot?: Set<string>; g?: Indexed | null;
  /** the test itself: what each piece did in it */
  trace?: Pick<Trace, 'participants' | 'exchanges'>;
  /** «Paso a paso»: the exchanges the current hop came through */
  path?: Set<string>; onPick?: (e: FlowEdge) => void; expected?: boolean;
  /** where the flow is: the messages it is at (the last of them, the main one) and what happens, in words; none while it rests */
  follow?: { ids: Set<string>; main?: string; say?: ReactNode };
  /** where the clock is, and how long the test lasted */
  now?: number; total?: number;
}) {
  const [room, setRoom] = useState({ w: 0, h: 0 }), [focus, setFocus] = useState<string | null>(null), [found, setFound] = useState<string[]>([]);
  const cards = Boolean(trace), floor = cards ? 0.42 : undefined;
  // across when it reads whole in its frame; else down, when that comes out larger
  const { own, turned } = useMemo(() => {
    const lay = (dir: 'LR' | 'TB') => layout(arch.sub, arch.edges, { keep: true, bands: true, dir, ...(cards ? { size: CARD, gap: dir === 'TB' ? 48 : 64, row: dir === 'TB' ? 44 : 26, words: 124 } : {}) });
    let down: Layout | undefined;
    return { own: lay('LR'), turned: () => (down ??= lay('TB')) };
  }, [arch, cards]);
  const lay = useMemo(() => { const of = (l: Layout) => ({ l, w: l.width, h: l.height }); return bestWay(of(own), () => of(turned()), room).l; }, [own, turned, room]);
  const runs = useMemo(() => (trace ? pieceRuns(trace) : undefined), [trace]);

  const name = (id: string) => lay.nodes.find((p) => p.node.id === id)?.node.name ?? id;
  const col = new Map(lay.nodes.map((p) => [p.node.id, p]));
  // Column by column, top to bottom: the order they are seen is the order the keyboard takes.
  const all = [...lay.edges].sort((a, b) => (col.get(a.from)?.col ?? 0) - (col.get(b.from)?.col ?? 0) || (col.get(a.from)?.y ?? 0) - (col.get(b.from)?.y ?? 0) || a.end[1] - b.end[1]);
  const edges = all.flatMap((e) => { const f = lit.edges.get(e.id); return f ? [{ ...e, ...f, d: e.d, box: e.box }] : []; });
  const dim = all.filter((e) => !lit.edges.has(e.id));
  const selEdge = sel ? edges.find((e) => e.ex.includes(sel)) : undefined;
  const bad = edges.filter((e) => e.bad).length;
  const words = (e: Pick<FlowEdge, 'kind' | 'n' | 'label'>) => (e.kind === 'call' && e.n ? e.label.replace(/^\d+/, plural(e.n, tr('petición'), tr('peticiones'))) : e.label).replaceAll(' · ', ', ');
  const said = (e: FlowEdge) => `${name(e.from)} a ${name(e.to)}${e.label ? `: ${words(e)}` : ''}`;
  const used = arch.pieces.filter((p) => lit.nodes.has(p.id));
  const onPath = (e: FlowEdge) => Boolean(path && e !== selEdge && e.ex.some((id) => path.has(id)));
  const isNow = (e: FlowEdge) => Boolean(hot && e.ex.some((id) => hot.has(id)));

  // what is lit: where the flow is (its connections and the way they came), a piece under the pointer with what it talked to, or what the search finds
  const at = follow ? edges.filter((e) => e.ex.some((id) => follow.ids.has(id))) : [], near = focus ? new Set([focus, ...edges.filter((e) => e.from === focus || e.to === focus).flatMap((e) => [e.from, e.to])]) : null;
  const light = at.length ? new Set(at.flatMap((e) => [e.from, e.to])) : found.length ? new Set(found) : near;
  const faded = (e: MapEdge) => Boolean(at.length ? !at.some((x) => x.id === e.id) : focus ? e.from !== focus && e.to !== focus : light && !(light.has(e.from) && light.has(e.to)));
  const told = follow?.main ? at.find((e) => e.ex.includes(follow.main!)) : undefined;
  const packets = edges.filter((e) => e !== told && (isNow(e) || onPath(e) || at.includes(e))).slice(0, MAX_PACKETS);
  return (
    <div className="flow-map">
      <MapCanvas lay={lay} label={tr('{p0}: {length} de {plural} usadas, {plural2}{p4}', { p0: expected ? tr('Mapa esperado del flujo') : tr('Mapa del flujo'), length: used.length, plural: plural(arch.pieces.length, tr('pieza'), tr('piezas')), plural2: plural(edges.length, tr('conexión'), tr('conexiones')), p4: bad ? `, ${bad} ${bad === 1 ? tr('falló') : tr('fallaron')}` : '' })} keep={follow ? undefined : selEdge?.to} floor={floor}
        onRoom={(w, h) => setRoom((r) => (r.w === w && r.h === h ? r : { w, h }))} onFound={setFound} follow={cards ? { look: [...new Set(at.flatMap((e) => [e.from, e.to]))], say: follow?.say, at: (now ?? 0) / Math.max(1, total ?? 1) } : undefined}
        legend={<EdgeLegend extra={expected ? <span>{tr('«esperado»: lo dice el código; ningún run lo ha visto')}</span> : <><span><span className="err-ink">{tr('rojo y «falló»')}</span>{tr(': el salto que falló')}</span>{cards && <span>{tr('barras de una tarjeta: cuándo trabajó esa pieza')}</span>}<span>{tr('atenuado y «no lo usó»: esta prueba no pasó por ahí')}</span></>} />}
        overlay={cards ? <ul className="fm-cards" role="list">{lay.nodes.map(({ node, x, y }) => <Card key={node.id} node={node} x={x} y={y} run={runs!.get(node.id)} g={g} on={lit.nodes.has(node.id) || node.kind === 'actor'} dim={Boolean(light && !light.has(node.id))} hot={edges.some((e) => isNow(e) && (e.from === node.id || e.to === node.id))} total={Math.max(1, total ?? 1)} now={now} onFocus={setFocus} />)}</ul> : undefined}>
        <g aria-hidden="true">{dim.map((e) => <path key={e.id} d={e.d} className={`e ${e.kind} dim`} />)}</g>
        {expected || !onPick ? (
          <g aria-hidden="true">{edges.map((e) => <path key={e.id} d={e.d} className={`e ${e.kind} ${expected ? 'expected' : 'flow'}${faded(e) ? ' dim' : ''}`} markerEnd="url(#arrow)" />)}</g>
        ) : edges.map((e) => {
          const isSel = e === selEdge, strong = isSel || isNow(e) || onPath(e) || at.includes(e);
          return (
            <g key={e.id} className={faded(e) ? 'fe dim' : 'fe'} role="button" tabIndex={0} aria-pressed={isSel} aria-label={said(e)} onClick={() => onPick(e)}
              onKeyDown={(k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); k.stopPropagation(); onPick(e); } }}>
              <path d={e.d} className="hit" />
              <path d={e.d} className={['e', e.kind, 'flow', e.bad && 'bad', !e.inMap && 'observed', lit.quiet.has(e.id) && 'derived', (isNow(e) || at.includes(e)) && 'now', onPath(e) && 'path', isSel && 'sel'].filter(Boolean).join(' ')} markerEnd={`url(#${e.bad ? 'arrow-err' : strong ? 'arrow-acc' : 'arrow'})`} />
            </g>
          );
        })}
        {/* the traffic of the test runs along every edge it used; a packet, on the ones a message is on now (playing or stepping) */}
        {!expected && <g aria-hidden="true">{edges.map((e) => <path key={e.id} d={e.d} className={`mc-flow t${e.n > 20 ? 14 : e.n > 4 ? 22 : 40}${e.kind === 'event' ? ' ev' : ''}${e.bad ? ' g-bad' : ''}${faded(e) ? ' dim' : ''}`} />)}</g>}
        <g aria-hidden="true">{packets.map((e) => (
          <circle key={e.id} className="packet" r={4}><animateMotion dur={`${Math.max(0.8, Math.min(2.2, 0.8 + (e.d.length / 600)))}s`} repeatCount="indefinite" path={e.d} /></circle>
        ))}</g>
        {told && !stillness() && <circle key={told.id} className="packet told" r={6} style={{ '--c': told.bad ? 'var(--err)' : 'var(--accent)' } as CSSProperties}><animateMotion dur="1.15s" repeatCount="indefinite" path={told.d} /></circle>}
        {/* Labels over the lines, each stopping its own; each picks its edge too (the edge itself says it). */}
        <g aria-hidden="true">{edges.map((e) => (
          <g key={e.id} className={faded(e) ? 'fe-l dim' : 'fe-l'} onClick={() => onPick?.(e)}><EdgeLabel e={e} className={`${e.bad ? 'bad' : ''}${e === selEdge || onPath(e) || isNow(e) ? ' hot' : ''}`} /></g>
        ))}</g>
        {!cards && lay.nodes.map(({ node, x, y }) => {
          const on = lit.nodes.has(node.id) || node.kind === 'actor';
          return <NodeBox key={node.id} g={g} node={node} x={x} y={y} className={on ? 'static' : 'static untouched'} sub={!on ? (expected ? tr('no lo usaría') : tr('no lo usó')) : node.kind === 'actor' ? tr('actor') : KIND[node.kind ?? ''] ?? node.kind ?? ''} />;
        })}
      </MapCanvas>
    </div>
  );
}
