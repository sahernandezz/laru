/**
 * The frame every drawing of Laru is moved in, a diagram or the map: dragging, pinching and zooming, a search of its
 * pieces, its arrows told one by one, a mini map when part of it is out of sight, and the whole screen. What is drawn in
 * it, and what a click on it means, is whoever draws'.
 */
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Minus, Pause, Play, Plus, ScanSearch, Search, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode, type RefObject } from 'react';
import { playOrder, type View } from '../lib/diagramView.ts';
import { tr } from '../lib/i18n.ts';
import { usePanZoom } from '../lib/panZoom.ts';
import { MoreMenu } from './ui.tsx';

interface Rect { x: number; y: number; w: number; h: number }
/** What the frame knows of a drawing: its pieces and frames by name and place, and its arrows. A scene is one. */
export interface Drawn {
  nodes: Array<Rect & { id: string; name: string; sub?: string; note?: string }>;
  groups: Array<Rect & { id: string; name: string }>;
  edges: Array<{ id: string; from: string; to: string; label?: string }>;
  /** the order its arrows are told in, when it has one of its own */
  order?: string[];
}
/** What the drawing follows (a flow as it advances): the pieces to look at now, what is happening, and how far it is (0 to 1). */
export interface Follow { look: string[]; say?: ReactNode; at: number }
/** What whoever draws may ask of the frame: to look at some pieces. */
export interface FrameHandle { look: (ids: string[], close?: boolean) => void }

export interface FrameProps {
  drawn: Drawn;
  size: { w: number; h: number };
  /** its name, and what the frame says of itself to a screen reader */
  name: string;
  label: string;
  className?: string;
  /** the frame's height at a width; none: the page's styles say */
  height?: (width: number) => number | undefined;
  /** past this scale its names no longer read: a larger drawing opens at it, with the mini map */
  floor?: number;
  /** every tool in sight */
  full?: boolean;
  /** what goes at the left of the tools; with `foot`, the tools go under the drawing beside it */
  head?: ReactNode;
  foot?: ReactNode;
  /** the drawing's own tools, and the menu's */
  tools?: ReactNode;
  items?: Array<{ icon: typeof Plus; label: string; run: () => void }>;
  /** where a piece is seen, when that is not where it is (a drawing from a corner) */
  spot?: (id: string) => Rect | undefined;
  /** a piece kept in sight */
  keep?: string;
  /** the arrows can be told one by one: which one is, and none when it ends */
  onTell?: (edge: string | null) => void;
  onFound?: (ids: string[]) => void;
  /** it goes where something else is (a flow's player): the frame follows it and says what happens, with no controls of its own */
  follow?: Follow;
  /** false: no mini map when part of it is out of sight */
  mini?: boolean;
  /** a click on the drawing, not the end of a drag */
  onPress?: (e: RPointerEvent) => void;
  onOver?: (e: RPointerEvent) => void;
  onLeave?: () => void;
  /** a double click on a piece looks closer at it */
  idAt?: (target: EventTarget | null) => string | null;
  /** a key of the drawing's own: true when it took it */
  onKey?: (e: RKeyboardEvent) => boolean;
  onRoom?: (w: number, h: number) => void;
  handle?: RefObject<FrameHandle | null>;
  stage?: RefObject<HTMLDivElement | null>;
  aside?: ReactNode;
  children: ReactNode;
}

const STEP = 1900, CALM = 800;
export const toolButton = (label: string, I: typeof Plus, on: () => void, pressed?: boolean) => <button type="button" className="btn sm icon" aria-label={label} title={label} {...(pressed === undefined ? {} : { 'aria-pressed': pressed })} onClick={on}><I /></button>;

