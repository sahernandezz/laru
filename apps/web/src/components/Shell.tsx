/** Top bar, side menu and the ⌘K menu, which reaches every screen as well as every node of the map. */
import {
  AppWindow, ArrowLeft, Bot, ArrowLeftRight, ArrowRight, Box, Boxes, Check, ChevronDown, ChevronsUpDown, CloudCog, Container, Database, DatabaseBackup, Eraser, FlaskConical, FolderOpen, GitBranch, HardDrive, Home as HomeIcon, KeyRound, LayoutDashboard, Library, Mail,
  Network, PanelLeft, PanelLeftClose, PanelLeftOpen, PlayCircle, Plug, Plus, ScrollText, Search, ShieldCheck, Server, Settings2, Palette, Shapes, Workflow, type LucideIcon,
} from 'lucide-react';
import { Fragment, lazy, type ReactNode, Suspense, type SyntheticEvent, useEffect, useId, useReducer, useRef, useState } from 'react';
import { api, useApi, WS, type RunInfo, type WorkspaceRow } from '../api.ts';
import { HOME, href, liveHref, pageHistory, partsOf, screenOnly, wsPage } from '../lib/route.ts';
import { ago, plural, RUN_PHASE } from '../lib/es.ts';
import { inProgress, isOffline, nextMisses } from '../lib/service.ts';
import type { Menu, ScopeMenu as Scoped, Section } from '../lib/menu.ts';
import { Dot, Logo, tilde } from './ui.tsx';
import { LiveNotices, MonitorBar, noticeCleanups, Notices, notify, type Cleanups, type DockerSeen } from './Notices.tsx';
import { setMonitor, type MonitorState } from '../lib/monitor.ts';
import { RunningDock } from './RunningDock.tsx';
import { tr } from '../lib/i18n.ts';
import { BUILD, DOCS_SECTION, RUN, SEE, TRY } from '../lib/pieceMenu.ts';
import { setTreeSection, useTreeSection } from '../lib/treeSection.ts';
import { ranked, search } from '../lib/search.ts';

/** The «add a workspace» dialog lives with the machine's home page: fetched when it is opened. */
const AddWorkspace = lazy(() => import('../pages/Home.tsx').then((m) => ({ default: m.AddWorkspace })));
/** The chat beside every page loads when it is first opened. */
const Chat = lazy(() => import('./Chat.tsx').then((m) => ({ default: m.Chat })));

interface NavItem { route: string; icon: LucideIcon; label: string; /** «Aplicación»: the documentation with its tree, a section of its own */ tree?: true; /** «Ajustes»: one entry for several screens */ hub?: true }
/** Where a group puts the application's own sections of it (lib/pieceMenu.ts): its summary, diagrams, flows, modules, pieces. */
const APP = 'app';
/** The application's sections while it has none (no application written yet): its documentation, whole. */
const DOCS: NavItem = { route: 'docs', icon: Library, label: tr('Documentación y flujos') };
/**
 * The menu, grouped by what the person comes to do, not by how Laru is built: see the system, try it, build it, run it;
 * the application's sections go each into its group, among the system's screens. The manual and the settings at its foot.
 */
export const NAV: Array<[string, Array<NavItem | typeof APP>]> = [
  [SEE, [{ route: 'overview', icon: Network, label: tr('Mapa y estado') }, { route: 'security', icon: ShieldCheck, label: tr('Seguridad') }, { route: 'docs', icon: AppWindow, label: tr('Aplicación'), tree: true }, APP]],
  [TRY, [{ route: 'tests', icon: FlaskConical, label: tr('Pruebas') }, APP, { route: 'runs', icon: PlayCircle, label: 'Runs' }, { route: 'mocks', icon: Plug, label: tr('Mocks y fallos') }]],
  [BUILD, [APP]],
  [RUN, [{ route: 'infra', icon: CloudCog, label: tr('Infraestructura') }, { route: 'envs', icon: Container, label: tr('Entornos') }, { route: 'repos', icon: GitBranch, label: tr('Proyectos') }, APP]],
  // one entry: its screens are the panes of «Ajustes», each in the list of its own page (SettingsLayout)
  [tr('Ajustes'), [{ route: 'settings', icon: Settings2, label: tr('Ajustes'), hub: true }]],
];
type Panes = Array<{ group: string; items: NavItem[] }>;
/** The panes of «Ajustes», in the order and groups of its list: this machine, the manual of how Laru works, the look. */
export const SETTINGS: Panes = [
  { group: tr('Esta máquina'), items: [
    { route: 'settings', icon: Settings2, label: tr('Información del sistema') },
    { route: 'files', icon: FolderOpen, label: tr('Archivos locales') },
    { route: 'gc', icon: Eraser, label: tr('Recolector de basura') },
  ] },
  { group: tr('Manual'), items: [
    { route: 'standard', icon: ScrollText, label: tr('Cómo se documenta') },
    { route: 'diagrams', icon: Shapes, label: tr('Cómo se dibuja') },
  ] },
  { group: tr('Apariencia'), items: [
    { route: 'theme', icon: Palette, label: tr('Tema e idioma') },
  ] },
];

