/**
 * The architecture as it is built and the debt of the code, beside the pieces that speak of them: the Architecture
 * piece's dependency rules against the imports of the code, a module's technical debt, and the worst of the
 * application's. All of it is read from the code (any language, tests aside); none of it is typed by hand.
 */
import { useApi, type AppDebt, type ArchitectureCheck, type Debt, type DebtFunction } from '../api.ts';
import { plural } from '../lib/es.ts';
import { tr } from '../lib/i18n.ts';
import { pageOf } from '../lib/route.ts';
import { Origin, Skeleton } from './ui.tsx';

const RULE: Record<string, string> = { forbidden: tr('Prohibida'), allowed: tr('Permitida') };

/** The Architecture piece's «Reglas de dependencias»: each rule, whether the code keeps it, and each import that breaks one. */
export function ArchitectureRules({ id }: { id: string }) {
  const all = useApi<ArchitectureCheck[]>('/api/architecture');
  const a = all.data?.find((x) => x.piece === id);
  // no rule written yet: the section of the piece says how to write them
  if ((all.data && !a) || all.error) return null;
  const shown = a?.violations.slice(0, 100) ?? [];
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="arch-rules-h">
      <header><h3 id="arch-rules-h">{tr('Reglas de dependencias, contra el código')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <p className="api-note">{tr('Las importaciones de cada fichero, en cualquier lenguaje y sin contar las pruebas, llevadas a los ficheros del workspace y a los módulos que los anclan.')}</p>
      {!a ? <div className="body"><Skeleton lines={2} /></div> : (
        <>
          <div className="scroll-x"><table className="t">
            <thead><tr><th>{tr('Desde')}</th><th>{tr('Hacia')}</th><th>{tr('Regla')}</th><th>{tr('En el código')}</th></tr></thead>
            <tbody>{a.rules.map((r) => {
              const n = a.violations.filter((v) => v.index === r.index).length;
              return (
                <tr key={r.index}>
                  <td className="two mono">{r.from}</td>
                  <td className="two mono">{r.to}</td>
                  <td className="two">{RULE[r.rule] ?? r.rule}{r.reason && <span className="sub">{r.reason}</span>}</td>
                  <td className="two">{!r.files[0] || !r.files[1] ? <span className="chip warn">{tr('No nombra ningún fichero')}</span> : n ? <span className="chip err">{plural(n, tr('importación la rompe'), tr('importaciones la rompen'))}</span> : <span className="chip ok">{tr('Se cumple')}</span>}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
          {shown.length > 0 && (
            <div className="scroll-x"><table className="t">
              <thead><tr><th>{tr('Fichero')}</th><th>{tr('Importa')}</th><th>{tr('Rompe')}</th></tr></thead>
              <tbody>{shown.map((v) => (
                <tr key={`${v.index}|${v.file}|${v.line}|${v.target}`}>
                  <td className="two mono">{v.file}:{v.line}</td>
                  <td className="two mono">{v.target}<span className="sub">{v.spec}</span></td>
                  <td className="two faint">{v.kind === 'forbidden' ? tr('{from} no puede depender de {to}', { from: v.from, to: v.to }) : tr('{from} solo puede depender de {to}', { from: v.from, to: v.to })}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          {a.violations.length > shown.length && <p className="api-note">{tr('Y {n} más: laru check las lista todas.', { n: a.violations.length - shown.length })}</p>}
        </>
      )}
    </section>
  );
}

function Functions({ title, fns }: { title: string; fns: DebtFunction[] }) {
  if (!fns.length) return null;
  return (
    <div className="scroll-x"><table className="t">
      <thead><tr><th>{title}</th><th>{tr('Dónde')}</th><th>{tr('Complejidad')}</th><th>{tr('Líneas')}</th></tr></thead>
      <tbody>{fns.map((f) => (
        <tr key={`${f.file}:${f.line}:${f.name}`}>
          <td className="two mono">{f.name}</td>
          <td className="two mono faint">{f.file}:{f.line}</td>
          <td className="two">{f.complexity > 10 ? <span className="chip err">{f.complexity}</span> : f.complexity}</td>
          <td className="two">{f.length}</td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}

function Largest({ files }: { files: Debt['largest'] }) {
  if (!files.length) return null;
  return (
    <div className="scroll-x"><table className="t">
      <thead><tr><th>{tr('Ficheros más grandes')}</th><th>{tr('Líneas de código')}</th></tr></thead>
      <tbody>{files.map((f) => <tr key={f.file}><td className="two mono">{f.file}</td><td className="two">{f.code}</td></tr>)}</tbody>
    </table></div>
  );
}

const markerCount = (d: Debt) => Object.values(d.markers).reduce((a, b) => a + b, 0);
const markerText = (d: Debt) => Object.entries(d.markers).map(([m, n]) => `${m} ${n}`).join(' · ');

function Stats({ d, dup }: { d: Debt; dup?: number }) {
  return (
    <div className="stats">
      <div className="stat"><span className="k">{tr('Código')}</span><span className="v">{d.code}</span><span className="s">{tr('{n} ficheros · {f} funciones', { n: d.files, f: d.functions })}</span></div>
      <div className="stat"><span className="k">{tr('Lo más complejo')}</span><span className="v">{d.complex[0]?.complexity ?? '—'}</span><span className="s">{d.complex[0]?.name ?? tr('ninguna función con decisiones')}</span></div>
      <div className="stat"><span className="k">{tr('Duplicado')}</span><span className="v">{dup ?? 0}</span><span className="s">{tr('líneas en bloques que se repiten')}</span></div>
      <div className="stat"><span className="k">{tr('Marcas de deuda')}</span><span className="v">{markerCount(d)}</span><span className="s">{markerText(d) || tr('ninguna en sus comentarios')}</span></div>
    </div>
  );
}

/** A module's technical debt: size, its most complex and longest functions, its largest files, its copied blocks and the markers of its comments. */
export function DebtPanel({ id }: { id: string }) {
  const r = useApi<Debt | null>(`/api/debt?id=${encodeURIComponent(id)}`), d = r.data;
  return (
    <section className="panel" style={{ marginTop: 24 }} aria-labelledby="debt-h">
      <header><h3 id="debt-h">{tr('Deuda técnica')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <p className="api-note">{tr('Medida en el código de sus anclas, sin contar las pruebas: su tamaño, la complejidad aproximada de cada función (sus decisiones contadas), los bloques de 6 líneas o más que se repiten y las marcas de deuda de sus comentarios.')}</p>
      {r.error ? <div className="empty">{r.error}</div> : d === undefined ? <div className="body"><Skeleton lines={3} /></div> : !d?.files ? <div className="empty">{tr('Sus anclas no encuentran código que medir.')}</div> : (
        <div className="body">
          <Stats d={d} dup={d.duplicated?.lines} />
          <Functions title={tr('Las más complejas')} fns={d.complex} />
          <Functions title={tr('Las más largas')} fns={d.longest} />
          <Largest files={d.largest} />
          {(d.duplicated?.blocks.length ?? 0) > 0 && (
            <div className="scroll-x"><table className="t">
              <thead><tr><th>{tr('Bloque repetido')}</th><th>{tr('Líneas')}</th><th>{tr('Aparece antes en')}</th></tr></thead>
              <tbody>{d.duplicated!.blocks.map((b) => (
                <tr key={`${b.file}:${b.line}`}><td className="two mono">{b.file}:{b.line}–{b.end}</td><td className="two">{b.lines}</td><td className="two mono faint">{b.also.file}:{b.also.line}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </div>
      )}
    </section>
  );
}

/** The worst of the application's code: its most complex and longest functions, its biggest files, its modules by duplication. */
export function AppDebtPanel() {
  const r = useApi<AppDebt>('/api/debt'), d = r.data;
  return (
    <section className="panel" aria-labelledby="app-debt-h">
      <header><h3 id="app-debt-h">{tr('Lo peor de su código')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      {r.error ? <div className="empty">{r.error}</div> : !d ? <div className="body"><Skeleton lines={3} /></div> : !d.files ? <div className="empty">{tr('Todavía no hay código leído que medir.')}</div> : (
        <div className="body">
          <Stats d={d} dup={d.modules.reduce((n, m) => n + m.duplicated, 0)} />
          <Functions title={tr('Las más complejas')} fns={d.complex} />
          <Functions title={tr('Las más largas')} fns={d.longest} />
          <Largest files={d.largest} />
          {d.modules.length > 0 && (
            <div className="scroll-x"><table className="t">
              <thead><tr><th>{tr('Módulo')}</th><th>{tr('Código')}</th><th>{tr('Duplicado')}</th><th>{tr('Complejidad máxima')}</th><th>{tr('Marcas de deuda')}</th></tr></thead>
              <tbody>{d.modules.map((m) => (
                <tr key={m.id}><td className="two"><a className="rowlink" href={pageOf(m.id)}>{m.title}</a></td><td className="two">{m.code}</td><td className="two">{m.duplicated}</td><td className="two">{m.worst || '—'}</td><td className="two">{m.markers}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </div>
      )}
    </section>
  );
}
