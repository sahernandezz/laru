/** The frame both maps draw in (the system's and a flow's), and the box a piece is drawn as. */
import { Database, Globe, Maximize, Server, User, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type SVGProps } from 'react';
import type { Indexed, MapNode } from '../api.ts';
import { midCut } from '../lib/es.ts';
import { TechIcon } from './TechIcon.tsx';
import { LABEL_BASE, LABEL_H, NODE_H, NODE_W, type Layout } from '../lib/sysmap.ts';
import { tr } from '../lib/i18n.ts';

export const ICON: Record<string, LucideIcon> = { service: Server, datastore: Database, external: Globe };

const ZOOM_MIN = 0.3, ZOOM_MAX = 2.5;
/** Where the drawing starts inside its box: centred while it is smaller than the box, at the corner once it is not. */
const offset = (b: HTMLElement) => { const s = b.firstElementChild!.getBoundingClientRect(), r = b.getBoundingClientRect(); return { x: s.left - r.left + b.scrollLeft, y: s.top - r.top + b.scrollTop }; };

/**
 * The frame both maps draw in: a box that scrolls both ways, the column titles, the arrowhead and a node kept in view.
 * It zooms with its buttons, or with ⌘/Ctrl and the wheel (a trackpad's pinch is the same) around the pointer.
 * `overlay`: HTML drawn over the drawing in map units (the architecture's cards), scaled with it.
 */