/**
 * «Ajustes»: a list of its panes on the left, grouped, in the menus' own look (as «Documentación»'s); the pane chosen on
 * the right. The rail keeps one entry for all of them.
 */
export function SettingsLayout({ active, children }: { active: string; children: ReactNode }) {
  return (
    <div className="settings-shell">
      <nav className="docs-menu" aria-label={tr('Ajustes')}>
        <p className="docs-menu-t"><Settings2 aria-hidden="true" /><span><small>{tr('Laru')}</small>{tr('Ajustes')}</span></p>
        {SETTINGS.map(({ group, items }) => (
          <Fragment key={group}>
            <h4>{group}</h4>
            {items.map((i) => <a key={i.route} href={href(i.route)} aria-current={i.route === active ? 'page' : undefined}><i.icon aria-hidden="true" /><span className="ellipsis">{i.label}</span></a>)}
          </Fragment>
        ))}
      </nav>
      <div className="settings-pane">{children}</div>
    </div>
  );
}
/** Every screen the menu lists, with its group. */
export const NAV_ITEMS = [...NAV.flatMap(([group, xs]) => xs.flatMap((x) => (x === APP || x.tree || x.hub ? [] : [{ ...x, group }]))), ...SETTINGS.flatMap(({ items }) => items.map((x) => ({ ...x, group: tr('Ajustes') }))), { ...DOCS, group: BUILD }];
/** Screens reached from another one (a flow, an environment) rather than from the menu: who lights up for them. */
const PARENT: Record<string, string> = { standard: 'settings', diagrams: 'settings', gc: 'settings', files: 'settings', theme: 'settings', language: 'settings', map: 'overview', data: 'envs', queues: 'envs', storage: 'envs', mail: 'envs', vars: 'envs' };

export interface Jump { label: string; hint?: string; icon: LucideIcon; to: string }
/** A ⌘K entry: a jump, or an action of the shell (`run`). */
type Item = Jump & { run?: () => void };
const SCREENS: Jump[] = [
  ...NAV_ITEMS.map((i) => ({ label: i.label, hint: i.group, icon: i.icon, to: href(i.route) })),
  // the two screens it replaced, by the names people still look for
  { label: tr('Estado'), hint: tr('Mapa y estado'), icon: LayoutDashboard, to: href('overview') },
  { label: tr('Mapa y servicios'), hint: tr('Mapa y estado'), icon: Network, to: href('overview') },
  { label: tr('Variables y secretos'), hint: tr('Secretos'), icon: KeyRound, to: href('vars') },
  { label: tr('Bases de datos'), hint: tr('Datos'), icon: Database, to: href('data') },
  { label: tr('Colas'), hint: tr('Datos'), icon: ArrowLeftRight, to: href('queues') },
  { label: tr('Almacenamiento'), hint: tr('Datos'), icon: HardDrive, to: href('storage') },
  { label: tr('Correo y mensajes de texto'), hint: tr('Datos'), icon: Mail, to: href('mail') },
  { label: tr('Flujos'), hint: tr('Pruebas'), icon: Workflow, to: href('tests', 'flows') },
  { label: tr('Escenarios'), hint: tr('Flujos'), icon: DatabaseBackup, to: href('scenarios') },
];

