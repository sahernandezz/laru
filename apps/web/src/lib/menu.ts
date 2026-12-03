/**
 * The side menu, as a function of the address. The shell computes it in the same render as the screen, from the route
 * and what the page has loaded (the shared cache), so a click moves the menu and the screen together: no screen declares
 * the menu after it is drawn, nothing shows the menu of the screen before for a moment, and nothing waits for a
 * screen's data to put the menu up.
 *
 * Two shapes: the main menu (the general sections and the application's own, with the one open lit up), or the menu of
 * one thing — a flow, a module, an environment, a service, a kind of piece — with a way back, its card and its sections.
 */
import { Activity, ArrowLeftRight, BookText, Cable, Container, Database, FileCode, FileText, Flag, FlaskConical, Globe, HardDrive, KeyRound, Mail, Package, Radio, ScrollText, Server, ShieldAlert, Table2, Workflow, type LucideIcon } from 'lucide-react';
import type { DocPiece, EnvSummary, FlowInfo, Indexed, KnowledgeData, MapNode, RunInfo, StandardData } from '../api.ts';
import type { DotState } from '../components/ui.tsx';
import { envState, KIND, lastWord, flowDot, pieceLabel } from './es.ts';
import { nodeParts, nodeTab, type NodeTab } from './nodeTabs.ts';
import { CONTAINERS, DOCS_SECTION, FLOW_TABS, iconOf, inDocs, sectionsOf, TABS_OF } from './pieceMenu.ts';
import { href, pageOf, splitStop } from './route.ts';
import { inProgress } from './service.ts';
import { homeOf } from './sysmap.ts';
import { tr } from './i18n.ts';

export interface Section { key: string; label: string; to: string; n?: number; icon?: LucideIcon; group?: string }
export interface ScopeMenu {
  kind: 'scope';
  back: { label: string; to: string };
  card: { icon?: LucideIcon; kind: string; title: string; sub?: string; state?: DotState };
  sections: Section[];
  active: string;
  /** the rail's entry this is in: one of the application's (`pieces`: «Documentación») or of the menu (`tests`: «Pruebas») */
  app?: string;
}
/** `active`: the main menu's section; `app`: the section of the application's menu, when a piece of it is open. */
export interface MainMenu { kind: 'main'; active: string; app?: string }
export type Menu = MainMenu | ScopeMenu;

/** What the menu reads besides the address; each may still be loading. */
/** `session`: the run a live session's address names, read on its own (an old one is past the runs list). */
export interface MenuData {
  /** the flow whose run's recording the data screen shows (`?run=…&flujo=<slug>`): its menu, not the env's */
  recording?: string;
  k?: KnowledgeData; flows?: FlowInfo[]; envs?: EnvSummary[]; runs?: RunInfo[]; session?: { id: string; env: string }; g?: Indexed | null; std?: StandardData; fronts?: number }

export const EXPLORERS = ['data', 'queues', 'storage', 'mail', 'vars'];
const NODE_ICON: Record<string, LucideIcon> = { service: Server, datastore: Database, external: Globe };
const TAB_ICON: Record<NodeTab, LucideIcon> = { contracts: FileCode, contract: FileText, content: Database, links: Cable, data: Table2, vars: KeyRound, flags: Flag, libs: Package, tests: FlaskConical, flows: Workflow, docs: BookText };

/** The env each live session ran on, as last seen: a saved session no longer in the runs list keeps its env's menu. */
const sessionEnv = new Map<string, string>();

/**
 * What the code says about a module lives with the piece that says it in writing; «Entorno» was folded into «Probar en
 * vivo»; the application's and modules' old sections were folded into others. The tab a piece's address asks for, put right.
 */
const KIND_OF_CODE: Record<string, string> = { interfaces: 'contract', data: 'data-model', tests: 'test-plan', vars: 'secrets' };
export function docsTab(p: Pick<DocPiece, 'type'>, asked?: string): string | undefined {
  if (p.type === 'module' && asked && KIND_OF_CODE[asked]) return `p-${KIND_OF_CODE[asked]}`;
  if (asked === 'env') return 'live';
  if ((p.type === 'application' && (asked === 'built' || asked === 'gov' || asked === 'rel' || asked === 'doc')) || (p.type === 'module' && (asked === 'built' || asked === 'doc'))) return undefined;
  return asked;
}

/** The container whose menu a piece keeps: its own when it has sections, or the nearest one above it that has (never a flow). */
export function ownerOf(p: DocPiece, byId: Map<string, DocPiece>): DocPiece | undefined {
  if (p.type === 'flow') return undefined;
  if (TABS_OF[p.type]) return p;
  for (let x = byId.get(p.parent ?? ''); x; x = byId.get(x.parent ?? '')) if (TABS_OF[x.type] && x.type !== 'flow') return x;
  return undefined;
}

