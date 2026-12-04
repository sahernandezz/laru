/**
 * What the shell needs of the documentation without the documentation's screen: each kind of piece's icon, the tabs of the
 * classes with a sheet of their own, and the application's menu. The screen (pages/Docs.tsx) loads only when opened.
 */
import {
  Archive, BookOpen, Handshake, BookText, Bookmark, Box, Braces, CalendarRange, ClipboardCheck, Cloud, Container, Database, DatabaseBackup, FileText, GitBranch, GitFork, Globe, KeyRound,
  Layers, Library, ListChecks, Monitor, Network, Package, Puzzle, Radio, Route, Ruler, Scale, Server, Siren, Table, Tag, Waypoints, Workflow, type LucideIcon,
} from 'lucide-react';
import { createElement, forwardRef } from 'react';
import type { DocPiece, KnowledgeData } from '../api.ts';
import { piecesLabel, STAGE } from './es.ts';
import { href } from './route.ts';
import type { Section } from './menu.ts';
import { typeColor } from './typeColor.ts';
import { tr } from './i18n.ts';

export const TYPE_ICON: Record<string, LucideIcon> = {
  application: Box, module: Layers, process: Workflow, project: GitBranch, service: Server, datastore: Database, external: Globe,
  agreement: Handshake, plan: CalendarRange, specification: ClipboardCheck, decision: Scale, contract: Braces, 'data-model': Table, convention: Ruler, guide: BookOpen, 'test-plan': ListChecks, flow: Route, scenario: DatabaseBackup, artifact: Archive, architecture: Network, versioning: Tag, stack: Package, infrastructure: Cloud, secrets: KeyRound, postmortem: Siren, glossary: BookText,
};
const SECTION_ICON: Record<string, LucideIcon> = {
  summary: FileText, arch: Network, built: Layers, modules: Layers, processes: Workflow, fronts: Monitor, flows: Route, trace: Waypoints, envs: Container, gov: Scale,doc: BookText, rel: GitFork,
  live: Radio, env: Database, scope: ListChecks, interfaces: Braces, data: Database, tests: ListChecks, vars: KeyRound, code: GitBranch,
};
const KIND_ICON: Record<string, LucideIcon> = { area: Layers, feature: Puzzle, story: Bookmark, subprocess: GitFork };
const tinted = new Map<LucideIcon, Map<string, LucideIcon>>();
/** The icon of a piece in the colour of its kind. One component per icon and colour, so the tree does not remount it on every render. */
export const iconOf = (p: { type: string; kind?: string }): LucideIcon => {
  const Base = KIND_ICON[p.kind ?? ''] ?? TYPE_ICON[p.type] ?? FileText, color = typeColor(p.type);
  let byColor = tinted.get(Base);
  if (!byColor) tinted.set(Base, (byColor = new Map()));
  let T = byColor.get(color);
  if (!T) byColor.set(color, (T = forwardRef<SVGSVGElement, Parameters<LucideIcon>[0]>((props, ref) => createElement(Base, { ref, color, ...props })) as unknown as LucideIcon));
  return T;
};
export const CONTAINERS = ['application', 'module', 'process', 'project', 'service', 'datastore', 'external'];

/** A container's own flows: the ones below it, and the ones that say they walk it (`realizes`); the abuse cases live in «Seguridad», apart. */
export function ownFlows(k: KnowledgeData, id: string): string[] {
  const out: string[] = [];
  const walk = (x: string) => { for (const c of k.pieces) if (c.parent === x) { if (c.type === 'flow') { if (c.kind !== 'abuse') out.push(c.id); } else if (CONTAINERS.includes(c.type)) walk(c.id); } };
  walk(id);
  for (const c of k.pieces) if (c.type === 'flow' && ([] as string[]).concat(c.meta?.realizes ?? []).includes(id) && !out.includes(c.id)) out.push(c.id);
  return out;
}

