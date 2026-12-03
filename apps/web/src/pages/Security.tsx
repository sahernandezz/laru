/**
 * «Seguridad», an area of its own (docs/seguridad-plan.md): its menu on the left, each part on the right. Resumen says
 * what is unsafe split by whose it is: tus librerías (what the code brings from others, fixed by moving to another
 * version) and tu aplicativo (what was written here, fixed by changing the code or the design). Then each part on its
 * own page: the libraries service by service, what the code and the running app showed, and the design's threats.
 */
import { Check, Code2, FileWarning, KeyRound, Minus, Package, Play, Plus, ShieldCheck, Workflow } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { api, useApi, type Finding, type Indexed, type SecurityContext, type SystemHealth } from '../api.ts';
import { SeverityBar, type Tone } from '../components/Live.tsx';
import { ActionButton, Lead, Skeleton } from '../components/ui.tsx';
import { askFirst } from '../lib/ask.ts';
import { ago, ASVS_CHAPTER, asvsText, FINDING, findingText, iacText, plural, supplyText, ZONE } from '../lib/es.ts';
import { href, pageOf } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';
import { Inline } from '../lib/md.tsx';
import { STRIDE_NAME } from './Docs.tsx';
import { FeatureList } from '../components/FeatureList.tsx';
import { SEC_FEATURE_GROUP, SEC_FEATURES, SEC_PARTS } from '../lib/securityParts.ts';
import { SectionMap } from '../components/SectionMap.tsx';

const nameOf = (g: Indexed | null, id: string) => g?.nodes.get(id)?.name ?? id.replace(/^\w+:/, '');
const SEV_TONE: Record<string, Tone> = { MALICIOUS: 'err', CRITICAL: 'err', HIGH: 'err', MEDIUM: 'warn', LOW: 'idle', UNKNOWN: 'idle' };
const SEV_WORD: Record<string, string> = { MALICIOUS: tr('maliciosa'), CRITICAL: tr('crítica'), HIGH: tr('alta'), MEDIUM: tr('media'), LOW: tr('baja'), UNKNOWN: tr('sin grado') };

/** What the security area reads once and every part shares. */
function useSecurity() {
  const sys = useApi<SystemHealth>('/api/system');
  const fl = useApi<Finding[]>('/api/findings');
  const ctx = useApi<SecurityContext>('/api/security');
  const s = sys.data, findings = (fl.data ?? []).filter((f) => !f.accepted);
  const nodes = Object.entries(s?.nodes ?? {});
  const libs = nodes.flatMap(([id, h]) => (h.libs ? [{ id, l: h.libs }] : []));
  const worst: Record<string, number> = {};
  for (const { l } of libs) for (const [k, n] of Object.entries(l.worst)) worst[k] = (worst[k] ?? 0) + (n ?? 0);
  const secrets = findings.filter((f) => f.type === 'secret-in-code');
  // what the runs showed: passive DAST and the canaries
  const dast = findings.filter((f) => f.type.startsWith('dast-') || f.type === 'canary-leak' || f.type === 'injection' || f.type === 'session-weak' || f.type === 'fuzz' || f.type === 'zap' || f.type === 'excess-data-exposure' || f.type === 'secret-stored-plain');
  const auth = nodes.flatMap(([id, h]) => (h.auth && h.auth.code !== undefined && h.auth.endpoints - h.auth.code - h.auth.open > 0 ? [{ id, n: h.auth.endpoints - h.auth.code - h.auth.open, all: h.auth.endpoints }] : []));
  const threats = [...nodes, ...Object.entries(s?.pairs ?? {})].flatMap(([id, h]) => h.threats.map((t) => ({ id, ...t })));
  const suggested = [...nodes, ...Object.entries(s?.pairs ?? {})].flatMap(([id, h]) => h.suggested.map((t) => ({ id, ...t })));
  return {
    s, ctx: ctx.data, error: sys.error, libs, worst, secrets, dast, auth, threats, suggested, open: threats.filter((t) => t.status === 'open'),
    vulnerable: libs.reduce((n, x) => n + x.l.vulnerable, 0), checked: libs.reduce((n, x) => n + x.l.checked, 0), fixable: libs.reduce((n, x) => n + x.l.fixable, 0),
    grave: (worst.MALICIOUS ?? 0) + (worst.CRITICAL ?? 0) + (worst.HIGH ?? 0),
  };
}
type Sec = ReturnType<typeof useSecurity>;

/** What each part of the menu counts. */
const COUNT: Partial<Record<string, (x: Sec) => number>> = {
  replay: (x) => (x.ctx?.replays ?? []).filter((r) => !r.flow || r.last === 'failed').length,
  accepted: (x) => (x.ctx?.accepted ?? []).filter((r) => r.state === 'expired' || r.state === 'incomplete').length,
  asvs: (x) => (x.ctx?.asvs?.requirements ?? []).filter((r) => r.state === 'failing' || r.state === 'expired').length,
  libs: (x) => x.vulnerable,
  infra: (x) => (x.ctx?.infra?.issues ?? []).filter((i) => i.severity === 'CRITICAL' || i.severity === 'HIGH').length,
  code: (x) => x.secrets.length + x.dast.length + x.auth.reduce((k, a) => k + a.n, 0),
  threats: (x) => x.open.length + (x.ctx ? x.ctx.threats.rows.filter((r) => r.proven === 'failing' || r.chaos?.outcome === 'broke').length + x.ctx.decisions.filter((d) => !d.checked).length + x.ctx.abuse.cases.filter((a) => a.last === 'failed').length : 0),
  data: (x) => (x.ctx ? x.ctx.data.columns.filter((c) => c.class === 'secret' || c.class === 'financial' || c.class === 'personal').length + x.ctx.data.exposure.length + (x.ctx.data.hashes?.columns ?? []).filter((c) => c.plain || c.fast).length : 0),
  zones: (x) => (x.ctx ? x.ctx.findings.filter((f) => f.type.startsWith('zone-')).length : 0),
  authz: (x) => (x.ctx ? x.ctx.authz.undeclared + x.ctx.authz.mismatched + (x.ctx.authz.tested?.calls ?? []).filter((c) => c.expected === false && c.got === 'allowed').length : 0),
};
const PARTS = SEC_PARTS.map((p) => ({ ...p, n: COUNT[p.key] }));

