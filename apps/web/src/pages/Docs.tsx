/**
 * Documentation and flows: the tree of containers with their flows as leaves on the left, the sheet of the selected
 * piece on the right. A container's sheet says whether its flows pass and where its code lives; a flow's sheet plays
 * its latest evidence. Declared, extracted and observed sit together with their origin in sight.
 */
import {
  Coins, Container, Gauge, Plug, Workflow, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleDashed, CircleX, Copy, CornerLeftUp, GitBranch, GitPullRequestArrow, Play, Radio, PanelLeftClose, PanelLeftOpen, Pencil, Plus, RefreshCw, Ruler, Search, Server, Trash2, Users, type LucideIcon,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { typeColor } from '../lib/typeColor.ts';
import { frontNodes } from '../lib/fronts.ts';
import { api, useApi, type ActionState, type RunbookCheck, type ArchitectureCheck, type IssueState, type LinkOnly, type PrBody, type PrState, type Ticket, type Tracker, type ThreatHint, type InfraCost, type InfraDiagram as InfraData, type CiSkip, type RepoCi, type LoadRowContrast, type ReleaseNotes, type Counted, type DiffCoverage, type AppCoverage, type PlanRowContrast, type RepoCoverage, type SloResult, type Pipeline, type DocNote, type Finding, type LiveData, type OwedItem, type DocPiece, type EnvSummary, type FlowInfo, type Indexed, type KnowledgeData, type MapNode, type Seen, type WorkspaceInfo } from '../api.ts';
import { ContractCheck, ContractReference, DataModelReference, DesignList, type Loaded } from '../components/Contract.tsx';
import { ArchitectureRules, DebtPanel, Imports, RULE, rulePaths } from '../components/Quality.tsx';
import { FIDELITY_WORDS } from '../lib/fidelity.ts';
import { titles } from '../lib/titles.ts';
import { ActionButton, copy, CopyButton, copyLater, Dot, type DotState, Explain, glide, Lead, Method, Origin, reveal, Skeleton, Status, Tabs, toast } from '../components/ui.tsx';
import { ago, date, dec, findingText, lacksText, lastText, META, secs, FINDING, KIND, pct, pieceLabel, PROGRESS, SEVERITY, piecesLabel, plural, reasonText, runbooksText, STAGE, STATUS, inTree } from '../lib/es.ts';
import { drawnIn, Inline, Markdown } from '../lib/md.tsx';
import { href, pageOf, partsOf, splitStop, whereFailed, withStop } from '../lib/route.ts';
import { fromService } from '../lib/service-es.ts';
import { flowDot, FlowPage, FlowTable, lastWord, RunFlows, Spark, usePick, walkers } from './Flows.tsx';
import { docsTab, menuOf, type ScopeMenu } from '../lib/menu.ts';
import { setTreeSection, useTreeSection } from '../lib/treeSection.ts';
import { AgreementView } from './Agreement.tsx';
import { Vars } from './Vars.tsx';
import { addsHere, BUILD, CONTAINERS, DOCS_SECTION, iconOf, inDocs, kindsOf, ownFlows, RUN, SEE, sectionsOf, TABS_OF, TRY, TYPE_ICON } from '../lib/pieceMenu.ts';
/** The menu's groups in the order a person goes through them. */
const GROUPS = [SEE, TRY, BUILD, RUN];
import { FlowList } from './FlowList.tsx';
import { FlowsHub } from './FlowsHub.tsx';
import { Scenarios } from './Scenarios.tsx';
import { Accept, fixPrompt } from '../components/Accept.tsx';
import { ownerOf } from '../lib/findingOwner.ts';
import { PieceForm } from './PieceForm.tsx';
import { CHIP, CoverageAction, Donut, Gaps, jobSpec, LiveAction, Meter, SheetSummary, SummaryHead, toolName, useJob, type LiveJob, type SheetState, type Tile, type Todo, type Tone } from '../components/Live.tsx';
import { AppSummary, Architecture, FidelityByEnv, FlowLists, FlowLive, FlowStart, FrontCards, ModuleCards, PieceKinds, ProjectsEnvs, ReferencedBy, ScenarioExtras, Traceability } from './Sheets.tsx';
import { InfraDiagram } from '../components/InfraDiagram.tsx';
import { DiagramViewer } from '../components/Viewer.tsx';
import { ModuleApi, secretNames, ServiceVars, TestsPanel } from './Service.tsx';
import { Ring, tally, type LiveTest } from '../components/TestList.tsx';
import { Review } from '../components/Review.tsx';
import type { FlowView } from './Runs.tsx';
import { LANG, LOCALE, tr, trx } from '../lib/i18n.ts';
import { ask } from '../lib/ask.ts';
import { hit, marks, search, words, type Field } from '../lib/search.ts';
import { FileCode } from 'lucide-react';
import { Segmented } from '../components/ui.tsx';
import type { CiInit, CiTool } from '../api.ts';

const SYSTEM = ['project', 'service', 'datastore', 'external'];
/** What the tree holds: the application, its modules and processes; services, stores and externals live in the map. */
const TREE = ['application', 'module', 'process'];
/** Below a piece, its children by type first, in this order; the name of each group, under the application and below. */
const TREE_ORDER = ['module', 'process', 'flow'];
const GROUP_NAME: Record<string, [string, string]> = { module: [tr('Módulos'), tr('Submódulos')], process: [tr('Procesos'), tr('Subprocesos')], flow: [tr('Flujos'), tr('Flujos')] };


/** What a flow runs on, in «Detalles»: its projects and env, its scenario, what it needs by kind, and its last run. */
const NEED_KIND: Array<[RegExp, string]> = [[/^svc:/, tr('Servicios')], [/^ds:/, tr('Almacenes')], [/^ext:/, tr('Externos')]];
function FlowFacts({ flow, live }: { flow: FlowInfo; live: string }) {
  const row = flow.history.findLast((h) => h.status !== 'error');
  const groups = NEED_KIND.map(([re, label]) => [label, flow.needs.filter((n) => re.test(n))] as const).filter(([, l]) => l.length);
  const other = flow.needs.filter((n) => !NEED_KIND.some(([re]) => re.test(n)));
  return (
    <>
      {flow.projects?.length ? <><dt>{tr('Proyectos')}</dt><dd>{flow.projects.join(' · ')}</dd></> : null}
      <dt>{tr('Entorno')}</dt><dd>{flow.runsOn ? <><span className="mono">{flow.runsOn.env}</span> <span className="faint">({flow.runsOn.ready ? tr('listo') : tr('se levanta al ejecutar')})</span></> : <span className="faint">{tr('ningún entorno tiene sus proyectos:')}{' '}<code>laru env init all --join …</code></span>} · <a className="rowlink" href={live}>{tr('aprovisionar el suyo y probar')}</a></dd>
      <dt>{tr('Escenario')}</dt><dd>{flow.scenario ? <a className="rowlink mono" href={pageOf(flow.scenario)}>{flow.scenario.replace(/^scn:/, '')}</a> : <span className="faint">{tr('ninguno')}</span>}</dd>
      <dt>{tr('Necesita')}</dt><dd>{flow.needs.length ? <div className="need-groups">{[...groups, ...(other.length ? [[tr('Otros'), other] as const] : [])].map(([label, l]) => <div key={label}><span className="faint">{label}</span><span className="chips-inline">{l.map((n) => <a key={n} className="chip" href={href('map', n)}>{n.replace(/^\w+:/, '')}</a>)}</span></div>)}</div> : <span className="faint">{tr('nada declarado')}</span>}</dd>
      {row && <><dt>{tr('Último run')}</dt><dd><a className="rowlink mono" href={href('runs', row.run, flow.slug)}>#{row.run}</a> · {ago(row.at)}{row.ms !== undefined ? ` · ${secs(row.ms)}` : ''} <Spark history={flow.history} /></dd></>}
    </>
  );
}
const metaAt = (m: string) => (Object.hasOwn(META, m) ? Object.keys(META).indexOf(m) : 99);
const statusDot = (s: string): DotState => (['active', 'accepted', 'implemented'].includes(s) ? 'ok' : ['deprecated', 'superseded', 'rejected'].includes(s) ? 'idle' : 'queue');

/** Its flows together: one failed, or none failed and one passed, or none ran. */
const rollup = (states: DotState[]): DotState | undefined => (!states.length ? undefined : states.includes('err') ? 'err' : states.includes('ok') ? 'ok' : 'idle');


export function Docs({ g, parts }: { g: Indexed | null; parts: string[] }) {
  const kd = useApi<KnowledgeData>('/api/knowledge');
  const flows = useApi<FlowInfo[]>('/api/flows');
  const envs = useApi<EnvSummary[]>('/api/envs');
  const seen = useApi<Seen>('/api/seen');
  // The tree stands beside the sheet only in «Aplicación», the menu's section for it. Its own button puts it away and «Árbol»
  // brings it back, still in that section (leaving it was undone at once on a module, which always opens there); the
  // header's button (⌘B) puts it away with the menu for a while, and brings both back.
  const section = useTreeSection();
  // a module lives in «Aplicación»: opened from anywhere (Documentación, Flujos, a link), it opens there, beside the tree
  const isModule = kd.data?.pieces.some((p) => p.id === parts[0] && p.type === 'module');
  useEffect(() => { if (isModule && !section) setTreeSection(true); }, [isModule, section]);
  // an abuse case lives in «Seguridad»: it opens there, never beside the application's tree
  const isAbuse = kd.data?.pieces.some((p) => p.id === parts[0] && p.type === 'flow' && p.kind === 'abuse');
  useEffect(() => { if (isAbuse && section) setTreeSection(false); }, [isAbuse, section]);
  const [away, setAway] = useState(false);
  useEffect(() => { const on = (e: Event) => setAway(!(e as CustomEvent<boolean>).detail); addEventListener('laru:tree', on); return () => removeEventListener('laru:tree', on); }, []);
  const showTree = section && !away;
  const k = kd.data;
  const byId = useMemo(() => new Map((k?.pieces ?? []).map((p) => [p.id, p])), [k]);
  // «Paso a paso»'s stop sits after a flow's view and test: the player reads it
  const [first, second, third, fourth] = splitStop(parts)[0];
  const app = k?.pieces.find((p) => p.type === 'application');

  if (kd.loading && !k) return <div className="page"><Skeleton lines={6} /></div>;
  if (kd.error || !k) return <div className="page"><div className="notice">{kd.error}</div></div>;

  // A flow written here must reach the flows too, or its page and its container never see it.
  const reload = () => { kd.reload(); flows.reload(); };
  let main;
  if (first === 'new') main = <PieceForm k={k} type={second} parent={third} presetId={fourth} done={(id) => { reload(); location.replace(pageOf(id)); }} />;
  else if (second === 'edit' && byId.get(first)) main = <><PieceForm k={k} piece={byId.get(first)!} done={(id) => { reload(); location.replace(pageOf(id)); }} /></>;
  else if (!app) main = <NoApp />;
  else {
    const id = first ?? app.id;
    const piece = byId.get(id);
    main = piece ? <Sheet key={piece.id} tabArg={second === 't' ? third : undefined} sub={second === 't' ? fourth : undefined} k={k} g={g} p={piece} byId={byId} reload={reload} flows={flows} envs={envs.data} seen={seen} view={second === 'map' || second === 'seq' ? second : undefined} test={second === 'map' || second === 'seq' ? third : undefined} op={second === 'op' ? third : undefined} />
      : <div className="page"><div className="notice">{tr('No hay ninguna pieza «')}{id}».</div></div>;
  }
  // «Documentación» (the application's modules, clients and pieces, and a module open) has its menu inside the page
  const scoped = menuOf(['docs', ...parts], { k, g, fronts: g ? frontNodes(g).length : 0 });
  // inside «Aplicación» the tree leads and what is open unfolds in the rail, under its entry
  const inner = scoped.kind === 'scope' && scoped.app === DOCS_SECTION.key && !section ? scoped : undefined;
  return (
    <div className={`docs${showTree ? '' : ' no-tree'}`}>
      {showTree && <DocsTree k={k} flows={flows.data} current={first === 'new' ? third : first ?? app?.id} onHide={() => setAway(true)} />}
      <div className="sheet" key={first ?? ''}>{section && away && <button className="btn sm tree-show" onClick={() => setAway(false)} title={tr('Mostrar el árbol de documentación')}><PanelLeftOpen />{tr('Árbol')}</button>}
        {inner ? <div className="with-docs-menu"><DocsMenu scope={inner} />{main}</div> : main}</div>
    </div>
  );
}


/** «Documentación»'s own menu, beside its page: where you are, then a line per kind with its count, grouped by what it is for. */
function DocsMenu({ scope }: { scope: ScopeMenu }) {
  const I = scope.card.icon;
  return (
    <nav className="docs-menu" aria-label={scope.card.title}>
      <a className="docs-menu-back" href={scope.back.to}><ChevronLeft aria-hidden="true" />{scope.back.label}</a>
      <p className="docs-menu-t">{I && <I aria-hidden="true" />}<span><small>{scope.card.kind}</small>{scope.card.title}</span></p>
      {scope.sections.map((x, i) => (
        <Fragment key={x.key}>
          {x.group && x.group !== scope.sections[i - 1]?.group && <h4>{x.group}</h4>}
          <a href={x.to} aria-current={scope.active === x.key ? 'page' : undefined}>{x.icon && <x.icon aria-hidden="true" />}<span className="ellipsis">{x.label}</span>{x.n !== undefined && <span className="n num">{x.n}</span>}</a>
        </Fragment>
      ))}
    </nav>
  );
}

const NoApp = () => (
  <div className="page"><div className="head"><div><h1>{tr('Documentación')}</h1><p>{tr('El árbol empieza por el aplicativo: su propósito, sus usuarios y su alcance. Lo demás cuelga de él.')}</p></div>
    <div className="actions"><a className="btn primary" href={href('docs', 'new', 'application', '-')}><Plus />{tr('Documentar el aplicativo')}</a></div></div>
    <section className="panel"><div className="empty">{tr('También puede escribirlo Claude:')}{' '}<code>knowledge_write({'{'} type: "application", … {'}'})</code></div></section></div>
);

/* ---------------------------------- tree ---------------------------------- */

const SAY: Record<DotState, string> = { err: tr('falla'), ok: tr('sus flujos pasan'), idle: tr('sus flujos no han corrido'), run: '', warn: '', queue: '' };

/** A text with the words of a search marked where they are. */
function Marked({ text, ws, slip }: { text: string; ws: string[]; slip: boolean }) {
  const out: ReactNode[] = [];
  let at = 0;
  for (const [a, b] of marks(ws, text, slip)) { out.push(text.slice(at, a), <mark key={a}>{text.slice(a, b)}</mark>); at = b; }
  out.push(text.slice(at));
  return <>{out}</>;
}

/** What a piece is found by in the tree: its name above all, its id, what it says it does and the code it is anchored to. */
const FIELDS = (p: DocPiece): Field[] => [[p.title, 4], [p.id, 2], [p.summary ?? '', 1], ...(p.anchors ?? []).map((a): Field => [a, 1])];

/**
 * The application, its modules and processes, each with its flows as leaves: the tree doubles as a test explorer.
 * One glyph per row (shape and words, never colour alone); one tab stop, arrows to move, Enter to open.
 */
function DocsTree({ k, flows, current, onHide }: { k: KnowledgeData; flows?: FlowInfo[]; current?: string; onHide: () => void }) {
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<'' | 'err' | 'idle' | 'ok'>('');
  // while the search box has the focus, the piece Enter opens says so
  const [typing, setTyping] = useState(false);
  // The branches the person closed stay closed: kept in this browser, so leaving and coming back finds the tree as it was left.
  const [closed, setClosed] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem('laru.docs.closed') ?? '[]') as string[]); } catch { return new Set(); } });
  useEffect(() => { try { localStorage.setItem('laru.docs.closed', JSON.stringify([...closed])); } catch { /* not kept */ } }, [closed]);
  const [focus, setFocus] = useState<string>();
  const box = useRef<HTMLElement>(null);
  const byFlow = new Map((flows ?? []).map((f) => [f.id, f]));
  const app = k.pieces.find((p) => p.type === 'application');
  // an abuse case is no piece of the application to browse: it lives in «Seguridad»
  const inTreeOf = (p: DocPiece) => TREE.includes(p.type) || (p.type === 'flow' && p.kind !== 'abuse');
  const kids = (id: string) => k.pieces.filter((p) => p.parent === id && inTreeOf(p)).sort((a, b) => TREE_ORDER.indexOf(a.type) - TREE_ORDER.indexOf(b.type));
  // Opening a piece opens the branches above it.
  useEffect(() => {
    const up: string[] = [];
    // and the group of each one's type in its parent (`<parent>#<type>`), when it was folded
    for (let p = k.pieces.find((x) => x.id === current); p; p = k.pieces.find((x) => x.id === p!.parent)) { up.push(p.id); if (p.parent) up.push(`${p.parent}#${p.type}`); }
    setClosed((s) => (up.some((id) => s.has(id)) ? new Set([...s].filter((id) => !up.includes(id))) : s));
  }, [current, k]);
  // Opening another piece puts the tab stop back on it.
  useEffect(() => setFocus(undefined), [current]);
  // Filtering by what the flows did: a flow stays if its last run is that, a container if one of its flows below does.
  // the abuse cases (the application's own flows) are told in «Seguridad»: the chips count and filter the journeys
  const abuse = new Set(k.pieces.filter((p) => p.type === 'flow' && p.kind === 'abuse').map((p) => p.id));
  const flowOk = (id: string) => !only || (!abuse.has(id) && flowDot(byFlow.get(id)) === only);
  const below = (id: string): boolean => kids(id).some((c) => (c.type === 'flow' ? flowOk(c.id) : below(c.id)));
  // And by what is typed (search.ts): what it finds shows with what holds it, every branch on the way open, and the rest
  // of the tree goes while it is on; the folds the person left come back when it is cleared.
  const ws = words(q), filtering = Boolean(ws.length || only);
  const hits = search(q, k.pieces.filter((p) => inTreeOf(p) && (!only || (p.type === 'flow' ? flowOk(p.id) : below(p.id)))), FIELDS);
  const slip = [...hits.values()].some((h) => h.near);
  const shown = new Set<string>();
  // the best of it, the first in the tree among equals: what Enter in the box opens
  let best: string | undefined, top = -1;
  const walk = (p: DocPiece): boolean => {
    const h = hits.get(p);
    if (h && h.score > top) { best = p.id; top = h.score; }
    let any = Boolean(h);
    for (const c of p.type === 'flow' ? [] : kids(p.id)) any = walk(c) || any;
    if (any) shown.add(p.id);
    return any;
  };
  if (filtering && app) walk(app);
  const found = [...hits.keys()].filter((p) => shown.has(p.id)).length;
  // A piece found by what is not in its name says where it was: what it does, its code or its id, from near the word.
  const whyOf = (p: DocPiece, label: string) => {
    const missing = ws.find((w) => !hit([w], [[label, 1]], slip));
    const text = missing && [p.summary ?? '', ...(p.anchors ?? []), p.id].find((t) => hit([missing], [[t, 1]], slip));
    if (!text) return undefined;
    const [at] = marks(ws, text, slip)[0] ?? [0];
    const cut = at > 24 ? Math.max(text.lastIndexOf(' ', at - 12), text.lastIndexOf('/', at - 12)) + 1 || at - 12 : 0;
    return (cut ? '…' : '') + text.slice(cut);
  };
  const toggle = (id: string, open: boolean) => setClosed((s) => { const n = new Set(s); if (open) n.delete(id); else n.add(id); return n; });

  const flowSaid = (id: string) => {
    const f = byFlow.get(id);
    if (!f?.exists) return tr('sin prueba');
    if (!f.last) return tr('sin ejecutar');
    return tr('{p0} en el run {run}', { p0: f.last.status === 'failed' ? tr('falló') : tr('pasó'), run: f.last.run });
  };
  const state = (p: DocPiece): DotState | undefined => (!flows ? undefined : p.type === 'flow' ? flowDot(byFlow.get(p.id)) : rollup(ownFlows(k, p.id).map((id) => flowDot(byFlow.get(id)))));

  // The rows in the order they are seen, for the keyboard.
  const rows: Array<{ id: string; parent?: string; kids: number; open: boolean }> = [];
  const node = (p: DocPiece, depth: number, parent?: string, above = ''): ReactNode => {
    if (filtering && !shown.has(p.id)) return null;
    const children = p.type === 'flow' ? [] : kids(p.id).filter((c) => !filtering || shown.has(c.id));
    const open = filtering || !closed.has(p.id);
    rows.push({ id: p.id, parent, kids: children.length, open });
    const Icon = iconOf(p);
    const st = state(p);
    const label = inTree(p.title, above), why = ws.length && hits.has(p) ? whyOf(p, label) : undefined;
    return (
      <li key={p.id} role="none">
        {/* while filtering, a piece shown only for what it holds reads fainter than what was found */}
        <div className={`node${p.type === 'flow' ? ' flow' : ' box'}${st ? ` t-${st}` : ''}${depth === 0 ? ' root' : ''}${filtering && !hits.has(p) ? ' held' : ''}${why ? ' has-why' : ''}`} role="treeitem" data-id={p.id} tabIndex={-1} aria-current={p.id === current ? 'true' : undefined} aria-expanded={children.length ? open : undefined}
          onClick={() => { setFocus(p.id); location.hash = href('docs', p.id); }}>
          <span className="tw" onClick={(e) => { if (!children.length || filtering) return; e.stopPropagation(); toggle(p.id, !open); }}>
            {children.length ? (open ? <ChevronDown /> : <ChevronRight />) : null}
          </span>
          <Icon /><span className="label" title={p.title}>{ws.length && hits.has(p) ? <Marked text={label} ws={ws} slip={slip} /> : label}{why && <span className="why"><Marked text={why} ws={ws} slip={slip} /></span>}</span>
          {p.type === 'flow' && <span className="sr-only">{tr(', flujo,')}{' '}{flowSaid(p.id)}</span>}
          {p.type !== 'flow' && st && <span className="sr-only">, {SAY[st]}</span>}
          {p.freshness === 'stale' && <CircleAlert size={13} color="var(--run)" aria-label={tr('Desactualizado')} />}
          {typing && ws.length > 0 && p.id === best && <kbd className="tree-enter" aria-hidden="true" title={tr('Intro lo abre')}>↵</kbd>}
          {/* a module: how its flows did, as a ring with how many; a flow: only what needs looking at (it fails, it never ran) */}
          {p.type !== 'flow' && flows && (() => { const own = ownFlows(k, p.id).map((id) => flowDot(byFlow.get(id))); return own.length > 0 && <span className="tree-roll" title={plural(own.length, tr('flujo'), tr('flujos'))}><Donut size={14} parts={[{ tone: 'ok', n: own.filter((d) => d === 'ok').length }, { tone: 'err', n: own.filter((d) => d === 'err').length }]} total={own.length} /><span className="num">{own.length}</span></span>; })()}
          {p.type === 'flow' && st && st !== 'ok' && <Dot state={st} />}
        </div>
        {children.length > 0 && open && <ul role="group">{(() => {
          // grouped by type, each group named, when there is more than one kind below; one kind needs no name
          const types = TREE_ORDER.filter((t) => children.some((c) => c.type === t));
          const draw = (c: DocPiece) => node(c, depth + 1, p.id, p.title);
          if (types.length < 2) return children.map(draw);
          return types.map((t) => {
            const name = GROUP_NAME[t][p.type === 'application' ? 0 : 1];
            const items = children.filter((c) => c.type === t);
            // a group folds as the menu's do: its key is the parent's and the type's, among the branches closed; not while
            // filtering, when it is open and holds only what was found
            const key = `${p.id}#${t}`, gopen = filtering || !closed.has(key);
            return (
              <li key={t} role="none">
                <button type="button" className="tree-type" aria-expanded={gopen} disabled={filtering} onClick={() => toggle(key, !gopen)}>
                  <ChevronDown aria-hidden="true" /><span className="name">{name}</span>{!filtering && <span className="count num">{items.length}</span>}
                </button>
                {gopen && <ul role="group" aria-label={name}>{items.map(draw)}</ul>}
              </li>
            );
          });
        })()}</ul>}
      </li>
    );
  };
  const tree = app ? node(app, 0) : null;
  const stop = rows.find((r) => r.id === focus)?.id ?? rows.find((r) => r.id === current)?.id ?? rows[0]?.id;
  // One tab stop: the row the keyboard is on (the one open, at first).
  useEffect(() => { box.current?.querySelectorAll<HTMLElement>('[role="treeitem"]').forEach((el) => { el.tabIndex = el.dataset.id === stop ? 0 : -1; }); });

  const moveTo = (to: string | undefined) => {
    if (!to) return;
    setFocus(to);
    box.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(to)}"]`)?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const i = rows.findIndex((r) => r.id === (e.target as HTMLElement).dataset.id);
    if (i < 0) return;
    const r = rows[i];
    let to: string | undefined;
    if (e.key === 'ArrowDown') to = rows[i + 1]?.id;
    else if (e.key === 'ArrowUp') to = rows[i - 1]?.id;
    else if (e.key === 'Home') to = rows[0]?.id;
    else if (e.key === 'End') to = rows.at(-1)?.id;
    else if (e.key === 'ArrowRight') { if (r.kids && !r.open) toggle(r.id, true); else if (r.kids) to = rows[i + 1]?.id; }
    // while filtering every branch on the way is open: the left arrow goes up, it does not fold
    else if (e.key === 'ArrowLeft') { if (r.kids && r.open && !filtering) toggle(r.id, false); else to = r.parent; }
    else if (e.key === 'Enter') location.hash = href('docs', r.id);
    else return;
    e.preventDefault();
    moveTo(to);
  };
  // In the box: Enter opens the best found, the down arrow goes into the tree (to it), Escape clears what was typed.
  const onBoxKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && ws.length && best) location.hash = href('docs', best);
    else if (e.key === 'ArrowDown') moveTo(ws.length ? best : stop);
    else if (e.key === 'Escape' && q) setQ('');
    else return;
    e.preventDefault();
  };

  return (
    <aside className="tree" aria-label={tr('Árbol de documentación')} ref={box}>
      <div className="tree-tools"><button className="icon-btn" onClick={onHide} aria-label={tr('Ocultar el árbol')} title={tr('Ocultar el árbol')}><PanelLeftClose /></button><label className="tree-search"><Search aria-hidden="true" /><input className="tree-filter" type="search" placeholder={tr('Buscar en el árbol')} aria-label={tr('Buscar en el árbol')} title={tr('Por su nombre, su id, lo que hace o su código; sin importar tildes ni el orden de las palabras')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onBoxKey} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} /></label>
      {/* the flows by how they did: a chip each, with how many, the one on filtering the tree */}
      <div className="tree-chips" role="radiogroup" aria-label={tr('Filtrar por el estado de los flujos')}>
        {([['', tr('Todos')], ['err', tr('Fallan')], ['idle', tr('Sin ejecutar')], ['ok', tr('Pasan')]] as const).map(([key, label]) => {
          const n = (flows ?? []).filter((f) => !abuse.has(f.id) && (!key || flowDot(f) === key)).length;
          return (key === '' || n > 0) && <button key={key} type="button" role="radio" aria-checked={only === key} className={`tree-chip${key ? ` t-${key}` : ''}`} onClick={() => setOnly(key)}>{key && <Dot state={key} />}{label}<span className="num">{n}</span></button>;
        })}
      </div>
      </div>
      {app ? <ul role="tree" aria-label={tr('Documentación y flujos')} onKeyDown={onKey}>{tree}</ul> : <div className="empty">{tr('Sin documentar todavía.')}</div>}
      <p className={filtering && !found ? 'tree-none' : 'sr-only'} role="status">{!filtering ? '' : found ? plural(found, tr('pieza encontrada'), tr('piezas encontradas')) : ws.length ? tr('Nada coincide con «{q}».', { q: q.trim() }) : tr('Ningún flujo está en ese estado.')}</p>
      {filtering && !found && <button type="button" className="btn sm tree-clear" onClick={() => { setQ(''); setOnly(''); }}>{tr('Quitar el filtro')}</button>}
    </aside>
  );
}

