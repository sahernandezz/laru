/**
 * A piece of the architecture as a card: its logo and name, what it is, and how it stands — the coverage its tests give
 * it, its libraries' known vulnerabilities, its tests and flows — with what each layer adds (quality's gaps, security's
 * shield, STRIDE strip and the secrets it holds). The card is one link to its sheet; its numbers are shortcuts to the tab
 * that explains each. Its model is built once per data change (cards.ts); a hover or a layer switch draws no card again.
 */
import { Database, Globe, KeyRound, Server } from 'lucide-react';
import { memo, type CSSProperties } from 'react';
import type { Indexed, NodeHealth } from '../api.ts';
import type { CardModel } from './cards.ts';
import { Donut, SeverityBar } from './Live.tsx';
import { Dot } from './ui.tsx';
import { TechIcon } from './TechIcon.tsx';
import { fitText } from './MapCanvas.tsx';
import { pct, plural } from '../lib/es.ts';
import { pageOf } from '../lib/route.ts';
import { GATE_WORD, rowsText, STATUS_WORD, STRIDE_WORD, type GateTone } from '../lib/system.ts';
import { tr } from '../lib/i18n.ts';

const ICON = { service: Server, datastore: Database, external: Globe } as const;
/** A shield by its tone, a shape each: checked, half filled, with «!», or dashed. */
const MARK: Record<GateTone, string> = { ok: 'M9 12l2 2 4-4', run: 'M12 3v18', err: 'M12 8v4M12 16h.01', idle: '' };
const ShieldGlyph = ({ tone }: { tone: GateTone }) => (
  <svg width={14} height={14} viewBox="0 0 24 24" aria-hidden="true" className={`mc-shield-g ${tone}`}>
    <path d="M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10z" />
    {tone === 'run' && <path className="half" d="M12 2l-8 3v7c0 6.4 8 10 8 10z" />}
    {MARK[tone] && <path className="mk" d={MARK[tone]} />}
  </svg>
);
const NAME_FONT = '600 14px Geist, ui-sans-serif, system-ui, sans-serif';