export function Security({ g, parts }: { g: Indexed | null; parts: string[] }) {
  const x = useSecurity();
  const at = PARTS.find((p) => p.key === parts[0])?.key ?? 'summary';
  const part = (): ReactNode => {
    if (!x.s) return <Skeleton lines={8} />;
    if (at === 'libs') return <Libraries g={g} x={x} />;
    if (at === 'code') return <CodeAndRun g={g} x={x} />;
    if (at === 'infra') return <Infra c={x.ctx} />;
    if (at === 'asvs') return <Asvs x={x} />;
    if (at === 'accepted') return <Accepted x={x} />;
    if (at === 'threats') return <Threats x={x} />;
    if (at === 'replay') return <Replays x={x} />;
    if (at === 'authz') return <Authz x={x} />;
    if (at === 'zones') return <Zones g={g} x={x} />;
    if (at === 'data') return <Data g={g} x={x} />;
    return <Summary g={g} x={x} />;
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
function Summary({ g, x }: { g: Indexed | null; x: Sec }) {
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
      {g && x.s && <SectionMap g={g} sys={x.s} capa="seguridad" title={tr('El diagrama de seguridad')} />}
      {x.ctx && <FeatureList fs={x.ctx.features} words={SEC_FEATURES} groups={SEC_FEATURE_GROUP} screen="security" title={tr('Qué tiene Laru y cómo está')} />}
    </>
  );
}

/** Librerías: service by service, its most serious, whether it is its own or brought by another, and the version that fixes it. */
function Libraries({ g, x }: { g: Indexed | null; x: Sec }) {
  return (
    <>
      <div className="head"><div><h1>{tr('Librerías')}</h1><Lead short={tr('Se arreglan subiendo de versión · revisadas con OSV')}>{tr('Las vulnerabilidades conocidas de las librerías que usa cada servicio, en la versión exacta que resolvió su lockfile, incluidas las que traen otras. La base de datos de OSV se descarga a esta máquina: no sale ni el nombre de una librería.')}</Lead></div></div>
      {x.ctx && x.ctx.libReach.length > 0 && <ByReach g={g} r={x.ctx.libReach} />}
      {x.ctx && <Supply g={g} r={x.ctx.supply} />}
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

const SUPPLY_KIND: Record<string, string> = { license: tr('Licencia'), lock: tr('Lockfile'), 'no-lock': tr('Sin lockfile'), typosquat: tr('Nombre sospechoso') };
/**
 * Cadena de suministro: the licences of what the services run, against the workspace's policy; lockfiles that do not
 * check what they download; names one letter from a well-known package. All read on this machine.
 */
function Supply({ g, r }: { g: Indexed | null; r?: NonNullable<Sec['ctx']>['supply'] }) {
  const top = r ? Object.entries(r.byLicense).sort((a, b) => b[1] - a[1]).slice(0, 8) : [];
  return (
    <section className="panel sec-block">
      <header><h3>{tr('Cadena de suministro')}</h3><div className="meta faint">{r ? tr('{known} de {all} librerías con licencia conocida en esta máquina, {ago}', { known: r.licensed, all: r.packages, ago: ago(r.at) }) : tr('sin revisar: laru security supply')}</div></header>
      <div className="body">
        {!r ? <p className="faint">{tr('Lee la licencia de cada librería en esta máquina (node_modules, package-lock, el repositorio local de Maven) y la compara con la política de laru.yaml; revisa que los lockfiles comprueben lo que descargan y busca nombres a una letra de un paquete conocido. No pregunta nada a ningún registro.')}</p> : <>
          <div className="cls-cols">{top.map(([l, n]) => <span key={l} className="cls-chip"><code>{l}</code>{n}</span>)}</div>
          <p className="faint" style={{ margin: '8px 0 0' }}>{r.policy.default ? tr('Política por defecto: rechaza {deny}. Escribe la tuya en laru.yaml (policies.licencias: prohibidas, permitidas).', { deny: r.policy.deny.join(', ') }) : tr('Política de laru.yaml: rechaza {deny}{allow}.', { deny: r.policy.deny.join(', ') || '—', allow: r.policy.allow ? ` · ${tr('solo permite {a}', { a: r.policy.allow.join(', ') })}` : '' })}</p>
          {r.issues.some((i) => i.severity !== 'info') ? <ul className="sec-items" style={{ marginTop: 10 }}>{r.issues.filter((i) => i.severity !== 'info').map((i, n) => (
            <li key={n} className={i.severity === 'error' ? 't-err' : 't-warn'}><span className="sec-sev">{SUPPLY_KIND[i.kind]}</span><span className="faint">{nameOf(g, i.service)}</span><span className="sec-text">{supplyText(i.message)}</span></li>
          ))}</ul> : <p className="sec-ok" style={{ marginTop: 10 }}><ShieldCheck aria-hidden="true" />{tr('Ninguna licencia rechazada, ningún lockfile sin hashes, ningún nombre a una letra de un paquete conocido.')}</p>}
          {r.issues.filter((i) => i.severity === 'info').map((i, n) => <p key={n} className="faint" style={{ margin: '8px 0 0' }}>{nameOf(g, i.service)}: {supplyText(i.message)}</p>)}
        </>}
      </div>
    </section>
  );
}

const REACH: Record<string, { word: string; tone: string }> = {
  used: { word: tr('se usa'), tone: 't-err' }, imported: { word: tr('importada'), tone: 't-warn' }, loaded: { word: tr('cargada'), tone: 't-warn' }, tests: { word: tr('pruebas y herramientas'), tone: 't-idle' }, idle: { word: tr('sin uso visto'), tone: 't-idle' },
};
/**
 * Por alcance: each vulnerable library by whether its service's code imports it and whether its service ran in the
 * flows' last runs; the used ones first, which are the ones to raise first.
 */
function ByReach({ g, r }: { g: Indexed | null; r: NonNullable<Sec['ctx']>['libReach'] }) {
  const [all, setAll] = useState(false);
  const n = (k: string) => r.filter((l) => l.reach === k).length, shown = all ? r : r.slice(0, 12);
  return (
    <section className="panel sec-block">
      <header><h3>{tr('Por alcance')}</h3><div className="meta faint">{tr('{used} se usan · {imported} solo importadas · {loaded} las carga un framework · {tests} solo de pruebas o herramientas · {idle} sin uso visto', { used: n('used'), imported: n('imported'), loaded: n('loaded'), tests: n('tests'), idle: n('idle') })}</div></header>
      <div className="body"><ul className="sec-items">{shown.map((l) => (
        <li key={`${l.service}|${l.name}|${l.version}`} className={REACH[l.reach].tone}>
          <span className="sec-sev">{REACH[l.reach].word}</span><code>{l.name}</code><span className="faint mono">{l.version}</span><span className="faint">{SEV_WORD[l.severity] ?? l.severity}</span><span className="grow" /><span className="faint">{nameOf(g, l.service)}</span>
          <span className="sec-text faint">{l.reach === 'tests' ? tr('Solo la usan las pruebas o la compilación (dependencia de desarrollo, configuración de una herramienta): no está en lo que corre.') : l.importers ? tr('La importan {n} ficheros de su código, el primero {file}.', { n: l.importers, file: `${l.imports[0].file}:${l.imports[0].line}` }) : l.direct ? tr('Es directa, pero su código no la importa.') : tr('La trae {via}; su código no la importa.', { via: l.via?.[0] ?? tr('otra') })}{' '}{l.flows.length ? tr('Su servicio corrió en {f}.', { f: l.flows.slice(0, 3).join(', ') + (l.flows.length > 3 ? '…' : '') }) : tr('Ningún flujo corrió su servicio.')}{l.fixed ? ` ${tr('Arreglada en {v}.', { v: l.fixed })}` : ''}</span>
        </li>
      ))}</ul>
      {r.length > 12 && <button type="button" className="btn sm" style={{ marginTop: 10 }} onClick={() => setAll(!all)}>{all ? tr('Ver menos') : tr('Ver las {n}', { n: r.length })}</button>}</div>
    </section>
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
          {x.dast.length ? <ul className="sec-items">{x.dast.map((f) => <li key={f.key} className={f.severity === 'error' ? 't-err' : 't-warn'}><span className="sec-sev">{FINDING[f.type] ?? f.type}</span><span>{nameOf(g, f.subject)}</span><span className="sec-text faint">{findingText(f)}</span></li>)}</ul> : <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Los runs no vieron cabeceras que falten, cookies inseguras, errores que enseñen el código ni datos sensibles donde no deben estar.')}</p>}
        </section>
        <section>
          <h4><Workflow aria-hidden="true" />{tr('Endpoints sin autenticación')}<span className="num">{x.auth.reduce((n, a) => n + a.n, 0)}</span></h4>
          {x.auth.length ? <ul className="sec-items">{x.auth.map((a) => <li key={a.id} className="t-warn"><a className="rowlink" href={href('map', a.id)}>{nameOf(g, a.id)}</a><span className="faint">{tr('{n} de {all} endpoints sin autenticación en el código ni declarados públicos', { n: a.n, all: a.all })}</span></li>)}</ul> : <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Cada endpoint pide autenticación o está declarado público.')}</p>}
        </section>
      </div>
      {x.ctx && <Injection i={x.ctx.injection} />}
      {x.ctx && <Sessions r={x.ctx.sessions} />}
      {x.ctx && <Fuzz r={x.ctx.fuzz} />}
      {x.ctx && <Zap r={x.ctx.zap} />}
    </>
  );
}

const CHECK: Record<string, string> = {
  'alg-none': tr('Token con alg «none»'), 'bad-signature': tr('Token con otra firma'), 'key-in-code': tr('Clave de firma en el código'), expired: tr('Token caducado'),
  logout: tr('Token tras cerrar sesión'), 'brute-login': tr('Contraseñas a ciegas'), 'brute-code': tr('Códigos a ciegas'),
};
const RESULT: Record<string, string> = { weak: tr('débil'), ok: tr('resiste'), skipped: tr('sin probar') };
/** What each check tries, in a sentence. */
const TRIED: Record<string, string> = {
  'alg-none': tr('Un token con alg «none» y sin firma.'), 'bad-signature': tr('Un token firmado con otra clave.'), 'key-in-code': tr('Si la clave que firma los tokens está entre los secretos escritos en el código.'),
  expired: tr('Un token que caducó hace una hora, firmado con su clave.'), logout: tr('El mismo token después de cerrar sesión en el servidor.'),
  'brute-login': tr('Doce contraseñas erróneas seguidas contra el inicio de sesión.'), 'brute-code': tr('Doce códigos erróneos seguidos contra un código de recuperación o de un solo uso.'),
};
/** Why a check could not be tried, as core says it. */
const SKIP: Record<string, string> = {
  'no identity could sign in': tr('ninguna identidad pudo iniciar sesión'), 'no request of the flows answers otherwise without its session': tr('ninguna petición de los flujos responde distinto sin su sesión'),
  'the session is not a JWT': tr('la sesión no es un JWT'), 'needs the signing key to make an expired token': tr('hace falta la clave de firma para hacer un token caducado'),
  'no flow signs out against the server: a token lives until it expires': tr('ningún flujo cierra sesión en el servidor: un token vale hasta que caduca'),
  'no flow signs in with an email and a password': tr('ningún flujo inicia sesión con correo y contraseña'), 'no identity to try': tr('no hay identidad con la que probar'),
  'no flow sends a recovery or one-time code': tr('ningún flujo envía un código de recuperación o de un solo uso'),
};
/** Sesiones y tokens: what an attacker tries with a session, check by check, as the newest tests saw it. */
function Sessions({ r }: { r?: SecurityContext['sessions'] }) {
  return (
    <section className="panel sec-block" style={{ marginTop: 16 }}>
      <header><h3>{tr('Sesiones y tokens')}</h3><div className="meta faint">{r ? tr('probadas en {env}, {ago}', { env: r.env, ago: ago(r.at) }) : tr('sin probar: laru security session f-…')}</div></header>
      <div className="body">
        {!r ? <p className="faint">{tr('Prueba tokens falsificados, caducados o tras cerrar sesión, si la clave que los firma está en el código, y si se pueden adivinar contraseñas y códigos.')}</p>
          : <ul className="sec-items">{r.results.map((x) => (
            <li key={x.check} className={x.result === 'weak' ? 't-err' : x.result === 'ok' ? 't-ok' : 't-idle'}>
              <span>{CHECK[x.check] ?? x.check}</span><span className="grow" /><span className="faint">{RESULT[x.result]}</span>
              <span className="sec-text faint">{TRIED[x.check]}{x.check === 'key-in-code' && x.result === 'weak' ? ` ${tr('Está en {where}.', { where: /written in (\S+?):?(?: |$)/.exec(x.detail)?.[1] ?? '' })}` : ''}{x.result === 'skipped' ? ` ${tr('No se pudo probar: {why}.', { why: SKIP[x.detail] ?? x.detail })}` : ''}</span>
            </li>
          ))}</ul>}
      </div>
    </section>
  );
}

/** What fuzzing sent, as core words it. */
const FUZZ_WHAT: Record<string, string> = {
  'a number where it takes text': tr('un número donde va texto'), null: tr('null'), 'a text of 10 000 characters': tr('un texto de 10 000 caracteres'), 'quotes, brackets and a NUL byte': tr('comillas, corchetes y un byte NUL'),
  'a text where it takes a number': tr('texto donde va un número'), 'a number past 64 bits': tr('un número de más de 64 bits'), 'a negative number': tr('un número negativo'),
  'a text where it takes true or false': tr('texto donde va verdadero o falso'), 'a field it does not declare': tr('un campo que no declara'),
};
const FUZZ_KIND: Record<string, string> = { 'server-error': tr('error del servidor'), internals: tr('enseña sus tripas'), slips: tr('lo da por bueno') };
/** Entradas inválidas: each input the app did not hold when fuzzing, with what came back. */
function Fuzz({ r }: { r?: SecurityContext['fuzz'] }) {
  return (
    <section className="panel sec-block" style={{ marginTop: 16 }}>
      <header><h3>{tr('Entradas inválidas')}</h3><div className="meta faint">{r ? tr('{ops} operaciones y {n} peticiones en {env}, {ago}', { ops: r.ops, n: r.sent, env: r.env, ago: ago(r.at) }) : tr('sin probar: laru security fuzz f-…')}</div></header>
      <div className="body">
        {!r ? <p className="faint">{tr('Envía cada operación de los contratos cambiando una entrada cada vez: el tipo equivocado, null, un texto enorme, un número extremo o un campo de más.')}</p>
          : !r.hits.length ? <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Ninguna entrada inválida dio un error del servidor, enseñó sus tripas o se dio por buena.')}</p>
          : <ul className="sec-items">{r.hits.map((h) => (
            <li key={`${h.op}|${h.field}|${h.kind}`} className={h.kind === 'slips' ? 't-warn' : 't-err'}>
              <span className="sec-sev">{FUZZ_KIND[h.kind]}</span><code>{h.field}</code><span className="faint">{h.op}</span><span className="grow" /><span className="faint num">{h.status}</span>
              <span className="sec-text faint">{tr('Con {what}.', { what: FUZZ_WHAT[h.what] ?? h.what })} <code>{h.evidence.slice(0, 160)}</code></span>
            </li>
          ))}</ul>}
      </div>
    </section>
  );
}

const RISK: Record<string, string> = { High: tr('alto'), Medium: tr('medio'), Low: tr('bajo'), Informational: tr('informativo') };
/** DAST activo con ZAP: its alerts, the gravest first, each where it saw it and what it sent. */
function Zap({ r }: { r?: SecurityContext['zap'] }) {
  const code = r?.error && /\(exit (\d+)\)/.exec(r.error)?.[1];
  return (
    <section className="panel sec-block" style={{ marginTop: 16 }}>
      <header><h3>{tr('DAST activo con ZAP')}</h3><div className="meta faint">{r ? tr('{ops} operaciones en {env}, {who}, {ago}', { ops: r.ops, env: r.env, who: r.as ? tr('con la sesión de {as}', { as: r.as }) : tr('sin sesión'), ago: ago(r.at) }) : tr('sin probar: laru security zap f-…')}</div></header>
      <div className="body">
        {!r ? <p className="faint">{tr('OWASP ZAP, en un contenedor fijado en la red del entorno, envía cada operación de los contratos, lee sus respuestas y ataca cada entrada: inyecciones, recorrido de rutas, ejecución de órdenes…')}</p>
          : r.error ? <p className="t-err">{code ? tr('ZAP no devolvió su informe (salida {code}).', { code }) : r.error}</p>
          : !r.alerts.length ? <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('ZAP no levantó ninguna alerta.')}</p>
          : <ul className="sec-items">{r.alerts.map((a) => (
            <li key={a.ref} className={a.risk === 'High' ? 't-err' : a.risk === 'Medium' ? 't-warn' : undefined}>
              <span className="sec-sev">{RISK[a.risk] ?? a.risk}</span><span>{a.name}</span>{a.cwe && <span className="faint">{`CWE-${a.cwe}`}</span>}{a.confidence === 'Low' && <span className="faint" title={tr('ZAP no está seguro: no cuenta como hallazgo')}>{tr('confianza baja')}</span>}<span className="grow" /><span className="faint num">{a.count}×</span>
              {a.at[0] && <span className="sec-text faint">{a.at[0].op ?? `${a.at[0].method} ${a.at[0].path}`}{a.at[0].param && <> · <code>{a.at[0].param}</code></>}{a.at[0].attack && <> · <code>{a.at[0].attack}</code></>}</span>}
            </li>
          ))}</ul>}
      </div>
    </section>
  );
}

const SINK: Record<string, string> = { sql: tr('una consulta SQL'), url: tr('una URL saliente'), reflected: tr('la respuesta') };
/**
 * Inyección: the parameters the traces show reaching a query, an outgoing URL or the answer, the only ones tried with
 * injection payloads, and what the newest tests got for each.
 */
function Injection({ i }: { i: SecurityContext['injection'] }) {
  const t = i.tested, of = (r: { op: string; field: string }) => (t?.tries ?? []).filter((x) => x.op === r.op && x.field === r.field);
  const skipped = (r: { op: string; field: string }) => t?.skipped.find((x) => x.op === r.op && x.field === r.field);
  return (
    <section className="panel sec-block" style={{ marginTop: 16 }}>
      <header><h3>{tr('Inyección')}</h3><div className="meta faint">{t ? tr('probada en {env}, {ago}', { env: t.env, ago: ago(t.at) }) : tr('sin probar: laru security inject f-…')}</div></header>
      <div className="body">
        {!i.reach.length ? <p className="faint">{tr('Los últimos runs no muestran ningún parámetro que llegue a una consulta, a una URL saliente o a la respuesta.')}</p> : <>
          <p className="faint" style={{ margin: '0 0 10px' }}>{tr('Solo se prueban los parámetros que, según las trazas, llegan a una consulta, a una URL saliente o vuelven en la respuesta: {n}.', { n: i.reach.length })}</p>
          <ul className="sec-items">{i.reach.map((r) => {
            const tries = of(r), hit = tries.find((x) => x.hit), skip = skipped(r);
            return (
              <li key={`${r.op}|${r.field}`} className={hit ? 't-err' : tries.length ? 't-ok' : 't-idle'}>
                <code>{r.field}</code><span className="faint">{r.op}</span><span className="grow" />
                <span className="faint">{hit ? tr('tomó la carga como código') : tries.length ? tr('probado: la trata como dato') : skip ? tr('sin probar: {why}', { why: skip.why }) : tr('sin probar')}</span>
                <span className="sec-text faint">{tr('Llega a {sinks}.', { sinks: r.sinks.map((s) => SINK[s.kind]).join(', ') })}{hit ? ` ${tr('Con «{p}»: {e}', { p: hit.payload, e: hit.evidence ?? '' })}` : ''}</span>
              </li>
            );
          })}</ul>
        </>}
      </div>
    </section>
  );
}

/** How each piece of a threat's evidence stands, in words. */
const PROOF_WHY: Record<string, string> = {
  'flow-passed': tr('el flujo pasa'), 'flow-failed': tr('el flujo falla'), 'flow-not-run': tr('el flujo no se ha ejecutado'),
  'conv-kept': tr('la convención se cumple'), 'conv-broken': tr('la convención se incumple'), 'conv-unchecked': tr('la convención no se pudo comprobar'),
  'finding-open': tr('hay uno abierto'), 'finding-none': tr('ninguno abierto'), 'unknown-ref': tr('no es un flujo, una convención ni un tipo de hallazgo'),
  'chaos-held': tr('los flujos pasan con la pieza caída'), 'chaos-broke': tr('con la pieza caída fallan flujos'), 'chaos-not-run': tr('sin probar el caos'),
};
const PROOF_TONE: Record<string, string> = { ok: 't-ok', failing: 't-err', unknown: 't-idle' };
const refHref = (ref: string) => (/^(flow|conv):/.test(ref) ? pageOf(ref) : undefined);

/**
 * Amenazas: the Architecture's threat model (STRIDE). The open ones; the mitigated ones by their evidence (an abuse
 * flow that must fail the attack, a convention the code keeps, a finding type that must not be open): proven, failing
 * (it counts as open again) or only said; and the decisions about security with whether a convention with a rule keeps them.
 */
function Threats({ x }: { x: Sec }) {
  const s = x.s!, c = x.ctx;
  if (!c) return <Skeleton lines={8} />;
  const rows = c.threats.rows, mit = rows.filter((r) => r.status === 'mitigated');
  const failing = mit.filter((r) => r.proven === 'failing'), proven = mit.filter((r) => r.proven === 'proven'), said = mit.filter((r) => r.proven === 'unproven');
  const unkept = c.decisions.filter((d) => !d.checked);
  const model = s.architecture;
  return (
    <>
      <div className="head"><div><h1>{tr('Amenazas')}</h1><Lead short={tr('Se arregla en tu diseño')}>{tr('El modelo de amenazas de la Arquitectura (STRIDE). Una amenaza mitigada cuenta solo con evidencia: un flujo de abuso que la app rechaza, una convención que el código cumple, un tipo de hallazgo que no está abierto o, en una denegación de servicio, sus flujos pasando con la pieza caída (su columna «Evidencia»). Si la evidencia falla, vuelve a contar como abierta.')}</Lead></div>
        {model && <div className="actions"><a className="btn" href={pageOf(model)}>{tr('Abrir el modelo')}</a></div>}</div>
      {!rows.length ? <section className="panel"><div className="empty">{tr('Sin modelo de amenazas escrito todavía.')}{model ? <> <a className="rowlink" href={pageOf(model)}>{tr('Escribirlo')}</a></> : null}</div></section> : <>
        <div className="fh-band sec-band">
          <div className={`fh-card sec-card${x.open.length ? ' warn' : ''}`}><span className="k">{tr('Abiertas')}</span><span className="v"><b className="num">{x.open.length}</b><span className="faint">{tr('de {n}', { n: rows.length })}</span></span><span className="s">{x.open.length ? tr('sin mitigar todavía') : tr('ninguna sin mitigar')}</span></div>
          <div className={`fh-card sec-card${failing.length ? ' bad' : ''}`}><span className="k">{tr('Mitigadas, con evidencia')}</span><span className="v"><b className="num">{proven.length}</b><span className="faint">{tr('de {n} mitigadas', { n: mit.length })}</span></span><span className="s">{failing.length ? tr('{n} con la evidencia en rojo', { n: failing.length }) : said.length ? tr('{n} solo dichas, sin evidencia', { n: said.length }) : mit.length ? tr('todas probadas') : tr('ninguna mitigada')}</span></div>
          <div className={`fh-card sec-card${unkept.length ? ' warn' : ''}`}><span className="k">{tr('Decisiones de seguridad')}</span><span className="v"><b className="num">{c.decisions.length - unkept.length}</b><span className="faint">{tr('de {n} con regla', { n: c.decisions.length })}</span></span><span className="s">{unkept.length ? tr('{n} solo se cumplen de memoria', { n: unkept.length }) : c.decisions.length ? tr('una convención comprueba cada una') : tr('ninguna escrita')}</span></div>
        </div>
        {[
          { key: 'failing', title: tr('Su evidencia falla'), list: failing, tone: 't-err' },
          { key: 'open', title: tr('Abiertas'), list: rows.filter((r) => r.status === 'open'), tone: 't-warn' },
          { key: 'said', title: tr('Mitigadas sin evidencia'), list: said, tone: 't-warn' },
          { key: 'proven', title: tr('Mitigadas con evidencia'), list: proven, tone: 't-ok' },
        ].filter((g) => g.list.length).map((g) => (
          <section key={g.key} className="panel sec-block">
            <header><h3>{g.title}</h3><div className="meta faint">{g.list.length}</div></header>
            <div className="body"><ul className="sec-items">{g.list.map((t) => (
              <li key={`${t.architecture}${t.index}`} className={g.tone}>
                <span className="sec-sev">{STRIDE_NAME[t.stride] ?? t.stride}</span><code>{t.element}</code><span className="grow" />
                <a className="rowlink faint" href={pageOf(t.architecture)}>{t.status === 'open' ? (t.mitigation ? tr('con mitigación escrita') : tr('sin mitigación')) : tr('ver en el modelo')}</a>
                <span className="sec-text"><Inline text={t.threat} />{t.mitigation && <span className="faint"> — <Inline text={t.mitigation} /></span>}</span>
                {t.status === 'mitigated' && (t.proof.length ? <span className="sec-proof">{t.proof.map((p) => { const to = refHref(p.ref), label = FINDING[p.ref] ?? p.ref; return <span key={p.ref} className={PROOF_TONE[p.state]}>{to ? <a className="rowlink" href={to}>{label}</a> : label}<span className="faint">{PROOF_WHY[p.why]}</span></span>; })}</span>
                  : <span className="sec-proof"><span className="t-idle faint">{tr('Escribe en su «Evidencia» un flujo de abuso, una convención o un tipo de hallazgo que la pruebe.')}</span></span>)}
              </li>
            ))}</ul></div>
          </section>
        ))}
      </>}
      {c.decisions.length > 0 && (
        <section className="panel sec-block">
          <header><h3>{tr('Decisiones de seguridad')}</h3><div className="meta faint">{tr('una convención con regla las mantiene')}</div></header>
          <div className="body"><ul className="sec-items">{c.decisions.map((d) => (
            <li key={d.id} className={d.checked ? 't-ok' : 't-warn'}>
              <a className="rowlink" href={pageOf(d.id)}>{d.title}</a><span className="grow" />
              {d.checked ? <span className="faint">{tr('la cumple {c}', { c: d.conventions.join(', ') })}</span>
                : <><span className="faint">{d.conventions.length ? tr('la nombra {c}, sin regla', { c: d.conventions.join(', ') }) : tr('ninguna convención la mantiene')}</span><a className="btn sm" href={href('docs', 'new', 'convention', d.parent ?? '-')}>{tr('Escribir la convención')}</a></>}
            </li>
          ))}</ul></div>
        </section>
      )}
      <Chaos rows={rows.filter((r) => r.stride === 'denial-of-service')} />
      {(c.abuse.cases.length > 0 || c.abuse.uncovered.length > 0) && <p className="faint">{tr('Los casos de abuso que prueban estas amenazas, y los que faltan, están en «Reproducir».')} <a className="rowlink" href={href('security', 'replay')}>{tr('Ir a Reproducir')}</a></p>}
      {x.suggested.length > 0 && <p className="faint">{plural(x.suggested.length, tr('amenaza sugerida por el mapa sin modelar'), tr('amenazas sugeridas por el mapa sin modelar'))}{model ? <> · <a className="rowlink" href={pageOf(model)}>{tr('verlas en la Arquitectura')}</a></> : null}</p>}
    </>
  );
}

const SOURCE: Record<string, string> = { authz: tr('Autorización'), injection: tr('Inyección'), fuzz: tr('Fuzzing'), zap: tr('ZAP'), session: tr('Sesiones y tokens'), redteam: tr('Equipo rojo'), threat: tr('Amenazas sin caso de abuso') };
const SINK_HIT: Record<string, string> = { sql: tr('inyección SQL'), url: tr('llama a la dirección que se le manda (SSRF)'), reflected: tr('una plantilla evalúa lo que se le manda') };
const BROKE: Record<string, string> = { 'server-error': tr('falla en el servidor'), internals: tr('muestra su interior'), slips: tr('acepta un dato que no debe') };
const SESSION: Record<string, string> = { 'alg-none': tr('acepta un token con alg «none» y sin firma'), 'bad-signature': tr('acepta un token firmado con otra clave'), 'key-in-code': tr('la clave que firma los tokens está escrita en el código'), expired: tr('acepta un token caducado'), logout: tr('el token sigue valiendo después de cerrar sesión'), 'brute-login': tr('deja probar contraseñas sin límite'), 'brute-code': tr('deja probar códigos sin límite') };
type ReplayRow = SecurityContext['replays'][number];
/** What a vulnerability is, in the words of the screen. */
function replayText(r: ReplayRow): ReactNode {
  if (r.source === 'authz') return tr('{op} deja entrar a {who} y su «Auth» no lo permite', { op: r.op ?? '', who: r.who === 'anon' ? tr('quien no tiene sesión') : r.who ?? '' });
  if (r.source === 'injection') return `${r.op} · ${r.field}: ${SINK_HIT[r.kind ?? ''] ?? r.kind}`;
  if (r.source === 'fuzz') return tr('{op} · {field} con {what}: {broke}', { op: r.op ?? '', field: r.field ?? '', what: FUZZ_WHAT[r.detail ?? ''] ?? r.detail ?? '', broke: BROKE[r.kind ?? ''] ?? r.kind ?? '' });
  if (r.source === 'zap') return tr('{name} en {op}', { name: r.name ?? '', op: `${r.op}${r.field ? ` · ${r.field}` : ''}` });
  if (r.source === 'session') return SESSION[r.kind ?? ''] ?? r.kind;
  if (r.source === 'threat' && r.threat) return <><b>{STRIDE_NAME[r.threat.stride] ?? r.threat.stride}</b> · <code>{r.threat.element}</code> · <Inline text={r.threat.text} /></>;
  return r.detail;
}
/** How a vulnerability's abuse case stands: none yet, not run, the app still falls for it, or the app refuses it. */
function replayState(r: ReplayRow): { tone: string; word: string } {
  if (!r.flow) return { tone: 't-warn', word: tr('sin flujo') };
  if (r.last === 'passed') return { tone: 't-ok', word: tr('la app lo rechaza') };
  if (r.last === 'failed') return { tone: 't-err', word: r.attack.requests.length ? tr('se reproduce') : tr('falla: por escribir o se reproduce') };
  return { tone: 't-warn', word: tr('sin ejecutar') };
}
const runFlows = (flows: string[]) => askFirst((confirm) => api<{ id: string }>('/api/runs/start', { method: 'POST', body: { flows: flows.map((f) => f.replace(/^flow:/, '')), confirm, pwTrace: true } }).then((r) => { location.hash = href('runs', r.id); }), tr('Ejecutar'));

/**
 * Reproducir: every vulnerability Laru found turned into an abuse case, a flow that replays the attack by the API and
 * fails while the app falls for it: what the security tests, the red team and the threat model found, each with its
 * case or a button that writes it in «Seguridad» (docs/security/, apart from the modules' journeys), plays it and says
 * whether the app still falls for it. The abuse cases written by hand follow.
 */
function Replays({ x }: { x: Sec }) {
  const c = x.ctx, [made, setMade] = useState<Record<string, string>>({});
  if (!c) return <Skeleton lines={8} />;
  const rs = c.replays.map((r) => (made[r.key] && !r.flow ? { ...r, flow: made[r.key] } : r));
  const none = rs.filter((r) => !r.flow), still = rs.filter((r) => r.flow && r.last === 'failed'), held = rs.filter((r) => r.last === 'passed');
  const replayed = new Set(rs.flatMap((r) => (r.flow ? [r.flow] : []))), hand = c.abuse.cases.filter((a) => !replayed.has(a.id));
  const cases = [...replayed, ...hand.map((a) => a.id)];
  const write = (r: ReplayRow) => api<{ id: string }>('/api/security/replay', { method: 'POST', body: { key: r.key } }).then((w) => { setMade((m) => ({ ...m, [r.key]: w.id })); dispatchEvent(new Event('laru:changed')); return w; });
  return (
    <>
      <div className="head"><div><h1>{tr('Reproducir vulnerabilidades')}</h1><Lead short={tr('Cada vulnerabilidad, un flujo que la repite')}>{tr('Lo que encontraron las pruebas de seguridad, el equipo rojo y el modelo de amenazas, convertido en un caso de abuso: un flujo que repite el ataque por el API, como quien lo hizo. Falla mientras la app lo deja pasar y pasa cuando lo rechaza: así la corrección queda probada y no vuelve. Viven aquí, en Seguridad (docs/security/), aparte de los flujos de los módulos.')}</Lead></div>
        {cases.length > 0 && <div className="actions"><ActionButton icon={Play} run={() => runFlows(cases)}>{tr('Ejecutar los {n} casos', { n: cases.length })}</ActionButton></div>}</div>
      <div className="fh-band sec-band">
        <div className={`fh-card sec-card${none.length ? ' warn' : ''}`}><span className="k">{tr('Sin flujo')}</span><span className="v"><b className="num">{none.length}</b><span className="faint">{tr('de {n}', { n: rs.length })}</span></span><span className="s">{none.length ? tr('crea su flujo con un clic') : tr('cada una tiene el suyo')}</span></div>
        <div className={`fh-card sec-card${still.length ? ' bad' : ''}`}><span className="k">{tr('Se reproducen')}</span><span className="v"><b className="num">{still.length}</b></span><span className="s">{still.length ? tr('la app aún cae: corrige el código') : tr('ninguna en su última ejecución')}</span></div>
        <div className="fh-card sec-card"><span className="k">{tr('La app las rechaza')}</span><span className="v"><b className="num">{held.length}</b></span><span className="s">{held.length ? tr('su flujo lo prueba en cada ejecución') : tr('ninguna probada todavía')}</span></div>
      </div>
      {!rs.length && !hand.length && <section className="panel"><div className="empty">{tr('Nada que reproducir todavía: ejecuta las pruebas de seguridad (autorización, inyección, fuzzing, ZAP, sesiones) o una ronda de equipo rojo, o escribe el modelo de amenazas.')}</div></section>}
      {Object.keys(SOURCE).map((src) => ({ src, list: rs.filter((r) => r.source === src) })).filter((g) => g.list.length).map(({ src, list }) => (
        <section key={src} className="panel sec-block">
          <header><h3>{SOURCE[src]}</h3><div className="meta faint">{list.length}</div></header>
          <div className="body"><ul className="sec-items">{list.map((r) => {
            const st = replayState(r), q = r.attack.requests[0];
            return (
              <li key={r.key} className={st.tone}>
                <span className="sec-text grow">{replayText(r)}</span>
                <span className="faint">{st.word}</span>
                {r.flow ? <><a className="btn sm" href={pageOf(r.flow)}>{tr('Abrir')}</a><ActionButton sm icon={Play} run={() => runFlows([r.flow!])}>{tr('Ejecutar')}</ActionButton></>
                  : <ActionButton sm primary icon={Plus} run={() => write(r)} done={() => tr('Flujo creado')}>{tr('Crear el flujo')}</ActionButton>}
                <span className="sec-proof">
                  {q ? <span><code>{q.method} {q.path.length > 60 ? `${q.path.slice(0, 60)}…` : q.path}</code>{q.as ? tr('como {who}', { who: q.as }) : tr('sin sesión')}{r.attack.requests.length > 1 ? ` · ${plural(r.attack.requests.length, tr('petición'), tr('peticiones'))}` : ''}</span> : <span className="t-idle">{tr('se escribe a mano: el flujo lo deja marcado')}</span>}
                  {r.env && <span>{tr('encontrada en {env}', { env: r.env })}</span>}
                </span>
              </li>
            );
          })}</ul></div>
        </section>
      ))}
      {hand.length > 0 && (
        <section className="panel sec-block">
          <header><h3>{tr('Casos de abuso escritos a mano')}</h3><div className="meta faint">{tr('el ataque jugado como un flujo: pasa si la app lo rechaza')}</div></header>
          <div className="body"><ul className="sec-items">{hand.map((a) => (
            <li key={a.id} className={a.last === 'passed' ? 't-ok' : a.last === 'failed' ? 't-err' : 't-warn'}>
              <a className="rowlink grow" href={pageOf(a.id)}>{a.title}</a>
              <span className="faint">{a.last === 'passed' ? tr('la app lo rechaza') : a.last === 'failed' ? tr('la app no lo rechazó') : tr('sin ejecutar')}</span>
              <ActionButton sm icon={Play} run={() => runFlows([a.id])}>{tr('Ejecutar')}</ActionButton>
              <span className="sec-text faint">{a.threats.length ? tr('Evidencia de: {t}', { t: a.threats.map((t) => `${STRIDE_NAME[t.stride] ?? t.stride} · ${t.element}`).join('; ') }) : tr('Ninguna amenaza lo nombra en su «Evidencia».')}</span>
            </li>
          ))}</ul></div>
        </section>
      )}
    </>
  );
}

const IAC_WORD: Record<string, string> = { CRITICAL: tr('crítica'), HIGH: tr('alta'), MEDIUM: tr('media'), LOW: tr('baja') };
const IAC_TONE: Record<string, string> = { CRITICAL: 't-err', HIGH: 't-err', MEDIUM: 't-warn', LOW: 't-idle' };
/**
 * Infraestructura: what each project's Dockerfiles, compose files, Kubernetes manifests, Helm charts and Terraform let
 * through, by Trivy's config checks and Laru's own for compose; the gravest first, each where it is and how it is fixed.
 */
export function Infra({ c, title = tr('Infraestructura') }: { c?: SecurityContext; title?: string }) {
  if (!c) return <Skeleton lines={8} />;
  const r = c.infra;
  return (
    <>
      <div className="head"><div><h1>{title}</h1><Lead short={tr('Cómo se despliega: Dockerfiles, compose, Kubernetes, Terraform')}>{tr('Trivy revisa los Dockerfiles, los manifiestos de Kubernetes, los charts de Helm y Terraform de cada proyecto, en un contenedor sin red. Laru revisa los compose, que Trivy no lee: contenedores privilegiados, el socket de Docker montado, la red o los procesos del anfitrión, imágenes sin versión y secretos escritos en el fichero.')}</Lead></div></div>
      {!r ? <section className="panel"><div className="empty">{tr('Sin revisar todavía: laru security infra (o security_infra por MCP).')}</div></section> : <>
        <div className="fh-band sec-band">
          {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((s) => { const n = r.issues.filter((i) => i.severity === s).length; return <div key={s} className={`fh-card sec-card${n && (s === 'CRITICAL' || s === 'HIGH') ? ' bad' : n && s === 'MEDIUM' ? ' warn' : ''}`}><span className="k">{IAC_WORD[s]}</span><span className="v"><b className="num">{n}</b></span><span className="s">{plural(n, tr('comprobación falla'), tr('comprobaciones fallan'))}</span></div>; })}
        </div>
        <section className="panel sec-block">
          <header><h3>{tr('Lo que falla')}</h3><div className="meta faint">{tr('{files} ficheros de {repos}, {ago}', { files: r.files, repos: r.repos.join(', '), ago: ago(r.at) })}</div></header>
          <div className="body">
            {!r.issues.length ? <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Ninguna comprobación falla.')}</p>
              : <ul className="sec-items">{r.issues.map((raw, n) => { const i = { ...raw, ...iacText(raw) }; return (
                <li key={n} className={IAC_TONE[i.severity]}>
                  <span className="sec-sev">{IAC_WORD[i.severity]}</span><span>{i.title}</span><span className="grow" /><code className="faint">{`${i.repo}:${i.file}${i.line ? `:${i.line}` : ''}`}</code>
                  <span className="sec-text faint">{i.message}{i.resolution ? `${/[.!?]$/.test(i.message) ? '' : '.'} ${tr('Cómo se arregla:')} ${i.resolution}` : ''}<span className="mono">{` · ${i.id}`}</span></span>
                </li>
              ); })}</ul>}
            {r.errors.length > 0 && <p className="faint" style={{ margin: '10px 0 0' }}>{tr('Sin leer: {s}', { s: r.errors.map((e) => `${e.repo} (${e.why})`).join('; ') })}</p>}
          </div>
        </section>
      </>}
    </>
  );
}

type AsvsState = NonNullable<SecurityContext['asvs']>['requirements'][number]['state'];
const ASVS_WORD: Record<AsvsState, string> = { met: tr('cumplido'), failing: tr('falla'), unknown: tr('sin evidencia'), declared: tr('declarado'), 'not-applicable': tr('no aplica'), expired: tr('caducado') };
const ASVS_TONE: Record<AsvsState, string> = { met: 't-ok', failing: 't-err', unknown: 't-idle', declared: 't-ok', 'not-applicable': 't-idle', expired: 't-err' };
/**
 * Nivel ASVS: the OWASP ASVS level reached among the requirements Laru has evidence for and those declared by hand in the
 * Architecture's «ASVS» table, chapter by chapter, each requirement with its state and why.
 */
function Asvs({ x }: { x: Sec }) {
  const a = x.ctx?.asvs;
  if (!a) return <Skeleton lines={8} />;
  const n = (...st: AsvsState[]) => a.requirements.filter((r) => st.includes(r.state)).length;
  return (
    <>
      <div className="head"><div><h1>{tr('Nivel ASVS')}</h1><Lead short={tr('OWASP ASVS 4.0.3, en la parte que Laru comprueba')}>{tr('El nivel alcanzado es el más alto cuyos requisitos, y los de los niveles de abajo, se cumplen o están declarados. Laru comprueba una parte del estándar con lo que ya sabe (hallazgos, pruebas, flujos, el modelo de amenazas); lo que no puede comprobar se declara a mano en la tabla «ASVS» de la Arquitectura, con por qué y hasta cuándo. No es una certificación del estándar entero.')}</Lead></div></div>
      <div className="fh-band sec-band">
        <div className={`fh-card sec-card${a.level ? '' : ' bad'}`}><span className="k">{tr('Nivel alcanzado')}</span><span className="v"><b className="num">{a.level || '—'}</b></span><span className="s">{tr('de {n} requisitos', { n: a.requirements.length })}</span></div>
        <div className="fh-card sec-card"><span className="k">{tr('Cumplidos')}</span><span className="v"><b className="num">{n('met')}</b></span><span className="s">{plural(n('declared', 'not-applicable'), tr('declarado a mano'), tr('declarados a mano'))}</span></div>
        <div className={`fh-card sec-card${n('failing', 'expired') ? ' bad' : ''}`}><span className="k">{tr('Fallan')}</span><span className="v"><b className="num">{n('failing', 'expired')}</b></span><span className="s">{plural(n('expired'), tr('declaración caducada'), tr('declaraciones caducadas'))}</span></div>
        <div className={`fh-card sec-card${n('unknown') ? ' warn' : ''}`}><span className="k">{tr('Sin evidencia')}</span><span className="v"><b className="num">{n('unknown')}</b></span><span className="s">{tr('falta la prueba que lo dice')}</span></div>
      </div>
      {a.chapters.map((ch) => (
        <section key={ch.chapter} className="panel sec-block">
          <header><h3>{`${ch.chapter} · ${ASVS_CHAPTER[ch.chapter] ?? ch.chapter}`}</h3><div className="meta faint">{tr('{met} cumplidos, {failing} fallan, {unknown} sin evidencia', { met: ch.met + ch.declared, failing: ch.failing, unknown: ch.unknown })}</div></header>
          <div className="body"><ul className="sec-items">{a.requirements.filter((r) => r.chapter === ch.chapter).map((r) => { const t = asvsText(r); return (
            <li key={r.id} className={ASVS_TONE[r.state]}>
              <span className="sec-sev">{ASVS_WORD[r.state]}</span><span className="mono">{r.id}</span><span>{t.title}</span><span className="grow" /><span className="faint">{`L${r.level}`}</span>
              <span className="sec-text faint">{t.why}</span>
            </li>
          ); })}</ul></div>
        </section>
      ))}
    </>
  );
}

type RiskState = SecurityContext['accepted'][number]['state'];
const RISK_WORD: Record<RiskState, string> = { active: tr('vigente'), expired: tr('caducado'), incomplete: tr('incompleto'), gone: tr('ya no se ve') };
const RISK_TONE: Record<RiskState, string> = { active: 't-ok', expired: 't-err', incomplete: 't-warn', gone: 't-idle' };
/**
 * Riesgos aceptados: each security finding accepted on purpose, with why, who answers for it and until when; an expired
 * one is open again and fails the gate, one with no owner or date too.
 */
function Accepted({ x }: { x: Sec }) {
  const rs = x.ctx?.accepted;
  if (!rs) return <Skeleton lines={8} />;
  const n = (st: RiskState) => rs.filter((r) => r.state === st).length;
  return (
    <>
      <div className="head"><div><h1>{tr('Riesgos aceptados')}</h1><Lead short={tr('Cada hallazgo aceptado, con su responsable y su fecha')}>{tr('Un hallazgo de seguridad se acepta con su motivo, quién responde por él (un equipo o un rol) y hasta cuándo, un año como mucho. Pasada la fecha vuelve a abrirse, y la política aceptados de laru.yaml hace fallar la quality gate hasta que se arregla o se acepta de nuevo.')}</Lead></div></div>
      <div className="fh-band sec-band">
        <div className="fh-card sec-card"><span className="k">{tr('Vigentes')}</span><span className="v"><b className="num">{n('active')}</b></span><span className="s">{tr('{n} caducan en 14 días', { n: rs.filter((r) => r.state === 'active' && (r.days ?? 99) <= 14).length })}</span></div>
        <div className={`fh-card sec-card${n('expired') ? ' bad' : ''}`}><span className="k">{tr('Caducados')}</span><span className="v"><b className="num">{n('expired')}</b></span><span className="s">{tr('abiertos de nuevo')}</span></div>
        <div className={`fh-card sec-card${n('incomplete') ? ' warn' : ''}`}><span className="k">{tr('Incompletos')}</span><span className="v"><b className="num">{n('incomplete')}</b></span><span className="s">{tr('sin responsable o sin fecha')}</span></div>
      </div>
      <section className="panel sec-block">
        <header><h3>{tr('Aceptados')}</h3><div className="meta faint">{tr('en findings.yaml, el primero el que antes caduca')}</div></header>
        <div className="body">
          {!rs.length ? <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Ningún hallazgo de seguridad aceptado.')}</p>
            : <ul className="sec-items">{rs.map((r) => (
              <li key={r.key} className={RISK_TONE[r.state]}>
                <span className="sec-sev">{RISK_WORD[r.state]}</span><span>{FINDING[r.type] ?? r.type}</span><span className="grow" />
                <span className="faint">{r.until ? (r.state === 'active' ? tr('hasta el {until} ({n} días)', { until: r.until, n: r.days ?? 0 }) : tr('hasta el {until}', { until: r.until })) : tr('sin fecha')}</span>
                <span className="sec-text faint">{r.reason}{` · ${r.owner ? tr('responde {owner}', { owner: r.owner }) : tr('sin responsable')}`}{r.by ? ` · ${tr('aceptado por {by}', { by: r.by })}` : ''}<span className="mono">{` · ${r.key}`}</span></span>
              </li>
            ))}</ul>}
        </div>
      </section>
    </>
  );
}

type ThreatRow = SecurityContext['threats']['rows'][number];
/**
 * Caos: each threat of denial of service with what taking its piece down did to the flows that use it (laru security
 * chaos): they all passed, or the ones that failed and where; a threat not tested yet says how to test it.
 */
function Chaos({ rows }: { rows: ThreatRow[] }) {
  if (!rows.length) return null;
  const broke = rows.filter((r) => r.chaos?.outcome === 'broke').length;
  return (
    <section className="panel sec-block">
      <header><h3>{tr('Caos')}</h3><div className="meta faint">{tr('cada amenaza de denegación de servicio: su pieza caída mientras se juegan los flujos que la usan')}</div></header>
      <div className="body"><ul className="sec-items">{rows.map((t) => {
        const c = t.chaos, failed = (c?.tested ?? []).filter((x) => x.status !== 'passed' && x.status !== 'cached');
        return (
          <li key={`${t.architecture}${t.index}`} className={!c || c.outcome === 'skipped' ? 't-idle' : c.outcome === 'held' ? 't-ok' : 't-err'}>
            <code>{c?.piece ?? t.element}</code><span className="grow" />
            <span className="faint">{!c ? tr('sin probar') : c.outcome === 'held' ? (c.tested.length === 1 ? tr('aguanta: su único flujo pasa sin ella') : tr('aguanta: los {n} flujos pasan sin ella', { n: c.tested.length })) : c.outcome === 'broke' ? (c.tested.length === 1 ? tr('su único flujo falla sin ella') : tr('{n} de {all} flujos fallan sin ella', { n: failed.length, all: c.tested.length })) : tr('sin tumbar')}</span>
            {c?.run && <a className="rowlink faint" href={href('runs', c.run)}>{`run ${c.run}`}</a>}
            <span className="sec-text faint"><Inline text={t.threat} /></span>
            {c?.outcome === 'broke' && <span className="sec-text">{failed.map((x) => (x.failedStep ? tr('{flow} falla en «{step}»', { flow: x.flow, step: x.failedStep }) : tr('{flow} falla', { flow: x.flow }))).join('; ')}</span>}
            {c?.skipped && <span className="sec-text faint">{c.skipped}</span>}
            {c && c.left.length > 0 && <span className="sec-text faint">{tr('Sin jugar: {f}', { f: c.left.map((x) => x.flow).join(', ') })}</span>}
            {!c && <span className="sec-text faint">{tr('laru security chaos f-… la tumba y juega los flujos que la usan.')}</span>}
          </li>
        );
      })}</ul>
      {broke > 0 && <p className="faint" style={{ margin: '10px 0 0' }}>{tr('Una pieza cuya caída rompe flujos es un hallazgo, salvo que el riesgo esté aceptado. Escribe «chaos» en la «Evidencia» de la amenaza para que su mitigación dependa de que aguante.')}</p>}
      </div>
    </section>
  );
}

type Need = { need: string; roles?: string[] };
/** Whether a caller may call an operation, as its «Auth» says: anyone, anyone with a session, or one of its roles. */
const allows = (d: Need | undefined, who: string): boolean | undefined => {
  if (!d) return undefined;
  if (d.need === 'none') return true;
  if (who === 'anon') return false;
  if (d.need === 'required') return true;
  return who !== 'session' && (d.roles ?? []).some((r) => r.toLowerCase().replace(/^role_/, '') === who);
};
const needWord = (d: Need) => (d.need === 'none' ? tr('nada') : d.need === 'required' ? tr('una sesión') : tr('roles: {r}', { r: (d.roles ?? []).join(', ') }));

/**
 * Autorización: who may call each operation, as its contract's «Auth» says (anyone, a session, a role), against what
 * its endpoint's code asks. An operation that says nothing is a hole that shows; one whose code asks otherwise, a red one.
 */
type Call = NonNullable<SecurityContext['authz']['tested']>['calls'][number];
/** What the app did with a column's caller in the newest authorization tests: nobody by itself, a role by its identity, «con sesión» by all of them. */
const realOf = (calls: Call[], key: string): Call['got'] | undefined => {
  const mine = calls.filter((c) => (key === 'anon' ? c.who === 'anon' : key === 'session' ? c.who !== 'anon' : c.role === key));
  if (!mine.length) return undefined;
  return mine.some((c) => c.got === 'allowed') ? 'allowed' : mine.every((c) => c.got === 'denied') ? 'denied' : 'unclear';
};
const REAL: Record<Call['got'], string> = { allowed: tr('En marcha lo dejó pasar'), denied: tr('En marcha lo rechazó'), unclear: tr('En marcha no quedó claro: la petición falló por otra cosa') };

function Authz({ x }: { x: Sec }) {
  const a = x.ctx?.authz;
  if (!a) return <Skeleton lines={8} />;
  const t = a.tested, open = (t?.calls ?? []).filter((c) => c.expected === false && c.got === 'allowed').length;
  const callsOf = (o: { contract: string; op: string }) => (t?.calls ?? []).filter((c) => c.contract === o.contract && c.op === o.op);
  const dot = (ok: boolean | undefined, r: Call['got'] | undefined) => (r ? <i className={`real t-${r === 'unclear' ? 'idle' : r === 'allowed' && ok === false ? 'err' : r === 'denied' && ok ? 'warn' : 'ok'}`} title={REAL[r]} /> : null);
  const cols = [{ key: 'anon', label: tr('Sin sesión') }, { key: 'session', label: tr('Con sesión') }, ...a.roles.map((r) => ({ key: r, label: r }))];
  const byContract = Map.groupBy(a.ops, (o) => o.contract);
  return (
    <>
      <div className="head"><div><h1>{tr('Autorización')}</h1><Lead short={tr('Quién puede llamar cada operación, y qué pide su código')}>{tr('Lo que dice la columna «Auth» de cada operación de los contratos (none: cualquiera; required: con sesión; roles: a, b: solo esos roles), contra lo que pide el código de su endpoint. Una operación sin «Auth» es un hueco: nadie decidió quién puede llamarla. Las pruebas de autorización lo comprueban contra el aplicativo en marcha: el punto de cada casilla dice lo que hizo.')}</Lead></div></div>
      <div className="fh-band sec-band">
        <div className={`fh-card sec-card${a.undeclared ? ' warn' : ''}`}><span className="k">{tr('Sin «Auth» declarado')}</span><span className="v"><b className="num">{a.undeclared}</b><span className="faint">{tr('de {n} operaciones', { n: a.ops.length })}</span></span><span className="s">{a.undeclared ? tr('nadie decidió quién puede llamarlas') : tr('todas dicen quién puede llamarlas')}</span></div>
        <div className={`fh-card sec-card${a.mismatched ? ' bad' : ''}`}><span className="k">{tr('El código pide otra cosa')}</span><span className="v"><b className="num">{a.mismatched}</b><span className="faint">{a.mismatched === 1 ? tr('operación') : tr('operaciones')}</span></span><span className="s">{a.roles.length ? tr('roles: {r}', { r: a.roles.join(', ') }) : tr('ningún rol declarado todavía')}</span></div>
        <div className={`fh-card sec-card${open ? ' bad' : ''}`}><span className="k">{tr('En marcha')}</span><span className="v"><b className="num">{t ? open : '—'}</b><span className="faint">{t ? tr('dejan pasar a quien no deben') : tr('sin probar')}</span></span>
          <span className="s">{t ? tr('{n} llamadas en {env}, {ago}', { n: t.calls.length, env: t.env, ago: ago(t.at) }) : <>{tr('Pruébalo en el entorno de un flujo:')} <code>laru security authz f-…</code></>}</span></div>
      </div>
      <section className="panel sec-block">
        <div className="scroll-x"><table className="t authz">
          <thead><tr><th>{tr('Operación')}</th>{cols.map((c) => <th key={c.key} className="c">{c.label}</th>)}<th>{tr('Lo que pide el código')}</th></tr></thead>
          {[...byContract].map(([contract, ops]) => (
            <tbody key={contract}>
              <tr className="grp"><th colSpan={cols.length + 2} scope="colgroup"><a className="rowlink" href={pageOf(contract)}>{contract.replace(/^ctr:/, '')}</a><span className="faint"> · {plural(ops.length, tr('operación'), tr('operaciones'))}</span></th></tr>
              {ops.map((o, i) => (
                <tr key={i} className={!o.declared ? 'undeclared' : o.mismatch ? 'mismatch' : undefined}>
                  <td><code>{o.op}</code></td>
                  {o.declared ? cols.map((c) => { const ok = allows(o.declared, c.key), r = realOf(callsOf(o), c.key); return <td key={c.key} className={`c ${ok ? 'yes' : 'no'}`} aria-label={ok ? tr('puede') : tr('no puede')}>{ok ? <Check aria-hidden="true" /> : <Minus aria-hidden="true" />}{dot(ok, r)}</td>; })
                    : t && callsOf(o).length ? cols.map((c) => {
                      // nobody decided who may call it: what it let in reads as it is, and letting in nobody signed in as a warning
                      const r = realOf(callsOf(o), c.key);
                      return <td key={c.key} className="c real-only" aria-label={r ? REAL[r] : undefined} title={r ? REAL[r] : undefined}>{r === 'allowed' ? <Check aria-hidden="true" /> : r === 'denied' ? <Minus aria-hidden="true" /> : null}{r && <i className={`real t-${r === 'allowed' && c.key === 'anon' ? 'warn' : 'idle'}`} />}</td>;
                    })
                    : <td colSpan={cols.length} className="c none">{tr('sin «Auth»: nadie decidió quién puede llamarla')}</td>}
                  <td>{o.code ? <span className={o.mismatch ? 'err-ink' : 'faint'}>{needWord(o.code)} <span className="faint">({o.code.via})</span></span> : <span className="faint">{tr('su código no dice nada')}</span>}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table></div>
      </section>
      {t && (t.identities.some((i) => !i.signedIn) || t.untried.length > 0) && <p className="faint">
        {t.identities.filter((i) => !i.signedIn).map((i) => tr('{name} no pudo iniciar sesión: {why}.', { name: i.name, why: i.why ?? '' })).join(' ')}
        {t.untried.length ? ` ${tr('{n} operaciones sin probar: ni tienen ejemplo ni las envía un flujo.', { n: t.untried.length })}` : ''}</p>}
    </>
  );
}

const ZONES = ['internet', 'perimeter', 'internal', 'data'] as const;
/** Why Laru proposes a zone, in a few words. */
const WHY: Record<string, string> = { external: tr('sistema externo'), store: tr('almacén'), front: tr('front web'), 'open-endpoints': tr('recibe llamadas sin sesión'), internal: tr('solo lo llama el sistema'), infra: tr('infraestructura del compose') };
const WAY: Record<string, string> = { out: tr('sale a una zona menos confiable: ¿por TLS, con qué credenciales?'), skips: tr('se salta una zona'), in: tr('entra a la zona siguiente') };

/**
 * Zonas de confianza: each service, store and external system in its zone, from the least trusted to the most, as the
 * Architecture says or as Laru proposes; the calls between zones; what publishes a port outside its zone.
 */
function Zones({ g, x }: { g: Indexed | null; x: Sec }) {
  const z = x.ctx?.zones;
  if (!z) return <Skeleton lines={8} />;
  const name = (id: string) => z.elements.find((e) => e.element === id)?.name ?? nameOf(g, id);
  const found = (x.ctx?.findings ?? []).filter((f) => f.type.startsWith('zone-'));
  const proposed = z.elements.filter((e) => !e.declared).length;
  return (
    <>
      <div className="head"><div><h1>{tr('Zonas de confianza')}</h1><Lead short={tr('Dónde está cada pieza, y qué cruza de una zona a otra')}>{tr('Cada servicio, almacén y sistema externo en su zona, de la menos confiable a la más: internet, perímetro (lo que recibe llamadas de fuera), interna (lo que solo llama el sistema) y datos. Lo que la Arquitectura no ubica, Laru lo propone desde el mapa. Se avisa de un almacén o un servicio interno que publica un puerto hacia fuera, y de una llamada que se salta una zona.')}</Lead></div>
        {x.s?.architecture && <div className="actions"><a className="btn" href={pageOf(x.s.architecture)}>{tr('Escribir las zonas')}</a></div>}</div>
      {proposed > 0 && <p className="api-note">{tr('{n} de {all} ubicadas por Laru desde el mapa: confírmalas o corrígelas en la tabla «Zonas de confianza» de la Arquitectura.', { n: proposed, all: z.elements.length })}</p>}
      <div className="zone-board">
        {ZONES.map((zone) => (
          <section key={zone} className={`zone z-${zone}`} aria-label={ZONE[zone]}>
            <h3>{ZONE[zone]}<span className="num">{z.elements.filter((e) => e.zone === zone).length}</span></h3>
            {z.elements.filter((e) => e.zone === zone).map((e) => (
              <div key={e.element} className={`zone-el${(zone === 'data' || zone === 'internal') && e.ports.length ? ' bad' : ''}`}>
                <b>{e.name}</b>
                <span className="faint">{e.declared ? (e.said ?? tr('declarada')) : `${tr('propuesta')} · ${WHY[e.why ?? ''] ?? ''}`}</span>
                {e.ports.length > 0 && <span className="zone-port">{tr('publica {p} en el anfitrión', { p: e.ports.join(', ') })}</span>}
                {(e.local ?? []).length > 0 && <span className="faint" title={tr('Publicado en 127.0.0.1: solo se alcanza desde esta máquina')}>{tr('{p} solo en esta máquina', { p: e.local!.join(', ') })}</span>}
              </div>
            ))}
          </section>
        ))}
      </div>
      {found.length > 0 && (
        <section className="panel sec-block"><header><h3>{tr('Lo que hay que arreglar')}</h3></header>
          <div className="body"><ul className="sec-items">{found.map((f, i) => <li key={i} className={f.severity === 'error' ? 't-err' : f.severity === 'warning' ? 't-warn' : undefined}><span className="sec-sev">{FINDING[f.type] ?? f.type}</span><span className="sec-text">{findingText({ ...f, key: `${f.type}:${f.subject}` })}</span></li>)}</ul></div></section>
      )}
      {z.crossings.length > 0 && (
        <section className="panel sec-block"><header><h3>{tr('Lo que cruza de una zona a otra')}</h3></header>
          <div className="body"><ul className="sec-items">{z.crossings.map((c, i) => (
            <li key={i} className={c.way === 'skips' ? 't-warn' : undefined}><b>{name(c.from)}</b><span className="faint">{ZONE[c.fromZone]}</span><span aria-hidden="true">→</span><b>{name(c.to)}</b><span className="faint">{ZONE[c.toZone]}</span><span className="grow" /><span className="faint">{WAY[c.way]}</span></li>
          ))}</ul></div></section>
      )}
    </>
  );
}

const CLASS: Record<string, string> = { secret: tr('Secreto'), financial: tr('Financiero'), personal: tr('Personal'), internal: tr('Interno'), public: tr('Público') };
const CLASS_HELP: Record<string, string> = { secret: tr('contraseñas, tokens, llaves: se guardan con hash y no salen nunca'), financial: tr('tarjetas, cuentas: no se guardan en claro'), personal: tr('identifican a una persona: no viajan a donde no hace falta') };

/** Datos sensibles: the personal, financial and secret columns, table by table, with who reads and writes each table. */
function Data({ g, x }: { g: Indexed | null; x: Sec }) {
  const d = x.ctx?.data;
  if (!d) return <Skeleton lines={8} />;
  const byTable = Map.groupBy(d.columns, (c) => c.table);
  const proposed = d.columns.filter((c) => !c.declared).length;
  return (
    <>
      <div className="head"><div><h1>{tr('Datos sensibles')}</h1><Lead short={tr('Qué columnas son personales, financieras o secretas, y quién las toca')}>{tr('Cada columna de las tablas que lee el DDL de los proyectos, con su clase: la que dice la tabla «Clasificación de datos» de un Modelo de datos o, si no la tiene, la que Laru propone por su nombre (un correo es personal, una contraseña secreta, una tarjeta financiera). Junto a cada tabla, los servicios que la leen y la escriben.')}</Lead></div></div>
      {proposed > 0 && <p className="api-note">{tr('{n} de {all} propuestas por Laru por su nombre: confírmalas o corrígelas en la tabla «Clasificación de datos» de un Modelo de datos.', { n: proposed, all: d.columns.length })}</p>}
      <div className="fh-band data-band">
        {(['secret', 'financial', 'personal'] as const).map((c) => (
          <div key={c} className={`fh-card cls-${c}`}><span className="k">{CLASS[c]}</span><span className="v"><b className="num">{d.columns.filter((y) => y.class === c).length}</b><span className="faint">{tr('columnas')}</span></span><span className="s">{CLASS_HELP[c]}</span></div>
        ))}
      </div>
      {!d.columns.length ? <section className="panel"><div className="empty">{tr('Ninguna columna personal, financiera ni secreta: o no hay DDL que leer en los proyectos, o sus nombres no lo dicen. Clasifícalas en un Modelo de datos.')}</div></section> : (
        <section className="panel sec-block"><ul className="sec-list">
          {[...byTable].map(([table, cols]) => (
            <li key={table}>
              <div className="sec-row-h"><b className="mono">{table}</b><span className="grow" />
                <span className="faint">{tr('la leen {r} · la escriben {w}', { r: d.tables[table]?.reads.map((s) => nameOf(g, s)).join(', ') || '—', w: d.tables[table]?.writes.map((s) => nameOf(g, s)).join(', ') || '—' })}</span></div>
              <div className="cls-cols">{cols.map((c) => <span key={c.column} className={`cls-chip cls-${c.class}`} title={c.why ?? (c.declared ? tr('declarada') : tr('propuesta por su nombre'))}><code>{c.column}</code>{CLASS[c.class]}{!c.declared && <i>{tr('propuesta')}</i>}</span>)}</div>
            </li>
          ))}
        </ul></section>
      )}
      <Canaries g={g} c={d.canaries} />
      <Exposure g={g} x={d.exposure} />
      <Hashes r={d.hashes} />
    </>
  );
}

/** Secretos guardados: what each secret column keeps, by the shape of a few of its values (never shown). */
function Hashes({ r }: { r?: SecurityContext['data']['hashes'] }) {
  return (
    <section className="panel sec-block" style={{ marginTop: 16 }}>
      <header><h3>{tr('Secretos guardados')}</h3><div className="meta faint">{r ? tr('leídos en {env}, {ago}', { env: r.env, ago: ago(r.at) }) : tr('sin comprobar: laru security hashes <entorno>')}</div></header>
      <div className="body">
        {!r ? <p className="faint">{tr('Laru lee unos pocos valores de cada columna secreta (contraseñas, tokens, códigos) y mira si son un hash lento (bcrypt, argon2, scrypt, PBKDF2), un resumen rápido o el secreto tal cual. Solo guarda los recuentos, nunca un valor.')}</p>
          : !r.columns.length ? <p className="faint">{tr('Ninguna columna de las bases de {env} es secreta, ni por su clase ni por su nombre.', { env: r.env })}</p>
          : <ul className="sec-items">{r.columns.map((c) => (
            <li key={`${c.store}|${c.table}|${c.column}`} className={c.plain ? 't-err' : c.fast ? 't-warn' : c.read ? 't-ok' : 't-idle'}>
              <code>{`${c.table}.${c.column}`}</code><span className="faint">{c.store}</span><span className="grow" />
              <span className="faint">{c.plain ? tr('{n} de {all} tal cual', { n: c.plain, all: c.read }) : c.fast ? tr('{n} de {all} con un resumen rápido (MD5/SHA)', { n: c.fast, all: c.read }) : c.read ? tr('los {n} con hash lento', { n: c.read }) : tr('sin valores todavía')}</span>
            </li>
          ))}</ul>}
        {r && r.skipped.length > 0 && <p className="faint" style={{ margin: '10px 0 0' }}>{tr('Sin leer: {s}', { s: r.skipped.map((x) => `${x.store} (${x.why})`).join('; ') })}</p>}
      </div>
    </section>
  );
}

/**
 * Datos de más: the personal, financial or secret fields the API sends the page and no flow's screen shows nor page
 * sends back (the runner watches both in each run): each is data the answer could leave out.
 */
function Exposure({ g, x }: { g: Indexed | null; x: SecurityContext['data']['exposure'] }) {
  return (
    <section className="panel sec-block" style={{ marginTop: 16 }}>
      <header><h3>{tr('Datos de más')}</h3><div className="meta faint">{tr('lo que la API envía y ningún flujo usa')}</div></header>
      <div className="body">
        {!x.length ? <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Cada campo personal, financiero o secreto que la API envía a la página lo muestra la pantalla de algún flujo, o la página lo guarda o lo vuelve a enviar.')}</p>
          : <ul className="sec-items">{x.map((f) => (
            <li key={`${f.service}|${f.op}|${f.field}`} className={f.class === 'personal' ? 't-warn' : 't-err'}>
              <span className="sec-sev">{CLASS[f.class]}</span><code>{f.field}</code><span className="grow" /><span className="faint">{nameOf(g, f.service)}</span>
              <span className="sec-text faint">{tr('{op} lo envía ({n}×) y ningún flujo lo vio en pantalla ni la página lo guardó o lo reenvió ({flows}). Si el front no lo necesita, que la respuesta no lo lleve; si una pantalla que ningún flujo visita lo muestra, juega un flujo que la visite.', { op: f.op, n: f.n, flows: f.flows.join(', ') })}</span>
            </li>
          ))}</ul>}
      </div>
    </section>
  );
}

const LEAK_WHERE: Record<string, string> = { log: tr('En un log'), url: tr('En una URL'), external: tr('A un externo'), response: tr('En una respuesta'), sql: tr('En SQL tal cual') };
/**
 * Canarios: the sensitive values each flow's actors send (by their name: a password, an email, a card), followed through
 * the run's own trace to where they must not be. What was followed, and where any turned up.
 */
function Canaries({ g, c }: { g: Indexed | null; c: SecurityContext['data']['canaries'] }) {
  const fields = Map.groupBy(c.followed, (f) => f.field);
  return (
    <section className="panel sec-block" style={{ marginTop: 16 }}>
      <header><h3>{tr('Canarios')}</h3><div className="meta faint">{tr('lo que envía cada flujo, seguido por su traza')}</div></header>
      <div className="body">
        {!c.followed.length ? <p className="faint">{tr('Ningún flujo ha enviado todavía un dato con nombre de personal, financiero o secreto: cuando lo hagan, Laru lo sigue por su traza.')}</p> : <>
          <div className="cls-cols">{[...fields].map(([field, fs]) => <span key={field} className={`cls-chip cls-${fs[0].class}`}><code>{field}</code>{plural(fs.length, tr('flujo'), tr('flujos'))}</span>)}</div>
          {c.leaks.length ? <ul className="sec-items" style={{ marginTop: 10 }}>{c.leaks.map((l, i) => (
            <li key={i} className={l.class === 'personal' ? 't-warn' : 't-err'}>
              <span className="sec-sev">{LEAK_WHERE[l.where]}</span><code>{l.field}</code><span className="grow" /><a className="rowlink faint" href={pageOf(`flow:${l.flow}`)}>{l.flow}</a>
              <span className="sec-text">{tr('Enviado en {sent}, aparece en {at} de {who}.', { sent: l.sent, at: l.at, who: nameOf(g, l.subject) })}{l.where === 'sql' ? ` ${tr('Se guarda o se compara sin hash.')}` : ''}</span>
            </li>
          ))}</ul> : <p className="sec-ok" style={{ marginTop: 10 }}><ShieldCheck aria-hidden="true" />{tr('Ninguno aparece en un log, una URL ni una llamada a un externo; ningún secreto vuelve en una respuesta ni llega a una consulta tal como se escribió.')}</p>}
        </>}
      </div>
    </section>
  );
}
