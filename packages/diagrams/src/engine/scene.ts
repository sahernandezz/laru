/**
 * What the engine draws, whatever the class: pieces, frames that hold them and the arrows between them, each with its
 * place. A scene is data: the painter turns it into an SVG, the viewer reads it to light what is related, to play it
 * and to say what a piece is.
 */
export interface Point { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }

/** The silhouette a piece is drawn with. */
export type Form =
  | 'card' | 'pill' | 'cylinder' | 'pipe' | 'person' | 'diamond' | 'hexagon' | 'chevron' | 'document' | 'host'
  | 'dot' | 'table' | 'service' | 'bar' | 'actor';
/** What a piece is on the ground, which carries its colour. */
export type Tone = 'subject' | 'actor' | 'external' | 'runtime' | 'part' | 'store' | 'channel' | 'step' | 'gate' | 'frame' | 'zone';

export interface SceneNode extends Box {
  id: string;
  form: Form;
  tone: Tone;
  name: string;
  /** its lines of text, already wrapped to the piece */
  lines: string[];
  sub?: string;
  note?: string;
  noteLines?: string[];
  /** a glyph or service of the icon set, or a technology's logo */
  icon?: string;
  /** the logo its tile wears instead of its glyph: what an on-premise piece runs */
  logo?: string;
  /** the rows of a table (an entity's fields, a class's members): what it is and what it says on the right */
  rows?: Array<{ name: string; right?: string; key?: 'PK' | 'FK' | 'UK' }>;
  /** the piece of the documentation or the node of the map it is */
  ref?: string;
  parent?: string;
  /** drawn with a broken line: outside what the diagram is about, or not there yet */
  dashed?: boolean;
  emphasis?: boolean;
  /** a chevron that points down: its arrows go that way */
  down?: boolean;
  /** a small mark at its corner: how many, a state */
  badge?: { text: string; tone: 'ok' | 'warn' | 'err' | 'idle' };
  /** what the inspector adds: name and value */
  facts?: Array<[string, string]>;
  /** the part of it an arrow touches, when its words take more room than its body: a service's tile, a block's foot */
  face?: Box;
}

export interface SceneGroup extends Box {
  id: string;
  name: string;
  icon?: string;
  /** what kind of ground it is: a network, a region, a boundary of the system */
  style: GroupStyle;
  parent?: string;
  depth: number;
  ref?: string;
  facts?: Array<[string, string]>;
}
export type GroupStyle =
  | 'zone' | 'frame' | 'lane'
  | 'aws' | 'aws-region' | 'aws-vpc' | 'aws-public' | 'aws-private' | 'aws-cluster'
  | 'azure' | 'azure-group' | 'azure-vnet' | 'azure-subnet' | 'azure-cluster'
  | 'gcp' | 'gcp-project' | 'gcp-vpc' | 'gcp-subnet' | 'gcp-cluster'
  | 'k8s' | 'k8s-namespace' | 'host' | 'docker' | 'site';

export interface SceneEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  points: Point[];
  /** where its label goes, its centre */
  at?: Point;
  dashed?: boolean;
  head: 'arrow' | 'none' | 'open' | 'diamond' | 'triangle' | 'hollow';
  tail?: 'diamond' | 'triangle' | 'hollow';
  /** the cardinalities of a relation, as their marks */
  fromCard?: string;
  toCard?: string;
}

/** A piece of furniture of the sheet: a lifeline, a block of a sequence, an axis. Painted before the pieces. */
export interface Mark { d?: string; text?: string; at?: Point; cls: string; anchor?: 'start' | 'middle' | 'end'; box?: Box & { r?: number } }

export interface Scene {
  kind: string;
  title: string;
  w: number;
  h: number;
  groups: SceneGroup[];
  nodes: SceneNode[];
  edges: SceneEdge[];
  /** drawn under everything (`under`) or over the edges (`over`) */
  under?: Mark[];
  over?: Mark[];
  /** the order its arrows are played in, when it has one of its own (a sequence) */
  order?: string[];
}