/* ---------------------------------- sheet --------------------------------- */

type Flows = { data?: FlowInfo[]; error?: string; loading: boolean };

/** What is read from the code, apart from what is written: the sections that look like the pieces' but come from the repositories. */
const FROM_CODE = new Set(['interfaces', 'data', 'tests', 'vars', 'code']);

type Deleted = { ok: boolean; path?: string; removed?: string[]; named?: string[]; issues: Array<{ message: string }> };
/** «Eliminar»: what goes (with what it holds; a flow, with its spec and evidence) and what still names it, asked first. */
function DeleteButton({ k, p, reload }: { k: KnowledgeData; p: DocPiece; reload: () => void }) {
  const quoted = (ids: string[]) => ids.map((id) => `«${k.pieces.find((x) => x.id === id)?.title ?? id}»`).join(', ');
  const go = async () => {
    try {
      const plan = await api<Deleted>('/api/knowledge/delete', { method: 'POST', body: { id: p.id, contents: true, dryRun: true } });
      if (!plan.ok) { toast(plan.issues[0]?.message ?? p.id); return; }
      const held = (plan.removed ?? []).filter((x) => x !== p.id);
      const text = [
        tr('Se elimina esta pieza: {path}.', { path: plan.path }),
        held.length === 1 ? tr('Y la pieza que contiene: {list}.', { list: quoted(held) }) : held.length ? tr('Y las {n} piezas que contiene: {list}.', { n: held.length, list: quoted(held) }) : '',
        p.type === 'flow' ? tr('Y su archivo spec y su evidencia compartida.') : '',
        plan.named?.length === 1 ? tr('Todavía la nombra {list}: quedará con una referencia rota hasta que la actualices.', { list: quoted(plan.named) })
          : plan.named?.length ? tr('Todavía la nombran {list}: quedarán con una referencia rota hasta que las actualices.', { list: quoted(plan.named) }) : '',
        tr('Laru no puede deshacerlo.'),
      ].filter(Boolean).join('\n\n');
      if (!(await ask(text, tr('Eliminar'), tr('Eliminar «{title}»', { title: p.title })))) return;
      await api<Deleted>('/api/knowledge/delete', { method: 'POST', body: { id: p.id, contents: true } });
      toast(tr('Se eliminó «{title}»', { title: p.title }));
      location.replace(p.parent ? pageOf(p.parent) : href('docs'));
      reload();
    } catch (e) { toast((e as Error).message); }
  };
  return <button type="button" className="btn danger" onClick={go}><Trash2 />{tr('Eliminar')}</button>;
}

function Sheet({ k, g, p, byId, reload, flows, envs, seen, view, test, op, tabArg, sub }: { k: KnowledgeData; g: Indexed | null; p: DocPiece; byId: Map<string, DocPiece>; reload: () => void; flows: Flows; envs?: EnvSummary[]; seen: Loaded<Seen>; view?: FlowView; test?: string; op?: string; tabArg?: string; sub?: string }) {
  // Every sheet takes its tab from the address alone (no copy of it here: a copy is one render late, and the menu and the
  // sheet would show the old tab for a moment), so a section can be linked and ⌘K can open it.
  // Each section is a step of its own in the history: «atrás» goes back to the section before, not out of the sheet.
  const tab = docsTab(p, tabArg) ?? 'summary';
  const pick = (key: string) => { location.hash = key === 'summary' ? href('docs', p.id) : href('docs', p.id, 't', key); };
  const chain: DocPiece[] = [];
  for (let x = byId.get(p.parent ?? ''); x; x = byId.get(x.parent ?? '')) chain.unshift(x);
  const { facets: all, inherited } = facetsOf(k, p);
  // Flows are in the tree and in «Estado»: the facets are the rest.
  const facets = all.filter((f) => f.type !== 'flow');
  const flow = p.type === 'flow' ? flows.data?.find((f) => f.id === p.id) : undefined;
  const Icon = iconOf(p);
  // Every kind of piece that may live in this one has its own section, with what there is and a way to add: nobody has to know where a decision goes.
  const under = (x: DocPiece): boolean => { for (let c = byId.get(x.parent ?? ''); c; c = byId.get(c.parent ?? '')) if (c.id === p.id) return true; return false; };
  const kinds = kindsOf(k, byId, p, tab.startsWith('p-') ? tab.slice(2) : undefined);
  const counts: Record<string, number | undefined> = { modules: k.pieces.filter((x) => x.parent === p.id && x.type === 'module').length, processes: k.pieces.filter((x) => x.parent === p.id && x.type === 'process').length, flows: ownFlows(k, p.id).length, owed: (p.sheet?.owed.length ?? 0), code: p.anchors?.length };
  const nFronts = g ? frontNodes(g).length : 0;
  const tabs = [
    // a container's sections in the groups of the menu, each with its icon: they read as places, not as a line of words
    ...(TABS_OF[p.type] ? sectionsOf(k, byId, p, tab.startsWith('p-') ? tab.slice(2) : undefined, nFronts).filter((x) => p.type !== 'application' || !inDocs(x.key)).map((x) => ({ key: x.key, label: x.label, n: x.n, icon: x.icon, group: x.group })).sort((a, b) => GROUPS.indexOf(a.group ?? '') - GROUPS.indexOf(b.group ?? '')) : kinds.map((x) => ({ key: `p-${x.type}`, label: piecesLabel(x.type), n: x.n || undefined }))),
    ...(TABS_OF[p.type] ? [] : [{ key: 'summary', label: p.type === 'contract' || p.type === 'data-model' ? tr('Referencia') : tr('Resumen') }]),
    ...(CONTAINERS.includes(p.type) && !TABS_OF[p.type] ? [{ key: 'facets', label: tr('Facetas'), n: facets.length + inherited.length }] : []),
    ...(p.anchors?.length && !TABS_OF[p.type] ? [{ key: 'code', label: tr('Código'), n: p.anchors.length }] : []),
  ];
  const toCode = () => { pick('code'); requestAnimationFrame(() => document.getElementById('piece-tab-code')?.focus()); };
  // «Documentación»: one kind of the application's pieces, its list alone; the section's menu, beside it, is its way around
  // «Flujos»: the flows, what they prove and trying them live, a section of its own (pages/FlowsHub.tsx)
  if (p.type === 'application' && tab === 'flows') return <div className="page wide"><FlowsHub k={k} /></div>;
  if (p.type === 'application' && inDocs(tab)) return (
    <div className="page">
      {tab === 'arch' ? <Architecture /> : tab === 'modules' ? <ModuleCards k={k} p={p} /> : tab === 'processes' ? <ModuleCards k={k} p={p} type="process" /> : tab === 'fronts' ? <FrontCards g={g} envs={envs} /> : <PieceList k={k} p={p} type={tab.slice(2)} under={under} />}
    </div>
  );
  return (
    <div className="page">
      {/* an abuse case is reached from «Seguridad», not from the application's pieces */}
      <nav className="crumbs" aria-label={tr('Ruta')}>{(p.type === 'flow' && p.kind === 'abuse' ? [{ id: 'sec', title: tr('Seguridad'), to: href('security') }, { id: 'replay', title: tr('Reproducir'), to: href('security', 'replay') }, { id: p.id, title: p.title, to: pageOf(p.id) }] : [...chain, p].map((x) => ({ id: x.id, title: x.title, to: pageOf(x.id) }))).map((x, i) => <span key={x.id} style={{ display: 'contents' }}>{i > 0 && <ChevronRight />}<a href={x.to}>{x.title}</a></span>)}</nav>
      <PieceSummary k={k} g={g} p={p} flows={flows.data} envs={envs} reload={reload}
        badge={<span className="type-badge" style={{ '--c': typeColor(p.type) } as React.CSSProperties}><Icon />{pieceLabel(p.type)}{p.kind ? `, ${KIND[p.kind] ?? p.kind}` : ''}</span>}
        meta={<>
          <Status state={statusDot(p.status)}>{STATUS[p.status] ?? p.status}</Status>
          <details className="meta-more"><summary>{tr('Detalles')}</summary>
            <dl className="piece-facts">
              <dt>{tr('Id')}</dt><dd className="idline"><code>{p.id}</code><CopyButton value={p.id} label={tr('Copiar el id')} /></dd>
              <dt>{tr('Fichero')}</dt><dd className="mono">{p.path}</dd>
              {p.owner && <><dt>{tr('Dueño')}</dt><dd><Users size={13} style={{ verticalAlign: -2, marginRight: 4 }} />{p.owner} <Origin of="declared" /></dd></>}
              {p.type === 'flow' && flow && <FlowFacts flow={flow} live={href('docs', p.id, 't', 'live')} />}
            </dl>
          </details>
        </>}
        actions={<>
          {p.type === 'flow' && (
            <>
              <div className="act-g"><small>{tr('Tú usas la aplicación y Laru lo registra')}</small><div className="act-row"><a className="btn primary" href={href('docs', p.id, 't', 'live')}><Radio />{tr('Probar en vivo')}</a></div></div>
              <div className="act-g"><small>{tr('Corre sola y deja evidencia')}</small><div className="act-row"><RunFlows chosen={flow ? [flow] : []} envs={envs} single /></div></div>
            </>
          )}
          {p.type !== 'flow' && <a className="btn" href={href('docs', p.id, 'edit')}><Pencil />{tr('Editar')}</a>}
          {CONTAINERS.includes(p.type) && <AddMenu k={k} p={p} />}
          {p.type !== 'application' && p.id !== 'guide:flujos-e2e' && <DeleteButton k={k} p={p} reload={reload} />}
        </>} />
      {p.type === 'flow' ? (
        <>
          <Tabs id="piece" label={tr('Secciones de {title}', { title: p.title })} value={tab} onChange={pick} tabs={tabs} className="tabs piece-tabs" />
          <div role="tabpanel" id="piece-panel" aria-labelledby={`piece-tab-${tab}`}>
            {tab === 'summary' && (
              <>
                <FlowPage g={g} flow={flow} error={flows.error} loading={flows.loading} view={view} test={test} k={k} address={(v, t) => href('docs', p.id, v, ...(t ? [t] : []))}
                  onView={(v) => {
                    // the test and the stop «Paso a paso» wrote (without a hashchange) stay in the address
                    const [rest, stop] = splitStop(partsOf(location.hash));
                    const t = rest[1] === p.id && (rest[2] === 'map' || rest[2] === 'seq') ? rest[3] : test;
                    location.replace(withStop(href('docs', p.id, v, ...(t ? [t] : [])), stop));
                  }} />
              </>
            )}
            {tab === 'live' && <>{!sub && <><FlowStart k={k} p={p} flow={flow} envs={envs} /><div style={{ height: 16 }} /></>}<FlowLive p={p} flow={flow} g={g} sid={sub} /></>}
            {tab === 'doc' && <><p style={{ margin: '0 0 12px' }}><a className="btn sm" href={href('docs', p.id, 'edit')}><Pencil />{tr('Editar el flujo')}</a></p><section className="about" aria-labelledby="about-h"><h2 id="about-h" className="section-h">{tr('Sobre este flujo')}</h2><PieceFields k={k} p={p} /></section><section className="about"><h2 className="section-h">{tr('Lo que se calcula')}</h2><FlowLists p={p} flow={flow} /></section><ReferencedBy k={k} p={p} /></>}
          </div>
        </>
      ) : (
        <>
          {/* a process's state and its flows, which the tree no longer shows */}
          {p.type === 'process' && <Estado key={p.id} k={k} g={g} p={p} flows={flows} envs={envs} toCode={toCode} />}
          {CONTAINERS.includes(p.type) && p.type !== 'application' && p.type !== 'module' && <DesignList k={k} g={g} p={p} seen={seen.data} />}
          {/* the application's sections are the menu's own entries, one under the other: no row of tags repeating them here */}
          {p.type !== 'application' && <Tabs id="piece" label={tr('Secciones de {title}', { title: p.title })} value={tab} onChange={pick} tabs={tabs} className="tabs piece-tabs" />}
          <div role={p.type === 'application' ? undefined : 'tabpanel'} id="piece-panel" aria-labelledby={p.type === 'application' ? undefined : `piece-tab-${tab}`}>
            {p.type === 'application' && tab === 'summary' && <AppSummary k={k} p={p} g={g} flows={flows.data} envs={envs} />}
            {p.type === 'application' && tab === 'arch' && <Architecture />}
            {p.type === 'application' && tab === 'modules' && <ModuleCards k={k} p={p} />}
            {p.type === 'application' && tab === 'processes' && <ModuleCards k={k} p={p} type="process" />}
            {p.type === 'application' && tab === 'fronts' && <FrontCards g={g} envs={envs} />}
            {p.type === 'application' && tab === 'flows' && <><Scenarios embedded /><div style={{ height: 24 }} /><FlowList embedded /></>}
            {p.type === 'application' && tab === 'envs' && <ProjectsEnvs k={k} g={g} envs={envs} />}
            {p.type === 'application' && tab === 'trace' && <Traceability k={k} />}
            {tab.startsWith('p-') && !(p.type === 'module' && OWN_VIEW.includes(tab)) && <PieceList k={k} p={p} type={tab.slice(2)} under={under} />}
            {/* what a module's code says lives with the pieces that say it in writing, as its service's sheet shows it */}
            {p.type === 'module' && tab === 'p-contract' && (g ? <ModuleApi g={g} k={k} p={p} seen={seen} flows={flows.data} eps={p.anchors?.length ? ownedEndpoints(g, p) : []} own={k.pieces.filter((x) => x.type === 'contract' && under(x))} /> : <section className="panel"><div className="body"><Skeleton lines={4} /></div></section>)}
            {p.type === 'module' && tab === 'p-test-plan' && <ModuleTests k={k} g={g} p={p} under={under} flows={flows.data} />}
            {p.type === 'module' && tab === 'p-secrets' && <ModuleSecrets k={k} g={g} p={p} under={under} />}
            {p.type === 'module' && tab === 'p-data-model' && <><div style={{ height: 16 }} /><DiagramViewer id={`er:${p.id}`} height={380} /><div style={{ height: 16 }} /><CodeData p={p} /><section className="panel" style={{ marginTop: 16 }}><header><h3>{tr('Dependencias declaradas')}</h3><div className="meta"><Origin of="declared" /></div></header>{(p.relations?.depends_on ?? []).length ? <ul className="plain body">{p.relations!.depends_on!.map((d) => <li key={d}><a className="rowlink mono" href={pageOf(d)}>{d}</a></li>)}</ul> : <div className="empty">{tr('No declara dependencias (')}<code>depends_on</code>).</div>}</section></>}
            {p.type === 'application' && tab === 'p-secrets' && <AppVars />}
            {p.type === 'module' && tab === 'built' && <PieceFields k={k} p={p} only={['built', 'design', 'submodules']} empty={tr('Todavía no se ha escrito cómo está construido.')} />}
            {p.type === 'module' && tab === 'flows' && <><h2 className="section-h">{tr('Escenarios')}</h2><FacetList k={k} facets={facets.filter((f) => f.type === 'scenario')} inherited={[]} /><h2 className="section-h" style={{ marginTop: 20 }}>{tr('Flujos')}</h2><Estado key={p.id} k={k} g={g} p={p} flows={flows} envs={envs} toCode={toCode} /></>}
            {p.type === 'module' && tab === 'code' && <><CodePanel p={p} g={g} />{(p.anchors?.length ?? 0) > 0 && <><ArchBreaks k={k} p={p} /><DebtPanel id={p.id} /></>}</>}
            {p.type !== 'application' && tab === 'summary' && (p.type === 'contract' ? <><ContractCheck p={p} envs={envs} /><ContractReference k={k} g={g} p={p} seen={seen} focus={op} /><PieceFields k={k} p={p} skip={['purpose', 'operations', 'events', 'errors']} /><div style={{ height: 16 }} /><ContractChanges id={p.id} /><div style={{ height: 16 }} /><ReferencedBy k={k} p={p} /></>
              : p.type === 'data-model' ? <DataModelReference p={p} g={g} />
              : p.type === 'agreement' ? <AgreementView p={p} />
              : <>{p.type === 'module' && ((p.fields.usecases as Array<Record<string, string>> | undefined)?.length ?? 0) > 0 && <UseCases p={p} flows={flows.data} />}{/* a module's summary is its whole document: its use cases with the flows that prove them, then every section written, then its facets */}{p.type === 'infrastructure' && <InfraLive id={p.id} />}{p.type === 'secrets' && <SecretsLive />}{p.type === 'test-plan' && <><TestPlanLive k={k} id={p.id} /><TestPlanLoad id={p.id} /></>}{p.type === 'guide' && <RunbookLive id={p.id} />}{p.type === 'postmortem' && <PostmortemLive id={p.id} />}{p.type === 'versioning' && <ReleaseLive />}{p.type === 'specification' && <SpecWork id={p.id} />}{p.type === 'architecture' && <><ArchitectureRules k={k} id={p.id} /><ThreatsLive id={p.id} written={((p.fields.threats ?? []) as Rows).length > 0} /></>}<PieceFields k={k} p={p} skip={p.type === 'module' ? ['usecases'] : p.type === 'architecture' ? ['rules'] : undefined} />{p.type === 'module' && (facets.length > 0 || inherited.length > 0) && <><div style={{ height: 16 }} /><FacetList k={k} facets={facets} inherited={inherited} /></>}{p.type === 'scenario' && <><div style={{ height: 16 }} /><ScenarioExtras k={k} p={p} envs={envs} /></>}<div style={{ height: 16 }} />{p.type === 'infrastructure' && <><FidelityByEnv envs={envs} here={p.id} /><div style={{ height: 16 }} /></>}<ReferencedBy k={k} p={p} />{p.type !== 'module' && <><div style={{ height: 16 }} /></>}</>)}
            {tab === 'facets' && <FacetList k={k} facets={facets} inherited={inherited} />}
            {tab === 'code' && p.type !== 'module' && <CodePanel p={p} g={g} />}
          </div>
        </>
      )}
      <Owed k={k} p={p} />
    </div>
  );
}


