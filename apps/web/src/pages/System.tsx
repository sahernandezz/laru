/**
 * «Mapa y estado», Laru's home: one living view of the architecture. On top, what to do today and six numbers of the
 * layer shown; then the drawing of the system, where every piece says how it stands; then the day: the environments
 * with their addresses, the last runs, what the changes touch and what disagrees. Choosing a piece opens its sheet under
 * the same drawing (`#/map/<id>`), which keeps its layer, zoom and scroll.
 */
import { AppWindow, ChevronRight, CircleX, Container, Network, Play, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  api,
  indexMap,
  useApi,
  type ArchitectureCheck,
  type EnvSummary,
  type FlowInfo,
  type Indexed,
  type KnowledgeData,
  type MapNode,
  type Overview,
  type Seen,
  type SystemHealth,
  type TraceRow,
} from '../api.ts';
import { openStudio } from './Live.tsx';
import { Components, NodeSheet } from './Service.tsx';
import { DayStrip } from '../components/DayStrip.tsx';
import { ServiceEnvMap } from '../components/EnvMap.tsx';
import { KpiBand } from '../components/KpiBand.tsx';
import { GapButton, jobSpec, LiveAction, useJob } from '../components/Live.tsx';
import { SystemMap, type Spot } from '../components/SystemMap.tsx';
import { ActionButton, Skeleton } from '../components/ui.tsx';
import { askFirst } from '../lib/ask.ts';
import { ago, gapText, plural } from '../lib/es.ts';
import { href, leaveFor } from '../lib/route.ts';
import { homeOf } from '../lib/sysmap.ts';
import { capaQuery, type Capa } from '../lib/system.ts';
import { useCapa, useIntro, useRunning } from '../lib/useHome.ts';
import { tr } from '../lib/i18n.ts';

const PIECE = new Set(['service', 'datastore', 'external']);
/** Everything the home reads, in parallel; traceability and the architecture's rules only while «Calidad» shows them. */
function useHome(whole: Indexed | null, capa: Capa, selected?: string) {
  const ov = useApi<Overview>('/api/overview'),
    flows = useApi<FlowInfo[]>('/api/flows'),
    envs = useApi<EnvSummary[]>('/api/envs');
  const seen = useApi<Seen>('/api/seen'),
    sys = useApi<SystemHealth | null>(whole ? '/api/system' : null),
    kd = useApi<KnowledgeData>('/api/knowledge');
  const quality = capa === 'calidad' && !selected;
  const trace = useApi<TraceRow[]>(quality ? '/api/traceability' : null),
    arch = useApi<ArchitectureCheck[]>(quality ? '/api/architecture' : null);
  const reloadRun = () => {
    flows.reload();
    ov.reload();
    seen.reload();
    sys.reload();
  };
  const running = useRunning(ov.data?.runs, reloadRun);
  const live = useMemo(
    () =>
      new Set(
        running
          .flatMap((r) => r.flows)
          .flatMap((slug) => {
            const f = flows.data?.find((x) => x.slug === slug);
            return [...(f?.last?.nodes ?? []), ...(f?.needs ?? [])];
          }),
      ),
    [running, flows.data],
  );
  return { ov, flows, envs, seen, sys, kd, trace, arch, live };
}

/** One project at a time, or all: the same layout function on the pieces of the one chosen. */
function useProject(whole: Indexed | null): [Indexed | null, string, (p: string) => void] {
  const [project, setProject] = useState('');
  const g = useMemo(() => {
    if (!whole || !project) return whole;
    const keep = whole.map.nodes.filter((n) => !n.repo || n.repo === project),
      ids = new Set(keep.map((n) => n.id));
    return indexMap({ ...whole.map, nodes: keep, facts: whole.map.facts.filter((f) => ids.has(f.s) && ids.has(f.o)) });
  }, [whole, project]);
  return [g, project, setProject];
}

/** The flows the changes since the last run touch, among those that can run. */
const affectedOf = (d?: Overview) => {
  const runnable = new Set((d?.flows ?? []).filter((f) => f.exists).map((f) => f.slug));
  return (d?.impact?.flows ?? []).map((f) => f.id.replace(/^flow:/, '')).filter((s) => runnable.has(s));
};

