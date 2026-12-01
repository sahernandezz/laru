/**
 * The parts of a sheet that depend on its class: the application's tabs (lifecycle, modules, how it is built, governance,
 * projects and environments), a flow's start and its computed lists, and what a scenario holds. Each part says where it
 * comes from (declared, extracted, observed, calculated) and nothing here is a number typed by hand.
 */
import { ArrowLeftRight, CircleDashed, Container, Database, Gauge, HardDrive, KeyRound, LifeBuoy, Monitor, Play, Plus, Radio, Rocket, Server, Smartphone, Timer, Trash2, TriangleAlert, Workflow, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { FIDELITY_WORDS, fidelityText, VERDICT_WORDS } from '../lib/fidelity.ts';
import { api, useApi, type Dora, type TraceRow, type TraceStatus, type AppCoverage, type FlowEnvData, type Fidelity, type DerivedInfo, type DocPiece, type EnvSummary, type FlowInfo, type Indexed, type KnowledgeData, type LiveData, type ScenariosData } from '../api.ts';
import { ActionButton, CopyButton, Dot, Lead, Origin, Segmented, Skeleton, Status, type DotState } from '../components/ui.tsx';
import { Donut, jobSpec, SummaryHead, useJob, type Tone } from '../components/Live.tsx';
import { DiagramViewer } from '../components/Viewer.tsx';
import { ServiceEnvMap } from '../components/EnvMap.tsx';
import { AppDebtPanel, GatesPanel } from '../components/Quality.tsx';
import { askFirst } from '../lib/ask.ts';
import { admissionText, ago, dec, ENV_STATE, pct, plural, pieceLabel, piecesLabel, PLATFORM, reasonText, STACK, STAGE, STATUS } from '../lib/es.ts';
import { frontNodes } from '../lib/fronts.ts';
import { href, pageOf } from '../lib/route.ts';
import { noteLevel, PieceFields } from './Docs.tsx';
import { iconOf } from '../lib/pieceMenu.ts';
import { flowDot, lastWord } from './Flows.tsx';
import { Session, Start, type Preset } from './Live.tsx';
import { tr, LOCALE } from '../lib/i18n.ts';
import { Inline } from '../lib/md.tsx';
import { namesPiece, titles } from '../lib/titles.ts';

/**
 * The application's first page: what it is (purpose, users, scope), how it is doing (flows, environments, what the
 * documentation still owes), the flows that need a look and its quality gates, where each service runs, and its
 * modules. In that order: from understanding it, to its state, to the parts.
 */
export function AppSummary({ k, p, g, flows, envs }: { k: KnowledgeData; p: DocPiece; g: Indexed | null; flows?: FlowInfo[]; envs?: EnvSummary[] }) {
  const runnable = (flows ?? []).filter((f) => f.exists);
  const failing = runnable.filter((f) => flowDot(f) === 'err'), passing = runnable.filter((f) => flowDot(f) === 'ok'), idle = runnable.filter((f) => flowDot(f) === 'idle');
  const attention = [...failing, ...idle, ...(flows ?? []).filter((f) => !f.exists)].slice(0, 6);
  // a flow's own env (f-…) is not one of the application's: Overview counts the same way
  const own = (envs ?? []).filter((e) => !/^f-/.test(e.env)), ready = own.filter((e) => e.state === 'ready');
  const covApi = useApi<AppCoverage>('/api/coverage'), cov = covApi.data, reported = cov?.repos.filter((r) => r.reports.length) ?? [];
  // the coverage card follows a measurement wherever it was started, and leads to where it is taken
  const covRepo = reported[0]?.repo ?? cov?.repos[0]?.repo, covJob = useJob(covRepo ? jobSpec('coverage', { repo: covRepo }) : null, covApi.reload);
  const ring = (parts: Array<{ tone: Tone; n: number }>, total: number, running?: boolean) => <Donut size={28} parts={parts} total={total} running={running} />;
  const row = { display: 'flex', alignItems: 'center', gap: 10 } as const;
  return (
    <>
      <PieceFields k={k} p={p} empty={tr('Todavía no se ha escrito qué es este aplicativo.')} />
      <h2 className="section-h" style={{ marginTop: 24 }}>{tr('Cómo va')}</h2>
      <div className="stats">
        <a className="stat" href={href('docs', p.id, 't', 'flows')}><span className="k"><Workflow />{tr('Flujos que pasan')}</span><span className="v" style={row}>{ring([{ tone: 'ok', n: passing.length }, { tone: 'err', n: failing.length }, { tone: 'idle', n: idle.length }], flows?.length ?? 0)}<span>{passing.length}<span className="faint"> / {flows?.length ?? '…'}</span></span></span><span className="s">{failing.length ? `${plural(failing.length, tr('falla'), tr('fallan'))}` : idle.length ? `${plural(idle.length, tr('sin ejecutar'), tr('sin ejecutar'))}` : tr('sin fallos')}</span></a>
        <a className="stat" href={href('envs')}><span className="k"><Container />{tr('Entornos listos')}</span><span className="v" style={row}>{ring([{ tone: 'ok', n: ready.length }], own.length)}<span>{ready.length}<span className="faint"> / {envs ? own.length : '…'}</span></span></span><span className="s">{ready.length ? ready.map((e) => e.env).join(', ') : tr('ninguno levantado')}</span></a>
        <a className="stat" href={href('map')}><span className="k"><Server />{tr('Servicios')}</span><span className="v">{g?.map.nodes.filter((n) => n.type === 'service').length ?? '—'}</span><span className="s">{g ? plural(g.map.repos.length, tr('proyecto leído'), tr('proyectos leídos')) : tr('sin leer el código')}</span></a>
        <a className="stat" href={covRepo ? href('repos', covRepo, 't', 'coverage') : href('repos')}><span className="k"><Gauge />{tr('Cobertura')}</span><span className="v" style={row}>{ring([{ tone: 'ok', n: cov?.lines.covered ?? 0 }], cov?.lines.total ?? 0, covJob.state === 'running')}<span>{covJob.state === 'running' ? tr('Midiendo…') : reported.length ? `${pct(cov!.lines)} %` : '—'}</span></span><span className="s">{!cov ? '…' : reported.length ? tr('{n} de {m} proyectos con informe de cobertura', { n: reported.length, m: cov.repos.length }) : tr('sin informe: «Medir la cobertura» en su proyecto')}</span></a>
      </div>
      {attention.length > 0 && (
        <section className="panel" style={{ marginTop: 16 }}><header><h3>{tr('Flujos que piden una mirada')}</h3><div className="meta"><a className="rowlink" href={href('docs', p.id, 't', 'flows')}>{tr('Todos los flujos ›')}</a></div></header>
          <ul className="feed">{attention.map((f) => {
            const [dot, word] = lastWord(f);
            return <li key={f.slug}><Dot state={dot} /><a className="main rowlink" href={pageOf(f.id)}>{f.title}</a><span className="faint">{word}</span>
              {f.exists && <a className="btn sm" href={href('docs', f.id, 't', 'live')}><Radio />{tr('Probar en vivo')}</a>}</li>;
          })}</ul></section>
      )}
      <div style={{ height: 16 }} />
      <GatesPanel k={k} />
      <h2 className="section-h" style={{ marginTop: 24 }}>{tr('Cómo entrega (DORA)')}</h2>
      <DoraStats app={p.id} />
      <h2 className="section-h" style={{ marginTop: 24 }}>{tr('Dónde corre cada servicio')}</h2>
      <section className="panel"><header><h3>{tr('Servicios por entorno')}</h3><div className="meta"><Origin of="observed" /> · <a className="rowlink" href={href('envs')}>{tr('Entornos ›')}</a></div></header><ServiceEnvMap g={g} envs={envs} limit={12} /></section>
      <h2 className="section-h" style={{ marginTop: 24 }}>{tr('Deuda técnica')}</h2>
      <AppDebtPanel />
      <h2 className="section-h" style={{ marginTop: 24 }}>{tr('Módulos')}</h2>
      <ModuleCards k={k} p={p} />
      <div style={{ height: 16 }} />
      <ReferencedBy k={k} p={p} />
    </>
  );
}

const span = (h?: number) => (h === undefined ? '—' : h < 48 ? tr('{n} h', { n: dec(h) }) : tr('{n} días', { n: dec(Math.round(h / 2.4) / 10) }));
const TAG = 'git tag v1.2.0';
/** What a metric needs before it has a figure, in its place: the same mark as what Laru could not measure, never a bare «—». */
const Needs = ({ children }: { children: ReactNode }) => <span className="v" style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: '6px 0', fontSize: 'var(--t-14)', lineHeight: '20px', fontWeight: 500, color: 'var(--ink-2)' }}><CircleDashed className="lv-gap-i" size={14} aria-hidden="true" style={{ marginTop: 3, flex: 'none' }} />{children}</span>;
const Tag = () => <span className="chips-inline" style={{ marginTop: 4 }}><code>{TAG}</code><CopyButton value={TAG} label={tr('Copiar el comando')} /></span>;
/** The four DORA metrics of the last 90 days, from git and the documentation: nothing typed by hand, and what cannot be told says what it needs. */
function DoraStats({ app }: { app: string }) {
  const d = useApi<Dora>('/api/dora').data;
  if (!d) return <div className="stats"><div className="stat"><Skeleton lines={2} /></div></div>;
  const tags = d.repos.filter((r) => r.source === 'tags').length, pushes = d.repos.filter((r) => r.source === 'pushes').length;
  const none = d.repos.every((r) => r.source === 'none');
  // each `file: job` in words, the first one starting the sentence
  const pipes = d.repos.flatMap((r) => r.pipelines).map((p, i) => p.replace(/^(.+?): (.+)$/, (_, f: string, st: string) => (i ? tr('el paso «{st}» de {f}', { st, f }) : tr('El paso «{st}» de {f}', { st, f }))));
  const restore = (
    <div className="stat"><span className="k" title={tr('Time to restore')}><LifeBuoy />{tr('Tiempo de recuperación')}</span>{d.restoreHours === undefined ? <Needs>{tr('sin postmortems')}</Needs> : <span className="v">{span(d.restoreHours)}</span>}
      <span className="s">{d.restoreHours === undefined ? tr('Escribe un postmortem con su inicio y su recuperación') : tr('mediana de {n} incidentes, según sus postmortems', { n: d.incidents })}</span>
      {d.restoreHours === undefined && <a className="rowlink" href={href('docs', 'new', 'postmortem', app)} style={{ fontSize: 'var(--t-12)', marginTop: 4 }}>{tr('Crear el primero')}</a>}</div>
  );
  // nothing to count from git: one line that says why, and the one command that starts it, instead of three empty cards
  if (none && d.leadTimeHours === undefined && d.changeFailureRate === undefined) return (
    <div className="stats" style={{ gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 1fr)' }}>
      <div className="stat"><span className="k"><Rocket />{tr('Frecuencia, tiempo hasta producción y tasa de fallos')}</span>
        <Needs>{pipes.length ? tr('{pipelines} despliega, pero Laru mide la entrega por las etiquetas de versión de git y no hay ninguna en los últimos {days} días', { pipelines: pipes.join(', '), days: d.days }) : tr('Laru mide la entrega por las etiquetas de versión de git y no hay ninguna en los últimos {days} días', { days: d.days })}</Needs>
        <span className="s">{tr('Etiqueta cada versión que sale:')}</span><Tag /></div>
      {restore}
    </div>
  );
  return (
    <div className="stats" title={tr('Los últimos {days} días, desde git y la documentación', { days: d.days })}>
      <div className="stat"><span className="k"><Rocket />{tr('Frecuencia de despliegue')}</span>{none ? <Needs>{tr('sin etiquetas en {days} días', { days: d.days })}</Needs> : <span className="v">{dec(d.perWeek)}<span className="faint"> {tr('a la semana')}</span></span>}
        <span className="s">{none ? (pipes.length ? tr('{pipelines} despliega, pero no en cada push a su rama, y no hay etiquetas en {days} días: etiqueta cada versión', { pipelines: pipes.join(', '), days: d.days }) : tr('ninguna etiqueta ni pipeline que despliegue en cada push en {days} días: etiqueta cada versión', { days: d.days })) : <>{tr('{n} en {days} días', { n: d.deployments, days: d.days })} · {pushes && !tags ? tr('los pushes que despliega un pipeline') : tr('las etiquetas de cada proyecto')}</>}</span>
        {none && <Tag />}</div>
      <div className="stat"><span className="k" title={tr('Lead time for changes')}><Timer />{tr('Tiempo hasta producción')}</span>{d.leadTimeHours === undefined ? <Needs>{tr('sin etiquetas en {days} días', { days: d.days })}</Needs> : <span className="v">{span(d.leadTimeHours)}</span>}
        <span className="s">{tr('mediana, del commit a la primera etiqueta que lo contiene')}</span>
        {d.leadTimeHours === undefined && <Tag />}</div>
      <div className="stat"><span className="k" title={tr('Change failure rate')}><TriangleAlert />{tr('Tasa de fallos por cambio')}</span>{d.changeFailureRate === undefined ? <Needs>{d.failureSource === 'postmortems' ? tr('ningún despliegue') : tr('sin versiones etiquetadas')}</Needs> : <span className="v">{`${dec(d.changeFailureRate)} %`}</span>}
        {d.changeFailureRate !== undefined && <span className="s">{d.failureSource === 'postmortems' ? tr('{f} de {r} despliegues seguidos de un postmortem', { f: d.failed, r: d.releases }) : tr('{f} de {r} versiones seguidas de un fix o un revert', { f: d.failed, r: d.releases })}</span>}
        {d.changeFailureRate === undefined && d.failureSource !== 'postmortems' && <Tag />}</div>
      {restore}
    </div>
  );
}

/** The modules (or the processes) as cards, each with its note (the smaller of its two) and how many it holds below. */
export function ModuleCards({ k, p, type = 'module' }: { k: KnowledgeData; p: DocPiece; type?: 'module' | 'process' }) {
  const mods = k.pieces.filter((x) => x.parent === p.id && x.type === type);
  if (!mods.length) return <section className="panel"><div className="empty">{tr('Todavía no hay')}{' '}{type === 'module' ? tr('módulos') : tr('procesos')}. <a className="rowlink" href={href('docs', 'new', type, p.id)}>{tr('Crear el primero')}</a></div></section>;
  const nested = (id: string): DocPiece[] => k.pieces.filter((x) => x.parent === id && x.type === type).flatMap((m) => [m, ...nested(m.id)]);
  return (
    <div className="cards">{mods.map((m) => {
      const I = iconOf(m), subs = nested(m.id);
      return (
        <a key={m.id} className="card" href={pageOf(m.id)}>
          <span className="card-h"><I />{m.title}</span>
          <span className="card-s">{m.summary}</span>
          <span className="card-f">{subs.length > 0 && <span className="faint">{type === 'module' ? plural(subs.length, tr('submódulo'), tr('submódulos')) : plural(subs.length, tr('subproceso'), tr('subprocesos'))}</span>}</span>
        </a>
      );
    })}</div>
  );
}

/**
 * «Clientes»: what a person uses, each recognised in the code (a web app, a mobile one, several of either in one project) with the
 * backs it calls and the environments that serve it. «Probar en vivo» lets the person pick any of them; a native app has no
 * address to open, so it is mapped by what it calls.
 */
export function FrontCards({ g, envs }: { g: Indexed | null; envs?: EnvSummary[] }) {
  const fronts = g ? frontNodes(g) : [];
  if (!fronts.length) return <section className="panel"><div className="empty">{tr('No se reconoce ningún cliente (web o móvil) en el código.')}{' '}<a className="rowlink" href={href('repos')}>{tr('Proyectos')}</a></div></section>;
  return (
    <div className="cards">{fronts.map((f) => {
      const I = f.kind === 'mobile' ? Smartphone : Monitor;
      const where = (envs ?? []).filter((e) => e.addresses.some((a) => a.service === f.name && a.kind === 'http'));
      return (
        <div key={f.id} className="card">
          <span className="card-h"><I /><a className="rowlink" href={href('map', f.id)}>{f.name}</a></span>
          <span className="card-s">{f.kind === 'mobile' ? tr('App móvil{p0}', { p0: f.platform ? `, ${PLATFORM[f.platform] ?? f.platform}` : '' }) : tr('Web')}{f.stack ? ` · ${STACK[f.stack] ?? f.stack}` : ''}{f.repo ? ` · ${f.repo}${f.dir && f.dir !== '.' ? `/${f.dir}` : ''}` : ''}</span>
          <span className="card-s">{f.backends.length ? <>{tr('Llama a')}{' '}{f.backends.map((b, i) => <span key={b.id}>{i ? ', ' : ''}<a className="rowlink" href={href('map', b.id)}>{b.name}</a> <span className="faint">({plural(b.endpoints, tr('endpoint'), tr('endpoints'))})</span></span>)}</> : tr('No se le ha visto llamar a ningún servicio.')}</span>
          <span className="card-f">{where.length
            ? where.map((e) => <a key={e.env} className="chip" href={href('live')} title={e.state === 'ready' ? tr('Probar en vivo en {env}', { env: e.env }) : tr('{env} está parado', { env: e.env })}><Dot state={e.state === 'ready' ? 'ok' : 'idle'} />{e.env}</a>)
            : <span className="faint">{f.kind === 'mobile' ? tr('Sin dirección web: se mapea por lo que llama, no se abre en vivo.') : tr('Ningún entorno lo sirve todavía.')}</span>}</span>
        </div>
      );
    })}</div>
  );
}

/** For each kind of piece the application is built from: what exists, or a way to create it. */
export function PieceKinds({ k, p, types, title, origin }: { k: KnowledgeData; p: DocPiece; types: string[]; title: string; origin?: 'declared' | 'derived' }) {
  const byId = new Map(k.pieces.map((x) => [x.id, x]));
  const under = (x: DocPiece): boolean => { for (let c = byId.get(x.parent ?? ''); c; c = byId.get(c.parent ?? '')) if (c.id === p.id) return true; return false; };
  const all = (t: string) => k.pieces.filter((x) => x.type === t && under(x));
  // a kind with nothing in it is not shown (what a piece still owes is in «Lo que debe»; «Añadir» creates one)
  const present = types.filter((t) => all(t).length);
  if (!present.length) return null;
  return (
    <section className="panel"><header><h3>{title}</h3><div className="meta"><Origin of={origin ?? 'declared'} /></div></header>
      <div className="body kinds">{present.map((t) => {
        const I = iconOf({ type: t }), list = all(t);
        return (
          <div key={t} className="kinds-box"><div className="kinds-h"><I /><b>{piecesLabel(t)}</b>{!list.length && k.shapes[t as keyof typeof k.shapes]?.livesIn.includes('application') && <a className="btn sm" href={href('docs', 'new', t, p.id)}><Plus />{tr('Crear')}</a>}</div>
            {list.length ? <ul>{list.map((x) => <li key={x.id}><a className="rowlink" href={pageOf(x.id)}>{x.title}</a> <span className="faint">{STATUS[x.status] ?? x.status}</span></li>)}</ul> : <p className="faint">{tr('Falta')}{' '}{pieceLabel(t).toLowerCase()}.</p>}
          </div>
        );
      })}</div></section>
  );
}

const TRACE: Record<TraceStatus, { label: string; dot: DotState }> = {
  proven: { label: tr('Probado'), dot: 'ok' }, failing: { label: tr('Falla'), dot: 'err' }, 'not-run': { label: tr('Sin ejecutar'), dot: 'idle' },
  'no-spec': { label: tr('Sin archivo spec'), dot: 'queue' }, 'no-flow': { label: tr('Sin flujo'), dot: 'queue' },
};
const TRACE_ORDER: TraceStatus[] = ['failing', 'not-run', 'no-spec', 'no-flow', 'proven'];
/** Each state's tone on the matrix's ring: a criterion with no flow or no spec yet is still to do (blue), not failing. */
const TRACE_TONE: Record<TraceStatus, Tone> = { proven: 'ok', failing: 'err', 'not-run': 'idle', 'no-spec': 'run', 'no-flow': 'run' };

/**
 * The application's traceability matrix: every acceptance criterion (of its Specs and modules) and use case, the flow
 * that proves it, the code tests that name it and how they last went, filtered by where each stands.
 */
export function Traceability({ k }: { k: KnowledgeData }) {
  const rows = useApi<TraceRow[]>('/api/traceability');
  const [show, setShow] = useState<TraceStatus | 'all'>('all');
  const title = (id: string) => k.pieces.find((x) => x.id === id)?.title ?? id;
  const all = rows.data ?? [];
  const n = (s: TraceStatus) => all.filter((r) => r.status === s).length;
  // a test proves a criterion when its name starts with the criterion's words: until one does, the column is noise
  const tested = all.some((r) => r.tests?.length);
  const failing = n('failing');
  return (
    <section className="panel" aria-labelledby="trace-h">
      <header><h3 id="trace-h">{tr('Matriz de trazabilidad')}</h3><div className="meta"><Origin of="observed" /></div></header>
      <Lead short={tr('Qué prueba cada criterio de aceptación y cómo le fue')}>{tr('Cada criterio de aceptación (de las Specs y de los módulos) y cada caso de uso, con el flujo que lo prueba, las pruebas del código que lo nombran (en cualquier lenguaje) y su último resultado.')}</Lead>
      {rows.error ? <div className="empty">{rows.error}</div> : !rows.data ? <div className="body"><Skeleton lines={4} /></div> : !all.length ? <div className="empty">{tr('Ningún criterio de aceptación ni caso de uso escrito todavía: los escriben las Specs y los módulos, cada uno con el flujo que lo prueba.')}</div> : (
        <>
          <SummaryHead total={all.length}
            parts={(['proven', 'failing', 'not-run', 'no-spec', 'no-flow'] as const).map((s) => ({ tone: TRACE_TONE[s], n: n(s), label: s === 'proven' ? undefined : s === 'failing' ? (n(s) === 1 ? tr('falla') : tr('fallan')) : TRACE[s].label.toLowerCase() }))}
            headline={failing ? (failing === 1 ? tr('1 de {all} falla', { all: all.length }) : tr('{n} de {all} fallan', { n: failing, all: all.length })) : n('proven') === all.length ? tr('Los {n} probados', { n: all.length }) : tr('{n} de {all} probados', { n: n('proven'), all: all.length })} />
          {!tested && <p className="api-note">{tr('Ninguna prueba del código nombra estos criterios: llama a la prueba con las palabras del criterio (p. ej. test_ver_los_indicadores…) y aparecerá aquí.')}</p>}
          {/* a filter with one state to pick filters nothing */}
          {TRACE_ORDER.filter(n).length > 1 && <div className="body"><Segmented label={tr('Filtrar por estado')} value={show} onChange={setShow} options={[{ key: 'all' as const, label: tr('Todos ({n})', { n: all.length }) }, ...TRACE_ORDER.filter(n).map((s) => ({ key: s, label: `${TRACE[s].label} (${n(s)})` }))]} /></div>}
          {/* by piece, as the tests by level: each with a ring of its rows, the failing first; a run every row shares is said once */}
          {[...Map.groupBy(all.filter((r) => show === 'all' || r.status === show), (r) => r.piece)].sort(([, a], [, b]) => Math.min(...a.map((r) => TRACE_ORDER.indexOf(r.status))) - Math.min(...b.map((r) => TRACE_ORDER.indexOf(r.status)))).map(([piece, rs]) => {
            const c = (st: TraceStatus) => rs.filter((r) => r.status === st).length, one = rs.every((r) => r.run === rs[0].run && r.at === rs[0].at) ? rs[0] : undefined;
            return (
              <section key={piece} className="link-group" aria-label={title(piece)}>
                <h4><Donut size={16} parts={[{ tone: 'ok', n: c('proven') }, { tone: 'err', n: c('failing') }]} total={rs.length} /><a className="rowlink" href={pageOf(piece)}>{title(piece)}</a> <span className="faint">{plural(rs.length, tr('criterio'), tr('criterios'))}{one?.run ? <> · <a className="rowlink" href={href('runs', one.run)}>{tr('Run {run}', { run: one.run })}</a>{one.at ? ` · ${ago(one.at)}` : ''}</> : null}</span></h4>
                <div className="scroll-x"><table className="t">
                  <thead><tr><th>{tr('Criterio')}</th><th>{tr('Flujo')}</th><th>{tr('Estado')}</th>{tested && <th>{tr('Pruebas del código')}</th>}</tr></thead>
                  <tbody>{[...rs].sort((a, b) => TRACE_ORDER.indexOf(a.status) - TRACE_ORDER.indexOf(b.status)).map((r, i) => (
                    <tr key={i}>
                      <td className="two"><Inline text={r.criterion} /><span className="sub">{r.from === 'usecases' ? tr('Caso de uso') : tr('Criterio de aceptación')}</span></td>
                      <td className="two">{r.flow ? <a className="rowlink" href={pageOf(r.flow)} title={r.flow}>{title(r.flow)}</a> : <span className="pending">{tr('sin flujo')}</span>}</td>
                      <td className="two"><Status state={TRACE[r.status].dot}>{TRACE[r.status].label}</Status>{r.run && !one && <span className="sub nowrap"><a className="rowlink" href={href('runs', r.run)}>{tr('Run {run}', { run: r.run })}</a>{r.at ? ` · ${ago(r.at)}` : ''}</span>}{r.reason && r.status !== 'proven' && <span className="sub">{reasonText(r.reason)}</span>}</td>
                      {tested && <td className="two">{r.tests?.length ? r.tests.map((t) => <span key={`${t.file}:${t.line}`} className="sub mono" title={t.name}><Dot state={t.status === 'passed' ? 'ok' : t.status === 'failed' ? 'err' : 'idle'} /> {t.file}:{t.line}</span>) : <span className="faint">—</span>}</td>}
                    </tr>
                  ))}</tbody>
                </table></div>
              </section>
            );
          })}
        </>
      )}
    </section>
  );
}

/** Projects (repos and folders) and the environments they run in, with the scenarios. */
export function ProjectsEnvs({ k, g, envs }: { k: KnowledgeData; g: Indexed | null; envs?: EnvSummary[] }) {
  const scn = k.pieces.filter((x) => x.type === 'scenario');
  return (
    <>
      <section className="panel" style={{ marginBottom: 16 }}><header><h3>{tr('Servicios por entorno')}</h3><div className="meta"><Origin of="observed" /> · <a className="rowlink" href={href('envs')}>{tr('Entornos ›')}</a></div></header><ServiceEnvMap g={g} envs={envs} /></section>
      <section className="panel"><header><h3>{tr('Proyectos')}</h3><div className="meta"><Origin of="extracted" /></div></header>
        {g?.map.repos.length ? <div className="body scroll-x"><table className="t"><thead><tr><th>{tr('Proyecto')}</th><th>{tr('Rama')}</th><th>{tr('Commit')}</th></tr></thead><tbody>
          {g.map.repos.map((r) => <tr key={r.name}><td><a className="rowlink" href={href('repos', r.name)}>{r.name}</a></td><td className="mono">{r.ref}</td><td className="mono">{r.commit.slice(0, 7)}</td></tr>)}
        </tbody></table></div> : <div className="empty">{tr('Sin mapa todavía.')}{' '}<a className="rowlink" href={href('repos')}>{tr('Proyectos')}</a></div>}
      </section>
      <section className="panel" style={{ marginTop: 16 }}><header><h3>{tr('Entornos')}</h3><div className="meta"><Origin of="observed" /> · <a className="rowlink" href={href('envs')}>{tr('Entornos ›')}</a></div></header>
        {envs?.length ? <div className="body scroll-x"><table className="t"><thead><tr><th>{tr('Entorno')}</th><th>{tr('Estado')}</th><th>{tr('Servicios')}</th></tr></thead><tbody>
          {envs.map((e) => <tr key={e.env}><td><a className="rowlink" href={href('envs', e.env)}>{e.env}</a></td><td>{ENV_STATE[e.state] ?? e.state}</td><td>{e.services.length}</td></tr>)}
        </tbody></table></div> : <div className="empty">{tr('Ningún entorno todavía:')}{' '}<code>laru env init</code>.</div>}
      </section>
      <section className="panel" style={{ marginTop: 16 }}><header><h3>{tr('Escenarios')}</h3><div className="meta"><Origin of="declared" /> · <a className="rowlink" href={href('scenarios')}>{tr('Escenarios ›')}</a></div></header>
        {scn.length ? <ul className="feed">{scn.map((x) => <li key={x.id} className="feed-2 piece-row"><span className="piece-row-h"><a className="rowlink" href={pageOf(x.id)}>{x.title}</a></span>{x.summary && <span className="piece-row-d faint"><Inline text={x.summary} /></span>}</li>)}</ul> : <div className="empty">{tr('Ningún escenario declarado.')}</div>}
      </section>
    </>
  );
}

/** «Lo referencian»: the pieces that name this one, in a field, a relation or a link. */
export function ReferencedBy({ k, p }: { k: KnowledgeData; p: DocPiece }) {
  // named as [[id]], as code (`id`) or bare in its prose: each reads as a link to it
  const has = (v: unknown): boolean => typeof v === 'string' ? namesPiece(v, p.id) : Array.isArray(v) ? v.some(has) : v && typeof v === 'object' ? Object.values(v).some(has) : false;
  const from = k.pieces.filter((x) => x.id !== p.id && (has(x.fields) || has(x.meta) || has(x.relations)));
  return (
    <section className="panel"><header><h3>{tr('Lo referencian')}</h3><div className="meta"><Origin of="derived" /></div></header>
      {from.length ? <ul className="plain body">{from.map((x) => <li key={x.id}><a className="rowlink" href={pageOf(x.id)}>{x.title}</a> <span className="faint">{pieceLabel(x.type)}</span></li>)}</ul> : <div className="empty">{tr('Ninguna pieza la nombra todavía.')}</div>}
    </section>
  );
}

/** The derived diagrams of the application: pick one, look at it, open any box. Nobody writes these, so they are never stale. */
export function Architecture() {
  const list = useApi<DerivedInfo[]>('/api/diagrams');
  const [pick, setPick] = useState<string>();
  const shown = (list.data ?? []).filter((d) => d.id !== 'relations');
  const id = pick ?? shown.find((d) => d.id === 'c4-container')?.id ?? shown[0]?.id;
  if (list.loading && !list.data) return <section className="panel"><div className="body"><Skeleton lines={4} /></div></section>;
  if (!id) return <section className="panel"><div className="empty">{tr('Todavía no se ha leído el código: sin mapa no hay diagramas calculados.')}{' '}<a className="rowlink" href={href('repos')}>{tr('Proyectos › Releer el código')}</a></div></section>;
  return (
    <>
      <div className="chips-row" role="tablist" aria-label={tr('Diagramas calculados')}>
        {shown.map((d) => <button key={d.id} role="tab" aria-selected={d.id === id} className={`chip pick${d.id === id ? ' on' : ''}`} onClick={() => setPick(d.id)}>{d.title}</button>)}
      </div>
      {!shown.some((d) => d.kind === 'deployment') && <p className="faint" style={{ margin: '0 0 12px' }}>{tr('El despliegue se dibuja aquí en cuanto un repo tiene ficheros .tf, manifiestos de Kubernetes o charts de Helm.')}</p>}
      <DiagramViewer id={id} />
    </>
  );
}

/**
 * A flow's start: where it runs, from which scenario, what it needs and how long it may take, and its own environment —
 * an instance of a project env with only what the flow needs, its scenario in and addresses of its own — to provision,
 * play its tests in and remove, from here. The progress is the env's own page.
 */
export function FlowStart({ k, p, flow, envs }: { k: KnowledgeData; p: DocPiece; flow?: FlowInfo; envs?: EnvSummary[] }) {
  const slug = p.id.replace(/^flow:/, '');
  const fe = useApi<FlowEnvData>(`/api/flow-env?flow=${encodeURIComponent(slug)}`);
  const scenario = flow?.scenario ?? (p.meta?.scenario as string | undefined);
  const needs = flow?.needs ?? ([] as string[]).concat(p.meta?.needs ?? []);
  const row = (label: string, v: ReactNode) => <div className="estado-row"><span className="k">{label}</span><div>{v}</div></div>;
  const d = fe.data;
  const busy = d?.op && !d.op.done;
  // while it starts or stops, ask again
  useEffect(() => { if (!busy) return; const t = setInterval(() => fe.reload(), 2500); return () => clearInterval(t); }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  // a flow's own env is an instance of a project env: an app by URL is not one to copy (it runs on its own)
  const bases = (envs ?? []).filter((e) => !/^f-/.test(e.env) && !e.url).map((e) => e.env);
  const urls = (envs ?? []).filter((e) => e.url);
  const [from, setFrom] = useState<string>();
  const base = from ?? d?.base ?? bases[0];
  const state = d?.status?.state;
  const post = (path: string, body: object) => api(path, { method: 'POST', body }).then(() => fe.reload());
  const refused = d?.op?.error && d.op.admission;
  return (
    <section className="panel estado" aria-labelledby="start-h"><header><h3 id="start-h">{tr('Cómo arrancarlo')}</h3><div className="meta"><Origin of="declared" /></div></header>
      {row(tr('Entorno'), d?.exists ? <><a className="rowlink mono" href={href('envs', d.instance)}>{d.instance}</a> — {state === 'ready' ? tr('listo') : state === 'starting' || busy ? tr('levantándose') : state ?? tr('sin levantar')}{d.base ? tr(', derivado de {base}', { base: d.base }) : ''}</>
        : flow?.runsOn ? <><span className="mono">{flow.runsOn.env}</span> ({flow.runsOn.ready ? tr('listo') : tr('se levanta al ejecutar')})</> : tr('el que elijas al ejecutar, o uno propio de este flujo'))}
      {row(tr('Escenario'), scenario ? <a className="rowlink mono" href={pageOf(scenario)}>{scenario}</a> : tr('ninguno: parte de lo que haya'))}
      {row(tr('Necesita'), needs.length ? <span className="chips-inline">{needs.map((n) => <a key={n} className="chip" href={href('map', n)}>{n}</a>)}</span> : tr('nada declarado'))}
      {row(tr('Límite de tiempo'), flow?.timeoutMs ? `${Math.round(flow.timeoutMs / 1000)} s` : tr('el de siempre'))}
      <div className="estado-acts">
        {urls.map((u) => <ActionButton key={u.env} icon={Play} primary={!bases.length} disabled={u.state !== 'ready'} title={u.state === 'ready' ? tr('Juega sus pruebas contra {url}', { url: u.url }) : tr('{url} no responde: arranca la aplicación donde vive', { url: u.url })}
          run={() => askFirst((confirm) => api<{ id: string }>('/api/runs/start', { method: 'POST', body: { env: u.env, flows: [slug], confirm, pwTrace: true } }).then((r) => { location.hash = href('runs', r.id); }), tr('Ejecutar'))}>{tr('Ejecutar en {env}', { env: u.env })}</ActionButton>)}
        {!bases.length ? null : !d?.exists || state === 'absent' ? <>
          {bases.length > 1 && <label className="faint">{tr('Derivarlo de')}{' '}<select value={base} onChange={(e) => setFrom(e.target.value)}>{bases.map((b) => <option key={b}>{b}</option>)}</select></label>}
          <ActionButton icon={Play} primary run={() => post('/api/flow-env/up', { flow: slug, from: base })} done={() => tr('Levantando el entorno de este flujo')}>{tr('Aprovisionar su entorno')}</ActionButton>
        </> : <>
          {scenario && state === 'ready' && <ActionButton icon={Play} run={() => askFirst((confirm) => api('/api/scenarios/apply', { method: 'POST', body: { name: scenario, env: d.instance, confirm: confirm || true } }), tr('Aplicar'))} done={() => tr('Escenario aplicado')}>{tr('Aplicar el escenario')}</ActionButton>}
          {state === 'ready' && <ActionButton icon={Play} primary run={() => askFirst((confirm) => api('/api/runs/start', { method: 'POST', body: { env: d.instance, flows: [slug], confirm } }), tr('Ejecutar'))} done={() => tr('Jugando el flujo en su entorno')}>{tr('Ejecutar sus pruebas aquí')}</ActionButton>}
          <ActionButton icon={Trash2} run={() => post('/api/flow-env/down', { flow: slug })} done={() => tr('Desaprovisionando')}>{tr('Desaprovisionar')}</ActionButton>
          <a className="btn" href={href('envs', d.instance)}>{tr('Ver su entorno')}</a>
        </>}
      </div>
      {refused && <div className="notice" role="alert" style={{ margin: '0 16px 12px' }}><div><b>{tr('No se levantó.')}</b> {admissionText(d!.op!.admission!, d!.instance)}
        {d!.op!.admission!.offer && <> <ActionButton icon={Play} sm run={() => post('/api/flow-env/up', { flow: slug, from: base, stopOffered: true })}>{tr('Parar {env} y seguir', { env: d!.op!.admission!.offer!.env })}</ActionButton></>}</div></div>}
      {d?.op?.error && !refused && <div className="notice" role="alert" style={{ margin: '0 16px 12px' }}><div><b>{tr('No se pudo.')}</b> <span className="mono">{d.op.error}</span></div></div>}
      {bases.length > 0 && <p className="faint" style={{ margin: '4px 16px 12px' }}>{tr('Es una instancia de')}{' '}{bases.join(' o ')}{' '}{tr('entera (la aplicación llama a más servicios de los que el flujo nombra), con direcciones propias en 127.0.0.1; tu')}{' '}{bases[0]}{' '}{tr('no se toca salvo que confirmes pararlo para que quepa.')}</p>}
      {urls.length > 0 && <p className="faint" style={{ margin: '4px 16px 12px' }}>{tr('En una aplicación por URL la traza es lo que da el navegador: cada petición de la página y lo que dice en su consola.')}</p>}
    </section>
  );
}

/**
 * «Probar en vivo», inside the flow it is about: start a session with this flow's scenario on its own environment (or one
 * that is up), use the application and read, act by act, what each click provokes. Saved, the session is a run.
 */
export function FlowLive({ p, flow, g, sid }: { p: DocPiece; flow?: FlowInfo; g: Indexed | null; sid?: string }) {
  const slug = p.id.replace(/^flow:/, '');
  const fe = useApi<FlowEnvData>(`/api/flow-env?flow=${encodeURIComponent(slug)}`);
  const own = fe.data?.exists && fe.data.status?.state === 'ready' ? fe.data.instance : undefined;
  const scenario = flow?.scenario ?? (p.meta?.scenario as string | undefined);
  const preset: Preset = { flow: slug, title: tr('Probar «{title}»', { title: p.title }), scenario, env: own, to: (id) => href('docs', p.id, 't', 'live', id) };
  if (sid) return <><p style={{ margin: '0 0 12px' }}><a className="rowlink" href={href('docs', p.id, 't', 'live')}>{tr('‹ Sesiones de este flujo')}</a></p><Session id={sid} g={g} embedded /></>;
  return (
    <>
      <Lead short={tr('Usa la app con los datos de este flujo y mira cada salto')} className="bare">{tr('Usa el aplicativo con los datos de este flujo y mira, mientras lo haces, cada salto que provoca: de servicio en servicio, en las bases y en las colas. Al parar, la sesión queda guardada como un run de «')}{p.title}».</Lead>
      <Start preset={preset} />
    </>
  );
}

/** The computed lists of a flow: the services and endpoints its last run reached, and its spec by name and line. */
export function FlowLists({ p, flow }: { p: DocPiece; flow?: FlowInfo }) {
  const live = useApi<LiveData>(`/api/live?id=${encodeURIComponent(p.id)}`);
  const eps = flow?.last?.endpoints ?? [];
  return (
    <>
      <section className="panel"><header><h3>{tr('Servicios y endpoints que toca')}</h3><div className="meta"><Origin of="observed" /></div></header>
        {flow?.last ? (
          <div className="body">
            <p className="chips-inline">{flow.last.nodes.map((n) => <a key={n} className="chip" href={href('map', n)}>{n}</a>)}</p>
            {eps.length ? <div className="scroll-x"><table className="t"><thead><tr><th>{tr('Endpoint')}</th><th>{tr('Pasos')}</th><th>{tr('Resultado')}</th></tr></thead><tbody>
              {eps.map((e) => <tr key={e.id}><td className="mono">{e.id.replace(/^ep:/, '')}</td><td>{e.steps.map((s) => s + 1).join(', ')}</td><td><Status state={e.ok ? 'ok' : 'err'}>{e.ok ? tr('bien') : tr('con error')}</Status></td></tr>)}
            </tbody></table></div> : <p className="faint">{tr('Su último run no llegó a ningún endpoint dentro de un paso.')}</p>}
          </div>
        ) : <div className="empty">{tr('Nunca corrió: lo que toca se sabrá con su primer run.')}</div>}
      </section>
      <section className="panel" style={{ marginTop: 16 }}><header><h3>{tr('Pruebas de este flujo')}</h3><div className="meta"><Origin of="extracted" /></div></header>
        {live.loading && !live.data ? <div className="body"><Skeleton lines={3} /></div> : !live.data?.tests.length ? <div className="empty">{tr('Sin fichero de pruebas.')}</div> : (
          <div className="body">{live.data.tests.map((t) => (
            <div key={t.file}><p className="faint mono small">{t.file}</p><ul className="cases">{t.cases.map((c) => <li key={c.line}>{c.name} <span className="mono faint">:{c.line}</span></li>)}</ul></div>
          ))}</div>
        )}
      </section>
      {live.data && live.data.deviations.length > 0 && (
        <section className="panel" style={{ marginTop: 16 }}><header><h3>{tr('Desviaciones conocidas')}</h3><div className="meta"><Origin of="extracted" />{' '}{tr('· lo que la aplicación hace distinto de lo documentado')}</div></header>
          <ul className="body cases">{live.data.deviations.map((d) => <li key={d.line}>{d.text} <span className="mono faint">:{d.line}</span></li>)}</ul></section>
      )}
    </>
  );
}

/** What a scenario adds to its declared sections: who uses it, and whether it is ready. */
export function ScenarioExtras({ k, p, envs }: { k: KnowledgeData; p: DocPiece; envs?: EnvSummary[] }) {
  const users = k.pieces.filter((x) => x.type === 'flow' && ([] as string[]).concat(x.meta?.scenario ?? []).includes(p.id));
  const ran = (envs ?? []).filter((e) => e.state !== 'absent');
  const exclusive = String(p.meta?.exclusive) === 'true' || (p.fields.restart as string[] | undefined)?.length || (p.fields.mocks as unknown[] | undefined)?.length || (p.fields.faults as unknown[] | undefined)?.length;
  return (
    <>
      <section className="panel"><header><h3>{tr('Estado en cada entorno')}</h3><div className="meta"><Origin of="observed" /> · <a className="rowlink" href={href('scenarios')}>{tr('Escenarios ›')}</a></div></header>
        <p className="faint" style={{ padding: '0 16px' }}>{exclusive ? tr('Es exclusivo: necesita el entorno entero, así que en un run corre solo, al final, restaurado desde su instantánea.') : tr('Se siembra: en un run cada flujo juega su preparación con sus propios nombres, sin restaurar nada, junto a los demás.')}</p>
        {!envs ? <div className="body"><Skeleton lines={2} /></div> : !ran.length ? <div className="empty">{tr('Ningún entorno se ha levantado.')}</div>
          : <div className="body scroll-x"><table className="t"><thead><tr><th>{tr('Entorno')}</th><th>{tr('Estado')}</th><th>{tr('Cómo se pone')}</th><th>{tr('Se repite en')}</th><th>{tr('Qué conserva')}</th></tr></thead><tbody>{ran.map((e) => <ScenarioInEnv key={e.env} env={e.env} id={p.id} />)}</tbody></table></div>}
      </section>
      <section className="panel" style={{ marginTop: 16 }}><header><h3>{tr('Flujos que lo usan')}</h3><div className="meta"><Origin of="derived" /></div></header>
        {users.length ? <ul className="plain body">{users.map((f) => <li key={f.id}><a className="rowlink" href={pageOf(f.id)}>{f.title}</a></li>)}</ul> : <div className="empty">{tr('Ningún flujo parte de este escenario.')}</div>}</section>
    </>
  );
}

function ScenarioInEnv({ env, id }: { env: string; id: string }) {
  const sc = useApi<ScenariosData>(`/api/scenarios?env=${encodeURIComponent(env)}`);
  const st = sc.data?.scenarios.find((s) => `scn:${s.slug}` === id)?.state;
  const secs = (ms?: number) => (ms === undefined ? '—' : `${(ms / 1000).toLocaleString(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`);
  return (
    <tr><td><a className="rowlink mono" href={href('envs', env)}>{env}</a></td>
      <td>{!sc.data ? '…' : !st ? tr('sin preparar') : st.broken ? <span className="pending">{tr('roto')}</span> : tr('preparado')}</td>
      <td>{!st || st.broken ? '—' : st.mode === 'snapshot' ? tr('desde instantáneas') : tr('jugando su preparación')}</td>
      <td className="mono">{secs(st?.applyMs ?? st?.ms)}</td>
      <td className="wrap">{!st || st.broken ? '—' : [st.touched.length ? tr('escribe en {join}', { join: st.touched.join(', ') }) : tr('no escribe'), st.keeps.length ? tr('{join} sin instantánea: conservan lo de antes', { join: st.keeps.join(', ') }) : ''].filter(Boolean).join('; ')}</td></tr>
  );
}

export const LEVEL_WORD: Record<string, string> = { compose: tr('el compose'), app: tr('aplicativo'), env: tr('entorno'), service: tr('servicio'), flows: tr('flujos'), personal: 'personal' };

export { noteLevel };

const VERDICT_DOT: Record<string, DotState> = { igual: 'ok', aceptado: 'idle', distinto: 'err', 'sin referencia': 'queue', 'no aplica': 'idle', 'sin dato': 'queue' };

/**
 * An env against what the infrastructure declares of production: each aspect with its verdict. A difference accepted on
 * purpose shows its reason; what no source says is marked as having no reference, never as equal.
 */
export function FidelityTable({ env, compact, here }: { env: string; compact?: boolean; here?: string }) {
  const f = useApi<Fidelity>(`/api/fidelity?env=${encodeURIComponent(env)}`);
  if (f.loading && !f.data) return <div className="body"><Skeleton lines={3} /></div>;
  if (f.error || !f.data) return <div className="empty">{/never been started/.test(f.error ?? '') ? tr('{env} todavía no se ha levantado: su fidelidad se lee de lo que corre.', { env }) : f.error}</div>;
  const noRef = f.data.rows.filter((r) => r.verdict === 'sin referencia').length;
  const rows = f.data.rows.filter((r) => r.prod !== '—' && r.verdict !== 'sin referencia' && (!compact || r.verdict === 'distinto' || r.verdict === 'aceptado'));
  if (!rows.length) return <div className="empty">{compact ? tr('Todo lo que producción declara coincide con este entorno.') : tr('Nada que contrastar todavía: declara aspectos de producción en la infraestructura.')}</div>;
  return (
    <div className="body scroll-x"><table className="t fidelity">
      <thead><tr><th>{tr('Quién')}</th><th>{tr('Aspecto')}</th><th>{tr('Producción')}</th><th>{tr('Este entorno')}</th><th>{tr('Veredicto')}</th></tr></thead>
      <tbody>{rows.map((r, i) => (
        <tr key={i}><td className="mono" style={{ overflowWrap: 'normal', whiteSpace: 'nowrap' }}>{r.name}</td><td>{FIDELITY_WORDS[r.aspect ?? ''] ?? r.aspect ?? r.kind}</td><td className="wrap">{r.prod !== null && r.prod !== undefined ? <><Inline text={fidelityText(r.prod)} />{r.source && r.source !== here && <span className="sub">{tr('lo dice')}{' '}{titles.has(r.source) ? <a className="rowlink" href={pageOf(r.source)} title={r.source}>{titles.get(r.source)}</a> : <span className="mono">{r.source}</span>}</span>}</> : <span className="faint">{tr('sin referencia')}</span>}</td><td className="wrap"><Inline text={fidelityText(r.local)} /></td>
          <td><Status state={VERDICT_DOT[r.verdict ?? 'sin referencia']}>{VERDICT_WORDS[r.verdict ?? ''] ?? r.verdict}</Status>{r.accepted && <div className="faint small">{r.accepted.reason}{r.accepted.until ? tr('. Hasta el {until}', { until: r.accepted.until }) : ''}</div>}</td></tr>
      ))}</tbody>
    </table>{noRef > 0 && <p className="faint small" style={{ marginTop: 8 }}>{plural(noRef, tr('aspecto de este entorno'), tr('aspectos de este entorno'))}{' '}{tr('sin referencia de producción: no se comparan hasta que la infraestructura los declare.')}</p>}</div>
  );
}

/** The infrastructure sheet's contrast: every env that has run, one table each. */
export function FidelityByEnv({ envs, here }: { envs?: EnvSummary[]; here?: string }) {
  // a flow's own env (f-<flow>) is a copy of another: its table would repeat that one's
  const ran = (envs ?? []).filter((e) => e.state !== 'absent' && !e.env.startsWith('f-'));
  return (
    <section className="panel"><header><h3>{tr('Fidelidad')}</h3><div className="meta"><Origin of="derived" />{' '}{tr('· cada aspecto declarado frente a cada entorno')}</div></header>
      {!envs ? <div className="body"><Skeleton lines={3} /></div> : !ran.length ? <div className="empty">{tr('Ningún entorno se ha levantado:')}{' '}<code>laru up</code>.</div>
        : ran.map((e) => <div key={e.env}><h4 style={{ margin: '12px 16px 0' }}>{e.env}</h4><FidelityTable env={e.env} here={here} /></div>)}
    </section>
  );
}
