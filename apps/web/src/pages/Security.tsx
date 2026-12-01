/**
 * «Seguridad», an area of its own (docs/seguridad-plan.md): its menu on the left, each part on the right. Resumen says
 * what is unsafe split by whose it is: tus librerías (what the code brings from others, fixed by moving to another
 * version) and tu aplicativo (what was written here, fixed by changing the code or the design). Then each part on its
 * own page: the libraries service by service, what the code and the running app showed, and the design's threats.
 */
import { Code2, FileWarning, Gauge, KeyRound, Package, ShieldAlert, ShieldCheck, Workflow, type LucideIcon } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { useApi, type Finding, type Indexed, type SystemHealth } from '../api.ts';
import { SeverityBar, type Tone } from '../components/Live.tsx';
import { Lead, Skeleton } from '../components/ui.tsx';
import { FINDING, findingText, plural } from '../lib/es.ts';
import { href, pageOf } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';
import { Inline } from '../lib/md.tsx';
import { STRIDE_NAME } from './Docs.tsx';

const nameOf = (g: Indexed | null, id: string) => g?.nodes.get(id)?.name ?? id.replace(/^\w+:/, '');
const SEV_TONE: Record<string, Tone> = { MALICIOUS: 'err', CRITICAL: 'err', HIGH: 'err', MEDIUM: 'warn', LOW: 'idle', UNKNOWN: 'idle' };
const SEV_WORD: Record<string, string> = { MALICIOUS: tr('maliciosa'), CRITICAL: tr('crítica'), HIGH: tr('alta'), MEDIUM: tr('media'), LOW: tr('baja'), UNKNOWN: tr('sin grado') };

/** What the security area reads once and every part shares. */
function useSecurity() {
  const sys = useApi<SystemHealth>('/api/system');
  const fl = useApi<Finding[]>('/api/findings');
  const s = sys.data, findings = (fl.data ?? []).filter((f) => !f.accepted);
  const nodes = Object.entries(s?.nodes ?? {});
  const libs = nodes.flatMap(([id, h]) => (h.libs ? [{ id, l: h.libs }] : []));
  const worst: Record<string, number> = {};
  for (const { l } of libs) for (const [k, n] of Object.entries(l.worst)) worst[k] = (worst[k] ?? 0) + (n ?? 0);
  const secrets = findings.filter((f) => f.type === 'secret-in-code');
  const dast = findings.filter((f) => f.type.startsWith('dast-'));
  const auth = nodes.flatMap(([id, h]) => (h.auth && h.auth.code !== undefined && h.auth.endpoints - h.auth.code - h.auth.open > 0 ? [{ id, n: h.auth.endpoints - h.auth.code - h.auth.open, all: h.auth.endpoints }] : []));
  const threats = [...nodes, ...Object.entries(s?.pairs ?? {})].flatMap(([id, h]) => h.threats.map((t) => ({ id, ...t })));
  const suggested = [...nodes, ...Object.entries(s?.pairs ?? {})].flatMap(([id, h]) => h.suggested.map((t) => ({ id, ...t })));
  return {
    s, error: sys.error, libs, worst, secrets, dast, auth, threats, suggested, open: threats.filter((t) => t.status === 'open'),
    vulnerable: libs.reduce((n, x) => n + x.l.vulnerable, 0), checked: libs.reduce((n, x) => n + x.l.checked, 0), fixable: libs.reduce((n, x) => n + x.l.fixable, 0),
    grave: (worst.MALICIOUS ?? 0) + (worst.CRITICAL ?? 0) + (worst.HIGH ?? 0),
  };
}
type Sec = ReturnType<typeof useSecurity>;

/** The parts of the area, in the order of its menu, each with its icon and what it counts. */
const PARTS: Array<{ key: string; label: string; icon: LucideIcon; n?: (x: Sec) => number; group: string }> = [
  { key: 'summary', label: tr('Resumen'), icon: Gauge, group: tr('Seguridad') },
  { key: 'libs', label: tr('Librerías'), icon: Package, n: (x) => x.vulnerable, group: tr('Lo que traes de fuera') },
  { key: 'code', label: tr('Código y ejecución'), icon: Code2, n: (x) => x.secrets.length + x.dast.length + x.auth.reduce((k, a) => k + a.n, 0), group: tr('Tu aplicativo') },
  { key: 'threats', label: tr('Amenazas'), icon: ShieldAlert, n: (x) => x.open.length, group: tr('Tu aplicativo') },
];