/** The last three entries used, kept in this browser only; storage that is off or full just keeps none. */
const RECENT = 'laru.cmdk.recent';
const keyOf = (j: Jump) => `${j.to}\n${j.label}`;
function recent(): string[] {
  try { const v: unknown = JSON.parse(localStorage.getItem(RECENT) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
}
function remember(j: Jump) {
  try { localStorage.setItem(RECENT, JSON.stringify([keyOf(j), ...recent().filter((k) => k !== keyOf(j))].slice(0, 3))); } catch { /* not kept */ }
}

/**
 * The page's pulse, every 3 s while it is visible: whether the service answers (two misses in a row make it offline, and
 * the first answer after that fires `laru:back`, which makes what is on screen load again), and the service's pulse —
 * Docker as it last saw it, what changed in the workspace from outside, the runs not finished. A change from outside (an
 * agent wrote a doc, a flow, a run ended) fires `laru:changed`, which does the same as `laru:back`; Docker going away
 * or coming back, a refresh and a run that ended become notices.
 */
const RUN_END: Record<string, string> = { passed: tr('pasó'), failed: tr('falló'), error: tr('no pudo correr'), cancelled: tr('se canceló'), interrupted: tr('se interrumpió') };
interface Pulse { docker: DockerSeen; changes?: { n: number; files: string[] }; running?: RunInfo[]; cleanup?: Cleanups; monitor?: MonitorState }
function useService() {
  const [offline, setOffline] = useState(false);
  const [running, setRunning] = useState<RunInfo[]>([]);
  const [docker, setDocker] = useState<DockerSeen>();
  // the build the service serves when it is not the one this page loaded: the page runs old code until it is reloaded
  const [stale, setStale] = useState<string>();
  useEffect(() => {
    let misses = 0, off = false, stop = false, last: Pulse | undefined, told: string | undefined;
    // the build this page loaded: the entry script of its index.html (a dev server's page loads its sources: not compared)
    const own = document.querySelector('script[type="module"][src^="/assets/"]')?.getAttribute('src');
    const beat = async () => {
      if (document.hidden) return;
      let ok = false, slow = false, version: string | undefined, web: string | undefined;
      try {
        const r = await fetch('/api/ping', { signal: AbortSignal.timeout(2500) });
        ok = r.ok;
        if (ok) ({ laru: version, web } = (await r.json()) as { laru?: string; web?: string });
      } catch (e) { slow = (e as Error).name === 'TimeoutError'; }
      if (stop) return;
      /*
       * The service serves another Laru than this page: it was updated or built again while the page stayed open, and the
       * page goes on running the code it loaded, the old one, without a word. Another version, or another build of the same
       * one (a service run from its sources, a fix on top of a release): the build's entry script names it. Said once per
       * build, and a bar stays over the page until it is reloaded, for a notice closed unread left a page hours behind; a
       * press reloads it, never by itself, for nothing on a page keeps what is being written across a reload.
       */
      const newer = version && version !== __LARU_VERSION__ ? version : undefined;
      const served = newer ?? (own && web && web !== own ? web : undefined);
      if (served) setStale(served);
      if (served && served !== told) {
        told = served;
        notify({ kind: 'update', title: newer ? tr('Laru se actualizó a la {version}', { version: newer }) : tr('Laru se actualizó'), detail: newer ? tr('Esta página sigue en la {mine}: púlsalo para recargarla con la nueva.', { mine: __LARU_VERSION__ }) : tr('Esta página sigue con lo que cargó antes: púlsalo para recargarla con lo nuevo.'), state: 'run', act: () => location.reload() });
      }
      misses = nextMisses(misses, ok, slow);
      const now = isOffline(misses);
      if (now !== off) { off = now; setOffline(now); if (!now) dispatchEvent(new Event('laru:back')); }
      if (!ok) return;
      const p = await api<Pulse>('/api/pulse').catch(() => undefined);
      if (!p || stop) return;
      setDocker(p.docker);
      setMonitor(p.monitor);
      if (p.running) {
        setRunning(inProgress(p.running));
        // the home's drawing runs its points faster along what a live run touches
        dispatchEvent(new CustomEvent('laru:running', { detail: inProgress(p.running) }));
      }
      if (last) {
        const was = last.docker.ok;
        if (was !== null && p.docker.ok === false && was !== false) { notify({ kind: 'docker', title: tr('Docker dejó de responder'), detail: p.docker.error, state: 'err' }); }
        if (was === false && p.docker.ok) { notify({ kind: 'docker', title: tr('Docker volvió'), detail: p.docker.version ? tr('Versión {version}; las pantallas se actualizaron', { version: p.docker.version }) : tr('Las pantallas se actualizaron'), state: 'ok' }); dispatchEvent(new Event('laru:changed')); }
        if (p.changes && last.changes && p.changes.n !== last.changes.n) {
          dispatchEvent(new Event('laru:changed'));
          const files = p.changes.files;
          notify({ kind: 'change', title: tr('Actualizado'), detail: tr('Algo cambió el workspace y la pantalla se actualizó'), files, state: 'run' });
        }
        noticeCleanups(last.cleanup, p.cleanup, href('files'));
        // a run that ended: how it ended is read from the run itself
        for (const r of last.running ?? []) if (!p.running?.some((x) => x.id === r.id)) {
          const what = r.kind === 'session' ? tr('Sesión #{id}', { id: r.id }) : r.chaos ? tr('Run de caos #{id}', { id: r.id }) : `Run #${r.id}`, to = r.kind === 'session' ? liveHref(r) : href('runs', r.id);
          // a chaos run fails when the piece's fall breaks its flows: it says which piece was down
          const detail = (r.kind === 'session' ? r.title ?? r.env : r.flows.length === 1 ? r.flows[0] : tr('{length} flujos en {env}', { length: r.flows.length, env: r.env })) + (r.chaos ? tr(', con {piece} caída', { piece: r.chaos }) : '');
          void api<RunInfo>(`/api/run?id=${encodeURIComponent(r.id)}`).then(
            (done) => notify({ kind: 'run', title: `${what} ${RUN_END[done.status] ?? tr('terminó')}`, detail, state: done.status === 'passed' ? 'ok' : done.status === 'failed' || done.status === 'error' ? 'err' : 'idle', to }),
            () => notify({ kind: 'run', title: tr('{what} terminó', { what }), detail, state: 'idle', to }));
        }
      }
      last = p;
    };
    void beat();
    const t = setInterval(beat, 3000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  return { offline, running, docker, stale };
}

/** `nav`: the side menu of the address (lib/menu.ts), computed with the screen; `menu`: the application's own sections. */
/** The keys of Back and Forward, as the desktop app's menu and the browsers have them. */
const HISTORY_KEYS = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? ['⌘[', '⌘]'] : ['Alt+←', 'Alt+→'];
/**
 * Back and forward through what was opened, where the page can tell whether there is a step to take (Chromium, and so
 * the desktop app, which has no other buttons); elsewhere the browser's own serve.
 */
function HistoryButtons() {
  const h = pageHistory();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { h?.addEventListener('currententrychange', redraw); return () => h?.removeEventListener('currententrychange', redraw); }, [h]);
  if (!h) return null;
  return (
    <>
      <button type="button" className="icon-btn" onClick={() => history.back()} disabled={!h.canGoBack} aria-label={tr('Atrás')} title={`${tr('Atrás')} ${HISTORY_KEYS[0]}`}><ArrowLeft /></button>
      <button type="button" className="icon-btn" onClick={() => history.forward()} disabled={!h.canGoForward} aria-label={tr('Adelante')} title={`${tr('Adelante')} ${HISTORY_KEYS[1]}`}><ArrowRight /></button>
    </>
  );
}

/** `page`: the screen's title, as the browser tab says it: what the chat tells its agent the person is looking at. */
export function Shell({ app, page, nav, counts, jumps, menu, children }: { app: string; page: string; nav: Menu; counts: Record<string, number>; jumps: Jump[]; menu?: { sections: Section[] }; children: ReactNode }) {
  // folded to its rail by default; unfolded or folded, it stays so after a reload, in this browser
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(HIDDEN) !== '0'; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem(HIDDEN, collapsed ? '1' : '0'); } catch { /* not kept */ } }, [collapsed]);
  const [drawer, setDrawer] = useState(false);
  // the chat on the right: open or closed, it stays so across screens and reloads, in this browser; once opened it stays
  // mounted, so closing it does not cut an answer that is coming
  const [chat, setChat] = useState(() => { try { return localStorage.getItem(CHAT) === '1'; } catch { return false; } });
  const [chatSeen, setChatSeen] = useState(chat);
  useEffect(() => { try { localStorage.setItem(CHAT, chat ? '1' : '0'); } catch { /* not kept */ } if (chat) setChatSeen(true); }, [chat]);
  const [cmdk, setCmdk] = useState(false);
  const [adding, setAdding] = useState(false);
  const workspaces = useApi<WorkspaceRow[]>('/api/workspaces');
  const { offline, running, docker, stale } = useService();
  const tree = useTreeSection(), screen = partsOf(location.hash)[0] ?? 'overview';
  // what is open has its menu beside the rail, in «Aplicación» too: a flow's data of its last run (databases, mail, secrets) live only there
  const scope = nav.kind === 'scope' ? nav : undefined, active = nav.kind === 'main' ? nav.active : screen, appOn = nav.app;
  // «Documentación» holds a dozen kinds: its menu is the page's own (pages/Docs.tsx), the rail only lights its entry
  // inside «Aplicación» (its tree) what is opened from it stays there: under its entry, lit alone, whatever kind it is
  // the manual's kinds of piece are its page's own list (pages/Standard.tsx), as «Documentación»'s are its own menu
  const ownList = screen === 'standard';
  const inPage = (scope?.app === DOCS_SECTION.key && !tree) || ownList, here = tree && (active === 'docs' || Boolean(scope?.app));
  const others = (workspaces.data ?? []).filter((w) => w.exists && w.id && w.id !== WS);
  const phone = () => matchMedia('(max-width: 860px)').matches;
  const toggle = () => (phone() ? setDrawer((d) => !d) : setCollapsed((c) => !c));
  // The header's button (and ⌘B) puts both side panels away at once, the menu and the documentation's tree, and brings
  // both back: the sheet gets the whole width. Each panel still hides on its own from its own button.
  const hidden = useRef(collapsed);
  hidden.current = collapsed;
  const both = () => {
    if (phone()) { setDrawer((d) => !d); return; }
    const show = hidden.current;
    setCollapsed(!show);
    dispatchEvent(new CustomEvent('laru:tree', { detail: show }));
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); setCmdk(true); }
      if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); both(); }
      if (mod && e.key.toLowerCase() === 'j') { e.preventDefault(); setChat((c) => !c); }
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);
  useEffect(() => setDrawer(false), [active, scope?.active]);
  // on a phone the menu is a drawer that starts closed: the button says what it does to that, not to the desktop's menu
  const menuShown = phone() ? drawer : !collapsed, rail = collapsed && !phone();

  // the menu alone folds to its rail and unfolds from its top, on the row of «back»; the header's button does both panels
  const hide = <button type="button" className="icon-btn side-hide" onClick={toggle} aria-label={rail ? tr('Desplegar el menú') : phone() ? tr('Cerrar el menú') : tr('Plegar el menú')} title={rail ? tr('Desplegar el menú') : phone() ? tr('Cerrar el menú') : tr('Plegar solo el menú')}>{rail ? <PanelLeftOpen /> : <PanelLeftClose />}</button>;

  return (
    <div className={`app${collapsed ? ' collapsed' : ''}${drawer ? ' drawer' : ''}${scope && !ownList ? ' scoped' : ''}${chat ? ' chat-on' : ''}`}>
      {/* The hash is the router's: following #main would open a screen called «main», so this only moves the focus. */}
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{tr('Saltar al contenido')}</a>
      <MonitorBar />
      {offline && <div className="offline-bar" role="status"><span className="spin" aria-hidden="true" />{tr('Sin conexión con el servicio, reintentando…')}</div>}
      <header className="top">
        {/* the menu and the documentation's tree together: the menu folds to its rail of icons (on a phone, a drawer opens) */}
        <button className="icon-btn menu-btn" onClick={both} aria-label={menuShown ? tr('Plegar el menú y ocultar el árbol (⌘B)') : tr('Desplegar el menú y mostrar el árbol (⌘B)')} title={menuShown ? tr('Plegar el menú y ocultar el árbol ⌘B') : tr('Desplegar el menú y mostrar el árbol ⌘B')}>{menuShown ? <PanelLeftClose /> : <PanelLeftOpen />}</button>
        <HistoryButtons />
        <a className="brand" href={href('overview')} aria-label={tr('Laru, inicio')}><Logo /><span className="hide-sm">Laru</span></a>
        <span className="slash" aria-hidden="true">/</span>
        <Switcher app={app} rows={workspaces.data} offline={offline} onAdd={() => setAdding(true)} />
        <span className="grow" />
        <button className="search" onClick={() => setCmdk(true)} aria-label={tr('Buscar (⌘K)')}><Search /><span>{tr('Buscar…')}</span><kbd>⌘K</kbd></button>
        <button type="button" className="icon-btn labeled chat-btn" onClick={() => setChat((c) => !c)} aria-pressed={chat} aria-label={chat ? tr('Cerrar el chat (⌘J)') : tr('Abrir el chat con un agente (⌘J)')} title={chat ? tr('Cerrar el chat ⌘J') : tr('Chat con un agente ⌘J')}><Bot /><span className="hide-sm">{tr('Chat')}</span></button>
        <Notices docker={docker} />
      </header>
      <nav className="side" aria-label={tr('Secciones')} onPointerOver={tipAt} onFocus={tipAt}>
        <div className="side-top">{hide}</div>
        {NAV.map(([group, slots]): [string, Array<[boolean, ReactNode, string]>] => {
          // each entry with whether it is the page open
          const link = (i: NavItem): [boolean, ReactNode, string] => {
            const live = i.route === 'runs' && running.length > 0 ? plural(running.length, tr('run en curso'), tr('runs en curso')) : undefined;
            // what belongs to a section of the application (a flow's data, a module) lights that section, not the screen it is on
            // a scope that opens under an entry of the menu (a flow under «Pruebas») lights it
            const on = i.tree ? here : scope?.app ? scope.app === i.route : !here && (PARENT[active] ?? active) === i.route;
            return [on, (
              <a key={i.tree ? 'tree' : i.route} href={href(i.route)} title={rail ? undefined : live} aria-current={on ? 'page' : undefined} onClick={() => setTreeSection(Boolean(i.tree))}>
                <Entry icon={i.icon} label={i.label} n={live ? running.length : counts[i.route]} live={live} />
              </a>
            ), i.tree ? 'tree' : i.route];
          };
          const entries = slots.flatMap((x) => (x !== APP ? [link(x)] : !menu ? (group === BUILD ? [link(DOCS)] : [])
            // a kind of piece with none yet stays out (⌘K and «Nuevo documento» reach it), unless it is the one open
            : menu.sections.filter((s) => s.group === group && (s.n || !s.key.startsWith('p-') || s.key === appOn)).map((s): [boolean, ReactNode, string] => [s.key === appOn && !here, (
              <a key={s.key} href={s.to} aria-current={s.key === appOn && !here ? 'page' : undefined} onClick={() => setTreeSection(false)}><Entry icon={s.icon} label={s.label} n={s.n} /></a>
            ), s.key])));
          return [group, entries];
        }).map(([group, entries], _gi, all) => {
          // what is open (a flow, an environment, «Documentación») unfolds its sections under its own entry, in the rail:
          // no panel of its own beside it, so the page keeps its width. Its place is fixed: the application's section it
          // belongs to (a flow and every screen of its data stay under «Escenarios y flujos»), else the entry lit, else the top
          const spots = all.flatMap(([g, es]) => es.map(([on, , key], i) => ({ on, key, at: `${g}:${i}` })));
          const at = !scope ? '' : (here ? spots.find((x) => x.key === 'tree') : scope.app ? spots.find((x) => x.key === scope.app) : undefined)?.at ?? spots.find((x) => x.on)?.at ?? `${all[0][0]}:0`;
          return entries.length > 0 && (
            <div className="nav-group" key={group}>
              <Fold name={group} count={entries.length} here={entries.some(([on]) => on) || at.startsWith(`${group}:`)} at={location.hash}>{entries.map(([, a], i) => (
                <Fragment key={i}>{a}{scope && !inPage && at === `${group}:${i}` && <ScopeMenu scope={scope} />}</Fragment>
              ))}</Fold>
            </div>
          );
        })}
        <div className="side-foot">
          <span>{tr('Todo corre en esta máquina')}</span>
          <a className="mono" href={`https://github.com/sahernandezz/laru/releases/tag/v${__LARU_VERSION__}`} target="_blank" rel="noreferrer" title={tr('Qué trae esta versión')}>laru {__LARU_VERSION__}</a>
          <a href="https://github.com/sahernandezz/laru" target="_blank" rel="noreferrer">GitHub</a>
        </div>
      </nav>
      <main id="main" tabIndex={-1}>
        {stale && <div className="docker-bar stale-bar" role="status"><b>{tr('Esta página es de antes de la última versión de Laru')}</b><span>{tr('Lo que ves es lo que cargó entonces: recargarla trae lo nuevo.')}</span><button type="button" className="btn sm primary" onClick={() => location.reload()}>{tr('Recargar')}</button></div>}
        {docker?.ok === false && <div className="docker-bar" role="alert"><b>{tr('Docker no responde')}</b><span>{tr('desde')}{' '}{ago(new Date(docker.since).toISOString())}{tr(': los entornos se muestran sin estado y no se pueden levantar.')}</span>{docker.error && <code title={docker.error}>{docker.error}</code>}</div>}
        {children}
      </main>
      {chatSeen && <Suspense fallback={null}><Chat page={page} open={chat} onClose={() => setChat(false)} /></Suspense>}
      <LiveNotices />
      <RunningDock running={running} />
      {/* the application's sections too, each with its group, kinds with no piece yet included */}
      {cmdk && <CommandMenu jumps={[...SCREENS.filter((s) => !menu || s.to !== href('docs')), ...(menu?.sections ?? []).map((s) => ({ label: s.label, hint: s.group, icon: s.icon ?? Library, to: s.to })), ...jumps]} actions={[
        { label: tr('Plegar o desplegar el menú y el árbol'), hint: '⌘B', icon: PanelLeft, to: 'action:menu', run: both },
        { label: tr('Abrir o cerrar el chat con un agente'), hint: '⌘J', icon: Bot, to: 'action:chat', run: () => setChat((c) => !c) },
        ...others.map((w): Item => ({ label: tr('Cambiar a {nameOf}', { nameOf: nameOf(w, workspaces.data ?? []) }), hint: tr('Workspace'), icon: Box, to: `ws:${w.id}`, run: () => { location.href = wsPage(w.id!, screenOnly(location.hash)); } })),
        { label: tr('Todos los workspaces y esta máquina'), hint: tr('Inicio'), icon: HomeIcon, to: 'ws:', run: () => { location.href = HOME; } },
      ]} close={() => setCmdk(false)} />}
      {adding && <Suspense fallback={null}><AddWorkspace onClose={() => setAdding(false)} /></Suspense>}
    </div>
  );
}

