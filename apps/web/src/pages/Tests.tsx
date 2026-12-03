/**
 * «Pruebas», an area of its own as «Seguridad»: its menu on the left, each part on the right. Resumen says what kinds of
 * test there are and how the application stands on each; then each kind on its own page, the whole application's: what
 * the sheets say piece by piece, together.
 */
import { FlaskConical } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { useApi, type AppCoverage, type DocPiece, type EnvSummary, type Finding, type Indexed, type KnowledgeData, type MapNode, type RunInfo, type SystemHealth, type TestFeature } from '../api.ts';
import { ContractCheck } from '../components/Contract.tsx';
import { FeatureList } from '../components/FeatureList.tsx';
import { SectionMap } from '../components/SectionMap.tsx';
import { jobSpec, useJob } from '../components/Live.tsx';
import { GatesPanel, SloMeters } from '../components/Quality.tsx';
import { RunBox, TestLevels, TestsSummary, useTestRuns, type LiveTest } from '../components/TestList.tsx';
import { Dot, Lead, Skeleton } from '../components/ui.tsx';
import { ago, FINDING, plural, RUN_DOT, RUN_PHASE, RUN_STATUS } from '../lib/es.ts';
import { findingHome, href, pageOf } from '../lib/route.ts';
import { SCREEN_FINDINGS, TEST_FEATURE_GROUP, TEST_FEATURES, TEST_FINDINGS, TEST_PARTS } from '../lib/testParts.ts';
import { tr } from '../lib/i18n.ts';
import { TestPlanLoad } from './Docs.tsx';
import { FlowsHub } from './FlowsHub.tsx';
import { CoveragePanel, MutationPanel } from './Repos.tsx';
import { ChangesBar } from './Runs.tsx';
import { Traceability } from './Sheets.tsx';
import { inScope, ScopeBar, type Scope } from '../components/Scope.tsx';
import { FindingTable } from './secUi.tsx';

const Head = ({ title, short, children }: { title: string; short: string; children: ReactNode }) => <div className="head"><div><h1>{title}</h1><Lead short={short}>{children}</Lead></div></div>;
const Empty = ({ children }: { children: ReactNode }) => <section className="panel"><div className="empty">{children}</div></section>;

export function Tests({ g, parts }: { g: Indexed | null; parts: string[] }) {
  const at = TEST_PARTS.find((p) => p.key === parts[0])?.key ?? 'summary';
  const kd = useApi<KnowledgeData>('/api/knowledge'), fs = useApi<TestFeature[]>('/api/tests/summary'), fl = useApi<Finding[]>('/api/findings');
  const k = kd.data, findings = (fl.data ?? []).filter((f) => !f.accepted);
  // what each part of the menu has to resolve
  const bad = (part: string) => (part === 'findings' ? findings.filter((f) => TEST_FINDINGS.includes(f.type)).length : part === 'summary' || part === 'gates' ? 0 : (fs.data ?? []).filter((f) => f.state === 'problems' && TEST_FEATURES[f.key]?.part === part).reduce((n, f) => n + (f.n ?? 0), 0));
  const part = (): ReactNode => {
    if (at === 'summary') return <Summary g={g} fs={fs.data} error={fs.error} />;
    if (!k) return <Skeleton lines={8} />;
    if (at === 'gates') return <><Head title={tr('Quality gates')} short={tr('Las reglas que cada cambio debe pasar')}>{tr('Los errores de la documentación y cada política de laru.yaml, medidos con lo último que Laru guardó en esta máquina: lo mismo que dice laru gate.')}</Head><GatesPanel k={k} /></>;
    if (at === 'findings') return <Findings g={g} k={k} fs={findings.filter((f) => TEST_FINDINGS.includes(f.type))} loading={!fl.data} title={tr('Desacuerdos')} short={tr('Lo que las pruebas vieron y no coincide')}>{tr('Lo que los flujos, las pruebas y los runs vieron y no coincide con el contrato, con lo aprobado o consigo mismo. Lo de seguridad está en Seguridad.')}</Findings>;
    if (at === 'screens') return <Findings g={g} k={k} fs={findings.filter((f) => SCREEN_FINDINGS.includes(f.type))} loading={!fl.data} title={tr('Pantallas')} short={tr('Accesibilidad, rendimiento y regresión visual')}>{tr('Lo que axe-core, las métricas web (LCP, CLS, INP) y la comparación con las capturas aprobadas encontraron en las páginas de los flujos, en su último run.')}</Findings>;
    if (at === 'flows') return <FlowsHub k={k} />;
    if (at === 'trace') return <><Head title={tr('Trazabilidad')} short={tr('Cada criterio, con el flujo que lo prueba')}>{tr('Cada criterio de aceptación y cada caso de uso escritos, con el flujo o la prueba que lo demuestra y cómo le fue la última vez.')}</Head><Traceability k={k} /></>;
    if (at === 'code') return <Code g={g} />;
    if (at === 'coverage' || at === 'mutation') return <Projects g={g} kind={at} />;
    if (at === 'contracts') return <Contracts k={k} />;
    return <Load k={k} />;
  };
  return (
    <div className="with-docs-menu">
      <nav className="docs-menu" aria-label={tr('Pruebas')}>
        <p className="docs-menu-t"><FlaskConical aria-hidden="true" /><span><small>{tr('Sección')}</small>{tr('Pruebas')}</span></p>
        {TEST_PARTS.map((p, i) => (
          <Fragment key={p.key}>
            {p.group !== TEST_PARTS[i - 1]?.group && <h4>{p.group}</h4>}
            <a href={p.key === 'summary' ? href('tests') : href('tests', p.key)} aria-current={at === p.key ? 'page' : undefined}>
              <p.icon aria-hidden="true" /><span className="ellipsis">{p.label}</span>{bad(p.key) ? <span className="n num">{bad(p.key)}</span> : null}
            </a>
          </Fragment>
        ))}
      </nav>
      <div className="page">{part()}</div>
    </div>
  );
}

