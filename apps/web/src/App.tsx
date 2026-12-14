/** The interface: one shell, one route per screen, and the map loaded once for all of them. */
import { Database, GitBranch, Globe, Server, Waypoints } from 'lucide-react';
import { Component, createElement, lazy, Suspense, useEffect, useMemo, type ComponentType, type ReactNode } from 'react';
import { indexMap, recordedFlow, useApi, useRecorded, type EnvSummary, type FlowInfo, type Indexed, type KnowledgeData, type RunInfo, type StandardData, type SystemMap, type WorkspaceInfo } from './api.ts';
import { NAV_ITEMS, SettingsLayout, Shell, type Jump } from './components/Shell.tsx';
import { Gc } from './pages/Gc.tsx';
import { Security } from './pages/Security.tsx';
import { Skeleton } from './components/ui.tsx';
import { FINDING, pieceLabel, piecesLabel } from './lib/es.ts';
import { knowPieces, titles } from './lib/titles.ts';
import { addRouteFix, HOME, href, pageOf, SCREENS, splitStop, useRoute } from './lib/route.ts';
import { docsTab, EXPLORERS, menuOf, type Menu } from './lib/menu.ts';
import { FromFlow } from './components/FromFlow.tsx';
import { frontNodes } from './lib/fronts.ts';
import { appMenuOf, iconOf, TABS_OF } from './lib/pieceMenu.ts';
import { homeOf } from './lib/sysmap.ts';
import { SEC_PARTS } from './lib/securityParts.ts';
import { INFRA_PARTS } from './lib/infraParts.ts';
import { TEST_PARTS } from './lib/testParts.ts';
import { tr } from './lib/i18n.ts';

/**
 * Each screen's code is its own file: the first page loads only its own, and the rest come in behind once it is drawn,
 * so opening another screen never waits on its code (no skeleton between two screens).
 */
const loaders: Array<() => Promise<unknown>> = [];
const page = <K extends string>(load: () => Promise<Record<K, ComponentType<any>>>, name: K) => {
  // once its code is here the screen is drawn as it is: a lazy one would suspend for a moment and keep the old screen up
  let ready: ComponentType<any> | undefined;
  const got = () => load().then((m) => (ready = m[name]));
  const Lazy = lazy(() => got().then((C) => ({ default: C })));
  loaders.push(got);
  return (props: any) => (ready ? createElement(ready, props) : createElement(Lazy, props));
};
const preload = () => { for (const l of loaders) void l().catch(() => undefined); };
const Data = page(() => import('./pages/Data.tsx'), 'Data');
const Envs = page(() => import('./pages/Envs.tsx'), 'Envs');
const Files = page(() => import('./pages/Files.tsx'), 'Files');
const Theme = page(() => import('./pages/Theme.tsx'), 'Theme');
const Live = page(() => import('./pages/Live.tsx'), 'Live');
const Scenarios = page(() => import('./pages/Scenarios.tsx'), 'Scenarios');
const Mocks = page(() => import('./pages/Mocks.tsx'), 'Mocks');
const System = page(() => import('./pages/System.tsx'), 'System');
const Queues = page(() => import('./pages/Queues.tsx'), 'Queues');
const Mail = page(() => import('./pages/Mail.tsx'), 'Mail');
const Repos = page(() => import('./pages/Repos.tsx'), 'Repos');
const Runs = page(() => import('./pages/Runs.tsx'), 'Runs');
const Studio = page(() => import('./pages/Runs.tsx'), 'Studio');
const Settings = page(() => import('./pages/Settings.tsx'), 'Settings');
const DiagramsManual = page(() => import('./pages/Standard.tsx'), 'DiagramsManual');
const Standard = page(() => import('./pages/Standard.tsx'), 'Standard');
const FlowList = page(() => import('./pages/FlowList.tsx'), 'FlowList');
const Storage = page(() => import('./pages/Storage.tsx'), 'Storage');
const Tests = page(() => import('./pages/Tests.tsx'), 'Tests');
const Infra = page(() => import('./pages/Infra.tsx'), 'Infra');
const Vars = page(() => import('./pages/Vars.tsx'), 'Vars');
const Docs = page(() => import('./pages/Docs.tsx'), 'Docs');
const RunData = page(() => import('./pages/RunData.tsx'), 'RunData');