/** The state in one sentence: what is up, how the last run went, what the changes touch. */
function pulseOf(d: Overview, affected: string[]): string {
  // the last run of flows, as the «Flujos» tile says it: a studio session that went well says nothing of them
  const ready = d.envs.filter((e) => e.state === 'ready'),
    last = d.runs.find((r) => r.phase === 'done' && r.kind !== 'session');
  const envs = ready.length
    ? tr('{join} {p1} en marcha', {
        join: ready.map((e) => e.env).join(', '),
        p1: ready.length === 1 ? tr('está') : tr('están'),
      })
    : d.envs.length
      ? tr('Ningún entorno está en marcha')
      : tr('Todavía no hay entornos');
  const run = last
    ? tr('el último run (#{id}) {p1} {ago}', {
        id: last.id,
        p1: last.status === 'passed' ? tr('salió bien') : tr('falló'),
        ago: ago(last.startedAt),
      })
    : tr('todavía no ha corrido nada');
  const changes = affected.length
    ? tr('tus cambios tocan {plural}', { plural: plural(affected.length, tr('flujo'), tr('flujos')) })
    : d.impact
      ? tr('tus cambios no tocan ningún flujo')
      : '';
  return [envs, run, changes].filter(Boolean).join(' · ');
}

/** Today's actions: the studio on the env that is up, run the flows the changes touch, or bring up the one env there is. */
function Actions({ d, envs, affected }: { d: Overview; envs?: EnvSummary[]; affected: string[] }) {
  const runEnv = d.envs.find((e) => e.state === 'ready')?.env;
  const own = (envs ?? []).filter((e) => !e.url && !/^f-/.test(e.env));
  const run = () =>
    askFirst(
      (confirm) =>
        api<{ id: string }>('/api/runs/start', {
          method: 'POST',
          body: { env: runEnv, flows: affected, confirm },
        }).then((r) => {
          location.hash = href('runs', r.id);
        }),
      tr('Ejecutar'),
    );
  const up = (env: string) =>
    api('/api/env/up', { method: 'POST', body: { env } }).then(() => {
      location.hash = href('envs', env);
    });
  return (
    <div className="actions">
      {runEnv && (
        <ActionButton
          icon={AppWindow}
          run={() => openStudio(runEnv)}
          title={tr('Usa la aplicación con su traza al lado: la arquitectura, cada mensaje y su línea de tiempo')}
        >
          {tr('Abrir')} {runEnv} {tr('en el estudio')}
        </ActionButton>
      )}
      {!runEnv && own.length === 1 && (
        <ActionButton icon={Container} run={() => up(own[0].env)}>
          {tr('Levantar')} {own[0].env}
        </ActionButton>
      )}
      {affected.length > 0 && (
        <ActionButton
          icon={Play}
          primary
          disabled={!runEnv}
          title={runEnv ? undefined : tr('Levanta un entorno para ejecutar flujos')}
          run={run}
        >
          {tr('Ejecutar')} {plural(affected.length, tr('flujo afectado'), tr('flujos afectados'))}
        </ActionButton>
      )}
    </div>
  );
}

/** The home's head: the workspace's name, the state in one sentence and today's actions. */
function Head({ title, d, envs, affected }: { title?: string; d?: Overview; envs?: EnvSummary[]; affected: string[] }) {
  const pulse = d && pulseOf(d, affected);
  return (
    <header className="mc-head">
      <div className="mc-title">
        <h1>{title ?? tr('Mapa y estado')}</h1>
        <p className="mc-pulse" title={pulse}>
          {pulse ? `${pulse}.` : <span className="sk" style={{ display: 'inline-block', height: 12, width: 320 }} />}
        </p>
      </div>
      {d && <Actions d={d} envs={envs} affected={affected} />}
    </header>
  );
}

/** Under the drawing: where it was read from, and a map read by an older Laru with the button that reads it again. */
function Foot({ g, sys, onRead }: { g: Indexed; sys?: SystemHealth | null; onRead: () => void }) {
  const old = sys?.gaps.find((x) => x.key === 'old-map'),
    said = old && gapText(old);
  const count = (t: string) => g.map.nodes.filter((n) => n.type === t).length;
  return (
    <div className="mc-foot">
      <span className="faint">
        {tr('Leído de')} {g.map.repos.map((r) => `${r.name}@${r.commit.slice(0, 7)}`).join(', ')} ·{' '}
        {plural(count('service'), tr('servicio'), tr('servicios'))} ·{' '}
        {plural(count('datastore'), tr('almacén'), tr('almacenes'))} ·{' '}
        {plural(count('external'), tr('externo'), tr('externos'))}
      </span>
      {old && said && (
        <span className="mc-old" role="note">
          <span className="chip run">{said.what}</span>
          <span className="faint">{said.why}</span>
          {old.auto && <GapButton g={{ ...old, auto: old.auto }} onEnd={onRead} />}
        </span>
      )}
    </div>
  );
}

