/**
 * The stage every diagram of Laru is shown on: it draws a scene of the engine in a frame the reader moves in (Frame). A
 * piece lights what it is joined to and opens its card; it is turned, seen from a corner and taken away as SVG, PNG or
 * Mermaid.
 */
import { Box as Cube, Download, ExternalLink, RotateCw, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode } from 'react';
import { draw, readDiagram, sceneOf, sequenceScene, iconOf, toMermaid, type BuildOptions, type DiagramKind, type DiagramModel, type Scene, type SequenceModel } from '@laru/diagrams';
import { bestWay, cardOf, factName, heightFor, logoFinder, related } from '../lib/diagramView.ts';
import { download } from '../lib/download.ts';
import { tr } from '../lib/i18n.ts';
import { stillness } from '../lib/panZoom.ts';
import { pageOf } from '../lib/route.ts';
import { Frame, toolButton, type FrameHandle } from './Frame.tsx';
import { useLogos } from './TechIcon.tsx';
import { copy, toast } from './ui.tsx';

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
  const stage = useRef<HTMLDivElement>(null), frame = useRef<FrameHandle>(null);
  const size = useMemo(() => { const m = /viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg)!; return { w: Number(m[3]), h: Number(m[4]) }; }, [svg]);
  const [hover, setHover] = useState<string | null>(null), [picked, setPicked] = useState<string | null>(null);
  const [told, setTold] = useState<string | null>(null), [found, setFound] = useState<string[]>([]);
  // the height it may take, not the one it has: a drawing turned to fit must not be turned back by the frame it got
  const room = useCallback((w: number, h: number) => roomIs(w, document.fullscreenElement ? h : height ?? max), [roomIs, height, max]);

  /** Where a piece is on the drawing, whatever way it is seen. */
  const spot = useCallback((id: string) => {
    const el = stage.current?.querySelector<SVGGElement>(`.dg-n[data-id="${CSS.escape(id)}"], .dg-g[data-id="${CSS.escape(id)}"], .dg-e[data-id="${CSS.escape(id)}"]`), root = stage.current?.querySelector('svg.dg')?.getBoundingClientRect();
    if (!el || !root?.width) return undefined;
    const r = el.getBoundingClientRect(), k = size.w / root.width;
    return { x: (r.left - root.left) * k, y: (r.top - root.top) * k, w: r.width * k, h: r.height * k };
  }, [size]);

  // what is lit: the arrow being told, what the search finds, what is under the pointer or what was chosen
  const lit = useMemo(() => {
    if (told) return related(scene, told);
    if (found.length) return new Set(found);
    const id = hover ?? picked;
    return id ? related(scene, id) : null;
  }, [told, found, hover, picked, scene]);
  useEffect(() => {
    const root = stage.current?.querySelector('svg.dg');
    if (!root) return;
    root.classList.toggle('dim', Boolean(lit));
    root.querySelectorAll<SVGGElement>('.dg-n,.dg-e,.dg-l,.dg-g').forEach((el) => el.classList.toggle('lit', Boolean(lit?.has(el.dataset.id ?? ''))));
  }, [lit, svg]);

  // the arrow being told, with a packet along it
  useEffect(() => {
    if (!told || stillness()) return;
    const g = stage.current?.querySelector<SVGGElement>(`.dg-e[data-id="${CSS.escape(told)}"]`), d = g?.querySelector('.line')?.getAttribute('d');
    if (!g || !d) return;
    const NS = 'http://www.w3.org/2000/svg', dot = document.createElementNS(NS, 'circle'), move = document.createElementNS(NS, 'animateMotion');
    dot.setAttribute('r', iso ? '9' : '6'); dot.setAttribute('class', 'packet');
    for (const [k, v] of Object.entries({ path: d, dur: '1.15s', repeatCount: 'indefinite', calcMode: 'spline', keyTimes: '0;1', keySplines: '.4 0 .2 1', begin: 'indefinite' })) move.setAttribute(k, v);
    dot.append(move); g.append(dot);
    move.beginElement();
    return () => dot.remove();
  }, [told, iso, svg]);

  const idAt = (target: EventTarget | null) => (target as Element | null)?.closest?.<SVGGElement>('.dg-n, .dg-e, .dg-g')?.dataset.id ?? null;
  const key = (e: RKeyboardEvent) => {
    const id = idAt(e.target);
    if (e.key === 'Escape' && picked) { e.preventDefault(); e.stopPropagation(); setPicked(null); return true; }
    if (!id || (e.key !== 'Enter' && e.key !== ' ')) return false;
    e.preventDefault(); setPicked(id);
    return true;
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
  const card = picked ? cardOf(scene, picked) : undefined;
  const html = useMemo(() => ({ __html: svg }), [svg]);
  return (
    <Frame drawn={scene} size={size} name={title} label={tr('{title}: arrastra para moverlo, +/− para acercar, Enter sobre una pieza abre su ficha', { title: title || tr('Diagrama') })}
      height={(w) => height ?? heightFor(size, w, max)} full={full} head={head} items={items} spot={spot} stage={stage} handle={frame} onRoom={room} idAt={idAt} onKey={key}
      onTell={(id) => { setTold(id); if (id) setPicked(null); }} onFound={setFound} onOver={(e) => setHover(idAt(e.target))} onLeave={() => setHover(null)} onPress={(e) => { const id = idAt(e.target); setPicked((p) => (id === p ? null : id)); }}
      tools={<>
        {onIso && <button type="button" className="btn sm" aria-pressed={iso} onClick={onIso} title={iso ? tr('Verlo plano') : tr('Verlo en perspectiva')}><Cube />{tr('3D')}</button>}
        {onTurn && toolButton(tr('Girar el sentido'), RotateCw, onTurn)}
      </>}
      aside={card && (
        <aside className="ds-card" aria-label={card.name}>
          <header>
            {card.icon && iconOf(card.icon) && <span className="ds-ico" aria-hidden="true" style={iconOf(card.icon)!.tile ? { background: `linear-gradient(135deg, ${iconOf(card.icon)!.tile!.join(', ')})`, color: '#fff' } : undefined}><svg viewBox="0 0 24 24"><g className="ds-g" dangerouslySetInnerHTML={{ __html: iconOf(card.icon)!.body }} /></svg></span>}
            <b>{card.name}{card.sub && <small>{card.sub}</small>}</b>
            <button type="button" className="btn sm icon" aria-label={tr('Cerrar')} onClick={() => setPicked(null)}><X /></button>
          </header>
          {card.note && <p>{card.note}</p>}
          {card.facts.length > 0 && <dl>{card.facts.map(([k, v]) => <div key={k}><dt>{factName(k)}</dt><dd>{v}</dd></div>)}</dl>}
          {([[tr('Le llega de'), card.into], [tr('Va a'), card.from]] as const).map(([label, list]) => list.length > 0 && (
            <div key={label} className="ds-links"><h4>{label}<span className="num">{list.length}</span></h4><ul>{list.map((l) => <li key={l.edge}><button type="button" onClick={() => { setPicked(l.id); frame.current?.look([l.id]); }}>{l.name}</button>{l.label && <small>{l.label}</small>}</li>)}</ul></div>
          ))}
          {card.holds.length > 0 && <div className="ds-links"><h4>{tr('Contiene')}<span className="num">{card.holds.length}</span></h4><ul>{card.holds.map((h) => <li key={h.id}><button type="button" onClick={() => { setPicked(h.id); frame.current?.look([h.id]); }}>{h.name}</button></li>)}</ul></div>}
          {card.ref && <a className="btn sm" href={pageOf(card.ref)}><ExternalLink />{tr('Abrir su ficha')}</a>}
        </aside>
      )}>
      <div dangerouslySetInnerHTML={html} />
    </Frame>
  );
}