export function MapCanvas({ lay, label, keep, onBackground, className, legend, overlay, children }: { lay: Layout; label: string; keep?: string; onBackground?: () => void; className?: string; legend?: ReactNode; overlay?: ReactNode; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [z, setZ] = useState(1);
  // The map point that stays under the pointer (or the middle) while the zoom changes, in map units.
  const anchor = useRef<{ mx: number; my: number; px: number; py: number } | null>(null);
  const zoomTo = (next: number, at?: { x: number; y: number }) => {
    const b = box.current;
    if (!b) return;
    const zz = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
    const px = at?.x ?? b.clientWidth / 2, py = at?.y ?? b.clientHeight / 2;
    const o = offset(b);
    anchor.current = { mx: (b.scrollLeft + px - o.x) / z, my: (b.scrollTop + py - o.y) / z, px, py };
    setZ(zz);
  };
  // The zoom the frame was fitted at: the frame keeps the drawing's height at that zoom, so zooming scrolls inside it
  // and the controls under it stay under the pointer.
  const [fz, setFz] = useState<number>();
  const fitTo = (f: number) => { setZ(f); setFz(f); };
  // a map wider than its box opens fitted to it, down to 75 %: past that the names no longer read
  const opening = (b: HTMLElement) => { anchor.current = null; fitTo(lay.width > b.clientWidth ? Math.max(0.75, b.clientWidth / lay.width) : 1); };
  // The whole map: its width in the box, its height in the tallest frame the box's CSS allows, never in the frame it has
  // now (that one follows the last fit: a fit made in a sheet's short frame would keep the map small for good).
  const fit = () => {
    const b = box.current;
    if (!b) return;
    anchor.current = null;
    const w = Math.min(1, Math.max(ZOOM_MIN, b.clientWidth / lay.width)), mh = parseFloat(getComputedStyle(b).maxHeight);
    setFz(w);
    setZ(Math.max(ZOOM_MIN, Math.min(w, (Number.isFinite(mh) ? mh : b.clientHeight) / lay.height)));
  };
  useLayoutEffect(() => {
    const b = box.current, a = anchor.current;
    if (!b || !a) return;
    anchor.current = null;
    const o = offset(b);
    b.scrollTo(a.mx * z + o.x - a.px, a.my * z + o.y - a.py);
  }, [z]);
  // A wheel with ⌘/Ctrl zooms instead of scrolling the page: the listener must be able to prevent it.
  const zoomRef = useRef(zoomTo);
  zoomRef.current = zoomTo;
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = b.getBoundingClientRect();
      zoomRef.current(zRef.current * Math.exp(-e.deltaY / 300), { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    b.addEventListener('wheel', wheel, { passive: false });
    return () => b.removeEventListener('wheel', wheel);
  }, []);
  const zRef = useRef(z), fzRef = useRef(fz);
  zRef.current = z;
  fzRef.current = fz;
  const refit = useRef(opening);
  refit.current = opening;
  // The opening fit, once; again when the box leaves a sheet's short frame, so the home is never left at a fit made in it.
  const fitted = useRef(false), was = useRef(className);
  useLayoutEffect(() => {
    const b = box.current, left = Boolean(was.current) && !className;
    was.current = className;
    if (!b || !lay.width || (fitted.current && !left)) return;
    fitted.current = true;
    refit.current(b);
  }, [lay.width, className]);
  // While nobody zoomed since, a window that changes width fits it again.
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    let w = b.offsetWidth;
    const ro = new ResizeObserver(() => {
      if (b.offsetWidth === w) return;
      w = b.offsetWidth;
      if (zRef.current === fzRef.current) refit.current(b);
    });
    ro.observe(b);
    return () => ro.disconnect();
  }, []);
  // Only when it is out of sight, and at once: the box scrolls, never the page.
  useLayoutEffect(() => {
    const b = box.current, p = lay.nodes.find((n) => n.node.id === keep);
    if (!b || !p) return;
    const o = offset(b), x = p.x * z + o.x, y = p.y * z + o.y, w = lay.nw * z, h = lay.nh * z;
    const left = x < b.scrollLeft || x + w > b.scrollLeft + b.clientWidth ? x - (b.clientWidth - w) / 2 : b.scrollLeft;
    const top = y < b.scrollTop || y + h > b.scrollTop + b.clientHeight ? y - (b.clientHeight - h) / 2 : b.scrollTop;
    b.scrollTo(left, top);
  }, [keep, lay]);
  return (
    <div className="mapwrap">
      <div className={`mapcanvas${className ? ` ${className}` : ''}`} ref={box} style={fz ? { height: lay.height * fz } : undefined} onClick={(e) => { if (!(e.target as Element).closest('a, button, [role="button"]')) onBackground?.(); }}
        onScroll={(e) => { const b = e.currentTarget; b.style.setProperty('--gx', `${-b.scrollLeft / 2}px`); b.style.setProperty('--gy', `${-b.scrollTop / 2}px`); }}>
        <div className="mapstage" style={{ width: lay.width * z, height: lay.height * z }}>
        <svg className="sysmap" width={lay.width * z} height={lay.height * z} viewBox={`0 0 ${lay.width} ${lay.height}`} role="group" aria-label={label}>
          <defs>{([['arrow', 'var(--ink-3)'], ['arrow-err', 'var(--err)'], ['arrow-acc', 'var(--accent)']] as const).map(([id, fill]) => (
            <marker key={id} id={id} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8" fill={fill} /></marker>
          ))}</defs>
          {/* behind everything: a band per application, with its name */}
          <g aria-hidden="true">{lay.bands.map((b) => <g key={b.title} className="band"><rect x={6} y={b.y} width={lay.width - 12} height={b.h} rx={10} /><text x={14} y={b.y + 16}>{b.title}</text></g>)}</g>
          <g aria-hidden="true">{lay.columns.map((c) => <text key={c.x} className="col-h" x={c.x} y={24}>{c.title}</text>)}</g>
          {children}
        </svg>
        {overlay && <div className="mapnodes" style={{ width: lay.width, height: lay.height, transform: `scale(${z})` }}>{overlay}</div>}
        </div>
      </div>
      {/* under the drawing, beside its legend: never over a node, whatever the map's height */}
      <div className="legend map-foot">{legend}
      <div className="mapzoom" role="group" aria-label={tr('Zoom del mapa')}>
        <button type="button" className="icon-btn" aria-label={tr('Alejar')} title={tr('Alejar (⌘/Ctrl + rueda)')} aria-disabled={z <= ZOOM_MIN} onClick={() => zoomTo(z / 1.25)}><ZoomOut size={15} /></button>
        <button type="button" className="mapzoom-v" aria-label={tr('Zoom {round} %; volver al 100 %', { round: Math.round(z * 100) })} title={tr('Volver al 100 %')} onClick={() => zoomTo(1)}>{Math.round(z * 100)} %</button>
        <button type="button" className="icon-btn" aria-label={tr('Acercar')} title={tr('Acercar (⌘/Ctrl + rueda)')} aria-disabled={z >= ZOOM_MAX} onClick={() => zoomTo(z * 1.25)}><ZoomIn size={15} /></button>
        <button type="button" className="icon-btn" aria-label={tr('Ver el mapa entero')} title={tr('Ver el mapa entero')} onClick={fit}><Maximize size={15} /></button>
      </div>
      </div>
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
const NAME_FONT = '500 13px Geist, ui-sans-serif, system-ui, sans-serif', SUB_FONT = '11px "Geist Mono", ui-monospace, Menlo, monospace';

/** A piece on a map: its icon (its technology's logo when Laru knows it), its name and one line under it, each cut to the box (whole on hover). */
export function NodeBox({ node, x, y, sub, className = '', g, ...rest }: { node: MapNode; x: number; y: number; sub: string; className?: string; g?: Indexed | null } & SVGProps<SVGGElement>) {
  const Icon = node.kind === 'actor' ? User : ICON[node.type] ?? Server;
  return (
    <g className={`n ${className}`} data-node={node.id} transform={`translate(${x},${y})`} {...rest}>
      <title>{sub ? `${node.name}\n${sub}` : node.name}</title>
      <rect width={NODE_W} height={NODE_H} rx="8" />
      <foreignObject x="12" y="12" width="16" height="16">{node.kind === 'actor' ? <Icon size={16} color="var(--ink-2)" /> : <TechIcon g={g} node={node} size={16} fallback={Icon} color="var(--ink-2)" />}</foreignObject>
      <text className="t" x="36" y="25">{fitText(node.name, NAME_FONT, NODE_W - 46)}</text>
      <text className="s" x="36" y="43">{fitText(sub, SUB_FONT, NODE_W - 46, false)}</text>
    </g>
  );
}

/** An edge's label on its own line, in the box the layout kept for it: its backdrop stops that line at its edges, and no other line runs under it. */
export function EdgeLabel({ e, className = '' }: { e: Layout['edges'][number]; className?: string }) {
  if (!e.lw) return null;
  return <><rect className="el-bg" x={e.lx - e.lw / 2} y={e.ly - LABEL_BASE} width={e.lw} height={LABEL_H} rx={3} /><text className={`el ${className}`} x={e.lx} y={e.ly} textAnchor="middle">{e.label}</text></>;
}