/** Its own flows in one figure: how many passed of them, the ring of passed, failed and not run, and where they are. */
export function flowsTile(own: FlowInfo[], loaded: boolean, to?: string): Tile {
  const n = (d: DotState) => own.filter((f) => flowDot(f) === d).length, pass = n('ok'), fail = n('err'), idle = own.length - pass - fail;
  return {
    label: tr('Flujos que pasan'), icon: Workflow, to, parts: [{ tone: 'ok', n: pass }, { tone: 'err', n: fail }, { tone: 'idle', n: idle }], total: own.length,
    value: <>{pass}<span className="faint"> / {loaded ? own.length : '…'}</span></>,
    sub: fail ? plural(fail, tr('falla'), tr('fallan')) : idle ? plural(idle, tr('sin ejecutar'), tr('sin ejecutar')) : own.length ? tr('sin fallos') : tr('ninguno todavía'),
  };
}
const rowsOf = (p: DocPiece, name: string) => (Array.isArray(p.fields[name]) ? (p.fields[name] as unknown[]).length : 0);
/** The share of lines its tests cover, over these projects: a ring and a percentage, or what it lacks. */
export function coverageTile(cov: AppCoverage | undefined, repos: string[] | null, running: boolean, to: string): Tile {
  const mine = (cov?.repos ?? []).filter((r) => r.reports.length && (!repos || repos.includes(r.repo)));
  const lines = mine.reduce((a, r) => ({ covered: a.covered + r.lines.covered, total: a.total + r.lines.total }), { covered: 0, total: 0 });
  return {
    label: tr('Cobertura'), icon: Gauge, to, parts: [{ tone: 'ok', n: lines.covered }], total: lines.total, running,
    value: running ? tr('Midiendo…') : mine.length ? `${pct(lines)} %` : '—',
    sub: !cov ? '…' : mine.length ? (repos ? repos.join(', ') : tr('{n} de {m} proyectos con informe de cobertura', { n: mine.length, m: cov.repos.length })) : tr('sin informe: «Medir la cobertura» en su proyecto'),
  };
}
/** The code it is anchored to changed since it was verified: one line, and the button that marks it still true. */
export function staleTodo(p: DocPiece, reload: () => void): Todo[] {
  if (p.freshness !== 'stale') return [];
  const t = tr('El código anclado cambió desde {commits}', { commits: commits(p) });
  return [{ key: 'stale', text: t, plain: t, action: <button className="btn sm" onClick={() => { void api('/api/knowledge/verify', { method: 'POST', body: { id: p.id } }).then(() => { toast(tr('Verificada contra el código actual')); reload(); }); }}><RefreshCw />{tr('Sigue siendo cierta')}</button> }];
}
/** Whether its documentation is whole: «Documentada», or «Incompleta» with its note (the smaller of its two). */
export function docState(p: DocPiece): SheetState {
  const score = p.sheet?.shown ?? p.note.score;
  if (score >= 100) return { tone: 'ok', word: tr('Documentada') };
  return { tone: score >= 50 ? 'warn' : 'err', word: tr('Incompleta · {score}', { score }), title: tr('Nota {score} de 100', { score }) };
}
/** Opens «Lo que debe» and brings it into sight. */
const toOwed = () => { const d = document.getElementById('owed') as HTMLDetailsElement | null; if (d) { d.open = true; d.scrollIntoView({ behavior: glide(), block: 'start' }); } };

/**
 * What a piece's sheet opens with: its kind and name, how it is doing (its flows, its contrast with the code, whether it is
 * up to date and whole), the figures that say most of its kind, and the first things it still owes.
 */
function PieceSummary({ k, g, p, flows, envs, reload, badge, meta, actions }: { k: KnowledgeData; g: Indexed | null; p: DocPiece; flows?: FlowInfo[]; envs?: EnvSummary[]; reload: () => void; badge: ReactNode; meta: ReactNode; actions: ReactNode }) {
  const app = p.type === 'application';
  const homes = (p.homes?.projects ?? []).map((r) => r.replace(/^repo:/, ''));
  const owed = useOwed(k, p);
  const arch = useApi<ArchitectureCheck[]>(p.type === 'architecture' ? '/api/architecture' : null).data?.find((a) => a.piece === p.id);
  const covApi = useApi<AppCoverage>(app || (p.type === 'module' && homes.length) ? '/api/coverage' : null), cov = covApi.data;
  // what an infrastructure's SLO and a test plan's scope hold against what was measured: the rows their panels read
  const slo = useApi<SloResult[]>(p.type === 'infrastructure' ? `/api/slo?id=${encodeURIComponent(p.id)}` : null).data;
  const plan = useApi<PlanRowContrast[]>(p.type === 'test-plan' ? `/api/testplan?id=${encodeURIComponent(p.id)}` : null).data;
  // the application's coverage tile follows a measurement wherever it was started, and leads to where it is taken
  const covRepo = app ? (cov?.repos.find((r) => r.reports.length) ?? cov?.repos[0])?.repo : undefined;
  const covJob = useJob(covRepo ? jobSpec('coverage', { repo: covRepo }) : null, covApi.reload);
  const byId = new Map((flows ?? []).map((f) => [f.id, f]));
  // the application's flows are its journeys: the abuse cases are told in «Seguridad»
  const own = app ? (flows ?? []).filter((f) => f.exists && k.pieces.find((x) => x.id === f.id)?.kind !== 'abuse') : p.type === 'flow' ? [byId.get(p.id)].filter((f): f is FlowInfo => Boolean(f)) : ownFlows(k, p.id).flatMap((id) => byId.get(id) ?? []);
  const failing = own.filter((f) => flowDot(f) === 'err'), passing = own.filter((f) => flowDot(f) === 'ok');
  const conv = p.type === 'convention' ? k.conventions[p.id] : undefined;
  const broken = arch ? new Set(arch.violations.map((v) => v.index)).size : 0;
  const threats = (p.fields.threats ?? []) as Rows;

  const states: SheetState[] = [];
  if (own.length) states.push(failing.length ? { tone: 'err', word: tr('Falla'), title: failing.map((f) => f.title).join(', ') } : passing.length ? { tone: 'ok', word: tr('Pasa') } : { tone: 'idle', word: tr('Sin ejecutar') });
  if (conv?.violations.length) states.push({ tone: 'err', word: plural(conv.violations.length, tr('incumplimiento'), tr('incumplimientos')) });
  else if (conv?.unchecked?.length) states.push({ tone: 'run', word: tr('Sin comprobar'), title: conv.unchecked.map((u) => `${u.rule}: ${u.reason}`).join('\n') });
  else if (conv) states.push({ tone: 'ok', word: tr('Se cumple') });
  if (broken) states.push({ tone: 'err', word: plural(broken, tr('regla rota'), tr('reglas rotas')) });
  const planBad = (plan ?? []).filter((r) => r.missing.length || r.below), sloBad = (slo ?? []).filter((r) => r.breached.length);
  if (planBad.length + sloBad.length) states.push({ tone: 'err', word: tr('{n} sin cumplir', { n: planBad.length + sloBad.length }) });
  const see = (at: string, rows: unknown[] | undefined, n: number): Todo[] => { const t = tr('{n} de {all} sin cumplir', { n, all: rows?.length ?? 0 }); return n ? [{ key: at, text: t, plain: t, action: <button className="btn sm" onClick={() => reveal(at)}>{tr('Ver')}</button> }] : []; };
  if (p.progress) states.push({ tone: p.progress.state === 'done' ? 'ok' : 'run', word: PROGRESS[p.progress.state], title: p.progress.state === 'done' ? reasonText(p.progress.reasons[0]) : undefined });
  if (p.freshness === 'stale') states.push({ tone: 'warn', word: tr('Desactualizada'), title: tr('El código anclado cambió') });
  states.push(docState(p));

  // the figures of its kind first, then how many of each list it holds, how much of it is written and when it was verified
  const live: Tile[] = [];
  const used = new Set<string>();
  if (app) {
    const own2 = (envs ?? []).filter((e) => !/^f-/.test(e.env)), ready = own2.filter((e) => e.state === 'ready');
    live.push(
      flowsTile(own, Boolean(flows), href('tests', 'flows')),
      { label: tr('Entornos listos'), icon: Container, to: href('envs'), parts: [{ tone: 'ok', n: ready.length }], total: own2.length, value: <>{ready.length}<span className="faint"> / {envs ? own2.length : '…'}</span></>, sub: ready.length ? ready.map((e) => e.env).join(', ') : tr('ninguno levantado') },
      { label: tr('Servicios'), icon: Server, to: href('map'), value: g?.map.nodes.filter((n) => n.type === 'service').length ?? '—', sub: g ? plural(g.map.repos.length, tr('proyecto leído'), tr('proyectos leídos')) : tr('sin leer el código') },
      coverageTile(cov, null, covJob.state === 'running', covRepo ? href('repos', covRepo, 't', 'coverage') : href('repos')),
    );
  } else if (p.type === 'flow') {
    const f = own[0];
    if (f) live.push({ label: tr('Último run'), icon: Play, value: lastWord(f)[1], sub: f.last ? ago(f.last.at) : undefined, parts: [{ tone: flowDot(f) === 'idle' ? 'idle' : flowDot(f) === 'err' ? 'err' : 'ok', n: 1 }], total: 1, to: f.last ? href('runs', f.last.run, f.slug) : undefined });
    if (rowsOf(p, 'steps')) { used.add('steps'); live.push({ label: k.shapes.flow.fields.find((x) => x.name === 'steps')?.heading ?? 'steps', value: rowsOf(p, 'steps'), to: href('docs', p.id, 't', 'doc') }); }
  } else if (CONTAINERS.includes(p.type)) {
    const cases = (p.fields.usecases ?? []) as Rows;
    if (cases.length) {
      used.add('usecases');
      const st = cases.map((r) => { const f = r.flow ? byId.get(r.flow) : undefined; return !f?.last ? 'idle' : f.last.status === 'failed' ? 'err' : 'ok'; });
      const ok = st.filter((x) => x === 'ok').length, bad = st.filter((x) => x === 'err').length;
      live.push({ label: tr('Casos probados'), icon: CircleCheck, value: <>{ok}<span className="faint"> / {cases.length}</span></>, parts: [{ tone: 'ok', n: ok }, { tone: 'err', n: bad }], total: cases.length, sub: bad ? plural(bad, tr('falla'), tr('fallan')) : cases.length - ok ? tr('{n} sin probar', { n: cases.length - ok }) : tr('todos en verde') });
    }
    live.push(flowsTile(own, Boolean(flows), p.type === 'module' ? href('docs', p.id, 't', 'flows') : undefined));
    if (p.type === 'module' && homes.length) live.push(coverageTile(cov, homes, false, href('repos', homes[0], 't', 'coverage')));
    if (g && p.anchors?.length) live.push({ label: tr('Endpoints'), icon: Plug, value: ownedEndpoints(g, p).length, sub: plural(p.anchors.length, tr('ancla'), tr('anclas')), to: p.type === 'module' ? href('docs', p.id, 't', 'code') : undefined });
  }
  if (conv) {
    used.add('check');
    live.push({ label: tr('Incumplimientos'), icon: Ruler, value: conv.violations.length, parts: [{ tone: conv.violations.length ? 'err' : 'ok', n: 1 }], total: 1, sub: plural(conv.checked, tr('fichero revisado'), tr('ficheros revisados')) });
    live.push({ label: tr('Comprobaciones'), value: rowsOf(p, 'check'), sub: conv.unchecked?.length ? tr('{n} sin poder correr', { n: conv.unchecked.length }) : tr('todas corren') });
  }
  if (p.type === 'architecture') {
    used.add('rules').add('threats');
    if (arch) live.push({ label: tr('Reglas que se cumplen'), icon: Ruler, value: <>{arch.rules.length - broken}<span className="faint"> / {arch.rules.length}</span></>, parts: [{ tone: 'ok', n: arch.rules.length - broken }, { tone: 'err', n: broken }], total: arch.rules.length, open: 'arch-rules-h', sub: broken ? plural(arch.violations.length, tr('importación la rompe'), tr('importaciones la rompen')) : tr('ninguna rota') });
    if (threats.length) {
      const tone = (r: Rows[number]) => THREAT_TONE[r.status] ?? 'err', open = threats.filter((r) => tone(r) === 'err').length;
      live.push({ label: tr('Amenazas'), icon: CircleAlert, value: <>{threats.length - open}<span className="faint"> / {threats.length}</span></>, parts: [{ tone: 'ok', n: threats.filter((r) => tone(r) === 'ok').length }, { tone: 'warn', n: threats.filter((r) => tone(r) === 'warn').length }, { tone: 'err', n: open }], total: threats.length, sub: open ? tr('{n} abiertas', { n: open }) : tr('mitigadas o aceptadas') });
    }
  }
  if (slo?.length) {
    used.add('slo');
    const met = slo.filter((r) => r.got && !r.breached.length).length, bad = slo.filter((r) => r.breached.length).length;
    live.push({ label: tr('SLO que se cumplen'), icon: Gauge, value: <>{met}<span className="faint"> / {slo.length}</span></>, parts: [{ tone: 'ok', n: met }, { tone: 'err', n: bad }], total: slo.length, open: 'slo-h', sub: bad ? tr('{n} sin cumplir', { n: bad }) : slo.length - met ? tr('{n} sin medir', { n: slo.length - met }) : tr('todos') });
  }
  if (plan?.length) {
    used.add('scope');
    const unmet = plan.filter((r) => r.missing.length || r.below).length;
    live.push({ label: tr('Objetivos que se cumplen'), icon: CircleCheck, value: <>{plan.length - unmet}<span className="faint"> / {plan.length}</span></>, parts: [{ tone: 'ok', n: plan.length - unmet }, { tone: 'err', n: unmet }], total: plan.length, open: 'tp-h', sub: unmet ? tr('{n} sin cumplir', { n: unmet }) : tr('según sus pruebas y flujos') });
  }
  if (p.type === 'decision') live.push({ label: tr('Estado'), value: STATUS[p.status] ?? p.status, sub: typeof p.meta?.number === 'string' ? p.meta.number : undefined, parts: [{ tone: statusDot(p.status) === 'ok' ? 'ok' : statusDot(p.status) === 'idle' ? 'idle' : 'run', n: 1 }], total: 1 });
  if (p.progress) live.push({ label: tr('Progreso'), value: PROGRESS[p.progress.state], sub: p.progress.state === 'done' ? undefined : plural(p.progress.reasons.length, tr('cosa pendiente'), tr('cosas pendientes')) });
  const fields = k.shapes[p.type].fields;
  const counts: Tile[] = fields.filter((f) => !used.has(f.name) && rowsOf(p, f.name) > 0).map((f) => ({ label: f.heading, value: rowsOf(p, f.name), ...(p.type === 'flow' ? { to: href('docs', p.id, 't', 'doc') } : { open: `f-${f.name}` }) }));
  const written = fields.filter((f) => hasValue(p.fields[f.name])).length;
  const rest: Tile[] = [
    ...counts.slice(0, 2),
    { label: tr('Secciones escritas'), value: <>{written}<span className="faint"> / {fields.length}</span></>, parts: [{ tone: 'ok', n: written }], total: fields.length },
    ...(p.verified ? [{ label: tr('Verificada'), value: ago(p.verified.at), sub: date(p.verified.at), title: commits(p) }] : []),
  ];
  const tiles = [...live, ...rest].slice(0, Math.max(4, live.length));

  const todo: Todo[] = [
    ...staleTodo(p, reload),
    ...(p.type === 'flow' ? [] : failing.slice(0, 3).map((f) => { const t = tr('«{title}» falló en su último run', { title: f.title }); return { key: `fail-${f.id}`, text: t, plain: t, action: whereFailed(f) ? <a className="btn sm" href={whereFailed(f)}>{tr('Ver dónde falló')}</a> : undefined }; })),
    // a test plan's targets and an infrastructure's SLO that what was measured does not meet, with the way to their rows
    ...see('tp-h', plan, planBad.length), ...see('slo-h', slo, sloBad.length),
    ...(p.progress && p.progress.state !== 'done' ? p.progress.reasons.map((r, i) => { const t = reasonText(r); return { key: `prog-${i}`, text: t, plain: t }; }) : []),
    ...(owed?.lines ?? []),
  ];
  return (
    <SheetSummary badge={badge} title={p.title} sub={p.summary} states={states} meta={meta} actions={actions} tiles={tiles} todo={todo}
      more={<button type="button" className="linkish" onClick={toOwed}>{tr('Ver todo lo que debe ({n}) ›', { n: todo.length })}</button>} />
  );
}

/** The application's secrets: the pieces that say where they live, and the variables and secrets of every env, edited here (one place for both). */
function AppVars() {
  const ws = useApi<WorkspaceInfo>('/api/workspace');
  return <Vars app={ws.data?.app ?? '<app>'} repos={ws.data?.repos.map((r) => r.name) ?? []} />;
}

/** A module's tabs that show its pieces with what its code says, instead of a list: contracts, test plans, secrets. */
const OWN_VIEW = ['p-contract', 'p-test-plan', 'p-secrets'];

/** One kind of piece under this one: what each is for and what it holds, and a way to write the next. */
function PieceList({ k, p, type, under }: { k: KnowledgeData; p: DocPiece; type: string; under: (x: DocPiece) => boolean }) {
  const list = k.pieces.filter((x) => x.type === type && under(x));
  const I = iconOf({ type });
  return (
    <section className="panel">
      <header><h3 style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><I size={16} />{piecesLabel(type)}</h3>
        {addsHere(k, p, type) && <div className="meta"><a className="btn sm" href={href('docs', 'new', type, p.id)}><Plus />{tr('Crear')}{' '}{pieceLabel(type).toLowerCase()}</a></div>}</header>
      <Explain as="p" className="api-note">{k.shapes[type as keyof typeof k.shapes]?.question}</Explain>
      {list.length ? <PieceFeed k={k} list={list} />
        : <div className="empty">{tr('Todavía no hay')}{' '}{piecesLabel(type).toLowerCase()}{' '}{tr('aquí.')}</div>}
    </section>
  );
}

/**
 * What a piece in a list is doing now, as a tone and a word: a convention, whether its code keeps it; any piece, its
 * code moved under it, a status that is not the usual one or a document still incomplete. Nothing when all is as it
 * should be and there is nothing to measure: «Activo» on every row says nothing.
 */
export function liveOf(k: KnowledgeData, x: DocPiece): { tone: Tone; word: string; title?: string } | undefined {
  if (x.type === 'convention') {
    const c = k.conventions[x.id];
    if (!c) return { tone: 'idle', word: tr('Sin regla'), title: tr('Ninguna regla la comprueba en el código') };
    if (c.violations.length) return { tone: 'err', word: plural(c.violations.length, tr('incumplimiento'), tr('incumplimientos')), title: c.violations.slice(0, 5).map((v) => `${v.file}${v.line ? `:${v.line}` : ''}`).join('\n') };
    if (c.unchecked?.length) return { tone: 'run', word: tr('Sin comprobar'), title: c.unchecked.map((u) => `${u.rule}: ${u.reason}`).join('\n') };
    return { tone: 'ok', word: tr('Se cumple') };
  }
  if (x.freshness === 'stale') return { tone: 'warn', word: tr('Desactualizada'), title: tr('El código anclado cambió') };
  if (x.status !== 'active') { const d = statusDot(x.status); return { tone: d === 'ok' ? 'ok' : d === 'idle' ? 'idle' : 'run', word: STATUS[x.status] ?? x.status }; }
  const d = docState(x);
  return d.tone === 'ok' ? undefined : { tone: d.tone, word: d.word, title: d.title };
}
const TONE_ORDER: Tone[] = ['err', 'warn', 'run', 'idle', 'ok'];

/** A list of pieces with how it stands on top: a ring of their states and a chip per state, each a filter of the list. */
function PieceFeed({ k, list }: { k: KnowledgeData; list: DocPiece[] }) {
  const lives = new Map(list.map((x) => [x.id, liveOf(k, x)]));
  const words = [...new Map([...lives.values()].filter((l) => l !== undefined).map((l) => [l.word, l.tone])).entries()].sort((a, b) => TONE_ORDER.indexOf(a[1]) - TONE_ORDER.indexOf(b[1]));
  const [only, setOnly] = useState<string>();
  const count = (w: string) => [...lives.values()].filter((l) => l?.word === w).length;
  const shown = only ? list.filter((x) => lives.get(x.id)?.word === only) : list;
  return (
    <>
      {words.length > 0 && (
        <div className="feed-sum">
          <Donut size={28} parts={TONE_ORDER.map((t) => ({ tone: t, n: [...lives.values()].filter((l) => l?.tone === t).length }))} total={list.length} />
          {words.map(([w, t]) => <button key={w} type="button" className={`${CHIP[t]} feed-filter`} aria-pressed={only === w} onClick={() => setOnly(only === w ? undefined : w)}>{w}<span className="num">{count(w)}</span></button>)}
          {only && <button type="button" className="linkish" onClick={() => setOnly(undefined)}>{tr('Ver las {n}', { n: list.length })}</button>}
        </div>
      )}
      <ul className="feed piece-feed">{shown.map((x) => <PieceRow key={x.id} k={k} x={x} live={lives.get(x.id)} />)}</ul>
    </>
  );
}

/** A piece in a list: its title and how it stands now, what it is for (its summary) and what it holds, so nobody has to open it to know. */
export function PieceRow({ k, x, live = liveOf(k, x) }: { k: KnowledgeData; x: DocPiece; live?: ReturnType<typeof liveOf> }) {
  const holds = holdsOf(k, x);
  return (
    <li className={`feed-2 piece-row${live ? ` t-${live.tone}` : ''}`}>
      <span className="piece-row-h"><a className="main rowlink" href={pageOf(x.id)}>{x.title}</a>{live && <span className={CHIP[live.tone]} title={live.title}>{live.word}</span>}</span>
      {x.summary && <span className="piece-row-d"><Inline text={x.summary} /></span>}
      {holds && <span className="piece-row-d faint">{holds}</span>}
    </li>
  );
}

type Rows = Array<Record<string, string>>;
/** What a piece holds, in one line: a contract's operations and events, a test plan's targets and levels, the secrets a «Secretos» names, a data model's entities. */
function holdsOf(k: KnowledgeData, x: DocPiece): string {
  const rows = (f: string) => (Array.isArray(x.fields[f]) ? (x.fields[f] as Rows) : []);
  const title = (id: string) => k.pieces.find((y) => y.id === id)?.title ?? id;
  if (x.type === 'contract') return [rows('operations').length && plural(rows('operations').length, tr('operación'), tr('operaciones')), rows('events').length && plural(rows('events').length, tr('evento'), tr('eventos')), rows('errors').length && plural(rows('errors').length, tr('error'), tr('errores'))].filter(Boolean).join(' · ');
  if (x.type === 'test-plan') return rows('scope').filter((r) => r.target).map((r) => `${title(r.target)}: ${r.levels ?? '—'}`).join(' · ');
  if (x.type === 'secrets') return rows('needs').map((r) => r.secret).filter(Boolean).join(', ');
  if (x.type === 'data-model') return rows('entities').map((r) => r.entity).filter(Boolean).join(', ');
  if (x.type === 'specification') return [x.progress && PROGRESS[x.progress.state], plural(rows('acceptance').length, tr('criterio'), tr('criterios'))].filter(Boolean).join(' · ');
  return '';
}

/**
 * A module's tests: what its test plans ask of it, then the tests of its code by level and the flows that walk it, as
 * its service's sheet shows them.
 */
function ModuleTests({ k, g, p, under, flows }: { k: KnowledgeData; g: Indexed | null; p: DocPiece; under: (x: DocPiece) => boolean; flows?: FlowInfo[] }) {
  const live = useApi<LiveData>(`/api/live?id=${encodeURIComponent(p.id)}`);
  const eps = g && p.anchors?.length ? ownedEndpoints(g, p) : [];
  const own = new Set(ownFlows(k, p.id)), ids = new Set(eps.map((e) => e.id));
  // its own flows, and those whose last run walked an endpoint of its code
  const mine = (flows ?? []).filter((f) => own.has(f.id) || f.last?.endpoints.some((e) => ids.has(e.id)));
  const covApi = useApi<(Counted & { measured: string[]; unmeasured: string[] }) | null>(p.anchors?.length ? `/api/piece-coverage?id=${encodeURIComponent(p.id)}` : null), cov = covApi.data;
  const repo = p.homes?.projects[0]?.replace(/^repo:/, '');
  // measured from here as on its project's page, against the minimum its project holds (the policy, else 80 %)
  const job = useJob(repo ? jobSpec('coverage', { repo }) : null, covApi.reload);
  const plan = useApi<DiffCoverage>(repo ? `/api/diff-coverage?repo=${encodeURIComponent(repo)}` : null).data?.minimum;
  return (
    <>
      <TestPlans k={k} p={p} under={under} tests={live.data?.tests} flows={(flows ?? []).filter((f) => own.has(f.id))} />
      <div style={{ height: 16 }} />
      <TestsPanel title={tr('Pruebas de su código')} files={live.data?.tests ?? (live.error ? [] : undefined)} reload={live.reload} eps={eps} flows={flows} mine={mine}
        note={cov !== undefined && repo ? <span className="module-cov">
          {cov ? (plan ? <Meter value={Math.round((cov.covered / cov.total) * 1000) / 10} target={plan} max={100} label={tr('Cobertura de su código')} format={(n) => `${dec(n)} %`} /> : <b>{tr('Cobertura de su código: {pct} %', { pct: pct(cov) ?? 0 })}</b>) : <span className="faint">{tr('Cobertura de su código sin medir')}</span>}
          <CoverageAction job={job} lines={cov ?? undefined} />
          {cov && <span className="faint" style={{ flexBasis: '100%' }}>{cov.unmeasured.length ? tr('{n} líneas de {measured}; {unmeasured} no lo mide ningún informe.', { n: cov.total, measured: cov.measured.join(', ') || '—', unmeasured: cov.unmeasured.join(', ') }) : tr('{n} líneas, según los informes de cobertura más nuevos de sus proyectos.', { n: cov.total })}</span>}
        </span> : undefined}
        empty={p.anchors?.length ? <>{tr('Ninguna prueba cuelga de sus anclas.')}{' '}<span className="faint">{tr('Una prueba es de esta pieza si su fichero cuelga de la carpeta de sus anclas o de su espejo en')}{' '}<code>src/test</code>.</span></> : tr('Sin anclas al código: ánclalo y Laru encontrará sus pruebas.')} />
    </>
  );
}

