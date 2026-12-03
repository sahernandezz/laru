/**
 * What a diagram says: its pieces, the frames that hold them and the links between them, and the round trip to the
 * Mermaid its class is written in. It has no positions: the engine places it each time (`engine/`). The rules that a
 * written text must keep are in `standards.ts`.
 */
import type { DiagramKind, DiagramSkin, SkinRole, StandardFacts as DiagramStandard } from './kinds.ts';

export type { DiagramKind } from './kinds.ts';
import { SKINS } from './kinds.ts';
export { DIAGRAM_KINDS } from './kinds.ts';

/* ---------------------------------------------------------------------------------- */
/* Families: what can be built by dragging boxes and what cannot                        */
/* ---------------------------------------------------------------------------------- */

/** How each class is drawn and read back. `text` = text editing only. */
export type DiagramFamily = 'c4' | 'flow' | 'state' | 'er' | 'text';

export const FAMILY: Record<DiagramKind, DiagramFamily> = {
  'domain-map': 'flow', 'value-stream': 'flow',
  'process-landscape': 'flow', process: 'flow',
  sequence: 'text', // the order of the messages is not a position on a canvas
  state: 'state',
  'data-landscape': 'flow', 'data-model': 'er', 'data-flow': 'flow', 'data-lineage': 'flow',
  'application-landscape': 'flow',
  'c4-landscape': 'c4', 'c4-context': 'c4', 'c4-container': 'c4', 'c4-component': 'c4',
  'c4-code': 'text', // classDiagram
  integration: 'flow', dependency: 'flow', packages: 'flow',
  roadmap: 'text', // gantt: its dates place it
  lifecycle: 'flow', versioning: 'text', // gitGraph: a history of commits, not a graph
  capabilities: 'flow',
  // quadrantChart: points on two axes
  'stack-map': 'flow',
  deployment: 'flow', 'environment-map': 'flow', network: 'flow',
};

/** The dialect of each class, duplicated from the core so we can generate without asking. */
export const DIALECT_OF: Record<DiagramKind, string> = {
  'domain-map': 'flowchart', 'value-stream': 'flowchart',
  'process-landscape': 'flowchart', process: 'flowchart', sequence: 'sequenceDiagram', state: 'stateDiagram-v2',
  'data-landscape': 'flowchart', 'data-model': 'erDiagram', 'data-flow': 'flowchart', 'data-lineage': 'flowchart',
  'application-landscape': 'flowchart',
  'c4-landscape': 'C4Context', 'c4-context': 'C4Context', 'c4-container': 'C4Container', 'c4-component': 'C4Component', 'c4-code': 'classDiagram',
  integration: 'flowchart', dependency: 'flowchart', packages: 'flowchart',
  roadmap: 'gantt', lifecycle: 'flowchart', versioning: 'gitGraph', capabilities: 'flowchart',
  'stack-map': 'flowchart',
  deployment: 'flowchart', 'environment-map': 'flowchart', network: 'flowchart',
};

/**
 * Dialects that accept `title` as a keyword. In the rest it goes in the frontmatter
 * `--- title: … ---`, which is how Mermaid titles a `flowchart`: written as a keyword it
 * does not compile. The standard accepts both forms.
 */
const TITLE_KEYWORD = new Set(['C4Context', 'C4Container', 'C4Component', 'sequenceDiagram', 'erDiagram', 'stateDiagram-v2']);

/* ---------------------------------------------------------------------------------- */
/* The model                                                                            */
/* ---------------------------------------------------------------------------------- */

/** An editable field of a piece. */
export type NodeField = 'name' | 'technology' | 'description' | 'attributes' | 'icon';

export interface DiagramNode {
  id: string;
  /** The shape from the standard: `Container`, `ContainerDb`, `rect`, `diamond`, `entity`… */
  shape: string;
  name: string;
  technology?: string;
  description?: string;
  /** Fields of a data-model entity: `uuid id PK`. */
  attributes?: string[];
  /** Iconify name of an icon node (`logos:kubernetes`). */
  icon?: string;
  /** The one the reader was pointed at, drawn heavier so the eye finds it. */
  emphasis?: boolean;
  /** The frame this piece belongs to. */
  parent?: string;
  /**
   * The document this piece is, when it is one. A drawing whose boxes are documents is the
   * difference between a picture of the system and a way into it, and an id is exact where
   * matching a box by its name is a guess.
   */
  ref?: string;
  /** What else is known of it, for whoever asks: its name and its value. */
  facts?: Array<[string, string]>;
  /** A small mark at its corner: a state, how many. */
  badge?: { text: string; tone: 'ok' | 'warn' | 'err' | 'idle' };
}

export interface DiagramEdge {
  id: string;
  from: string; to: string;
  label?: string;
  technology?: string;
  /** Entity-relationship cardinalities (`||`, `}o`, `o{`…). */
  fromCard?: string; toCard?: string;
  /** Drawn broken: it may happen, or not yet. */
  dashed?: boolean;
}

export type Direction = 'TD' | 'TB' | 'LR' | 'RL' | 'BT';

export interface DiagramModel {
  kind: DiagramKind;
  title: string;
  direction: Direction;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  /** The `UpdateLayoutConfig(…)` the diagram came with, so rewriting it does not lose it. */
  layoutHint?: string;
  /** The `UpdateRelStyle(…)`/`UpdateElementStyle(…)`: they place labels, they do not restyle. */
  styleHints?: string[];
}

export const isGroupShape = (shape: string) => shape === 'group' || shape.endsWith('_Boundary');

/** The pieces a frame holds. */
export const childrenOf = (model: DiagramModel, group: DiagramNode): DiagramNode[] => model.nodes.filter((n) => n.parent === group.id && n.id !== group.id);

const isGroup = (n: DiagramNode) => isGroupShape(n.shape);

/* ---------------------------------------------------------------------------------- */
/* The shapes of each family                                                            */
/* ---------------------------------------------------------------------------------- */

export interface ShapeSpec { shape: string; family: DiagramFamily; fields: NodeField[]; group?: boolean }

const C4_SHAPES: Record<string, NodeField[]> = {
  Person: ['name', 'description'],
  Person_Ext: ['name', 'description'],
  System: ['name', 'description'],
  System_Ext: ['name', 'description'],
  SystemDb: ['name', 'description'],
  SystemQueue: ['name', 'description'],
  SystemDb_Ext: ['name', 'description'],
  SystemQueue_Ext: ['name', 'description'],
  Container: ['name', 'technology', 'description'],
  ContainerDb: ['name', 'technology', 'description'],
  ContainerQueue: ['name', 'technology', 'description'],
  Container_Ext: ['name', 'technology', 'description'],
  ContainerDb_Ext: ['name', 'technology', 'description'],
  ContainerQueue_Ext: ['name', 'technology', 'description'],
  Component: ['name', 'technology', 'description'],
  ComponentDb: ['name', 'technology', 'description'],
  ComponentQueue: ['name', 'technology', 'description'],
  Component_Ext: ['name', 'technology', 'description'],
  ComponentDb_Ext: ['name', 'technology', 'description'],
  Container_Boundary: ['name'],
  System_Boundary: ['name'],
  Enterprise_Boundary: ['name'],
};
/** How many arguments each C4 shape takes when written out. */
const c4Arity = (shape: string) => (isGroupShape(shape) ? 2 : (C4_SHAPES[shape] ?? []).includes('technology') ? 4 : 3);

const FLOW_SHAPES: Record<string, NodeField[]> = {
  rect: ['name'], stadium: ['name'], diamond: ['name'], cylinder: ['name'],
  round: ['name'], hexagon: ['name'], icon: ['name', 'icon'], group: ['name'],
};
/** How each `flowchart` shape is written. */
const FLOW_SYNTAX: Record<string, [string, string]> = {
  rect: ['["', '"]'], stadium: ['(["', '"])'], diamond: ['{"', '"}'], cylinder: ['[("', '")]'],
  round: ['("', '")'], hexagon: ['{{"', '"}}'],
};

export function shapeSpec(shape: string, family: DiagramFamily): ShapeSpec {
  if (family === 'c4') return { shape, family, fields: C4_SHAPES[shape] ?? ['name'], group: isGroupShape(shape) };
  if (family === 'flow') return { shape, family, fields: FLOW_SHAPES[shape] ?? ['name'], group: shape === 'group' };
  if (family === 'state') return { shape, family, fields: shape === 'terminal' ? [] : ['name', 'description'] };
  return { shape, family, fields: ['name', 'attributes'] };
}

