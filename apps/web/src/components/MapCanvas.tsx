/** The frame both maps draw in (the system's and a flow's), and the box a piece is drawn as. */
import { labelSize, piece, STYLE, wrap, type Logo, type SceneNode } from '@laru/diagrams';
import { Database, Globe, Server, type LucideIcon } from 'lucide-react';
import { useMemo, type ReactNode, type SVGProps } from 'react';
import type { Indexed, MapNode } from '../api.ts';
import { midCut } from '../lib/es.ts';
import { tr } from '../lib/i18n.ts';
import { NODE_H, NODE_W, type Layout } from '../lib/sysmap.ts';
import { techOf } from '../lib/tech.ts';
import { Frame, type FrameProps } from './Frame.tsx';
import { useLogos } from './TechIcon.tsx';

export const ICON: Record<string, LucideIcon> = { service: Server, datastore: Database, external: Globe };

/**
 * Past this scale a card's words no longer read (its 14 px name comes out at 12, its 12 px details at 10): a map wider
 * than its frame opens at it, and is moved in; «Verlo entero» shows it whole. One for every map, so none reads smaller.
 */
const READS = 0.85;

/**
 * The frame both maps draw in: the one every diagram is moved in, with the column titles, the bands, the arrowheads and
 * the search of its pieces. `overlay`: HTML drawn over the drawing in map units (the architecture's cards).
 * `onTell`: its connections can be told one by one.
 */
export function MapCanvas({ lay, label, keep, onBackground, className, legend, overlay, onTell, onFound, onRoom, follow, mini, floor = READS, children }: { lay: Layout; label: string; keep?: string; onBackground?: () => void; className?: string; legend?: ReactNode; overlay?: ReactNode; children: ReactNode } & Pick<FrameProps, 'onTell' | 'onFound' | 'onRoom' | 'floor' | 'follow' | 'mini'>) {
  const drawn = useMemo(() => ({
    nodes: lay.nodes.map((n) => ({ id: n.node.id, name: n.node.name, x: n.x, y: n.y, w: lay.nw, h: lay.nh })), edges: lay.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, label: e.label })),
    groups: lay.bands.map((b) => ({ id: `band:${b.title}`, name: b.title, x: 6, y: b.y, w: lay.width - 12, h: b.h })),
  }), [lay]);
  const size = useMemo(() => ({ w: lay.width, h: lay.height }), [lay.width, lay.height]);
  return (
    <div className="mapwrap">
      <Frame drawn={drawn} size={size} name={label} label={tr('{title}: arrastra para moverlo, +/− para acercar', { title: label })} className={`mapcanvas${className ? ` ${className}` : ''}`} floor={floor} keep={keep} foot={legend ?? <span />}
        // the page's styles cap it; a panel that fills its room ignores it
        height={(w) => (w ? Math.round(lay.height * Math.min(1, Math.max(floor, w / lay.width))) : undefined)}
        onTell={onTell} onFound={onFound} onRoom={onRoom} follow={follow} mini={mini} idAt={(target) => (target as Element | null)?.closest?.<SVGElement>('[data-node]')?.dataset.node ?? null}
        onPress={(e) => { if (!(e.target as Element).closest('a, button, [role="button"]')) onBackground?.(); }}>
        <svg className="sysmap dg" width={lay.width} height={lay.height} viewBox={`0 0 ${lay.width} ${lay.height}`} role="group" aria-label={label}>
          <style>{STYLE}</style>
          <defs>{([['arrow', 'var(--ink-3)'], ['arrow-err', 'var(--err)'], ['arrow-acc', 'var(--accent)']] as const).map(([id, fill]) => (
            <marker key={id} id={id} viewBox="0 0 11 11" refX="10.5" refY="5.5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L11 5.5L0 11Q2.5 5.5 0 0Z" fill={fill} /></marker>
          ))}</defs>
          {/* behind everything: a band per application, with its name */}
          <g aria-hidden="true">{lay.bands.map((b) => <g key={b.title} className="band"><rect x={6} y={b.y} width={lay.width - 12} height={b.h} rx={10} /><text x={14} y={b.y + 16}>{b.title}</text></g>)}</g>
          <g aria-hidden="true">{lay.columns.map((c) => <text key={`${c.x},${c.y}`} className="col-h" x={c.x} y={c.y}>{c.title}</text>)}</g>
          {children}
        </svg>
        {overlay && <div className="mapnodes" style={{ width: lay.width, height: lay.height }}>{overlay}</div>}
      </Frame>
    </div>
  );
}