/** The drawing's place with no map yet: the code was never read, and the button that reads it. */
function NoMap({ reloadMap }: { reloadMap: () => void }) {
  const job = useJob(jobSpec('map'), reloadMap);
  return (
    <section className="mc-diagram">
      <div className="mc-empty">
        <Network aria-hidden="true" />
        <p>
          <b>{tr('Todavía no se ha leído el código')}</b>
        </p>
        <p className="faint">
          {tr('El mapa sale del código de tus proyectos:')} <code>laru map</code>
        </p>
        <LiveAction job={job} icon={Network} label={tr('Leerlo ahora')} again={tr('Leerlo de nuevo')} />
      </div>
    </section>
  );
}

/** The crumbs of an open sheet, with its way back to the home in the same layer. */
function Crumbs({ name, capa, onClose }: { name: string; capa: Capa; onClose: () => void }) {
  return (
    <div className="map-top">
      <nav className="crumbs" aria-label={tr('Ruta')}>
        <a href={href('overview') + capaQuery(capa)}>{tr('Mapa y estado')}</a>
        <ChevronRight />
        <span>{name}</span>
      </nav>
      <button type="button" className="btn sm" onClick={onClose}>
        <X />
        {tr('Cerrar')}
      </button>
    </div>
  );
}

interface Below {
  g: Indexed | null;
  whole: Indexed | null;
  sel?: MapNode;
  selected?: string;
  tabArg?: string;
  home: ReturnType<typeof useHome>;
  heading: RefObject<HTMLHeadingElement | null>;
  close: () => void;
  onOpen: () => void;
  affected: string[];
}

/** Under the drawing: the open piece's sheet; or the day, where each service runs, and every piece as a list. */
function BelowMap({ g, whole, sel, selected, tabArg, home, heading, close, onOpen, affected }: Below) {
  const { ov, flows, envs, seen, kd } = home;
  if (sel && g)
    return (
      <NodeSheet
        key={sel.id}
        tabArg={tabArg}
        g={g}
        node={sel}
        flows={flows.data}
        k={kd.data}
        seen={seen}
        reload={kd.reload}
        headRef={heading}
        close={close}
      />
    );
  if (selected)
    return (
      <section className="panel">
        <div className="empty">
          {tr('No hay ningún «')}
          {selected}
          {tr('» en el mapa.')}{' '}
          <a className="rowlink" href={href('overview')}>
            {tr('Ver el mapa')}
          </a>
        </div>
      </section>
    );
  return (
    <>
      {ov.data && <DayStrip d={ov.data} envs={envs.data} g={g} k={kd.data} affected={affected} studio={openStudio} />}
      <section className="panel mc-below">
        <header>
          <h3>{tr('Servicios por entorno')}</h3>
          <div className="meta">
            {tr('Dónde corre cada servicio ·')}{' '}
            <a className="more" href={href('envs')}>
              {tr('Gestionar entornos')}
            </a>
          </div>
        </header>
        <ServiceEnvMap g={whole} envs={envs.data} />
      </section>
      {g && <Components g={g} flows={flows.data} k={kd.data} onOpen={onOpen} />}
    </>
  );
}

/** The piece the address opens (a table or an endpoint by its home), its sheet's focus, and how it closes. */
function useSelection(g: Indexed | null, selected: string | undefined, capa: Capa) {
  const homeId = g && selected ? homeOf(g, selected) : undefined;
  const node = homeId ? g?.nodes.get(homeId) : undefined;
  const sel = node && PIECE.has(node.type) ? node : undefined;
  // Opened from «Componentes», the focus goes to the sheet; closed, it goes back to the card on the drawing.
  const heading = useRef<HTMLHeadingElement>(null),
    toSheet = useRef(false);
  useEffect(() => {
    if (toSheet.current && sel) heading.current?.focus();
    toSheet.current = false;
  }, [sel]);
  const close = () => {
    if (!sel) return;
    leaveFor(href('overview') + capaQuery(capa));
    // the card is the same element with the sheet open or closed: its link takes the focus back at once
    document.querySelector<HTMLElement>(`.mc-card[data-node="${CSS.escape(sel.id)}"] .mc-name`)?.focus();
  };
  return {
    sel,
    heading,
    close,
    onOpen: () => {
      toSheet.current = true;
    },
  };
}

