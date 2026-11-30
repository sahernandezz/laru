/**
 * The editor by fields: a form generated from the standard, validated live against the same rules the AI's
 * writes go through, saved only when there is no error. Nobody edits free Markdown here.
 */
import { PenTool, Plus, Save, Trash2, X } from 'lucide-react';
import { DiagramEditor } from '../components/DiagramEditor.tsx';
import { mermaidBlocks } from '@laru/diagrams';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type DocNote, type DocPiece, type Issue, type KnowledgeData, type Shape, type WriteInput, type WriteResult } from '../api.ts';
import { toast } from '../components/ui.tsx';
import { issueText, KIND, META, pieceLabel, STATUS } from '../lib/es.ts';
import { pageOf } from '../lib/route.ts';
import { Diagram, Inline } from '../lib/md.tsx';
import { CELL_WORDS, noteLevel } from './Docs.tsx';
import { iconOf } from '../lib/pieceMenu.ts';
import { tr, LANG } from '../lib/i18n.ts';

type Row = Record<string, string>;

export function PieceForm({ k, piece, type, parent, presetId, done }: { k: KnowledgeData; piece?: DocPiece; type?: string; parent?: string; presetId?: string; done: (id: string) => void }) {
  const shape: Shape | undefined = k.shapes[(piece?.type ?? type) as keyof typeof k.shapes];
  const initial: WriteInput = useMemo(() => piece
    ? { type: piece.type, id: piece.id, title: piece.title, kind: piece.kind, status: piece.status, summary: piece.summary, owner: piece.owner, anchors: piece.anchors, meta: piece.meta, relations: piece.relations, fields: piece.fields as WriteInput['fields'] }
    : { type: (type ?? 'guide') as WriteInput['type'], id: presetId, in: parent === '-' ? undefined : parent, title: presetId ? presetId.split(':')[1] : '', kind: shape?.kinds?.[0], status: shape?.statuses[0], summary: '', fields: {} }, [piece, type, parent, presetId, shape]);
  const [v, setV] = useState<WriteInput>(initial);
  // a blank new piece is not wrong yet: its problems show once something is typed (an edited one shows them at once)
  const [touched, setTouched] = useState(Boolean(piece));
  const [issues, setIssues] = useState<Issue[]>([]);
  const [note, setNote] = useState<DocNote | undefined>(piece?.note);
  const [saving, setSaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // A refresh brings the piece anew (another object, often the same text): the form follows it only when its text changed,
  // and never over what is being typed. Changed outside while edited here, it says so and keeps the edits.
  const base = useRef(initial), now = JSON.stringify(initial);
  const [outside, setOutside] = useState(false);
  useEffect(() => {
    const was = JSON.stringify(base.current);
    if (was === now) return;
    const samePiece = base.current.id === initial.id && base.current.type === initial.type;
    const edited = JSON.stringify(v) !== was;
    base.current = initial;
    if (samePiece && edited) setOutside(true); else { setV(initial); setOutside(false); }
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => api<WriteResult>('/api/knowledge/validate', { method: 'POST', body: v }).then((r) => { setIssues(r.issues); if (r.note) setNote(r.note); }).catch(() => {}), 350);
    return () => clearTimeout(timer.current);
  }, [v]);
  // the diagram being edited: its field, the classes the field expects, and the block it replaces (none: a new one at the end)
  const [editing, setEditing] = useState<{ field: string; kinds?: string[]; block?: { start: number; end: number; lang: string } } | null>(null);
  if (!shape) return <div className="page"><div className="notice">{tr('No existe el tipo «')}{type}».</div></div>;

  const at = (prefix: string) => !touched ? [] : issues.filter((i) => i.at === prefix || i.at.startsWith(prefix + '[') || i.at.startsWith(prefix + '.'));
  const errors = issues.filter((i) => i.level === 'error');
  const owes = (name: string) => note?.owed.some((o) => o.at === `fields.${name}`);
  const set = (patch: Partial<WriteInput>) => { setTouched(true); setV((x) => ({ ...x, ...patch })); };
  const setField = (name: string, value: unknown) => { setTouched(true); setV((x) => ({ ...x, fields: { ...x.fields, [name]: value as never } })); };
  const applyDiagram = (code: string) => {
    if (!editing) return;
    const text = String(v.fields[editing.field] ?? ''), b = editing.block;
    const fenced = `\`\`\`${b?.lang ?? 'mermaid'}\n${code.replace(/\s+$/, '')}\n\`\`\``;
    setField(editing.field, b ? text.slice(0, b.start) + fenced + text.slice(b.end) : `${text.replace(/\s+$/, '')}${text.trim() ? '\n\n' : ''}${fenced}`);
    setEditing(null);
  };
  const Icon = iconOf({ type: shape.type, kind: v.kind });
  const save = async () => {
    setSaving(true);
    try {
      const r = await api<WriteResult>('/api/knowledge/write', { method: 'POST', body: v });
      setIssues(r.issues);
      if (r.ok) { toast(tr('Guardado en {path}', { path: r.path })); done(r.id); } else toast(tr('No se guardó: corrige los errores marcados'));
    } finally { setSaving(false); }
  };

  return (
    <div className="page">
      <nav className="crumbs"><a href={pageOf(piece?.id ?? parent ?? '')}>{piece ? piece.title : parent && parent !== '-' ? k.pieces.find((x) => x.id === parent)?.title ?? parent : tr('Documentación')}</a><span>/</span><span>{piece ? tr('Editar') : tr('Nueva pieza')}</span></nav>
      <div className="head">
        <div><span className="type-badge"><Icon />{pieceLabel(shape.type)}</span><h1 style={{ marginTop: 10 }}>{v.title || tr('Sin título')}</h1><p>{shape.question}</p></div>
        <div className="actions">
          {note && <span className={`note note-${noteLevel(note.score)}`} title={note.owed.length ? tr('Debe {length}', { length: note.owed.length }) : undefined}><span aria-hidden>{note.score >= 80 ? '●' : note.score >= 50 ? '◐' : '○'}</span>{tr('Nota')}{' '}{note.score}</span>}
          <a className="btn" href={pageOf(piece?.id ?? (parent && parent !== '-' ? parent : ''))}><X />{tr('Cancelar')}</a>
          <button className="btn primary" disabled={saving || errors.length > 0} onClick={save} title={errors.length ? tr('{length} errores por corregir', { length: errors.length }) : undefined}><Save />{piece ? tr('Guardar') : tr('Crear')}</button>
        </div>
      </div>
      {outside && (
        <div className="notice warn" role="status">
          <div><b>{tr('Esta pieza cambió fuera de aquí mientras la editabas')}</b>{' '}{tr('(un agente, un editor o la CLI). Tus cambios siguen en el formulario; si guardas, sustituyen a los de fuera.')}{' '}<button type="button" className="rowlink" onClick={() => { setV(base.current); setOutside(false); }}>{tr('Descartar los míos y cargar la versión nueva')}</button></div>
        </div>
      )}
      {touched && errors.length > 0 && <div className="notice"><div><b>{errors.length} {errors.length === 1 ? tr('error impide') : tr('errores impiden')}{' '}{tr('guardar.')}</b>{' '}{tr('Cada uno está junto a su campo.')}</div></div>}

      <section className="panel"><div className="body form">
        <Row2>
          <Input label={tr('Título')} value={v.title} onChange={(t) => set({ title: t })} issues={at('title')} />
          <Input label={tr('Id')} value={v.id ?? ''} placeholder={tr('{prefix}se-deriva-del-título', { prefix: shape.prefix })} onChange={(t) => set({ id: t || undefined })} issues={at('id')} mono disabled={Boolean(piece)} />
        </Row2>
        <Input label={tr('Resumen')} hint={tr('Una frase. La IA la lee para decidir si abre la pieza.')} value={v.summary} onChange={(t) => set({ summary: t })} issues={at('summary')} />
        <Row2>
          {shape.kinds && <Choice label={tr('Clase')} options={shape.kinds} value={v.kind} render={(o) => KIND[o] ?? o} onChange={(o) => set({ kind: o })} issues={at('kind')} />}
          <Choice label={tr('Estado')} options={shape.statuses} value={v.status} render={(o) => STATUS[o] ?? o} onChange={(o) => set({ status: o })} issues={at('status')} />
        </Row2>
        <Row2>
          <Input label={tr('Dueño')} hint={tr('Un equipo o un papel, nunca una persona.')} value={v.owner ?? ''} onChange={(t) => set({ owner: t || undefined })} issues={at('owner')} />
          {!piece && <Input label={tr('Vive en')} value={v.in ?? ''} onChange={(t) => set({ in: t || undefined })} issues={at('in')} mono hint={tr('Un contenedor: {p0}.', { p0: shape.livesIn.map((t) => pieceLabel(t).toLowerCase()).join(', ') || tr('ninguno, es la raíz') })} />}
        </Row2>
        {shape.anchors !== 'no' && <Lines label={tr('Anclas al código')} hint={tr('Una por línea: repo:ruta/o/glob/**')} mono value={v.anchors ?? []} onChange={(l) => set({ anchors: l.length ? l : undefined })} issues={at('anchors')} />}
        {shape.meta?.map((m) => (
          <Input key={m.name} label={META[m.name] ?? m.name} hint={<Inline text={(LANG === 'es' ? m.hintEs ?? m.hint : m.hintEn ?? m.hint) ?? ''} />} mono value={Array.isArray(v.meta?.[m.name]) ? (v.meta![m.name] as string[]).join(', ') : String(v.meta?.[m.name] ?? '')}
            onChange={(t) => set({ meta: { ...v.meta, [m.name]: m.list ? t.split(',').map((s) => s.trim()).filter(Boolean) : t } })} issues={at(m.name)} />
        ))}
      </div></section>

      {shape.fields.map((f) => (
        <section key={f.name} className="panel" style={{ marginTop: 16 }}>
          <header><h3>{f.heading}</h3>{f.required && <span className={`chip${owes(f.name) ? ' owed-chip' : ''}`} title={tr('Si queda vacía se guarda igual, pero baja la nota del documento')}>{owes(f.name) ? tr('Obligatoria · falta') : tr('Obligatoria')}</span>}</header>
          {(f.hintEs ?? f.hint) && <p className="api-note"><span><Inline text={(LANG === 'es' ? f.hintEs ?? f.hint : f.hintEn ?? f.hint) ?? ''} /></span></p>}
          <div className="body">
            {f.type === 'rows' ? <Rows columns={f.columns!} value={(v.fields[f.name] as Row[] | undefined) ?? []} onChange={(r) => setField(f.name, r)} issues={at(`fields.${f.name}`)} name={f.name} />
              : f.type === 'list' || f.type === 'refs' ? <Lines value={(v.fields[f.name] as string[] | undefined) ?? []} onChange={(l) => setField(f.name, l)} issues={at(`fields.${f.name}`)} hint={tr('Uno por línea.')} />
              : <><Area value={(v.fields[f.name] as string | undefined) ?? ''} onChange={(t) => setField(f.name, t)} issues={at(`fields.${f.name}`)} />
                {mermaidBlocks(String(v.fields[f.name] ?? '')).map((b, n) => (
                  <div key={n} className="dg-inline">
                    <Diagram code={b.code} />
                    <button type="button" className="btn sm" onClick={() => setEditing({ field: f.name, kinds: f.suggested ?? shape.diagrams.suggested.map((d) => d.kind), block: b })}><PenTool />{tr('Editar el diagrama')}</button>
                  </div>
                ))}
                {f.type === 'markdown' && <p className="faint dg-add"><button type="button" className="btn sm" onClick={() => setEditing({ field: f.name, kinds: f.suggested ?? shape.diagrams.suggested.map((d) => d.kind) })}><Plus />{mermaidBlocks(String(v.fields[f.name] ?? '')).length ? tr('Otro diagrama') : tr('Añadir un diagrama')}</button>{f.diagram === 'required' && !mermaidBlocks(String(v.fields[f.name] ?? '')).length ? tr(' Esta sección lo exige.') : ''}</p>}</>}
          </div>
        </section>
      ))}
      {editing && <DiagramEditor code={editing.block ? mermaidBlocks(String(v.fields[editing.field] ?? '')).find((x) => x.start === editing.block!.start)?.code ?? '' : ''} kinds={editing.kinds} onApply={applyDiagram} onClose={() => setEditing(null)} />}
    </div>
  );
}