/** A level a plan asks for, as the module's tests and flows meet it now; a level Laru does not run (contract…) is only said. */
type Met = { state: 'ok' | 'err' | 'none'; text: string };
function metOf(level: string, tests: LiveTest[] | undefined, flows: FlowInfo[]): Met | undefined {
  const lv = /e2e|punta|end.to.end/i.test(level) ? 'e2e' : /integra/i.test(level) ? 'integration' : /unit/i.test(level) ? 'unit' : undefined;
  if (lv === 'e2e') {
    // its own flows, by their last run
    if (!flows.length) return { state: 'none', text: tr('ningún flujo') };
    const bad = flows.filter((f) => f.last?.status === 'failed').length, idle = flows.filter((f) => !f.last).length;
    return bad ? { state: 'err', text: tr('{n} de {all} flujos fallan', { n: bad, all: flows.length }) }
      : idle ? { state: 'none', text: tr('{n} de {all} flujos sin ejecutar', { n: idle, all: flows.length }) } : { state: 'ok', text: plural(flows.length, tr('flujo pasa'), tr('flujos pasan')) };
  }
  if (!lv || !tests) return undefined;
  // the tests of its code at that level, by their newest report
  const mine = tests.filter((x) => x.level === lv);
  if (!mine.length) return { state: 'none', text: tr('ninguna prueba') };
  const t = tally(mine);
  return t.failed ? { state: 'err', text: plural(t.failed, tr('falla'), tr('fallan')) } : t.passed && !t.none ? { state: 'ok', text: plural(t.passed, tr('pasa'), tr('pasan')) }
    : { state: 'none', text: t.passed ? tr('{n} sin resultado', { n: t.none }) : tr('Sin ejecutar') };
}
const MET_ICON = { ok: CircleCheck, err: CircleX, none: CircleDashed };

/**
 * What must be tested of a module, wherever it is written: each row of a test plan whose target is it, a part of it or
 * what holds it (the levels it needs and its minimum), and the plans under it that name none of those. Each level says
 * how the module meets it now (its tests' newest reports, its flows' last runs), and a ring how many rows are met.
 */
function TestPlans({ k, p, under, tests, flows }: { k: KnowledgeData; p: DocPiece; under: (x: DocPiece) => boolean; tests?: LiveTest[]; flows: FlowInfo[] }) {
  const byId = new Map(k.pieces.map((x) => [x.id, x]));
  const above = new Set<string>();
  for (let x = byId.get(p.parent ?? ''); x; x = byId.get(x.parent ?? '')) above.add(x.id);
  const about = (id: string) => id === p.id || above.has(id) || (byId.has(id) && under(byId.get(id)!));
  const plans = k.pieces.filter((x) => x.type === 'test-plan');
  const rows = plans.flatMap((tp) => ((Array.isArray(tp.fields.scope) ? tp.fields.scope : []) as Rows).filter((r) => r.target && about(r.target)).map((r) => ({ tp, r })));
  const rest = plans.filter((x) => under(x) && !rows.some((y) => y.tp.id === x.id));
  const write = href('docs', 'new', 'test-plan', p.id);
  // a row is met when every level Laru can tell is met, and fails when one fails
  const levels = (r: Rows[number]) => String(r.levels ?? '').split(/\s*,\s*/).filter(Boolean);
  const states = rows.map(({ r }) => { const ms = levels(r).map((l) => metOf(l, tests, flows)).filter((m): m is Met => Boolean(m)); return ms.some((m) => m.state === 'err') ? 'err' : ms.length && ms.every((m) => m.state === 'ok') ? 'ok' : 'none'; });
  const t = { passed: states.filter((x) => x === 'ok').length, failed: states.filter((x) => x === 'err').length, skipped: 0, none: states.filter((x) => x === 'none').length };
  return (
    <section className="panel" aria-labelledby="plans-h">
      <header><h3 id="plans-h">{tr('Planes de pruebas')}</h3><div className="meta"><Origin of="declared" /><a className="btn sm" href={write}><Plus />{tr('Crear plan de pruebas')}</a></div></header>
      <Lead short={tr('Qué debe probarse de este módulo y cuánto debe pasar')}>{tr('Qué debe probarse de este módulo y a qué nivel —unitarias, de integración, de contrato o flujos de punta a punta— y lo mínimo que tiene que pasar, según los planes de pruebas que lo nombran.')}</Lead>
      {rows.length > 0 && (
        <div className="tsum">
          <Ring t={t} size={34} />
          <div className="tsum-text">
            <p className="tsum-h">{t.failed ? tr('{n} de {all} sin cumplir', { n: t.failed, all: rows.length }) : t.passed === rows.length ? tr('Todo lo que piden se cumple') : tr('{n} de {all} se cumplen', { n: t.passed, all: rows.length })}</p>
            <p className="tsum-sub"><span>{plural(rows.length, tr('compromiso'), tr('compromisos'))}</span><span>{tr('según sus pruebas y el último run de sus flujos')}</span></p>
          </div>
        </div>
      )}
      {rows.length ? (
        <div className="body scroll-x"><table className="t plan-t"><thead><tr><th>{tr('Qué')}</th><th>{tr('Niveles')}</th><th>{tr('Mínimo')}</th><th>{tr('Lo pide')}</th></tr></thead><tbody>
          {rows.map(({ tp, r }, i) => (
            <tr key={i}>
              <td>{byId.has(r.target) ? <a className="rowlink" href={pageOf(r.target)}>{byId.get(r.target)!.title}</a> : <span className="mono">{r.target}</span>}</td>
              <td><span className="plan-lvs">{levels(r).map((l) => { const m = metOf(l, tests, flows), I = m && MET_ICON[m.state]; return m && I ? <span key={l} className={`plan-lv ${m.state}`}><I aria-hidden="true" /><span>{l}</span><span className="plan-lv-t">{m.text}</span></span> : <span key={l} className="chip">{l}</span>; })}</span></td>
              <td className="wrap">{r.minimum ? <Inline text={r.minimum} /> : <span className="faint">—</span>}</td>
              <td><a className="rowlink" href={pageOf(tp.id)} title={tp.summary}>{tp.title}</a></td>
            </tr>
          ))}
        </tbody></table></div>
      ) : <div className="empty">{tr('Ningún plan de pruebas dice todavía qué probar de este módulo.')}{' '}<a className="rowlink" href={write}>{tr('Crear plan de pruebas')}</a></div>}
      {rest.length > 0 && <ul className="feed">{rest.map((x) => <PieceRow key={x.id} k={k} x={x} />)}</ul>}
    </section>
  );
}

/**
 * A module's secrets: each variable its code reads, as its service's sheet shows it, with what a «Secretos» piece says
 * of it (what for, where it lives, who rotates it and how often); and what its own «Secretos» name that its code does not read.
 */
function ModuleSecrets({ k, g, p, under }: { k: KnowledgeData; g: Indexed | null; p: DocPiece; under: (x: DocPiece) => boolean }) {
  const live = useApi<LiveData>(`/api/live?id=${encodeURIComponent(p.id)}`);
  if (!g || (!live.data && !live.error)) return <section className="panel"><div className="body"><Skeleton lines={4} /></div></section>;
  // the map's facts read where its live data says: in its own files, with who passes each one
  const at = new Set((live.data?.vars ?? []).map((v) => `${v.file}:${v.line ?? ''}`));
  const reads = g.map.facts.filter((f) => f.p === 'reads-var' && f.anchor && at.has(`${f.anchor.repo}:${f.anchor.path}:${f.anchor.line ?? ''}`));
  const ids = new Set(reads.map((f) => f.o)), who = new Set(reads.map((f) => f.s));
  const vars = [...reads, ...g.map.facts.filter((f) => f.p === 'declares-var' && ids.has(f.o) && who.has(f.s))];
  const read = new Set([...ids].flatMap((id) => secretNames({ secret: g.nodes.get(id)?.name ?? id.replace(/^var:/, '') })));
  const unread = k.pieces.filter((x) => x.type === 'secrets' && under(x)).flatMap((x) => ((Array.isArray(x.fields.needs) ? x.fields.needs : []) as Rows).filter((r) => r.secret && !secretNames(r).some((n) => read.has(n))).map((r) => ({ x, r })));
  const write = href('docs', 'new', 'secrets', p.id);
  return (
    <>
      <ServiceVars g={g} k={k} vars={vars} action={<a className="btn sm" href={write}><Plus />{tr('Crear secretos')}</a>}
        lead={<Lead short={tr('Lo que lee al arrancar: sus variables y secretos')}>{tr('Lo que lee el código de este módulo al arrancar: para qué es cada variable y, si es un secreto, dónde vive, quién lo rota y cada cuánto, como lo dice una pieza «Secretos»; dónde la lee y qué valor tiene en cada entorno. Un secreto se muestra solo si lo pides.')}</Lead>} />
      {unread.length > 0 && (
        <section className="panel" style={{ marginTop: 16 }} aria-labelledby="unread-h"><header><h3 id="unread-h">{tr('Declarados y que su código no lee')}</h3><div className="meta"><Origin of="declared" /></div></header>
          <ul className="feed">{unread.map(({ x, r }, i) => <li key={i} className="feed-2"><span className="piece-row-h"><span className="mono">{r.secret}</span><a className="faint rowlink" href={pageOf(x.id)}>{x.title}</a></span>{r.purpose && <span className="piece-row-d"><Inline text={r.purpose} /></span>}</li>)}</ul>
        </section>
      )}
    </>
  );
}




/** The document's note: a number, always with its words, and a shape of its own so colour is never the only signal. */
export const noteLevel = (n: number) => (n >= 80 ? 'good' : n >= 50 ? 'mid' : 'low');
export function NoteChip({ note, long, shown }: { note: DocNote; long?: boolean; shown?: number }) {
  const score = shown ?? note.score;
  // A perfect note says nothing; only what still owes something is shown.
  if (score >= 100) return null;
  const lvl = noteLevel(score);
  return <span className={`note note-${lvl}`} title={tr('{p0}: {score} de 100{p2}', { p0: shown === undefined ? tr('Nota del documento') : tr('El menor de la nota del documento y la de la hoja'), score, p2: note.owed.length ? tr('; debe {n}', { n: note.owed.length }) : '' })}><svg className="note-meter" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.5" /><circle cx="6" cy="6" r="4.5" pathLength="100" strokeDasharray={`${Math.max(0, Math.min(100, score))} 100`} transform="rotate(-90 6 6)" /></svg>{long ? tr('Nota {score}', { score }) : score}<span className="sr-only">{' '}{tr('de 100')}</span></span>;
}

/** What a piece still owes, in the words of its sections. */
export function owedText(k: KnowledgeData, p: DocPiece, o: DocNote['owed'][number]): string {
  const heading = k.shapes[p.type].fields.find((f) => o.at === `fields.${f.name}`)?.heading ?? o.at;
  if (o.key === 'required') return tr('Falta «{heading}».', { heading });
  if (o.key === 'diagram-missing') return tr('Falta el diagrama de «{heading}».', { heading });
  if (o.key === 'min-words') return tr('«{heading}» necesita al menos {p1} palabras.', { heading, p1: o.params?.min });
  if (o.key === 'summary-short') return tr('El resumen debe decir algo: al menos {p0} caracteres.', { p0: o.params?.min });
  if (o.key === 'relation-expected') return tr('Declara la relación {p0}.', { p0: o.params?.relation });
  if (o.key === 'vague') return tr('Dilo en concreto: {join}.', { join: String(o.params?.words ?? '').split(', ').map((w) => `«${w}»`).join(', ') });
  if (o.key === 'unknown-endpoint') return tr('Nombra endpoints que el código no tiene: {p0}.', { p0: o.params?.endpoints });
  if (o.key === 'operation-detail') return tr('Operaciones sin su resumen, su petición o su respuesta: {p0}.', { p0: o.params?.operations });
  if (o.key === 'event-detail') return tr('Eventos sin su para qué o su contenido: {p0}.', { p0: o.params?.events });
  return o.at;
}
/** One thing a container still owes, in words. */
export function owedItemText(k: KnowledgeData, p: DocPiece, o: OwedItem): string {
  if (o.key.startsWith('doc-')) return owedText(k, p, { key: o.key.slice(4), at: o.at ?? '', weight: o.weight, ok: false, params: o.params });
  const prm = o.params ?? {};
  if (o.key === 'anchors') return tr('Ánclalo al código del que habla: repo:ruta/**, y que encuentre ficheros.');
  if (o.key === 'usecase-flow') return tr('El caso «{case}» no tiene un flujo que lo pruebe.', { case: prm.case });
  if (o.key === 'contract') return tr('Su código expone {endpoints} endpoints y ningún contrato los declara.', { endpoints: prm.endpoints });
  if (o.key === 'endpoint-contracts') return tr('{missing} de sus {endpoints} endpoints no están en ningún contrato: {list}.', { missing: prm.missing, endpoints: prm.endpoints, list: prm.list });
  if (o.key === 'test-plan') return tr('Le falta un plan de pruebas.');
  if (o.key === 'submodule-named') return tr('Nombra {id} en «Submódulos».', { id: prm.id });
  if (o.key === 'child-sheet') return tr('La hoja de {id} aún no está al 100.', { id: prm.id });
  if (o.key === 'data-model') return tr('Le falta el modelo de datos del conjunto.');
  if (o.key === 'plan') return tr('Está en diseño: le falta un plan.');
  if (o.key === 'modules') return tr('El aplicativo no tiene ningún módulo.');
  if (o.key.startsWith('has-')) return lacksText([o.key.slice(4)]);
  if (o.key === 'retired-decision') return tr('Está retirado: falta el ADR que lo retiró.');
  if (o.key.startsWith('stage-') && o.stage) {
    const rest = o.key.slice(`stage-${o.stage}-`.length), said = reasonText({ key: rest, params: prm, text: rest });
    // what a stage lacks, in one sentence: «Para planificar le falta su plan.», «Para operar le falta el runbook de ds:x.»
    if (rest === 'no-pieces' && prm.pieces) return lacksText(String(prm.pieces).split(', '), STAGE[o.stage].toLowerCase());
    return rest === 'operate-guide-missing' && prm.list ? runbooksText(String(prm.list), STAGE[o.stage].toLowerCase()) : `${STAGE[o.stage]}: ${said}`;
  }
  return o.key;
}

const SEV_RANK: Record<string, number> = { error: 0, warning: 1, info: 2 };
/** What a piece still owes, structure and contrast, each with its way out: «Lo que debe» lists it whole, its summary the first. */
export function useOwed(k: KnowledgeData | undefined, p: DocPiece | undefined) {
  // Findings (code, documentation and runs disagreeing) live with the piece they are about; the rest, with the application.
  const fl = useApi<Finding[]>(p && CONTAINERS.includes(p.type) ? '/api/findings' : null);
  const ids = useMemo(() => new Set((k?.pieces ?? []).map((x) => x.id)), [k]);
  // an Architecture's contrast, from what its page already reads: each rule the imports break, each threat left bare
  const arch = useApi<ArchitectureCheck[]>(p?.type === 'architecture' ? '/api/architecture' : null).data?.find((a) => a.piece === p?.id);
  const { rel } = rulePaths(arch);
  if (!k || !p) return undefined;
  const appId = k.pieces.find((x) => x.type === 'application')?.id ?? '';
  const mine = (fl.data ?? []).filter((f) => !f.accepted && ownerOf(f.subject, ids, appId) === p.id).sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity]);
  const items: OwedItem[] = p.sheet?.items ?? p.note.owed.map((o) => ({ key: `doc-${o.key}`, kind: 'structure' as const, at: o.at, weight: o.weight, ok: false, params: o.params, action: 'complete' as const }));
  const owed = items.filter((i) => !i.ok), done = items.filter((i) => i.ok && i.accepted);
  const broken = arch?.rules.map((r) => ({ r, n: arch.violations.filter((v) => v.index === r.index).length })).filter((x) => x.n) ?? [];
  const bare = p.type === 'architecture' ? ((p.fields.threats ?? []) as Rows).filter((t) => String(t.threat ?? '').trim() && !String(t.mitigation ?? '').trim() && t.status !== 'accepted') : [];
  const toRules = () => { const h = document.getElementById('arch-rules-h'); if (h) h.scrollIntoView({ block: 'start' }); else location.hash = href('docs', p.id); };
  const go = (i: OwedItem) => i.action === 'create' && i.create ? <a className="btn sm" href={href('docs', 'new', i.create, p.id)}>{tr('Crear')}</a>
    : i.action === 'run' ? <button className="btn sm" onClick={() => document.getElementById('estado-h')?.scrollIntoView({ block: 'start' })}>{tr('Ejecutar')}</button>
    : i.action === 'review' ? <a className="btn sm" href={href('docs', p.id, 'edit')}>{tr('Revisar')}</a>
    : i.action === 'complete' ? <a className="btn sm" href={href('docs', p.id, 'edit')}>{tr('Completar')}</a> : null;
  const app = k.pieces.find((x) => x.type === 'application')?.title ?? '';
  // the same things, as one line each: what the summary shows first
  const lines: Todo[] = [
    ...broken.map(({ r, n }) => { const t = `${rel(r.from)} → ${rel(r.to)}: ${plural(n, tr('importación la rompe'), tr('importaciones la rompen'))}`; return { key: `rule-${r.index}`, text: t, plain: t, action: <button className="btn sm" onClick={toRules}>{tr('Ver')}</button> }; }),
    ...mine.map((f) => { const t = `${FINDING[f.type] ?? f.type}: ${findingText(f)}`; return { key: f.key, text: <><span className={`sev ${SEVERITY[f.severity].cls}`}><i aria-hidden="true" />{SEVERITY[f.severity].label}</span> <Inline text={t} /></>, plain: t, action: <button className="btn sm" onClick={() => { void copy(fixPrompt(f, app), tr('Copiado: pégalo en Claude Code y lo coge el agente developer')); }}>{tr('Pedir arreglo')}</button> }; }),
    ...owed.map((i, n) => { const t = owedItemText(k, p, i); return { key: `owed-${n}`, text: <Inline text={t} />, plain: t, action: go(i) ?? undefined }; }),
    ...bare.map((t, n) => ({ key: `threat-${n}`, text: <>{tr('Sin mitigación:')} <Inline text={String(t.threat)} /></>, plain: `${tr('Sin mitigación:')} ${t.threat}`, action: <a className="btn sm" href={href('docs', p.id, 'edit')}>{tr('Completar')}</a> })),
  ];
  return { fl, mine, owed, done, broken, bare, rel, toRules, go, lines };
}

/** «Lo que debe»: what the piece still owes, structure and contrast, each with its way out. */
function Owed({ k, p }: { k: KnowledgeData; p: DocPiece }) {
  const [accepting, setAccepting] = useState<OwedItem | null>(null);
  const [acceptingFinding, setAcceptingFinding] = useState<Finding | null>(null);
  const o = useOwed(k, p)!;
  const { fl, mine, owed, done, broken, bare, rel, toRules, go } = o;
  if (!owed.length && !done.length && !mine.length && !broken.length && !bare.length) return null;
  return (
    <details className="owed" id="owed">
      <summary id="owed-h" title={tr('Cada cosa que falta baja una de las dos notas')}>{tr('Lo que debe (')}{owed.length + mine.length + broken.length + bare.length}){' '}<NoteChip note={p.note} shown={p.sheet?.shown} /></summary>
      <ul className="owed-list">
        {broken.map(({ r, n }) => (
          <li key={`rule-${r.index}`}><span className="owed-kind">{tr('Contraste')}</span><span className="owed-text"><code>{rel(r.from)}</code> → <code>{rel(r.to)}</code>: {plural(n, tr('importación la rompe'), tr('importaciones la rompen'))}</span>
            <span className="owed-btns"><button className="btn sm" onClick={toRules}>{tr('Ver')}</button></span></li>
        ))}
        {bare.map((t, n) => (
          <li key={`threat-${n}`}><span className="owed-kind">{tr('Contraste')}</span><span className="owed-text">{tr('Sin mitigación:')}{' '}<Inline text={String(t.threat)} /></span>
            <span className="owed-btns"><a className="btn sm" href={href('docs', p.id, 'edit')}>{tr('Completar')}</a></span></li>
        ))}
        {owed.map((i, n) => (
          <li key={n}><span className="owed-kind">{i.kind === 'structure' ? tr('Estructura') : tr('Contraste')}</span><span className="owed-text"><Inline text={owedItemText(k, p, i)} /></span>
            <span className="owed-btns">{go(i)}{i.accept && <button className="btn sm" onClick={() => setAccepting(i)}>{tr('Aceptar con motivo')}</button>}</span></li>
        ))}
      </ul>
      {mine.length > 0 && (
        <ul className="owed-list">{mine.map((f) => (
          <li key={f.key}><span className="owed-kind">{tr('Hallazgo')}</span>
            <span className="owed-text"><span className={`sev ${SEVERITY[f.severity].cls}`}><i aria-hidden="true" />{SEVERITY[f.severity].label}</span> {FINDING[f.type] ?? f.type}: <Inline text={findingText(f)} /></span>
            <span className="owed-btns"><button className="btn sm" onClick={() => setAcceptingFinding(f)}>{tr('Aceptar con motivo')}</button>
              <button className="btn sm" onClick={() => copy(fixPrompt(f, k.pieces.find((x) => x.type === 'application')?.title ?? ''), tr('Copiado: pégalo en Claude Code y lo coge el agente developer'))}>{tr('Pedir arreglo')}</button></span></li>
        ))}</ul>
      )}
      {done.length > 0 && <details className="owed-done"><summary>{tr('Aceptados (')}{done.length})</summary><ul>{done.map((i, n) => <li key={n}><Inline text={owedItemText(k, p, i)} /> <span className="faint">— {i.accepted!.reason}{i.accepted!.until ? tr('. Hasta el {until}', { until: i.accepted!.until }) : ''}</span></li>)}</ul></details>}
      {acceptingFinding && <Accept f={{ key: acceptingFinding.key, title: tr('el hallazgo'), text: `${FINDING[acceptingFinding.type] ?? acceptingFinding.type}. ${findingText(acceptingFinding)}` }} onClose={() => setAcceptingFinding(null)} onDone={() => { setAcceptingFinding(null); fl.reload(); }} />}
      {accepting && <Accept f={{ key: accepting.accept!, title: pieceLabel(p.type).toLowerCase(), text: owedItemText(k, p, accepting) }} onClose={() => setAccepting(null)} onDone={() => location.reload()} />}
    </details>
  );
}