interface MapBlockProps {
  g: Indexed | null;
  whole: Indexed | null;
  capa: Capa;
  setCapa: (c: Capa) => void;
  sel?: MapNode;
  home: ReturnType<typeof useHome>;
  spot: Spot | null;
  setSpot: (s: Spot | null) => void;
  project: string;
  setProject: (p: string) => void;
  close: () => void;
  mapLoading: boolean;
  reloadMap: () => void;
}

/**
 * The drawing, its skeleton while the map or how each piece stands loads (so it is laid out once, with its final
 * pieces, and its intro plays once), or the place to read the code when there is none.
 */
function MapBlock(p: MapBlockProps) {
  const { g, home } = p,
    { sys } = home;
  const intro = useIntro(Boolean(sys.data && g));
  if (!g || (sys.data === undefined && !sys.error))
    return p.mapLoading || g ? (
      <section className="mc-diagram">
        <div className="mc-empty">
          <Skeleton lines={5} />
        </div>
      </section>
    ) : (
      <NoMap reloadMap={p.reloadMap} />
    );
  const foot = (
    <Foot
      g={g}
      sys={sys.data}
      onRead={() => {
        p.reloadMap();
        sys.reload();
      }}
    />
  );
  const projects = p.whole?.map.repos.map((r) => r.name) ?? [];
  return (
    <SystemMap
      g={g}
      capa={p.capa}
      onCapa={p.setCapa}
      sel={p.sel}
      sys={sys.data}
      flows={home.flows.data}
      seen={home.seen.data}
      envs={home.envs.data}
      live={home.live}
      spot={p.spot}
      onSpot={p.setSpot}
      projects={projects}
      project={p.project}
      onProject={p.setProject}
      onClose={p.close}
      intro={intro}
      foot={foot}
    />
  );
}

/** What could not be read, said where it would have shown. */
function Notices({ home, selected }: { home: ReturnType<typeof useHome>; selected?: string }) {
  const { ov, sys } = home;
  return (
    <>
      {ov.error && !selected && (
        <div className="notice" role="alert">
          <CircleX />
          {ov.error}
        </div>
      )}
      {sys.error && (
        <div className="notice" role="alert">
          <CircleX />
          {tr('No se pudo leer cómo está cada pieza:')} {sys.error}
        </div>
      )}
    </>
  );
}

export function System({
  title,
  g: whole,
  mapLoading,
  selected,
  tabArg,
  reloadMap,
}: {
  title?: string;
  g: Indexed | null;
  mapLoading: boolean;
  selected?: string;
  tabArg?: string;
  reloadMap: () => void;
}) {
  const [capa, setCapa] = useCapa();
  const home = useHome(whole, capa, selected),
    { ov, flows, envs, sys, kd } = home;
  const [spot, setSpot] = useState<Spot | null>(null);
  const [g, project, setProject] = useProject(whole);
  const { sel, heading, close, onOpen } = useSelection(g, selected, capa);
  const affected = affectedOf(ov.data);
  const band = {
    g,
    ov: ov.data,
    flows: flows.data,
    envs: envs.data,
    sys: sys.data,
    k: kd.data,
    trace: home.trace.data,
    arch: home.arch.data,
    reloadSystem: sys.reload,
  };
  const block = {
    g,
    whole,
    capa,
    setCapa,
    sel,
    home,
    spot,
    setSpot,
    project,
    setProject,
    close,
    mapLoading,
    reloadMap,
  };
  return (
    <div className="page wide mc" data-capa={capa}>
      {selected ? (
        <Crumbs name={sel?.name ?? selected} capa={capa} onClose={close} />
      ) : (
        <Head title={title} d={ov.data} envs={envs.data} affected={affected} />
      )}
      {!selected && <KpiBand capa={capa} onSpot={setSpot} data={band} />}
      <Notices home={home} selected={selected} />
      <MapBlock {...block} />
      {flows.error && (
        <div className="notice" role="alert">
          {tr('No se pudo leer el historial de runs:')} {flows.error}
        </div>
      )}
      <BelowMap
        g={g}
        whole={whole}
        sel={sel}
        selected={selected}
        tabArg={tabArg}
        home={home}
        heading={heading}
        close={close}
        onOpen={onOpen}
        affected={affected}
      />
    </div>
  );
}