const Row2 = ({ children }: { children: React.ReactNode }) => <div className="row2">{children}</div>;
const Problems = ({ issues }: { issues: Issue[] }) => (issues.length ? <ul className="problems">{issues.map((i, n) => <li key={n} className={i.level}><Inline text={issueText(i)} /></li>)}</ul> : null);

function Input({ label, value, onChange, issues, hint, mono, placeholder, disabled }: { label: string; value: string; onChange: (v: string) => void; issues: Issue[]; hint?: React.ReactNode; mono?: boolean; placeholder?: string; disabled?: boolean }) {
  return (
    <label className={`fld${issues.some((i) => i.level === 'error') ? ' bad' : ''}`}>
      <span className="l">{label}</span>
      <input className={mono ? 'mono' : undefined} value={value} placeholder={placeholder} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      {hint && <span className="h">{hint}</span>}
      <Problems issues={issues} />
    </label>
  );
}

function Area({ value, onChange, issues }: { value: string; onChange: (v: string) => void; issues: Issue[] }) {
  return (
    <div className={`fld${issues.some((i) => i.level === 'error') ? ' bad' : ''}`}>
      <textarea value={value} rows={Math.min(14, Math.max(4, value.split('\n').length + 1))} onChange={(e) => onChange(e.target.value)} />
      <Problems issues={issues} />
    </div>
  );
}

