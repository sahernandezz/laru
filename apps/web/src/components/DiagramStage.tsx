/**
 * The stage every diagram of Laru is shown on: it draws a scene of the engine and lets the reader move in it. A piece
 * lights what it is joined to and opens its card; the arrows can be played one by one, with a packet along each; it is
 * searched, turned, seen from a corner, shown on the whole screen and taken away as SVG, PNG or Mermaid.
 */
import { Box as Cube, ChevronLeft, ChevronRight, Download, ExternalLink, Maximize2, Minimize2, Minus, Pause, Play, Plus, RotateCw, ScanSearch, Search, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { draw, readDiagram, sceneOf, sequenceScene, iconOf, toMermaid, type BuildOptions, type DiagramKind, type DiagramModel, type Scene, type SequenceModel } from '@laru/diagrams';
import { bestWay, cardOf, factName, heightFor, logoFinder, playOrder, related, type View } from '../lib/diagramView.ts';
import { download } from '../lib/download.ts';
import { tr } from '../lib/i18n.ts';
import { stillness, usePanZoom } from '../lib/panZoom.ts';
import { pageOf } from '../lib/route.ts';
import { useLogos } from './TechIcon.tsx';
import { MoreMenu, copy, toast } from './ui.tsx';

const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || tr('diagrama');
/** Classes whose drawing is a ground seen from above: these can be seen from a corner too. */
const GROUND = new Set<DiagramKind>(['domain-map', 'data-landscape', 'application-landscape', 'c4-landscape', 'c4-context', 'c4-container', 'c4-component', 'integration', 'dependency', 'packages', 'capabilities', 'stack-map', 'deployment', 'environment-map', 'network']);
const MONTHS = () => Array.from({ length: 12 }, (_, m) => new Date(2026, m, 15).toLocaleDateString(tr('es-ES'), { month: 'short' }).replace('.', ''));

export interface StageProps {
  /** what is drawn: a written diagram, a model or a sequence */
  code?: string;
  kind?: DiagramKind;
  model?: DiagramModel;
  sequence?: SequenceModel;
  title?: string;
  /** the height of the frame; without one, what the drawing asks for, up to `max` */
  height?: number;
  max?: number;
  /** opens seen from a corner */
  iso?: boolean;
  /** what goes at the left of the tools */
  head?: ReactNode;
  /** every tool in sight; without it they show when the drawing is under the pointer */
  full?: boolean;
}

const STEP = 1900;

export function DiagramStage({ code, kind, model, sequence, title, height, max = 720, iso: from3d = false, head, full = false }: StageProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const logos = useLogos(), logo = useMemo(() => logoFinder(logos), [logos]);
  const [iso, setIso] = useState(from3d), [dir, setDir] = useState<'TB' | 'LR'>();
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const { own, error, drawn, turns, ground } = useMemo((): { own?: Scene; error?: string; drawn?: DiagramModel; turns: boolean; ground: boolean } => {
    const o: BuildOptions = { ...(dir ? { dir } : {}), ...(logo ? { logo: (n: string) => Boolean(logo(n)) } : {}) };
    const solid = (k: DiagramKind) => GROUND.has(k);
    try {
      if (model) return { own: sceneOf(model, { ...o, iso: iso && solid(model.kind) }), drawn: model, turns: true, ground: solid(model.kind) };
      if (sequence) return { own: sequenceScene(sequence, o), turns: false, ground: false };
      const r = readDiagram(code ?? '', { ...o, ...(kind ? { kind } : {}), now: Date.now(), months: MONTHS() });
      if (!r.model) return { own: r.scene, error: r.error, turns: r.kind === 'c4-code', ground: false };
      return { own: iso && solid(r.model.kind) ? sceneOf(r.model, { ...o, iso: true }) : r.scene, drawn: r.model, turns: true, ground: solid(r.model.kind) };
    } catch (e) { return { error: (e as Error).message, turns: false, ground: false }; }
  }, [code, kind, model, sequence, dir, iso, logo]);
  const flat3d = iso && ground;
  // written to be wide and shown in a column, or tall in a low frame: turned, so it is seen whole and still reads
  const way = dir ?? (!drawn ? (own && own.w >= own.h ? 'LR' : 'TB') : /^(LR|RL)$/.test(drawn.direction ?? '') ? 'LR' : 'TB');
  const turned = useMemo(() => { let s: Scene | undefined; return () => (s ??= sceneOf(drawn!, { dir: way === 'LR' ? 'TB' : 'LR', ...(logo ? { logo: (n: string) => Boolean(logo(n)) } : {}) })); }, [drawn, way, logo]);
  const scene = useMemo(() => (own && drawn && !dir && !flat3d ? bestWay(own, turned, room) : own), [own, drawn, dir, flat3d, turned, room]);
  const roomIs = useCallback((w: number, h: number) => setRoom((r) => (r.w === w && r.h === h ? r : { w, h })), []);
  const svg = useMemo(() => (scene ? draw(scene, { id: `dg${uid}`, iso: flat3d, ...(logo ? { logo } : {}) }) : ''), [scene, uid, flat3d, logo]);
  if (!scene) return <p className="faint">{tr('No se puede dibujar:')}{' '}{error}</p>;
  return <Canvas key={`${flat3d}${dir}`} {...{ scene, svg, title: title ?? scene.title, height, max, head, full, roomIs }} iso={flat3d}
    onIso={ground ? () => setIso((v) => !v) : undefined} onTurn={turns && !flat3d ? () => setDir((way === 'LR') === (scene === own) ? 'TB' : 'LR') : undefined}
    file={() => draw(scene, { id: 'dg', iso: flat3d, titled: true, ...(logo ? { logo } : {}) })} mermaid={code ?? (model ? toMermaid(model) : undefined)} />;
}

interface CanvasProps { scene: Scene; svg: string; title: string; height?: number; max: number; head?: ReactNode; full: boolean; roomIs: (w: number, h: number) => void; iso: boolean; onIso?: () => void; onTurn?: () => void; file: () => string; mermaid?: string }

function Canvas({ scene, svg, title, height, max, head, full, roomIs, iso, onIso, onTurn, file, mermaid }: CanvasProps) {
  const box = useRef<HTMLElement>(null), view = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null);
  const size = useMemo(() => { const m = /viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg)!; return { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }; }, [svg]);
  const [screen, setScreen] = useState(false);
  const { t, glide, width, go, fit, zoom, pan } = usePanZoom(view, size, () => document.fullscreenElement === box.current);
  const [hover, setHover] = useState<string | null>(null), [picked, setPicked] = useState<string | null>(null);
  const [finding, setFinding] = useState(false), [query, setQuery] = useState('');
  const [step, setStep] = useState(-1), [playing, setPlaying] = useState(false);
  const order = useMemo(() => playOrder(scene), [scene]);

  const own = height ?? heightFor(size, width, max);
  useLayoutEffect(() => { fit(false); }, [fit, own, screen, width]);
  useLayoutEffect(() => { if (width) roomIs(width, screen ? window.innerHeight : height ?? max); }, [roomIs, width, screen, height, max]);
  useEffect(() => {
    const on = () => setScreen(document.fullscreenElement === box.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  /** Where a piece is on the drawing, whatever way it is seen. */
  const spot = useCallback((id: string) => {
    const el = stage.current?.querySelector<SVGGElement>(`.dg-n[data-id="${CSS.escape(id)}"], .dg-g[data-id="${CSS.escape(id)}"], .dg-e[data-id="${CSS.escape(id)}"]`), root = stage.current?.firstElementChild?.getBoundingClientRect();
    if (!el || !root?.width) return undefined;
    const r = el.getBoundingClientRect(), k = size.w / root.width;
    return { x: (r.left - root.left) * k, y: (r.top - root.top) * k, w: r.width * k, h: r.height * k };
  }, [size]);
  const focusOn = useCallback((ids: string[], zoomed = false) => {
    const bs = ids.map(spot).filter((b) => b !== undefined);
    if (!bs.length) return;
    const x0 = Math.min(...bs.map((b) => b.x)), y0 = Math.min(...bs.map((b) => b.y)), x1 = Math.max(...bs.map((b) => b.x + b.w)), y1 = Math.max(...bs.map((b) => b.y + b.h)), r = view.current!.getBoundingClientRect(), tall = zoomed ? Math.max(r.height - 64, r.height / 2) : r.height;
    go((v) => {
      const s = zoomed ? Math.min(1.4, Math.max(v.s, Math.min(r.width / (x1 - x0 + 120), tall / (y1 - y0 + 120), 1.1))) : v.s;
      // what is in sight and reads stays where it is: the rest of the drawing is not pushed out
      if (zoomed && s <= v.s * 1.15 && x0 * v.s + v.x >= 0 && y0 * v.s + v.y >= 0 && x1 * v.s + v.x <= r.width && y1 * v.s + v.y <= tall) return v;
      return { s, x: r.width / 2 - ((x0 + x1) / 2) * s, y: tall / 2 - ((y0 + y1) / 2) * s };
    });
  }, [spot, go]);

  // what is lit: the arrow being told, what was chosen, what is under the pointer, or what the search finds
  const found = useMemo(() => { const q = query.trim().toLowerCase(); return q ? [...scene.nodes, ...scene.groups].filter((n) => [n.name, 'sub' in n ? n.sub : '', 'note' in n ? n.note : ''].join(' ').toLowerCase().includes(q)).map((n) => n.id) : []; }, [query, scene]);
  const lit = useMemo(() => {
    if (step >= 0 && order[step]) return related(scene, order[step]);
    if (found.length) return new Set(found);
    const id = hover ?? picked;
    return id ? related(scene, id) : null;
  }, [step, order, found, hover, picked, scene]);
  useEffect(() => {
    const root = stage.current?.querySelector('svg.dg');
    if (!root) return;
    root.classList.toggle('dim', Boolean(lit));
    root.querySelectorAll<SVGGElement>('.dg-n,.dg-e,.dg-l,.dg-g').forEach((el) => el.classList.toggle('lit', Boolean(lit?.has(el.dataset.id ?? ''))));
  }, [lit, svg]);

  // the tale: an arrow at a time, with a packet along it
  useEffect(() => {
    const id = order[step], e = id === undefined ? undefined : scene.edges.find((x) => x.id === id);
    if (!e) return;
    focusOn([e.from, e.to, e.id], true);
    if (stillness()) return;
    const g = stage.current?.querySelector<SVGGElement>(`.dg-e[data-id="${CSS.escape(e.id)}"]`), d = g?.querySelector('.line')?.getAttribute('d');
    if (!g || !d) return;
    const NS = 'http://www.w3.org/2000/svg', dot = document.createElementNS(NS, 'circle'), move = document.createElementNS(NS, 'animateMotion');
    dot.setAttribute('r', iso ? '9' : '6'); dot.setAttribute('class', 'packet');
    for (const [k, v] of Object.entries({ path: d, dur: '1.15s', repeatCount: 'indefinite', calcMode: 'spline', keyTimes: '0;1', keySplines: '.4 0 .2 1', begin: 'indefinite' })) move.setAttribute(k, v);
    dot.append(move); g.append(dot);
    move.beginElement();
    return () => dot.remove();
  }, [step, order, scene, focusOn, iso, svg]);
  useEffect(() => {
    if (!playing) return;
    const id = setTimeout(() => { if (step + 1 < order.length) setStep(step + 1); else { setPlaying(false); setStep(-1); fit(); } }, step < 0 ? 0 : STEP);
    return () => clearTimeout(id);
  }, [playing, step, order.length, fit]);
  const tell = () => { setPicked(null); setQuery(''); setFinding(false); if (playing) setPlaying(false); else { if (step < 0) setStep(0); setPlaying(true); } };
  const stop = () => { setPlaying(false); setStep(-1); fit(); };
  const jump = (n: number) => { setPlaying(false); setStep(Math.min(order.length - 1, Math.max(0, n))); };

  const idAt = (target: EventTarget | null) => (target as Element | null)?.closest?.<SVGGElement>('.dg-n, .dg-e, .dg-g')?.dataset.id ?? null;
  const up = (e: RPointerEvent) => {
    if (!pan.up(e)) return;
    const id = idAt(e.target);
    setStep(-1); setPlaying(false);
    setPicked((p) => (id === p ? null : id));
  };
  const key = (e: RKeyboardEvent) => {
    if ((e.target as Element).closest('input, button, a, menu')) return;
    const id = idAt(e.target), by: Record<string, () => void> = {
      '+': () => zoom(1.25), '=': () => zoom(1.25), '-': () => zoom(0.8), '0': () => fit(), ArrowLeft: () => go((v) => ({ ...v, x: v.x + 60 })), ArrowRight: () => go((v) => ({ ...v, x: v.x - 60 })), ArrowUp: () => go((v) => ({ ...v, y: v.y + 60 })), ArrowDown: () => go((v) => ({ ...v, y: v.y - 60 })),
      Enter: () => setPicked(id), ' ': () => (id ? setPicked(id) : tell()), '/': () => setFinding(true),
    };
    if (e.key === 'Escape' && (picked || step >= 0 || finding)) { e.preventDefault(); e.stopPropagation(); setPicked(null); setFinding(false); setQuery(''); if (step >= 0) stop(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || !by[e.key]) return;
    e.preventDefault(); by[e.key]();
  };

  const png = async () => {
    const text = file(), img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text.replace('class="dg', 'class="still dg'))}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width * 2, height: img.height * 2 });
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    c.toBlob((b) => b && download(`${slug(title)}.png`, b));
  };
  const items = [
    { icon: Download, label: tr('Descargar SVG (animado)'), run: () => download(`${slug(title)}.svg`, file(), 'image/svg+xml') },
    { icon: Download, label: tr('Descargar PNG'), run: () => void png().catch(() => toast(tr('No se pudo hacer la imagen'))) },
    ...(mermaid ? [{ icon: Download, label: tr('Copiar Mermaid'), run: () => void copy(mermaid, tr('Mermaid copiado')) }] : []),
  ];
  const btn = (label: string, I: typeof Plus, on: () => void, pressed?: boolean) => <button type="button" className="btn sm icon" aria-label={label} title={label} {...(pressed === undefined ? {} : { 'aria-pressed': pressed })} onClick={on}><I /></button>;
  const card = picked && step < 0 ? cardOf(scene, picked) : undefined, told = step >= 0 ? scene.edges.find((e) => e.id === order[step]) : undefined;
  const nameOf = (id: string) => [...scene.nodes, ...scene.groups].find((n) => n.id === id)?.name ?? id;
  const html = useMemo(() => ({ __html: svg }), [svg]);

  return (
    <section className={`ds${full ? ' ds-full' : ''}${screen ? ' ds-screen' : ''}`} ref={box} aria-label={title || tr('Diagrama')}>
      <div className="ds-tools" role="toolbar" aria-label={tr('Herramientas del diagrama')}>
        {head}
        <span className="grow" />
        {finding && <label className="ds-find"><Search /><input autoFocus value={query} placeholder={tr('Buscar una pieza')} aria-label={tr('Buscar una pieza')} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) { focusOn([found[0]], true); setPicked(found[0]); setQuery(''); setFinding(false); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setQuery(''); setFinding(false); } }} />{query && <span className="num">{found.length}</span>}</label>}
        {btn(tr('Buscar una pieza (/)'), Search, () => { setFinding((v) => !v); setQuery(''); }, finding)}
        {order.length > 0 && <button type="button" className="btn sm" aria-pressed={playing} onClick={tell} title={tr('Recorre las flechas una a una (espacio)')}>{playing ? <Pause /> : <Play />}{playing ? tr('Pausar') : tr('Recorrer')}</button>}
        {onIso && <button type="button" className="btn sm" aria-pressed={iso} onClick={onIso} title={iso ? tr('Verlo plano') : tr('Verlo en perspectiva')}><Cube />{tr('3D')}</button>}
        {onTurn && btn(tr('Girar el sentido'), RotateCw, onTurn)}
        {btn(tr('Alejar'), Minus, () => zoom(0.8))}{btn(tr('Acercar'), Plus, () => zoom(1.25))}{btn(tr('Verlo entero (0)'), ScanSearch, () => fit())}
        {btn(screen ? tr('Salir de pantalla completa') : tr('Pantalla completa'), screen ? Minimize2 : Maximize2, () => void (screen ? document.exitFullscreen() : box.current?.requestFullscreen()))}
        <MoreMenu items={items} />
      </div>
      <div className="ds-frame" ref={view} style={screen ? undefined : { height: own }} tabIndex={0} role="group" aria-label={tr('{title}: arrastra para moverlo, +/− para acercar, Enter sobre una pieza abre su ficha', { title: title || tr('Diagrama') })}
        onPointerDown={pan.down} onPointerMove={pan.move} onPointerUp={up} onPointerCancel={pan.up} onKeyDown={key}
        onPointerOver={(e) => { if (!pan.busy()) setHover(idAt(e.target)); }} onPointerLeave={() => setHover(null)} onDoubleClick={(e) => { const id = idAt(e.target); if (id) focusOn([id], true); else zoom(1.5, { x: e.clientX, y: e.clientY }); }}>
        <div ref={stage} className={`ds-stage${glide ? ' glide' : ''}`} style={{ width: size.w, height: size.h, transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})` }} dangerouslySetInnerHTML={html} />
        {(size.w * t.s > width * 1.15 || size.h * t.s > own * 1.15) && width > 480 && <MiniMap {...{ scene, size, t, iso, spot }} frame={{ w: width, h: screen ? window.innerHeight : own }} onMove={(x, y) => go((v) => ({ ...v, x: width / 2 - x * v.s, y: (screen ? window.innerHeight : own) / 2 - y * v.s }), false)} />}
      </div>
      {card && (
        <aside className="ds-card" aria-label={card.name}>
          <header>
            {card.icon && iconOf(card.icon) && <span className="ds-ico" aria-hidden="true" style={iconOf(card.icon)!.tile ? { background: `linear-gradient(135deg, ${iconOf(card.icon)!.tile!.join(', ')})`, color: '#fff' } : undefined}><svg viewBox="0 0 24 24"><g className="ds-g" dangerouslySetInnerHTML={{ __html: iconOf(card.icon)!.body }} /></svg></span>}
            <b>{card.name}{card.sub && <small>{card.sub}</small>}</b>
            <button type="button" className="btn sm icon" aria-label={tr('Cerrar')} onClick={() => setPicked(null)}><X /></button>
          </header>
          {card.note && <p>{card.note}</p>}
          {card.facts.length > 0 && <dl>{card.facts.map(([k, v]) => <div key={k}><dt>{factName(k)}</dt><dd>{v}</dd></div>)}</dl>}
          {([[tr('Le llega de'), card.into], [tr('Va a'), card.from]] as const).map(([label, list]) => list.length > 0 && (
            <div key={label} className="ds-links"><h4>{label}<span className="num">{list.length}</span></h4><ul>{list.map((l) => <li key={l.edge}><button type="button" onClick={() => { setPicked(l.id); focusOn([l.id]); }}>{l.name}</button>{l.label && <small>{l.label}</small>}</li>)}</ul></div>
          ))}
          {card.holds.length > 0 && <div className="ds-links"><h4>{tr('Contiene')}<span className="num">{card.holds.length}</span></h4><ul>{card.holds.map((h) => <li key={h.id}><button type="button" onClick={() => { setPicked(h.id); focusOn([h.id]); }}>{h.name}</button></li>)}</ul></div>}
          {card.ref && <a className="btn sm" href={pageOf(card.ref)}><ExternalLink />{tr('Abrir su ficha')}</a>}
        </aside>
      )}
      {told && (
        <div className="ds-tale" role="status">
          {btn(tr('Anterior'), ChevronLeft, () => jump(step - 1))}
          {btn(playing ? tr('Pausar') : tr('Seguir'), playing ? Pause : Play, () => setPlaying((v) => !v))}
          {btn(tr('Siguiente'), ChevronRight, () => jump(step + 1))}
          <span className="ds-say"><span className="num">{step + 1}/{order.length}</span> <b>{nameOf(told.from)}</b> → <b>{nameOf(told.to)}</b>{told.label && <em>{told.label}</em>}</span>
          {btn(tr('Terminar el recorrido'), X, stop)}
          <i style={{ width: `${((step + 1) / order.length) * 100}%` }} />
        </div>
      )}
    </section>
  );
}

function MiniMap({ scene, size, t, iso, spot, frame, onMove }: { scene: Scene; size: { w: number; h: number }; t: View; iso: boolean; spot: (id: string) => { x: number; y: number; w: number; h: number } | undefined; frame: { w: number; h: number }; onMove: (x: number, y: number) => void }) {
  const k = Math.min(170 / size.w, 120 / size.h);
  // from a corner a piece is where it is seen, not where it is on the ground
  const [seen, setSeen] = useState<Array<{ id: string; x: number; y: number; w: number; h: number }>>([]);
  useEffect(() => { if (iso) setSeen(scene.nodes.flatMap((n) => { const b = spot(n.id); return b ? [{ id: n.id, ...b }] : []; })); }, [iso, scene, spot]);
  const at = (e: RPointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); onMove((e.clientX - r.left) / k, (e.clientY - r.top) / k); };
  return (
    <svg className="ds-mini" width={size.w * k} height={size.h * k} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true"
      onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); at(e); }} onPointerMove={(e) => { if (e.buttons) { e.stopPropagation(); at(e); } }} onPointerUp={(e) => e.stopPropagation()}>
      {!iso && scene.groups.map((g) => <rect key={g.id} className="g" x={g.x} y={g.y} width={g.w} height={g.h} rx="10" />)}
      {(iso ? seen : scene.nodes).map((n) => <rect key={n.id} className="n" x={n.x} y={n.y} width={n.w} height={n.h} rx="8" />)}
      <rect className="v" x={-t.x / t.s} y={-t.y / t.s} width={frame.w / t.s} height={frame.h / t.s} rx="8" />
    </svg>
  );
}
