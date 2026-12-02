/**
 * «Infraestructura»: how the application is deployed, an area of its own as «Seguridad» and «Pruebas». Where production
 * runs, how a change reaches it and how it is watched; never Laru's own envs (those are «Entornos»).
 */
import { CloudCog, ShieldCheck } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { useApi, type DeployFeature, type DocPiece, type ImageAudit, type KnowledgeData, type SecurityContext } from '../api.ts';
import { FeatureList } from '../components/FeatureList.tsx';
import { Count, jobSpec, LiveAction, SeverityBar, SEVERITIES, useJob } from '../components/Live.tsx';
import { Lead, Skeleton } from '../components/ui.tsx';
import { DiagramViewer } from '../components/Viewer.tsx';
import { ago, findingText, plural, SEVERITY } from '../lib/es.ts';
import { Inline } from '../lib/md.tsx';
import { INFRA_FEATURE_GROUP, INFRA_FEATURES, INFRA_PARTS } from '../lib/infraParts.ts';
import { href, pageOf } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';
import { DeliveryPanel, DeploymentPanel, FieldView, InfraCostPanel, PieceFields, ReleaseLive, RunbookLive, SloLive, useDeployment } from './Docs.tsx';
import { Infra as Config } from './Security.tsx';
import { DoraStats } from './Sheets.tsx';

const Head = ({ title, short, children }: { title: string; short: string; children: ReactNode }) => <div className="head"><div><h1>{title}</h1><Lead short={short}>{children}</Lead></div></div>;
const Empty = ({ children }: { children: ReactNode }) => <section className="panel sec-block"><div className="empty">{children}</div></section>;

export function Infra({ parts }: { parts: string[] }) {
  const at = INFRA_PARTS.find((p) => p.key === parts[0])?.key ?? 'summary';
  const kd = useApi<KnowledgeData>('/api/knowledge'), fs = useApi<DeployFeature[]>('/api/deploy/summary');
  const k = kd.data, pieces = (k?.pieces ?? []).filter((p) => p.type === 'infrastructure' && p.status !== 'deprecated'), app = k?.pieces.find((p) => p.type === 'application');
  const bad = (part: string) => (fs.data ?? []).filter((f) => f.state === 'problems' && INFRA_FEATURES[f.key]?.part === part).reduce((n, f) => n + (f.n ?? 0), 0);
  const part = (): ReactNode => {
    if (!k) return <Skeleton lines={8} />;
    const fields = (only: string[]) => <Fields k={k} pieces={pieces} app={app?.id} only={only} />;
    if (at === 'summary') return <Summary pieces={pieces} fs={fs.data} error={fs.error} />;
    if (at === 'envs') return <><Head title={tr('Entornos de producción')} short={tr('Dónde corre de verdad, y quién lo despliega')}>{tr('Cada entorno de producción que nombra la pieza Infraestructura, y lo que corre en él: imágenes, perfiles, memoria y protocolos. Los entornos de Laru están en Entornos.')}</Head>{fields(['envs', 'production'])}</>;
    if (at === 'topology') return <><Head title={tr('Topología')} short={tr('Cómo se reparten las piezas')}>{tr('El despliegue que declaran Terraform y Kubernetes, dibujado desde el código, y el que describe la pieza Infraestructura.')}</Head><DeploymentPanel />{fields(['topology'])}</>;
    if (at === 'network') return <><Head title={tr('Red')} short={tr('Qué se expone y cómo se protege')}>{tr('Lo que publica un puerto hacia fuera sin deber, según el mapa, y la red que describe la pieza Infraestructura.')}</Head><Exposed />{fields(['network'])}</>;
    if (at === 'config') return <ConfigPart />;
    if (at === 'delivery') return <><Head title={tr('Pipelines')} short={tr('Cómo llega un cambio a cada entorno')}>{tr('Los pipelines de los proyectos, con lo que hace cada paso y adónde despliega, y lo que la pieza Infraestructura dice de la entrega.')}</Head><DeliveryPanel />{fields(['delivery'])}</>;
    if (at === 'images') return <Images />;
    if (at === 'releases') return <><Head title={tr('Versiones')} short={tr('Lo entregado y lo que viene')}>{tr('Cómo entrega el equipo en los últimos 90 días, según git, y lo que traerá la siguiente versión de cada proyecto.')}</Head>{app && <div className="sec-block"><DoraStats app={app.id} /></div>}<ReleaseLive /></>;
    if (at === 'slo') return <><Head title={tr('SLO y observabilidad')} short={tr('Lo que promete y cómo se vigila')}>{tr('Cada SLO con lo que vieron los últimos runs (no producción), y los logs, métricas, trazas y alertas que describe la pieza Infraestructura.')}</Head>{pieces.map((p) => <SloLive key={p.id} id={p.id} />)}{fields(['observability'])}</>;
    if (at === 'runbooks') return <Runbooks k={k}>{fields(['continuity'])}</Runbooks>;
    return <><Head title={tr('Coste')} short={tr('Lo que cuesta y qué lo mueve')}>{tr('El coste al mes del Terraform de los proyectos, calculado solo cuando lo pides, y lo que describe la pieza Infraestructura.')}</Head><InfraCostPanel />{fields(['cost'])}</>;
  };
  return (
    <div className="with-docs-menu">
      <nav className="docs-menu" aria-label={tr('Infraestructura')}>
        <p className="docs-menu-t"><CloudCog aria-hidden="true" /><span><small>{tr('Sección')}</small>{tr('Infraestructura')}</span></p>
        {INFRA_PARTS.map((p, i) => (
          <Fragment key={p.key}>
            {p.group !== INFRA_PARTS[i - 1]?.group && <h4>{p.group}</h4>}
            <a href={p.key === 'summary' ? href('infra') : href('infra', p.key)} aria-current={at === p.key ? 'page' : undefined}>
              <p.icon aria-hidden="true" /><span className="ellipsis">{p.label}</span>{bad(p.key) ? <span className="n num">{bad(p.key)}</span> : null}
            </a>
          </Fragment>
        ))}
      </nav>
      <div className="page">{part()}</div>
    </div>
  );
}

