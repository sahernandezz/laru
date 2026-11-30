/**
 * The architecture as it is built and the debt of the code, beside the pieces that speak of them: the Architecture
 * piece's dependency rules against the imports of the code, a module's technical debt, and the worst of the
 * application's. All of it is read from the code (any language, tests aside); none of it is typed by hand. And the
 * workspace's quality gates, as laru gate measures them.
 */
import { Fragment } from 'react';
import { useApi, type AppDebt, type ArchitectureCheck, type Debt, type DebtFunction, type GatesData, type KnowledgeData } from '../api.ts';
import { dec, gateFailureText, plural } from '../lib/es.ts';
import { Inline } from '../lib/md.tsx';
import { pathBase } from '../lib/titles.ts';
import { LOCALE, tr } from '../lib/i18n.ts';
import { pageOf } from '../lib/route.ts';
import { Origin, Skeleton, slashed, Status } from './ui.tsx';

export const RULE: Record<string, string> = { forbidden: tr('Prohibida'), allowed: tr('Permitida') };

/** The folder every side of the rules shares, said once, and a path without it (whole when it is not under it). */
export function rulePaths(a?: ArchitectureCheck) {
  const base = a ? pathBase(a.rules.flatMap((r) => [r.from, r.to])) : '';
  return { base, rel: (x: string) => (base && x.startsWith(base) ? x.slice(base.length) : x) };
}

