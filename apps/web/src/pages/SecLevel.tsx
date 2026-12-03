/** «Seguridad»: the libraries and the infrastructure brought in, the ASVS level and the risks accepted. */
import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { Indexed, SecurityContext } from '../api.ts';
import { SeverityBar } from '../components/Live.tsx';
import { Lead, Skeleton } from '../components/ui.tsx';
import { ago, ASVS_CHAPTER, asvsText, FINDING, iacText, plural, supplyText } from '../lib/es.ts';
import { href } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';
import { nameOf, SEV_TONE, SEV_WORD, type Sec } from './secShared.ts';
import { Filter, Issue, Stat } from './secUi.tsx';

const GRAVE = ['MALICIOUS', 'CRITICAL', 'HIGH'];
const sevRank = (sv: string) => { const n = ['MALICIOUS', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].indexOf(sv); return n < 0 ? 9 : n; };
/** Why a library matters where it is: whether its service's code imports it and whether that service ran in the flows. */
const reachSaid = (l: NonNullable<Sec['ctx']>['libReach'][number]) => `${l.reach === 'tests' ? tr('Solo la usan las pruebas o la compilación (dependencia de desarrollo, configuración de una herramienta): no está en lo que corre.') : l.importers ? tr('La importan {n} ficheros de su código, el primero {file}.', { n: l.importers, file: `${l.imports[0].file}:${l.imports[0].line}` }) : l.direct ? tr('Es directa, pero su código no la importa.') : tr('La trae {via}; su código no la importa.', { via: l.via?.[0] ?? tr('otra') })} ${l.flows.length ? tr('Su servicio corrió en {f}.', { f: l.flows.slice(0, 3).join(', ') + (l.flows.length > 3 ? '…' : '') }) : tr('Ningún flujo corrió su servicio.')}`;

/**
 * Librerías: what to raise first (the grave ones the code uses, with the version that fixes them), then service by
 * service its most serious, every vulnerable library by its reach, and the supply chain.
 */
