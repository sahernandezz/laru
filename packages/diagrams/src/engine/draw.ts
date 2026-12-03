/** A written diagram as a scene and as a drawing; what cannot be drawn says why. */
import { DIAGRAM_KINDS, type DiagramKind } from '../kinds.ts';
import { detectDialect, fromMermaid, kindOfCode, parseSequence, type DiagramModel, type SequenceModel } from '../model.ts';
import { sceneOf, type BuildOptions } from './build.ts';
import { classScene } from './classes.ts';
import { gitScene } from './git.ts';
import { paintIso } from './iso.ts';
import { paint, type PaintOptions } from './paint.ts';
import type { Scene } from './scene.ts';
import { sequenceScene } from './sequence.ts';
import { timelineScene } from './timeline.ts';

export interface ReadOptions extends BuildOptions {
  /** the class the caller knows the text belongs to: several share the `flowchart` dialect */
  kind?: DiagramKind;
  /** the classes its place takes (a section of a piece), when the exact one is not known */
  kinds?: DiagramKind[];
  /** today, for a roadmap's line */
  now?: number;
  /** the names of the twelve months */
  months?: string[];
}
/** What a text says: its class and, when it is one of boxes or of messages, the model an editor changes. */
export interface Read { kind?: DiagramKind; model?: DiagramModel; sequence?: SequenceModel; scene?: Scene; error?: string }

export function readDiagram(code: string, o: ReadOptions = {}): Read {
  try {
    const dialect = detectDialect(code);
    if (dialect === 'gantt') return { kind: 'roadmap', scene: timelineScene(code, o) };
    if (dialect === 'gitGraph') return { kind: 'versioning', scene: gitScene(code) };
    if (dialect === 'classDiagram') return { kind: 'c4-code', scene: classScene(code, o) };
    const kind = kindOfCode(code, o.kind ? [o.kind] : o.kinds);
    if (!kind || !DIAGRAM_KINDS.includes(kind)) return { error: 'unknown class of diagram' };
    if (kind === 'sequence') {
      const { model } = parseSequence(code);
      return model.participants.length ? { kind, sequence: model, scene: sequenceScene(model, o) } : { error: 'a sequence with nobody in it draws nothing' };
    }
    const r = fromMermaid(code, kind);
    if (!r) return { error: `a ${kind} cannot be drawn from this text` };
    if (!r.model.nodes.length) return { error: `a ${kind} with no pieces draws nothing` };
    return { kind, model: r.model, scene: sceneOf(r.model, o) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** A scene painted: flat, or from a corner when it was laid out for it. */
export const draw = (scene: Scene, o: PaintOptions & Pick<BuildOptions, 'iso'> = {}): string => (o.iso ? paintIso(scene, o) : paint(scene, o));

/** A written diagram painted: an SVG that stands on its own. */
export function drawMermaid(code: string, o: ReadOptions & PaintOptions = {}): { svg?: string; error?: string } {
  const r = readDiagram(code, o);
  return r.scene ? { svg: draw(r.scene, o) } : { error: r.error };
}