function Lines({ label, value, onChange, issues, hint, mono }: { label?: string; value: string[]; onChange: (v: string[]) => void; issues: Issue[]; hint?: string; mono?: boolean }) {
  const [text, setText] = useState(value.join('\n'));
  useEffect(() => { if (text.split('\n').filter((l) => l.trim()).join('\n') !== value.join('\n')) setText(value.join('\n')); }, [value]); // eslint-disable-line
  return (
    <label className={`fld${issues.some((i) => i.level === 'error') ? ' bad' : ''}`}>
      {label && <span className="l">{label}</span>}
      <textarea className={mono ? 'mono' : undefined} value={text} rows={Math.max(3, text.split('\n').length + 1)} onChange={(e) => { setText(e.target.value); onChange(e.target.value.split('\n').map((l) => l.trim()).filter(Boolean)); }} />
      {hint && <span className="h">{hint}</span>}
      <Problems issues={issues} />
    </label>
  );
}

function Choice({ label, options, value, onChange, render, issues }: { label: string; options: string[]; value?: string; onChange: (v: string) => void; render: (o: string) => string; issues: Issue[] }) {
  return (
    <div className={`fld${issues.some((i) => i.level === 'error') ? ' bad' : ''}`} role="radiogroup" aria-label={label}>
      <span className="l">{label}</span>
      <div className="seg">{options.map((o) => <button key={o} type="button" role="radio" aria-checked={value === o} onClick={() => onChange(o)}>{render(o)}</button>)}</div>
      <Problems issues={issues} />
    </div>
  );
}