/** Path words that name a view rather than a thing: `#/docs/flow:x/map`. */
const VIEW: Record<string, string> = { map: tr('Mapa'), seq: tr('Secuencia'), op: tr('Operación') };
/** Sections no menu lists: a project's, and those of a piece without sections of its own. */
const SECTION: Record<string, string> = { doc: tr('Documentación'), features: tr('Features'), coverage: tr('Cobertura'), code: tr('Código'), facets: tr('Facetas'), summary: tr('Resumen') };

export function App() {
  const route = useRoute();
  const [screen = 'overview', arg] = route;
  const ws = useApi<WorkspaceInfo>('/api/workspace');
  const map = useApi<SystemMap | null>('/api/map');
  const pieces = useApi<KnowledgeData>('/api/knowledge');
  // a piece's id in any text of the documentation reads as its title (lib/md.tsx), before the page under it draws
  if (pieces.data) knowPieces(pieces.data.pieces);
  const g = useMemo(() => (map.data ? indexMap(map.data) : null), [map.data]);
  const fronts = g ? frontNodes(g).length : 0;
  const nav = useMenu(route, g, pieces.data, fronts);
  // The browser tab, from the specific to the general: «invoices · public · postgres · local · Bases · Comercio — Laru».
  const screenName = NAV_ITEMS.find((i) => i.route === screen)?.label ?? ({ flows: tr('Flujos'), scenarios: tr('Escenarios'), envs: tr('Entornos'), data: tr('Bases de datos'), queues: tr('Colas'), storage: tr('Almacenamiento'), live: tr('En vivo'), studio: tr('Estudio'), flowdata: tr('Datos del último run'), map: tr('Mapa y estado'), language: tr('Tema e idioma') } as Record<string, string>)[screen] ?? screen;
  // Parts that are words rather than names read in Spanish: «Variable sin uso», «Plan de pruebas · Nueva pieza», «Editar».
  // «Paso a paso»'s stop moves, and goes, without a hashchange: the tab names the screen, not the stop it opened on
  const parts = splitStop(route.slice(1))[0];
  // a piece's section as its sheet reads the address: an old one folded into another names the one it opens
  const piece = screen === 'docs' ? pieces.data?.pieces.find((x) => x.id === parts[0]) : undefined;
  const section = piece && parts[1] === 't' ? docsTab(piece, parts[2]) ?? 'summary' : parts[2];
  // a thing by its name and a section by its label, «Código · vaultflow» rather than «code · t · vaultflow»: as the menu lists it, else as a sheet's tabs do
  const thing = piece?.title ?? g?.nodes.get(parts[0] ?? '')?.name ?? parts[0];
  const sectionName = (key = 'summary') => (nav.kind === 'scope' ? nav.sections.find((x) => x.key === key)?.label : undefined)
    ?? (piece && TABS_OF[piece.type]?.find(([x]) => x === key)?.[1]) ?? SECTION[key] ?? Object.values(TABS_OF).flat().find(([x]) => x === key)?.[1] ?? (key.startsWith('p-') ? piecesLabel(key.slice(2)) : key);
  const said = screen === 'docs' && parts[0] === 'new' ? [tr('Nueva pieza'), pieceLabel(parts[1] ?? ''), ...parts.slice(2).filter((p) => p !== '-').map((p) => titles.get(p) ?? p)]
    : screen === 'standard' || screen === 'diagrams' ? parts.map(pieceLabel)
    : screen === 'security' ? parts.map((p) => SEC_PARTS.find((x) => x.key === p)?.label ?? p)
    : screen === 'infra' ? parts.map((p) => INFRA_PARTS.find((x) => x.key === p)?.label ?? p)
    : screen === 'tests' ? parts.map((p) => TEST_PARTS.find((x) => x.key === p)?.label ?? p)
    : parts[1] === 't' ? [thing, sectionName(section)]
    : screen === 'docs' && parts[1] === 'edit' ? [thing, tr('Editar')]
    : screen === 'flowdata' ? [parts[0], ({ data: tr('Bases de datos'), queues: tr('Colas'), storage: tr('Almacenamiento'), mail: tr('Correo y mensajes'), vars: tr('Variables y secretos') } as Record<string, string>)[parts[1] ?? 'data'] ?? parts[1]]
    : parts.map((p, i) => (i === 0 ? thing : (screen === 'studio' || screen === 'runs') && i === 1 && p === 'session' ? tr('Sesión') : VIEW[p] ?? p));
  // an abuse case is «Seguridad»'s, wherever its sheet is drawn
  const title = [...said.reverse(), piece?.type === 'flow' && piece.kind === 'abuse' ? tr('Seguridad') : screenName, ws.data?.title].filter(Boolean).join(' · ');
  useEffect(() => { document.title = `${title} — Laru`; }, [title]);
  useEffect(() => { const t = setTimeout(preload, 1500); return () => clearTimeout(t); }, []);
  // another screen, or another thing on it, opens at its top: filters and a sheet's own tabs keep their place
  const opened = route[1];
  useEffect(() => { document.getElementById('main')?.scrollTo(0, 0); }, [screen, opened]);

  // A table or a topic lives at its store's address, an endpoint at its service's: put right before anything is drawn.
  useEffect(() => g ? addRouteFix(([s, id]) => { const home = s === 'map' && id ? homeOf(g, id) : id; return home !== id ? href('map', home) : null; }) : undefined, [g]);
  if (ws.gone) return <div className="page"><div className="notice" role="alert"><div><b>{tr('Este workspace ya no está registrado en esta máquina.')}</b> <a className="rowlink" href={HOME}>{tr('Ir a todos los workspaces')}</a></div></div></div>;
  if (ws.error) return <div className="page"><div className="notice">{ws.error}</div></div>;
  const jumps: Jump[] = g ? g.map.nodes.flatMap((n): Jump[] => {
    if (n.type === 'service') return [{ label: n.name, hint: tr('Servicio'), icon: Server, to: href('map', n.id) }];
    if (n.type === 'repository') return [{ label: n.name, hint: tr('Proyecto'), icon: GitBranch, to: href('repos', n.name) }];
    if (n.type === 'endpoint') return [{ label: `${n.name}`, hint: g.nodes.get(n.service ?? '')?.name, icon: Waypoints, to: href('map', n.service ?? '') }];
    if (n.type === 'datastore' || n.type === 'external' || n.type === 'table' || n.type === 'topic') return [{ label: n.name, hint: n.type === 'table' ? tr('Tabla') : n.type === 'topic' ? tr('Tema@@Kafka') : n.kind, icon: n.type === 'external' ? Globe : Database, to: href('map', homeOf(g, n.id)) }];
    return [];
  }) : [];
  // Each piece, and each tab of the classes that have their own sheet: «Compartir › Pruebas».
  const docJumps: Jump[] = (pieces.data?.pieces ?? []).flatMap((p): Jump[] => [
    { label: p.title, hint: p.type === 'flow' && p.kind === 'abuse' ? tr('Seguridad · caso de abuso') : pieceLabel(p.type), icon: iconOf(p), to: pageOf(p.id) },
    ...(TABS_OF[p.type] ?? []).filter(([key]) => key !== 'summary').map(([key, label]): Jump => ({ label: `${p.title} › ${label}`, hint: pieceLabel(p.type), icon: iconOf(p), to: href('docs', p.id, 't', key) })),
  ]);
  const counts: Record<string, number> = g ? { repos: g.map.repos.length, overview: g.map.nodes.filter((n) => n.type === 'service').length } : {};

  let body;
  // the home and a piece's sheet are one view: one element in one slot, so its layer, zoom and scroll survive a sheet
  if (screen === 'overview' || screen === 'map') body = <System title={ws.data?.title} g={g} mapLoading={map.loading && !map.data} selected={screen === 'map' ? arg : undefined} tabArg={screen === 'map' && route[2] === 't' ? route[3] : undefined} reloadMap={map.reload} />;
  else if (screen === 'mocks') body = <Mocks parts={route.slice(1)} g={g} />;
  else if (screen === 'queues') body = <Queues parts={route.slice(1)} />;
  else if (screen === 'mail') body = <Mail parts={route.slice(1)} />;
  else if (screen === 'storage') body = <Storage parts={route.slice(1)} />;
  else if (screen === 'repos') body = <Repos g={g} selected={arg} tab={route[2] === 't' ? route[3] : undefined} reloadMap={map.reload} />;
  else if (screen === 'docs') body = <Docs g={g} parts={route.slice(1)} />;
  else if (screen === 'standard') body = <SettingsLayout active={screen}><Standard parts={route.slice(1)} /></SettingsLayout>;
  else if (screen === 'diagrams') body = <SettingsLayout active={screen}><DiagramsManual parts={route.slice(1)} /></SettingsLayout>;
  else if (screen === 'security') body = <Security g={g} parts={route.slice(1)} />;
  else if (screen === 'tests') body = <Tests g={g} parts={route.slice(1)} />;
  else if (screen === 'infra') body = <Infra g={g} parts={route.slice(1)} />;
  else if (screen === 'gc') body = <SettingsLayout active={screen}><Gc /></SettingsLayout>;
  else if (screen === 'flows') body = <FlowList />;
  else if (screen === 'envs') body = <Envs selected={arg} g={g} />;
  else if (screen === 'data') body = <Data parts={route.slice(1)} g={g} />;
  else if (screen === 'flowdata') body = <RunData slug={arg ?? ''} kind={route[2] ?? 'data'} />;
  else if (screen === 'runs') body = <Runs parts={route.slice(1)} g={g} />;
  else if (screen === 'live') body = <Live parts={route.slice(1)} g={g} />;
  else if (screen === 'scenarios') body = <Scenarios />;
  else if (screen === 'vars') body = <Vars env={arg} app={ws.data?.app ?? '<app>'} repos={ws.data?.repos.map((r) => r.name) ?? []} />;
  else if (screen === 'settings') body = <SettingsLayout active={screen}><Settings /></SettingsLayout>;
  else if (screen === 'files') body = <SettingsLayout active={screen}><Files /></SettingsLayout>;
  else if (screen === 'theme') body = <SettingsLayout active={screen}><Theme /></SettingsLayout>;
  else if (screen === 'language') body = <SettingsLayout active="theme"><Theme /></SettingsLayout>;
  else if (!(SCREENS as readonly string[]).includes(screen)) body = <div className="page"><div className="notice">{tr('No existe la pantalla «')}{screen}». <a className="rowlink" href="#/overview">{tr('Ir al resumen')}</a></div></div>;

  // The studio is a screen of its own, on the whole window: no shell, no menu, nothing of the page it came from.
  if (screen === 'studio') return <div className="studio-page"><Guard at={route.join('/')}><Suspense fallback={<div className="page"><Skeleton lines={10} /></div>}><Studio parts={route.slice(1)} g={g} /></Suspense></Guard></div>;
  const explorer = ['data', 'queues', 'storage', 'vars', 'mail'].includes(screen);
  return <Shell app={ws.data?.title ?? '…'} page={title} nav={nav} counts={counts} jumps={[...docJumps, ...jumps]} menu={pieces.data ? appMenuOf(pieces.data, fronts) : undefined}>{explorer && arg && <FromFlow />}<Guard at={route.join('/')}><Suspense fallback={<div className="page"><Skeleton lines={6} /></div>}>{body}</Suspense></Guard></Shell>;
}