export function Libraries({ g, x }: { g: Indexed | null; x: Sec }) {
  const reach = x.ctx?.libReach ?? [];
  const first = reach.filter((l) => (l.reach === 'used' || l.reach === 'imported' || l.reach === 'loaded') && GRAVE.includes(l.severity)).sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || Number(Boolean(b.fixed)) - Number(Boolean(a.fixed))).slice(0, 10);
  return (
    <>
      <div className="head"><div><h1>{tr('Librerías')}</h1><Lead short={tr('Se arreglan subiendo de versión · revisadas con OSV')}>{tr('Las vulnerabilidades conocidas de las librerías que usa cada servicio, en la versión exacta que resolvió su lockfile, incluidas las que traen otras. La base de datos de OSV se descarga a esta máquina: no sale ni el nombre de una librería.')}</Lead></div></div>
      <div className="fh-band sec-band sec-band4">
        <Stat k={tr('Con vulnerabilidades')} n={x.vulnerable} of={tr('de {n} revisadas', { n: x.checked })} tone={x.vulnerable ? 'warn' : 'ok'} s={x.libs.length ? <SeverityBar counts={x.worst} legend={false} /> : tr('sin revisar todavía')} />
        <Stat k={tr('Graves')} n={x.grave} of={tr('críticas, altas o maliciosas')} tone={x.grave ? 'bad' : 'ok'} />
        <Stat k={tr('Las usa tu código')} n={reach.filter((l) => l.reach === 'used').length} of={tr('importadas y en los flujos')} tone={reach.some((l) => l.reach === 'used') ? 'bad' : undefined} s={tr('las primeras que subir')} />
        <Stat k={tr('Con arreglo')} n={x.fixable} of={tr('tienen versión que las corrige')} />
      </div>
      {first.length > 0 && (
        <section className="panel sec-block">
          <header><h3>{tr('Sube primero')}</h3><div className="meta faint">{tr('las graves que tu código importa o carga')}</div></header>
          <div className="body"><ul className="sec-items">{first.map((l) => (
            <Issue key={`${l.service}|${l.name}|${l.version}`} tone={SEV_TONE[l.severity] === 'err' ? 'err' : 'warn'} sev={SEV_WORD[l.severity] ?? l.severity} title={<><code>{l.name}</code> <span className="faint mono">{l.version}</span></>} where={nameOf(g, l.service)}
              aside={l.fixed ? <span className="sec-fix">{tr('a {v}', { v: l.fixed })}</span> : <span className="faint">{tr('sin arreglo publicado')}</span>}>
              <p>{reachSaid(l)}</p>
            </Issue>
          ))}</ul></div>
        </section>
      )}
      <section className="panel sec-block">
        <header><h3>{tr('Servicio a servicio')}</h3><div className="meta faint">{plural(x.libs.length, tr('servicio'), tr('servicios'))}</div></header>
        <div className="body">{!x.libs.length ? <div className="empty">{tr('Ningún servicio con librerías revisadas todavía: «Revisar las librerías» en la ficha de un servicio las lee.')}</div> : (
          <ul className="sec-items">{[...x.libs].sort((a, b) => b.l.vulnerable - a.l.vulnerable).map(({ id, l }) => (
            <Issue key={id} tone={l.vulnerable ? (l.gravest.some((p) => GRAVE.includes(p.severity)) ? 'err' : 'warn') : 'ok'} title={<b>{nameOf(g, id)}</b>} where={`${tr('{n} de {all} con vulnerabilidades', { n: l.vulnerable, all: l.checked })}${l.fixable ? ` · ${tr('{n} con arreglo', { n: l.fixable })}` : ''}`} aside={<SeverityBar counts={l.worst} legend={false} />}>
              {l.gravest.length > 0 ? <ul className="sec-items">{l.gravest.map((p) => (
                <li key={`${p.name}@${p.version}`} className={`t-${SEV_TONE[p.severity] ?? 'idle'}`}>
                  <span className="sec-sev">{SEV_WORD[p.severity] ?? p.severity}</span><code>{p.name}</code><span className="faint mono">{p.version}</span><span className="faint">{p.direct ? tr('directa') : tr('la trae otra')}</span>
                  <span className="grow" />{p.fixed ? <span className="sec-fix">{tr('arreglada en {v}', { v: p.fixed })}</span> : <span className="faint">{tr('sin arreglo publicado')}</span>}
                </li>
              ))}</ul> : <p className="faint">{tr('Ninguna con vulnerabilidades conocidas.')}</p>}
              <p><a className="rowlink" href={href('map', id, 't', 'libs')}>{tr('Todas sus librerías')}</a></p>
            </Issue>
          ))}</ul>
        )}</div>
      </section>
      {reach.length > 0 && <ByReach g={g} r={reach} />}
      {x.ctx && <Supply g={g} r={x.ctx.supply} />}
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
  const [show, setShow] = useState<'used' | 'imported' | 'loaded' | 'tests' | 'idle' | 'all'>('used');
  const n = (k: string) => r.filter((l) => l.reach === k).length, shown = r.filter((l) => show === 'all' || l.reach === show);
  return (
    <section className="panel sec-block">
      <header><h3>{tr('Por alcance')}</h3><div className="meta faint">{tr('si el código la importa y si su servicio corrió en los flujos')}</div></header>
      <div className="body">
        <Filter label={tr('Qué librerías')} value={show} onChange={setShow} options={[{ key: 'used', label: REACH.used.word, n: n('used') }, { key: 'imported', label: REACH.imported.word, n: n('imported') }, { key: 'loaded', label: REACH.loaded.word, n: n('loaded') }, { key: 'tests', label: REACH.tests.word, n: n('tests') }, { key: 'idle', label: REACH.idle.word, n: n('idle') }, { key: 'all', label: tr('Todas'), n: r.length }]} />
        {!shown.length ? <p className="faint">{tr('Ninguna en este filtro.')}</p> : <ul className="sec-items">{shown.map((l) => (
          <Issue key={`${l.service}|${l.name}|${l.version}`} tone={REACH[l.reach].tone === 't-err' ? 'err' : REACH[l.reach].tone === 't-warn' ? 'warn' : 'idle'} sev={SEV_WORD[l.severity] ?? l.severity} title={<><code>{l.name}</code> <span className="faint mono">{l.version}</span></>} where={nameOf(g, l.service)} aside={l.fixed ? <span className="sec-fix">{tr('a {v}', { v: l.fixed })}</span> : undefined}>
            <p>{reachSaid(l)}</p>
          </Issue>
        ))}</ul>}
      </div>
    </section>
  );
}

const IAC_WORD: Record<string, string> = { CRITICAL: tr('crítica'), HIGH: tr('alta'), MEDIUM: tr('media'), LOW: tr('baja') };
const IAC_TONE: Record<string, string> = { CRITICAL: 't-err', HIGH: 't-err', MEDIUM: 't-warn', LOW: 't-idle' };
/**
 * Infraestructura: what each project's Dockerfiles, compose files, Kubernetes manifests, Helm charts and Terraform let
 * through, by Trivy's config checks and Laru's own for compose; the gravest first, each where it is and how it is fixed.
 */
