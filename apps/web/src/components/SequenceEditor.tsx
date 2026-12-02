/** A sequence edited as what it is, a list: who takes part, and what happens in order, with the drawing beside it. */
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, MessageSquare, Plus, StickyNote, Trash2, User, Workflow } from 'lucide-react';
import { SEQUENCE_ARROWS, SEQUENCE_BLOCKS, type SequenceModel, type SequenceRow } from '@laru/diagrams';
import { tr } from '../lib/i18n.ts';
import { DiagramStage } from './DiagramStage.tsx';

const ARROW = (): Record<string, string> => ({ '->>': tr('llama'), '-->>': tr('responde'), '->': tr('línea'), '-->': tr('línea punteada'), '-x': tr('se pierde'), '--x': tr('respuesta perdida'), '-)': tr('avisa sin esperar'), '--)': tr('avisa sin esperar, punteada') });
const swap = <T,>(a: T[], i: number, j: number): T[] => { if (j < 0 || j >= a.length) return a; const b = [...a]; [b[i], b[j]] = [b[j], b[i]]; return b; };

export function SequenceEditor({ model, onChange }: { model: SequenceModel; onChange: (m: SequenceModel) => void }) {
  const set = (patch: Partial<SequenceModel>) => onChange({ ...model, ...patch }), ps = model.participants, arrows = ARROW();
  const row = (i: number, r: SequenceRow) => set({ rows: model.rows.map((x, k) => (k === i ? r : x)) });
  const insert = (...rows: SequenceRow[]) => set({ rows: [...model.rows, ...rows] });
  const person = () => { let n = ps.length + 1; while (ps.some((p) => p.id === `P${n}`)) n++; set({ participants: [...ps, { id: `P${n}`, label: tr('Participante {n}', { n: String(n) }), actor: false, declared: true }] }); };
  const rename = (i: number, label: string) => set({ participants: ps.map((p, k) => (k === i ? { ...p, label, declared: true } : p)) });
  const drop = (id: string) => set({ participants: ps.filter((p) => p.id !== id), rows: model.rows.filter((r) => !(r.kind === 'message' && (r.from === id || r.to === id)) && !(r.kind === 'note' && r.who.split(',').every((w) => w.trim() === id))) });
  const who = (value: string, label: string, on: (v: string) => void) => <select value={value} aria-label={label} onChange={(e) => on(e.target.value)}>{ps.map((p) => <option key={p.id} value={p.id}>{p.label || p.id}</option>)}</select>;
  const btn = (label: string, I: typeof Plus, on: () => void) => <button type="button" className="btn sm icon" aria-label={label} title={label} onClick={on}><I /></button>;
  let depth = 0;
  return (
    <div className="sq">
      <div className="sq-list">
        <label className="ed-field"><span>{tr('Título')}</span><input value={model.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <h4>{tr('Quién participa')}</h4>
        <ul className="sq-who">
          {ps.map((p, i) => (
            <li key={p.id}>
              <input value={p.label} aria-label={tr('Nombre')} onChange={(e) => rename(i, e.target.value)} />
              <button type="button" className="btn sm" aria-pressed={p.actor} title={tr('Es una persona')} onClick={() => set({ participants: ps.map((x, k) => (k === i ? { ...x, actor: !x.actor, declared: true } : x)) })}><User />{tr('Persona')}</button>
              {btn(tr('Mover a la izquierda'), ArrowLeft, () => set({ participants: swap(ps, i, i - 1) }))}{btn(tr('Mover a la derecha'), ArrowRight, () => set({ participants: swap(ps, i, i + 1) }))}{btn(tr('Quitar'), Trash2, () => drop(p.id))}
            </li>
          ))}
        </ul>
        <button type="button" className="btn sm" onClick={person}><Plus />{tr('Participante')}</button>
        <h4>{tr('Qué pasa')}</h4>
        <ol className="sq-rows">
          {model.rows.map((r, i) => {
            if (r.kind === 'block' && (r.keyword === 'end' || ['else', 'and', 'option'].includes(r.keyword))) depth = Math.max(0, depth - 1);
            const pad = depth;
            if (r.kind === 'block' && r.keyword !== 'end') depth++;
            return (
              <li key={i} className={`sq-${r.kind}`} style={{ marginLeft: pad * 16 }}>
                {r.kind === 'message' ? <>{who(r.from, tr('Quién'), (from) => row(i, { ...r, from }))}<select value={r.arrow} aria-label={tr('Cómo')} onChange={(e) => row(i, { ...r, arrow: e.target.value })}>{SEQUENCE_ARROWS.map((a) => <option key={a} value={a}>{arrows[a]}</option>)}</select>{who(r.to, tr('A quién'), (to) => row(i, { ...r, to }))}<input value={r.text} aria-label={tr('Qué dice')} placeholder={tr('qué dice')} onChange={(e) => row(i, { ...r, text: e.target.value })} /></>
                  : r.kind === 'block' ? <><select value={r.keyword} aria-label={tr('Bloque')} onChange={(e) => row(i, { ...r, keyword: e.target.value })}>{SEQUENCE_BLOCKS.map((b) => <option key={b}>{b}</option>)}</select>{r.keyword !== 'end' && <input value={r.text} aria-label={tr('Cuándo')} placeholder={tr('cuándo')} onChange={(e) => row(i, { ...r, text: e.target.value })} />}</>
                    : r.kind === 'note' ? <><StickyNote /><select value={r.placement} aria-label={tr('Dónde')} onChange={(e) => row(i, { ...r, placement: e.target.value })}><option value="over">{tr('sobre')}</option><option value="left of">{tr('a la izquierda de')}</option><option value="right of">{tr('a la derecha de')}</option></select>{who(r.who.split(',')[0].trim(), tr('De quién'), (w) => row(i, { ...r, who: w }))}<input value={r.text} aria-label={tr('Nota')} onChange={(e) => row(i, { ...r, text: e.target.value })} /></>
                      : <input className="mono" value={r.text} aria-label={tr('Texto del diagrama')} onChange={(e) => row(i, { ...r, text: e.target.value })} />}
                {btn(tr('Subir'), ArrowUp, () => set({ rows: swap(model.rows, i, i - 1) }))}{btn(tr('Bajar'), ArrowDown, () => set({ rows: swap(model.rows, i, i + 1) }))}{btn(tr('Quitar'), Trash2, () => set({ rows: model.rows.filter((_, k) => k !== i) }))}
              </li>
            );
          })}
        </ol>
        <div className="sq-add">
          <button type="button" className="btn sm" disabled={!ps.length} onClick={() => { const last = model.rows.findLast((r) => r.kind === 'message'); insert({ kind: 'message', from: last?.to ?? ps[0].id, to: last?.from ?? ps[1]?.id ?? ps[0].id, arrow: '->>', text: '' }); }}><MessageSquare />{tr('Mensaje')}</button>
          <button type="button" className="btn sm" disabled={!ps.length} onClick={() => insert({ kind: 'note', placement: 'over', who: ps[0].id, text: '' })}><StickyNote />{tr('Nota')}</button>
          <button type="button" className="btn sm" onClick={() => insert({ kind: 'block', keyword: 'alt', text: '' }, { kind: 'block', keyword: 'else', text: '' }, { kind: 'block', keyword: 'end', text: '' })}><Workflow />{tr('Alternativa')}</button>
          <button type="button" className="btn sm" onClick={() => insert({ kind: 'block', keyword: 'loop', text: '' }, { kind: 'block', keyword: 'end', text: '' })}><Workflow />{tr('Bucle')}</button>
        </div>
      </div>
      <div className="sq-view">{ps.length ? <DiagramStage sequence={model} title={model.title} max={2000} /> : <p className="empty">{tr('Añade quién participa para empezar.')}</p>}</div>
    </div>
  );
}