/** the rail's tooltip is fixed (the rail's scroll would cut it), so it takes its height from its entry's real place */
const tipAt = (e: SyntheticEvent) => {
  const a = (e.target as Element).closest<HTMLElement>('a');
  if (a) a.style.setProperty('--tip-y', `${a.getBoundingClientRect().top + a.offsetHeight / 2}px`);
};
const FOLDED = 'laru.menu.closed';
const CHAT = 'laru.chat.open';
const HIDDEN = 'laru.menu.hidden';
const folded = (): string[] => { try { return JSON.parse(localStorage.getItem(FOLDED) ?? '[]') as string[]; } catch { return []; } };
/**
 * A group of the menu that folds (a native <details>): the groups the person closed stay closed in this browser, by
 * name; one holding the page that is open opens. The names of groups the menu no longer has (Sistema, Piezas, the
 * application's) are dropped the next time one folds.
 */
function Fold({ name, here, at, count, children }: { name: string; here?: boolean; /** the page open: arriving at another one of the group opens it again */ at?: string; count?: number; children: ReactNode }) {
  const [open, setOpen] = useState(() => here || !folded().includes(name));
  // arriving at a page of the group opens it in the same render (an effect would draw it closed for a frame first)
  const now = `${here}|${at}`, [was, setWas] = useState(now);
  if (now !== was) { setWas(now); if (here && !open) setOpen(true); }
  const keep = (now: boolean) => {
    setOpen(now);
    try { localStorage.setItem(FOLDED, JSON.stringify([...folded().filter((x) => x !== name && NAV.some(([g]) => g === x)), ...(now ? [] : [name])])); } catch { /* not kept */ }
  };
  return (
    <details className="fold" open={open} onToggle={(e) => { if (e.currentTarget.open !== open) keep(e.currentTarget.open); }}>
      <summary><ChevronDown aria-hidden="true" /><h2>{name}</h2>{count !== undefined && <span className="count num" aria-label={tr('{count} entradas', { count })}>{count}</span>}</summary>
      {children}
    </details>
  );
}