export function Infra({ c, title = tr('Infraestructura') }: { c?: SecurityContext; title?: string }) {
  const [sev, setSev] = useState<'grave' | 'MEDIUM' | 'LOW' | 'all'>('grave');
  if (!c) return <Skeleton lines={8} />;
  const r = c.infra, n = (s2: string) => (r?.issues ?? []).filter((i) => i.severity === s2).length;
  const shown = (r?.issues ?? []).filter((i) => sev === 'all' || (sev === 'grave' ? i.severity === 'CRITICAL' || i.severity === 'HIGH' : i.severity === sev));
  return (
    <>
      <div className="head"><div><h1>{title}</h1><Lead short={tr('Cómo se despliega: Dockerfiles, compose, Kubernetes, Terraform')}>{tr('Trivy revisa los Dockerfiles, los manifiestos de Kubernetes, los charts de Helm y Terraform de cada proyecto, en un contenedor sin red. Laru revisa los compose, que Trivy no lee: contenedores privilegiados, el socket de Docker montado, la red o los procesos del anfitrión, imágenes sin versión y secretos escritos en el fichero.')}</Lead></div></div>
      {!r ? <section className="panel"><div className="empty">{tr('Sin revisar todavía: laru security infra (o security_infra por MCP).')}</div></section> : <>
        <div className="fh-band sec-band sec-band4">
          {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((s2) => <Stat key={s2} k={IAC_WORD[s2]} n={n(s2)} tone={n(s2) && (s2 === 'CRITICAL' || s2 === 'HIGH') ? 'bad' : n(s2) && s2 === 'MEDIUM' ? 'warn' : undefined} s={plural(n(s2), tr('comprobación falla'), tr('comprobaciones fallan'))} />)}
        </div>
        <section className="panel sec-block">
          <header><h3>{tr('Lo que falla')}</h3><div className="meta faint">{tr('{files} ficheros de {repos}, {ago}', { files: r.files, repos: r.repos.join(', '), ago: ago(r.at) })}</div></header>
          <div className="body">
            {!r.issues.length ? <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Ninguna comprobación falla.')}</p> : <>
              <Filter label={tr('Qué gravedad')} value={sev} onChange={setSev} options={[{ key: 'grave', label: tr('Críticas y altas'), n: n('CRITICAL') + n('HIGH') }, { key: 'MEDIUM', label: IAC_WORD.MEDIUM, n: n('MEDIUM') }, { key: 'LOW', label: IAC_WORD.LOW, n: n('LOW') }, { key: 'all', label: tr('Todas'), n: r.issues.length }]} />
              {!shown.length ? <p className="faint">{tr('Ninguna en este filtro.')}</p> : <ul className="sec-items">{shown.map((raw, k) => { const i = { ...raw, ...iacText(raw) }; return (
                <Issue key={k} tone={IAC_TONE[i.severity] === 't-err' ? 'err' : IAC_TONE[i.severity] === 't-warn' ? 'warn' : 'idle'} sev={IAC_WORD[i.severity]} title={i.title} where={`${i.repo}:${i.file}${i.line ? `:${i.line}` : ''}`}>
                  <p>{i.message}</p>{i.resolution && <p><b>{tr('Cómo se arregla:')}</b> {i.resolution}</p>}<p className="faint mono">{i.id}</p>
                </Issue>
              ); })}</ul>}
            </>}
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
export function Asvs({ x }: { x: Sec }) {
  const [only, setOnly] = useState<string | null>(null), [show, setShow] = useState<'missing' | 'all'>('missing');
  const a = x.ctx?.asvs;
  if (!a) return <Skeleton lines={8} />;
  const n = (...st: AsvsState[]) => a.requirements.filter((r) => st.includes(r.state)).length;
  const missing = (r: (typeof a.requirements)[number]) => r.state === 'failing' || r.state === 'expired' || r.state === 'unknown';
  const shown = a.requirements.filter((r) => (!only || r.chapter === only) && (show === 'all' || missing(r)));
  return (
    <>
      <div className="head"><div><h1>{tr('Nivel ASVS')}</h1><Lead short={tr('OWASP ASVS 4.0.3, en la parte que Laru comprueba')}>{tr('El nivel alcanzado es el más alto cuyos requisitos, y los de los niveles de abajo, se cumplen o están declarados. Laru comprueba una parte del estándar con lo que ya sabe (hallazgos, pruebas, flujos, el modelo de amenazas); lo que no puede comprobar se declara a mano en la tabla «ASVS» de la Arquitectura, con por qué y hasta cuándo. No es una certificación del estándar entero.')}</Lead></div></div>
      <div className="fh-band sec-band sec-band4">
        <Stat k={tr('Nivel alcanzado')} n={a.level || '—'} of={tr('de {n} requisitos', { n: a.requirements.length })} tone={a.level ? 'ok' : 'bad'} />
        <Stat k={tr('Cumplidos')} n={n('met', 'declared', 'not-applicable')} s={plural(n('declared', 'not-applicable'), tr('declarado a mano'), tr('declarados a mano'))} tone="ok" />
        <Stat k={tr('Fallan')} n={n('failing', 'expired')} tone={n('failing', 'expired') ? 'bad' : undefined} s={plural(n('expired'), tr('declaración caducada'), tr('declaraciones caducadas'))} />
        <Stat k={tr('Sin evidencia')} n={n('unknown')} tone={n('unknown') ? 'warn' : undefined} s={tr('falta la prueba que lo dice')} />
      </div>
      <div className="asvs-grid" role="group" aria-label={tr('Los capítulos del estándar')}>{a.chapters.map((ch) => {
        const all = ch.met + ch.declared + ch.failing + ch.unknown || 1;
        return (
          <button key={ch.chapter} type="button" className={`asvs-ch${only === ch.chapter ? ' on' : ''}`} aria-pressed={only === ch.chapter} onClick={() => setOnly(only === ch.chapter ? null : ch.chapter)}>
            <span className="asvs-t"><b>{ch.chapter}</b> {ASVS_CHAPTER[ch.chapter] ?? ch.chapter}</span>
            <span className="asvs-bar" aria-hidden="true"><i className="ok" style={{ width: `${((ch.met + ch.declared) / all) * 100}%` }} /><i className="err" style={{ width: `${(ch.failing / all) * 100}%` }} /><i className="idle" style={{ width: `${(ch.unknown / all) * 100}%` }} /></span>
            <span className="asvs-c faint">{tr('{met} cumplidos, {failing} fallan, {unknown} sin evidencia', { met: ch.met + ch.declared, failing: ch.failing, unknown: ch.unknown })}</span>
          </button>
        );
      })}</div>
      <Filter label={tr('Qué requisitos')} value={show} onChange={setShow} options={[{ key: 'missing', label: tr('Lo que falta'), n: a.requirements.filter((r) => (!only || r.chapter === only) && missing(r)).length }, { key: 'all', label: tr('Todos'), n: a.requirements.filter((r) => !only || r.chapter === only).length }]} />
      <section className="panel sec-block">
        <div className="body">{!shown.length ? <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Nada falta en este filtro.')}</p> : <ul className="sec-items">{shown.map((r) => { const t = asvsText(r); return (
          <Issue key={r.id} tone={ASVS_TONE[r.state] === 't-err' ? 'err' : ASVS_TONE[r.state] === 't-ok' ? 'ok' : 'idle'} sev={ASVS_WORD[r.state]} title={<><span className="mono">{r.id}</span> {t.title}</>} aside={<span className="faint">{`L${r.level}`}</span>}>
            <p>{t.why}</p>
          </Issue>
        ); })}</ul>}</div>
      </section>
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
export function Accepted({ x }: { x: Sec }) {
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
              <Issue key={r.key} tone={RISK_TONE[r.state] === 't-err' ? 'err' : RISK_TONE[r.state] === 't-warn' ? 'warn' : RISK_TONE[r.state] === 't-ok' ? 'ok' : 'idle'} sev={RISK_WORD[r.state]} title={FINDING[r.type] ?? r.type} where={r.owner ? tr('responde {owner}', { owner: r.owner }) : tr('sin responsable')}
                aside={<span className="faint">{r.until ? (r.state === 'active' ? tr('hasta el {until} ({n} días)', { until: r.until, n: r.days ?? 0 }) : tr('hasta el {until}', { until: r.until })) : tr('sin fecha')}</span>}>
                <p>{r.reason}</p><p className="faint">{r.by ? `${tr('aceptado por {by}', { by: r.by })} · ` : ''}<span className="mono">{r.key}</span></p>
              </Issue>
            ))}</ul>}
        </div>
      </section>
    </>
  );
}