/** A module whose code breaks a dependency rule of an Architecture piece says so beside its code, with the way to it. */
function ArchBreaks({ k, p }: { k: KnowledgeData; p: DocPiece }) {
  const all = useApi<ArchitectureCheck[]>('/api/architecture').data ?? [];
  const mine = all.flatMap((a) => a.violations.filter((v) => { const [repo, path] = v.file.split(/:(.+)/); return (p.anchors ?? []).some((an) => anchorMatches(an, repo, path ?? '', '')); }).map((v) => ({ a, v })));
  if (!mine.length) return null;
  // by rule, the most broken first: what it says, why, and the imports of this code that break it
  const groups = [...Map.groupBy(mine, ({ a, v }) => `${a.piece} ${v.index}`).values()].sort((x, y) => y.length - x.length);
  const at = mine[0].a, of = new Set(mine.map(({ a }) => a)), total = [...of].reduce((n, a) => n + a.rules.length, 0);
  return (
    <section className="panel" style={{ marginTop: 16 }} aria-labelledby="arch-breaks-h">
      <header><h3 id="arch-breaks-h">{tr('Reglas de dependencias que rompe')}</h3>
        <div className="meta"><a className="rowlink" href={href('docs', at.piece)} onClick={() => requestAnimationFrame(() => document.getElementById('arch-rules-h')?.scrollIntoView({ block: 'start' }))}>{k.pieces.find((x) => x.id === at.piece)?.title ?? at.title} ›</a></div></header>
      <SummaryHead parts={[{ tone: 'err', n: groups.length, label: tr('reglas sin cumplir') }]} total={total}
        headline={tr('Su código rompe {n} de {all} reglas de dependencias', { n: groups.length, all: total })} sub={plural(mine.length, tr('importación'), tr('importaciones'))} />
      <ul className="feed">{groups.map((vs) => {
        const { a, v } = vs[0], r = a.rules.find((x) => x.index === v.index), { rel } = rulePaths(a);
        return (
          <li key={`${a.piece} ${v.index}`} className="feed-2 piece-row">
            <span className="piece-row-h"><span className="main">{v.kind === 'forbidden' ? tr('{from} no puede depender de {to}', { from: rel(v.from), to: rel(v.to) }) : tr('{from} solo puede depender de {to}', { from: rel(v.from), to: rel(v.to) })}</span></span>
            {r?.reason && <span className="piece-row-d faint"><Inline text={r.reason} /></span>}
            <Imports vs={vs.map((x) => x.v)} rel={rel} />
          </li>
        );
      })}</ul>
    </section>
  );
}

/** A contract against its file at the workspace's last tag: what changed since, breaking or not («incompatibles» gates on it). */
function ContractChanges({ id }: { id: string }) {
  const r = useApi<{ since?: string; changes: Array<{ breaking: boolean; en: string; es: string }> }>(`/api/contract-changes?id=${encodeURIComponent(id)}`);
  const d = r.data, broken = d?.changes.filter((c) => c.breaking).length ?? 0;
  return (
    <section className="panel" aria-labelledby="ctr-changes-h">
      <header><h3 id="ctr-changes-h">{tr('Cambios desde su última versión')}</h3><div className="meta"><Origin of="derived" />{d?.since && <> · <span className="faint">{tr('desde {tag}', { tag: d.since })}</span></>}</div></header>
      {r.error ? <div className="empty">{fromService(r.error)}</div> : !d ? <div className="body"><Skeleton lines={2} /></div>
        : !d.since ? <div className="empty">{tr('Sin una versión anterior con la que compararlo: el workspace no tiene ninguna etiqueta, o este contrato no estaba en la última.')}</div>
        : !d.changes.length ? <div className="empty">{tr('Nada ha cambiado desde {tag}.', { tag: d.since })}</div>
        : <>
          <p className="api-note">{broken ? tr('{n} rompen a quien ya lo llama: piden una versión mayor.', { n: broken }) : tr('Ninguno rompe a quien ya lo llama.')}</p>
          <ul className="feed">{d.changes.map((c, i) => <li key={i}><span className={`chip ${c.breaking ? 'err' : 'ok'}`}>{c.breaking ? tr('Incompatible') : tr('Compatible')}</span>{' '}<Inline text={LANG === 'en' ? c.en : c.es} /></li>)}</ul>
        </>}
    </section>
  );
}

/**
 * Each thing a person does with a module, the flow that proves it and how that flow went: a ring of the cases (proved and
 * passing, failing, with no flow or never run), and each case with its flow's last result, its last runs and when.
 */
function UseCases({ p, flows }: { p: DocPiece; flows?: FlowInfo[] }) {
  const rows = p.fields.usecases as Array<Record<string, string>>;
  const byId = new Map((flows ?? []).map((f) => [f.id, f]));
  const flowOf = (r: Record<string, string>) => (r.flow ? byId.get(r.flow) : undefined);
  const states = rows.map((r) => { const f = flowOf(r); return f?.last ? (f.last.status === 'failed' ? 'err' : 'ok') : 'none'; });
  const t = { passed: states.filter((x) => x === 'ok').length, failed: states.filter((x) => x === 'err').length, skipped: 0, none: states.filter((x) => x === 'none').length };
  const noFlow = rows.filter((r) => !r.flow).length, newest = rows.map((r) => flowOf(r)?.last?.at).filter((x): x is string => Boolean(x)).sort().at(-1);
  return (
    <section className="panel" style={{ marginBottom: 16 }}><header><h3>{tr('Casos de uso')}</h3><div className="meta"><Origin of="declared" /></div></header>
      {flows && rows.length > 0 && (
        <div className="tsum">
          <Ring t={t} size={34} />
          <div className="tsum-text">
            <p className="tsum-h">{t.failed ? tr('{n} de {all} casos fallan', { n: t.failed, all: rows.length }) : t.passed === rows.length ? tr('Todos sus casos pasan') : tr('{n} de {all} casos probados y en verde', { n: t.passed, all: rows.length })}</p>
            <p className="tsum-sub">{noFlow > 0 && <span>{plural(noFlow, tr('sin flujo'), tr('sin flujo'))}</span>}{t.none - noFlow > 0 && <span>{tr('{n} sin ejecutar', { n: t.none - noFlow })}</span>}<span>{plural(rows.length, tr('caso'), tr('casos'))}</span>{newest && <span>{tr('último run {when}', { when: ago(newest) })}</span>}</p>
          </div>
        </div>
      )}
      <div className="body scroll-x"><table className="t"><thead><tr><th>{tr('Caso')}</th><th>{tr('Actor')}</th><th>{tr('Flujo')}</th><th>{tr('Último run')}</th></tr></thead><tbody>
        {rows.map((r, i) => {
          const f = flowOf(r);
          return <tr key={i}><td className="wrap"><Inline text={r.case} /></td><td>{r.actor}</td>
            <td className="wrap">{r.flow ? <a className="rowlink" href={pageOf(r.flow)} title={r.flow}>{f?.title ?? r.flow}</a> : <span className="pending">{tr('sin flujo')}</span>}</td>
            <td>{!r.flow ? '—' : !f ? tr('cargando…') : f.last ? <span className="uc-last" title={tr('Run {run}, {when}', { run: f.last.run, when: ago(f.last.at) })}><Status state={flowDot(f)}>{lastText(f.last)}</Status><Spark history={f.history} /></span> : <span className="faint">{tr('sin ejecutar')}</span>}</td></tr>;
        })}
      </tbody></table></div></section>
  );
}

/** The events and tables a module's code touches, next to its data models. */
function CodeData({ p }: { p: DocPiece }) {
  const live = useApi<LiveData>(`/api/live?id=${encodeURIComponent(p.id)}`);
  if (live.loading && !live.data) return <section className="panel"><div className="body"><Skeleton lines={4} /></div></section>;
  const d = live.data;
  if (live.error || !d) return <section className="panel"><div className="empty">{live.error ?? tr('Sin datos del código: pulsa «Releer el código» en Proyectos.')}</div></section>;
  const at = (file: string, line?: number) => <span className="mono faint">{file}{line ? `:${line}` : ''}</span>;
  return (
    <section className="panel"><header><h3>{tr('Eventos y tablas')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      {d.events.length || d.tables.length ? <div className="body scroll-x"><table className="t"><thead><tr><th>{tr('Qué')}</th><th>{tr('Cómo')}</th><th>{tr('Dónde')}</th></tr></thead><tbody>
        {d.events.map((e, i) => <tr key={`e${i}`}><td className="mono">{e.topic}</td><td>{e.dir === 'publishes' ? tr('publica') : tr('consume')}</td><td>{at(e.file, e.line)}</td></tr>)}
        {d.tables.map((t, i) => <tr key={`t${i}`}><td className="mono">{t.table}</td><td>{t.op === 'maps' ? tr('mapea (entidad)') : tr('define (migración)')}</td><td>{at(t.file, t.line)}</td></tr>)}
      </tbody></table></div> : <div className="empty">{tr('Su código no toca eventos ni tablas.')}</div>}
    </section>
  );
}

/** The endpoints in a piece's anchored code. */
const ownedEndpoints = (g: Indexed, p: DocPiece) => g.map.nodes.filter((n) => n.type === 'endpoint' && n.anchor && p.anchors!.some((a) => anchorMatches(a, n.anchor!.repo, n.anchor!.path, String(n.attrs?.handler ?? ''))));

/** The services its code lives in, as the service reads its anchors against the map. */
const homesOf = (g: Indexed, p: DocPiece): MapNode[] => (p.homes?.services ?? []).flatMap((id) => g.nodes.get(id) ?? []);

const chips = (nodes: MapNode[]) => <span className="chips-inline">{nodes.map((n) => <a key={n.id} className="chip" href={href('map', n.id)}>{n.name}</a>)}</span>;

interface Said { dot: DotState; word: string; text: ReactNode; to?: string }

/** One word and one sentence: whether its own flows pass, and where the first one that failed did. */
function verdict(k: KnowledgeData, p: DocPiece, own: FlowInfo[], passing: FlowInfo[]): Said {
  const failed = own.filter((f) => f.last?.status === 'failed'), passed = own.filter((f) => f.last && f.last.status !== 'failed');
  const link = (f: FlowInfo) => <a className="rowlink" href={href('docs', f.id)}>{f.title}</a>;
  if (!own.length) {
    if (passing.length) {
      const bad = passing.filter((f) => f.last?.status === 'failed').length;
      return { dot: 'idle', word: tr('Sin flujos propios'), text: tr('{p0}; {p1} en su último run.', { p0: passing.length === 1 ? tr('Pasa por su código 1 flujo') : tr('Pasan por su código {length} flujos', { length: passing.length }), p1: bad ? `${bad} ${bad === 1 ? tr('falló') : tr('fallaron')}` : passing.length === 1 ? tr('no falló') : tr('ninguno falló') }) };
    }
    return { dot: 'idle', word: tr('Sin probar'), text: <>{tr('Ningún flujo lo recorre.')}{k.shapes.flow.livesIn.includes(p.type as never) && <> <a className="rowlink" href={href('docs', 'new', 'flow', p.id)}>{tr('Crear un flujo')}</a></>}</> };
  }
  if (failed.length === 1) {
    const f = failed[0], l = f.last!, step = l.failure ? f.steps[l.failure.step - 1] : undefined, h = l.failure?.hop;
    const expected = step?.expected ? tr(' Se esperaba: {replace}', { replace: step.expected.replace(/\.?$/, '.') }) : '';
    const text = l.failure
      ? <>«{link(f)}{tr('» falló en el paso')}{' '}{l.failure.step}{step?.step ? `, «${step.step}»` : ''}{l.failure.variant ? ` ${tr('de la variante «{variant}»', { variant: l.failure.variant })}` : ''}{' '}{tr('(run')}{' '}{l.run}, {ago(l.at)}){h ? `: ${h.from} → ${h.to}, ${h.what} ${h.status !== undefined ? tr('respondió {status}', { status: h.status }) : tr('falló{p0}', { p0: h.error ? `: ${h.error}` : '' })}.` : tr('. Ningún salto entre servicios falló: el fallo está en la página.')}{expected}</>
      : <>«{link(f)}{tr('» falló una variante (run')}{' '}{l.run}, {ago(l.at)}){l.variants.find((v) => v.status === 'failed') ? <>: «{l.variants.find((v) => v.status === 'failed')!.name}»</> : null}.</>;
    return { dot: 'err', word: tr('Falla'), text, to: whereFailed(f) };
  }
  if (failed.length > 1) {
    const shown = failed.slice(0, 3), rest = failed.length - shown.length;
    return {
      dot: 'err', word: tr('Falla'), to: whereFailed(failed[0]),
      text: <>{failed.length}{' '}{tr('de')}{' '}{plural(own.length, tr('flujo'), tr('flujos'))}{' '}{tr('fallaron en su último run:')}{' '}{shown.map((f, i) => (
        <span key={f.id}>{i === 0 ? '' : i === shown.length - 1 && !rest ? tr(' y ') : ', '}{link(f)} ({f.last!.failure ? tr('paso {step}', { step: f.last!.failure.step }) : tr('un caso')})</span>
      ))}{rest ? tr(' y {rest} más', { rest }) : ''}.</>,
    };
  }
  if (passed.length) return { dot: 'ok', word: tr('Pasa'), text: passed.length < own.length ? tr('{length} de {length2} flujos pasaron en su último run; {p2} sin ejecutar.', { length: passed.length, length2: own.length, p2: own.length - passed.length }) : own.length === 1 ? tr('Su flujo pasó en su último run.') : tr('Sus {length} flujos pasaron en su último run.', { length: own.length }) };
  return { dot: 'idle', word: tr('Sin ejecutar'), text: own.length === 1 ? tr('Tiene un flujo y todavía no ha corrido.') : tr('Tiene {length} flujos y todavía no han corrido.', { length: own.length }) };
}

/**
 * «Estado»: whether it is green and why, the flows that prove it (with a run button), where its code lives and what
 * its class still requires. A row with nothing to say is left out.
 */
function Estado({ flows, ...rest }: { k: KnowledgeData; g: Indexed | null; p: DocPiece; flows: Flows; envs?: EnvSummary[]; toCode: () => void }) {
  if (flows.error) return <section className="panel estado"><header><h3>{tr('Estado')}</h3></header><p className="estado-row">{tr('No se pudo leer el historial de runs:')}{' '}{flows.error}</p></section>;
  if (!flows.data) return <section className="panel estado" aria-busy="true"><header><h3>{tr('Estado')}</h3></header><div className="body" style={{ display: 'grid', gap: 10 }}>{[70, 90, 60].map((w) => <div key={w} className="sk" style={{ height: 14, width: `${w}%` }} />)}</div></section>;
  return <EstadoBody all={flows.data} {...rest} />;
}

function EstadoBody({ k, g, p, all, envs, toCode }: { k: KnowledgeData; g: Indexed | null; p: DocPiece; all: FlowInfo[]; envs?: EnvSummary[]; toCode: () => void }) {
  const byId = new Map(all.map((f) => [f.id, f]));
  const own = ownFlows(k, p.id).flatMap((id) => byId.get(id) ?? []);
  // Its own flows that have a spec start ticked.
  const pick = usePick(() => own.filter((f) => f.exists).map((f) => f.slug));

  const owned = g && p.anchors?.length ? ownedEndpoints(g, p) : [];
  const ownedIds = new Set(owned.map((e) => e.id));
  // Flows «de paso»: not its own, and their last run reached one of its endpoints.
  const passing = all.filter((f) => !own.includes(f)).map((f) => ({ f, n: f.last?.endpoints.filter((e) => ownedIds.has(e.id)).length ?? 0 })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const v = verdict(k, p, own, passing.map((x) => x.f));
  const pieces = new Map(k.pieces.map((x) => [x.id, x]));
  const home = (f: FlowInfo) => { const x = pieces.get(pieces.get(f.id)?.parent ?? ''); return x ? { id: x.id, title: x.title } : null; };
  const chosen = all.filter((f) => pick.picked.has(f.slug));
  const passBad = passing.filter((x) => x.f.last?.status === 'failed').length;
  const walked = owned.filter((e) => walkers(all, e.id).length).length;
  const steps = p.type === 'process' && g ? [...new Set(((p.fields.steps ?? []) as Array<Record<string, string>>).map((r) => r.service).filter(Boolean))].flatMap((id) => g.nodes.get(id) ?? []) : [];
  const pending = (p.coverage ?? []).filter((c) => c.required && c.state !== 'full' && c.stage !== 'test');

  const code = p.type === 'application' ? (g ? <>{plural(g.map.repos.length, tr('proyecto'), tr('proyectos'))} · {plural(g.map.nodes.filter((n) => n.type === 'service').length, tr('servicio'), tr('servicios'))} · {plural(g.map.nodes.filter((n) => n.type === 'endpoint').length, tr('endpoint'), tr('endpoints'))} · <a className="rowlink" href={href('map')}>{tr('Ver el mapa ›')}</a></> : null)
    : steps.length ? <>{tr('Pasos en:')}{' '}{chips(steps)}</>
    : !p.anchors?.length ? null
    : !g ? <>{tr('Sin mapa: pulsa «Releer el código» en')}{' '}<a className="rowlink" href={href('repos')}>{tr('Proyectos')}</a>.</>
    : <>{homesOf(g, p).length ? <>{tr('Vive en')}{' '}{chips(homesOf(g, p))} · </> : null}{plural(owned.length, tr('endpoint'), tr('endpoints'))}{owned.length ? tr(', {plural} en su último run', { plural: plural(walked, tr('recorrido'), tr('recorridos')) }) : ''} <button className="linkish" onClick={toCode}>{tr('Ver código ›')}</button></>;

  return (
    <section className="panel estado" aria-labelledby="estado-h">
      <header>
        <h3 id="estado-h">{tr('Estado')}</h3>
        <div className="meta">
          {p.type === 'application' && (
            <ActionButton icon={GitPullRequestArrow} disabled={!own.some((f) => f.exists)} title={tr('Marca los flujos cuyo camino toca lo que cambió en los proyectos')}
              run={() => api<{ flows: Array<{ id: string }> }>('/api/impact').then((im) => {
                const ids = new Set(im.flows.map((f) => f.id));
                const hit = own.filter((f) => f.exists && ids.has(f.id)).map((f) => f.slug);
                pick.setPicked(new Set(hit));
                return hit.length;
              })}
              done={(n) => (n ? plural(n as number, tr('flujo afectado marcado'), tr('flujos afectados marcados')) : tr('Ningún flujo afectado por los cambios'))}>{tr('Marcar afectados')}</ActionButton>
          )}
          {(own.length > 0 || passing.length > 0) && <RunFlows chosen={chosen} envs={envs} />}
        </div>
      </header>
      <div className="estado-row estado-verdict">
        <Dot state={v.dot} /><p><b>{v.word}.</b> {v.text}</p>
        {v.to && <a className="rowlink nowrap" href={v.to}>{tr('Ver dónde falló ›')}</a>}
      </div>
      {own.length > 0 && <FlowTable rows={own} pick={pick} home={home} label={tr('sus flujos')} />}
      {passing.length > 0 && (
        <details className="passing">
          <summary>{passing.length === 1 ? tr('Pasa por su código otro flujo') : tr('Pasan por su código otros {length} flujos', { length: passing.length })} · {passBad ? `${passBad} ${passBad === 1 ? tr('falló') : tr('fallaron')}` : passing.length === 1 ? tr('no falló') : tr('ninguno falló')}</summary>
          <FlowTable rows={passing.map((x) => x.f)} pick={pick} home={home} label={tr('los flujos que pasan por su código')} sub={(f) => tr('pasa por {n} de sus endpoints', { n: passing.find((x) => x.f === f)!.n })} />
        </details>
      )}
      {code && <div className="estado-row"><span className="k">{tr('Código')}</span><div>{code}</div></div>}
      {pending.length > 0 && (
        <div className="estado-row"><span className="k">{tr('Pendiente')}</span><div>{pending.map((c) => <span key={c.stage} className="pending"><b>{STAGE[c.stage]}</b>: {c.reasons.map(reasonText).join(' ')} </span>)}</div></div>
      )}
    </section>
  );
}

/** About a screen of text: a piece longer than this is read by its sections as tabs. */
const LONG = 45;
/** How many lines a field takes on screen, roughly: its text at ~100 characters a line, a table's rows, a diagram ~14. */
export function linesOf(v: unknown): number {
  if (Array.isArray(v)) return 2 + v.reduce<number>((n, x) => n + 1 + Math.floor(JSON.stringify(x).length / 120), 0);
  const t = String(v ?? '');
  const drawn = (t.match(/```mermaid/g) ?? []).length * 14;
  return drawn + t.replace(/```mermaid[\s\S]*?```/g, '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 100)), 0);
}

/** A piece's own fields and its links, as written. */
export function PieceFields({ k, p, skip, only, empty }: { k: KnowledgeData; p: DocPiece; skip?: string[]; only?: string[]; empty?: string }) {
  // A link reads as what it points at: a piece by its title, a map node by its name (its id is the title attribute).
  const named = (id: string) => k.pieces.find((x) => x.id === id)?.title ?? id.replace(/^\w+:/, '');
  const shown = k.shapes[p.type].fields.filter((f) => hasValue(p.fields[f.name]) && !skip?.includes(f.name) && (!only || only.includes(f.name)));
  // a long piece of three sections or more reads by tabs, one row of them, one section at a time; a short one reads whole
  const tabbed = shown.length >= 3 && shown.reduce((n, f) => n + linesOf(p.fields[f.name]), 0) > LONG, names = shown.map((f) => f.name).join(' ');
  const [open, setOpen] = useState(() => { const at = location.hash.match(/(?:^#|\/)f-([\w-]+)$/)?.[1]; return shown.some((f) => f.name === at) ? at : shown[0]?.name; });
  useEffect(() => {
    const on = (e: Event) => { const n = (e as CustomEvent<string>).detail.replace(/^f-/, ''); if (names.split(' ').includes(n)) setOpen(n); };
    addEventListener('laru:section', on);
    return () => removeEventListener('laru:section', on);
  }, [names]);
  const cur = shown.find((f) => f.name === open) ?? shown[0];
  const section = (f: (typeof shown)[number]) => (
    <section key={f.name} id={`f-${f.name}`} className="field-view">{!tabbed && <h3>{f.heading}</h3>}{p.type === 'architecture' && f.name === 'threats' && f.columns
      ? <ThreatModel rows={p.fields.threats as Rows} columns={f.columns} /> : <FieldView value={p.fields[f.name]} columns={f.columns} ordered={f.name === 'steps'} kinds={drawnIn(k.shapes[p.type], f)} />}</section>
  );
  return (
    <>
    {tabbed && <Tabs id="sections" label={tr('Secciones')} className="tabs pills" tabs={shown.map((f) => ({ key: f.name, label: f.heading, n: Array.isArray(p.fields[f.name]) ? (p.fields[f.name] as unknown[]).length : undefined }))} value={cur.name} onChange={setOpen} />}
    <section className="panel" id={tabbed ? 'sections-panel' : undefined} role={tabbed ? 'tabpanel' : undefined} aria-labelledby={tabbed ? `sections-tab-${cur.name}` : undefined}><div className="body fields">
      {empty && !k.shapes[p.type].fields.some((f) => hasValue(p.fields[f.name]) && (!only || only.includes(f.name))) && <p className="faint">{empty}</p>}
      {tabbed ? section(cur) : shown.map(section)}
      {Object.entries(p.meta ?? {}).filter(([m]) => m !== 'ticket' && m !== 'pr' && !(m === 'number' && p.type === 'decision')).sort(([a], [b]) => metaAt(a) - metaAt(b)).map(([m, v]) => <section key={m} className="field-view"><h3>{META[m] ?? m}</h3><p className="chips-inline">{(Array.isArray(v) ? v : [v]).map((id) => <a key={id} className="chip" href={pageOf(id)} title={id}>{named(id)}{m === 'realizes' ? ' ›' : ''}</a>)}</p></section>)}
    </div></section>
    </>
  );
}

/** The facets that hang from a piece, and the conventions it inherits from the pieces above it. */
export function facetsOf(k: KnowledgeData, p: DocPiece) {
  const byId = new Map(k.pieces.map((x) => [x.id, x]));
  const chain: DocPiece[] = [];
  for (let x = byId.get(p.parent ?? ''); x; x = byId.get(x.parent ?? '')) chain.push(x);
  return {
    facets: k.pieces.filter((x) => x.parent === p.id && !CONTAINERS.includes(x.type)),
    inherited: chain.reverse().flatMap((a) => k.pieces.filter((x) => x.parent === a.id && x.type === 'convention').map((c) => ({ c, from: a }))),
  };
}

const hasValue = (v: unknown) => v !== undefined && (Array.isArray(v) ? v.length > 0 : String(v).trim() !== '');

/** STRIDE's categories in the interface's language; their industry names in English stay in sight on hover. */
export const STRIDE_NAME: Record<string, string> = { spoofing: tr('Suplantación'), tampering: tr('Manipulación'), repudiation: tr('Repudio'), 'information-disclosure': tr('Revelación de información'), 'denial-of-service': tr('Denegación de servicio'), 'elevation-of-privilege': tr('Elevación de privilegios') };
const STRIDE_EN: Record<string, string> = { spoofing: 'Spoofing', tampering: 'Tampering', repudiation: 'Repudiation', 'information-disclosure': 'Information disclosure', 'denial-of-service': 'Denial of service', 'elevation-of-privilege': 'Elevation of privilege' };
/** The words of a column's enum values, by the column's name: `forbidden` reads «Prohibida», `out` «sale». */
export const CELL_WORDS: Record<string, Record<string, string>> = {
  aspect: FIDELITY_WORDS, rule: RULE, stride: STRIDE_NAME,
  status: { open: tr('Abierta'), mitigated: tr('Mitigada'), accepted: tr('Aceptada') },
  direction: { out: tr('sale'), in: tr('entra'), both: tr('en los dos sentidos'), exposes: tr('expone'), consumes: tr('consume'), publishes: tr('publica') },
  done: { yes: tr('sí'), no: tr('no') },
};
/** One cell of a section's rows: an enum value in words, a piece's id as a link with its title, the rest as inline Markdown (`code`, [[id]]). */
function Cell({ column, value }: { column: string; value: string }) {
  const word = CELL_WORDS[column]?.[value];
  // a threat's state in its tone, never its colour alone: «Abierta» red, «Aceptada» amber, «Mitigada» green
  if (word && column === 'status' && THREAT_TONE[value]) return <span className={`chip ${THREAT_TONE[value]}`}>{word}</span>;
  if (word) return <>{word}</>;
  // a flow between two elements (`svc:backend -> ext:smtp`): each end by its name, joined as the map draws it
  if (column === 'element' && /\s(?:->|→)\s/.test(value)) return <>{value.split(/\s*(?:->|→)\s*/).map((e, i) => <Fragment key={i}>{i ? ' → ' : ''}<Cell column="" value={e} /></Fragment>)}</>;
  if (/^(svc|mod|proc|ds|ext|repo|flow|ctr|dm|dec|conv|guide|rb|tp|plan|scn|gls|infra|arch|ver|stack|sec):\S+$/.test(value)) return <a className="rowlink" href={pageOf(value)} title={value}>{titles.get(value) ?? value}</a>;
  // a number as the interface writes them (99,5); never rounded: 99.95 is not 100
  if (/^\d+\.\d+$/.test(value)) return <>{Number(value).toLocaleString(LOCALE, { maximumFractionDigits: 3 })}</>;
  return <Inline text={value} />;
}

/** A threat model's category and state read under its element, so its prose (the threat, its mitigation) has the room. */
const UNDER_ELEMENT = ['stride', 'status'];
export function FieldView({ value, columns, ordered, kinds }: { value: unknown; columns?: Array<{ name: string; heading: string }>; ordered?: boolean; kinds?: string[] }) {
  if (typeof value === 'string') return <Markdown text={value} kinds={kinds} />;
  if (columns) {
    const rows = value as Array<Record<string, string>>;
    const under = columns.some((c) => c.name === 'element') ? UNDER_ELEMENT.filter((n) => columns.some((c) => c.name === n)) : [];
    // a column no row fills says nothing, and takes room from those that do
    const shown = columns.filter((c) => !under.includes(c.name) && rows.some((r) => String(r[c.name] ?? '').trim()));
    return (
      <div className="scroll-x"><table className="t">
        <thead><tr>{shown.map((c) => <th key={c.name}>{c.heading}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{shown.map((c) => {
          const subs = c.name === 'element' ? under.filter((n) => r[n]) : [];
          return <td key={c.name} className="wrap"><Cell column={c.name} value={r[c.name] ?? ''} />{subs.length > 0 && <span className="sub">{subs.map((n, j) => <Fragment key={n}>{j ? ' · ' : ''}<Cell column={n} value={r[n]} /></Fragment>)}</span>}</td>;
        })}</tr>)}</tbody>
      </table></div>
    );
  }
  // steps are a sequence: numbered, so «el paso 3» can be pointed at
  // an item that opens with its term («Preparación: …») shows that term in bold, so the list reads by its terms
  const items = (value as string[]).map((x, i) => <li key={i}><Markdown text={x.replace(/^([A-ZÁÉÍÓÚÑ][^:`*\n]{1,32}):\s/u, '**$1:** ')} /></li>);
  return ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
}