/* ---------------------------------------------------------------------------------- */
/* The palette: it comes from the legend and the template of the standard               */
/* ---------------------------------------------------------------------------------- */

export interface PaletteItem { shape: string; label: string; hint: string; fields: NodeField[]; group: boolean }

/** "A decision: two paths come out of it" → "Decision". The short name of the piece. */
export function labelFromMeans(means: string): string {
  const first = means.split(/[:.]/)[0].trim();
  const withoutArticle = first.replace(/^(A|An|The|Each|Every|Un|Una|Unos|Unas|El|La|Los|Las|Cada)\s+/i, '');
  return withoutArticle ? withoutArticle.charAt(0).toUpperCase() + withoutArticle.slice(1) : first;
}

/** The `flowchart` shape a legend entry describes, recognised by its syntax. */
function flowShapeOfLegend(raw: string): string | undefined {
  const s = raw.replace(/`/g, '').trim();
  if (/^subgraph/.test(s)) return 'group';
  if (/@\{\s*icon/.test(s)) return 'icon';
  if (/^\[\(.*\)\]$/.test(s)) return 'cylinder';
  if (/^\(\[.*\]\)$/.test(s)) return 'stadium';
  if (/^\{\{.*\}\}$/.test(s)) return 'hexagon';
  if (/^\{.*\}$/.test(s)) return 'diamond';
  if (/^\[.*\]$/.test(s)) return 'rect';
  if (/^\(.*\)$/.test(s)) return 'round';
  return undefined;
}

/**
 * The pieces a diagram class offers. They are read from its legend — the legend is what
 * says what each shape means — and completed with the shapes its template uses, because
 * the template is the canonical example (level 2 draws people even though its legend
 * never names them). None of this is invented here.
 */
export function paletteFor(std: DiagramStandard, others?: Record<DiagramKind, DiagramStandard>): PaletteItem[] {
  const family = FAMILY[std.kind];
  if (family === 'text') return [];
  const out: PaletteItem[] = [];
  const push = (shape: string, hint: string, label?: string) => {
    if (out.some((p) => p.shape === shape)) return;
    const spec = shapeSpec(shape, family);
    out.push({ shape, label: label ?? labelFromMeans(hint || shape), hint, fields: spec.fields, group: !!spec.group });
  };

  if (family === 'c4') {
    for (const l of std.legend) {
      const shape = clean(l.shape);
      if (shape in C4_SHAPES) push(shape, l.means, shape);
    }
    // The template is the canonical example: level 2 draws people its legend never names.
    for (const m of std.template.matchAll(/^\s*(\w+)\s*\(/gm)) {
      const shape = m[1];
      if (shape in C4_SHAPES) push(shape, meansOf(shape, std, others), shape);
    }
    return out;
  }
  if (family === 'flow') {
    for (const l of std.legend) {
      const shape = flowShapeOfLegend(l.shape);
      if (shape) push(shape, l.means);
    }
    for (const shape of flowShapesInTemplate(std.template)) push(shape, meansOfFlowShape(shape, std, others));
    // The box is the base shape of a flowchart: when this class does not name it, its
    // meaning is borrowed from the class that does (the process standard).
    push('rect', meansOfFlowShape('rect', std, others));
    return out;
  }
  if (family === 'state') {
    const transition = std.legend.find((l) => clean(l.shape) === '-->');
    push('state', transition ? 'A state in the life cycle.' : 'A state.');
    const terminal = std.legend.find((l) => l.shape.includes('[*]'));
    push('terminal', terminal?.means ?? 'Start and end state.', '[*]');
    return out;
  }
  const keys = std.legend.find((l) => /PK/.test(l.shape));
  push('entity', keys?.means ?? 'An entity with its fields and its keys.', 'Entity');
  return out;
}

const clean = (shape: string) => shape.replace(/`/g, '').trim();

/** What a class says a shape means; when it does not name it, what another class says. */
function meansOf(shape: string, std: DiagramStandard, others?: Record<DiagramKind, DiagramStandard>): string {
  const lookup = (s: DiagramStandard) => s.legend.find((l) => clean(l.shape) === shape)?.means;
  return lookup(std) ?? Object.values(others ?? {}).map(lookup).find(Boolean) ?? '';
}

/** The same, but matching on the syntax the legend uses to write each flowchart shape. */
function meansOfFlowShape(shape: string, std: DiagramStandard, others?: Record<DiagramKind, DiagramStandard>): string {
  const lookup = (s: DiagramStandard) => s.legend.find((l) => flowShapeOfLegend(l.shape) === shape)?.means;
  return lookup(std) ?? Object.values(others ?? {}).map(lookup).find(Boolean) ?? shape;
}

/** The `flowchart` shapes present in a piece of code, in order of appearance. */
function flowShapesInTemplate(code: string): string[] {
  const out: string[] = [];
  const add = (s: string) => { if (!out.includes(s)) out.push(s); };
  for (const line of code.split('\n')) {
    if (/^\s*subgraph\b/.test(line)) add('group');
    if (/@\{\s*icon/.test(line)) add('icon');
    if (/\(\[[^\]]*\]\)/.test(line)) add('stadium');
    if (/\[\([^)]*\)\]/.test(line)) add('cylinder');
    if (/\{\{[^}]*\}\}/.test(line)) add('hexagon');
    else if (/\w\{[^}]*\}/.test(line) && !/@\{/.test(line)) add('diamond');
    if (/\w\[[^[(]/.test(line)) add('rect');
  }
  return out;
}

/* ---------------------------------------------------------------------------------- */
/* Creating and changing                                                                */
/* ---------------------------------------------------------------------------------- */

const ASCII = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
/** A Mermaid-safe identifier built from a name. */
export function slug(name: string, fallback = 'n'): string {
  const s = ASCII(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return /^[a-z]/.test(s) ? s.slice(0, 28) : `${fallback}${s ? `_${s.slice(0, 24)}` : ''}`;
}
export function uniqueId(model: DiagramModel, base: string): string {
  const used = new Set(model.nodes.map((n) => n.id));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}${i}`)) return `${base}${i}`;
}

export function emptyModel(kind: DiagramKind, title = ''): DiagramModel {
  return { kind, title, direction: kind === 'packages' || kind === 'deployment' || kind === 'capabilities' ? 'TB' : 'TD', nodes: [], edges: [] };
}

/** Adds a palette piece, inside a frame when it is given one. */
export function addNode(model: DiagramModel, item: PaletteItem, name: string, parent?: string): DiagramModel {
  const id = uniqueId(model, slug(name || item.label));
  const node: DiagramNode = { id, shape: item.shape, name, ...(parent ? { parent } : {}) };
  if (item.shape === 'entity') node.attributes = ['uuid id PK'];
  if (item.shape === 'icon') node.icon = 'logos:kubernetes';
  return { ...model, nodes: [...model.nodes, node] };
}

export function addEdge(model: DiagramModel, from: string, to: string): DiagramModel {
  if (from === to) return model;
  if (model.edges.some((e) => e.from === from && e.to === to)) return model;
  const edge: DiagramEdge = { id: `e${model.edges.length + 1}_${from}_${to}`, from, to, label: '' };
  if (FAMILY[model.kind] === 'er') { edge.fromCard = '||'; edge.toCard = 'o{'; edge.label = 'tiene'; }
  return { ...model, edges: [...model.edges, edge] };
}

/** Without a piece and its links; what a removed frame held stays, in the frame that held it. */
export function removeNode(model: DiagramModel, id: string): DiagramModel {
  const up = model.nodes.find((n) => n.id === id)?.parent;
  return { ...model, nodes: model.nodes.filter((n) => n.id !== id).map((n) => (n.parent === id ? { ...n, parent: up } : n)), edges: model.edges.filter((e) => e.from !== id && e.to !== id) };
}

/* ---------------------------------------------------------------------------------- */
/* From the model to Mermaid                                                            */
/* ---------------------------------------------------------------------------------- */

const q = (s: string | undefined) => (s ?? '').replace(/"/g, '\'').replace(/\r?\n/g, ' ').trim();
const plain = (s: string | undefined) => q(s).replace(/[|{}[\]]/g, ' ').replace(/\s+/g, ' ').trim();

/** The Mermaid code of the model, in the dialect its class's standard demands. */
export function toMermaid(model: DiagramModel): string {
  switch (FAMILY[model.kind]) {
    case 'c4': return toC4(model);
    case 'flow': return toFlow(model);
    case 'state': return toState(model);
    case 'er': return toEr(model);
    default: return '';
  }
}

/** The title, as a keyword or as frontmatter depending on what the dialect accepts. */
function titleLines(model: DiagramModel): { head: string[]; inner: string[] } {
  const t = q(model.title);
  if (!t) return { head: [], inner: [] };
  if (TITLE_KEYWORD.has(DIALECT_OF[model.kind])) return { head: [], inner: [`    title ${t}`] };
  return { head: ['---', `title: ${t}`, '---'], inner: [] };
}

function c4Args(n: DiagramNode): string {
  const parts = [n.id, `"${q(n.name)}"`];
  if (c4Arity(n.shape) === 4) parts.push(`"${q(n.technology)}"`);
  if (!isGroupShape(n.shape)) parts.push(`"${q(n.description)}"`);
  return parts.join(', ');
}

function toC4(model: DiagramModel): string {
  const { head, inner } = titleLines(model);
  const L = [...head, DIALECT_OF[model.kind], ...inner];
  const groups = new Set(model.nodes.filter(isGroup).map((n) => n.id));
  const write = (n: DiagramNode, pad: string) => {
    if (!isGroup(n)) { L.push(`${pad}${n.shape}(${c4Args(n)})`); return; }
    L.push(`${pad}${n.shape}(${c4Args(n)}) {`);
    for (const c of childrenOf(model, n)) write(c, `${pad}    `);
    L.push(`${pad}}`);
  };
  for (const n of [...model.nodes.filter(isGroup), ...model.nodes.filter((x) => !isGroup(x))]) if (!n.parent || !groups.has(n.parent)) write(n, '    ');
  for (const e of model.edges) {
    const tech = q(e.technology);
    L.push(`    Rel(${e.from}, ${e.to}, "${q(e.label)}"${tech ? `, "${tech}"` : ''})`);
  }
  // Past four top-level boxes the labels overlap: the standard asks to spread the rows.
  for (const h of model.styleHints ?? []) L.push(`    ${h}`);
  const boxes = model.nodes.filter((n) => /^(System|Person)/.test(n.shape) && !isGroupShape(n.shape)).length;
  if (model.layoutHint) L.push(`    ${model.layoutHint}`);
  else if (boxes > 4) L.push('    UpdateLayoutConfig($c4ShapeInRow="3")');
  return L.join('\n');
}

function flowNodeDef(n: DiagramNode): string {
  if (n.shape === 'icon' || n.icon) return `${n.id}@{ icon: "${q(n.icon) || 'logos:kubernetes'}", form: "square", label: "${q(n.name)}", pos: "b" }`;
  const [open, close] = FLOW_SYNTAX[n.shape] ?? FLOW_SYNTAX.rect;
  return `${n.id}${open}${q(n.name)}${close}`;
}

function toFlow(model: DiagramModel): string {
  const { head } = titleLines(model);
  const L = [...head, `${DIALECT_OF[model.kind]} ${model.direction}`];
  const groups = new Set(model.nodes.filter(isGroup).map((n) => n.id));
  /** A frame with what it holds, frames inside frames included. */
  const write = (n: DiagramNode, pad: string) => {
    if (!isGroup(n)) { L.push(`${pad}${flowNodeDef(n)}`); return; }
    L.push(`${pad}subgraph ${n.id}["${q(n.name)}"]`);
    for (const c of childrenOf(model, n)) write(c, `${pad}    `);
    L.push(`${pad}end`);
  };
  for (const n of [...model.nodes.filter(isGroup), ...model.nodes.filter((x) => !isGroup(x))]) if (!n.parent || !groups.has(n.parent)) write(n, '    ');
  for (const e of model.edges) {
    const label = plain(e.label);
    L.push(`    ${e.from} -->${label ? `|${label}|` : ''} ${e.to}`);
  }
  return L.join('\n');
}

function toState(model: DiagramModel): string {
  const { head, inner } = titleLines(model);
  const L = [...head, DIALECT_OF[model.kind], ...inner];
  const ref = (id: string) => (model.nodes.find((n) => n.id === id)?.shape === 'terminal' ? '[*]' : id);
  for (const n of model.nodes) {
    if (n.shape === 'terminal') continue;
    // The alias is only needed when the name cannot double as the identifier.
    if (n.name && n.name !== n.id) L.push(`    state "${q(n.name)}" as ${n.id}`);
    if (q(n.description)) L.push(`    ${n.id}: ${q(n.description)}`);
  }
  for (const e of model.edges) {
    const label = q(e.label);
    L.push(`    ${ref(e.from)} --> ${ref(e.to)}${label ? `: ${label}` : ''}`);
  }
  return L.join('\n');
}

/** The name of an entity as `erDiagram` writes it. */
const erId = (n: DiagramNode) => n.id.toUpperCase();

function toEr(model: DiagramModel): string {
  const { head, inner } = titleLines(model);
  const L = [...head, DIALECT_OF[model.kind], ...inner];
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  for (const e of model.edges) {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) continue;
    L.push(`    ${erId(a)} ${e.fromCard ?? '||'}--${e.toCard ?? 'o{'} ${erId(b)} : ${plain(e.label) || 'relaciona'}`);
  }
  for (const n of model.nodes) {
    const fields = (n.attributes ?? []).filter((a) => a.trim());
    if (!fields.length) continue;
    L.push(`    ${erId(n)} {`);
    for (const a of fields) L.push(`        ${plain(a)}`);
    L.push('    }');
  }
  return L.join('\n');
}

/* ---------------------------------------------------------------------------------- */
/* From Mermaid back to the model                                                       */
/* ---------------------------------------------------------------------------------- */

export interface ParseResult {
  model: DiagramModel;
  /** Lines the visual editor cannot represent: rewriting would drop them. */
  unsupported: string[];
  /** What is understood but comes back written differently. */
  notes: string[];
}

/** Splits an argument list on its top-level commas, respecting quotes. */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  let cur = '', quoted = false, depth = 0;
  for (const ch of s) {
    if (ch === '"') { quoted = !quoted; cur += ch; continue; }
    if (!quoted && ch === '(') depth++;
    if (!quoted && ch === ')') depth--;
    if (ch === ',' && !quoted && depth <= 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map((a) => a.trim().replace(/^"|"$/g, '').trim());
}

/** Strips the frontmatter and returns whatever title it carried. */
function stripFrontmatter(code: string): { code: string; title: string } {
  const m = /^\s*---\s*\n([\s\S]*?)\n---\s*\n/.exec(code);
  if (!m) return { code, title: '' };
  const title = /(^|\n)\s*title:\s*(.+)/.exec(m[1])?.[2]?.trim() ?? '';
  return { code: code.slice(m[0].length), title };
}

/**
 * Rebuilds the pieces of an already-written diagram so it can go on being edited with the
 * mouse. Whatever is not understood comes back in `unsupported`: the editor shows it and
 * offers to carry on by hand, because silently losing half an architecture is not an option.
 */
export function fromMermaid(code: string, kind: DiagramKind): ParseResult | null {
  const family = FAMILY[kind];
  if (family === 'text') return null;
  const fm = stripFrontmatter(code);
  const model = emptyModel(kind, fm.title);
  const ctx: ParseResult = { model, unsupported: [], notes: [] };
  const lines: string[] = [];
  for (const raw of fm.code.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    // `%%{init}%%` directives change how it is drawn: they cannot be dropped in silence.
    if (line.startsWith('%%{')) { ctx.unsupported.push(line); continue; }
    if (line.startsWith('%%')) { ctx.notes.push(line); continue; }
    lines.push(line);
  }
  if (family === 'c4') parseC4(lines, ctx);
  else if (family === 'flow') parseFlow(lines, ctx);
  else if (family === 'state') parseState(lines, ctx);
  else parseEr(lines, ctx);
  /*
   * Said again in the vocabulary of the class, here rather than at each call site.
   *
   * It was two calls in the core and none in the editor, which is four ways into this
   * function that never got it: opening a drawing, switching to visual, applying the
   * standard's template and accepting the parse notice. A `domain-map` written in Mermaid
   * therefore compiled in the manual and refused to compile in the editor — same reader,
   * same class, two answers. The reader speaks Mermaid and only it knows it has finished.
   */
  ctx.notes.push(...fitToSkin(ctx.model, SKINS[kind]));
  return ctx;
}

/**
 * What else will do, when a class does not draw the shape that was read, nearest first.
 *
 * Keyed by the generic names the reader emits, because those are Mermaid's vocabulary and
 * Mermaid is the only thing it has ever read. The lists are forms, never shapes: a form is
 * geometry and means the same on every sheet, while a shape is the name one class gives one
 * of its roles and means nothing on the next.
 *
 * Every row is the form that was read, then the rest of that form's family. A box is a box
 * however its corners are cut — which is why a chevron is in there, and it has to be: two
 * classes draw nothing but chevrons, and a family that did not close over itself would
 * leave them with no box at all. Across families nothing answers: a store is not a box, a
 * gate is not a box, and nothing whatever is a frame.
 */
const NEAREST: Record<string, Array<SkinRole['form']>> = {
  rect: ['rect', 'rounded', 'node', 'stadium', 'document', 'chevron'],
  round: ['rounded', 'rect', 'node', 'stadium', 'document', 'chevron'],
  stadium: ['stadium', 'rounded', 'rect', 'node', 'document', 'chevron'],
  // An icon node is a square with a glyph on it: what the glyph says is the model's business.
  icon: ['rect', 'rounded', 'node', 'stadium', 'document', 'chevron'],
  cylinder: ['cylinder', 'queue', 'pipe'],
  diamond: ['diamond', 'hexagon'],
  hexagon: ['hexagon', 'diamond'],
  group: ['boundary'],
};

/**
 * A model read in Mermaid's vocabulary, said again in the vocabulary of its class.
 *
 * The reader has never heard of a class: it reports the geometry it saw — `rect`, `icon`,
 * `cylinder` — while a skin names its roles after what a piece *is* on that sheet:
 * `container`, `store`, `facet`, `step`. Where the two spell it the same the shape already
 * is the role and nothing is touched. Where they do not, the role is the one whose **form**
 * is what the reader saw, or the nearest form the class actually draws — in a domain map a
 * box with an icon is a `container`, and no table of per-class translations is needed to
 * know it, because the skin already said which of its roles is a box.
 *
 * A piece nothing answers for is left exactly as it was, for whoever is compiling to refuse
 * with its name in the message. And what was changed comes back as notes: this is the one
 * place a drawing is rewritten on the way in, so it is the one place that has to say so.
 */
export function fitToSkin(model: DiagramModel, skin: DiagramSkin | undefined): string[] {
  if (!skin) return [];
  const declared = (shape: string) => skin.roles.some((r) => r.shape === shape);
  const fitted = new Map<string, string>();
  for (const node of model.nodes) {
    if (declared(node.shape)) continue;
    const role = fitted.get(node.shape)
      ?? (NEAREST[node.shape] ?? []).map((form) => skin.roles.find((r) => r.form === form)?.shape).find(Boolean);
    if (!role) continue;
    fitted.set(node.shape, role);
    node.shape = role;
  }
  return [...fitted].map(([from, to]) => `${from} drawn as \`${to}\`, which is what this class has`);
}

function parseC4(lines: string[], ctx: ParseResult): void {
  const { model } = ctx;
  const inGroup: Record<string, string[]> = {};
  const open: DiagramNode[] = [];
  for (const line of lines) {
    if (/^(C4Context|C4Container|C4Component|C4Dynamic|C4Deployment)\b/.test(line)) continue;
    if (/^UpdateLayoutConfig\b/.test(line)) { model.layoutHint = line; continue; }
    // Placement tweaks are kept verbatim: they are not pieces, but losing them skews the drawing.
    if (/^Update(Rel|Element|Boundary)Style\b/.test(line)) { model.styleHints = [...(model.styleHints ?? []), line]; continue; }
    const t = /^title\s+(.*)$/.exec(line);
    if (t) { model.title = t[1].trim(); continue; }
    if (line === '}') { open.pop(); continue; }
    const boundary = /^(\w*_Boundary)\s*\((.*)\)\s*\{?$/.exec(line);
    if (boundary) {
      const args = splitArgs(boundary[2]);
      const group: DiagramNode = { id: args[0] || slug(args[1] ?? 'group'), shape: boundary[1], name: args[1] ?? '' }, holder = open.at(-1);
      if (holder) inGroup[holder.id].push(group.id);
      model.nodes.push(group);
      inGroup[group.id] = [];
      open.push(group);
      continue;
    }
    const rel = /^(Bi)?Rel(_[UDLR]|_Back|_Neighbor)?\s*\((.*)\)$/.exec(line);
    if (rel) {
      const args = splitArgs(rel[3]);
      if (rel[1] || rel[2]) ctx.notes.push(line);
      model.edges.push({ id: `e${model.edges.length + 1}`, from: args[0], to: args[1], label: args[2] ?? '', technology: args[3] });
      continue;
    }
    const node = /^(\w+)\s*\((.*)\)$/.exec(line);
    if (node && node[1] in C4_SHAPES) {
      const args = splitArgs(node[2]);
      const hasTech = c4Arity(node[1]) === 4;
      model.nodes.push({
        id: args[0], shape: node[1], name: args[1] ?? '',
        technology: hasTech ? args[2] : undefined,
        description: hasTech ? args[3] : args[2],
      });
      const holder = open.at(-1);
      if (holder) inGroup[holder.id].push(args[0]);
      continue;
    }
    ctx.unsupported.push(line);
  }
  markGroups(model, inGroup);
}

/** Reads one end of an arrow: it may carry the node definition attached. */
function parseFlowEndpoint(raw: string, ctx: ParseResult): string | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  const iconNode = /^(\w[\w-]*)@\{(.*)\}$/.exec(s);
  if (iconNode) {
    const body = iconNode[2];
    const icon = /icon:\s*"([^"]*)"/.exec(body)?.[1] ?? '';
    const label = /label:\s*"([^"]*)"/.exec(body)?.[1] ?? iconNode[1];
    upsert(ctx, { id: iconNode[1], shape: 'icon', name: label, icon });
    return iconNode[1];
  }
  const shapes: Array<[RegExp, string]> = [
    [/^(\w[\w-]*)\(\[(.*)\]\)$/, 'stadium'],
    [/^(\w[\w-]*)\[\((.*)\)\]$/, 'cylinder'],
    [/^(\w[\w-]*)\{\{(.*)\}\}$/, 'hexagon'],
    [/^(\w[\w-]*)\{(.*)\}$/, 'diamond'],
    [/^(\w[\w-]*)\[(.*)\]$/, 'rect'],
    [/^(\w[\w-]*)\((.*)\)$/, 'round'],
  ];
  for (const [re, shape] of shapes) {
    const m = re.exec(s);
    if (m) { upsert(ctx, { id: m[1], shape, name: m[2].replace(/^"|"$/g, '') }); return m[1]; }
  }
  if (/^[\w-]+$/.test(s)) { upsert(ctx, { id: s, shape: 'rect', name: s }); return s; }
  return undefined;
}

