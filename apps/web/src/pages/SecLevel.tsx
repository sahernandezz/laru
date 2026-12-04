/** «Seguridad»: the libraries and the infrastructure brought in, the ASVS level and the risks accepted. */
import { Server, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useApi, type Indexed, type KnowledgeData, type SecurityContext } from '../api.ts';
import { SeverityBar } from '../components/Live.tsx';
import { Explain, Lead, Skeleton } from '../components/ui.tsx';
import { ago, ASVS_CHAPTER, asvsText, FINDING, iacText, plural, supplyText } from '../lib/es.ts';
import { href } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';
import { nameOf, SEV_TONE, SEV_WORD, type Sec } from './secShared.ts';
import { inScope, Paged, type Scope } from '../components/Scope.tsx';
import { Libs } from './Service.tsx';
import { TechIcon } from '../components/TechIcon.tsx';
import { Filter, Group, Piece, Pill, Stat } from './secUi.tsx';

const GRAVE = ['MALICIOUS', 'CRITICAL', 'HIGH'];
const sevRank = (sv: string) => { const n = ['MALICIOUS', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].indexOf(sv); return n < 0 ? 9 : n; };
/** The same, in a few words: how many files import it and in how many flows its service ran. */
const reachShort = (l: NonNullable<Sec['ctx']>['libReach'][number]) => (l.reach === 'tests' ? tr('solo pruebas o build') : [l.importers ? plural(l.importers, tr('fichero la importa'), tr('ficheros la importan')) : l.direct ? tr('directa, sin importar') : tr('la trae otra'), l.flows.length ? plural(l.flows.length, tr('flujo la corre'), tr('flujos la corren')) : tr('ningún flujo la corre')].join(' · '));
/** Why a library matters where it is: whether its service's code imports it and whether that service ran in the flows. */
const reachSaid = (l: NonNullable<Sec['ctx']>['libReach'][number]) => `${l.reach === 'tests' ? tr('Solo la usan las pruebas o la compilación (dependencia de desarrollo, configuración de una herramienta): no está en lo que corre.') : l.importers ? tr('La importan {n} ficheros de su código, el primero {file}.', { n: l.importers, file: `${l.imports[0].file}:${l.imports[0].line}` }) : l.direct ? tr('Es directa, pero su código no la importa.') : tr('La trae {via}; su código no la importa.', { via: l.via?.[0] ?? tr('otra') })} ${l.flows.length ? tr('Su servicio corrió en {f}.', { f: l.flows.slice(0, 3).join(', ') + (l.flows.length > 3 ? '…' : '') }) : tr('Ningún flujo corrió su servicio.')}`;

/**
 * Librerías: what to raise first (the grave ones the code imports or loads, with the version that fixes them), then
 * each service with its project and its libraries, in the table its own page has; every vulnerable library by its
 * reach; the supply chain.
 */