/**
 * An entry of the menu: its icon, its name, how many it holds. On the rail (styles.css) only the icon shows, or two
 * letters for an entry without one; the count is a badge on its corner, 99+ past 99 and none for a 0, which the open
 * menu shows faintly; the name, with the count, is a tooltip on hover and focus, and stays the link's name.
 */
function Entry({ icon: I, label, n, live }: { icon?: LucideIcon; label: string; n?: number; /** the runs going, said: the count in the run colour */ live?: string }) {
  return (
    <>
      {I ? <I /> : <span className="monogram" aria-hidden="true">{label.slice(0, 2)}</span>}
      <span className="lbl" data-n={live ?? n}>{label}</span>
      {n !== undefined && <span className={`count num${live ? ' live' : ''}${n ? '' : ' zero'}`}>{n > 99 ? <><span className="all">{n}</span><span className="cap">99+</span></> : n}</span>}
    </>
  );
}

/** The menu once you are inside something: a way back, what you are in, and its sections. */
/**
 * What is open, unfolded under its entry of the rail: its name (with its state's dot), then its sections, each group of
 * them under a line. Indented on a guide line; folded to the rail, smaller tiles on a tinted strip, each name a tooltip.
 */
function ScopeMenu({ scope }: { scope: Scoped }) {
  return (
    <div className="nav-sub" role="group" aria-label={scope.card.title}>
      <span className="nav-sub-t" title={scope.card.sub ? `${scope.card.title} · ${scope.card.sub}` : scope.card.title}>{scope.card.state && <Dot state={scope.card.state} />}<span className="ellipsis">{scope.card.title}</span></span>
      {scope.sections.map((x, i) => (
        <Fragment key={x.key}>
          {x.group && x.group !== scope.sections[i - 1]?.group && <h2>{x.group}</h2>}
          <a href={x.to} aria-current={scope.active === x.key ? 'page' : undefined}><Entry icon={x.icon} label={x.label} n={x.n} /></a>
        </Fragment>
      ))}
    </div>
  );
}