/** A flow's own sections: its sheet's tabs (its data's sections are the menu's, lib/menu.ts). */
export const FLOW_TABS: Array<[string, string]> = [['summary', tr('Resumen')], ['live', tr('Probar en vivo')], ['doc', tr('Documento')]];

/** The tabs of the classes that have their own sheet (as the approved mock has them): key and label. ⌘K reaches each one. */
export const TABS_OF: Record<string, Array<[string, string]>> = {
  application: [['summary', tr('Resumen')], ['arch', tr('Diagramas')], ['modules', tr('Módulos')], ['processes', tr('Procesos')], ['fronts', tr('Clientes')], ['flows', tr('Flujos')], ['trace', tr('Trazabilidad')], ['envs', tr('Entornos')]],
  flow: FLOW_TABS,
  module: [['summary', tr('Resumen')], ['flows', tr('Escenarios y flujos')], ['code', tr('Código')]],
};

/**
 * What the code says about a module lives with the piece that says it in writing: the endpoints in the contracts, the tables
 * and dependencies in the data models, the tests in the test plans, the variables in the secrets.
 */
export const CODE_OF: Record<string, string> = { contract: 'interfaces', 'data-model': 'data', 'test-plan': 'tests', secrets: 'vars' };
/** What a piece does not list among its pieces: these have their own place (the tree, the map, the scenarios and flows tab). */
const NOT_HERE = ['module', 'process', 'project', 'service', 'datastore', 'external', 'flow', 'scenario'];
/** What the application's «Documentación» has a section of its own for: its «Módulos» and «Procesos». */
const OWN_SECTION = ['application', 'module', 'process'];
/** Whether a piece of this kind is created from a list of the owner's: one that lives in it, and not on the map or among the flows. */
export const addsHere = (k: KnowledgeData, owner: Pick<DocPiece, 'type'>, type: string) => ((k.shapes[type as keyof typeof k.shapes]?.livesIn ?? []) as string[]).includes(owner.type) && !NOT_HERE.includes(type);

/** The kinds of piece that may live in a container, with how many there are under it. */
/** A kind with nothing in it is not listed (the «Añadir» menu still creates one); the one open stays, so its page does not vanish under the person. */
export function kindsOf(k: KnowledgeData, byId: Map<string, DocPiece>, owner: DocPiece, keep?: string) {
  if (owner.type !== 'application' && owner.type !== 'module') return [];
  const under = (x: DocPiece): boolean => { for (let c = byId.get(x.parent ?? ''); c; c = byId.get(c.parent ?? '')) if (c.id === owner.id) return true; return false; };
  // the application's is the whole documentation, every kind written anywhere in it (each piece opens where its page is: a
  // store on the map, a project in «Proyectos», a flow in «Pruebas»); a module's, the kinds that live in it
  const listed = (s: { type: string; livesIn: readonly string[] }) => (owner.type === 'application' ? !OWN_SECTION.includes(s.type) : (s.livesIn as string[]).includes(owner.type) && !NOT_HERE.includes(s.type));
  return Object.values(k.shapes).filter(listed).map((s) => ({ type: s.type as string, stage: s.stage as string, n: k.pieces.filter((x) => x.type === s.type && under(x)).length })).filter((x) => x.n > 0 || keep === x.type || (owner.type === 'application' && (x.type === 'secrets' || x.type === 'agreement')) || (owner.type === 'module' && Boolean(owner.anchors?.length) && x.type in CODE_OF));
}