/** The Architecture piece's «Reglas de dependencias»: each rule, whether the code keeps it, and each import that breaks one. */
export function ArchitectureRules({ k, id }: { k: KnowledgeData; id: string }) {
  const all = useApi<ArchitectureCheck[]>('/api/architecture');
  const a = all.data?.find((x) => x.piece === id);
  const shown = a?.violations.slice(0, 100) ?? [];
  const { base, rel } = rulePaths(a);
  // a side that is a module's anchor is that module
  const moduleOf = (side: string) => k.pieces.find((m) => m.type === 'module' && m.anchors?.includes(side));
  const side = (x: string) => { const m = moduleOf(x); return <td className="two mono" title={x}>{slashed(rel(x))}{m && <a className="sub rowlink" href={pageOf(m.id)}>{m.title}</a>}</td>; };
  const broke = (from: string, to: string, kind: string) => (kind === 'forbidden' ? tr('{from} no puede depender de {to}', { from: rel(from), to: rel(to) }) : tr('{from} solo puede depender de {to}', { from: rel(from), to: rel(to) }));
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="arch-rules-h">
      <header><h3 id="arch-rules-h">{tr('Reglas de dependencias, contra el código')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <p className="api-note">{tr('Las importaciones de cada fichero, en cualquier lenguaje y sin contar las pruebas, llevadas a los ficheros del workspace y a los módulos que los anclan.')}{base && <>{' '}{tr('Rutas bajo')}{' '}<code>{base}</code>.</>}</p>
      {all.error ? <div className="empty">{all.error}</div> : !all.data ? <div className="body"><Skeleton lines={2} /></div> : !a ? <div className="empty">{tr('Sin reglas: añade la sección «Reglas de dependencias» (Desde · Hacia · Regla · Motivo) con «Editar»; laru check las contrasta con las importaciones del código.')}</div> : (
        <>
          <div className="scroll-x"><table className="t">
            <thead><tr><th>{tr('Desde')}</th><th>{tr('Hacia')}</th><th>{tr('Regla')}</th><th>{tr('En el código')}</th></tr></thead>
            <tbody>{a.rules.map((r) => {
              const n = a.violations.filter((v) => v.index === r.index).length;
              return (
                <tr key={r.index}>
                  {side(r.from)}
                  {side(r.to)}
                  <td className="two">{RULE[r.rule] ?? r.rule}{r.reason && <span className="sub"><Inline text={r.reason} /></span>}</td>
                  <td className="two">{!r.files[0] || !r.files[1] ? <span className="chip warn">{tr('No nombra ningún fichero')}</span> : n ? <span className="chip err">{plural(n, tr('importación la rompe'), tr('importaciones la rompen'))}</span> : <span className="chip ok">{tr('Se cumple')}</span>}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
          {shown.length > 0 && (
            <div className="scroll-x"><table className="t arch-v">
              <thead><tr><th>{tr('Fichero')}</th><th>{tr('Importa')}</th></tr></thead>
              {/* the imports come by rule: each rule's once, over its own */}
              <tbody>{[...Map.groupBy(shown, (v) => v.index)].map(([index, vs]) => (
                <Fragment key={index}>
                  <tr className="grp"><th colSpan={2} scope="colgroup">{broke(vs[0].from, vs[0].to, vs[0].kind)}<span className="faint"> · {plural(a.violations.filter((v) => v.index === index).length, tr('importación'), tr('importaciones'))}</span></th></tr>
                  {vs.map((v) => (
                    <tr key={`${v.index}|${v.file}|${v.line}|${v.target}`}>
                      <td className="two mono" title={`${v.file}:${v.line}`}>{slashed(rel(v.file))}:{v.line}</td>
                      <td className="two mono" title={v.spec}>{slashed(rel(v.target))}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}</tbody>
            </table></div>
          )}
          {a.violations.length > shown.length && <p className="api-note">{tr('Y {n} más: laru check las lista todas.', { n: a.violations.length - shown.length })}</p>}
        </>
      )}
    </section>
  );
}

/** The files of a panel without their project when all of them are in the same one: «e-commerce:» on every row says nothing. */
const shortener = (files: string[]) => {
  const repo = /^[^:/]+:/.exec(files[0] ?? '')?.[0];
  return repo && files.every((f) => f.startsWith(repo)) ? (f: string) => f.slice(repo.length) : (f: string) => f;
};
const NUM = { width: '7em' };

function Functions({ title, fns, at }: { title: string; fns: DebtFunction[]; at: (file: string) => string }) {
  if (!fns.length) return null;
  return (
    <section className="link-group" aria-label={title}><h4>{title}</h4>
      <div className="scroll-x"><table className="t">
        <thead><tr><th>{tr('Función')}</th><th className="r" style={NUM}>{tr('Complejidad')}</th><th className="r" style={NUM}>{tr('Líneas')}</th></tr></thead>
        <tbody>{fns.map((f) => (
          <tr key={`${f.file}:${f.line}:${f.name}`}>
            <td className="two"><span className="mono" style={{ whiteSpace: 'nowrap' }}>{f.name}</span><span className="sub mono path">{slashed(at(f.file))}:{f.line}</span></td>
            <td className="two r num">{f.complexity > 10 ? <span style={{ color: 'var(--err-ink)', fontWeight: 600 }}>{f.complexity}</span> : f.complexity}</td>
            <td className="two r num">{f.length}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </section>
  );
}

function Largest({ files, at }: { files: Debt['largest']; at: (file: string) => string }) {
  if (!files.length) return null;
  return (
    <section className="link-group" aria-label={tr('Ficheros más grandes')}><h4>{tr('Ficheros más grandes')}</h4>
      <div className="scroll-x"><table className="t">
        <thead><tr><th>{tr('Fichero')}</th><th className="r" style={NUM}>{tr('Líneas de código')}</th></tr></thead>
        <tbody>{files.map((f) => <tr key={f.file}><td className="two"><span className="mono">{slashed(at(f.file))}</span></td><td className="two r num">{f.code.toLocaleString(LOCALE)}</td></tr>)}</tbody>
      </table></div>
    </section>
  );
}

function Duplicated({ d, at }: { d: Debt; at: (file: string) => string }) {
  if (!d.duplicated?.blocks.length) return null;
  return (
    <section className="link-group" aria-label={tr('Bloques repetidos')}><h4>{tr('Bloques repetidos')}</h4>
      <div className="scroll-x"><table className="t">
        <thead><tr><th>{tr('Bloque repetido')}</th><th>{tr('Aparece antes en')}</th><th className="r" style={NUM}>{tr('Líneas')}</th></tr></thead>
        <tbody>{d.duplicated.blocks.map((b) => (
          <tr key={`${b.file}:${b.line}`}><td className="two"><span className="mono">{slashed(at(b.file))}:{b.line}–{b.end}</span></td><td className="two"><span className="mono faint">{slashed(at(b.also.file))}:{b.also.line}</span></td><td className="two r num">{b.lines}</td></tr>
        ))}</tbody>
      </table></div>
    </section>
  );
}

const filesOf = (d: Debt) => [...d.complex, ...d.longest, ...d.largest].map((f) => f.file).concat(d.duplicated?.blocks.flatMap((b) => [b.file, b.also.file]) ?? []);

/** Each list of the worst, under its own heading. */
function Tables({ d }: { d: Debt }) {
  const at = shortener(filesOf(d));
  return (
    <>
      <Functions title={tr('Las más complejas')} fns={d.complex} at={at} />
      <Functions title={tr('Las más largas')} fns={d.longest} at={at} />
      <Largest files={d.largest} at={at} />
      <Duplicated d={d} at={at} />
    </>
  );
}

const markerCount = (d: Debt) => Object.values(d.markers).reduce((a, b) => a + b, 0);
const markerText = (d: Debt) => Object.entries(d.markers).map(([m, n]) => `${m} ${n}`).join(' · ');

function Stats({ d, dup }: { d: Debt; dup?: number }) {
  return (
    <div className="stats">
      <div className="stat"><span className="k">{tr('Líneas de código')}</span><span className="v">{d.code.toLocaleString(LOCALE)}</span><span className="s">{tr('{n} ficheros · {f} funciones', { n: d.files, f: d.functions })}</span></div>
      <div className="stat"><span className="k">{tr('Lo más complejo')}</span><span className="v">{d.complex[0]?.complexity ?? '—'}</span><span className="s clip" title={d.complex[0] ? `${d.complex[0].name} · ${d.complex[0].file}` : undefined}>{d.complex[0]?.name ?? tr('ninguna función con decisiones')}</span></div>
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
        <>
          <div className="body"><Stats d={d} dup={d.duplicated?.lines} /></div>
          <Tables d={d} />
        </>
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
        <>
          <div className="body"><Stats d={d} dup={d.modules.reduce((n, m) => n + m.duplicated, 0)} /></div>
          {d.modules.length > 0 && (
            <section className="link-group" aria-label={tr('Por módulo')}><h4>{tr('Por módulo')}</h4>
              <div className="scroll-x"><table className="t">
                <thead><tr><th>{tr('Módulo')}</th><th className="r">{tr('Líneas de código')}</th><th className="r">{tr('Duplicado')}</th><th className="r">{tr('Complejidad máxima')}</th><th className="r">{tr('Marcas de deuda')}</th></tr></thead>
                <tbody>{d.modules.map((m) => (
                  <tr key={m.id}><td className="two"><a className="rowlink" href={pageOf(m.id)}>{m.title}</a></td><td className="two r num">{m.code.toLocaleString(LOCALE)}</td><td className="two r num">{m.duplicated}</td><td className="two r num">{m.worst || '—'}</td><td className="two r num">{m.markers}</td></tr>
                ))}</tbody>
              </table></div>
            </section>
          )}
          <Tables d={d} />
        </>
      )}
    </section>
  );
}

/** What a gate holds the workspace to, in words, with its policy's value in laru.yaml. */
function gateLabel(name: string, p: GatesData['policies']): string {
  // what goes past the highest severity allowed
  const above = (v?: string) => ({ none: tr('conocida'), low: tr('media, alta o crítica'), medium: tr('alta o crítica'), high: tr('crítica') } as Record<string, string>)[v ?? ''] ?? v;
  const impact = (v?: string) => ({ minor: tr('menor'), moderate: tr('moderado'), serious: tr('grave'), critical: tr('crítico') } as Record<string, string>)[v ?? ''] ?? v;
  switch (name) {
    case 'check': return tr('Ningún error en la documentación');
    case 'documento': return tr('Cada documento con una nota de {n} o más', { n: p.documento });
    case 'hoja': return tr('Cada hoja con una nota de {n} o más', { n: p.hoja });
    case 'cobertura': return tr('Las pruebas corren al menos el {n} % de las líneas cambiadas', { n: p.cobertura });
    case 'mutacion': return tr('Las pruebas matan al menos el {n} % de los mutantes de lo cambiado', { n: p.mutacion });
    case 'vulnerabilidades': return tr('Ninguna librería con una vulnerabilidad {above}', { above: above(p.vulnerabilidades) });
    case 'imagenes': return tr('Ninguna imagen de los entornos con una vulnerabilidad {above}', { above: above(p.imagenes) });
    case 'secretos': return tr('Ningún secreto escrito en el código sin aceptar');
    case 'inestables': return tr('Ninguna prueba ni flujo inestable sin aceptar');
    case 'visual': return tr('Cada flujo se ve como sus capturas aprobadas (hasta un {n} % de píxeles distintos por paso)', { n: p.visual === undefined ? '' : dec(p.visual) });
    case 'a11y': return p.a11y === 'none' ? tr('Ninguna violación de accesibilidad (axe-core) en las páginas de los flujos') : tr('Ninguna violación de accesibilidad (axe-core) de impacto mayor que {impact}', { impact: impact(p.a11y) });
    case 'lcp': return tr('El LCP de cada página, hasta {n} ms', { n: p.lcp });
    case 'cls': return tr('El CLS de cada página, hasta {n}', { n: p.cls === undefined ? '' : dec(p.cls) });
    case 'inp': return tr('El INP de cada página, hasta {n} ms', { n: p.inp });
    case 'incompatibles': return tr('Ningún cambio incompatible en los contratos desde su última etiqueta');
    case 'carga': return tr('Cada fila de «Carga» dentro de su presupuesto');
    case 'slo': return tr('Cada SLO se cumple en los últimos runs');
    case 'contratos': return tr('Cada operación probada contra un entorno responde como dice su contrato');
    case 'dast': return tr('Ningún hallazgo del DAST pasivo sin aceptar');
    default: return name;
  }
}

/** Why a gate was not measured here, by the reason laru gate gives it. */
function unmeasuredText(key = ''): string {
  switch (key) {
    case 'no-report': return tr('No hay informe de cobertura: las pruebas de los proyectos no han corrido aquí (laru tests coverage <repo>).');
    case 'no-changed-lines': return tr('Ninguna línea cambiada está en un informe de cobertura.');
    case 'no-mutation': return tr('Las pruebas de mutación no han corrido aquí (laru tests mutation <repo>).');
    case 'no-image': return tr('Ninguna imagen de un entorno revisada aquí (laru images audit <entorno>, con el entorno levantado).');
    case 'no-history': return tr('Ningún flujo ni prueba ha corrido aquí las 3 veces que dicen si cambia de resultado.');
    case 'no-visual': return tr('Ningún flujo con capturas aprobadas ha corrido aquí desde que se aprobaron.');
    case 'no-axe': return tr('Ninguna página de un flujo pasó por axe-core aquí.');
    case 'no-vital': return tr('Ninguna página de un flujo midió aquí esta métrica.');
    case 'no-tag': return tr('Ningún contrato tiene una versión anterior con la que compararlo: no hay ninguna etiqueta.');
    case 'no-contract': return tr('No hay contratos que comparar: ninguna pieza de contrato ni ningún fichero OpenAPI de un proyecto en su última etiqueta.');
    case 'no-load-rows': return tr('Ningún plan de pruebas tiene filas de «Carga».');
    case 'no-load-run': return tr('Ninguna fila de «Carga» ha corrido aquí (laru test load <entorno>).');
    case 'no-slo-rows': return tr('Ninguna pieza de infraestructura tiene filas de «SLO».');
    case 'no-slo-requests': return tr('Ninguna petición de los últimos runs llegó a lo que miden los SLO.');
    case 'no-contract-run': return tr('Ningún contrato se ha probado aquí contra un entorno (laru test contracts <entorno>).');
    case 'no-flow-run': return tr('Ningún flujo ha corrido aquí: el DAST pasivo lee lo que recibió el navegador.');
    default: return tr('Nada que medir aquí todavía.');
  }
}

/** What fails a gate, by its own noun: «2 librerías lo incumplen», «5 hallazgos lo incumplen». */
const FAILS: Record<string, [string, string]> = {
  check: [tr('error'), tr('errores')], documento: [tr('documento'), tr('documentos')], hoja: [tr('hoja'), tr('hojas')], vulnerabilidades: [tr('librería'), tr('librerías')],
  imagenes: [tr('imagen'), tr('imágenes')], secretos: [tr('secreto'), tr('secretos')], dast: [tr('hallazgo'), tr('hallazgos')], incompatibles: [tr('cambio'), tr('cambios')],
  carga: [tr('fila'), tr('filas')], slo: ['SLO', 'SLO'], contratos: [tr('operación'), tr('operaciones')], visual: [tr('flujo'), tr('flujos')], a11y: [tr('flujo'), tr('flujos')],
  lcp: [tr('flujo'), tr('flujos')], cls: [tr('flujo'), tr('flujos')], inp: [tr('flujo'), tr('flujos')],
};
const failsText = (gate: string, n: number) => { const [one, many] = FAILS[gate] ?? [tr('cosa'), tr('cosas')]; return n === 1 ? tr('{what} lo incumple', { what: plural(n, one, many) }) : tr('{what} lo incumplen', { what: plural(n, one, many) }); };
/** The failing first, then what was not measured, then what passes: what to act on is never buried. */
const rank = (g: GatesData['gates'][number]) => (g.skipped ? 1 : g.ok ? 2 : 0);

/** The quality gates a change is held to (laru gate, and the pipeline): each passed, failed with what fails it, or not measured here and why. */
export function GatesPanel() {
  const r = useApi<GatesData>('/api/gates'), d = r.data, failed = d?.gates.filter((g) => !g.ok && !g.skipped).length ?? 0;
  return (
    <section className="panel" aria-labelledby="gates-h">
      <header><h3 id="gates-h">{tr('Quality gates')}</h3><div className="meta"><Origin of="derived" />{d && <> · <span className="faint">{failed ? plural(failed, tr('falla'), tr('fallan')) : tr('ninguna falla')}</span></>}</div></header>
      {r.error ? <div className="empty">{r.error}</div> : !d ? <div className="body"><Skeleton lines={3} /></div> : (
        <>
          <p className="api-note">{tr('Las que dice laru gate y a las que el pipeline somete cada cambio: los errores de la documentación y cada política de laru.yaml (policies), con lo último que se midió en esta máquina.')}</p>
          <ul className="feed">{[...d.gates].sort((a, b) => rank(a) - rank(b)).map((g) => (
            <li key={g.name} className="feed-2 piece-row">
              <span className="piece-row-h"><Status state={g.skipped ? 'idle' : g.ok ? 'ok' : 'err'}>{g.skipped ? tr('Sin medir') : g.ok ? tr('Pasa') : tr('Falla')}</Status><span className="main">{gateLabel(g.name, d.policies)}</span></span>
              <span className="piece-row-d faint">{g.skipped ? unmeasuredText(g.unmeasured) : g.ok ? tr('Lo medido lo cumple.') : failsText(g.name, g.failures.length)}</span>
              {!g.ok && !g.skipped && g.failures.length > 0 && <details><summary className="linkish">{tr('Lo que falla')}</summary><ul className="plain gate-fails">{g.failures.slice(0, 50).map((f, i) => <li key={i}><Inline text={gateFailureText(f)} /></li>)}</ul></details>}
            </li>
          ))}</ul>
          {!Object.keys(d.policies).length && <div className="empty">{tr('laru.yaml no fija ninguna política: añade policies (por ejemplo cobertura: 80, vulnerabilidades: medium, dast: true) para que el pipeline exija más que una documentación sin errores.')}</div>}
        </>
      )}
    </section>
  );
}