/** What the infrastructure pieces say in some of their sections; with none written, the way to write it. */
function Fields({ k, pieces, app, only }: { k: KnowledgeData; pieces: DocPiece[]; app?: string; only: string[] }) {
  if (!pieces.length) return <Empty>{tr('Sin pieza Infraestructura.')}{' '}<a className="rowlink" href={href('docs', 'new', 'infrastructure', app ?? '-')}>{tr('Escribirla')}</a></Empty>;
  return <>{pieces.map((p) => <div key={p.id} className="sec-block"><h2 className="section-h"><a className="rowlink" href={pageOf(p.id)}>{p.title}</a></h2><PieceFields k={k} p={{ ...p, meta: undefined }} only={only} empty={tr('Sin escribir todavía en esta pieza.')} /></div>)}</>;
}

/** The first drawing a section holds (a fenced mermaid block). */
const drawing = (v: unknown) => /```mermaid[\s\S]*?```/.exec(String(v ?? ''))?.[0];

/** Resumen: the deployment drawn (from the code when it declares one, else as the piece draws it) and each part with its state. */
function Summary({ pieces, fs, error }: { pieces: DocPiece[]; fs?: DeployFeature[]; error?: string }) {
  const has = useDeployment(), drawn = pieces.flatMap((p) => { const d = drawing(p.fields.topology); return d ? [{ p, d }] : []; });
  return (
    <>
      <Head title={tr('Infraestructura')} short={tr('Cómo se despliega y cómo está')}>{tr('Dónde corre el aplicativo en producción, cómo llega un cambio hasta allí y cómo se vigila. Los entornos que Laru levanta en esta máquina están en Entornos.')}</Head>
      <div className="sec-map"><h2>{tr('El diagrama de despliegue')}</h2></div>
      {has === undefined ? <Skeleton lines={5} /> : has ? <DiagramViewer id="deployment" height={460} />
        : drawn.length ? drawn.map(({ p, d }) => <section key={p.id} className="panel sec-block"><header><h3><a className="rowlink" href={pageOf(p.id)}>{p.title}</a></h3><div className="meta faint">{tr('como lo describe su pieza')}</div></header><div className="body"><FieldView value={d} /></div></section>)
          : <Empty>{tr('Sin nada que dibujar: ningún proyecto declara Terraform ni Kubernetes, y ninguna pieza Infraestructura dibuja su topología.')}</Empty>}
      {error ? <div className="notice" role="alert">{error}</div> : !fs ? <Skeleton lines={8} /> : <FeatureList fs={fs} words={INFRA_FEATURES} groups={INFRA_FEATURE_GROUP} screen="infra" title={tr('Qué tiene el despliegue y cómo está')} />}
    </>
  );
}