export function Security({ g, parts }: { g: Indexed | null; parts: string[] }) {
  const x = useSecurity();
  const at = PARTS.find((p) => p.key === parts[0])?.key ?? 'summary';
  const part = (): ReactNode => {
    if (!x.s) return <Skeleton lines={8} />;
    if (at === 'libs') return <Libraries g={g} x={x} />;
    if (at === 'code') return <CodeAndRun g={g} x={x} />;
    if (at === 'threats') return <Threats x={x} />;
    return <Summary x={x} />;
  };
  if (x.error) return <div className="page"><div className="notice" role="alert">{x.error}</div></div>;
  return (
    <div className="with-docs-menu">
      <nav className="docs-menu" aria-label={tr('Seguridad')}>
        <p className="docs-menu-t"><ShieldCheck aria-hidden="true" /><span><small>{tr('Sección')}</small>{tr('Seguridad')}</span></p>
        {PARTS.map((p, i) => (
          <Fragment key={p.key}>
            {p.group !== PARTS[i - 1]?.group && <h4>{p.group}</h4>}
            <a href={p.key === 'summary' ? href('security') : href('security', p.key)} aria-current={at === p.key ? 'page' : undefined}>
              <p.icon aria-hidden="true" /><span className="ellipsis">{p.label}</span>{p.n && x.s ? <span className="n num">{p.n(x)}</span> : null}
            </a>
          </Fragment>
        ))}
      </nav>
      <div className="page">{part()}</div>
    </div>
  );
}

/** Resumen: whose each problem is, and how each is fixed, in two cards that lead to their part. */
function Summary({ x }: { x: Sec }) {
  const appIssues = x.secrets.length + x.dast.length + x.auth.reduce((n, a) => n + a.n, 0) + x.open.length;
  return (
    <>
      <div className="head"><div><h1>{tr('Seguridad')}</h1><Lead short={tr('Lo que traes de fuera, y lo que escribiste tú')}>{tr('Una vulnerabilidad de una librería es de otros: se arregla subiendo a la versión que la corrige. Una del aplicativo es de tu código o de tu diseño: un secreto escrito en el código, una cabecera que falta en la app en marcha, un endpoint sin autenticación o una amenaza sin mitigar; se arregla cambiándolos.')}</Lead></div></div>
      <div className="fh-band sec-band">
        <a className={`fh-card sec-card${x.grave ? ' bad' : ''}`} href={href('security', 'libs')}>
          <span className="k"><Package aria-hidden="true" />{tr('Tus librerías')}<span className="sec-who">{tr('código de terceros')}</span></span>
          <span className="v"><b className="num">{x.vulnerable}</b><span className="faint">{tr('de {n} con vulnerabilidades', { n: x.checked })}</span></span>
          <span className="s">{x.libs.length ? <SeverityBar counts={x.worst} legend={false} /> : null}{x.libs.length ? `${x.grave ? plural(x.grave, tr('grave'), tr('graves')) : tr('ninguna grave')} · ${tr('{n} con arreglo', { n: x.fixable })}` : tr('sin revisar todavía')}</span>
        </a>
        <a className={`fh-card sec-card${x.secrets.length || x.open.some((t) => !t.mitigation) ? ' bad' : ''}`} href={href('security', 'code')}>
          <span className="k"><Code2 aria-hidden="true" />{tr('Tu aplicativo')}<span className="sec-who">{tr('tu código y tu diseño')}</span></span>
          <span className="v"><b className="num">{appIssues}</b><span className="faint">{appIssues === 1 ? tr('cosa por arreglar') : tr('cosas por arreglar')}</span></span>
          <span className="s">{[plural(x.secrets.length, tr('secreto'), tr('secretos')), plural(x.dast.length, tr('hallazgo en ejecución'), tr('hallazgos en ejecución')), plural(x.open.length, tr('amenaza abierta'), tr('amenazas abiertas'))].join(' · ')}</span>
        </a>
      </div>
    </>
  );
}

