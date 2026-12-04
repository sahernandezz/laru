/**
 * The editor of diagrams: a class of boxes is edited on Laru's own canvas and a sequence as a list; any class can be
 * edited as text, with the drawing beside it as it is written. The rules of the class are underneath either way.
 * «Aplicar» hands the diagram back, as text, to the field it came from: the piece is saved as any other edit.
 */
import { Check, CircleAlert, Code2, FileText, TriangleAlert, Waypoints, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { DIAGRAM_STANDARDS, dialectOf, emptyModel, emptySequence, FAMILY, fromMermaid, inSpanish, kindOfDialect, lintDiagramOfKind, parseSequence, toMermaid, toSequence, type DiagramKind, type DiagramModel, type SequenceModel } from '@laru/diagrams';
import { ask } from '../lib/ask.ts';
import { Diagram, Inline } from '../lib/md.tsx';
import { DiagramCanvas } from './DiagramCanvas.tsx';
import { SequenceEditor } from './SequenceEditor.tsx';
import { tr } from '../lib/i18n.ts';
import { Explain } from './ui.tsx';

type Drawing = DiagramModel | (SequenceModel & { kind: 'sequence' });
/** A class with a canvas: the ones of boxes, and the sequence. A roadmap, the branches and some code's classes are written. */
const onCanvas = (k?: DiagramKind) => Boolean(k && (k === 'sequence' || FAMILY[k] !== 'text'));
/** The drawing of a text for a class, or why it cannot be one. */
function drawingOf(code: string, kind: DiagramKind): { drawing?: Drawing; why?: string } {
  if (kind === 'sequence') {
    // a text of another class is not a list of messages
    if (code.trim() && dialectOf(code) !== 'sequenceDiagram') return { why: tr('este texto no es de esta clase') };
    const r = parseSequence(code.trim() || 'sequenceDiagram');
    return r.model ? { drawing: { ...(code.trim() ? r.model : emptySequence()), kind: 'sequence' } } : { why: tr('la secuencia no se pudo leer') };
  }
  if (!code.trim()) return { drawing: emptyModel(kind) };
  const r = fromMermaid(code, kind);
  if (!r) return { why: tr('este texto no es de esta clase') };
  if (r.unsupported.length) return { why: tr('el lienzo no sabe representar: {join}', { join: r.unsupported.slice(0, 3).join('; ') }) };
  return { drawing: r.model };
}
const textOf = (d: Drawing) => (d.kind === 'sequence' ? toSequence(d as SequenceModel) : toMermaid(d as DiagramModel));

const authored = Object.values(DIAGRAM_STANDARDS).filter((c) => c.origin === 'authored').map(inSpanish);

export function DiagramEditor({ code: initial, kinds, onApply, onClose }: { code: string; kinds?: string[]; onApply: (code: string) => void; onClose: () => void }) {
  const [code, setCode] = useState(initial);
  // what is drawn follows the text a moment later, so typing never waits for the engine
  const [drawn, setDrawn] = useState(initial);
  useEffect(() => { const t = setTimeout(() => setDrawn(code), 250); return () => clearTimeout(t); }, [code]);
  // the section's suggested classes first, then every other: any class goes in any section
  const suggested = authored.filter((c) => kinds?.includes(c.kind)), offered = [...suggested, ...authored.filter((c) => !kinds?.includes(c.kind))];
  const read = kindOfDialect(dialectOf(code));
  const [picked, setPicked] = useState<DiagramKind | undefined>(() => (read && offered.some((c) => c.kind === read) ? read : (offered[0]?.kind as DiagramKind | undefined)));
  const std = authored.find((c) => c.kind === picked);
  // the canvas first when the class has one and the text can be read onto it; the text otherwise, saying why
  const [mode, setMode] = useState<'canvas' | 'text'>(() => (onCanvas(picked) && drawingOf(initial, picked!).drawing ? 'canvas' : 'text'));
  const [drawing, setDrawing] = useState<Drawing | undefined>(() => (picked ? drawingOf(initial, picked).drawing : undefined));
  const [why, setWhy] = useState<string>();
  const toCanvas = (k = picked) => {
    if (!k) return;
    const r = drawingOf(code, k);
    if (!r.drawing) { setWhy(r.why); return; }
    setWhy(undefined); setDrawing(r.drawing); setMode('canvas');
  };
  const pick = (k: DiagramKind) => { setPicked(k); if (mode === 'canvas') { if (onCanvas(k)) { const r = drawingOf(code, k); setDrawing(r.drawing ?? (k === 'sequence' ? { ...emptySequence(), kind: 'sequence' } : emptyModel(k))); } else setMode('text'); } };
  const issues = useMemo(() => (picked && drawn.trim() ? lintDiagramOfKind(drawn, picked) : []), [drawn, picked]);
  const failing = new Set(issues.map((i) => i.rule));
  // the canvas writes the text back in its own form: that rewrite alone is not a change the person made
  const canonical = useMemo(() => { const d = picked && drawingOf(initial, picked).drawing; return d ? textOf(d) : initial; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = code !== initial && code !== canonical;
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (mode === 'text') area.current?.focus(); }, [mode]);

  // Tab indents (two spaces); Shift+Tab leaves the text, Esc goes to the bar (a second Esc closes), ⌘/Ctrl+Enter applies
  const apply = useRef<HTMLButtonElement>(null);
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); if (changed) onApply(code); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); (changed ? apply.current : apply.current?.previousElementSibling as HTMLElement | null)?.focus(); return; }
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      const t = e.currentTarget, a = t.selectionStart, b = t.selectionEnd;
      setCode(code.slice(0, a) + '  ' + code.slice(b));
      requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = a + 2; });
    }
  };
  const close = async () => { if (!changed || await ask(tr('Los cambios de este diagrama no se han aplicado a la pieza.'), tr('Cerrar y perderlos'), tr('Hay cambios sin aplicar'))) onClose(); };

  return (
    <div className="dg-editor" role="dialog" aria-modal="true" aria-label={tr('Editor de diagramas')} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); void close(); } }}>
      <header className="dg-bar">
        <b>{tr('Editor de diagramas')}</b>
        <label className="dg-kind"><span className="faint">{tr('Clase')}</span>
          <select value={picked ?? ''} onChange={(e) => pick(e.target.value as DiagramKind)}>
            {suggested.length > 0 && <optgroup label={tr('Sugeridas aquí')}>{suggested.map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}</optgroup>}
            <optgroup label={suggested.length ? tr('Todas las demás') : tr('Todas')}>{offered.slice(suggested.length).map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}</optgroup>
          </select>
        </label>
        {std && <Explain className="faint dg-q">{std.question}</Explain>}
        <span className="grow" />
        <div className="seg" role="group" aria-label={tr('Cómo se edita')}>
          <button type="button" aria-pressed={mode === 'canvas'} disabled={!onCanvas(picked)} title={onCanvas(picked) ? tr('Dibujarlo en el lienzo') : tr('Esta clase se escribe como texto')} onClick={() => toCanvas()}><Waypoints />{tr('Lienzo')}</button>
          <button type="button" aria-pressed={mode === 'text'} onClick={() => setMode('text')}><Code2 />{tr('Texto')}</button>
        </div>
        {std && mode === 'text' && <button type="button" className="btn sm" onClick={async () => { if (!code.trim() || await ask(tr('La plantilla sustituye todo el texto del diagrama.'), tr('Usar la plantilla'), tr('Sustituir el texto'))) setCode(std.template.trim()); }}><FileText />{tr('Plantilla')}</button>}
        <button type="button" className="btn sm" onClick={close}><X />{tr('Cerrar')}</button>
        <button ref={apply} type="button" className="btn sm primary" aria-disabled={!changed || undefined} aria-keyshortcuts="Meta+Enter Control+Enter" onClick={() => changed && onApply(code)}><Check />{tr('Aplicar')}</button>
      </header>
      {why && <div className="notice warn dg-why" role="status"><TriangleAlert /><span>{tr('No se abre en el lienzo:')}{' '}{why}{tr('. Sigue en texto.')}</span><button type="button" className="btn sm" onClick={() => setWhy(undefined)}>{tr('Entendido')}</button></div>}
      {mode === 'canvas' && drawing && picked ? (
        drawing.kind === 'sequence'
          ? <SequenceEditor key={picked} model={drawing as SequenceModel} onChange={(d) => { const x = { ...d, kind: 'sequence' as const }; setDrawing(x); setCode(textOf(x)); }} />
          : <DiagramCanvas key={picked} model={drawing as DiagramModel} kind={picked} onChange={(d) => { setDrawing(d); setCode(textOf(d)); }} />
      ) : (
      <div className="dg-panes">
        <div className="dg-code">
          <textarea ref={area} className="mono" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={keys} spellCheck={false} aria-label={tr('Texto del diagrama')} aria-describedby="dg-keys" placeholder={tr('flowchart LR\n  a[Inicio] --> b[Fin]')} />
          <p id="dg-keys" className="dg-keys faint"><kbd>Tab</kbd>{' '}{tr('sangra ·')}{' '}<kbd>⇧ Tab</kbd>{' '}{tr('o')}{' '}<kbd>Esc</kbd>{' '}{tr('salen del texto ·')}{' '}<kbd>⌘ ↵</kbd>{' '}{tr('aplica')}</p>
        </div>
        <div className="dg-view" aria-live="polite">
          {drawn.trim() ? <Diagram code={drawn} kind={picked} /> : <p className="empty">{tr('Escribe el diagrama a la izquierda, o empieza por la plantilla de su clase.')}</p>}
        </div>
      </div>
      )}
      {std && (
        <footer className="dg-rules" aria-label={tr('Reglas de {label}', { label: std.label })}>
          <span className={`dg-sum ${issues.some((i) => i.severity === 'error') ? 'err' : issues.length ? 'warn' : 'ok'}`}>
            {issues.some((i) => i.severity === 'error') ? <CircleAlert /> : issues.length ? <TriangleAlert /> : <Check />}
            {issues.length ? `${issues.length} ${issues.length === 1 ? tr('regla sin cumplir') : tr('reglas sin cumplir')}` : tr('Cumple las reglas que se pueden comprobar')}
          </span>
          <ul>
            {std.rules.map((r) => {
              const bad = failing.has(r.id);
              return <li key={r.id} className={bad ? (r.severity === 'error' ? 'err' : 'warn') : r.check ? 'ok' : 'todo'} title={r.check ? undefined : tr('Esta regla no se comprueba sola: léela tú')}>{bad ? <X /> : r.check ? <Check /> : <span className="dg-dot">·</span>}<span><Inline text={r.text} /></span></li>;
            })}
          </ul>
        </footer>
      )}
    </div>
  );
}