const STAGES = Object.keys(STAGE);
/** The menu's groups, by what the person comes to do rather than by how Laru is built: see it, try it, build it, run it. */
export const SEE = tr('Ver@@menú'), TRY = tr('Probar'), BUILD = tr('Construir'), RUN = tr('Operar');
/** The group of each of the application's own sections. */
const TAB_GROUP: Record<string, string> = { summary: SEE, arch: SEE, trace: SEE, flows: TRY, modules: BUILD, processes: BUILD, fronts: BUILD, envs: RUN };
/** The group a container's own section goes in: the application's by what it is for, any other's under «Ver». */
export const tabGroup = (key: string) => TAB_GROUP[key] ?? (key === 'code' ? BUILD : SEE);
/** The kinds of piece that keep the application running, shipped and recovered; every other one is written while building it. */
const OPERATED = ['guide', 'versioning', 'artifact', 'stack', 'infrastructure', 'secrets', 'postmortem'];
export const groupOf = (type: string) => (OPERATED.includes(type) ? RUN : BUILD);

/**
 * A container's sections: its own tabs (the application's each in its group), then a section per kind of piece it holds,
 * under «Construir» or «Operar», in the order of the stage each answers to.
 */
export function sectionsOf(k: KnowledgeData, byId: Map<string, DocPiece>, owner: DocPiece, keep?: string, fronts = 0): Section[] {
  const counts: Record<string, number | undefined> = { modules: k.pieces.filter((x) => x.parent === owner.id && x.type === 'module').length, processes: k.pieces.filter((x) => x.parent === owner.id && x.type === 'process').length, flows: ownFlows(k, owner.id).length, code: owner.anchors?.length };
  return [
    // a tab with nothing in it that the application may lack is not shown: clients nobody recognised, processes nobody wrote
    ...TABS_OF[owner.type].filter(([key]) => (key !== 'fronts' || fronts) && (key !== 'processes' || counts.processes)).map(([key, label]) => ({ key, label, n: key === 'fronts' ? fronts : counts[key], icon: SECTION_ICON[key], to: key === 'summary' ? href('docs', owner.id) : href('docs', owner.id, 't', key), group: tabGroup(key) })),
    ...kindsOf(k, byId, owner, keep).sort((a, b) => Number(groupOf(a.type) === RUN) - Number(groupOf(b.type) === RUN) || STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage))
      .map((x) => ({ key: `p-${x.type}`, label: piecesLabel(x.type), n: x.n || undefined, icon: iconOf({ type: x.type }), to: href('docs', owner.id, 't', `p-${x.type}`), group: groupOf(x.type) })),
  ];
}

/** The application's written pieces as one section of the menu, with a menu of its own: one per kind. */
export const DOCS_SECTION = { key: 'pieces', label: tr('Documentación'), icon: Library };
/** What «Documentación» holds of the application: its diagrams, modules, processes and clients, and every kind of its pieces. */
export const inDocs = (key: string) => key === 'arch' || key === 'modules' || key === 'processes' || key === 'fronts' || key.startsWith('p-');

/**
 * The application's own menu: what is written about it (summary, diagrams, modules, flows and every kind of living piece),
 * each section in the main menu's group of what it is for, among the system's. «Entornos» is the main menu's own.
 */
export function appMenuOf(k: KnowledgeData, fronts = 0): { sections: Section[] } | undefined {
  const app = k.pieces.find((x) => x.type === 'application');
  if (!app) return undefined;
  // «Flujos» and its «Trazabilidad» are a part of «Pruebas», not an entry of their own
  const all = sectionsOf(k, new Map(k.pieces.map((x) => [x.id, x])), app, undefined, fronts).filter((x) => x.key !== 'envs' && x.key !== 'trace' && x.key !== 'flows');
  // its modules, clients and pieces (ADRs, conventions, guides…) are one entry, «Documentación», first of «Ver» (right
  // under «Aplicación»), a section with its own menu of them
  const docs = all.filter((x) => inDocs(x.key)), n = docs.reduce((s, x) => s + (x.n ?? 0), 0);
  return { sections: [...(docs.length ? [{ ...DOCS_SECTION, to: (docs.find((x) => x.n) ?? docs[0]).to, n: n || undefined, group: SEE }] : []), ...all.filter((x) => !inDocs(x.key))] };
}