function upsert(ctx: ParseResult, node: DiagramNode): void {
  const existing = ctx.model.nodes.find((n) => n.id === node.id);
  if (!existing) { ctx.model.nodes.push(node); return; }
  // A full definition beats the bare mention that only carried the identifier.
  if (existing.shape === 'rect' && existing.name === existing.id && node.name !== node.id) { existing.shape = node.shape; existing.name = node.name; existing.icon = node.icon; }
}

function parseFlow(lines: string[], ctx: ParseResult): void {
  const { model } = ctx;
  const stack: DiagramNode[] = [];
  const inGroup: Record<string, string[]> = {};
  // A chain is written on one line and read as several, whatever kind of arrow joins it.
  const hops = lines.flatMap((line) => splitHops(line) ?? [line]);
  for (const line of hops) {
    const header = /^(flowchart|graph)\s+(TD|TB|LR|RL|BT)?/.exec(line);
    if (header) { if (header[2]) model.direction = header[2] as Direction; continue; }
    if (/^title\s+/.test(line)) { model.title = line.replace(/^title\s+/, '').trim(); continue; }
    const sub = /^subgraph\s+(?:([\w-]+)\s*(?:\[(.*)\])?|(.+))$/.exec(line);
    if (sub) {
      const id = sub[1] ?? slug(sub[3] ?? 'group');
      const name = (sub[2] ?? sub[3] ?? id).replace(/^"|"$/g, '');
      const g: DiagramNode = { id, shape: 'group', name };
      // A subgraph inside another belongs to it: a VPC inside a region is inside the region.
      const holder = stack[stack.length - 1];
      if (holder) inGroup[holder.id].push(g.id);
      model.nodes.push(g);
      stack.push(g);
      inGroup[g.id] = [];
      continue;
    }
    if (line === 'end') { stack.pop(); continue; }
    if (/^direction\s+/.test(line)) { ctx.notes.push(line); continue; }
    /*
     * Colours and stroke widths are not lost, they are superseded: the skin of the class
     * decides how a piece is drawn, which is the whole point of the engine. They come back
     * as notes so whoever migrates sees what stopped being theirs to choose.
     */
    if (/^(classDef|class|style|linkStyle)\b/.test(line)) { ctx.notes.push(line); continue; }
    if (/^(click|accTitle|accDescr)\b/.test(line)) { ctx.unsupported.push(line); continue; }
    // Form `A -- "text" --> B`: quoted first, because a label may have a hyphen in it.
    const quoted = /^(.*?)\s*--\s*"([^"]*)"\s*-{2,3}>\s*(.*)$/.exec(line);
    if (quoted) {
      const from = parseFlowEndpoint(quoted[1], ctx);
      const to = parseFlowEndpoint(quoted[3], ctx);
      if (from && to) {
        model.edges.push({ id: `e${model.edges.length + 1}`, from, to, label: quoted[2].trim() });
        const g = stack[stack.length - 1];
        if (g) inGroup[g.id].push(from, to);
        continue;
      }
    }
    // Form `A -.text.-> B`: a dotted arrow carrying its label between the dots.
    const dotted = /^(.*?)\s*-\.\s*([^.]*?)\s*\.-{1,2}>\s*(.*)$/.exec(line);
    if (dotted && dotted[2]) {
      const from = parseFlowEndpoint(dotted[1], ctx);
      const to = parseFlowEndpoint(dotted[3], ctx);
      if (from && to) {
        model.edges.push({ id: `e${model.edges.length + 1}`, from, to, label: dotted[2].replace(/^"|"$/g, '').trim() });
        const g = stack[stack.length - 1];
        if (g) inGroup[g.id].push(from, to);
        continue;
      }
    }
    // Form `A -- text --> B`: the label travels between the dashes, before the arrowhead.
    const withText = /^(.*?)\s*--\s*([^->|]+?)\s*-{2,3}>\s*(.*)$/.exec(line);
    if (withText) {
      const from = parseFlowEndpoint(withText[1], ctx);
      const to = parseFlowEndpoint(withText[3], ctx);
      if (from && to) {
        model.edges.push({ id: `e${model.edges.length + 1}`, from, to, label: withText[2].replace(/^"|"$/g, '').trim() });
        const g = stack[stack.length - 1];
        if (g) inGroup[g.id].push(from, to);
        continue;
      }
    }
    const arrow = /^(.*?)\s*(<-{2,3}>|-{2,3}>|-\.->|={2,3}>|-{2,3}|-\.-)\s*(?:\|([^|]*)\|)?\s*(.*)$/.exec(line);
    if (arrow && /[->=.]/.test(arrow[2])) {
      const left = arrow[1], label = arrow[3] ?? '', right = arrow[4];
      if (!/^-{2,3}>$/.test(arrow[2])) ctx.notes.push(line);
      const from = parseFlowEndpoint(left, ctx);
      const to = parseFlowEndpoint(right, ctx);
      if (from && to) {
        model.edges.push({ id: `e${model.edges.length + 1}`, from, to, label: label.replace(/^"|"$/g, '').trim() });
        const g = stack[stack.length - 1];
        if (g) { inGroup[g.id].push(from, to); }
        continue;
      }
      ctx.unsupported.push(line);
      continue;
    }
    const id = parseFlowEndpoint(line, ctx);
    if (id) { const g = stack[stack.length - 1]; if (g) inGroup[g.id].push(id); continue; }
    ctx.unsupported.push(line);
  }
  markGroups(model, inGroup);
}