/** A threat's state as a tone: open (or none written) is red, a risk accepted amber, mitigated green. */
const THREAT_TONE: Record<string, Tone> = { open: 'err', accepted: 'warn', mitigated: 'ok' };
const threatTone = (r: Rows[number]): Tone => THREAT_TONE[r.status] ?? 'err';
const TONE_RANK: Record<Tone, number> = { err: 0, warn: 1, run: 2, idle: 3, ok: 4 };

/** The threat model as it stands: a ring of its rows by state, how many are left open, and its rows with the open ones first. */
function ThreatModel({ rows, columns }: { rows: Rows; columns: Array<{ name: string; heading: string }> }) {
  const n = (t: Tone) => rows.filter((r) => threatTone(r) === t).length, open = n('err');
  const bare = rows.filter((r) => threatTone(r) === 'err' && !String(r.mitigation ?? '').trim()).length;
  return (
    <>
      <SummaryHead parts={[{ tone: 'err', n: open, label: tr('abiertas') }, { tone: 'warn', n: n('warn'), label: tr('aceptadas') }, { tone: 'ok', n: n('ok'), label: tr('mitigadas') }]}
        headline={open ? tr('{n} de {all} amenazas sin mitigar', { n: open, all: rows.length }) : tr('Todas mitigadas o aceptadas como riesgo')}
        sub={bare ? tr('{n} sin mitigación escrita', { n: bare }) : undefined} />
      {/* each threat as a row of prose, not a table squeezed beside the index: what it threatens, its kind and state on one
          line, the threat at full width, its mitigation under it (or that none is written) */}
      <ul className="plain threat-list">{[...rows].sort((a, b) => TONE_RANK[threatTone(a)] - TONE_RANK[threatTone(b)]).map((r, i) => {
        const mit = String(r.mitigation ?? '').trim();
        return (
          <li key={i}>
            <span className="threat-h">{r.element && <span className="threat-el"><Cell column="element" value={r.element} /></span>}{r.stride && <span className="chip" title={STRIDE_EN[r.stride]}>{STRIDE_NAME[r.stride] ?? r.stride}</span>}<Cell column="status" value={r.status || 'open'} /></span>
            {r.threat && <span><Inline text={r.threat} /></span>}
            {mit ? <span className="faint">{columns.find((c) => c.name === 'mitigation')?.heading ?? tr('Mitigación')}: <Inline text={mit} /></span> : <span className="err-ink">{tr('Sin mitigación escrita')}</span>}
          </li>
        );
      })}</ul>
    </>
  );
}

export function FacetList({ k, facets, inherited }: { k: KnowledgeData; facets: DocPiece[]; inherited: Array<{ c: DocPiece; from: DocPiece }> }) {
  const groups = [...new Set(facets.map((f) => f.type))];
  if (!facets.length && !inherited.length) return <section className="panel"><div className="empty">{tr('Sin facetas. Usa «Añadir» o pídeselo a Claude con')}{' '}<code>knowledge_write</code>.</div></section>;
  const row = (f: DocPiece, from?: DocPiece) => {
    const violations = f.type === 'convention' ? k.conventions[f.id]?.violations.length ?? 0 : 0;
    return (
      <div key={f.id + (from?.id ?? '')} className="facet">
        <div className="ttl"><a className="rowlink" href={href('docs', f.id)}>{f.title}</a><code>{f.id}</code></div>
        <div className="desc">{f.summary}</div>
        <div className="side-info">
          <Status state={statusDot(f.status)}>{STATUS[f.status] ?? f.status}</Status>
          {f.freshness === 'stale' && <span className="chip run">{tr('Desactualizado')}</span>}
          {f.type === 'convention' && k.conventions[f.id] && (violations || !k.conventions[f.id].unchecked?.length ? <span className={`chip ${violations ? 'err' : 'ok'}`}>{violations ? tr('{violations} incumplimientos', { violations }) : tr('Se cumple')}</span>
            : <span className="chip run" title={k.conventions[f.id].unchecked!.map((u) => `${u.rule}: ${u.reason}`).join('\n')}>{tr('Sin comprobar')}</span>)}
          {from && <span className="inherited"><CornerLeftUp size={12} />{tr('Heredada de')}{' '}{from.title}</span>}
        </div>
      </div>
    );
  };
  return (
    <section className="panel"><div className="facets">
      {groups.map((t) => { const I = TYPE_ICON[t]; return <div key={t} className="facet-group"><h5><I />{piecesLabel(t)}<span style={{ marginLeft: 'auto', display: 'inline-flex', fontWeight: 400 }}><Explain className="faint">{k.shapes[t as keyof typeof k.shapes].question}</Explain></span></h5>{facets.filter((f) => f.type === t).map((f) => row(f))}</div>; })}
      {inherited.length > 0 && <div className="facet-group"><h5><Ruler />{tr('Convenciones heredadas')}</h5>{inherited.map(({ c, from }) => row(c, from))}</div>}
    </div></section>
  );
}

const commits = (p: DocPiece) => Object.entries(p.verified?.commits ?? {}).map(([r, c]) => `${r}@${c}`).join(', ');

/** What each project's next version brings, since its last tag: the version it asks for, and its notes ready to copy. */
export function ReleaseLive() {
  const notes = useApi<Array<(ReleaseNotes & { md: string }) | { repo: string; error: string }>>('/api/release-notes').data;
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="rel-h">
      <header><h3 id="rel-h">{tr('Lo que trae la siguiente versión')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <Lead short={tr('Lo que entra en la próxima versión de cada proyecto')}>{tr('De cada proyecto, desde su última etiqueta: las Specs hechas, los ADR aceptados y sus commits por tipo (Conventional Commits), con la versión que piden.')}</Lead>
      {!notes ? <div className="body"><Skeleton lines={2} /></div> : !notes.length ? <div className="empty">{tr('Ningún proyecto con git.')}</div> : (
        <ul className="feed">{notes.map((n) => 'error' in n ? <li key={n.repo}><span className="main mono">{n.repo}</span> <span className="faint">{fromService(n.error)}</span></li> : (
          <li key={n.repo} className="feed-2 piece-row">
            <span className="piece-row-h"><span className="main mono">{n.repo}</span><span className="faint">{n.since ? tr('desde {tag}', { tag: n.since.tag }) : tr('sin etiquetas todavía')}{n.next ? ` → ${n.next}` : ''}</span></span>
            <span className="piece-row-d faint">{tr('{s} Specs hechas · {a} ADR · {c} commits', { s: n.specs.length, a: n.adrs.length, c: n.commits.length })}{n.contracts.some((c) => c.breaking) && <> · <span className="pending">{tr('{n} cambios incompatibles en contratos', { n: n.contracts.filter((c) => c.breaking).length })}</span></>}</span>
            <details><summary className="linkish">{tr('Ver las notas')}</summary><pre className="trun-tail">{n.md}</pre><CopyButton value={n.md} label={tr('Copiar las notas')} /></details>
          </li>
        ))}</ul>
      )}
    </section>
  );
}

const TICKET_KIND: Record<Ticket['kind'], string> = { github: tr('issue de GitHub'), gitlab: tr('issue de GitLab'), jira: 'Jira', linear: 'Linear', key: tr('clave'), link: tr('un enlace') };
const ISSUE_STATE: Record<string, string> = { OPEN: tr('Abierto'), CLOSED: tr('Cerrado') };
const SEE_STATE: Record<Tracker, string> = { gh: tr('Ver su estado en GitHub'), glab: tr('Ver su estado en GitLab'), jira: tr('Ver su estado en Jira') };
const LINK_ONLY: Record<LinkOnly, string> = {
  linear: tr('Laru solo enlaza un issue de Linear.'),
  'jira-cli': tr('Si es de Jira, tu CLI de Jira (jira-cli, instalada y configurada con jira init) lee su estado y lo mueve cuando la Spec está hecha; hasta entonces Laru solo lo enlaza.'),
  link: tr('Laru solo lo enlaza: lee y cierra los issues de GitHub y GitLab, y los de Jira con tu CLI de Jira.'),
};
const PR_STATE: Record<PrState['state'], [string, string]> = { OPEN: [tr('Abierto'), 'accent'], CLOSED: [tr('Cerrado'), 'err'], MERGED: [tr('Fusionado'), 'ok'] };
const PR_REVIEW: Record<NonNullable<PrState['review']>, [string, string]> = { APPROVED: [tr('Aprobado'), 'ok'], CHANGES_REQUESTED: [tr('Pide cambios'), 'err'], REVIEW_REQUIRED: [tr('Falta su revisión'), ''] };
interface SpecTicketInfo { ticket: Ticket | null; reads: Tracker | null; linkOnly?: LinkOnly; pr: { url: string; cli?: Tracker } | null }
/** A Spec's ticket and the pull request that builds it: its link, its state read on demand with the person's gh, glab or jira, its description ready to copy, and its PR's state, review and merge. */
function SpecWork({ id }: { id: string }) {
  const q = encodeURIComponent(id), t = useApi<SpecTicketInfo>(`/api/spec-ticket?id=${q}`).data, ticket = t?.ticket;
  const [issue, setIssue] = useState<IssueState | null>(null);
  const [pr, setPr] = useState<PrState | null>(null);
  const chip = ([text, tone]: [string, string]) => <span className={`chip ${tone}`}>{text}</span>;
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="work-h">
      <header><h3 id="work-h">{tr('Ticket y pull request')}</h3><div className="meta"><Origin of="declared" /></div></header>
      <div className="body">
        {!t ? <Skeleton lines={1} /> : !ticket ? <p className="faint">{tr('No nombra ningún ticket: escríbelo en su meta')} <code>ticket</code>{tr(', como una URL, una clave (PROJ-123) o #123 para un issue de GitHub o GitLab.')}</p> : (
          <p>{tr('Ticket')}: {ticket.url ? <a className="rowlink" href={ticket.url} target="_blank" rel="noreferrer">{ticket.ref}</a> : <span className="mono">{ticket.ref}</span>} <span className="faint">{TICKET_KIND[ticket.kind]}</span>
            {issue && <> · <span className={`chip ${issue.closed ? 'ok' : 'accent'}`}>{ISSUE_STATE[issue.state] ?? issue.state}</span> {issue.title}</>}
</p>
        )}
        {t?.linkOnly && <p className="faint">{LINK_ONLY[t.linkOnly]}</p>}
        {t && (t.pr ? (
          <p>{tr('Pull request')}: <a className="rowlink" href={t.pr.url} target="_blank" rel="noreferrer">{t.pr.url.replace(/^https?:\/\//, '')}</a>
            {pr && <> · {chip(PR_STATE[pr.state])}{pr.draft && <> {chip([tr('Borrador'), ''])}</>}{pr.review && <> {chip(PR_REVIEW[pr.review])}</>}{pr.mergedAt && <span className="faint"> {tr('fusionado {when}', { when: ago(pr.mergedAt) })}</span>} {pr.title}</>}</p>
        ) : <p className="faint">{tr('Aún no tiene pull request:')} <code>laru pr open {id} --yes</code> {tr('lo abre y lo anota en su meta')} <code>pr</code>.</p>)}
        <div className="act-row">
          {t?.reads && <ActionButton sm icon={RefreshCw} title={tr('Lo lee tu {cli}', { cli: t.reads })} run={async () => setIssue((await api<{ issue: IssueState }>(`/api/spec-ticket?id=${q}&state=1`)).issue)}>{SEE_STATE[t.reads]}</ActionButton>}
          {t?.pr?.cli && <ActionButton sm icon={GitPullRequestArrow} title={tr('Lo lee tu {cli}', { cli: t.pr.cli })} run={async () => setPr(await api<PrState>(`/api/spec-pr?id=${q}`))}>{tr('Ver el estado del PR')}</ActionButton>}
          <ActionButton sm icon={Copy} run={() => copyLater(api<PrBody>(`/api/pr-body?id=${q}`).then((b) => b.body), tr('Descripción del PR copiada'))}>{tr('Copiar la descripción del PR')}</ActionButton>
        </div>
        <Lead short={tr('La descripción del PR sale de la Spec')}>{tr('La descripción sale de la Spec: su objetivo, sus cambios, sus criterios con sus flujos y sus últimos resultados, el impacto de los cambios actuales, su diff coverage, la evidencia y la línea Spec que vuelve a ella. Abrir el PR (o el merge request de GitLab) o cerrar el ticket lo hace tu gh, glab o jira, cuando lo pides:')} <code>laru pr open {id} --yes</code> · <code>laru spec close {id} --yes</code></Lead>
      </div>
    </section>
  );
}

const LEVEL_WORD: Record<string, string> = { unit: tr('unitarias'), integration: tr('integración'), contract: tr('contrato'), e2e: tr('e2e') };
/** The same levels as counts: «3 de integración», «0 de contrato». */
const LEVEL_COUNT: Record<string, string> = { unit: tr('unitarias'), integration: tr('de integración'), contract: tr('de contrato'), e2e: tr('e2e') };
/** A test plan against what proves it: each target with the levels it asks for (met or not), what its code and flows have, and its coverage against its minimum. */
function TestPlanLive({ k, id }: { k: KnowledgeData; id: string }) {
  const plan = useApi<PlanRowContrast[]>(`/api/testplan?id=${encodeURIComponent(id)}`), rows = plan.data;
  const title = (t: string) => k.pieces.find((x) => x.id === t)?.title ?? t;
  // a target meets its row when every level it asks for has what proves it and its coverage is not under its minimum
  const unmet = rows?.filter((r) => r.missing.length || r.below).length ?? 0;
  // its coverage column is a measurement: taken from here, in the project of its first target's code
  const repo = rows?.map((r) => k.pieces.find((x) => x.id === r.target)?.homes?.projects[0]).find(Boolean)?.replace(/^repo:/, '');
  const lines = useApi<RepoCoverage>(repo ? `/api/coverage?repo=${encodeURIComponent(repo)}` : null);
  const cov = useJob(repo ? jobSpec('coverage', { repo }) : null, () => { plan.reload(); lines.reload(); });
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="tp-h">
      <header><h3 id="tp-h">{tr('Contrastado con lo que lo prueba')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <Lead short={tr('Cada objetivo con lo que lo prueba')}>{tr('Cada objetivo del alcance con las pruebas de su código (en cualquier lenguaje), los flujos que lo prueban y la cobertura de su código frente a su mínimo.')}</Lead>
      {!rows ? <div className="body"><Skeleton lines={2} /></div> : !rows.length ? <div className="empty">{tr('El alcance no nombra ningún objetivo.')}</div> : (
        <>
          <SummaryHead parts={[{ tone: 'err', n: unmet, label: tr('sin cumplir') }, { tone: 'ok', n: rows.length - unmet, label: tr('se cumplen') }]}
            headline={unmet ? tr('{n} de {all} sin cumplir', { n: unmet, all: rows.length }) : tr('Todo lo que piden se cumple')} sub={tr('según sus pruebas y el último run de sus flujos')}
            action={repo ? <CoverageAction job={cov} lines={lines.data?.lines} /> : undefined} />
          <div className="scroll-x"><table className="t">
            <thead><tr><th>{tr('Objetivo')}</th><th>{tr('Pide')}</th><th>{tr('Tiene')}</th><th>{tr('Cobertura')}</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.target}>
                <td className="two">{r.unknown ? <span className="mono">{r.target}</span> : <a className="rowlink" href={pageOf(r.target)}>{title(r.target)}</a>}</td>
                <td className="two"><span className="chips-inline">{r.levels.map((l) => <span key={l} className={`chip ${r.missing.includes(l) ? 'err' : 'ok'}`}>{LEVEL_WORD[l]}</span>)}</span></td>
                {/* what it has, as the levels it asks for read: a level with none it does not ask for says nothing */}
                <td className="two"><span className="chips-inline">{(['unit', 'integration', 'contract', 'e2e'] as const).filter((l) => r.found[l] > 0 || r.levels.includes(l)).map((l) => <span key={l} className={`chip ${r.found[l] ? 'ok' : 'err'}`}>{r.found[l]} {LEVEL_COUNT[l]}</span>)}</span></td>
                <td className="two">{!r.coverage?.total ? <><span className="faint">{tr('Sin medir')}</span>{r.minimum ? <span className="sub">{tr('mínimo {m} %', { m: r.minimum })}</span> : null}</>
                  : r.minimum ? <Meter label={BARE} value={Math.round((r.coverage.covered / r.coverage.total) * 1000) / 10} target={r.minimum} max={100} format={(n) => `${dec(n)} %`} />
                  : `${pct(r.coverage)} %`}
                  {r.below && <span className="chip err">{tr('Por debajo del mínimo')}</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
          {/* a target with no coverage: why, and how to measure it (its button, when Laru can) */}
          {rows.some((r) => !r.coverage?.total) && <Gaps of={(g) => g.key === 'no-coverage' || g.key === 'coverage-tool'} onEnd={plan.reload} />}
        </>
      )}
    </section>
  );
}

/** A test plan's «Carga»: each row with what k6 measured last against its budgets, or why it has not run. Absent without one. */
export function TestPlanLoad({ id }: { id: string }) {
  const rows = useApi<LoadRowContrast[]>(`/api/testplan-load?id=${encodeURIComponent(id)}`).data;
  // the command as the person types it: with the one env the workspace declares (a flow's own is not one), by its name
  const envs = useApi<EnvSummary[]>('/api/envs').data?.filter((e) => !/^f-/.test(e.env)), env = envs?.length === 1 ? envs[0].env : '<env>';
  if (!rows) return null;
  if (!rows.length) return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="tpl-h">
      <header><h3 id="tpl-h">{tr('Bajo carga')}</h3><div className="meta"><Origin of="observed" /></div></header>
      <div className="empty">{trx('Sin pruebas de carga: añade la sección «Carga» (el objetivo, su carga en VU o rps, cuánto dura y su presupuesto de p95 y de errores) con «Editar»; se corren con {cmd}.', { cmd: <code>laru test load {env} --plan {id}</code> })}</div>
    </section>
  );
  const budget = (b: number | undefined, unit: string) => (b === undefined ? null : <span className="sub">{tr('presupuesto {b}', { b: `${num(b)} ${unit}` })}</span>);
  // how its rows stand, as the tests' head: over their budget, within it, never run
  const ran = rows.filter((r) => r.result && !r.result.error), over = ran.filter((r) => (r.p95 !== undefined && (r.result!.p95 ?? 0) > r.p95) || (r.errors !== undefined && (r.result!.errorRate ?? 0) > r.errors)).length, idle = rows.length - ran.length;
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="tpl-h">
      <header><h3 id="tpl-h">{tr('Bajo carga')}</h3><div className="meta"><Origin of="observed" /></div></header>
      <SummaryHead parts={[{ tone: 'err', n: over, label: tr('por encima del presupuesto') }, { tone: 'ok', n: ran.length - over, label: tr('dentro del presupuesto') }, { tone: 'idle', n: idle, label: tr('sin correr') }]} total={rows.length}
        headline={over ? tr('{n} de {all} por encima de su presupuesto', { n: over, all: rows.length }) : !ran.length ? tr('{n} de {all} sin correr', { n: idle, all: rows.length }) : idle ? tr('{n} de {all} dentro de su presupuesto', { n: ran.length, all: rows.length }) : tr('Todas dentro de su presupuesto')} />
      <Lead short={tr('Lo que midió k6, frente a su presupuesto')}>{tr('Cada fila de su carga con lo que midió k6 la última vez, frente a sus presupuestos. Se corren con')} <code>laru test load {env} --plan {id}</code></Lead>
      <div className="scroll-x"><table className="t">
        <thead><tr><th>{tr('Objetivo')}</th><th>{tr('Carga')}</th><th>p95</th><th>{tr('Errores')}</th><th>{tr('Peticiones/s')}</th><th>{tr('Cuándo')}</th></tr></thead>
        <tbody>{rows.map((r) => {
          const x = r.result;
          // what k6 measured against its budget, as a meter whose mark is the budget; with no budget, the value alone
          const vs = (got: number | undefined, budgeted: number | undefined, unit: string, say: (n: number) => string) => (got === undefined ? <><span className="faint">{tr('Sin medir')}</span>{budget(budgeted, unit)}</>
            : budgeted === undefined ? `${say(got)} ${unit}` : <Meter label={BARE} value={got} target={budgeted} better="lower" format={(n) => `${say(n)} ${unit}`} />);
          return (
            <tr key={r.key}>
              <td className="two">{named(r.target)}{r.service && <span className="sub">{named(r.service)}</span>}</td>
              <td className="two" style={{ whiteSpace: 'nowrap' }}>{r.vus ? tr('{n} usuarios', { n: r.vus }) : tr('{n} por segundo', { n: r.rps ?? 0 })}<span className="sub">{secs(r.durationMs)}</span></td>
              {r.invalid ? <td className="two faint" colSpan={4}>{LOAD_INVALID[r.invalid]}</td>
                : !x ? <td className="two faint" colSpan={4}>{tr('Sin correr todavía')}{[r.p95 !== undefined ? tr('presupuesto p95 {n} ms', { n: num(r.p95) }) : '', r.errors !== undefined ? tr('errores {n} %', { n: dec(r.errors) }) : ''].filter(Boolean).map((b, i) => <span key={b}>{i ? ', ' : ' · '}<span style={{ whiteSpace: 'nowrap' }}>{b}</span></span>)}</td>
                : x.error ? <><td className="two faint" colSpan={3}>{fromService(x.error)}</td><td className="two faint">{ago(x.at)} · {x.env}</td></>
                : <><td className="two">{vs(x.p95, r.p95, 'ms', num)}</td><td className="two">{vs(x.errorRate, r.errors, '%', dec)}</td><td className="two">{x.rps === undefined ? <span className="faint">{tr('Sin medir')}</span> : num(x.rps)}<span className="sub">{tr('{n} peticiones', { n: x.requests ?? 0 })}</span></td><td className="two faint">{ago(x.at)} · {x.env}</td></>}
            </tr>
          );
        })}</tbody>
      </table></div>
    </section>
  );
}
const LOAD_INVALID: Record<NonNullable<LoadRowContrast['invalid']>, string> = {
  target: tr('No corre: su objetivo no es una operación (POST /refunds) ni un flujo (flow:…).'),
  service: tr('No corre: una operación necesita el servicio al que se llama (svc:…).'),
  load: tr('No corre: su carga no son usuarios virtuales (20 VU) ni peticiones por segundo (50 rps), hasta 1000.'),
  duration: tr('No corre: su duración no es como 30s, 2m o 1h (de 1 segundo a 2 horas).'),
  budget: tr('No corre: sus presupuestos no son un p95 como 300 ms o 1,5 s y unos errores como 1 %.'),
};