/** What publishes a port outside and should not, by its zone. */
function Exposed() {
  const c = useApi<SecurityContext>('/api/security').data;
  if (!c) return <Skeleton lines={3} />;
  const xs = c.findings.filter((f) => f.type === 'zone-exposed');
  return (
    <section className="panel sec-block">
      <header><h3>{tr('Expuesto fuera de su zona')}</h3><div className="meta faint"><a className="rowlink" href={href('security', 'zones')}>{tr('Zonas de confianza')}</a></div></header>
      {!xs.length ? <div className="body"><p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Nada se publica hacia fuera sin deber.')}</p></div>
        : <ul className="feed">{xs.map((f) => <li key={f.message} className="feed-2"><span className={`sev ${SEVERITY[f.severity].cls}`}><i />{SEVERITY[f.severity].label}</span><span className="main"><Inline text={findingText({ key: '', ...f })} /></span></li>)}</ul>}
    </section>
  );
}

const ConfigPart = () => <Config c={useApi<SecurityContext>('/api/security').data} title={tr('Configuración')} />;

/** Every image Laru built from the projects' Dockerfiles, as its last scan found it, the worst first. */
function Images() {
  const r = useApi<{ last: ImageAudit | null }>('/api/images'), job = useJob(jobSpec('images'), r.reload);
  // an image several envs build is one
  const all = [...new Map(Object.values(r.data?.last?.envs ?? {}).flatMap((e) => Object.entries(e)).map(([svc, s]) => [s.image, { svc, ...s }])).values()];
  const rank = (c: Record<string, number>) => SEVERITIES.reduce((n, s) => n * 1000 + (c[s] ?? 0), 0);
  return (
    <>
      <Head title={tr('Imágenes')} short={tr('Lo que se despliega, revisado con Trivy')}>{tr('Cada imagen que Laru construye con los Dockerfiles de los proyectos, con las vulnerabilidades que encontró su última revisión. Lo que corra en producción con otra etiqueta no está aquí.')}</Head>
      <section className="panel sec-block">
        <header><h3>{plural(all.length, tr('imagen'), tr('imágenes'))}</h3><div className="meta"><LiveAction job={job} icon={ShieldCheck} label={tr('Revisar las imágenes')} again={tr('Revisar de nuevo')} /></div></header>
        {!r.data ? <div className="body"><Skeleton lines={3} /></div> : !all.length ? <div className="empty">{tr('Sin revisar todavía: hace falta un entorno que las haya construido.')}{' '}<code>laru images audit</code></div>
          : <div className="body"><ul className="sec-items">{all.sort((a, b) => rank(b.counts) - rank(a.counts)).map((s) => (
            <li key={s.image} className={s.error ? 't-idle' : (s.counts.CRITICAL ?? 0) + (s.counts.HIGH ?? 0) ? 't-err' : 't-ok'}>
              <a className="rowlink" href={href('map', s.svc, 't', 'libs')}>{s.svc.replace(/^svc:/, '')}</a><code className="faint">{s.image}</code><span className="grow" /><span className="faint">{ago(s.at)}</span>
              <span className="sec-text faint">{s.error ?? (Object.keys(s.counts).length ? <><Count n={Object.values(s.counts).reduce((a, b) => a + b, 0)} /> {tr('vulnerabilidades')}<SeverityBar counts={s.counts} /></> : tr('ninguna vulnerabilidad conocida'))}</span>
            </li>
          ))}</ul></div>}
      </section>
    </>
  );
}

/** The runbooks, each checked against the map and Laru, and how it goes on when something falls. */
function Runbooks({ k, children }: { k: KnowledgeData; children: ReactNode }) {
  const books = k.pieces.filter((p) => p.type === 'guide' && p.status !== 'deprecated' && /\[\[(?:svc|ds|ext):/.test(JSON.stringify(p.fields)));
  return (
    <>
      <Head title={tr('Runbooks y continuidad')} short={tr('Cómo se maneja y qué pasa si algo cae')}>{tr('Cada runbook, comprobado contra el mapa y Laru, y las copias, los objetivos de recuperación y lo que pasa si cae una zona, según la pieza Infraestructura.')}</Head>
      {!books.length ? <Empty>{tr('Ningún runbook escrito: una guía que nombra los servicios que maneja.')}</Empty> : books.map((p) => <div key={p.id} className="sec-block"><h2 className="section-h"><a className="rowlink" href={pageOf(p.id)}>{p.title}</a></h2><RunbookLive id={p.id} /></div>)}
      {children}
    </>
  );
}