export function Frame(p: FrameProps) {
  const { drawn, size, name, floor = 0, full = false, spot: seenAt, keep, onTell, onFound, follow } = p;
  const box = useRef<HTMLElement>(null), view = useRef<HTMLDivElement>(null), own = useRef<HTMLDivElement>(null), stage = p.stage ?? own;
  const [screen, setScreen] = useState(false);
  const { t, glide, width, height, go, fit, zoom, pan, touched } = usePanZoom(view, size, () => document.fullscreenElement === box.current, floor);
  const [finding, setFinding] = useState(false), [query, setQuery] = useState('');
  const [step, setStep] = useState(-1), [playing, setPlaying] = useState(false);
  const telling = Boolean(onTell), order = useMemo(() => (telling ? playOrder(drawn) : []), [drawn, telling]);
  const tall = p.height?.(width);

  // another drawing, or the whole screen, opens fitted; a frame of another size is fitted again while nobody moved in it
  useLayoutEffect(() => { fit(false); }, [fit, screen]);
  useLayoutEffect(() => { if (!touched()) fit(false); }, [fit, touched, width, height]);
  const onRoom = p.onRoom;
  // the height it may take, when the page caps it: the one it has follows what is drawn in it
  useLayoutEffect(() => { if (width) onRoom?.(width, screen ? window.innerHeight : parseFloat(getComputedStyle(view.current!).maxHeight) || height); }, [onRoom, width, height, screen]);
  useEffect(() => {
    const on = () => setScreen(document.fullscreenElement === box.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  const spot = useCallback((id: string): Rect | undefined => seenAt?.(id) ?? drawn.nodes.find((n) => n.id === id) ?? drawn.groups.find((n) => n.id === id), [seenAt, drawn]);
  const look = useCallback((ids: string[], close = false) => {
    const bs = ids.map(spot).filter((b) => b !== undefined), r = view.current?.getBoundingClientRect();
    if (!bs.length || !r) return;
    const x0 = Math.min(...bs.map((b) => b.x)), y0 = Math.min(...bs.map((b) => b.y)), x1 = Math.max(...bs.map((b) => b.x + b.w)), y1 = Math.max(...bs.map((b) => b.y + b.h)), room = close ? Math.max(r.height - 64, r.height / 2) : r.height;
    go((v) => {
      // closer than it was, unless what it looks at does not fit: then as far as it takes
      const fits = (x1 - x0) * v.s <= r.width && (y1 - y0) * v.s <= room, want = (m: number) => Math.min(r.width / (x1 - x0 + m), room / (y1 - y0 + m), 1.1);
      const s = close ? Math.min(1.4, fits ? Math.max(v.s, want(120)) : want(40)) : v.s;
      // what already reads is only brought into sight: the rest of the drawing is not pushed out more than that takes
      if (close && fits && s <= v.s * 1.15) {
        const into = (a: number, b: number, at: number, len: number) => (a * v.s + at < 0 ? -a * v.s : b * v.s + at > len ? len - b * v.s : at);
        return { s: v.s, x: into(x0, x1, v.x, r.width), y: into(y0, y1, v.y, room) };
      }
      return { s, x: r.width / 2 - ((x0 + x1) / 2) * s, y: room / 2 - ((y0 + y1) / 2) * s };
    });
  }, [spot, go]);
  if (p.handle) p.handle.current = { look };
  // only when it is out of sight
  const inSight = useCallback((b: Rect) => {
    const r = view.current!.getBoundingClientRect();
    go((v) => {
      const out = (a: number, len: number, frame: number, at: number) => (a * v.s + at < 0 || (a + len) * v.s + at > frame ? frame / 2 - (a + len / 2) * v.s : at);
      const x = out(b.x, b.w, r.width, v.x), y = out(b.y, b.h, r.height, v.y);
      return x === v.x && y === v.y ? v : { ...v, x, y };
    });
  }, [go]);
  useEffect(() => { const b = keep ? spot(keep) : undefined; if (b && width && height) inSight(b); }, [keep, spot, inSight, width, height]);

  // what the search finds
  const found = useMemo(() => { const q = query.trim().toLowerCase(); return q ? [...drawn.nodes, ...drawn.groups].filter((n) => [n.name, 'sub' in n ? n.sub : '', 'note' in n ? n.note : ''].join(' ').toLowerCase().includes(q)).map((n) => n.id) : []; }, [query, drawn]);
  const told = step >= 0 ? drawn.edges.find((e) => e.id === order[step]) : undefined;
  const said = useRef({ onTell, onFound });
  said.current = { onTell, onFound };
  const first = useRef(true);
  useEffect(() => { if (!first.current) said.current.onFound?.(found); }, [found]);
  useEffect(() => { if (!first.current) said.current.onTell?.(told?.id ?? null); if (told) look([told.from, told.to, told.id], true); }, [told, look]);
  useEffect(() => { first.current = false; }, []);
  useEffect(() => {
    if (!playing) return;
    const id = setTimeout(() => { if (step + 1 < order.length) setStep(step + 1); else { setPlaying(false); setStep(-1); fit(); } }, step < 0 ? 0 : STEP);
    return () => clearTimeout(id);
  }, [playing, step, order.length, fit]);
  // what it follows is brought into sight, and the whole drawing comes back when there is nothing to follow; a burst of
  // messages moves it once, not once each
  const at = follow?.look.join(' ') ?? '', followed = useRef(false), moved = useRef(0);
  useEffect(() => {
    if (!at && !followed.current) return;
    const wait = Math.max(0, CALM - (performance.now() - moved.current));
    const id = setTimeout(() => { moved.current = performance.now(); followed.current = Boolean(at); if (at) look(at.split(' '), true); else fit(); }, wait);
    return () => clearTimeout(id);
  }, [at, look, fit]);
  const tell = () => { setQuery(''); setFinding(false); if (playing) setPlaying(false); else { if (step < 0) setStep(0); setPlaying(true); } };
  const stop = () => { setPlaying(false); setStep(-1); fit(); };
  const jump = (n: number) => { setPlaying(false); setStep(Math.min(order.length - 1, Math.max(0, n))); };

  const up = (e: RPointerEvent) => {
    if (!pan.up(e)) return;
    if (step >= 0) { setStep(-1); setPlaying(false); }
    p.onPress?.(e);
  };
  const key = (e: RKeyboardEvent) => {
    if ((e.target as Element).closest('input, button, menu')) return;
    const by: Record<string, () => void> = {
      '+': () => zoom(1.25), '=': () => zoom(1.25), '-': () => zoom(0.8), '0': () => fit(), ArrowLeft: () => go((v) => ({ ...v, x: v.x + 60 })), ArrowRight: () => go((v) => ({ ...v, x: v.x - 60 })), ArrowUp: () => go((v) => ({ ...v, y: v.y + 60 })), ArrowDown: () => go((v) => ({ ...v, y: v.y - 60 })),
      '/': () => setFinding(true), ...(order.length ? { ' ': tell } : {}),
    };
    if (e.key === 'Escape' && (step >= 0 || finding)) { e.preventDefault(); e.stopPropagation(); setFinding(false); setQuery(''); if (step >= 0) stop(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || p.onKey?.(e)) return;
    // what it follows has its own arrows
    if (p.follow && e.key.startsWith('Arrow')) return;
    // a link keeps its own keys
    if (!by[e.key] || ((e.target as Element).closest('a') && e.key === ' ')) return;
    e.preventDefault(); by[e.key]();
  };

  const nameOf = (id: string) => [...drawn.nodes, ...drawn.groups].find((n) => n.id === id)?.name ?? id;
  const frame = { w: width, h: screen ? window.innerHeight : height }, larger = size.w * t.s > frame.w * 1.02 || size.h * t.s > frame.h * 1.02;
  const tools = (
    <div className="ds-tools" role="toolbar" aria-label={tr('Herramientas del diagrama')}>
      {p.head}
      <span className="grow" />
      {finding && <label className="ds-find"><Search /><input autoFocus value={query} placeholder={tr('Buscar una pieza')} aria-label={tr('Buscar una pieza')} onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) { look([found[0]], true); setQuery(''); setFinding(false); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setQuery(''); setFinding(false); } }} />{query && <span className="num">{found.length}</span>}</label>}
      {toolButton(tr('Buscar una pieza (/)'), Search, () => { setFinding((v) => !v); setQuery(''); }, finding)}
      {order.length > 0 && <button type="button" className="btn sm" aria-pressed={playing} onClick={tell} title={tr('Recorre las flechas una a una (espacio)')}>{playing ? <Pause /> : <Play />}{playing ? tr('Pausar') : tr('Recorrer')}</button>}
      {p.tools}
      {toolButton(tr('Alejar'), Minus, () => zoom(0.8))}
      <button type="button" className="btn sm ds-pct num" onClick={() => zoom(1 / t.s)} title={tr('Volver al 100 %')} aria-label={tr('Zoom {round} %; volver al 100 %', { round: Math.round(t.s * 100) })}>{Math.round(t.s * 100)} %</button>
      {toolButton(tr('Acercar'), Plus, () => zoom(1.25))}
      {toolButton(tr('Verlo entero (0)'), ScanSearch, () => fit(true, true))}
      {toolButton(screen ? tr('Salir de pantalla completa') : tr('Pantalla completa'), screen ? Minimize2 : Maximize2, () => void (screen ? document.exitFullscreen() : box.current?.requestFullscreen()))}
      {p.items?.length ? <MoreMenu items={p.items} /> : null}
    </div>
  );
  return (
    <section className={`ds${full ? ' ds-full' : ''}${p.foot ? ' ds-foot' : ''}${screen ? ' ds-screen' : ''}`} ref={box} aria-label={name || tr('Diagrama')}>
      {!p.foot && tools}
      <div className={`ds-frame${p.className ? ` ${p.className}` : ''}`} ref={view} style={{ ...(screen || tall === undefined ? {} : { height: tall }), '--gx': `${t.x / 2}px`, '--gy': `${t.y / 2}px` } as CSSProperties} tabIndex={0} role="group" aria-label={p.label}
        onPointerDown={pan.down} onPointerMove={pan.move} onPointerUp={up} onPointerCancel={pan.up} onKeyDown={key} onDragStart={(e) => e.preventDefault()}
        // the frame never scrolls: a piece that takes the focus out of sight is brought into it
        onScroll={(e) => { e.currentTarget.scrollLeft = 0; e.currentTarget.scrollTop = 0; }}
        onFocus={(e) => { const r = view.current!.getBoundingClientRect(), b = (e.target as Element).closest('[data-node], [data-id]')?.getBoundingClientRect(); if (b && e.target !== e.currentTarget && (e.target as Element).matches(':focus-visible')) inSight({ x: (b.left - r.left - t.x) / t.s, y: (b.top - r.top - t.y) / t.s, w: b.width / t.s, h: b.height / t.s }); }}
        onPointerOver={(e) => { if (!pan.busy()) p.onOver?.(e); }} onPointerLeave={p.onLeave}
        onDoubleClick={(e) => { if ((e.target as Element).closest('a, button')) return; const id = p.idAt?.(e.target); if (id) look([id], true); else zoom(1.5, { x: e.clientX, y: e.clientY }); }}>
        <div ref={stage} className={`ds-stage${glide ? ' glide' : ''}`} style={{ width: size.w, height: size.h, transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})` }}>{p.children}</div>
        {larger && p.mini !== false && frame.w > 480 && <MiniMap {...{ drawn, size, t, frame }} spot={seenAt} onMove={(x, y) => go((v) => ({ ...v, x: frame.w / 2 - x * v.s, y: frame.h / 2 - y * v.s }), false)} />}
        {told && (
          <div className="ds-tale" role="status" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
            {toolButton(tr('Anterior'), ChevronLeft, () => jump(step - 1))}
            {toolButton(playing ? tr('Pausar') : tr('Seguir'), playing ? Pause : Play, () => setPlaying((v) => !v))}
            {toolButton(tr('Siguiente'), ChevronRight, () => jump(step + 1))}
            <span className="ds-say"><span className="num">{step + 1}/{order.length}</span> <b>{nameOf(told.from)}</b> → <b>{nameOf(told.to)}</b>{told.label && <em>{told.label}</em>}</span>
            {toolButton(tr('Terminar el recorrido'), X, stop)}
            <i style={{ width: `${((step + 1) / order.length) * 100}%` }} />
          </div>
        )}
        {/* what happens, in words: the player announces it, this only shows it */}
        {follow?.say && (
          <div className="ds-tale says" aria-hidden="true">
            <span className="ds-say">{follow.say}</span>
            <i style={{ width: `${Math.min(1, follow.at) * 100}%` }} />
          </div>
        )}
      </div>
      {p.foot && <div className="legend map-foot">{p.foot}{tools}</div>}
      {step < 0 && p.aside}
    </section>
  );
}

function MiniMap({ drawn, size, t, spot, frame, onMove }: { drawn: Drawn; size: { w: number; h: number }; t: View; spot?: (id: string) => Rect | undefined; frame: { w: number; h: number }; onMove: (x: number, y: number) => void }) {
  const k = Math.min(170 / size.w, 120 / size.h);
  // from a corner a piece is where it is seen, not where it is on the ground
  const [seen, setSeen] = useState<Array<Rect & { id: string }>>([]);
  useEffect(() => { if (spot) setSeen(drawn.nodes.flatMap((n) => { const b = spot(n.id); return b ? [{ id: n.id, ...b }] : []; })); }, [drawn, spot]);
  const at = (e: RPointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); onMove((e.clientX - r.left) / k, (e.clientY - r.top) / k); };
  return (
    <svg className="ds-mini" width={size.w * k} height={size.h * k} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true"
      onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); at(e); }} onPointerMove={(e) => { if (e.buttons) { e.stopPropagation(); at(e); } }} onPointerUp={(e) => e.stopPropagation()}>
      {!spot && drawn.groups.map((g) => <rect key={g.id} className="g" x={g.x} y={g.y} width={g.w} height={g.h} rx="10" />)}
      {(spot ? seen : drawn.nodes).map((n) => <rect key={n.id} className="n" x={n.x} y={n.y} width={n.w} height={n.h} rx="8" />)}
      <rect className="v" x={-t.x / t.s} y={-t.y / t.s} width={frame.w / t.s} height={frame.h / t.s} rx="8" />
    </svg>
  );
}