/** Resumen: what the changes touch, the architecture with its quality, every kind of test with its state, and the last runs. */
function Summary({ g, fs, error }: { g: Indexed | null; fs?: TestFeature[]; error?: string }) {
  const sys = useApi<SystemHealth | null>(g ? '/api/system' : null).data;
  return (
    <>
      <Head title={tr('Pruebas')} short={tr('Qué se prueba, cómo y cómo está')}>{tr('Todo lo que prueba el aplicativo en un sitio: los flujos de punta a punta, las pruebas del código, los contratos, la carga y las pantallas. «Cumple» exige que haya corrido y no quede nada abierto.')}</Head>
      <ChangesBar />
      {g && sys && <SectionMap g={g} sys={sys} capa="calidad" title={tr('El diagrama de pruebas')} />}
      {error ? <div className="notice" role="alert">{error}</div> : !fs ? <Skeleton lines={8} /> : <FeatureList fs={fs} words={TEST_FEATURES} groups={TEST_FEATURE_GROUP} screen="tests" title={tr('Qué se prueba y cómo está')} />}
      <LastRuns />
    </>
  );
}

function LastRuns() {
  const runs = useApi<RunInfo[]>('/api/runs').data;
  if (!runs?.length) return null;
  return (
    <section className="panel" aria-labelledby="tests-runs">
      <header><h3 id="tests-runs">{tr('Últimos runs')}</h3><div className="meta"><a className="more" href={href('runs')}>Runs</a></div></header>
      <ul className="feed">{runs.slice(0, 5).map((r) => (
        <li key={r.id}><Dot state={RUN_DOT[r.status] ?? 'idle'} />
          <a className="main rowlink" href={href('runs', r.id)} title={r.flows.join(', ')}><span className="mono">#{r.id}</span>{' '}{r.kind === 'session' ? (r.title ?? tr('Sesión en vivo')) : r.flows.join(', ')}<span className="sr-only">, {r.phase === 'done' ? RUN_STATUS[r.status] : RUN_PHASE[r.phase]}</span></a>
          <span className="when">{ago(r.startedAt)}</span></li>
      ))}</ul>
    </section>
  );
}

/** Findings by type, the most first, each a link to where it is fixed. */
function Findings({ g, k, fs, loading, title, short, children }: { g: Indexed | null; k: KnowledgeData; fs: Finding[]; loading: boolean; title: string; short: string; children: ReactNode }) {
  // one project or service at a time, when there are many: forty services of findings are no list to read
  const [scope, setScope] = useState<Scope>({}), scoped = Boolean(scope.project || scope.service);
  const groups = [...Map.groupBy(fs.filter((f) => inScope(g, scope, f.subject)), (f) => f.type)].sort((a, b) => b[1].length - a[1].length);
  return (
    <>
      <ScopeBar g={g} value={scope} onChange={setScope} />
      <Head title={title} short={short}>{children}</Head>
      {loading ? <Skeleton lines={6} /> : !groups.length ? <Empty>{scoped ? tr('Nada abierto en esta parte del aplicativo.') : tr('Nada abierto.')}</Empty> : groups.map(([type, list]) => (
        <section key={type} className="panel sec-block">
          <header><h3>{FINDING[type] ?? type}</h3><div className="meta faint">{plural(list.length, tr('abierto'), tr('abiertos'))}</div></header>
          <FindingTable g={g} fs={list} href={(f) => findingHome(type, [f.subject], (id) => Boolean(g?.nodes.has(id)), k.pieces)} />
        </section>
      ))}
    </>
  );
}