function Rows({ columns, value, onChange, issues, name }: { columns: NonNullable<Shape['fields'][number]['columns']>; value: Row[]; onChange: (v: Row[]) => void; issues: Issue[]; name: string }) {
  const cellIssues = (i: number, c: string) => issues.filter((x) => x.at === `fields.${name}[${i}].${c}`);
  const update = (i: number, c: string, t: string) => onChange(value.map((r, n) => (n === i ? { ...r, [c]: t } : r)));
  return (
    <div className="rows-ed">
      <div className="scroll-x"><table className="t">
        <thead><tr>{columns.map((c) => <th key={c.name}>{c.heading}{c.required ? ' *' : ''}</th>)}<th /></tr></thead>
        <tbody>{value.map((r, i) => (
          <tr key={i}>{columns.map((c) => {
            const bad = cellIssues(i, c.name);
            const label = tr('{heading}, fila {p1}', { heading: c.heading, p1: i + 1 }), v = r[c.name] ?? '';
            return <td key={c.name} className={bad.length ? 'bad' : undefined}>
              {/* a column of a few values picks one of them, by its words; one written by hand outside them stays, to be changed */}
              {c.enum ? <select className="seg-select" value={v} onChange={(e) => update(i, c.name, e.target.value)} aria-label={label}>
                <option value="">—</option>
                {[...c.enum, ...(v && !c.enum.includes(v) ? [v] : [])].map((o) => <option key={o} value={o}>{CELL_WORDS[c.name]?.[o] ?? o}</option>)}
              </select>
                : <input className={c.ref || c.date ? 'mono' : undefined} value={v} placeholder={c.ref ? c.ref.join(' ') : c.date ? tr('AAAA-MM-DD') : ''} onChange={(e) => update(i, c.name, e.target.value)} aria-label={label} />}
              {bad.map((b, n) => <div key={n} className="cell-problem"><Inline text={issueText(b)} /></div>)}
            </td>;
          })}<td style={{ width: 36 }}><button className="icon-btn" aria-label={tr('Quitar la fila {p0}', { p0: i + 1 })} onClick={() => onChange(value.filter((_, n) => n !== i))}><Trash2 size={14} /></button></td></tr>
        ))}</tbody>
      </table></div>
      <button className="btn sm" style={{ marginTop: 10 }} onClick={() => onChange([...value, {}])}><Plus />{tr('Añadir fila')}</button>
      <Problems issues={issues.filter((x) => x.at === `fields.${name}`)} />
    </div>
  );
}