function flowMenu(id: string, active: string, d: MenuData): ScopeMenu {
  const slug = id.replace(/^flow:/, '');
  const p = d.k?.pieces.find((x) => x.id === id), info = d.flows?.find((f) => f.id === id), abuse = p?.kind === 'abuse';
  const at = (kind: string) => href('flowdata', slug, kind);
  return {
    kind: 'scope',
    // a flow opens under «Pruebas», where «Flujos» is; an abuse case under «Seguridad», back to «Reproducir»
    ...(abuse ? { app: 'security', back: { label: tr('Reproducir'), to: href('security', 'replay') } } : { app: 'tests', back: { label: tr('Todos los flujos'), to: href('tests', 'flows') } }),
    card: { icon: abuse ? ShieldAlert : Workflow, kind: abuse ? tr('Caso de abuso') : tr('Flujo'), title: p?.title ?? slug, sub: info ? lastWord(info)[1] : undefined, state: info ? flowDot(info) : undefined },
    sections: [
      ...FLOW_TABS.map(([key, label]) => ({ key, label, to: key === 'summary' ? href('docs', id) : href('docs', id, 't', key), icon: { summary: FileText, live: Radio, doc: BookText }[key] })),
      // a flow's data are what its last run left (recorded, with the env off); the env's live data are the env's own menu
      { key: 'data', label: tr('Bases de datos'), to: at('data'), icon: Database, group: tr('Datos del último run') },
      { key: 'queues', label: tr('Colas'), to: at('queues'), icon: ArrowLeftRight, group: tr('Datos del último run') },
      { key: 'storage', label: tr('Almacenamiento'), to: at('storage'), icon: HardDrive, group: tr('Datos del último run') },
      { key: 'mail', label: tr('Correo y mensajes'), to: at('mail'), icon: Mail, group: tr('Datos del último run') },
      { key: 'vars', label: tr('Variables y secretos'), to: at('vars'), icon: KeyRound, group: tr('Datos del último run') },
    ],
    active,
  };
}

function envMenu(env: string, active: string, d: MenuData, session?: string): ScopeMenu {
  const e = d.envs?.find((x) => x.env === env);
  const open = d.runs && inProgress(d.runs).find((r) => r.kind === 'session' && r.env === env)?.id;
  const live = session ?? open;
  const [state, sub] = e ? envState(e) : [];
  return {
    kind: 'scope',
    back: { label: tr('Todos los entornos'), to: href('envs') },
    card: { icon: Container, kind: /^f-/.test(env) ? tr('Entorno de un flujo') : e?.url ? tr('Entorno por URL') : tr('Entorno'), title: env, sub, state },
    sections: [
      { key: 'state', label: tr('Estado y servicios'), to: href('envs', env), icon: Activity },
      // an app by URL keeps its data where it lives: Laru has no store, queue or mailbox of it to open
      ...(e?.url ? [] : [
        { key: 'data', label: tr('Bases de datos'), to: href('data', env), icon: Database },
        { key: 'queues', label: tr('Colas'), to: href('queues', env), icon: ArrowLeftRight },
        { key: 'storage', label: tr('Almacenamiento'), to: href('storage', env), icon: HardDrive },
        { key: 'mail', label: tr('Correo y mensajes'), to: href('mail', env), icon: Mail },
        { key: 'vars', label: tr('Variables y secretos'), to: href('vars', env), icon: KeyRound },
      ]),
      ...(live ? [{ key: 'live', label: tr('Sesión {live} en vivo', { live }), to: href('live', live), icon: Radio }] : []),
    ],
    active,
  };
}

function nodeMenu(g: Indexed, node: MapNode, asked: string | undefined, d: MenuData): ScopeMenu {
  const parts = nodeParts(g, node, d.k, d.flows);
  return {
    kind: 'scope',
    back: { label: tr('Mapa y estado'), to: href('overview') },
    card: { icon: NODE_ICON[node.type] ?? Server, kind: pieceLabel(node.type), title: node.name, sub: (KIND[node.kind ?? ''] ?? node.kind) || node.repo },
    sections: parts.tabs.map((t) => ({ key: t.key, label: t.label, icon: TAB_ICON[t.key], n: t.n, to: href('map', node.id, 't', t.key), group: t.group })),
    active: nodeTab(parts, asked),
  };
}