/** A STRIDE cell's tip: its status and counts first, then its rows, the open ones first. */
const ORDER: Array<CardModel['stride'][number]['rows'][number]['status']> = ['open', 'accepted', 'mitigated'];
function strideTip(c: CardModel['stride'][number]): string {
  if (!c.rows.length) return `${c.letter} · ${STRIDE_WORD[c.stride]}: ${tr('nada escrito en el modelo de amenazas')}`;
  const open = c.rows.filter((r) => r.status === 'open').length;
  const rows = [...c.rows]
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status))
    .map((r) => {
      // a long one cut at its last word that fits, and marked as cut
      const t = r.threat.replace(/[`*[\]]/g, ''), at = t.lastIndexOf(' ', 140);
      const s = t.length > 140 ? `${t.slice(0, at > 0 ? at : 140).replace(/[\s,;:.]+$/, '')}…` : t;
      return `${STATUS_WORD[r.status]} · ${s}${r.mitigation ? '' : ` · ${tr('sin mitigación escrita')}`}`;
    });
  return [
    `${c.letter} · ${STRIDE_WORD[c.stride]}: ${open} ${open === 1 ? tr('abierta de {n}', { n: c.rows.length }) : tr('abiertas de {n}', { n: c.rows.length })}`,
    ...rows,
  ].join('\n');
}

/** STRIDE as six bars, each lettered under it, by its worst status. */
export function StrideStrip({ cells, to }: { cells: CardModel['stride']; to?: string }) {
  const strip = (
    <span className="mc-stride" aria-hidden="true">
      {cells.map((c) => (
        <span key={c.stride} className={`mc-st-${c.status}`} title={strideTip(c)}>
          <i />
          <b>{c.letter}</b>
        </span>
      ))}
    </span>
  );
  return to ? (
    <a className="mc-short" href={to} tabIndex={-1} aria-hidden="true">
      {strip}
    </a>
  ) : (
    strip
  );
}

export interface CardProps {
  m: CardModel;
  x: number;
  y: number;
  w: number;
  h: number;
  col: number;
  to: string;
  arch: string | null;
  sel: boolean;
  dim: boolean;
  halo: boolean;
  onSpot: (id: string | null) => void;
  descId: string;
  g: Indexed;
  list?: boolean;
  lines?: string[];
}

/** A tab of the card's sheet, keeping the address's way of showing. */
const tabOf = (to: string, t: string) => {
  const [path, q] = to.split('?');
  return `${path}/t/${t}${q ? `?${q}` : ''}`;
};

/** Its logo, its name (the card's one link) and the glyphs of its layer: the auth shield, the secrets it holds, the env it runs in. */
function CardHead({ m, g, to, sel, descId, list }: Pick<CardProps, 'm' | 'g' | 'to' | 'sel' | 'descId' | 'list'>) {
  const n = m.node,
    Icon = ICON[n.type as keyof typeof ICON] ?? Server;
  return (
    <div className="mc-r1">
      <TechIcon g={g} node={n} size={18} fallback={Icon} />
      <a className="mc-name" href={to} title={n.name} aria-describedby={descId} aria-current={sel ? 'page' : undefined}>
        {list ? n.name : fitText(n.name, NAME_FONT, m.compact ? 128 : 108)}
      </a>
      <span className="mc-glyphs">
        {m.shield && (
          <span className={`mc-shield ${m.shield.tone}`} title={m.shield.words}>
            <ShieldGlyph tone={m.shield.tone} />
          </span>
        )}
        {m.key && (
          <span className={`mc-key${m.key.red ? ' err' : ''}`} title={m.key.words}>
            <KeyRound size={12} aria-hidden="true" />
          </span>
        )}
        {m.env && (
          <span className="mc-env" title={tr('En un entorno en marcha: {word}', { word: m.env.word })}>
            <Dot state={m.env.state} />
          </span>
        )}
      </span>
    </div>
  );
}

/** A service's numbers: its coverage ring, its libraries' severities, its tests and flows; each a shortcut to its tab. */
function CardMetrics({ m, to }: { m: CardModel; to: string }) {
  const ring = m.ring,
    libs = m.libs;
  const flows = m.flows.failed
    ? plural(m.flows.failed, tr('falla'), tr('fallan'))
    : plural(m.flows.total, tr('flujo'), tr('flujos'));
  return (
    <div className="mc-r3">
      <a className="mc-short mc-ring mc-q" href={tabOf(to, 'tests')} tabIndex={-1} aria-hidden="true" title={ring?.tip}>
        {ring && 'total' in ring ? (
          <Donut size={40} parts={[{ tone: ring.tone, n: ring.covered }]} total={ring.total} figure={pct(ring)} />
        ) : (
          <span className="mc-ring-none">{tr('sin medir@@anillo')}</span>
        )}
      </a>
      <div className="mc-metrics">
        <a className="mc-short mc-libs" href={tabOf(to, 'libs')} tabIndex={-1} aria-hidden="true" title={libs?.tip}>
          {libs && 'worst' in libs ? (
            <SeverityBar counts={libs.worst} legend={false} />
          ) : (
            <span className="mc-sev-none" />
          )}
          <span className={`mc-line${libs?.stale ? ' warn' : ''}`}>{libs?.line}</span>
        </a>
        <a className="mc-short mc-line mc-q" href={tabOf(to, 'tests')} tabIndex={-1} aria-hidden="true">
          {m.tests}
        </a>
        <a
          className={`mc-short mc-line mc-q${m.flows.failed ? ' err' : ''}`}
          href={tabOf(to, 'flows')}
          tabIndex={-1}
          aria-hidden="true"
        >
          {flows}
        </a>
      </div>
    </div>
  );
}

/** Each layer's chips, stacked in place: a switch only crossfades them. */
function CardChips({ m, arch }: { m: CardModel; arch: string | null }) {
  const chip = (c: CardModel['chips']['a'][number]) => (
    <span key={c.label} className={`mc-chip ${c.tone}`}>
      {c.label}
    </span>
  );
  const guess =
    m.pill?.tone === 'dashed'
      ? tr('El mapa sugiere considerarla; nadie la ha escrito en el modelo de amenazas')
      : undefined;
  return (
    <div className="mc-r4">
      <span className="ly ly-a">{m.chips.a.map(chip)}</span>
      <span className="ly ly-q">{m.chips.q.map(chip)}</span>
      <span className="ly ly-d">{m.chips.d?.map(chip)}</span>
      <span className="ly ly-s">
        <StrideStrip cells={m.stride} to={arch ? pageOf(arch) : undefined} />
        {m.pill && (
          <span className={`mc-chip ${m.pill.tone}`} title={guess ?? m.pill.label}>
            {m.pill.label}
          </span>
        )}
      </span>
    </div>
  );
}

/** One piece as a card, a link to its sheet; drawn again only when what it shows changes. */
export const NodeCard = memo(function NodeCard(p: CardProps) {
  const { m, to, list, lines, onSpot } = p,
    n = m.node,
    ring = m.ring;
  const style = list ? undefined : ({ left: p.x, top: p.y, width: p.w, height: p.h, '--col': p.col } as CSSProperties);
  const cls = [
    'mc-card',
    m.compact && 'compact',
    p.sel && 'sel',
    p.dim && 'dim',
    p.halo && 'mc-halo',
    m.blank && 'blank',
    ring && 'total' in ring && `cov-${ring.tone}`,
  ];
  return (
    <li
      className={cls.filter(Boolean).join(' ')}
      data-node={n.id}
      style={style}
      onPointerEnter={() => onSpot(n.id)}
      onPointerLeave={() => onSpot(null)}
      // a focus from the keyboard lights it; the one a closed sheet gives back to its card (a mouse's) does not
      onFocus={(e) => {
        if (e.target.matches(':focus-visible')) onSpot(n.id);
      }}
      onBlur={() => onSpot(null)}
    >
      {m.flag && (
        <span className="mc-flag" title={m.flag}>
          <span className="sr-only">{m.flag}</span>
        </span>
      )}
      <CardHead m={m} g={p.g} to={to} sel={p.sel} descId={p.descId} list={list} />
      <div className="mc-r2" title={m.sub}>
        {m.sub}
      </div>
      {m.compact ? (
        <div className="mc-r3 big">
          <a
            className={`mc-short mc-q${m.flows.failed && !m.bigTo ? ' err' : ''}`}
            href={m.bigTo ?? tabOf(to, 'flows')}
            title={m.bigTip}
            tabIndex={-1}
            aria-hidden="true"
          >
            {m.big}
          </a>
          {m.extra && <span className="mc-extra">{m.extra}</span>}
        </div>
      ) : (
        <CardMetrics m={m} to={to} />
      )}
      <CardChips m={m} arch={p.arch} />
      {lines && lines.length > 0 && (
        <ul className="mc-lines">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
      <span className="sr-only" id={p.descId}>
        {m.words}
      </span>
    </li>
  );
});

/** A gate's words for the list a phone shows instead of the drawing. */
export const gateLine = (to: string, tone: GateTone, rows: NodeHealth['threats'], suggested: unknown[]) =>
  [
    // a suggestion nobody modelled is not an open risk: its words say what it is
    !rows.length && suggested.length
      ? tr('Salida a {to}', { to })
      : `${tr('Salida a {to}', { to })}: ${GATE_WORD[tone]}`,
    rowsText(rows, suggested),
  ]
    .filter(Boolean)
    .join(' · ');