/** Librerías: service by service, its most serious, whether it is its own or brought by another, and the version that fixes it. */
function Libraries({ g, x }: { g: Indexed | null; x: Sec }) {
  return (
    <>
      <div className="head"><div><h1>{tr('Librerías')}</h1><Lead short={tr('Se arreglan subiendo de versión · revisadas con OSV')}>{tr('Las vulnerabilidades conocidas de las librerías que usa cada servicio, en la versión exacta que resolvió su lockfile, incluidas las que traen otras. La base de datos de OSV se descarga a esta máquina: no sale ni el nombre de una librería.')}</Lead></div></div>
      <section className="panel sec-block">
        {!x.libs.length ? <div className="empty">{tr('Ningún servicio con librerías revisadas todavía: «Revisar las librerías» en la ficha de un servicio las lee.')}</div> : (
          <ul className="sec-list">
            {[...x.libs].sort((a, b) => b.l.vulnerable - a.l.vulnerable).map(({ id, l }) => (
              <li key={id}>
                <div className="sec-row-h">
                  <a className="rowlink" href={href('map', id, 't', 'libs')}><b>{nameOf(g, id)}</b></a>
                  <span className="faint">{tr('{n} de {all} con vulnerabilidades', { n: l.vulnerable, all: l.checked })}{l.fixable ? ` · ${tr('{n} con arreglo', { n: l.fixable })}` : ''}</span>
                  <span className="grow" /><SeverityBar counts={l.worst} legend={false} />
                </div>
                {l.gravest.length > 0 && <ul className="sec-items">{l.gravest.map((p) => (
                  <li key={`${p.name}@${p.version}`} className={`t-${SEV_TONE[p.severity] ?? 'idle'}`}>
                    <span className="sec-sev">{SEV_WORD[p.severity] ?? p.severity}</span>
                    <code>{p.name}</code><span className="faint mono">{p.version}</span>
                    <span className="faint">{p.direct ? tr('directa') : tr('la trae otra')}</span>
                    <span className="grow" />{p.fixed ? <span className="sec-fix">{tr('arreglada en {v}', { v: p.fixed })}</span> : <span className="faint">{tr('sin arreglo publicado')}</span>}
                  </li>
                ))}</ul>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/** Código y ejecución: secrets written in the code, what the running app showed, endpoints that ask for nobody. */
function CodeAndRun({ g, x }: { g: Indexed | null; x: Sec }) {
  return (
    <>
      <div className="head"><div><h1>{tr('Código y ejecución')}</h1><Lead short={tr('Se arregla en tu código')}>{tr('Lo que Laru encuentra en tu código (secretos escritos, endpoints que no piden autenticación) y lo que vio la app en marcha durante los runs (cabeceras que faltan, cookies inseguras, errores que enseñan el código).')}</Lead></div></div>
      <div className="sec-app">
        <section>
          <h4><KeyRound aria-hidden="true" />{tr('Secretos en el código')}<span className="num">{x.secrets.length}</span></h4>
          {x.secrets.length ? <ul className="sec-items">{x.secrets.map((f) => <li key={f.key} className="t-err"><span>{findingText(f)}</span></li>)}</ul> : <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Ninguna clave ni contraseña escrita en el código.')}</p>}
        </section>
        <section>
          <h4><FileWarning aria-hidden="true" />{tr('Probado contra la app en marcha')}<span className="num">{x.dast.length}</span></h4>
          {x.dast.length ? <ul className="sec-items">{x.dast.map((f) => <li key={f.key} className={f.severity === 'error' ? 't-err' : 't-warn'}><span className="sec-sev">{FINDING[f.type] ?? f.type}</span><span>{nameOf(g, f.subject)}</span><span className="sec-text faint">{findingText(f)}</span></li>)}</ul> : <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Los runs no vieron cabeceras que falten, cookies inseguras ni errores que enseñen el código.')}</p>}
        </section>
        <section>
          <h4><Workflow aria-hidden="true" />{tr('Endpoints sin autenticación')}<span className="num">{x.auth.reduce((n, a) => n + a.n, 0)}</span></h4>
          {x.auth.length ? <ul className="sec-items">{x.auth.map((a) => <li key={a.id} className="t-warn"><a className="rowlink" href={href('map', a.id)}>{nameOf(g, a.id)}</a><span className="faint">{tr('{n} de {all} endpoints sin autenticación en el código ni declarados públicos', { n: a.n, all: a.all })}</span></li>)}</ul> : <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Cada endpoint pide autenticación o está declarado público.')}</p>}
        </section>
      </div>
    </>
  );
}

/** Amenazas: the threat model's open rows, then what the map suggests it consider. */
function Threats({ x }: { x: Sec }) {
  const s = x.s!;
  return (
    <>
      <div className="head"><div><h1>{tr('Amenazas')}</h1><Lead short={tr('Se arregla en tu diseño')}>{tr('El modelo de amenazas de la Arquitectura (STRIDE): cada amenaza con su estado y su mitigación. Laru sugiere las que el mapa deja ver y todavía no están modeladas.')}</Lead></div>
        {s.architecture && <div className="actions"><a className="btn" href={pageOf(s.architecture)}>{tr('Abrir el modelo')}</a></div>}</div>
      {!x.threats.length ? <section className="panel"><div className="empty">{tr('Sin modelo de amenazas escrito todavía.')}{s.architecture ? <> <a className="rowlink" href={pageOf(s.architecture)}>{tr('Escribirlo')}</a></> : null}</div></section> : (
        <section className="panel sec-block">
          <header><h3>{tr('Abiertas')}</h3><div className="meta faint">{tr('{n} de {all}', { n: x.open.length, all: x.threats.length })}</div></header>
          <div className="body">{x.open.length ? <ul className="sec-items">{x.open.map((t, i) => <li key={i} className={t.mitigation ? 't-warn' : 't-err'}><span className="sec-sev">{STRIDE_NAME[t.stride] ?? t.stride}</span><span className="grow" /><span className="faint">{t.mitigation ? tr('con mitigación escrita') : tr('sin mitigación')}</span><span className="sec-text"><Inline text={t.threat} /></span></li>)}</ul>
            : <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Las {n} amenazas del modelo están mitigadas o aceptadas.', { n: x.threats.length })}</p>}</div>
        </section>
      )}
      {x.suggested.length > 0 && <p className="faint">{plural(x.suggested.length, tr('amenaza sugerida por el mapa sin modelar'), tr('amenazas sugeridas por el mapa sin modelar'))}{s.architecture ? <> · <a className="rowlink" href={pageOf(s.architecture)}>{tr('verlas en la Arquitectura')}</a></> : null}</p>}
    </>
  );
}