/** A screen that throws says so in its place; the shell keeps working, and going elsewhere clears it. */
class Guard extends Component<{ at: string; children: ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  override componentDidUpdate(prev: { at: string }) { if (prev.at !== this.props.at && this.state.error) this.setState({ error: undefined }); }
  override render() {
    if (!this.state.error) return this.props.children;
    return <div className="page"><div className="notice" role="alert"><div><b>{tr('Esta pantalla falló al dibujarse.')}</b> <span className="mono">{this.state.error.message}</span><div className="faint notice-sub">{tr('El resto de Laru sigue funcionando. Vuelve a cargar la página para intentarlo otra vez.')}</div></div></div></div>;
  }
}

/** The menu of the address, from what the page has loaded: the reads are the shared cache's, so they cost nothing twice. */
function useMenu(route: string[], g: Indexed | null, k: KnowledgeData | undefined, fronts: number): Menu {
  const [screen, a] = route;
  const thing = Boolean(a) && screen !== 'runs';
  const flows = useApi<FlowInfo[]>(thing && (screen === 'docs' || screen === 'map' || screen === 'flowdata' || EXPLORERS.includes(screen)) ? '/api/flows' : null);
  // a data screen on a run's recording keeps its flow's menu (the address says which flow)
  const recording = useRecorded() ? recordedFlow() ?? undefined : undefined;
  // a session's menu is its env's, which says whether it is an app by URL (no data screens to open)
  const envs = useApi<EnvSummary[]>(thing && (screen === 'envs' || screen === 'live' || EXPLORERS.includes(screen)) ? '/api/envs' : null);
  const runs = useApi<RunInfo[]>(thing && (screen === 'envs' || screen === 'live' || EXPLORERS.includes(screen)) ? '/api/runs' : null);
  const std = useApi<StandardData>(thing && screen === 'standard' ? '/api/standard' : null);
  const session = useApi<{ id: string; env: string }>(thing && screen === 'live' ? `/api/run?id=${encodeURIComponent(a)}` : null);
  return menuOf(route, { k, g, flows: flows.data, envs: envs.data, runs: runs.data, session: session.data, std: std.data, fronts, recording });
}
