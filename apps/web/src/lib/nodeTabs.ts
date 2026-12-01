/**
 * A service's, store's or external's sections, read from the map: its sheet shows them as tabs and the side menu as its
 * sections, from this one function, so the two always agree and the menu needs no sheet open to know them.
 */
import type { Fact, FlowInfo, Indexed, KnowledgeData, MapNode } from '../api.ts';
import { eventsOf } from './contracts.ts';
import { tr } from './i18n.ts';

export type NodeTab = 'contracts' | 'contract' | 'content' | 'links' | 'data' | 'vars' | 'flags' | 'libs' | 'tests' | 'flows' | 'docs';

/** The flows whose last run touched this node. */
export const through = (flows: FlowInfo[], id: string) => flows.filter((f) => f.last?.nodes.includes(id));

/** The piece at the other end of a link of `node`: the service of an endpoint, else the node itself. */
export function linkEnd(g: Indexed, node: MapNode, f: Fact): string {
  const self = (id: string) => id === node.id || g.nodes.get(id)?.service === node.id;
  const id = self(f.s) ? f.o : f.s, n = g.nodes.get(id);
  return n?.type === 'endpoint' && n.service ? n.service : id;
}

export function nodeParts(g: Indexed, node: MapNode, k?: KnowledgeData, flows?: FlowInfo[]) {
  const svc = node.type === 'service';
  const out = g.out(node.id), inn = g.in(node.id);
  const endpoints = out.filter((f) => f.p === 'exposes').map((f) => ({ f, ep: g.nodes.get(f.o)! })).filter(({ ep }) => ep);
  const callersOf = (id: string) => g.in(id).filter((f) => f.p === 'calls' || f.p === 'forwards-to');
  const links = svc ? [
    ...inn.filter((f) => f.p === 'calls'),
    ...endpoints.flatMap(({ ep }) => callersOf(ep.id).filter((f) => f.p === 'calls')),
    ...out.filter((f) => f.p === 'calls' || f.p === 'uses'),
  ] : [...inn.filter((f) => f.p !== 'contains'), ...out.filter((f) => f.p !== 'contains')];
  const tables = new Set(out.filter((f) => ['maps-table', 'defines-table', 'reads', 'writes'].includes(f.p)).map((f) => f.o));
  const events = new Set([...out.filter((f) => f.p === 'publishes' || f.p === 'consumes').map((f) => `${f.p} ${f.o}`), ...(k ? eventsOf(k.pieces).filter((e) => e.service === node.id).map((e) => `${e.direction} topic:${e.topic}`) : [])]);
  const vars = out.filter((f) => f.p === 'reads-var' || f.p === 'declares-var');
  const flags = out.filter((f) => f.p === 'reads-flag');
  const libs = out.filter((f) => f.p === 'depends-on');
  const held = out.filter((f) => f.p === 'contains').map((f) => g.nodes.get(f.o)!).filter(Boolean);
  const tests = (node.attrs?.tests ?? {}) as Record<string, number>;
  const mine = flows ? through(flows, node.id) : [];
  // a service's, by what one comes to know: what it does, how it is tested, what it depends on (the menu's groups)
  const does = svc ? tr('Qué hace') : undefined, tested = svc ? tr('Cómo se prueba') : undefined, needs = tr('De qué depende');
  const tabs: Array<{ key: NodeTab; label: string; n?: number; group?: string }> = [
    // what it is for, first: the documentation leads, the code follows
    { key: 'docs', label: tr('Documentación') },
    // what it exposes and what it publishes or consumes, contract by contract
    ...(svc ? [{ key: 'contracts' as const, label: tr('Contratos'), n: endpoints.length + events.size, group: does }] : []),
    ...(node.type === 'external' ? [{ key: 'contract' as const, label: tr('Contrato') }] : []),
    ...(node.type === 'datastore' ? [{ key: 'content' as const, label: tr('Contenido'), n: held.length }] : []),
    // what each panel lists: the pieces it talks to, the variables by name (not every place that reads one)
    { key: 'links', label: tr('Conexiones'), n: new Set(links.map((f) => linkEnd(g, node, f))).size, group: does },
    ...(svc ? [
      { key: 'data' as const, label: tr('Datos'), n: tables.size, group: does },
      { key: 'tests' as const, label: tr('Pruebas'), n: Object.values(tests).reduce((a, b) => a + b, 0), group: tested },
    ] : []),
    { key: 'flows', label: tr('Flujos'), n: flows ? mine.length : undefined, group: tested },
    ...(svc ? [
      { key: 'vars' as const, label: tr('Variables'), n: new Set(vars.map((f) => f.o)).size, group: needs },
      ...(flags.length ? [{ key: 'flags' as const, label: tr('Feature flags'), n: new Set(flags.map((f) => f.o)).size, group: needs }] : []),
      { key: 'libs' as const, label: tr('Librerías'), n: libs.length, group: needs },
    ] : []),
  ];
  const first: NodeTab = 'docs';
  return { svc, out, inn, endpoints, links, tables, events, vars, flags, libs, held, tests, mine, tabs, first };
}

/** The tab an address asks for, or the node's first. */
export const nodeTab = (parts: ReturnType<typeof nodeParts>, asked?: string): NodeTab => (parts.tabs.some((t) => t.key === asked) ? asked as NodeTab : parts.first);
