/** What the editor of diagrams does to a model, apart from the canvas: each change gives a new one, in the words of its class. */
import { addEdge, addNode, DIAGRAM_STANDARDS, FAMILY, fitToSkin, inSpanish, isGroupShape, paletteFor, SKINS, type DiagramKind, type DiagramModel, type DiagramNode, type PaletteItem } from '@laru/diagrams';
import { tr } from './i18n.ts';

const NAMES = (): Record<string, string> => ({
  Person: tr('Persona'), Person_Ext: tr('Persona externa'), System: tr('Sistema'), System_Ext: tr('Sistema externo'), SystemDb: tr('Sistema de datos'), SystemDb_Ext: tr('Datos externos'), SystemQueue: tr('Sistema de colas'), SystemQueue_Ext: tr('Cola externa'),
  Container: tr('Contenedor'), ContainerDb: tr('Base de datos'), ContainerQueue: tr('Cola o tópico'), Container_Ext: tr('Contenedor externo'), ContainerDb_Ext: tr('Base de datos externa'), ContainerQueue_Ext: tr('Cola externa'), Component: tr('Componente'), ComponentDb: tr('Componente de datos'), ComponentQueue: tr('Componente de cola'), Component_Ext: tr('Componente externo'), ComponentDb_Ext: tr('Datos externos'),
  Container_Boundary: tr('Límite de contenedor'), System_Boundary: tr('Límite del sistema'), Enterprise_Boundary: tr('Límite de la empresa'), group: tr('Recuadro'), icon: tr('Servicio con icono'), state: tr('Estado'), terminal: tr('Inicio o fin'), entity: tr('Entidad'),
});
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The pieces a class offers, named. A start or an end is written `[*]` and named by where it is. */
export function piecesOf(kind: DiagramKind): PaletteItem[] {
  const std = inSpanish(DIAGRAM_STANDARDS[kind]), names = NAMES(), all = paletteFor(std);
  const out = all.map((p) => ({ ...p, label: names[p.shape] ?? (cap(p.label).slice(0, 34) || tr('Paso')) }));
  return FAMILY[kind] === 'c4' || FAMILY[kind] === 'er' || FAMILY[kind] === 'state' || out.some((p) => p.group) ? out : [...out, { shape: 'group', label: names.group, hint: '', fields: ['name'], group: true }];
}

const fitting = (m: DiagramModel): DiagramModel => { const n = structuredClone(m); fitToSkin(n, SKINS[n.kind]); return n; };
/** Adds a piece with a name of its own; gives back the model and the piece's id. */
export function add(m: DiagramModel, item: PaletteItem, parent?: string): { model: DiagramModel; id: string } {
  const same = m.nodes.filter((n) => n.name.startsWith(item.label)).length, model = fitting(addNode(m, item, same ? `${item.label} ${same + 1}` : item.label, item.shape === 'terminal' ? undefined : parent));
  return { model, id: model.nodes.at(-1)!.id };
}
export const connect = (m: DiagramModel, from: string, to: string): DiagramModel => addEdge(m, from, to);
export const change = (m: DiagramModel, id: string, patch: Partial<DiagramNode>): DiagramModel => ({ ...m, nodes: m.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
export const changeEdge = (m: DiagramModel, id: string, patch: Partial<DiagramModel['edges'][number]>): DiagramModel => ({ ...m, edges: m.edges.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
/** Puts a piece in a frame (or out of all): never in itself nor in what it holds. */
export function moveInto(m: DiagramModel, id: string, parent: string | undefined): DiagramModel {
  for (let p = parent, k = 0; p && k < 30; k++) { if (p === id) return m; p = m.nodes.find((n) => n.id === p)?.parent; }
  return m.nodes.find((n) => n.id === id)?.parent === parent ? m : change(m, id, { parent });
}
/** The frames a piece can go in. */
export const framesFor = (m: DiagramModel, id: string): DiagramNode[] => m.nodes.filter((n) => isGroupShape(n.shape) && n.id !== id && moveInto(m, id, n.id) !== m || m.nodes.find((x) => x.id === id)?.parent === n.id);
