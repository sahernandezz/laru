/**
 * The security system of the architecture, drawn under its cards in «Seguridad»: the perimeter (the map's own «Sistema»
 * against «Sistemas externos», no claim about networks), what lies outside it, the Internet's way in to the entrances,
 * and a padlock wherever a connection leaves the system or comes in from the Internet, in the tone of what threatens it.
 */
import type { ReactNode } from 'react';
import type { FlowInfo, Indexed, SystemHealth } from '../api.ts';
import type { Layout, MapEdge } from '../lib/sysmap.ts';
import { GATE_WORD, gateTone, rowsText, type GateTone } from '../lib/system.ts';
import { tr } from '../lib/i18n.ts';

/** `guess`: only what the map suggests, nobody modelled it: drawn dashed. */
export type Gate = { x: number; y: number; tone: GateTone; title: string; from: string; to: string; guess?: boolean };
type Lay = Layout<MapEdge>;

/** A connection out of the system: the threat model's rows about it and about where it goes. */
export function rowsOut(sys: SystemHealth | null | undefined, from: string, to: string) {
  const pair = sys?.pairs[`${from} -> ${to}`],
    node = sys?.nodes[to];
  return {
    rows: [...(pair?.threats ?? []), ...(node?.threats ?? [])],
    sug: [...(pair?.suggested ?? []), ...(node?.suggested ?? [])],
  };
}

function exitGate(g: Indexed, sys: SystemHealth | null | undefined, e: Lay['edges'][number]): Gate {
  const { rows, sug } = rowsOut(sys, e.from, e.to);
  const tone = gateTone(rows, sug),
    to = g.nodes.get(e.to)?.name ?? e.to,
    guess = !rows.length && sug.length > 0;
  // a suggestion nobody modelled is not an open risk: its words say what it is
  const title = [tr('Salida a {to}', { to }), guess ? '' : GATE_WORD[tone], rowsText(rows, sug)]
    .filter(Boolean)
    .join(' · ');
  return { x: e.end[0] - 22, y: e.end[1], tone, from: e.from, to: e.to, guess, title };
}

/** What the passive DAST saw of an entrance: its findings, nothing, or that no run went through it. */
function dastWords(d: NonNullable<SystemHealth['nodes'][string]>['dast'], ran: boolean) {
  if (d?.error) return tr('DAST: {e} graves, {w} avisos, {i} informativos', { e: d.error, w: d.warning, i: d.info });
  if (d) return tr('DAST: {w} avisos, {i} informativos', { w: d.warning, i: d.info });
  return ran ? tr('DAST: nada que decir en lo que vieron los runs') : tr('DAST: sin medir, ningún run pasó por aquí');
}

/** An entrance from the Internet: its rows, what the passive DAST saw of it, and whether its code asks for auth. */
function entryGate(lay: Lay, p: Lay['nodes'][number], sys: SystemHealth | null | undefined, flows?: FlowInfo[]): Gate {
  const n = p.node,
    h = sys?.nodes[n.id],
    d = h?.dast;
  const ran = (flows ?? []).some((f) => f.last?.nodes.includes(n.id));
  const warn = Boolean(d?.warning) || Boolean(h?.auth && h.auth.code !== undefined && h.auth.code + h.auth.open < h.auth.endpoints);
  const rows = h?.threats ?? [],
    sug = h?.suggested ?? [];
  const tone = gateTone(rows, sug, { err: Boolean(d?.error), warn, clean: ran && !d });
  const dast = dastWords(d, ran);
  // red by the DAST's errors alone says so, not a threat nobody wrote
  const word = tone === 'err' && gateTone(rows, sug) !== 'err' ? tr('el DAST encontró errores') : GATE_WORD[tone];
  const title = [tr('Entrada desde Internet a {name}', { name: n.name }), word, dast, rowsText(rows, sug)];
  return {
    x: p.x - 22,
    y: p.y + lay.nh / 2,
    tone,
    from: 'internet',
    to: n.id,
    title: title.filter(Boolean).join(' · '),
  };
}

/** Where a connection leaves the system, and where the Internet comes in (a front, or a first service with endpoints). */
export function gatesOf(
  lay: Lay,
  g: Indexed,
  sys: SystemHealth | null | undefined,
  flows: FlowInfo[] | undefined,
): Gate[] {
  const col0 = Math.min(...lay.nodes.map((p) => p.x));
  const entries = lay.nodes.filter((p) => {
    const n = p.node;
    if (p.x !== col0 || n.type !== 'service' || n.kind === 'actor') return false;
    return n.kind === 'web' || n.kind === 'mobile' || g.out(n.id).some((f) => f.p === 'exposes');
  });
  return [
    ...lay.edges.filter((e) => g.nodes.get(e.to)?.type === 'external').map((e) => exitGate(g, sys, e)),
    ...entries.map((p) => entryGate(lay, p, sys, flows)),
  ];
}