/** A text cut to what fits in `max` pixels of this font, with «…» where it was cut (measured, as the browser draws it). */
let pen: CanvasRenderingContext2D | null | undefined;
export function fitText(text: string, font: string, max: number, middle = true): string {
  pen ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!pen) return text;
  pen.font = font;
  if (pen.measureText(text).width <= max) return text;
  // cut in the middle, by words: the start and the end of a long name are what tell it from its neighbours
  for (let n = text.length - 1; n > 4; n--) { const cut = middle ? midCut(text, n) : `${text.slice(0, n).trimEnd()}…`; if (pen.measureText(cut).width <= max) return cut; }
  return text.slice(0, 4) + '…';
}

const TONE: Record<string, SceneNode['tone']> = { service: 'runtime', datastore: 'store', external: 'external' }, GLYPH: Record<string, string> = { service: 'service', datastore: 'database', external: 'external' };
/** A piece on a map, as the engine draws it: its technology's logo when Laru knows it, its name and one line under it, each cut to the box (whole on hover). */
export function NodeBox({ node, x, y, sub, className = '', g, ...rest }: { node: MapNode; x: number; y: number; sub: string; className?: string; g?: Indexed | null } & SVGProps<SVGGElement>) {
  const logos = useLogos(), key = logos ? techOf(g, node, logos.ALIASES) : undefined, actor = node.kind === 'actor', tone = actor ? 'actor' : TONE[node.type] ?? 'runtime';
  const html = useMemo(() => {
    const room = NODE_W - 66, logo = key ? (logos!.LOGOS[key] as Logo | undefined) : undefined;
    const n: SceneNode = { id: node.id, form: 'actor', tone, name: node.name, lines: wrap(node.name, room, 14, true, 1), ...(sub ? { sub: wrap(sub, room, 11.5, false, 1)[0] } : {}), icon: logo ? key! : actor ? 'user' : GLYPH[node.type] ?? 'service', x: 0, y: 0, w: NODE_W, h: NODE_H };
    return { __html: piece(n, { id: `p-${node.id.replace(/\W/g, '-')}`, logo: (name) => (name === key ? logo : undefined) }) };
  }, [node, sub, key, logos, actor, tone]);
  return (
    <g className={`n dg-n${tone === 'external' ? ' dash' : ''} ${className}`} data-node={node.id} transform={`translate(${x},${y})`} style={{ '--c': `var(--dg-${tone})` } as SVGProps<SVGGElement>['style']} {...rest}>
      <title>{sub ? `${node.name}\n${sub}` : node.name}</title>
      <g dangerouslySetInnerHTML={html} />
    </g>
  );
}

/** An edge's label as the engine writes it, in the place it kept for it: what a test says of the edge is never wider than that. */
export function EdgeLabel({ e, className = '' }: { e: Layout['edges'][number]; className?: string }) {
  if (!e.box || !e.label) return null;
  const s = labelSize(e.label, e.words), x = e.box.x + e.box.w / 2, y = e.box.y + e.box.h / 2;
  return <><rect className="el-bg" x={x - s.w / 2} y={y - s.h / 2} width={s.w} height={s.h} rx={Math.min(s.h / 2, 11)} />{s.lines.map((l, i) => <text key={i} className={`el ${className}`} x={x} y={y - s.h / 2 + 15 + i * 15} textAnchor="middle">{l}</text>)}</>;
}
