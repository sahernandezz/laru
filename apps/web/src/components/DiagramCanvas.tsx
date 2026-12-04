/**
 * The canvas of the editor of diagrams: the class's own pieces on the left, the drawing in the middle, what is chosen on
 * the right. A piece is dragged from the palette into the frame it belongs to, or from one frame to another; an arrow is
 * pulled out of a piece's handle. Nothing is placed by hand: the engine lays the drawing out after each change, and
 * every piece glides to where it goes.
 */
import { ArrowLeftRight, Minus, Plus, Redo2, RotateCw, ScanSearch, Trash2, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { draw, FAMILY, iconOf, isGroupShape, PROVIDER_NAME, removeNode, sceneOf, SERVICES, shapeSpec, type DiagramKind, type DiagramModel, type DiagramNode, type PaletteItem, type Provider, type Scene } from '@laru/diagrams';
import { add, change, changeEdge, connect, framesFor, moveInto, piecesOf } from '../lib/diagramEdit.ts';
import { logoFinder } from '../lib/diagramView.ts';
import { tr } from '../lib/i18n.ts';
import { stillness, usePanZoom } from '../lib/panZoom.ts';
import { useLogos } from './TechIcon.tsx';
import { Explain } from './ui.tsx';

const CARDS: Array<[string, () => string]> = [['||', () => tr('uno')], ['o|', () => tr('cero o uno')], ['o{', () => tr('cero o muchos')], ['|{', () => tr('uno o muchos')]];
const LEFT: Record<string, string> = { '||': '||', 'o|': '|o', 'o{': '}o', '|{': '}|' };
const pieceAt = (x: number, y: number) => document.elementsFromPoint(x, y).map((el) => el.closest<SVGGElement>('.ed-stage .dg-n')?.dataset.id).find(Boolean);
const frameAt = (x: number, y: number) => document.elementsFromPoint(x, y).map((el) => el.closest<SVGGElement>('.ed-stage .dg-g')?.dataset.id).find(Boolean);

type Drag = { kind: 'new'; item: PaletteItem; x: number; y: number } | { kind: 'piece'; id: string; x: number; y: number; far: boolean } | { kind: 'wire'; from: string; x: number; y: number };

export function DiagramCanvas({ model, kind, onChange }: { model: DiagramModel; kind: DiagramKind; onChange: (m: DiagramModel) => void }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, ''), logos = useLogos(), logo = useMemo(() => logoFinder(logos), [logos]);
  const view = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null);
  const [past, setPast] = useState<DiagramModel[]>([]), [next, setNext] = useState<DiagramModel[]>([]);
  const [chosen, setChosen] = useState<string | null>(null), [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null), [over, setOver] = useState<string | null>(null);
  const pieces = useMemo(() => piecesOf(kind), [kind]);
  const scene: Scene = useMemo(() => sceneOf(model, logo ? { logo: (n) => Boolean(logo(n)) } : {}), [model, logo]);
  const svg = useMemo(() => draw(scene, { id: `ed${uid}`, still: true, ...(logo ? { logo } : {}) }), [scene, uid, logo]);
  const html = useMemo(() => ({ __html: svg }), [svg]);
  const size = useMemo(() => ({ w: scene.w, h: scene.h }), [scene.w, scene.h]);
  const { t, glide, width, fit, zoom, pan } = usePanZoom(view, size, () => true);
  // a drawing that grows or shrinks is brought whole into view again
  const first = useRef(true);
  useLayoutEffect(() => { if (width) { fit(!first.current); first.current = false; } }, [width, fit]);

  const put = useCallback((m: DiagramModel) => { if (m === model) return; setPast((p) => [...p.slice(-60), model]); setNext([]); onChange(m); }, [model, onChange]);
  const undo = () => { const m = past.at(-1); if (m) { setPast((p) => p.slice(0, -1)); setNext((n) => [...n, model]); onChange(m); } };
  const redo = () => { const m = next.at(-1); if (m) { setNext((n) => n.slice(0, -1)); setPast((p) => [...p, model]); onChange(m); } };
  const drop = (id: string) => { put(model.edges.some((e) => e.id === id) ? { ...model, edges: model.edges.filter((e) => e.id !== id) } : removeNode(model, id)); setChosen(null); };
  const insert = (item: PaletteItem, parent?: string) => { const r = add(model, item, parent); put(r.model); setChosen(r.id); if (!item.group) setRenaming(r.id); };

  // every piece glides from where it was to where it goes
  const before = useRef<Scene | null>(null);
  useLayoutEffect(() => {
    const was = before.current, root = stage.current;
    before.current = scene;
    if (!was || !root || stillness()) return;
    const old = new Map([...was.nodes, ...was.groups].map((n) => [n.id, n]));
    for (const n of [...scene.nodes, ...scene.groups]) {
      const o = old.get(n.id);
      root.querySelectorAll<SVGGElement>(`.dg-n[data-id="${CSS.escape(n.id)}"], .dg-g[data-id="${CSS.escape(n.id)}"]`).forEach((el) => {
        if (!o) el.animate([{ opacity: 0, transform: 'scale(.8)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
        else if (o.x !== n.x || o.y !== n.y) el.animate([{ transform: `translate(${o.x - n.x}px, ${o.y - n.y}px)` }, { transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.2,.8,.2,1)' });
      });
    }
    root.querySelectorAll<SVGGElement>('.dg-e, .dg-l').forEach((el) => el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 340 }));
  }, [scene]);
  useEffect(() => {
    stage.current?.querySelectorAll<SVGGElement>('.dg-n,.dg-e,.dg-l,.dg-g').forEach((el) => { el.classList.toggle('lit', el.dataset.id === chosen); el.classList.toggle('over', el.dataset.id === over); });
  }, [chosen, over, svg]);

  const spot = (id: string) => scene.nodes.find((n) => n.id === id) ?? scene.groups.find((g) => g.id === id);
  const screen = (x: number, y: number) => ({ x: x * t.s + t.x, y: y * t.s + t.y });

  const down = (e: RPointerEvent) => {
    const el = e.target as Element, id = el.closest<SVGGElement>('.dg-n')?.dataset.id;
    if (el.closest('input')) return;
    setRenaming(null);
    if (id && e.button === 0) { setChosen(id); setDrag({ kind: 'piece', id, x: e.clientX, y: e.clientY, far: false }); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); return; }
    pan.down(e);
  };
  const move = (e: RPointerEvent) => {
    if (!drag) { pan.move(e); return; }
    const far = drag.kind === 'piece' && (drag.far || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6);
    if (drag.kind === 'piece') { if (far) { setDrag({ ...drag, far: true }); setOver(frameAt(e.clientX, e.clientY) ?? null); ghost.current = { x: e.clientX, y: e.clientY }; redraw((n) => n + 1); } return; }
    setDrag({ ...drag, x: e.clientX, y: e.clientY });
    setOver((drag.kind === 'wire' ? pieceAt(e.clientX, e.clientY) ?? frameAt(e.clientX, e.clientY) : frameAt(e.clientX, e.clientY)) ?? null);
  };
  const ghost = useRef({ x: 0, y: 0 }), [, redraw] = useState(0);
  const up = (e: RPointerEvent) => {
    const d = drag;
    setDrag(null); setOver(null);
    if (!d) { if (pan.up(e)) setChosen((e.target as Element).closest<SVGGElement>('.dg-e, .dg-g')?.dataset.id ?? null); return; }
    if (d.kind === 'piece' && d.far) put(moveInto(model, d.id, frameAt(e.clientX, e.clientY)));
    if (d.kind === 'wire') { const to = pieceAt(e.clientX, e.clientY) ?? frameAt(e.clientX, e.clientY); if (to && to !== d.from) { const m = connect(model, d.from, to); put(m); setChosen(m.edges.at(-1)?.id ?? null); } }
    if (d.kind === 'new') { const r = view.current!.getBoundingClientRect(); if (e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) insert(d.item, frameAt(e.clientX, e.clientY)); }
  };
  const key = (e: RKeyboardEvent) => {
    if ((e.target as Element).closest('input, textarea, select')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && chosen) { e.preventDefault(); drop(chosen); }
    else if (e.key === 'Escape' && chosen) { e.preventDefault(); e.stopPropagation(); setChosen(null); }
    else if (e.key === 'F2' && chosen && spot(chosen)) { e.preventDefault(); setRenaming(chosen); }
    else if (e.key === 'Enter') { const id = (e.target as Element).closest<SVGGElement>('.dg-n')?.dataset.id; if (id) { e.preventDefault(); setChosen(id); } }
    else if (e.key === '0') fit(); else if (e.key === '+' || e.key === '=') zoom(1.25); else if (e.key === '-') zoom(0.8);
  };
  const btn = (label: string, I: typeof Plus, on: () => void, off = false) => <button type="button" className="btn sm icon" aria-label={label} title={label} disabled={off} onClick={on}><I /></button>;
  const node = chosen ? model.nodes.find((n) => n.id === chosen) : undefined, edge = chosen ? model.edges.find((e) => e.id === chosen) : undefined;
  const at = node && spot(node.id), handle = at && !drag && screen(at.x + at.w, at.y + at.h / 2), wire = drag?.kind === 'wire' ? spot(drag.from) : undefined, name = renaming ? spot(renaming) : undefined;
  const namePos = name && screen(name.x + name.w / 2, name.y + name.h / 2);

  return (
    <div className="ed" onKeyDown={key} onPointerMove={drag?.kind === 'new' ? move : undefined} onPointerUp={drag?.kind === 'new' ? up : undefined}>
      <aside className="ed-palette" aria-label={tr('Piezas de esta clase')}>
        <h4>{tr('Piezas')}</h4>
        <ul>{pieces.map((p) => <li key={p.shape}><button type="button" title={p.hint || undefined} onClick={() => { if (!drag) insert(p, node && isGroupShape(node.shape) ? node.id : node?.parent); }}
          onPointerDown={(e) => { if (e.button === 0) { (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId); const s = { x: e.clientX, y: e.clientY }; const on = (m: PointerEvent) => { if (Math.hypot(m.clientX - s.x, m.clientY - s.y) > 8) { off(); setDrag({ kind: 'new', item: p, x: m.clientX, y: m.clientY }); } }, off = () => { removeEventListener('pointermove', on); removeEventListener('pointerup', off); }; addEventListener('pointermove', on); addEventListener('pointerup', off); } }}>
          <Glyph shape={p.shape} group={p.group} /><span>{p.label}</span></button></li>)}</ul>
        <Explain as="p" className="faint">{tr('Pulsa o arrastra una pieza al dibujo. Para unir dos, tira del punto de una hasta la otra.')}</Explain>
      </aside>
      <div className={`ed-view${drag ? ` is-${drag.kind}` : ''}`} ref={view} tabIndex={0} role="application" aria-label={tr('Lienzo del diagrama')} onPointerDown={down} onPointerMove={(e) => { if (drag?.kind !== 'new') move(e); }} onPointerUp={(e) => { if (drag?.kind !== 'new') up(e); }} onPointerCancel={() => { setDrag(null); setOver(null); }}
        onDoubleClick={(e) => { const id = (e.target as Element).closest<SVGGElement>('.dg-n, .dg-g')?.dataset.id; if (id) { setChosen(id); setRenaming(id); } else if (pieces[0]) insert(pieces[0]); }}>
        <div ref={stage} className={`ed-stage ds-stage${glide ? ' glide' : ''}`} style={{ width: size.w, height: size.h, transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})` }} dangerouslySetInnerHTML={html} />
        {!model.nodes.length && <p className="ed-empty">{tr('Arrastra aquí la primera pieza, o haz doble clic.')}</p>}
        {handle && node && !renaming && <button type="button" className="ed-handle" style={{ left: handle.x, top: handle.y }} aria-label={tr('Tirar una flecha desde {name}', { name: node.name })} title={tr('Tira hasta otra pieza para unirlas')}
          onPointerDown={(e) => { e.stopPropagation(); view.current!.setPointerCapture(e.pointerId); setDrag({ kind: 'wire', from: node.id, x: e.clientX, y: e.clientY }); }}><Plus /></button>}
        {wire && drag?.kind === 'wire' && (() => { const a = screen(wire.x + wire.w / 2, wire.y + wire.h / 2), r = view.current!.getBoundingClientRect(); return <svg className="ed-wire" aria-hidden="true"><line x1={a.x} y1={a.y} x2={drag.x - r.left} y2={drag.y - r.top} /></svg>; })()}
        {name && namePos && <input className="ed-name" autoFocus defaultValue={model.nodes.find((n) => n.id === renaming)?.name} style={{ left: namePos.x, top: namePos.y, width: Math.max(140, name.w * t.s) }} aria-label={tr('Nombre')} onFocus={(e) => e.currentTarget.select()} onPointerDown={(e) => e.stopPropagation()}
          onBlur={(e) => { const v = e.currentTarget.value.trim(); if (v && renaming) put(change(model, renaming, { name: v })); setRenaming(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.currentTarget.value = ''; setRenaming(null); } }} />}
        {drag?.kind === 'piece' && drag.far && <span className="ed-ghost" style={{ left: ghost.current.x, top: ghost.current.y }}>{node?.name}</span>}
        {drag?.kind === 'new' && <span className="ed-ghost" style={{ left: drag.x, top: drag.y }}>{drag.item.label}</span>}
        <div className="ed-tools" role="toolbar" aria-label={tr('Herramientas del lienzo')}>
          {btn(tr('Deshacer (⌘Z)'), Undo2, undo, !past.length)}{btn(tr('Rehacer (⇧⌘Z)'), Redo2, redo, !next.length)}<i />
          {FAMILY[kind] === 'flow' && btn(tr('Girar el sentido'), RotateCw, () => put({ ...model, direction: model.direction === 'LR' ? 'TB' : 'LR' }))}
          {btn(tr('Alejar'), Minus, () => zoom(0.8))}{btn(tr('Acercar'), Plus, () => zoom(1.25))}{btn(tr('Verlo entero (0)'), ScanSearch, () => fit())}
        </div>
      </div>
      <aside className="ed-props" aria-label={tr('Lo elegido')}>
        {node ? <NodeProps key={node.id} {...{ model, node, put }} onDrop={() => drop(node.id)} onChoose={setChosen} />
          : edge ? <EdgeProps key={edge.id} {...{ model, put }} edge={edge} onDrop={() => drop(edge.id)} />
            : <><h4>{tr('El diagrama')}</h4><Text label={tr('Título')} value={model.title} onSave={(v) => put({ ...model, title: v })} /><p className="faint">{model.nodes.length}{' '}{tr('piezas ·')}{' '}{model.edges.length}{' '}{tr('flechas')}</p><Explain as="p" className="faint">{tr('Elige una pieza o una flecha para cambiarla. Doble clic en una pieza cambia su nombre; Supr la borra.')}</Explain></>}
      </aside>
    </div>
  );
}

/** What a piece of the palette looks like. */
function Glyph({ shape, group }: { shape: string; group: boolean }) {
  const d = group ? 'M3 6h18v13H3z' : /Person/.test(shape) ? 'M12 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM5 20v-3a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v3z' : /Db$|Db_Ext|cylinder/.test(shape) ? 'M4 7c0-4 16-4 16 0v10c0 4-16 4-16 0zM4 7c0 4 16 4 16 0' : /Queue/.test(shape) ? 'M6 6h12c4 0 4 12 0 12H6c-4 0-4-12 0-12zM18 6c-4 0-4 12 0 12' : shape === 'diamond' ? 'M12 4l9 8-9 8-9-8z' : shape === 'hexagon' ? 'M7 5h10l4 7-4 7H7l-4-7z' : shape === 'stadium' || shape === 'state' ? 'M8 6h8a6 6 0 0 1 0 12H8A6 6 0 0 1 8 6z' : shape === 'terminal' ? 'M12 5a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6z' : shape === 'entity' ? 'M4 4h16v16H4zM4 9h16M4 14h16' : shape === 'icon' ? 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM9 9h6v6H9z' : 'M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z';
  return <svg viewBox="0 0 24 24" aria-hidden="true" className={group ? 'frame' : /_Ext/.test(shape) ? 'ext' : undefined}><path d={d} /></svg>;
}

function Text({ label, value, onSave, rows, hint }: { label: string; value: string; onSave: (v: string) => void; rows?: number; hint?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const save = () => { if (v !== value) onSave(v); };
  return <label className="ed-field"><span>{label}</span>{rows ? <textarea className="mono" rows={rows} value={v} placeholder={hint} onChange={(e) => setV(e.target.value)} onBlur={save} /> : <input value={v} placeholder={hint} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />}</label>;
}

function NodeProps({ model, node, put, onDrop, onChoose }: { model: DiagramModel; node: DiagramNode; put: (m: DiagramModel) => void; onDrop: () => void; onChoose: (id: string) => void }) {
  const spec = shapeSpec(node.shape, FAMILY[model.kind]), frames = framesFor(model, node.id), set = (patch: Partial<DiagramNode>) => put(change(model, node.id, patch)), group = isGroupShape(node.shape);
  const links = model.edges.filter((e) => e.from === node.id || e.to === node.id), nameOf = (id: string) => model.nodes.find((n) => n.id === id)?.name ?? id;
  return (
    <>
      <h4>{group ? tr('Recuadro') : tr('Pieza')}</h4>
      <Text label={tr('Nombre')} value={node.name} onSave={(name) => set({ name })} />
      {spec.fields.includes('technology') && <Text label={tr('Tecnología')} value={node.technology ?? ''} onSave={(technology) => set({ technology })} />}
      {(spec.fields.includes('description') || FAMILY[model.kind] === 'state') && node.shape !== 'terminal' && <Text label={tr('Descripción')} value={node.description ?? ''} rows={3} onSave={(description) => set({ description })} />}
      {node.shape === 'entity' && <Text label={tr('Campos, uno por línea: tipo nombre PK')} value={(node.attributes ?? []).join('\n')} rows={8} hint="uuid id PK" onSave={(a) => set({ attributes: a.split('\n').map((x) => x.trim()).filter(Boolean) })} />}
      {FAMILY[model.kind] === 'flow' && !group && <IconPick value={node.icon} onPick={(icon) => set({ icon })} />}
      {frames.length > 0 && <label className="ed-field"><span>{tr('Dentro de')}</span><select value={node.parent ?? ''} onChange={(e) => put(moveInto(model, node.id, e.target.value || undefined))}><option value="">{tr('ninguno')}</option>{frames.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>}
      <label className="ed-field"><span>{tr('Unir con')}</span><select value="" onChange={(e) => { if (e.target.value) put(connect(model, node.id, e.target.value)); }}><option value="">{tr('elige una pieza')}</option>{model.nodes.filter((n) => n.id !== node.id && !model.edges.some((e) => e.from === node.id && e.to === n.id)).map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
      {links.length > 0 && <ul className="ed-links">{links.map((e) => <li key={e.id}><button type="button" onClick={() => onChoose(e.id)}>{e.from === node.id ? `→ ${nameOf(e.to)}` : `← ${nameOf(e.from)}`}{e.label && <small>{e.label}</small>}</button></li>)}</ul>}
      <button type="button" className="btn sm" onClick={onDrop}><Trash2 />{group ? tr('Quitar el recuadro') : tr('Borrar la pieza')}</button>
    </>
  );
}

function EdgeProps({ model, edge, put, onDrop }: { model: DiagramModel; edge: DiagramModel['edges'][number]; put: (m: DiagramModel) => void; onDrop: () => void }) {
  const nameOf = (id: string) => model.nodes.find((n) => n.id === id)?.name ?? id, set = (patch: Partial<typeof edge>) => put(changeEdge(model, edge.id, patch)), family = FAMILY[model.kind];
  const card = (label: string, value: string | undefined, left: boolean) => <label className="ed-field"><span>{label}</span><select value={CARDS.find(([k]) => (left ? LEFT[k] : k) === value)?.[0] ?? '||'} onChange={(e) => set(left ? { fromCard: LEFT[e.target.value] } : { toCard: e.target.value })}>{CARDS.map(([k, name]) => <option key={k} value={k}>{name()}</option>)}</select></label>;
  return (
    <>
      <h4>{tr('Flecha')}</h4>
      <p><b>{nameOf(edge.from)}</b> → <b>{nameOf(edge.to)}</b></p>
      <Text label={tr('Qué pasa por ella')} value={edge.label ?? ''} onSave={(label) => set({ label })} />
      {family === 'c4' && <Text label={tr('Tecnología')} value={edge.technology ?? ''} onSave={(technology) => set({ technology })} />}
      {family === 'er' && <>{card(nameOf(edge.from), edge.fromCard, true)}{card(nameOf(edge.to), edge.toCard, false)}</>}
      <button type="button" className="btn sm" onClick={() => set({ from: edge.to, to: edge.from })}><ArrowLeftRight />{tr('Darle la vuelta')}</button>
      <button type="button" className="btn sm" onClick={onDrop}><Trash2 />{tr('Borrar la flecha')}</button>
    </>
  );
}

/** The icon of a piece: the services of each provider, by name. */
function IconPick({ value, onPick }: { value?: string; onPick: (v: string | undefined) => void }) {
  const [q, setQ] = useState(''), [p, setP] = useState<Provider>(() => iconOf(value)?.provider ?? 'aws');
  const found = Object.entries(q.trim() ? Object.fromEntries((Object.keys(SERVICES) as Provider[]).flatMap((x) => Object.entries(SERVICES[x]).map(([k, s]) => [`${x}:${k}`, s]))) : Object.fromEntries(Object.entries(SERVICES[p]).map(([k, s]) => [`${p}:${k}`, s]))).filter(([k, s]) => !q.trim() || `${k} ${s[0]}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <details className="ed-icons" open={Boolean(value)}>
      <summary>{tr('Icono')}{value && <span className="faint">{iconOf(value)?.label ?? value}</span>}</summary>
      <div className="seg" role="group" aria-label={tr('Proveedor')}>{(Object.keys(SERVICES) as Provider[]).map((x) => <button key={x} type="button" aria-pressed={x === p && !q} onClick={() => { setP(x); setQ(''); }}>{PROVIDER_NAME[x].replace('Google Cloud', 'GCP').replace('Kubernetes', 'K8s')}</button>)}</div>
      <input value={q} placeholder={tr('Buscar un servicio')} aria-label={tr('Buscar un servicio')} onChange={(e) => setQ(e.target.value)} />
      <div className="ed-grid">
        {value && <button type="button" title={tr('Sin icono')} aria-label={tr('Sin icono')} onClick={() => onPick(undefined)}>×</button>}
        {found.map(([k, s]) => { const i = iconOf(k)!; return <button key={k} type="button" aria-pressed={k === value} title={s[0]} aria-label={s[0]} style={{ background: `linear-gradient(135deg, ${i.tile!.join(', ')})` }} onClick={() => onPick(k)}><svg viewBox="0 0 24 24"><g className="ds-g" dangerouslySetInnerHTML={{ __html: i.body }} /></svg></button>; })}
      </div>
    </details>
  );
}