export function Libraries({ g, x }: { g: Indexed | null; x: Sec }) {
  const kd = useApi<KnowledgeData>('/api/knowledge'), [open, setOpen] = useState<string | null>(null);
  const reach = (x.ctx?.libReach ?? []).filter((l) => inScope(g, x.scope, l.service));
  const first = reach.filter((l) => (l.reach === 'used' || l.reach === 'imported' || l.reach === 'loaded') && GRAVE.includes(l.severity)).sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || Number(Boolean(b.fixed)) - Number(Boolean(a.fixed)));
  const graveOf = (l: Sec['libs'][number]['l']) => (l.worst.MALICIOUS ?? 0) + (l.worst.CRITICAL ?? 0) + (l.worst.HIGH ?? 0);
  const services = x.libs.filter(({ id }) => inScope(g, x.scope, id)).sort((a, b) => graveOf(b.l) - graveOf(a.l) || b.l.vulnerable - a.l.vulnerable);
  const shut = open && services.some((s) => s.id === open) ? open : null;
  return (
    <>
      <div className="head"><div><h1>{tr('Librerías')}</h1><Lead short={tr('Se arreglan subiendo de versión · revisadas con OSV')}>{tr('Las vulnerabilidades conocidas de las librerías que usa cada servicio, en la versión exacta que resolvió su lockfile, incluidas las que traen otras. La base de datos de OSV se descarga a esta máquina: no sale ni el nombre de una librería.')}</Lead></div></div>
      <div className="fh-band sec-band sec-band4">
        <Stat k={tr('Con vulnerabilidades')} n={x.vulnerable} of={tr('de {n} revisadas', { n: x.checked })} tone={x.vulnerable ? 'warn' : 'ok'} s={x.libs.length ? <SeverityBar counts={x.worst} legend={false} /> : tr('sin revisar todavía')} />
        <Stat k={tr('Graves')} n={x.grave} of={tr('críticas, altas o maliciosas')} tone={x.grave ? 'bad' : 'ok'} />
        <Stat k={tr('Las usa tu código')} n={(x.ctx?.libReach ?? []).filter((l) => l.reach === 'used').length} of={tr('importadas y en los flujos')} tone={(x.ctx?.libReach ?? []).some((l) => l.reach === 'used') ? 'bad' : undefined} s={tr('las primeras que subir')} />
        <Stat k={tr('Con arreglo')} n={x.fixable} of={tr('tienen versión que las corrige')} />
      </div>
      {first.length > 0 && (
        <section className="panel">
          <header><h3>{tr('Sube primero')}</h3><div className="meta faint">{tr('las graves que tu código importa o carga · {n}', { n: first.length })}</div></header>
          <Paged items={first}>{(shown) => (
            <div className="scroll-x"><table className="t sec-t">
              <thead><tr><th style={{ width: '30%' }}>{tr('Librería')}</th><th style={{ width: '22%' }}>{tr('Servicio')}</th><th style={{ width: '11%' }}>{tr('Gravedad')}</th><th>{tr('Por qué importa')}</th><th style={{ width: '13%' }}>{tr('Corrige en')}</th></tr></thead>
              <tbody>{shown.map((l) => (
                <tr key={`${l.service}|${l.name}|${l.version}`}>
                  <td className="two"><code>{l.name}</code><span className="sub mono">{l.version}</span></td>
                  <td className="two"><Piece g={g} id={l.service} /></td>
                  <td className="two"><Pill tone={SEV_TONE[l.severity] === 'err' ? 'err' : 'warn'}>{SEV_WORD[l.severity] ?? l.severity}</Pill></td>
                  <td className="two" title={reachSaid(l)}>{REACH[l.reach].word}<span className="sub">{reachShort(l)}</span></td>
                  <td className="two">{l.fixed ? <span className="sec-fix mono">{l.fixed}</span> : <span className="faint">{tr('sin arreglo publicado')}</span>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}</Paged>
        </section>
      )}
      <section className="panel">
        <header><h3>{tr('Servicio a servicio')}</h3><div className="meta faint">{plural(services.length, tr('servicio'), tr('servicios'))}</div></header>
        {!services.length ? <div className="empty">{tr('Ningún servicio con librerías revisadas todavía: «Revisar las librerías» en la ficha de un servicio las lee.')}</div> : (
          <Paged items={services}>{(shown) => (
            <div className="scroll-x"><table className="t sec-t">
              <thead><tr><th style={{ width: '26%' }}>{tr('Servicio')}</th><th style={{ width: '18%' }}>{tr('Con vulnerabilidades')}</th><th style={{ width: '10%' }}>{tr('Graves')}</th><th style={{ width: '10%' }}>{tr('Con arreglo')}</th><th>{tr('Por gravedad')}</th><th className="r" style={{ width: '16%' }} /></tr></thead>
              <tbody>{shown.map(({ id, l }) => (
                <tr key={id} className={shut === id ? 'sel' : undefined}>
                  <td className="two"><Piece g={g} id={id} /></td>
                  <td className="two"><b className="num">{l.vulnerable}</b> <span className="faint">{tr('de {n}', { n: l.checked })}</span></td>
                  <td className="two">{graveOf(l) ? <Pill tone="err">{graveOf(l)}</Pill> : <span className="faint">0</span>}</td>
                  <td className="two num">{l.fixable}</td>
                  <td className="two"><SeverityBar counts={l.worst} legend={false} /></td>
                  <td className="two r"><button type="button" className="btn sm" aria-expanded={shut === id} onClick={() => setOpen(shut === id ? null : id)}>{shut === id ? tr('Ocultar') : tr('Ver sus librerías')}</button></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}</Paged>
        )}
      </section>
      {g && shut && (() => {
        const n = g.nodes.get(shut);
        return <Libs key={shut} g={g} id={shut} k={kd.data} libs={g.out(shut).filter((f) => f.p === 'depends-on')}
          title={<span className="sec-svc-t">{n && <TechIcon g={g} node={n} size={16} fallback={Server} />}<a className="rowlink" href={href('map', shut, 't', 'libs')}>{n?.name ?? nameOf(g, shut)}</a>{n?.repo && <span className="faint">{tr('proyecto {p}', { p: n.repo })}</span>}</span>} />;
      })()}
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
/** Por alcance: each vulnerable library by whether its service's code imports it and its service ran in the flows, filtered by reach, ten at a time. */
function ByReach({ g, r }: { g: Indexed | null; r: NonNullable<Sec['ctx']>['libReach'] }) {
  const [show, setShow] = useState<'used' | 'imported' | 'loaded' | 'tests' | 'idle' | 'all'>('used');
  const n = (k: string) => r.filter((l) => l.reach === k).length, shown = r.filter((l) => show === 'all' || l.reach === show);
  return (
    <section className="panel">
      <header><h3>{tr('Por alcance')}</h3><Explain as="div" className="meta faint">{tr('si el código la importa y si su servicio corrió en los flujos')}</Explain></header>
      <div className="body" style={{ paddingBottom: 0 }}><Filter label={tr('Qué librerías')} value={show} onChange={setShow} options={[{ key: 'used', label: REACH.used.word, n: n('used') }, { key: 'imported', label: REACH.imported.word, n: n('imported') }, { key: 'loaded', label: REACH.loaded.word, n: n('loaded') }, { key: 'tests', label: REACH.tests.word, n: n('tests') }, { key: 'idle', label: REACH.idle.word, n: n('idle') }, { key: 'all', label: tr('Todas'), n: r.length }]} /></div>
      {!shown.length ? <div className="empty">{tr('Ninguna en este filtro.')}</div> : <Paged key={show} items={shown}>{(page) => <div className="scroll-x"><table className="t sec-t">
        <thead><tr><th style={{ width: '28%' }}>{tr('Librería')}</th><th style={{ width: '20%' }}>{tr('Servicio')}</th><th style={{ width: '12%' }}>{tr('Gravedad')}</th><th>{tr('Alcance')}</th><th style={{ width: '13%' }}>{tr('Corrige en')}</th></tr></thead>
        <tbody>{page.map((l) => (
          <tr key={`${l.service}|${l.name}|${l.version}`}>
            <td className="two"><code>{l.name}</code><span className="sub mono">{l.version}</span></td>
            <td className="two"><Piece g={g} id={l.service} /></td>
            <td className="two"><Pill tone={SEV_TONE[l.severity] === 'err' ? 'err' : SEV_TONE[l.severity] === 'warn' ? 'warn' : 'idle'}>{SEV_WORD[l.severity] ?? l.severity}</Pill></td>
            <td className="two" title={reachSaid(l)}>{REACH[l.reach].word}<span className="sub">{reachShort(l)}</span></td>
            <td className="two">{l.fixed ? <span className="sec-fix mono">{l.fixed}</span> : <span className="faint">{tr('sin arreglo')}</span>}</td>
          </tr>
        ))}</tbody>
      </table></div>}</Paged>}
    </section>
  );
}

const IAC_WORD: Record<string, string> = { CRITICAL: tr('crítica'), HIGH: tr('alta'), MEDIUM: tr('media'), LOW: tr('baja') };
const IAC_TONE: Record<string, string> = { CRITICAL: 't-err', HIGH: 't-err', MEDIUM: 't-warn', LOW: 't-idle' };
/**
 * Infraestructura: what each project's Dockerfiles, compose files, Kubernetes manifests, Helm charts and Terraform let
 * through, by Trivy's config checks and Laru's own for compose; the gravest first, each where it is and how it is fixed.
 */
export function Infra({ c, title = tr('Infraestructura'), g, scope }: { c?: SecurityContext; title?: string; g?: Indexed | null; scope?: Scope }) {
  const [sev, setSev] = useState<'grave' | 'MEDIUM' | 'LOW' | 'all'>('grave');
  if (!c) return <Skeleton lines={8} />;
  const r = c.infra, n = (s2: string) => (r?.issues ?? []).filter((i) => i.severity === s2).length;
  const shown = (r?.issues ?? []).filter((i) => (sev === 'all' || (sev === 'grave' ? i.severity === 'CRITICAL' || i.severity === 'HIGH' : i.severity === sev)) && (!scope || inScope(g ?? null, scope, `${i.repo}:${i.file}`)));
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
              {!shown.length ? <p className="faint">{tr('Ninguna en este filtro.')}</p> : [...Map.groupBy(shown, (i) => i.repo)].map(([repo, list]) => (
                <Group key={repo} title={tr('Proyecto {p}', { p: repo })} n={list.length}>
                  <Paged items={list}>{(page) => <div className="scroll-x"><table className="t sec-t">
                    <thead><tr><th style={{ width: '11%' }}>{tr('Gravedad')}</th><th style={{ width: '34%' }}>{tr('Comprobación')}</th><th>{tr('Cómo se arregla')}</th><th style={{ width: '24%' }}>{tr('Dónde')}</th></tr></thead>
                    <tbody>{page.map((raw, k) => { const i = { ...raw, ...iacText(raw) }; return (
                      <tr key={k}>
                        <td className="two"><Pill tone={IAC_TONE[i.severity] === 't-err' ? 'err' : IAC_TONE[i.severity] === 't-warn' ? 'warn' : 'idle'}>{IAC_WORD[i.severity]}</Pill></td>
                        <td className="two">{i.title}<span className="sub">{i.message}</span></td>
                        <td className="two">{i.resolution ?? <span className="faint">—</span>}<span className="sub mono">{i.id}</span></td>
                        <td className="two"><code>{`${i.file}${i.line ? `:${i.line}` : ''}`}</code></td>
                      </tr>
                    ); })}</tbody>
                  </table></div>}</Paged>
                </Group>
              ))}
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
      <section className="panel">
        {!shown.length ? <div className="body"><p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Nada falta en este filtro.')}</p></div> : <Paged key={`${only}${show}`} items={shown}>{(page) => <div className="scroll-x"><table className="t sec-t">
          <thead><tr><th style={{ width: '14%' }}>{tr('Requisito')}</th><th style={{ width: '27%' }}>{tr('Qué pide')}</th><th style={{ width: '6%' }}>{tr('Nivel')}</th><th style={{ width: '13%' }}>{tr('Estado')}</th><th>{tr('Por qué')}</th></tr></thead>
          <tbody>{page.map((r) => { const t = asvsText(r); return (
            <tr key={r.id}>
              <td className="two"><span className="mono">{r.id}</span><span className="sub">{ASVS_CHAPTER[r.chapter] ?? r.chapter}</span></td>
              <td className="two">{t.title}</td>
              <td className="two">{`L${r.level}`}</td>
              <td className="two"><Pill tone={ASVS_TONE[r.state] === 't-err' ? 'err' : ASVS_TONE[r.state] === 't-ok' ? 'ok' : 'idle'}>{ASVS_WORD[r.state]}</Pill></td>
              <td className="two">{t.why}</td>
            </tr>
          ); })}</tbody>
        </table></div>}</Paged>}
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
        <header><h3>{tr('Aceptados')}</h3><Explain as="div" className="meta faint">{tr('en findings.yaml, el primero el que antes caduca')}</Explain></header>
        <div className="body">
          {!rs.length ? <p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Ningún hallazgo de seguridad aceptado.')}</p>
            : <div className="scroll-x" style={{ margin: '0 -16px' }}><table className="t sec-t">
              <thead><tr><th style={{ width: '22%' }}>{tr('Hallazgo')}</th><th>{tr('Por qué se acepta')}</th><th style={{ width: '15%' }}>{tr('Responde')}</th><th style={{ width: '17%' }}>{tr('Hasta')}</th><th style={{ width: '11%' }}>{tr('Estado')}</th></tr></thead>
              <tbody>{rs.map((r) => (
                <tr key={r.key}>
                  <td className="two">{FINDING[r.type] ?? r.type}<span className="sub mono">{r.key}</span></td>
                  <td className="two">{r.reason}{r.by && <span className="sub">{tr('aceptado por {by}', { by: r.by })}</span>}</td>
                  <td className="two">{r.owner ?? <span className="faint">{tr('sin responsable')}</span>}</td>
                  <td className="two">{r.until ? (r.state === 'active' ? tr('hasta el {until} ({n} días)', { until: r.until, n: r.days ?? 0 }) : tr('hasta el {until}', { until: r.until })) : <span className="faint">{tr('sin fecha')}</span>}</td>
                  <td className="two"><Pill tone={RISK_TONE[r.state] === 't-err' ? 'err' : RISK_TONE[r.state] === 't-warn' ? 'warn' : RISK_TONE[r.state] === 't-ok' ? 'ok' : 'idle'}>{RISK_WORD[r.state]}</Pill></td>
                </tr>
              ))}</tbody>
            </table></div>}
        </div>
      </section>
    </>
  );
}