/** Every service's own tests by level, run again from here. */
function Code({ g }: { g: Indexed | null }) {
  const svcs = g?.map.nodes.filter((n) => n.type === 'service' && n.repo) ?? [];
  return (
    <>
      <Head title={tr('Pruebas de código')} short={tr('Las de cada servicio y cómo les fue')}>{tr('Lo que comprueban las pruebas automáticas de cada servicio y cómo les fue la última vez, según el informe de su herramienta o el que Laru pide al ejecutarlas desde aquí.')}</Head>
      {!svcs.length ? <Empty>{tr('Ningún servicio tiene pruebas leídas')}</Empty> : svcs.map((n) => <ServiceCode key={n.id} n={n} />)}
    </>
  );
}
function ServiceCode({ n }: { n: MapNode }) {
  const t = useApi<LiveTest[]>(`/api/service-tests?id=${encodeURIComponent(n.id)}`), files = t.data ?? [];
  const runs = useTestRuns(files.map((x) => x.file), t.reload);
  return (
    <section className="panel sec-block">
      <header><h3><a className="rowlink" href={href('map', n.id, 't', 'tests')}>{n.name}</a></h3><div className="meta faint">{plural(files.reduce((s, x) => s + x.count, 0), tr('prueba'), tr('pruebas'))}</div></header>
      {t.error ? <div className="empty">{t.error}</div> : !t.data ? <div className="body"><Skeleton lines={3} /></div> : !files.length ? <div className="empty">{tr('No hay pruebas bajo su carpeta.')}</div>
        : <><TestsSummary files={files} runs={runs} /><RunBox files={files} runs={runs} /><TestLevels files={files} runs={runs} /></>}
    </section>
  );
}

/** Every project's coverage, or its mutation testing. */
function Projects({ g, kind }: { g: Indexed | null; kind: 'coverage' | 'mutation' }) {
  const repos = g?.map.repos.map((r) => r.name) ?? [];
  return (
    <>
      {kind === 'coverage'
        ? <Head title={tr('Cobertura')} short={tr('Qué líneas ejecutan las pruebas de cada proyecto')}>{tr('Cuánto del código de cada proyecto ejecutan sus pruebas, por el informe de cada build, y cuánto de lo que cambió.')}</Head>
        : <Head title={tr('Mutación')} short={tr('Si las pruebas detectan errores metidos a propósito')}>{tr('Cuántos de los errores que la herramienta de cada lenguaje mete en lo que cambió detectan las pruebas de cada proyecto.')}</Head>}
      {!repos.length ? <Empty>{tr('Todavía no se ha leído el código')}</Empty> : repos.map((r) => <div key={r} className="sec-block"><h2 className="section-h"><a className="rowlink" href={href('repos', r, 't', 'coverage')}>{r}</a></h2>{kind === 'coverage' ? <Coverage repo={r} /> : <MutationPanel repo={r} />}</div>)}
    </>
  );
}
function Coverage({ repo }: { repo: string }) {
  const c = useApi<AppCoverage>(`/api/coverage?repo=${encodeURIComponent(repo)}`), job = useJob(jobSpec('coverage', { repo }), c.reload);
  return <CoveragePanel cov={c.data?.repos[0]} repo={repo} job={job} />;
}

const Titled = ({ p, children }: { p: DocPiece; children: ReactNode }) => <div className="sec-block"><h2 className="section-h"><a className="rowlink" href={pageOf(p.id)}>{p.title}</a></h2>{children}</div>;

/** Every contract's operations, tested against an env. */
function Contracts({ k }: { k: KnowledgeData }) {
  const envs = useApi<EnvSummary[]>('/api/envs').data, cs = k.pieces.filter((p) => p.type === 'contract' && p.status !== 'deprecated');
  return (
    <>
      <Head title={tr('Contratos')} short={tr('Cada operación, frente a lo que responde de verdad')}>{tr('Cada operación de cada contrato, enviada a un entorno en marcha: si responde con los códigos y la forma que el contrato dice.')}</Head>
      {!cs.length ? <Empty>{tr('Todavía no hay contratos escritos.')}</Empty> : cs.map((p) => <Titled key={p.id} p={p}><ContractCheck p={p} envs={envs} /></Titled>)}
    </>
  );
}

/** Every test plan's load rows and every infrastructure piece's SLOs. */
function Load({ k }: { k: KnowledgeData }) {
  const plans = k.pieces.filter((p) => p.type === 'test-plan'), infra = k.pieces.filter((p) => p.type === 'infrastructure');
  return (
    <>
      <Head title={tr('Carga y SLO')} short={tr('Cuánto aguanta, y lo que promete')}>{tr('Cada prueba de carga con lo que midió k6 frente a su presupuesto, y cada SLO con lo que vieron los últimos runs.')}</Head>
      {!plans.length && !infra.length && <Empty>{tr('Sin planes de prueba ni SLO escritos.')}</Empty>}
      {plans.map((p) => <Titled key={p.id} p={p}><TestPlanLoad id={p.id} /></Titled>)}
      {infra.map((p) => <Titled key={p.id} p={p}><SloMeters id={p.id} /></Titled>)}
    </>
  );
}
