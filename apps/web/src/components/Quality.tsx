/**
 * The architecture as it is built and the debt of the code, beside the pieces that speak of them: the Architecture
 * piece's dependency rules against the imports of the code, a module's technical debt, and the worst of the
 * application's. All of it is read from the code (any language, tests aside); none of it is typed by hand. And the
 * workspace's quality gates, as laru gate measures them.
 */
import { CircleDashed, ShieldCheck } from 'lucide-react';
import { type ReactNode } from 'react';
import { useApi, type AppDebt, type ArchitectureCheck, type Debt, type DebtFunction, type Gap, type Gate, type GatesData, type KnowledgeData, type LoadRowContrast, type SloResult } from '../api.ts';
import { dec, gateFailureText, plural, unmeasuredText } from '../lib/es.ts';
import { Inline } from '../lib/md.tsx';
import { pathBase, titles } from '../lib/titles.ts';
import { LOCALE, tr } from '../lib/i18n.ts';
import { pageOf } from '../lib/route.ts';
import { Count, GapButton, jobSpec, LiveAction, Meter, SEVERITIES, SeverityBar, SummaryHead, useJob, type Severity } from './Live.tsx';
import { CopyButton, Lead, Origin, Skeleton, slashed, Status } from './ui.tsx';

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
  const breaks = Map.groupBy(a?.violations ?? [], (v) => v.index), n = (i: number) => breaks.get(i)?.length ?? 0;
  const filed = (r: ArchitectureCheck['rules'][number]) => Boolean(r.files[0] && r.files[1]);
  // the broken first, the most broken first; then those that name no file; then those the code keeps
  const rules = [...(a?.rules ?? [])].sort((x, y) => Number(!n(x.index)) - Number(!n(y.index)) || n(y.index) - n(x.index) || Number(filed(x)) - Number(filed(y)));
  const broken = rules.filter((r) => n(r.index)).length, unnamed = rules.filter((r) => !filed(r)).length;
  const { base, rel } = rulePaths(a);
  // a side that is a module's anchor is that module: its path as code, its name in words
  const moduleOf = (side: string) => k.pieces.find((m) => m.type === 'module' && m.anchors?.includes(side));
  const side = (x: string) => { const m = moduleOf(x), p = rel(x); return <td className="two" title={x}>{/* a short one whole (a <wbr> breaks it even under nowrap), a long one at its slashes */}<span className="mono" style={p.length < 30 ? { whiteSpace: 'nowrap' } : undefined}>{p.length < 30 ? p : slashed(p)}</span>{m && <a className="sub rowlink" href={pageOf(m.id)}>{m.title}</a>}</td>; };
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="arch-rules-h">
      <header><h3 id="arch-rules-h">{tr('Reglas de dependencias, contra el código')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <Lead short={tr('Qué importa cada fichero y si respeta las reglas')}>{tr('Las importaciones de cada fichero, en cualquier lenguaje y sin contar las pruebas, llevadas a los ficheros del workspace y a los módulos que los anclan.')}{base && <>{' '}{tr('Rutas bajo')}{' '}<code>{base}</code>.</>}</Lead>
      {all.error ? <div className="empty">{all.error}</div> : !all.data ? <div className="body"><Skeleton lines={2} /></div> : !a ? <div className="empty">{tr('Sin reglas: añade la sección «Reglas de dependencias» (Desde · Hacia · Regla · Motivo) con «Editar»; laru check las contrasta con las importaciones del código.')}</div> : (
        <>
          <SummaryHead total={rules.length}
            parts={[{ tone: 'err', n: broken, label: tr('sin cumplir') }, { tone: 'warn', n: unnamed, label: tr('sin ningún fichero') }, { tone: 'ok', n: rules.length - broken - unnamed, label: tr('se cumplen') }]}
            headline={broken ? tr('{n} de {all} sin cumplir', { n: broken, all: rules.length }) : tr('{n} de {all} se cumplen', { n: rules.length - unnamed, all: rules.length })}
            sub={a.violations.length > 0 && plural(a.violations.length, tr('importación la rompe'), tr('importaciones las rompen'))} />
          <div className="scroll-x"><table className="t">
            <thead><tr><th>{tr('Desde')}</th><th>{tr('Hacia')}</th><th>{tr('Regla')}</th><th>{tr('En el código')}</th></tr></thead>
            <tbody>{rules.map((r) => (
              <tr key={r.index}>
                {side(r.from)}
                {side(r.to)}
                <td className="two">{RULE[r.rule] ?? r.rule}{r.reason && <span className="sub clamp2" title={r.reason}><Inline text={r.reason} /></span>}</td>
                {/* the imports that break it under its own chip, as a suite's cases under it */}
                <td className="two">{!filed(r) ? <span className="chip warn">{tr('No nombra ningún fichero')}</span> : n(r.index) ? <Imports vs={breaks.get(r.index)!} rel={rel} /> : <span className="chip ok">{tr('Se cumple')}</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}
    </section>
  );
}

/** The imports that break a rule: its chip, opening into each file and what it imports (the first hundred). */
export function Imports({ vs, rel }: { vs: ArchitectureCheck['violations']; rel: (x: string) => string }) {
  return (
    <details className="arch-imports"><summary><span className="chip err">{plural(vs.length, tr('importación la rompe'), tr('importaciones la rompen'))}</span></summary>
      <ul className="plain">{vs.slice(0, 100).map((v) => (
        <li key={`${v.file}|${v.line}|${v.target}`} title={v.spec}><span className="mono">{slashed(rel(v.file))}:{v.line}</span> <span className="faint">→ <span className="mono">{slashed(rel(v.target))}</span></span></li>
      ))}{vs.length > 100 && <li className="faint">{tr('Y {n} más: laru check las lista todas.', { n: vs.length - 100 })}</li>}</ul>
    </details>
  );
}

/** The files of a panel without their project when all of them are in the same one: «e-commerce:» on every row says nothing. */
const shortener = (files: string[]) => {
  const repo = /^[^:/]+:/.exec(files[0] ?? '')?.[0];
  return repo && files.every((f) => f.startsWith(repo)) ? (f: string) => f.slice(repo.length) : (f: string) => f;
};
const NUM = { width: '7em' };
/** A function's decisions past which it is hard to follow and to test (McCabe's 10): the mark of every complexity bar. */
export const COMPLEX = 10;
/** The share of code in repeated blocks a quality gate usually lets through: the mark of every duplication bar. */
export const DUPLICATED = 3;
export const share = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 10 : 0);
export const percent = (n: number) => `${dec(n)} %`;
/** A bar in a column whose header names it: no label of its own. */
export const Bar = (p: Omit<Parameters<typeof Meter>[0], 'label'>) => <Meter {...p} />;
/** A complexity against its mark, on a bar as long as the worst beside it. */
export const Complexity = ({ n, top }: { n: number; top: number }) => <Bar value={n} target={COMPLEX} better="lower" max={Math.max(top, COMPLEX * 1.5)} />;
/** A number past its mark, in red. */
export const over = (bad: boolean) => (bad ? { color: 'var(--err-ink)' } : undefined);

function Functions({ title, fns, at }: { title: string; fns: DebtFunction[]; at: (file: string) => string }) {
  if (!fns.length) return null;
  const top = Math.max(...fns.map((f) => f.complexity));
  return (
    <section className="link-group" aria-label={title}><h4>{title}</h4>
      <div className="scroll-x"><table className="t">
        <thead><tr><th>{tr('Función')}</th><th style={{ width: '14em' }}>{tr('Complejidad')}</th><th className="r" style={NUM}>{tr('Líneas')}</th></tr></thead>
        <tbody>{fns.map((f) => (
          <tr key={`${f.file}:${f.line}:${f.name}`}>
            <td className="two"><span className="mono" style={{ whiteSpace: 'nowrap' }}>{f.name}</span><span className="sub mono path">{slashed(at(f.file))}:{f.line}</span></td>
            <td className="two"><Complexity n={f.complexity} top={top} /></td>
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
      <div className="stat"><span className="k">{tr('Lo más complejo')}</span><span className="v" style={over((d.complex[0]?.complexity ?? 0) > COMPLEX)}>{d.complex[0]?.complexity ?? '—'}</span><span className="s clip" title={d.complex[0] ? `${d.complex[0].name} · ${d.complex[0].file}` : undefined}>{d.complex[0]?.name ?? tr('ninguna función con decisiones')}</span></div>
      <div className="stat"><span className="k">{tr('Duplicado')}</span><span className="v" style={over(share(dup ?? 0, d.code) > DUPLICATED)}>{(dup ?? 0).toLocaleString(LOCALE)}</span><span className="s">{tr('líneas en bloques que se repiten')}</span>
        <Bar value={share(dup ?? 0, d.code)} target={DUPLICATED} better="lower" format={percent} /></div>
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
      <Lead short={tr('Cuánto código tiene, qué tan complejo es y qué se repite')}>{tr('Medida en el código de sus anclas, sin contar las pruebas: su tamaño, la complejidad aproximada de cada función (sus decisiones contadas), los bloques de 6 líneas o más que se repiten y las marcas de deuda de sus comentarios.')}</Lead>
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
  const topShare = Math.max(DUPLICATED * 1.5, ...(d?.modules ?? []).map((m) => share(m.duplicated, m.code))), topWorst = Math.max(0, ...(d?.modules ?? []).map((m) => m.worst));
  return (
    <section className="panel" aria-labelledby="app-debt-h">
      <header><h3 id="app-debt-h">{tr('Lo peor de su código')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      {r.error ? <div className="empty">{r.error}</div> : !d ? <div className="body"><Skeleton lines={3} /></div> : !d.files ? <div className="empty">{tr('Todavía no hay código leído que medir.')}</div> : (
        <>
          <div className="body"><Stats d={d} dup={d.modules.reduce((n, m) => n + m.duplicated, 0)} /></div>
          {d.modules.length > 0 && (
            <section className="link-group" aria-label={tr('Por módulo')}><h4>{tr('Por módulo')}</h4>
              <div className="scroll-x"><table className="t">
                <thead><tr><th>{tr('Módulo')}</th><th className="r">{tr('Líneas de código')}</th><th style={{ width: '15em' }}>{tr('Duplicado')}</th><th style={{ width: '14em' }}>{tr('Complejidad máxima')}</th><th className="r">{tr('Marcas de deuda')}</th></tr></thead>
                <tbody>{d.modules.map((m) => (
                  <tr key={m.id}><td className="two"><a className="rowlink" href={pageOf(m.id)}>{m.title}</a></td><td className="two r num">{m.code.toLocaleString(LOCALE)}</td>
                    <td className="two"><Bar value={share(m.duplicated, m.code)} target={DUPLICATED} better="lower" max={topShare} format={percent} /><span className="sub">{plural(m.duplicated, tr('línea'), tr('líneas'))}</span></td>
                    <td className="two">{m.worst ? <Complexity n={m.worst} top={topWorst} /> : '—'}</td><td className="two r num">{m.markers}</td></tr>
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
    case 'aceptados': return tr('Ningún riesgo aceptado caducado ni sin responsable o fecha');
    case 'asvs': return tr('El nivel {n} de OWASP ASVS, en la parte que Laru comprueba o se declara a mano', { n: p.asvs });
    default: return name;
  }
}


/** What fails a gate, by its own noun: «2 librerías lo incumplen», «5 hallazgos lo incumplen». */
const FAILS: Record<string, [string, string]> = {
  check: [tr('error'), tr('errores')], documento: [tr('documento'), tr('documentos')], hoja: [tr('hoja'), tr('hojas')], vulnerabilidades: [tr('librería'), tr('librerías')],
  imagenes: [tr('imagen'), tr('imágenes')], secretos: [tr('secreto'), tr('secretos')], dast: [tr('hallazgo'), tr('hallazgos')], incompatibles: [tr('cambio'), tr('cambios')],
  carga: [tr('fila'), tr('filas')], slo: ['SLO', 'SLO'], contratos: [tr('operación'), tr('operaciones')], visual: [tr('flujo'), tr('flujos')], a11y: [tr('flujo'), tr('flujos')],
  lcp: [tr('flujo'), tr('flujos')], cls: [tr('flujo'), tr('flujos')], inp: [tr('flujo'), tr('flujos')], asvs: [tr('requisito'), tr('requisitos')], aceptados: [tr('riesgo aceptado'), tr('riesgos aceptados')],
};
const failsText = (gate: string, n: number) => { const [one, many] = FAILS[gate] ?? [tr('cosa'), tr('cosas')]; return n === 1 ? tr('{what} lo incumple', { what: plural(n, one, many) }) : tr('{what} lo incumplen', { what: plural(n, one, many) }); };
/** A gate «not measured» because there is nothing to measure (no line changed, no row declared): nothing to act on. */
const NOTHING = new Set(['no-changed-lines', 'no-load-rows', 'no-slo-rows', 'no-contract']);
/** What fails a gate shown at once; the rest open with a click. */
const FEW = 3;
/**
 * The advisories of a gate's vulnerable libraries by severity: each line a library with every advisory it has and its
 * severity. (An image's line names only its first five, so the images' gate says only how many fail it.)
 */
const bySeverity = (lines: string[]) => {
  const n: Partial<Record<Severity, number>> = {};
  for (const l of lines) for (const s of SEVERITIES) { const k = l.match(new RegExp(`\\b${s}\\b`, 'g'))?.length ?? 0; if (k) n[s] = (n[s] ?? 0) + k; }
  return n;
};
/** A gate's gaps: its own (`gate`), or a coverage gate's report never written, said by each project's own gap. */
const gapsOf = (g: Gate, all: Gap[]) => all.filter((x) => (x.key === 'gate' && x.params.gate === g.name) || (g.unmeasured === 'no-report' && x.key === 'no-coverage'));
/** Each gate in a word or two, for a chip. */
const GATE_WORD: Record<string, string> = {
  check: tr('documentación'), documento: tr('documentos'), hoja: tr('hojas'), cobertura: tr('cobertura'), mutacion: tr('mutación'), vulnerabilidades: tr('vulnerabilidades'), imagenes: tr('imágenes'),
  secretos: tr('secretos'), inestables: tr('inestables'), visual: tr('visual'), a11y: tr('accesibilidad'), lcp: 'LCP', cls: 'CLS', inp: 'INP', incompatibles: tr('incompatibles'),
  carga: tr('carga'), slo: 'SLO', contratos: tr('contratos'), dast: 'DAST', asvs: 'ASVS', aceptados: tr('aceptados'),
};

/**
 * The quality gates a change is held to (laru gate, and the pipeline), as the tests' levels: those that fail, open, each
 * with what fails it (and, for the libraries, their audit as it goes); those not measured here, one row per command that
 * measures them; and those that pass, folded. The head turns while an audit or a scan of images works.
 */
export function GatesPanel({ k }: { k?: KnowledgeData }) {
  const r = useApi<GatesData>('/api/gates'), d = r.data, gaps = useApi<Gap[]>('/api/gaps');
  // a measure that ended here changes what the gates say
  const again = () => { r.reload(); gaps.reload(); };
  const audit = useJob<{ checked: number; services: number }>(jobSpec('audit'), again), images = useJob(jobSpec('images'), again);
  const gates = d?.gates ?? [], all = gates.length;
  const failing = gates.filter((g) => !g.ok && !g.skipped), nothing = gates.filter((g) => g.skipped && NOTHING.has(g.unmeasured ?? '')), unmeasured = gates.filter((g) => g.skipped && !NOTHING.has(g.unmeasured ?? ''));
  const passing = gates.filter((g) => g.ok && !g.skipped);
  const failed = failing.length, passed = passing.length;
  // what is not measured, by the command that measures it: «laru test» measures five of them at once
  const byCommand = [...Map.groupBy(unmeasured, (g) => gapsOf(g, gaps.data ?? [])[0]?.command ?? g.unmeasured ?? g.name)];
  const chip = (g: Gate, tone: string) => <span key={g.name} className={`chip ${tone}`} title={d ? gateLabel(g.name, d.policies) : undefined}>{GATE_WORD[g.name] ?? g.name}</span>;
  return (
    <section className="panel" aria-labelledby="gates-h">
      <header><h3 id="gates-h">{tr('Quality gates')}</h3><div className="meta"><Origin of="derived" /></div></header>
      {r.error ? <div className="empty">{r.error}</div> : !d ? <div className="body"><Skeleton lines={3} /></div> : (
        <>
          <SummaryHead total={all} running={audit.state === 'running' || images.state === 'running'}
            parts={[{ tone: 'err', n: failed, label: failed === 1 ? tr('falla') : tr('fallan') }, { tone: 'ok', n: passed, label: passed === 1 ? tr('pasa') : tr('pasan') }, { tone: 'idle', n: unmeasured.length, label: tr('sin medir') }, { tone: 'idle', n: nothing.length, label: tr('sin nada que medir') }]}
            headline={failed ? (failed === 1 ? tr('1 de {all} falla', { all }) : tr('{n} de {all} fallan', { n: failed, all })) : passed ? tr('{n} de {all} pasan', { n: passed, all }) : tr('Sin medir')}
            sub={!failed && passed > 0 && tr('ninguna falla')} />
          <Lead short={tr('Las reglas que cada cambio debe pasar')}>{tr('Las que dice laru gate y a las que el pipeline somete cada cambio: los errores de la documentación y cada política de laru.yaml (policies), con lo último que se midió en esta máquina.')}</Lead>
          {failing.length > 0 && (
            <section className="link-group" aria-label={tr('Fallan')}>
              <h4>{tr('Fallan')} <span className="faint">{failing.length}</span></h4>
              <ul className="feed">{failing.map((g) => (
                <li key={g.name} className="feed-2 piece-row">
                  <span className="piece-row-h"><Status state="err">{tr('Falla')}</Status><span className="main">{gateLabel(g.name, d.policies)}</span></span>
                  <Failures g={g} />
                  {/* the worst finding of all, acted on here: its audit as it goes */}
                  {g.name === 'vulnerabilidades' && <LiveAction job={audit} icon={ShieldCheck} label={tr('Revisar de nuevo')}
                    result={(x, fresh) => (fresh ? <>{tr('Revisadas')} <Count n={x.checked} from={0} /> {tr('librerías')}</> : null)} />}
                  {g.name === 'slo' && k?.pieces.filter((x) => x.type === 'infrastructure').map((x) => <SloMeters key={x.id} id={x.id} />)}
                  {g.name === 'carga' && k?.pieces.filter((x) => x.type === 'test-plan').map((x) => <LoadMeters key={x.id} id={x.id} />)}
                </li>
              ))}</ul>
            </section>
          )}
          {byCommand.length > 0 && (
            <section className="link-group" aria-label={tr('Sin medir')}>
              <h4>{tr('Sin medir')} <span className="faint">{unmeasured.length}</span></h4>
              <ul className="feed">{byCommand.map(([cmd, gs]) => {
                const reasons = [...new Set(gs.map((g) => unmeasuredText(g.unmeasured)))], gap = gs.flatMap((g) => gapsOf(g, gaps.data ?? [])).find((x) => x.auto) ?? gapsOf(gs[0], gaps.data ?? [])[0];
                return (
                  <li key={cmd} className="feed-2 piece-row">
                    <span className="piece-row-h"><CircleDashed className="lv-gap-i" aria-hidden="true" style={{ width: 14, height: 14 }} /><span className="chips-inline">{gs.map((g) => chip(g, ''))}</span></span>
                    <span className="piece-row-d faint">{reasons.length > 1 && cmd === 'laru test' ? tr('Se miden al ejecutar los flujos.') : reasons.join(' ')}</span>
                    {gap && <GapAction gap={gap} onEnd={again} />}
                  </li>
                );
              })}</ul>
            </section>
          )}
          {(passing.length > 0 || nothing.length > 0) && (
            <section className="link-group" aria-label={tr('Pasan')}>
              <details><summary className="linkish">{[passing.length ? plural(passing.length, tr('pasa'), tr('pasan')) : '', nothing.length ? tr('{n} sin nada que medir', { n: nothing.length }) : ''].filter(Boolean).join(' · ')}</summary>
                <p className="chips-inline" style={{ marginTop: 8 }}>{passing.map((g) => chip(g, 'ok'))}{nothing.map((g) => <span key={g.name} className="chip" title={unmeasuredText(g.unmeasured)}>{GATE_WORD[g.name] ?? g.name}</span>)}</p>
                {passing.some((g) => g.name === 'slo' || g.name === 'carga') && <ul className="feed">{passing.filter((g) => g.name === 'slo' || g.name === 'carga').map((g) => (
                  <li key={g.name} className="feed-2 piece-row"><span className="piece-row-h"><Status state="ok">{tr('Pasa')}</Status><span className="main">{gateLabel(g.name, d.policies)}</span></span>
                    {g.name === 'slo' && k?.pieces.filter((x) => x.type === 'infrastructure').map((x) => <SloMeters key={x.id} id={x.id} />)}
                    {g.name === 'carga' && k?.pieces.filter((x) => x.type === 'test-plan').map((x) => <LoadMeters key={x.id} id={x.id} />)}</li>
                ))}</ul>}
              </details>
            </section>
          )}
          {!Object.keys(d.policies).length && <div className="empty">{tr('laru.yaml no fija ninguna política: añade policies (por ejemplo cobertura: 80, vulnerabilidades: medium, dast: true) para que el pipeline exija más que una documentación sin errores.')}</div>}
        </>
      )}
    </section>
  );
}

/** What fails a gate: how many, by severity when they are vulnerabilities, the first of them and the rest folded. */
function Failures({ g }: { g: Gate }) {
  const sev = g.name === 'vulnerabilidades' ? bySeverity(g.failures) : {};
  // said as the tests say why a case failed (a .feed's li would take any list inside it for one of its rows)
  const line = (f: string, i: number) => <p key={i} className="case-why"><Inline text={gateFailureText(f)} /></p>;
  return (
    <>
      <span className="piece-row-d faint">{failsText(g.name, g.failures.length)}</span>
      {Object.keys(sev).length > 0 && <span style={{ display: 'flex' }}><SeverityBar counts={sev} /></span>}
      {g.failures.length > 0 && <div role="group" aria-label={tr('Lo que falla')}>{g.failures.slice(0, FEW).map(line)}</div>}
      {g.failures.length > FEW && <details><summary className="linkish">{tr('y {n} más', { n: g.failures.length - FEW })}</summary>{g.failures.slice(FEW, 50).map(line)}</details>}
    </>
  );
}

/** What measures an unmeasured gate: its command to copy, and the button that runs it here when Laru can, as it goes. */
function GapAction({ gap, onEnd }: { gap: Gap; onEnd: () => void }) {
  return (
    <>
      {gap.command && <span className="chips-inline"><code>{gap.command}</code><CopyButton value={gap.command} label={tr('Copiar el comando')} /></span>}
      {gap.auto && <GapButton g={{ ...gap, auto: gap.auto }} onEnd={onEnd} />}
    </>
  );
}

/** A measure as the interface writes numbers (267,49), never rounded past what it says. */
const num = (n: number) => n.toLocaleString(LOCALE, { maximumFractionDigits: 2 });
const ms = (n: number) => `${num(n)} ms`, rate = (n: number) => `${num(n)} %`;
/** An objective by what it is: a piece or a node of the map by its name, linked; an operation (`POST /refunds`) as written. */
const named = (t: string) => (/^[a-z]+:\S+$/.test(t) ? <a className="rowlink" href={pageOf(t)} title={t}>{titles.get(t) ?? t.replace(/^\w+:/, '')}</a> : <span className="mono" style={{ whiteSpace: 'nowrap' }}>{t}</span>);
const SLO_ASPECTS = [['p95', 'p95', ms], ['p99', 'p99', ms], ['errors', tr('Errores'), rate], ['availability', tr('Disponibilidad'), rate]] as const;
/** Some meters side by side, wrapping when the row is narrow. */
const Meters = ({ children }: { children: ReactNode }) => <span className="chips-inline" style={{ gap: '6px 20px' }}>{children}</span>;

/** Each SLO of an infrastructure piece against what the last runs measured: a bar per aspect, its mark what it asks. */
export function SloMeters({ id }: { id: string }) {
  const rows = useApi<SloResult[]>(`/api/slo?id=${encodeURIComponent(id)}`).data;
  if (!rows?.length) return null;
  return (
    <div className="scroll-x"><table className="t"><tbody>{rows.map((r) => (
      <tr key={r.target}>
        <td className="two">{named(r.target)}</td>
        <td className="two">{!r.got ? <span className="faint">{tr('Ningún run le llegó')}</span> : <Meters>{SLO_ASPECTS.map(([a, label, format]) => {
          const want = r.want[a], got = r.got?.[a];
          return want !== undefined && got !== undefined && <Meter key={a} label={label} value={got} target={want} better={a === 'availability' ? 'higher' : 'lower'} max={a === 'availability' ? 100 : undefined} format={format} />;
        })}</Meters>}</td>
      </tr>
    ))}</tbody></table></div>
  );
}

/** Each load row of a test plan that ran, against its budgets: its p95 and its failed requests, each a bar to its mark. */
function LoadMeters({ id }: { id: string }) {
  const rows = useApi<LoadRowContrast[]>(`/api/testplan-load?id=${encodeURIComponent(id)}`).data?.filter((r) => r.result && !r.result.error);
  if (!rows?.length) return null;
  return (
    <div className="scroll-x"><table className="t"><tbody>{rows.map((r) => {
      const x = r.result!;
      return (
        <tr key={r.key}>
          <td className="two">{named(r.target)}<span className="sub">{r.vus ? tr('{n} usuarios', { n: r.vus }) : tr('{n} por segundo', { n: r.rps ?? 0 })} · {x.env}</span></td>
          <td className="two"><Meters>
            {r.p95 !== undefined && x.p95 !== undefined && <Meter label="p95" value={x.p95} target={r.p95} better="lower" format={ms} />}
            {r.errors !== undefined && x.errorRate !== undefined && <Meter label={tr('Errores')} value={x.errorRate} target={r.errors} better="lower" format={rate} />}
          </Meters></td>
        </tr>
      );
    })}</tbody></table></div>
  );
}