function docsMenu(id: string, rest: string[], d: MenuData): Menu {
  const [second, third] = rest;
  if (id.startsWith('flow:')) return flowMenu(id, second === 'edit' ? 'edit' : second === 't' ? (third === 'env' ? 'live' : third ?? 'summary') : 'summary', d);
  const k = d.k, p = k?.pieces.find((x) => x.id === id);
  if (!k || !p) return { kind: 'main', active: 'docs' };
  if (second === 'edit') return { kind: 'scope', back: { label: p.title, to: pageOf(p.id) }, card: { icon: iconOf(p), kind: 'Editando', title: p.title }, sections: [], active: '' };
  const byId = new Map(k.pieces.map((x) => [x.id, x]));
  const owner = ownerOf(p, byId);
  if (!owner) return { kind: 'main', active: 'docs' };
  const tab = docsTab(p, second === 't' ? third : undefined) ?? 'summary';
  const active = owner === p ? tab : `p-${p.type}`;
  if (owner.type === 'application' && inDocs(active)) return {
    kind: 'scope', back: { label: owner.title, to: pageOf(owner.id) }, card: { icon: DOCS_SECTION.icon, kind: tr('Sección'), title: DOCS_SECTION.label },
    sections: sectionsOf(k, byId, owner, active.startsWith('p-') ? active.slice(2) : undefined, d.fronts ?? 0).filter((s) => inDocs(s.key)), active, app: DOCS_SECTION.key,
  };
  if (owner.type === 'application') return active === 'flows' || active === 'trace' ? { kind: 'main', active: 'tests' } : { kind: 'main', active: 'docs', app: active };
  const parent = byId.get(owner.parent ?? '');
  return {
    kind: 'scope',
    app: owner.type === 'module' ? DOCS_SECTION.key : undefined,
    back: parent ? { label: parent.title, to: pageOf(parent.id) } : { label: tr('Resumen'), to: href('overview') },
    card: { icon: iconOf(owner), kind: pieceLabel(owner.type), title: owner.title },
    sections: sectionsOf(k, byId, owner, active.startsWith('p-') ? active.slice(2) : undefined, d.fronts ?? 0),
    active,
  };
}

function standardMenu(type: string, std: StandardData): Menu {
  const current = std.types.find((t) => t.type === type);
  if (!current) return { kind: 'main', active: 'standard' };
  const order = [...std.types.filter((t) => CONTAINERS.includes(t.type)), ...std.types.filter((t) => !CONTAINERS.includes(t.type))];
  return {
    kind: 'scope',
    back: { label: tr('Todas las piezas'), to: href('standard') },
    card: { icon: ScrollText, kind: tr('Cómo se documenta'), title: pieceLabel(current.type), sub: current.question },
    sections: order.map((t) => ({ key: t.type, label: pieceLabel(t.type), to: href('standard', t.type), icon: iconOf({ type: t.type }) })),
    active: current.type,
  };
}

/** The menu of an address. */
export function menuOf(route: string[], d: MenuData): Menu {
  const [screen = 'overview', ...rest] = splitStop(route)[0];
  const [a, b, c] = rest;
  for (const r of d.runs ?? []) if (r.kind === 'session') sessionEnv.set(r.id, r.env);
  if (d.session) sessionEnv.set(d.session.id, d.session.env);
  if (screen === 'docs' && a && a !== 'new') return docsMenu(a, rest.slice(1), d);
  if (screen === 'flowdata' && a) return flowMenu(`flow:${a}`, b ?? 'data', d);
  if (EXPLORERS.includes(screen) && a) return d.recording ? flowMenu(`flow:${d.recording}`, screen, d) : envMenu(a, screen, d);
  if (screen === 'envs' && a && (!d.envs || d.envs.some((e) => e.env === a))) return envMenu(a, 'state', d);
  if (screen === 'live' && a && sessionEnv.has(a)) return envMenu(sessionEnv.get(a)!, 'live', d, a);
  if (screen === 'map' && a && d.g) {
    const node = d.g.nodes.get(homeOf(d.g, a));
    if (node && NODE_ICON[node.type]) return nodeMenu(d.g, node, b === 't' ? c : undefined, d);
  }
  if (screen === 'standard' && a && d.std) return standardMenu(a, d.std);
  // the flows' and the scenarios' pages are the application's «Escenarios y flujos», each whole: that entry lights up
  // the flows, their scenarios and trying them live are «Flujos»
  // the flows, their scenarios and trying them live are «Pruebas»'
  if (screen === 'flows' || screen === 'scenarios' || (screen === 'live' && !a)) return { kind: 'main', active: 'tests' };
  return { kind: 'main', active: screen };
}