/**
 * Cuts a line into one hop each, so every form of arrow can be written in a chain.
 *
 * `a --> b --> c` was already handled, but only for the bare arrow, on the grounds that
 * «a chain with a label on it is not a thing anybody writes». Seven real drawings across
 * three catalogues write exactly that — `G -- No --> H[401] --> Z([Fin])` — and every one of
 * them was refused whole, with the reader naming the line it could not read.
 *
 * Splitting first means each form below only ever sees a single hop, which is what they were
 * written for. The scan is at bracket depth zero so an arrow inside a piece's label, which is
 * text and not a connector, is left alone.
 */
function splitHops(line: string): string[] | null {
  /*
   * The longest form first, or `-.->` is cut in half at its dot and the leading dash is left
   * behind as an endpoint of its own. What follows the head, when it is there, is a
   * `|label|`: it belongs to the connector and travels with the hop on its left.
   */
  const HEAD = /^(?:-\.-{1,2}>|\.-{1,2}>|-{2,3}>|={2,3}>)(?:\s*\|[^|]*\|)?/;
  const heads: Array<{ at: number; len: number }> = [];
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    if (c === '[' || c === '(' || c === '{') { depth++; continue; }
    if (c === ']' || c === ')' || c === '}') { depth = Math.max(0, depth - 1); continue; }
    if (depth > 0) continue;
    const head = HEAD.exec(line.slice(i));
    if (head) { heads.push({ at: i, len: head[0].length }); i += head[0].length - 1; }
  }
  if (heads.length < 2) return null;

  // Each segment ends with the connector that closes it; what comes before is its endpoint.
  const TAIL = /\s*((?:--(?![->])[^>|]*|={2,3}|-{2,3})?\s*(?:-\.-{1,2}>|\.-{1,2}>|-{2,3}>|={2,3}>)(?:\s*\|[^|]*\|)?)\s*$/;
  const segments: string[] = [];
  let from = 0;
  for (const h of heads) { segments.push(line.slice(from, h.at + h.len)); from = h.at + h.len; }
  segments.push(line.slice(from));

  const hops: string[] = [];
  let left = '';
  for (let i = 0; i < segments.length; i++) {
    const last = i === segments.length - 1;
    const tail = last ? null : TAIL.exec(segments[i]);
    if (!last && !tail) return null;
    const end = (last ? segments[i] : segments[i].slice(0, tail!.index)).trim();
    if (!end) return null;
    if (i > 0) hops.push(`${left} ${end}`.trim());
    left = last ? '' : `${end} ${tail![1].trim()}`;
  }
  return hops.length ? hops : null;
}

