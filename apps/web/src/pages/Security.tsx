/**
 * «Seguridad»: what is unsafe, split by whose it is. Tus librerías: what the code brings from others (packages with
 * known advisories, OSV), fixed by moving to another version. Tu aplicativo: what was written here: secrets in the code,
 * what the running app showed when probed (DAST), endpoints without authentication and the design's threats, fixed by
 * changing the code or the design. On top, both in one line each, then each in its own block, service by service.
 */
import { Code2, KeyRound, Package, ShieldAlert, ShieldCheck, Workflow } from 'lucide-react';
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

export function Security({ g }: { g: Indexed | null }) {
  const sys = useApi<SystemHealth>('/api/system');
  const fl = useApi<Finding[]>('/api/findings');
  const s = sys.data, findings = (fl.data ?? []).filter((f) => !f.accepted);
  const nodes = Object.entries(s?.nodes ?? {});
  // tus librerías
  const libs = nodes.flatMap(([id, h]) => (h.libs ? [{ id, l: h.libs }] : []));
  const worst: Record<string, number> = {};
  for (const { l } of libs) for (const [k, n] of Object.entries(l.worst)) worst[k] = (worst[k] ?? 0) + (n ?? 0);
  const vulnerable = libs.reduce((n, x) => n + x.l.vulnerable, 0), checked = libs.reduce((n, x) => n + x.l.checked, 0), fixable = libs.reduce((n, x) => n + x.l.fixable, 0);
  const grave = (worst.MALICIOUS ?? 0) + (worst.CRITICAL ?? 0) + (worst.HIGH ?? 0);
  // tu aplicativo
  const secrets = findings.filter((f) => f.type === 'secret-in-code');
  const dast = findings.filter((f) => f.type.startsWith('dast-'));
  const auth = nodes.flatMap(([id, h]) => (h.auth && h.auth.code !== undefined && h.auth.endpoints - h.auth.code - h.auth.open > 0 ? [{ id, n: h.auth.endpoints - h.auth.code - h.auth.open, all: h.auth.endpoints }] : []));
  const threats = [...nodes, ...Object.entries(s?.pairs ?? {})].flatMap(([id, h]) => h.threats.map((t) => ({ id, ...t })));
  const open = threats.filter((t) => t.status === 'open');
  const appIssues = secrets.length + dast.length + auth.reduce((n, a) => n + a.n, 0) + open.length;

  if (sys.error) return <div className="page"><div className="notice" role="alert">{sys.error}</div></div>;
  return (
    <div className="page">
      <div className="head"><div><h1>{tr('Seguridad')}</h1><Lead short={tr('Lo que traes de fuera, y lo que escribiste tú')}>{tr('Una vulnerabilidad de una librería es de otros: se arregla subiendo a la versión que la corrige. Una del aplicativo es de tu código o de tu diseño: un secreto escrito en el código, una cabecera que falta en la app en marcha, un endpoint sin autenticación o una amenaza sin mitigar; se arregla cambiándolos.')}</Lead></div></div>
      {!s ? <Skeleton lines={8} /> : (
        <>
          <div className="fh-band sec-band">
            <a className={`fh-card sec-card${grave ? ' bad' : ''}`} href="#sec-libs">
              <span className="k"><Package aria-hidden="true" />{tr('Tus librerías')}<span className="sec-who">{tr('código de terceros')}</span></span>
              <span className="v"><b className="num">{vulnerable}</b><span className="faint">{tr('de {n} con vulnerabilidades', { n: checked })}</span></span>
              <span className="s">{libs.length ? <SeverityBar counts={worst} legend={false} /> : null}{libs.length ? `${grave ? plural(grave, tr('grave'), tr('graves')) : tr('ninguna grave')} · ${tr('{n} con arreglo', { n: fixable })}` : tr('sin revisar todavía')}</span>
            </a>
            <a className={`fh-card sec-card${secrets.length || open.some((t) => !t.mitigation) ? ' bad' : ''}`} href="#sec-app">
              <span className="k"><Code2 aria-hidden="true" />{tr('Tu aplicativo')}<span className="sec-who">{tr('tu código y tu diseño')}</span></span>
              <span className="v"><b className="num">{appIssues}</b><span className="faint">{appIssues === 1 ? tr('cosa por arreglar') : tr('cosas por arreglar')}</span></span>
              <span className="s">{[plural(secrets.length, tr('secreto'), tr('secretos')), plural(dast.length, tr('hallazgo en ejecución'), tr('hallazgos en ejecución')), plural(open.length, tr('amenaza abierta'), tr('amenazas abiertas'))].join(' · ')}</span>
            </a>
          </div>

          <section className="panel sec-block" id="sec-libs" aria-labelledby="sec-libs-h">
            <header><h3 id="sec-libs-h"><Package aria-hidden="true" />{tr('Tus librerías')}</h3><div className="meta faint">{tr('Se arreglan subiendo de versión · revisadas con OSV')}</div></header>
            {!libs.length ? <div className="empty">{tr('Ningún servicio con librerías revisadas todavía: «Revisar las librerías» en la ficha de un servicio las lee.')}</div> : (
              <ul className="sec-list">
                {libs.sort((a, b) => b.l.vulnerable - a.l.vulnerable).map(({ id, l }) => (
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

          <section className="panel sec-block" id="sec-app" aria-labelledby="sec-app-h">
            <header><h3 id="sec-app-h"><Code2 aria-hidden="true" />{tr('Tu aplicativo')}</h3><div className="meta faint">{tr('Se arregla en tu código o en tu diseño')}</div></header>
            <div className="sec-app">
              <section>
                <h4><KeyRound aria-hidden="true" />{tr('Secretos en el código')}<span className="num">{secrets.length}</span></h4>
                {secrets.length ? <ul className="sec-items">{secrets.map((f) => <li key={f.key} className="t-err"><span>{findingText(f)}</span></li>)}</ul> : <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Ninguna clave ni contraseña escrita en el código.')}</p>}
              </section>
              <section>
                <h4><ShieldAlert aria-hidden="true" />{tr('Probado contra la app en marcha')}<span className="num">{dast.length}</span></h4>
                {dast.length ? <ul className="sec-items">{dast.map((f) => <li key={f.key} className={f.severity === 'error' ? 't-err' : 't-warn'}><span className="sec-sev">{FINDING[f.type] ?? f.type}</span><span>{nameOf(g, f.subject)}</span><span className="grow" /><span className="faint">{findingText(f)}</span></li>)}</ul> : <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Los runs no vieron cabeceras que falten, cookies inseguras ni errores que enseñen el código.')}</p>}
              </section>
              <section>
                <h4><Workflow aria-hidden="true" />{tr('Endpoints sin autenticación')}<span className="num">{auth.reduce((n, a) => n + a.n, 0)}</span></h4>
                {auth.length ? <ul className="sec-items">{auth.map((a) => <li key={a.id} className="t-warn"><a className="rowlink" href={href('map', a.id)}>{nameOf(g, a.id)}</a><span className="faint">{tr('{n} de {all} endpoints sin autenticación en el código ni declarados públicos', { n: a.n, all: a.all })}</span></li>)}</ul> : <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Cada endpoint pide autenticación o está declarado público.')}</p>}
              </section>
              <section>
                <h4><ShieldAlert aria-hidden="true" />{tr('Amenazas del diseño')}<span className="num">{open.length}</span></h4>
                {!threats.length ? <p className="faint">{tr('Sin modelo de amenazas escrito todavía.')}{s.architecture ? <> <a className="rowlink" href={pageOf(s.architecture)}>{tr('Escribirlo')}</a></> : null}</p>
                  : open.length ? <ul className="sec-items">{open.map((t, i) => <li key={i} className={t.mitigation ? 't-warn' : 't-err'}><span className="sec-sev">{STRIDE_NAME[t.stride] ?? t.stride}</span><span className="sec-text"><Inline text={t.threat} /></span><span className="grow" /><span className="faint">{t.mitigation ? tr('con mitigación escrita') : tr('sin mitigación')}</span></li>)}</ul>
                  : <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Las {n} amenazas del modelo están mitigadas o aceptadas.', { n: threats.length })}</p>}
              </section>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