/** Secrets written in the code of the repos, beside where the piece says they live: each by its rule and place, never its value. */
function SecretsLive() {
  const fl = useApi<Finding[]>('/api/findings');
  const [accepting, setAccepting] = useState<Finding | null>(null);
  const hits = (fl.data ?? []).filter((f) => f.type === 'secret-in-code' && !f.accepted).sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity]);
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="leak-h">
      <header><h3 id="leak-h">{tr('Secretos escritos en el código')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <Lead short={tr('Claves y contraseñas escritas en el código')}>{tr('Laru busca en cada fichero de los repos, en cualquier lenguaje, claves de proveedores (AWS, GitHub, GitLab, Slack, Stripe, Google…), claves privadas, credenciales en URLs, contraseñas escritas en la configuración y claves largas escritas en el código en una constante con nombre de secreto (SECRET_KEY = "a1b2c3…"). Nunca muestra el valor.')}</Lead>
      {!fl.data ? <div className="body"><Skeleton lines={2} /></div> : !hits.length ? <div className="empty">{tr('Ningún secreto escrito en el código.')}</div> : (
        <ul className="owed-list">{hits.map((f) => (
          <li key={f.key}><span className="owed-kind">{tr('Hallazgo')}</span><span className="owed-text" title={f.subject}><span className={`sev ${SEVERITY[f.severity].cls}`}><i aria-hidden="true" />{SEVERITY[f.severity].label}</span> <Inline text={findingText(f)} /></span>
            <span className="owed-btns"><button className="btn sm" onClick={() => setAccepting(f)}>{tr('Aceptar con motivo')}</button></span></li>
        ))}</ul>
      )}
      {accepting && <Accept f={{ key: accepting.key, title: tr('el hallazgo'), text: `${FINDING[accepting.type] ?? accepting.type}. ${findingText(accepting)}` }} onClose={() => setAccepting(null)} onDone={() => location.reload()} />}
    </section>
  );
}

const DOES: Record<string, string> = { laru: 'Laru', test: tr('pruebas'), build: tr('compilación'), image: tr('imagen'), infra: tr('infraestructura'), deploy: tr('despliegue'), security: tr('seguridad'), lint: tr('lint'), 'no-tests': tr('sin pruebas') };
/** What a job does, in words: a build that skips its tests says so beside it, «compilación (sin pruebas)». */
const doesText = (does: string[]) => does.filter((d) => d !== 'no-tests' || !does.includes('build')).map((d) => (d === 'build' && does.includes('no-tests') ? tr('compilación (sin pruebas)') : DOES[d] ?? d)).join(', ');
const CI_TOOL: Record<string, string> = { github: 'GitHub Actions', gitlab: 'GitLab CI', jenkins: 'Jenkins', azure: 'Azure Pipelines', bitbucket: 'Bitbucket Pipelines' };
/** A pipeline's last run as its forge says it, in a word and the chip that colors it. */
const CI_STATE: Record<string, [string, string]> = { passed: [tr('pasó'), 'ok'], failed: [tr('falló'), 'err'], running: [tr('en curso'), 'accent'], queued: [tr('en cola'), ''], canceled: [tr('cancelado'), ''], skipped: [tr('omitido'), ''] };
/** Why Laru could not read a repo's CI, or run a pipeline here, by its code. */
const CI_SKIP: Record<string, string> = {
  unsupported: tr('Laru lee el estado del CI de GitHub Actions en GitHub y de GitLab CI en GitLab, y este repo no tiene ninguno.'),
  'gh-missing': tr('Para ver el estado del CI de GitHub, instala GitHub CLI (gh) y entra con gh auth login.'),
  'gh-auth': tr('GitHub CLI no ha entrado en tu cuenta: ejecuta gh auth login en una terminal.'),
  'glab-missing': tr('Para ver el estado del CI de GitLab, instala GitLab CLI (glab) y entra con glab auth login.'),
  'glab-auth': tr('GitLab CLI no ha entrado en tu cuenta: ejecuta glab auth login en una terminal.'),
  'not-local': tr('Laru ejecuta en local los workflows de GitHub Actions (con act) y los pipelines de GitLab CI (con gitlab-ci-local).'),
  'act-missing': tr('Para ejecutar un workflow en local, instala act (brew install act): corre cada job en Docker.'),
  'act-unconfigured': tr('act aún no ha elegido su imagen: ejecuta act -l una vez en una terminal y elige una.'),
  'gitlab-ci-local-missing': tr('Para ejecutar el pipeline en local, instala gitlab-ci-local (npm install -g gitlab-ci-local).'),
  deploys: tr('Este pipeline despliega, y Laru nunca despliega desde tu máquina: ejecuta en local uno de sus otros jobs.'),
};

type CiLast = NonNullable<RepoCi['pipelines'][number]['last']>;
/** A pipeline run on this machine, as the service follows it: its builds (one, the pipeline) and how each ended. */
type LocalRuns = { runs: Array<{ id: string; name: string; tool: string; code?: number }> };
/**
 * A pipeline's last run on its forge (when asked for), and its run on this machine: «Ejecutar en local» turns into the run
 * as it goes (its ring, how long, its output) and into how it ended. A repo runs one pipeline here at a time: while
 * another of its pipelines runs, this one waits.
 */
function PipelineCi({ p, last }: { p: Pipeline; last?: CiLast }) {
  const local = p.tool === 'github' || p.tool === 'gitlab';
  const job = useJob<LocalRuns>(local ? jobSpec('pipeline', { repo: p.repo }) : null);
  // why it did not run here (act missing, a pipeline that deploys…): the service says it when asked, and starts nothing
  const [skipped, setSkipped] = useState<CiSkip>();
  const run = (j?: string) => api<{ skipped?: CiSkip }>('/api/ci/local', { method: 'POST', body: { repo: p.repo, file: p.file, ...(j ? { job: j } : {}) } }).then((r) => { setSkipped(r.skipped); job.reload(); });
  const on = job.phase?.key === 'build' ? job.phase.name : job.result?.runs[0]?.name, mine = on === `${p.repo}:${p.file}`;
  const going = job.state === 'running', shown: LiveJob<LocalRuns> = { ...job, ...(mine ? {} : { state: 'idle' as const }), start: () => run() };
  if (!last && !local) return null;
  return (
    <>
      {last && <span className="chips-inline">
        <span className={`chip ${CI_STATE[last.state]?.[1] ?? ''}`}>{CI_STATE[last.state]?.[0] ?? last.state} · {last.branch} · {ago(last.at)}</span>
        {last.url && <a className="rowlink" href={last.url} target="_blank" rel="noreferrer">{tr('Ver el run')}<span className="sr-only"> {tr('(se abre en otra pestaña)')}</span></a>}
      </span>}
      {local && <LiveAction job={shown} icon={Play} label={tr('Ejecutar en local')} again={tr('Ejecutar de nuevo')} disabled={going && !mine} title={tr('Corre este pipeline en esta máquina antes de hacer push, con act o gitlab-ci-local')}
        phase={(j) => (j.phase?.key === 'build' ? tr('Ejecutando {name} con {tool}…', { name: j.phase.name, tool: toolName(j.phase.tool) }) : undefined)}
        result={() => tr('En local pasó, {when}.', { when: ago(job.data?.endedAt ?? '') })} />}
      {skipped && <div className="notice warn"><CircleAlert /><div>{CI_SKIP[skipped.key] ?? skipped.why}{skipped.key === 'deploys' && (skipped.jobs?.length
        ? <span className="chips-inline">{skipped.jobs.map((j) => <ActionButton key={j} sm icon={Play} disabled={going} run={() => run(j)}>{tr('Ejecutar {job}', { job: j })}</ActionButton>)}</span>
        : <> {tr('No tiene otro job que se pueda ejecutar aquí.')}</>)}</div></div>}
    </>
  );
}

/** A meter in a table's cell, its column saying what it measures: Meter lays its track in its label's column when it has none, so an empty one keeps the columns. */
const BARE = <span />;
const SLO_ASPECTS: Array<['p95' | 'p99' | 'errors' | 'availability', string, string]> = [['p95', ' ms', tr('Latencia p95')], ['p99', ' ms', tr('Latencia p99')], ['errors', ' %', tr('Tasa de errores')], ['availability', ' %', tr('Disponibilidad')]];
/** An aspect's name before its meter, all one width so the meters of a row start together. */
const aspect = (name: string) => <span style={{ display: 'inline-block', minWidth: 96 }}>{name}</span>;
/** A measure as the interface writes numbers (267,49), never rounded past what it says: dec() would make 99,95 a 100. */
const num = (n: number) => n.toLocaleString(LOCALE, { maximumFractionDigits: 2 });
/** An objective by what it is: a piece or a node of the map by its name, linked; an operation (`POST /refunds`) as written. */
const named = (t: string) => (/^[a-z]+:\S+$/.test(t) ? <a className="rowlink" href={pageOf(t)} title={t}>{titles.get(t) ?? t.replace(/^\w+:/, '')}</a> : <span className="mono">{t}</span>);
/** Each SLO of the piece against what the last runs measured through the tap: what it asks, what they saw and what it breaks. */
export function SloLive({ id }: { id: string }) {
  const rows = useApi<SloResult[]>(`/api/slo?id=${encodeURIComponent(id)}`).data;
  const broken = rows?.filter((r) => r.breached.length).length ?? 0;
  if (rows && !rows.length) return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="slo-h">
      <header><h3 id="slo-h">{tr('SLO frente a lo medido')}</h3><div className="meta"><Origin of="observed" /></div></header>
      <div className="empty">{tr('Sin SLO: añade la sección «SLO» (el objetivo, un servicio o una operación, con su p95, p99, errores o disponibilidad) con «Editar»; Laru los mide con lo que vio el tap en los últimos runs.')}</div>
    </section>
  );
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="slo-h">
      <header><h3 id="slo-h">{tr('SLO frente a lo medido')}</h3><div className="meta"><Origin of="observed" /></div></header>
      <Lead short={tr('Cada objetivo de servicio frente a lo medido en los runs')}>{tr('Cada objetivo frente a las peticiones que el tap vio llegarle en los últimos runs, sin las ejecuciones con un fallo inyectado, los mocks ni los ficheros estáticos. La tasa de errores cuenta las respuestas 5xx; la disponibilidad, las respondidas sin un 5xx.')}{rows?.some((r) => r.load) && <> {tr('Bajo carga, el último resultado de cada fila de «Carga» de los planes de pruebas sobre esa operación o ese servicio: se compara su p95, porque sus peticiones fallidas cuentan también los 4xx.')}</>}</Lead>
      {!rows ? <div className="body"><Skeleton lines={2} /></div> : (
        <>
        <SummaryHead parts={[{ tone: 'ok', n: rows.filter((r) => r.got && !r.breached.length).length, label: tr('se cumplen') }, { tone: 'err', n: broken, label: tr('sin cumplir') }, { tone: 'idle', n: rows.filter((r) => !r.got).length, label: tr('sin medir') }]}
          headline={broken ? tr('{n} de {all} sin cumplir', { n: broken, all: rows.length }) : rows.every((r) => r.got) ? tr('Todo lo que piden se cumple') : tr('{n} de {all} se cumplen', { n: rows.filter((r) => r.got).length, all: rows.length })} />
        <div className="scroll-x"><table className="t">
          <thead><tr><th>{tr('Objetivo')}</th><th>{tr('SLO')}</th><th>{tr('Peticiones')}</th>{rows.some((r) => r.load) && <th>{tr('Bajo carga')}</th>}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.target}>
              <td className="two">{named(r.target)}{r.service && r.service !== r.target && <span className="sub">{named(r.service)}</span>}{r.unknown && <span className="sub">{tr('Ni un servicio del mapa ni una operación de un contrato')}</span>}</td>
              {/* each aspect it asks for, what the runs measured against it as a meter whose mark is the objective */}
              <td className="two"><span style={{ display: 'grid', gap: 4 }}>{SLO_ASPECTS.filter(([a]) => r.want[a] !== undefined).map(([a, unit, name]) => (
                <span key={a}>{r.got?.[a] !== undefined ? <Meter label={aspect(name)} value={r.got[a]} target={r.want[a]!} better={a === 'availability' ? 'higher' : 'lower'} max={a === 'availability' ? 100 : undefined} format={(n) => `${num(n)}${unit}`} />
                  : <span className="lv-meter"><span className="lv-meter-k">{aspect(name)}</span><span className="faint">{tr('Sin medir')}</span><span className="lv-meter-v faint">{a === 'availability' ? '≥' : '≤'} {num(r.want[a]!)}{unit}</span></span>}
                  {r.breached.includes(a) && <> <span className="chip err">{tr('No se cumple')}</span></>}</span>
              ))}</span></td>
              <td className="two num">{r.got ? tr('{n} en {runs} runs', { n: r.got.requests, runs: r.got.runs }) : <span className="faint">{tr('Ningún run le llegó')}</span>}</td>
              {rows.some((x) => x.load) && <td className="two">{(r.load ?? []).map((l) => (
                <span key={l.target} className="sub">
                  {named(l.target)} {tr('p95 {ms} ms, {pct} % fallidas', { ms: l.p95 === undefined ? '—' : num(l.p95), pct: l.errorRate === undefined ? '—' : dec(l.errorRate) })} · {ago(l.at)}
                  {l.breached.length > 0 && <span className="chip err">{tr('No se cumple')}</span>}
                </span>
              ))}</td>}
            </tr>
          ))}</tbody>
        </table></div>
        </>
      )}
      {/* no run reached an objective: why, and the command whose runs measure it */}
      {rows?.some((r) => !r.got) && <Gaps of={(g) => g.params.unmeasured === 'no-slo-requests'} />}
    </section>
  );
}

/**
 * The delivery panel's head: a ring of the pipelines by their last run on their forge (passed, failed, still going; bare
 * until it is read), how they stand in one sentence, and the forges Laru does not read, said.
 */
function CiHead({ pipelines, lasts, read, action }: { pipelines: Pipeline[]; lasts: Array<CiLast | undefined>; read: boolean; action?: ReactNode }) {
  const n = (...states: string[]) => lasts.filter((l) => l && states.includes(l.state)).length;
  const passed = n('passed'), failed = n('failed'), going = n('running', 'queued'), all = pipelines.length;
  const others = [...new Set(pipelines.filter((p) => p.tool !== 'github' && p.tool !== 'gitlab').map((p) => CI_TOOL[p.tool] ?? p.tool))];
  const headline = !(passed + failed + going) ? tr('{pipelines} en {repos}', { pipelines: plural(all, tr('pipeline'), tr('pipelines')), repos: plural(new Set(pipelines.map((p) => p.repo)).size, tr('repo'), tr('repos')) })
    : failed ? tr('{n} de {all} fallaron en su último run', { n: failed, all }) : passed === all ? tr('Todos pasaron en su último run') : tr('{n} de {all} pasaron en su último run', { n: passed, all });
  const sub = others.length ? tr('Laru lee el último run de GitHub Actions y de GitLab CI; el de {tools}, no.', { tools: others.join(', ') }) : !read ? tr('Su último run, cuando lo pides') : undefined;
  // what Laru cannot read (a Jenkinsfile) says why it is grey, by its own chip
  return <SummaryHead parts={[{ tone: 'ok', n: passed, label: tr('pasaron') }, { tone: 'err', n: failed, label: tr('fallaron') }, { tone: 'run', n: going, label: tr('en curso') }, { tone: 'idle', n: read || others.length ? all - passed - failed - going : 0, label: tr('sin leer') }]} total={all} headline={headline} sub={sub} action={action} />;
}

/** What the code says of the infrastructure, beside what its piece says: its SLOs against the runs, the deployment its Terraform declares, and how its pipelines deliver. */
function InfraLive({ id }: { id: string }) {
  return <><SloLive id={id} /><DeliveryPanel /><DeploymentPanel /><InfraCostPanel /></>;
}

/** How the repos' pipelines deliver: each with its jobs, its last run on its forge when asked, and its run on this machine. */
export function DeliveryPanel() {
  const ci = useApi<{ pipelines: Pipeline[]; undocumented: string[]; undeployed: string[] }>('/api/delivery').data;
  // the forge is asked only when the person presses it: their own gh or glab, with their login; what it read last stays
  const status = useJob<RepoCi[]>(jobSpec('ci')), read = status.result;
  const lastOf = (p: Pipeline) => read?.find((r) => r.repo === p.repo)?.pipelines.find((x) => x.file === p.file)?.last;
  const readable = ci?.pipelines.some((p) => p.tool === 'github' || p.tool === 'gitlab');
  const ask = readable && <LiveAction job={status} icon={RefreshCw} label={tr('Ver el estado del CI')} again={tr('Leer de nuevo')} title={tr('Lee el último run de cada pipeline con tu gh o glab, si los tienes y has entrado')}
    result={() => tr('Leído {when}', { when: ago(status.data?.endedAt ?? '') })} />;
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="ci-h">
      <header><h3 id="ci-h">{tr('Entrega (CI/CD), según los pipelines')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      {!ci ? <div className="body"><Skeleton lines={3} /></div> : !ci.pipelines.length ? <div className="empty">{tr('Ningún repo tiene un pipeline que Laru lea: GitHub Actions, GitLab CI, Jenkinsfile, Azure Pipelines o Bitbucket Pipelines.')}</div> : (
        <>
          <CiHead pipelines={ci.pipelines} lasts={ci.pipelines.map(lastOf)} read={Boolean(read)} action={status.state === 'running' ? undefined : ask} />
          {/* while it reads, the reading takes the whole width under the head: its ring turns there */}
          {status.state === 'running' && <div style={{ padding: '0 16px 12px' }}>{ask}</div>}
          {ci.undocumented.map((e) => <div key={e} className="notice warn"><CircleAlert /><div>{tr('Un pipeline despliega a {env} y esta pieza no lo nombra entre sus entornos.', { env: e })}</div></div>)}
          {ci.undeployed.map((e) => <div key={e} className="notice info"><CircleDashed /><div>{tr('{env} está entre sus entornos y ningún pipeline de los repos lo despliega: si es a mano o desde otro sitio, dilo en su «Quién despliega».', { env: e })}</div></div>)}
          {read?.filter((r) => r.skipped).map((r) => <div key={r.repo} className="notice warn"><CircleAlert /><div><b>{r.repo}</b>: {CI_SKIP[r.skipped!.key] ?? r.skipped!.why}</div></div>)}
          <ul className="feed">{ci.pipelines.map((p) => (
            <li key={`${p.repo}:${p.file}`} className="feed-2 piece-row">
              <span className="piece-row-h"><span className="main mono">{p.file}</span><span className="faint">{p.repo} · {CI_TOOL[p.tool]}{p.triggers.length ? ` · ${p.triggers.join(', ')}` : ''}</span></span>
              <span className="piece-row-d chips-inline">{p.jobs.map((j) => <span key={j.name} className={`chip${j.environment ? ' accent' : ''}`} title={j.needs.length ? tr('Después de {jobs}', { jobs: j.needs.join(', ') }) : undefined}>{j.name}{j.does.length ? ` · ${doesText(j.does)}` : ''}{j.environment ? ` → ${j.environment}` : ''}</span>)}</span>
              <PipelineCi p={p} last={lastOf(p)} />
            </li>
          ))}</ul>
        </>
      )}
      {ci && <PipelineInit tool={ci.pipelines[0]?.tool ?? 'github'} />}
    </section>
  );
}

/** Whether the repos declare a cloud in Terraform, which is what infracost prices; undefined until it is known. */
export function useTerraform(): boolean | undefined {
  const d = useApi<InfraData>('/api/infra/diagram');
  return d.data || d.error ? Boolean(d.data?.sources.some((s) => s.id === 'cloud' && s.label.includes('Terraform'))) : undefined;
}
/** The infrastructure the repos declare, drawn as what it is. */
export const DeploymentPanel = () => <div style={{ marginBottom: 16 }}><InfraDiagram /></div>;