/** Records which boundary each piece belonged to, so the layout respects it. */
function markGroups(model: DiagramModel, inGroup: Record<string, string[]>): void {
  const map: Record<string, string> = {};
  for (const [g, children] of Object.entries(inGroup)) for (const h of children) if (h !== g) map[h] = g;
  for (const n of model.nodes) if (map[n.id]) n.parent = map[n.id];
}

function parseState(lines: string[], ctx: ParseResult): void {
  const { model } = ctx;
  // `__inicio`/`__fin` are internal sentinel ids: they never reach the Mermaid, which
  // writes `[*]` for both ends, but they have to be stable so the edges can point at them.
  const terminal = (role: 'start' | 'end') => {
    const id = role === 'start' ? '__inicio' : '__fin';
    let n = model.nodes.find((x) => x.id === id);
    if (!n) { n = { id, shape: 'terminal', name: role === 'start' ? 'Start' : 'End' }; model.nodes.push(n); }
    return id;
  };
  const stateNode = (id: string, name?: string) => {
    let n = model.nodes.find((x) => x.id === id);
    if (!n) { n = { id, shape: 'state', name: name ?? id }; model.nodes.push(n); }
    else if (name) n.name = name;
    return id;
  };
  for (const line of lines) {
    if (/^stateDiagram(-v2)?\b/.test(line)) continue;
    if (/^title\s+/.test(line)) { model.title = line.replace(/^title\s+/, '').trim(); continue; }
    const alias = /^state\s+"(.*)"\s+as\s+(\w+)$/.exec(line);
    if (alias) { stateNode(alias[2], alias[1]); continue; }
    if (/^state\s+\w+\s*\{/.test(line) || line === '}' || /^note\b/.test(line) || /^direction\b/.test(line)) { ctx.unsupported.push(line); continue; }
    const tr = /^(\[\*\]|\w+)\s*-->\s*(\[\*\]|\w+)\s*(?::\s*(.*))?$/.exec(line);
    if (tr) {
      const from = tr[1] === '[*]' ? terminal('start') : stateNode(tr[1]);
      const to = tr[2] === '[*]' ? terminal('end') : stateNode(tr[2]);
      model.edges.push({ id: `e${model.edges.length + 1}`, from, to, label: (tr[3] ?? '').trim() });
      continue;
    }
    const desc = /^(\w+)\s*:\s*(.*)$/.exec(line);
    if (desc) { const id = stateNode(desc[1]); const n = model.nodes.find((x) => x.id === id)!; n.description = desc[2]; continue; }
    ctx.unsupported.push(line);
  }
}

function parseEr(lines: string[], ctx: ParseResult): void {
  const { model } = ctx;
  const entity = (name: string) => {
    const id = slug(name, 'e');
    let n = model.nodes.find((x) => x.id === id);
    if (!n) { n = { id, shape: 'entity', name, attributes: [] }; model.nodes.push(n); }
    return n;
  };
  let openBlock: DiagramNode | undefined;
  for (const line of lines) {
    if (/^erDiagram\b/.test(line)) continue;
    if (/^title\s+/.test(line)) { model.title = line.replace(/^title\s+/, '').trim(); continue; }
    if (openBlock) {
      if (line === '}') { openBlock = undefined; continue; }
      openBlock.attributes = [...(openBlock.attributes ?? []), line];
      continue;
    }
    const block = /^([\w"]+)\s*\{$/.exec(line);
    if (block) { openBlock = entity(block[1].replace(/"/g, '')); continue; }
    const rel = /^([\w"]+)\s+((?:\|\||\}o|\|o|\}\|)(?:--|\.\.)(?:\|\||o\{|\|\{|o\|))\s+([\w"]+)\s*:\s*(.*)$/.exec(line);
    if (rel) {
      const a = entity(rel[1].replace(/"/g, '')), b = entity(rel[3].replace(/"/g, ''));
      const card = rel[2];
      const cut = card.indexOf('--') >= 0 ? card.indexOf('--') : card.indexOf('..');
      model.edges.push({
        id: `e${model.edges.length + 1}`, from: a.id, to: b.id,
        fromCard: cut > 0 ? card.slice(0, cut) : '||',
        toCard: cut > 0 ? card.slice(cut + 2) : 'o{',
        label: rel[4].replace(/^"|"$/g, '').trim(),
      });
      if (card.includes('..')) ctx.notes.push(line);
      continue;
    }
    ctx.unsupported.push(line);
  }
}

/* ---------------------------------------------------------------------------------- */
/* The standard, checked in the browser                                                 */
/* ---------------------------------------------------------------------------------- */

export interface DiagramIssue { rule: string; severity: 'error' | 'warning'; text: string }

const countLines = (code: string, re: RegExp) => code.split('\n').filter((l) => re.test(l.trim())).length;

/** An exact replica of the checks in `packages/core/src/diagrams.ts`. */
const COMMON: Record<string, (c: string) => boolean> = {
  title: (c) => /^\s*title[:\s]\s*\S/m.test(c),
};

export const CHECKS: Record<DiagramKind, Record<string, (c: string) => boolean>> = {
  'domain-map': {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\b/m.test(c),
    domains: (c) => /\bsubgraph\b/.test(c),
    icons: (c) => /@\{\s*icon/.test(c) || /pd:/.test(c),
  },
  'value-stream': {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\s+(LR|RL)\b/m.test(c),
    value: (c) => !/-->/.test(c) || /--\s*[^>\-]+\s*-->|-->\s*\|/.test(c),
    handover: (c) => /\bsubgraph\b/.test(c) || /-->/.test(c),
  },
  'process-landscape': {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\b/m.test(c),
    hierarchy: (c) => /\bsubgraph\b/.test(c),
  },
  'data-landscape': {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\b/m.test(c),
    stores: (c) => /\[\(|\[\[|@\{\s*shape/.test(c),
  },
  'data-flow': {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\s+(LR|RL)\b/m.test(c),
    'what-travels': (c) => !/-->/.test(c) || /--\s*[^>\-]+\s*-->|-->\s*\|/.test(c),
  },
  'data-lineage': {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\s+(LR|RL)\b/m.test(c),
    chain: (c) => countLines(c, /-->/) >= 2,
  },
  'application-landscape': {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\b/m.test(c),
    grouping: (c) => /\bsubgraph\b/.test(c),
  },
  integration: {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\s+(LR|RL)\b/m.test(c),
    'labelled-edges': (c) => !/-->/.test(c) || /--\s*[^>\-]+\s*-->|-->\s*\|/.test(c),
    direction: (c) => /-->/.test(c),
  },
  dependency: {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\b/m.test(c),
    direction: (c) => /-->/.test(c),
  },
  roadmap: {
    ...COMMON,
    dialect: (c) => /^\s*(gantt|timeline)\b/m.test(c),
    dates: (c) => /\d{4}-\d{2}-\d{2}/.test(c) || /^\s*section\b/m.test(c),
  },
  lifecycle: {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\b/m.test(c),
    'six-stages': (c) => countLines(c, /-->/) >= 5,
  },
  'stack-map': {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\b/m.test(c),
    versions: (c) => /\d+\.\d+/.test(c),
  },
  'environment-map': {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\b/m.test(c),
    environments: (c) => /\bsubgraph\b/.test(c),
  },
  network: {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\b/m.test(c),
    zones: (c) => /\bsubgraph\b/.test(c),
    traffic: (c) => !/-->/.test(c) || /--\s*[^>\-]+\s*-->|-->\s*\|/.test(c),
  },
  'c4-landscape': {
    ...COMMON,
    dialect: (c) => /^\s*C4Context\b/m.test(c),
    several: (c) => countLines(c, /^System\s*\(/) !== 1,
    boundary: (c) => /Enterprise_Boundary|System_Ext/.test(c),
  },
  'c4-context': {
    ...COMMON,
    dialect: (c) => /^\s*C4Context\b/m.test(c),
    'one-system': (c) => countLines(c, /^System(_Boundary)?\s*\(/) === 1,
    people: (c) => /\bPerson(_Ext)?\s*\(/.test(c),
    technology: (c) => !/^\s*Rel\w*\([^)]*\)\s*$/m.test(c) || /Rel\w*\([^)]*,[^)]*,[^)]*,[^)]*\)/.test(c),
  },
  'c4-container': {
    ...COMMON,
    dialect: (c) => /^\s*C4Container\b/m.test(c),
    boundary: (c) => /_Boundary\s*\(/.test(c),
    technology: (c) => !/Container\w*\(/.test(c) || /Container\w*\([^)]*,[^)]*,[^)]*,/.test(c),
    data: (c) => !/(postgres|mysql|mongo|base de datos|database|kafka|rabbit|cola)/i.test(c) || /(ContainerDb|ContainerQueue|SystemDb|SystemQueue)/.test(c),
  },
  'c4-component': {
    ...COMMON,
    dialect: (c) => /^\s*(C4Component|flowchart)\b/m.test(c),
    'one-container': (c) => countLines(c, /^Container_Boundary\s*\(/) <= 1,
  },
  'c4-code': { ...COMMON, dialect: (c) => /^\s*classDiagram\b/m.test(c) },
  process: {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph|stateDiagram(-v2)?)\b/m.test(c),
    direction: (c) => /^\s*(flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/m.test(c) || /stateDiagram/.test(c),
    decisions: (c) => !/\{[^}]+\}/.test(c) || /--?>\|/.test(c),
  },
  sequence: {
    ...COMMON,
    dialect: (c) => /^\s*sequenceDiagram\b/m.test(c),
    participants: (c) => /^\s*participant\s+\w+\s+as\s+\S|^\s*participant\s+[A-Za-zÁÉÍÓÚÑ][\w\s]{2,}/m.test(c),
    errors: (c) => /\b(alt|opt|critical|break)\b/.test(c),
  },
  state: {
    ...COMMON,
    dialect: (c) => /^\s*stateDiagram(-v2)?\b/m.test(c),
    start: (c) => /\[\*\]\s*-->/.test(c),
    transitions: (c) => /-->\s*\w+\s*:/.test(c),
  },
  'data-model': {
    ...COMMON,
    dialect: (c) => /^\s*erDiagram\b/m.test(c),
    cardinality: (c) => /\|\|--|\}o--|\|o--|\}\|--/.test(c),
    keys: (c) => /\bPK\b/.test(c),
  },
  deployment: {
    ...COMMON,
    dialect: (c) => !/^\s*architecture-beta\b/m.test(c),
    icons: (c) => /icon:\s*"/.test(c),
    boundaries: (c) => /\bsubgraph\b/.test(c),
  },
  versioning: {
    ...COMMON,
    dialect: (c) => /^\s*gitGraph\b/m.test(c),
    tags: (c) => /tag:/.test(c),
  },
  packages: {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph|C4Component|classDiagram)\b/m.test(c),
    layers: (c) => /\bsubgraph\b/.test(c),
  },
  capabilities: {
    ...COMMON,
    dialect: (c) => /^\s*(flowchart|graph)\b/m.test(c),
  },
};

/** The ids of the rules the code breaks, without needing the API. */
export function failingRules(code: string, kind: DiagramKind): string[] {
  return Object.entries(CHECKS[kind]).filter(([, check]) => !check(code)).map(([id]) => id);
}

/**
 * The breaches of the standard, with the text the API serves. It is the same count
 * `lintDiagram` makes in the core, so what you see while editing is what the lint will say.
 */
export function lintDiagram(code: string, std: DiagramStandard): DiagramIssue[] {
  const failing = new Set(failingRules(code, std.kind));
  const issues: DiagramIssue[] = std.rules
    .filter((r) => failing.has(r.id))
    .map((r) => ({ rule: r.id, severity: r.severity, text: r.text }));
  const nodeList = code.replace(/\{[^{}]*\}/gs, '').split('\n').filter((l) => /^\s*\w+[\s([]/.test(l)).length;
  if (nodeList > std.maxNodes * 2 && !issues.some((i) => i.rule === 'size')) {
    issues.push({ rule: 'size', severity: 'warning', text: `Looks too big to be read at a glance (recommended maximum: ${std.maxNodes} elements).` });
  }
  return issues;
}

/* ---------------------------------------------------------------------------------- */
/* Warnings piece by piece                                                              */
/* ---------------------------------------------------------------------------------- */

export interface ModelIssue { nodeId?: string; edgeId?: string; text: string; severity: 'error' | 'warning' }

const DATA_HINTS = /(postgres|mysql|mongo|oracle|redis|base de datos|database|kafka|rabbit|sqs|cola|queue|bus)/i;

/**
 * What each individual piece is missing. The standard's lint says "every container
 * declares its technology"; this says which one has not, which is what you need to fix it
 * without hunting for it.
 */
export function modelIssues(model: DiagramModel, maxNodes: number): ModelIssue[] {
  const out: ModelIssue[] = [];
  const family = FAMILY[model.kind];
  const name = (n: DiagramNode) => n.name || n.id;
  for (const n of model.nodes) {
    if (!n.name.trim()) out.push({ nodeId: n.id, severity: 'error', text: `The piece «${n.id}» has no name.` });
    const spec = shapeSpec(n.shape, family);
    if (spec.fields.includes('technology') && !n.technology?.trim()) {
      out.push({ nodeId: n.id, severity: 'error', text: `«${name(n)}» does not say which technology it runs on: the standard asks for it on every ${n.shape}.` });
    }
    if (family === 'c4' && /^(Container|Component)$/.test(n.shape) && DATA_HINTS.test(`${n.name} ${n.technology ?? ''} ${n.description ?? ''}`)) {
      out.push({ nodeId: n.id, severity: 'warning', text: `«${name(n)}» looks like a store or a queue: it goes as ${n.shape}Db or ${n.shape}Queue, not as a plain box.` });
    }
    if (n.shape === 'entity' && !(n.attributes ?? []).some((a) => /\bPK\b/.test(a))) {
      out.push({ nodeId: n.id, severity: 'warning', text: `«${name(n)}» declares no primary key (PK).` });
    }
    if (n.shape === 'icon' && !n.icon?.trim()) out.push({ nodeId: n.id, severity: 'warning', text: `«${name(n)}» declares no icon.` });
  }
  if (model.kind === 'c4-landscape') {
    const own = model.nodes.filter((n) => n.shape === 'System').length;
    if (own <= 1) out.push({ severity: 'warning', text: 'A landscape draws several systems of our own: with just one, what fits is a context diagram.' });
  }
  if (family === 'c4' && model.kind === 'c4-context') {
    const own = model.nodes.filter((n) => n.shape === 'System').length;
    if (own === 0) out.push({ severity: 'error', text: 'There is no system of our own: a context needs exactly one.' });
    if (own > 1) out.push({ severity: 'error', text: `There are ${own} systems of our own: only one is documented here, the rest go as System_Ext.` });
    if (!model.nodes.some((n) => /^Person/.test(n.shape))) out.push({ severity: 'warning', text: 'There is no person: a system nobody uses has no context.' });
  }
  const connected = new Set(model.edges.flatMap((e) => [e.from, e.to]));
  for (const n of model.nodes) {
    if (isGroupShape(n.shape) || n.shape === 'terminal') continue;
    if (model.nodes.length > 1 && !connected.has(n.id)) out.push({ nodeId: n.id, severity: 'warning', text: `«${name(n)}» is loose: no arrow joins it to anything.` });
  }
  const nameOf = (id: string) => { const n = model.nodes.find((x) => x.id === id); return n ? name(n) : id; };
  for (const e of model.edges) {
    const ends = `${nameOf(e.from)} → ${nameOf(e.to)}`;
    if (!e.label?.trim()) out.push({ edgeId: e.id, severity: 'warning', text: `The link «${ends}» does not say what goes through it.` });
    else if (family === 'c4' && !e.technology?.trim()) out.push({ edgeId: e.id, severity: 'warning', text: `The link «${ends}» does not say which technology carries it.` });
  }
  const decisions = model.nodes.filter((n) => n.shape === 'diamond');
  for (const d of decisions) {
    const outgoing = model.edges.filter((e) => e.from === d.id);
    if (outgoing.length < 2) out.push({ nodeId: d.id, severity: 'warning', text: `The decision «${name(d)}» has ${outgoing.length === 1 ? 'a single way out' : 'no way out'}: a decision splits into two or more.` });
    if (outgoing.some((e) => !e.label?.trim())) out.push({ nodeId: d.id, severity: 'error', text: `Some branch out of «${name(d)}» is unlabelled.` });
  }
  const pieces = model.nodes.filter((n) => !isGroupShape(n.shape)).length;
  if (pieces > maxNodes) out.push({ severity: 'warning', text: `${pieces} elements: above ${maxNodes} the diagram stops reading and has to be split.` });
  return out;
}

/* ---------------------------------------------------------------------------------- */
/* The diagrams that already live inside a document                                     */
/* ---------------------------------------------------------------------------------- */

export interface MermaidBlock {
  /** Position of the whole block within the body, fences included. */
  start: number; end: number;
  code: string;
}

/** The drawings of a Markdown body, in order and with their exact place. */
export function mermaidBlocks(body: string): MermaidBlock[] {
  const out: MermaidBlock[] = [];
  const re = /^[ \t]*```mermaid[ \t]*\r?\n([\s\S]*?)^[ \t]*```[ \t]*$/gm;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    out.push({ start: m.index, end: m.index + m[0].length, code: m[1].replace(/\s+$/, '') });
  }
  return out;
}

/** The dialect of a block, read from its first non-empty line (as the core does). */
export function detectDialect(code: string): string {
  const withoutFrontmatter = stripFrontmatter(code).code;
  const first = withoutFrontmatter.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('%%')) ?? '';
  const m = /^(C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|classDiagram|erDiagram|sequenceDiagram|stateDiagram-v2|stateDiagram|gitGraph|flowchart|graph|architecture-beta|mindmap|timeline|journey|pie|quadrantChart|gantt|requirementDiagram|sankey-beta|xychart-beta|block-beta)\b/.exec(first);
  return m?.[1] ?? 'unknown';
}

/**
 * Which class of diagram a piece of written code is. When the dialect serves several
 * classes — any `flowchart` could be a process, a deployment, packages or capabilities —
 * the one the document type expects wins.
 */
export function kindOfCode(code: string, expected: DiagramKind[] = []): DiagramKind | undefined {
  const dialect = detectDialect(code);
  const alias: Record<string, string> = { graph: 'flowchart', stateDiagram: 'stateDiagram-v2' };
  const wanted = alias[dialect] ?? dialect;
  const all = (Object.keys(DIALECT_OF) as DiagramKind[]).filter((k) => DIALECT_OF[k] === wanted);
  if (!all.length) return undefined;
  const candidates = all.filter((k) => expected.includes(k));
  // nobody says what it is, and every class takes a plain flowchart: what it draws tells — services with their icons, stores, or steps
  if (!candidates.length && wanted === 'flowchart') return /@\{[^}]*\bicon:/.test(code) ? 'deployment' : /\[\(/.test(code) ? 'integration' : 'process';
  const list = candidates.length ? candidates : all;
  if (list.length === 1) return list[0];
  // Several classes share a dialect (every `flowchart`, or the context and the landscape):
  // the one that breaks the fewest rules wins, which is what really tells them apart.
  const cost = (k: DiagramKind) => Object.entries(CHECKS[k])
    .filter(([id, check]) => id !== 'title' && !check(code))
    .reduce((acc, [id]) => acc + (ruleSeverity(k, id) === 'error' ? 3 : 1), 0);
  // a tie goes to the one expected first (the section's own, then the general ones), else the catalogue's order
  const order = (k: DiagramKind) => (candidates.length ? expected.indexOf(k) : list.indexOf(k));
  return [...list].sort((a, b) => cost(a) - cost(b) || order(a) - order(b))[0];
}

/** How severely the core treats a rule, so the tie-break can weigh it. */
function ruleSeverity(kind: DiagramKind, rule: string): 'error' | 'warning' {
  const errorRules: Record<string, string[]> = {
    'c4-landscape': ['dialect'], 'c4-context': ['dialect', 'one-system'], 'c4-container': ['dialect', 'boundary', 'technology'],
    'c4-component': [], 'c4-code': ['dialect'], process: ['dialect'], sequence: ['dialect'], state: ['dialect'],
    'data-model': ['dialect', 'cardinality'], deployment: ['dialect'], versioning: ['dialect'], packages: ['dialect'], capabilities: ['dialect'],
  };
  return errorRules[kind]?.includes(rule) ? 'error' : 'warning';
}

/* ---------------------------------------------------------------------------------- */
/* The dialects that are not a canvas: they are edited as rows                          */
/* ---------------------------------------------------------------------------------- */

/** What the row editor did not understand: it is kept verbatim and flagged. */
export interface RowParse<T> { model: T; unsupported: string[] }

const unquoted = (s: string) => s.trim().replace(/^"(.*)"$/, '$1');

/* --------------------------------- sequence ---------------------------------------- */

export interface SequenceParticipant {
  id: string;
  label: string;
  /** `actor` instead of `participant`: drawn as a stick figure. */
  actor: boolean;
  /** Whether it came declared. Those that only show up in a message are not declared back. */
  declared: boolean;
}

export type SequenceRow =
  | { kind: 'message'; from: string; to: string; arrow: string; text: string }
  | { kind: 'block'; keyword: string; text: string }
  | { kind: 'note'; placement: string; who: string; text: string }
  | { kind: 'raw'; text: string };

export interface SequenceModel {
  title: string;
  autonumber: boolean;
  participants: SequenceParticipant[];
  rows: SequenceRow[];
}

/** The arrows of the dialect, from the most used to the most obscure. */
export const SEQUENCE_ARROWS = ['->>', '-->>', '->', '-->', '-x', '--x', '-)', '--)'];
/** The words that open, continue or close a block. */
export const SEQUENCE_BLOCKS = ['alt', 'else', 'opt', 'loop', 'par', 'and', 'critical', 'option', 'break', 'end'];
const OPENS = new Set(['alt', 'opt', 'loop', 'par', 'critical', 'break', 'rect', 'box']);
const CONTINUES = new Set(['else', 'and', 'option']);

export const emptySequence = (title = ''): SequenceModel => ({ title, autonumber: false, participants: [], rows: [] });

export function parseSequence(code: string): RowParse<SequenceModel> {
  const fm = stripFrontmatter(code);
  const model = emptySequence(fm.title);
  const unsupported: string[] = [];
  const known = (id: string) => model.participants.some((p) => p.id === id);
  const ensure = (id: string) => { if (id && !known(id)) model.participants.push({ id, label: id, actor: false, declared: false }); };

  for (const raw of fm.code.split('\n')) {
    const line = raw.trim();
    if (!line || /^sequenceDiagram\b/.test(line)) continue;
    if (line.startsWith('%%')) { unsupported.push(line); continue; }
    const titleMatch = /^title\s+(.*)$/.exec(line);
    if (titleMatch) { model.title = titleMatch[1].trim(); continue; }
    if (/^autonumber\b/.test(line)) { model.autonumber = true; continue; }
    const part = /^(participant|actor)\s+(.+)$/.exec(line);
    if (part) {
      const body = part[2];
      const alias = /^(\S+)\s+as\s+(.+)$/.exec(body);
      const id = unquoted(alias ? alias[1] : body);
      const existing = model.participants.find((p) => p.id === id);
      const fresh: SequenceParticipant = { id, label: unquoted(alias ? alias[2] : body), actor: part[1] === 'actor', declared: true };
      if (existing) Object.assign(existing, fresh); else model.participants.push(fresh);
      continue;
    }
    const note = /^note\s+(over|left of|right of)\s+([^:]+):\s*(.*)$/i.exec(line);
    if (note) {
      for (const q of note[2].split(',')) ensure(unquoted(q));
      model.rows.push({ kind: 'note', placement: note[1].toLowerCase(), who: note[2].trim(), text: note[3].trim() });
      continue;
    }
    const block = new RegExp(`^(${SEQUENCE_BLOCKS.join('|')})\\b\\s*(.*)$`).exec(line);
    if (block) { model.rows.push({ kind: 'block', keyword: block[1], text: block[2].trim() }); continue; }
    const message = new RegExp(`^([\\w"']+)\\s*(${SEQUENCE_ARROWS.map((a) => a.replace(/[-)]/g, '\\$&')).join('|')})([+-]?)\\s*([\\w"']+)\\s*:\\s*(.*)$`).exec(line);
    if (message) {
      const from = unquoted(message[1]), to = unquoted(message[4]);
      ensure(from); ensure(to);
      model.rows.push({ kind: 'message', from, to, arrow: message[2], text: message[5].trim() });
      continue;
    }
    model.rows.push({ kind: 'raw', text: line });
    unsupported.push(line);
  }
  return { model, unsupported };
}

export function toSequence(model: SequenceModel): string {
  const L = ['sequenceDiagram'];
  if (model.title.trim()) L.push(`    title ${model.title.trim()}`);
  if (model.autonumber) L.push('    autonumber');
  for (const p of model.participants) {
    if (!p.declared) continue;
    const word = p.actor ? 'actor' : 'participant';
    L.push(`    ${word} ${p.id}${p.label && p.label !== p.id ? ` as ${p.label}` : ''}`);
  }
  let level = 1;
  for (const r of model.rows) {
    if (r.kind === 'block' && (r.keyword === 'end' || CONTINUES.has(r.keyword))) level = Math.max(1, level - 1);
    const indent = '    '.repeat(level);
    if (r.kind === 'message') L.push(`${indent}${r.from}${r.arrow}${r.to}: ${r.text}`);
    else if (r.kind === 'note') L.push(`${indent}Note ${r.placement} ${r.who}: ${r.text}`);
    else if (r.kind === 'raw') L.push(`${indent}${r.text}`);
    else L.push(`${indent}${r.keyword}${r.text ? ` ${r.text}` : ''}`);
    if (r.kind === 'block' && (OPENS.has(r.keyword) || CONTINUES.has(r.keyword))) level++;
  }
  return L.join('\n');
}