/**
 * The workspace switcher: a dialog-like popover listing the workspaces (the arrows move between its rows, Escape
 * closes it and gives the focus back). Picking one loads its page whole, keeping the screen the hash names.
 */
/** A workspace's name in a list: its title, and its id too when another one has the same title (a copy of the same application). */
const nameOf = (w: WorkspaceRow, all: WorkspaceRow[]) => ((w.title ?? w.id) && all.some((x) => x !== w && x.exists && (x.title ?? x.id) === (w.title ?? w.id)) ? `${w.title ?? w.id} · ${w.id}` : (w.title ?? w.id ?? ''));

/**
 * The workspace and the service it is served by, in one place: the button names the workspace, with the service's dot
 * and how many workspaces this machine has; its list starts with the service (its address) and leads to all of them.
 */
function Switcher({ app, rows, offline, onAdd }: { app: string; rows?: WorkspaceRow[]; offline: boolean; onAdd: () => void }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) box.current?.querySelector<HTMLElement>('[aria-current="true"], .item')?.focus(); }, [open]);
  const close = (refocus = true) => { setOpen(false); if (refocus) btn.current?.focus(); };
  const list = (rows ?? []).filter((w) => w.exists && w.id);
  // after switching, the button says which of two copies of one application this is
  const me = list.find((w) => w.id === WS);
  const here = me ? nameOf(me, list) : app;
  return (
    <span className="switch-wrap" onBlur={(e) => { if (open && !e.currentTarget.contains(e.relatedTarget)) close(false); }}>
      <button ref={btn} className="switcher" aria-haspopup="dialog" aria-expanded={open} aria-label={tr('Workspace: {here}. {p1} en {host}. Cambiar de workspace', { here, p1: rows ? plural(list.length, tr('workspace'), tr('workspaces')) : '', host: location.host })} onClick={() => setOpen((o) => !o)}>
        <span className="halo" title={offline ? tr('El servicio no responde') : tr('Servicio en {host}', { host: location.host })}><Dot state={offline ? 'err' : 'ok'} /></span>
        <span className="sw-name">{here}</span>
        {rows && <span className="sw-count num" aria-hidden="true"><Boxes />{list.length}</span>}
        <ChevronsUpDown className="chev" />
      </button>
      {open && (
        // A press inside keeps the focus where it is: in browsers that do not focus a link when it is pressed (Safari, Firefox on a
        // Mac) the button would lose it, the blur above would close the list, and the link would be gone before the click reached it.
        <div className="popover" role="dialog" aria-label={tr('Workspaces')} ref={box} onMouseDown={(e) => e.preventDefault()} onKeyDown={(e) => {
          const items = [...(box.current?.querySelectorAll<HTMLElement>('.item') ?? [])], i = items.indexOf(document.activeElement as HTMLElement);
          if (e.key === 'Escape') { e.preventDefault(); close(); }
          if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
          if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
        }}>
          <div className="sw-service">
            <Server />
            <span style={{ minWidth: 0 }}>{tr('Servicio local')}<span className="sub">{location.host}{' '}{tr('· solo esta máquina')}</span></span>
            <span className="faint" style={{ fontSize: 'var(--t-12)', display: 'inline-flex', gap: 6, alignItems: 'center' }}><Dot state={offline ? 'err' : 'ok'} />{offline ? tr('sin respuesta') : tr('en marcha')}</span>
          </div>
          <hr />
          <div className="h">{rows ? plural(list.length, tr('workspace'), tr('workspaces')) : tr('Workspaces')}</div>
          <ul>
            {!rows ? <li className="h">{tr('Cargando…')}</li> : list.map((w) => (
              <li key={w.root}>
                <a className="item" href={wsPage(w.id!, screenOnly(location.hash))} aria-current={w.id === WS ? 'true' : undefined}>
                  {w.id === WS ? <Check aria-label={tr('Actual')} /> : <span />}
                  <span style={{ minWidth: 0 }}>{nameOf(w, list)}<span className="sub">{tilde(w.root)}</span></span>
                  <span className="faint" style={{ fontSize: 'var(--t-12)', display: 'inline-flex', gap: 6, alignItems: 'center' }} title={w.envs?.length ? w.envs.join(', ') : undefined}>{w.envs?.length ? <><Dot state="ok" />{tr('en marcha')}</> : <><Dot state="idle" />{tr('parado')}</>}</span>
                </a>
              </li>
            ))}
          </ul>
          <hr />
          <button className="item" onClick={() => { close(false); onAdd(); }}><Plus /><span>{tr('Añadir workspace…')}</span><span /></button>
          <a className="item" href={HOME}><HomeIcon /><span>{tr('Todos los workspaces y esta máquina')}</span><span /></a>
        </div>
      )}
    </span>
  );
}