/**
 * The workspace's own pipeline (never a project's), from its documentation: for the CI the projects use, shown whole
 * first, and written at the root of the workspace's git only when the person says so, replacing one only knowingly.
 */
function PipelineInit({ tool: first }: { tool: CiTool }) {
  const [tool, setTool] = useState<CiTool>(first);
  const [shown, setShown] = useState<CiInit | null>(null);
  const show = (t: CiTool) => api<CiInit>('/api/ci/init', { method: 'POST', body: { tool: t } }).then((r) => { setTool(t); setShown(r); });
  if (!shown) return (
    <div className="body"><ActionButton sm icon={FileCode} title={tr('El pipeline propio del workspace, desde su documentación: lo ves entero antes de escribirlo')} run={() => show(tool)}>{tr('Generar el pipeline')}</ActionButton></div>
  );
  return (
    <div className="body" aria-live="polite">
      <h4>{tr('El pipeline del workspace')}</h4>
      <Lead short={tr('El pipeline que comprueba cada cambio')} className="bare">{tr('En la raíz del git del workspace, nunca en un proyecto: instala esta versión de Laru, corre laru ci y lo que pide la documentación (pruebas de contrato y de carga, mutation testing, la revisión de las imágenes, los cambios incompatibles) y termina con laru gate.')}</Lead>
      <div style={{ margin: '8px 0 12px' }}><Segmented label={tr('Dónde corre el pipeline')} value={tool} onChange={(t) => void show(t).catch((e: Error) => toast(e.message))} options={(Object.keys(CI_TOOL) as CiTool[]).map((key) => ({ key, label: CI_TOOL[key] }))} /></div>
      <div className={`notice ${shown.env ? 'info' : 'warn'}`}><CircleDashed /><div>{shown.env ? tr('Juega en {env}, el entorno que nombran los planes de pruebas, los flujos que afecta cada cambio.', { env: shown.env }) : tr('Sin entorno: ningún plan de pruebas nombra uno, así que no juega flujos ni pruebas contra un entorno.')}</div></div>
      {shown.written ? <div className="notice info"><CircleCheck /><div>{tr('Escrito: haz commit de {file} en el repo del workspace.', { file: shown.file })}</div></div>
        : shown.exists && <div className="notice warn"><CircleAlert /><div>{tr('{file} ya está en el git del workspace: escribirlo lo reemplaza.', { file: shown.file })}</div></div>}
      {/* the file it would write lights up once each time it is generated, for another CI or once written */}
      <p key={`${tool} ${shown.written}`} className="mono lv-result lv-new">{shown.file}</p>
      <pre className="trun-tail">{shown.text}</pre>
      <div className="actions" style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        {!shown.written && <ActionButton sm primary icon={FileCode} run={() => api<CiInit>('/api/ci/init', { method: 'POST', body: { tool, write: true, force: shown.exists } }).then(setShown)}>{shown.exists ? tr('Reemplazarlo') : tr('Escribirlo')}</ActionButton>}
        <CopyButton value={shown.text} label={tr('Copiar el pipeline')} />
        <button className="btn sm" onClick={() => setShown(null)}>{tr('Cerrar')}</button>
      </div>
    </div>
  );
}

/** What the repos' Terraform costs a month, by the person's own infracost, priced only when they ask. */
export function InfraCostPanel() {
  const priceable = useTerraform();
  const cost = useApi<{ last: InfraCost | null; running: boolean; error?: string }>('/api/infra-cost');
  const { last, running, error } = cost.data ?? { last: null, running: false };
  // while infracost runs, ask how it goes
  useEffect(() => { if (!running) return; const t = setTimeout(cost.reload, 2000); return () => clearTimeout(t); }, [running, cost.data, cost.reload]);
  const money = (n: number) => `${n.toFixed(2)} ${last?.currency ?? 'USD'}`;
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="cost-h">
      <header><h3 id="cost-h">{tr('Coste al mes, según infracost')}</h3><div className="meta"><Origin of="extracted" />{last && <> · <span className="faint">{tr('Calculado {ago}', { ago: ago(last.at) })}</span></>}{' '}
        {(priceable !== false || last) && <ActionButton sm icon={Coins} disabled={running} run={() => api('/api/infra-cost', { method: 'POST' }).then(cost.reload)}>{running ? tr('Calculando…') : last ? tr('Calcular de nuevo') : tr('Calcular el coste')}</ActionButton>}</div></header>
      {error && <div className="notice warn"><CircleAlert /><div>{fromService(error)}</div></div>}
      {!last && !running && priceable === false && <div className="empty">{tr('Sin Terraform en los repos: no hay nada que valorar.')}</div>}
      {!last && !running && priceable !== false && <Lead short={tr('Calcula el coste en la nube; tu código no sale de aquí')}>{tr('Laru corre tu infracost sobre el Terraform de los repos solo cuando lo pides: infracost envía a su API de precios el tipo, el tamaño y la región de cada recurso, nunca tu código. Necesita infracost instalado y su clave gratuita (infracost auth login).')}</Lead>}
      {last?.failed.map((f) => <div key={f.repo} className="notice warn"><CircleAlert /><div>{tr('infracost no pudo calcular {repo}: {error}', { repo: f.repo, error: f.error })}</div></div>)}
      {last && (!last.resources.length ? <div className="empty">{tr('infracost no encontró recursos con precio en el Terraform de los repos.')}</div> : (
        <div className="scroll-x"><table className="t">
          <thead><tr><th>{tr('Recurso')}</th><th>{tr('Dónde')}</th><th className="r">{tr('Al mes')}</th></tr></thead>
          <tbody>{[...last.resources].sort((a, b) => (b.monthly ?? -1) - (a.monthly ?? -1)).map((r) => (
            <tr key={`${r.repo}:${r.dir}:${r.name}`}><td className="mono">{r.name}</td><td className="mono faint">{r.repo}:{r.dir}</td><td className="r num">{r.monthly === null ? <span className="faint">{tr('según su uso')}</span> : money(r.monthly)}</td></tr>
          ))}</tbody>
          <tfoot><tr><th colSpan={2}>{tr('Total')}</th><th className="r num">{money(last.total)}</th></tr></tfoot>
        </table></div>
      ))}
    </section>
  );
}

/** A threat the map suggests, said from its key and values; one this page does not know says the core's text. */
function threatText(t: ThreatHint): string {
  // each element by the name its label on the left gives it; a list cut short ends in words, not «…, ….»; a secret
  // named in prose («Contraseña inicial…») reads in lower case mid-sentence, an identifier (POSTGRES_PASSWORD) as it is
  const lower = (x: string) => (/^[A-ZÁÉÍÓÚ][a-záéíóúñ]/.test(x) ? x[0].toLowerCase() + x.slice(1) : x);
  const [from, to] = t.element.split(' -> ');
  const v = { ...t.params, endpoints: String(t.params.endpoints ?? '').replace(/, …$/, tr(' y otros')), service: titles.get(from) ?? t.params.service, store: titles.get(t.element) ?? t.params.store, external: (to && titles.get(to)) ?? t.params.external, secrets: lower(String(t.params.secrets ?? '')) };
  switch (t.key) {
    case 'threat-no-auth': return tr('{count} endpoints de {service} reciben llamadas sin auth en su código: {endpoints}. ¿Quién puede llamarlos, y cómo sabe quién llama?', v);
    case 'threat-upload': return tr('{count} endpoints de {service} reciben ficheros: {endpoints}. Su tamaño, su tipo y su contenido los pone quien llama: ¿qué los limita y los revisa antes de guardarlos o leerlos?', v);
    case 'threat-external': return tr('{service} llama a {external}: lo que envía sale del sistema y lo que responde viene de fuera. ¿Va por TLS, con qué credenciales, y qué le llega de los datos de las personas?', v);
    case 'threat-secrets-store': return tr('{store} guarda {secrets}, según «{piece}»: ¿quién puede leerlo, está cifrado y qué abre una fuga?', v);
    default: return t.text;
  }
}

/** The threats the map suggests the threat model consider, STRIDE by STRIDE, each marked when a row of «Modelo de amenazas» already does. */
function ThreatsLive({ id, written }: { id: string; written: boolean }) {
  // where a threat is written: the model below, when it has rows; its editor, when it has none
  const toModel = (e: React.MouseEvent) => { if (document.getElementById('f-threats')) { e.preventDefault(); reveal('f-threats'); } };
  const threats = useApi<ThreatHint[]>('/api/threats'), list = threats.data;
  const open = list?.filter((t) => !t.modeled).length ?? 0;
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="threats-h">
      <header><h3 id="threats-h">{tr('Amenazas a considerar, según el mapa')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <Lead short={tr('Riesgos que el mapa sugiere revisar')}>{tr('Endpoints sin auth en su código, llamadas a sistemas externos, almacenes que guardan secretos según la pieza Secretos y endpoints que reciben ficheros. Escribe cada una en «Modelo de amenazas» con su mitigación, o acéptala como un riesgo asumido.')}</Lead>
      {!list ? <div className="body"><Skeleton lines={2} /></div> : !list.length ? <div className="empty">{tr('El mapa no sugiere ninguna amenaza: o no hay mapa todavía, o nada de lo que lee la pide.')}</div> : (
        <>
          <SummaryHead parts={[{ tone: 'err', n: open, label: tr('por modelar') }, { tone: 'ok', n: list.length - open, label: tr('en el modelo') }]}
            headline={open ? tr('{n} de {all} sin modelar', { n: open, all: list.length }) : tr('Todas tienen su fila en el modelo de amenazas')} />
          {/* what is not in the model yet, first */}
          <ul className="owed-list">{[...list].sort((a, b) => Number(a.modeled) - Number(b.modeled)).map((t) => (
            <li key={`${t.element} ${t.key}`}><span className="owed-kind" title={t.element}>{t.element.split(' -> ').map((e) => titles.get(e) ?? e.replace(/^\w+:/, '')).join(' → ')}</span><span className="owed-text"><span className="chip" title={STRIDE_EN[t.stride]}>{STRIDE_NAME[t.stride] ?? t.stride}</span> <Inline text={threatText(t)} /></span>
              <span className="owed-btns">{t.modeled ? <span className="chip ok">{tr('En el modelo')}</span> : <><span className="chip err">{tr('Por modelar')}</span><a className="btn sm" href={href('docs', id, 'edit')} onClick={written ? toModel : undefined}>{tr('Escribirla')}</a></>}</span></li>
          ))}</ul>
        </>
      )}
      {/* a map read by an older Laru misses what this one reads: its threats too */}
      <Gaps of={(g) => g.key === 'old-map'} onEnd={threats.reload} />
    </section>
  );
}

/** What a runbook names, by kind: the pieces it links apart from the names it writes in code, so the two never read as one list. */
const NAMED: Record<string, string> = { link: tr('Piezas'), command: tr('Comandos'), env: tr('Entornos'), service: tr('Servicios'), variable: tr('Variables'), topic: tr('Temas'), table: tr('Tablas'), store: tr('Almacenes'), external: tr('Externos') };

/** Each name a runbook gives, and whether the map and Laru still have it: a ring of what exists, what no longer does first. Nothing for a guide that is no runbook. */
export function RunbookLive({ id }: { id: string }) {
  const check = useApi<RunbookCheck | null>(`/api/runbook?id=${encodeURIComponent(id)}`), r = check.data;
  if (r === null) return null;
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="rb-h">
      <header><h3 id="rb-h">{tr('Verificado contra el mapa')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <Lead short={tr('Si lo que nombra el runbook sigue existiendo')}>{tr('Cada nombre que da el runbook, contra lo que tienen ahora el mapa y Laru: las piezas que enlaza, los comandos de laru que corre, los entornos en los que actúa y los servicios, variables, temas, tablas y almacenes que nombra en código.')}</Lead>
      {!r ? <div className="body"><Skeleton lines={2} /></div> : !r.items.length ? <div className="empty">{tr('No nombra nada que se pueda comprobar.')}</div> : (
        <>
          <SummaryHead parts={[{ tone: 'err', n: r.missing.length, label: tr('ya no existen') }, { tone: 'ok', n: r.items.filter((i) => i.ok).length, label: tr('existen') }]}
            headline={r.missing.length ? plural(r.missing.length, tr('nombre ya no existe'), tr('nombres ya no existen')) : tr('Todo lo que nombra existe.')} />
          <div className="body" style={{ paddingTop: 0 }}><div className="need-groups">{[...new Set(r.items.map((i) => i.kind))].map((kind) => (
            <div key={kind}><span className="faint">{NAMED[kind] ?? kind}</span><span className="chips-inline">{[...r.missing, ...r.items.filter((i) => i.ok)].filter((i) => i.kind === kind).map((i) => i.kind === 'link'
              ? <a key={i.name} className={`chip ${i.ok ? 'ok' : 'err'}`} href={pageOf(i.name)} title={i.name}>{titles.get(i.name) ?? i.name}</a>
              : <span key={i.name} className={`chip ${i.ok ? 'ok' : 'err'}`}>{i.name}</span>)}</span></div>
          ))}</div></div>
        </>
      )}
      {/* a map read by an older Laru misses what this one reads: a name it has may read as gone */}
      <Gaps of={(g) => g.key === 'old-map'} onEnd={check.reload} />
    </section>
  );
}

/** A postmortem's actions with what became of each: a ring of them done, open and overdue, the overdue first, and where the Spec that carries each stands. */
function PostmortemLive({ id }: { id: string }) {
  const rows = useApi<ActionState[]>(`/api/postmortem?id=${encodeURIComponent(id)}`).data;
  const tone = (a: ActionState): Tone => (a.done ? 'ok' : a.overdue ? 'err' : 'warn');
  const n = (t: Tone) => rows?.filter((a) => tone(a) === t).length ?? 0, done = n('ok'), overdue = n('err');
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="pm-h">
      <header><h3 id="pm-h">{tr('Lo que fue de sus acciones')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <p className="api-note"><span>{tr('Una acción que lleva una Spec está hecha cuando la Spec lo está, por sus flujos; otra, cuando su columna Hecha dice')} <code>yes</code>.</span></p>
      {!rows ? <div className="body"><Skeleton lines={2} /></div> : !rows.length ? <div className="empty">{tr('Sin acciones.')}</div> : (
        <>
          <SummaryHead parts={[{ tone: 'err', n: overdue, label: tr('vencidas') }, { tone: 'warn', n: n('warn'), label: tr('abiertas') }, { tone: 'ok', n: done, label: tr('hechas') }]}
            headline={done === rows.length ? tr('Todas hechas') : overdue ? tr('{n} de {all} vencidas', { n: overdue, all: rows.length }) : tr('{n} de {all} hechas', { n: done, all: rows.length })} />
          <div className="scroll-x"><table className="t">
            <thead><tr><th>{tr('Acción')}</th><th>{tr('Responsable')}</th><th>{tr('Fecha')}</th><th>{tr('Estado')}</th></tr></thead>
            <tbody>{[...rows].sort((a, b) => TONE_RANK[tone(a)] - TONE_RANK[tone(b)]).map((a, i) => (
              <tr key={i}>
                <td className="two">{a.action}</td>
                <td className="two">{a.owner ?? '—'}</td>
                <td className="two mono">{a.due ?? '—'}</td>
                <td className="two"><span className={`chip ${tone(a)}`}>{a.done ? tr('Hecha') : a.overdue ? tr('Vencida') : tr('Abierta')}</span>
                  {a.link && (a.link.startsWith('sp:') ? <a className="sub" href={pageOf(a.link)}>{a.link}{a.spec ? ` · ${a.spec === 'missing' ? tr('sin escribir') : PROGRESS[a.spec]}` : ''}</a> : <span className="sub">{a.link}</span>)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}
    </section>
  );
}

/** An anchor apart from its end, the file or folder it names: its last part, the last two when that one is a glob. */
export function anchorEnd(a: string): [string, string] {
  const parts = a.split('/'), end = parts.slice(parts.length > 1 && parts.at(-1)!.includes('*') ? -2 : -1).join('/');
  return [a.slice(0, a.length - end.length), end];
}

/** Where a piece is anchored in the code, and against which commits it was last verified. */
export function Anchors({ p }: { p: DocPiece }) {
  return (
    <section className="panel"><header><h3>{tr('Anclas')}</h3><div className="meta"><Origin of="declared" />{p.verified && <span className="mono">{p.verified.fingerprint}</span>}</div></header>
      {(p.anchors ?? []).map((a) => { const [lead, end] = anchorEnd(a); return <div key={a} className="anchor" title={a}><GitBranch /><code><bdi><span className="lead">{lead}</span>{end}</bdi></code></div>; })}
      <div className="legend">{p.freshness === 'fresh' ? tr('Verificada el {p0} contra {commits}', { p0: p.verified ? date(p.verified.at) : '', commits: commits(p) }) : p.freshness === 'stale' ? tr('El código cambió desde la última verificación') : tr('Sin verificar')}</div>
    </section>
  );
}

function CodePanel({ p, g }: { p: DocPiece; g: Indexed | null }) {
  if (!p.anchors?.length) return <section className="panel"><div className="empty">{tr('Sin anclas al código. Una feature se ancla con')}{' '}<code>{tr('repo:ruta/**')}</code>{tr(': así se sabe a qué módulo pertenece cada fichero y cuándo la pieza deja de ser cierta.')}</div></section>;
  return (
    <>
    <Review p={p} />
    <div style={{ height: 24 }} />
    {/* one above the other: a path and the services' rows both need the width */}
    <div className="grid">
      <Anchors p={p} />
      {g && p.type === 'module' && <CodeHomes p={p} g={g} />}
    </div>
    </>
  );
}

/**
 * Where its code lives and what of it is its own: each service its anchors fall in, with its sheet in «Mapa y estado»
 * (the whole service), and what its own code holds, each in the tab that says it next to its pieces. Nothing of it is
 * listed twice.
 */
const dataText = (tables: number, events: number) => (tables || events ? [tables && plural(tables, tr('tabla'), tr('tablas')), events && plural(events, tr('evento'), tr('eventos'))].filter(Boolean).join(' · ') : tr('Ninguna tabla ni evento'));
function CodeHomes({ p, g }: { p: DocPiece; g: Indexed }) {
  const live = useApi<LiveData>(`/api/live?id=${encodeURIComponent(p.id)}`);
  const eps = ownedEndpoints(g, p), d = live.data;
  const homes = [...new Map([...homesOf(g, p), ...eps.flatMap((e) => (e.service && g.nodes.get(e.service) ? [g.nodes.get(e.service)!] : []))].map((s) => [s.id, s])).values()];
  const tab = (t: string) => href('docs', p.id, 't', t);
  const tests = d ? d.tests.reduce((n, x) => n + x.count, 0) : undefined;
  const parts: Array<[string, ReactNode, string]> = [
    ['p-contract', plural(eps.length, tr('endpoint'), tr('endpoints')), tr('cada uno con el contrato que lo documenta')],
    ['p-test-plan', tests === undefined ? '…' : plural(tests, tr('prueba'), tr('pruebas')), tr('junto a lo que pide su plan de pruebas')],
    ['p-secrets', d ? plural(new Set(d.vars.map((v) => v.name)).size, tr('variable'), tr('variables')) : '…', tr('con para qué es cada una y su valor')],
    ['p-data-model', d ? dataText(new Set(d.tables.map((t) => t.table)).size, new Set(d.events.map((e) => e.topic)).size) : '…', tr('con su modelo de datos')],
  ];
  return (
    <section className="panel" aria-labelledby="homes-h"><header><h3 id="homes-h">{tr('Dónde vive su código')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <Lead short={tr('Los servicios donde vive el código de este módulo')}>{tr('Los servicios en los que cae lo anclado: su ficha en Mapa y estado muestra el servicio entero. Lo que es de este módulo está en sus pestañas, junto a las piezas que lo explican.')}</Lead>
      {(p.homes?.projects.length ?? 0) > 0 && <p className="api-note">{tr('En el proyecto')}{' '}{p.homes!.projects.map((r, i) => <span key={r}>{i ? ', ' : ''}<a className="rowlink" href={pageOf(r)}><GitBranch size={13} style={{ verticalAlign: '-2px' }} /> {r.slice(5)}</a></span>)}{tr(': su ficha en Proyectos dice cómo se trabaja en él.')}</p>}
      {homes.length ? <ul className="feed homes">{homes.map((s) => {
        const here = eps.filter((e) => e.service === s.id).length, all = g.out(s.id).filter((f) => f.p === 'exposes').length;
        return <li key={s.id}><Server size={15} aria-hidden="true" /><a className="main rowlink" href={href('map', s.id)}>{s.name}</a><span className="faint">{all ? tr('{here} de sus {all} endpoints son de este módulo', { here, all }) : tr('no expone endpoints')}</span><a className="btn sm" href={href('map', s.id)}>{tr('Ver en Mapa y estado')}</a></li>;
      })}</ul> : <div className="empty">{tr('Lo anclado no cae en ningún servicio del mapa: relee el código en Proyectos si acaba de cambiar.')}</div>}
      <ul className="plain code-parts">{parts.map(([t, n, what]) => <li key={t}><a className="rowlink" href={tab(t)}>{n}</a> <span className="faint">{tr('en «{tab}»', { tab: piecesLabel(t.slice(2)) })}, {what}</span></li>)}</ul>
    </section>
  );
}

export function anchorMatches(anchor: string, repo: string, path: string, handler: string): boolean {
  const sym = anchor.match(/#([\w.$*]+)$/)?.[1];
  if (sym && !(sym.endsWith('*') ? handler.startsWith(sym.slice(0, -1)) : handler === sym || handler.startsWith(sym + '.'))) return false;
  const [r, glob] = anchor.replace(/#.*$/, '').split(/:(.+)/);
  if (r !== repo) return false;
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { const slash = glob[i + 2] === '/'; re += slash ? '(?:.*/)?' : '.*'; i += slash ? 2 : 1; }
    else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+^${}()|[\]\\?]/, '\\$&');
  }
  return new RegExp(`^${re}$`).test(path) || glob.replace(/\/$/, '') === path;
}

export function AddMenu({ k, p }: { k: KnowledgeData; p: DocPiece }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!open) return; const close = () => setOpen(false); setTimeout(() => addEventListener('click', close, { once: true })); return () => removeEventListener('click', close); }, [open]);
  const all = Object.values(k.shapes);
  const fits = all.filter((s) => s.livesIn.includes(p.type as never) && !SYSTEM.includes(s.type));
  const not = all.filter((s) => !s.livesIn.includes(p.type as never) && !CONTAINERS.includes(s.type));
  return (
    <>
      <button className="btn primary" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}><Plus />{tr('Añadir')}</button>
      {open && (
        <div className="menu" role="menu" style={{ right: 0, top: 40 }}>
          <h6>{tr('Caben en')}{' '}{pieceLabel(p.type).toLowerCase()}{p.kind ? ` (${KIND[p.kind]})` : ''}</h6>
          {fits.map((s) => { const I = TYPE_ICON[s.type]; return <a key={s.type} className="item" role="menuitem" href={href('docs', 'new', s.type, p.id)}><I /><div><div>{pieceLabel(s.type)}</div><div className="q">{s.question}</div></div></a>; })}
          {not.length > 0 && <><hr /><h6>{tr('No caben aquí')}</h6>{not.map((s) => { const I = TYPE_ICON[s.type]; return <div key={s.type} className="item off" aria-disabled="true"><I /><div><div>{pieceLabel(s.type)}</div><div className="q">{tr('Vive en')}{' '}{s.livesIn.map((t) => pieceLabel(t).toLowerCase()).join(', ')}.</div></div></div>; })}</>}
        </div>
      )}
    </>
  );
}