const MARK: Record<GateTone, ReactNode> = {
  ok: <path className="mk" d="M-2.2 2.4l1.5 1.5 3-3" />,
  run: <path className="mk" d="M0 0.6v2.2M0 4.6v0.1" />,
  err: (
    <>
      <path className="mk-bg" d="M-6.5 6.5L6.5 -6.5" />
      <path className="mk mk-x" d="M-6.5 6.5L6.5 -6.5" />
    </>
  ),
  idle: null,
};

/** A padlock: checked when all is mitigated, with «!» when something is open, struck through when it is grave, dashed with nothing known. */
function GateGlyph({ gate, i }: { gate: Gate; i: number }) {
  return (
    <g transform={`translate(${gate.x} ${gate.y})`}>
      <g
        className={`mc-gate ${gate.tone}${gate.guess ? ' guess' : ''}`}
        style={{ animationDelay: `${480 + i * 50}ms` }}
      >
        <title>{gate.title}</title>
        <circle r="9" />
        <path className="lock" d="M-3 -1.2v-1.8a3 3 0 0 1 6 0v1.8" />
        <rect x="-4.5" y="-1.2" width="9" height="7" rx="1.6" />
        {MARK[gate.tone]}
      </g>
    </g>
  );
}

/** The Internet, left of the entrances, with an arrow into each. */
function InternetStub({ entries }: { entries: Gate[] }) {
  if (!entries.length) return null;
  const top = Math.min(...entries.map((x) => x.y)),
    bottom = Math.max(...entries.map((x) => x.y));
  return (
    <g className="mc-stub">
      <circle cx={20} cy={top - 30} r={7} />
      <path d={`M13 ${top - 30}h14M20 ${top - 37}c-4 4-4 10 0 14c4-4 4-10 0-14`} />
      <text x={10} y={top - 12}>
        {tr('Internet')}
      </text>
      <path className="spine" d={`M20 ${top - 6}V${bottom}`} />
      {entries.map((x) => (
        <path key={x.to} className="in" d={`M20 ${x.y}H${x.x + 22}`} markerEnd="url(#arrow)" />
      ))}
    </g>
  );
}

/** Room the drawing keeps under its cards for the perimeter's name, clear of the box's edge and its scrollbar. */
export const SEC_ROOM = 16;

/** The security system of the architecture under its edges: its perimeter, what is outside it, the Internet's way in (Gates draws the padlocks). */
export function SecurityLayer({ lay, gates }: { lay: Lay; gates: Gate[] }) {
  const inside = lay.nodes.filter((p) => p.node.type !== 'external'),
    outside = lay.nodes.filter((p) => p.node.type === 'external');
  if (!inside.length) return null;
  const top = 32,
    bottom = lay.height - 8 - SEC_ROOM,
    x0 = Math.min(...inside.map((p) => p.x)) - 22;
  const ex = outside.length ? Math.min(...outside.map((p) => p.x)) : undefined;
  const x1 = ex !== undefined ? ex - 22 : Math.max(...inside.map((p) => p.x)) + lay.nw + 16;
  return (
    <g className="mc-sec" aria-hidden="true">
      <defs>
        <pattern id="mc-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path d="M0 0V8" />
        </pattern>
      </defs>
      <g className="mc-perim">
        <rect className="wall" x={x0} y={top} width={x1 - x0} height={bottom - top} rx={16} />
        <rect className="tag" x={x0 + 10} y={bottom - 8} width={128} height={16} rx={4} />
        <text x={x0 + 16} y={bottom + 4}>
          {tr('Perímetro del sistema')}
        </text>
      </g>
      {ex !== undefined && (
        <g className="mc-outside">
          <rect x={ex - 14} y={top} width={lay.width - ex + 6} height={bottom - top} rx={12} />
          <text x={ex} y={bottom - 10}>
            {tr('Fuera del sistema')}
          </text>
        </g>
      )}
      <InternetStub entries={gates.filter((x) => x.from === 'internet')} />
    </g>
  );
}

/** Every gate's padlock, drawn over the edges so that its own tooltip, not the line's, answers a hover. */
export function Gates({ gates }: { gates: Gate[] }) {
  return (
    <g className="mc-sec" aria-hidden="true">
      {gates.map((x, i) => (
        <GateGlyph key={`${x.from}>${x.to}`} gate={x} i={i} />
      ))}
    </g>
  );
}