function CommandMenu({ jumps, actions, close }: { jumps: Jump[]; actions: Item[]; close: () => void }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const id = useId();
  // Read while rendering, before autoFocus moves the focus into the input: closing gives it back to this.
  const opener = useRef(document.activeElement as HTMLElement | null);
  const list = useRef<HTMLUListElement>(null);
  const all: Item[] = [...jumps, ...actions];
  const recents = q ? [] : recent().flatMap((k) => all.find((j) => keyOf(j) === k) ?? []);
  // what is typed is found as in the documentation tree (search.ts): every word, in any order, with or without accents; best first
  const order = q ? ranked(search(q, all, (j) => [[j.label, 4], [j.hint ?? '', 1]])) : all, acts = new Set<Item>(actions);
  const groups: Array<[string, Item[]]> = [[tr('Recientes'), recents], [tr('Ir a'), order.filter((j) => !acts.has(j)).slice(0, 40)], [tr('Acciones'), order.filter((j) => acts.has(j))]];
  const shown = groups.flatMap(([, items]) => items);
  const go = (j?: Item) => {
    close();
    if (!j) return;
    remember(j);
    if (j.run) j.run(); else location.hash = j.to;
  };
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [i]);
  useEffect(() => () => {
    const o = opener.current;
    if (o?.isConnected && o !== document.body) o.focus(); else document.getElementById('main')?.focus();
  }, []);
  // The input is the menu's only stop (a combobox): Tab stays in it, and the arrows move the option it points to.
  let n = 0;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="cmdk" role="dialog" aria-modal="true" aria-label={tr('Buscar')}>
        <label className="cmdk-q"><Search aria-hidden="true" /><input autoFocus placeholder={tr('Busca una pantalla, un servicio, un endpoint, una tabla o un tema…')} aria-label={tr('Buscar')} value={q}
          role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={shown.length ? `${id}-o${i}` : undefined}
          onChange={(e) => { setQ(e.target.value); setI(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(shown.length - 1, x + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
            // Cancelled first: closing gives the focus back to the opener mid-keystroke, and Enter would then press it.
            if (e.key === 'Enter') { e.preventDefault(); go(shown[i]); }
            if (e.key === 'Escape') close();
            if (e.key === 'Tab') e.preventDefault();
          }} /><kbd>esc</kbd></label>
        <ul role="listbox" id={`${id}-list`} aria-label={tr('Resultados')} ref={list}>
          {groups.map(([g, items]) => items.length > 0 && [
            <li key={g} className="h" role="presentation">{g}</li>,
            ...items.map((j) => {
              const k = n++;
              return (
                <li key={`${g}:${keyOf(j)}`} id={`${id}-o${k}`} className="o" role="option" aria-selected={k === i} onMouseEnter={() => setI(k)} onClick={() => go(j)}>
                  <span className="cmdk-i" aria-hidden="true"><j.icon /></span><span className="cmdk-l">{j.label}</span>{j.hint && <span className="hint">{j.hint}</span>}
                </li>
              );
            }),
          ])}
        </ul>
        <p className={shown.length ? 'sr-only' : 'h'} role="status">{shown.length ? '' : tr('Nada coincide. Prueba con el nombre de una pantalla, un servicio, una tabla o una ruta.')}</p>
        <footer><span><kbd>↑</kbd> <kbd>↓</kbd>{' '}{tr('moverse')}</span><span><kbd>↵</kbd>{' '}{tr('abrir')}</span><span><kbd>esc</kbd>{' '}{tr('cerrar')}</span></footer>
      </div>
    </div>
  );
}
