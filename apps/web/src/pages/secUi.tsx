/**
 * What every part of «Seguridad» lists its findings with: a row that says what and where in one line, and opens to
 * why and how it is fixed (the explanation no longer sits under every row); a band of counts; and a filter.
 */
import { Server } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Indexed } from '../api.ts';
import { ICON } from '../components/MapCanvas.tsx';
import { TechIcon } from '../components/TechIcon.tsx';
import { KIND } from '../lib/es.ts';
import { tr } from '../lib/i18n.ts';
import { href } from '../lib/route.ts';
import { homeOf } from '../lib/sysmap.ts';

export type IssueTone = 'err' | 'warn' | 'ok' | 'idle';

/** A finding in one line; its explanation, when it has one, opens under it. */
export function Issue({ tone, sev, title, where, aside, children, open }: { tone: IssueTone; sev?: ReactNode; title: ReactNode; where?: ReactNode; aside?: ReactNode; children?: ReactNode; open?: boolean }) {
  const line = <>{sev && <span className="sec-sev">{sev}</span>}<span className="sec-title">{title}</span>{where && <span className="sec-where faint">{where}</span>}<span className="grow" />{aside && <span className="sec-aside">{aside}</span>}</>;
  return (
    <li className={`sec-issue t-${tone}`}>
      {children ? <details open={open}><summary>{line}</summary><div className="sec-more">{children}</div></details> : <div className="sec-line">{line}</div>}
    </li>
  );
}

/** A band card: what it counts, the number, what it means; a link when it leads to a part, or a button that brings a place of the page into sight (`at`: its id). */
export function Stat({ k, n, of, s, tone, to, at }: { k: ReactNode; n: ReactNode; of?: ReactNode; s?: ReactNode; tone?: 'bad' | 'warn' | 'ok'; to?: string; at?: string }) {
  const body = <><span className="k">{k}</span><span className="v"><b className="num">{n}</b>{of && <span className="faint">{of}</span>}</span>{s && <span className="s">{s}</span>}</>;
  const cls = `fh-card sec-card${tone ? ` ${tone}` : ''}`;
  if (at) return <button type="button" className={cls} onClick={() => document.getElementById(at)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{body}</button>;
  return to ? <a className={cls} href={to}>{body}</a> : <div className={cls}>{body}</div>;
}

/** A row of choices that filters a list, each with how many it keeps. */
export function Filter<K extends string>({ label, value, onChange, options }: { label: string; value: K; onChange: (k: K) => void; options: Array<{ key: K; label: string; n?: number }> }) {
  return (
    <div className="sec-filter" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={value === o.key} className={value === o.key ? 'on' : undefined} onClick={() => onChange(o.key)}>
          {o.label}{o.n !== undefined && <span className="num">{o.n}</span>}
        </button>
      ))}
    </div>
  );
}

/** A group of a panel, as the services' tabs draw theirs: its title and how many, why it matters, its table. */
export function Group({ title, n, why, children }: { title: ReactNode; n?: number; why?: ReactNode; children: ReactNode }) {
  return (
    <section className="link-group">
      <h4>{title}{n !== undefined && <span className="faint">{n}</span>}</h4>
      {why && <p className="group-why">{why}</p>}
      {children}
    </section>
  );
}

/** A piece of the system in a table's cell: its icon and name, and under it what it is and the project it belongs to. */
export function Piece({ g, id }: { g: Indexed | null; id: string }) {
  const n = g?.nodes.get(homeOf(g, id)) ?? g?.nodes.get(id);
  if (!n) return <span className="mono">{id.replace(/^\w+:/, '')}</span>;
  const Icon = ICON[n.type] ?? Server;
  return (
    <>
      <span className="lib-name"><TechIcon g={g} node={n} size={14} fallback={Icon} /><a className="rowlink" href={href('map', n.id)}>{n.name}</a></span>
      <span className="sub">{[KIND[n.kind ?? ''] ?? n.kind, n.repo ? tr('proyecto {p}', { p: n.repo }) : n.type === 'external' ? tr('fuera del sistema') : ''].filter(Boolean).join(' · ')}</span>
    </>
  );
}

/** A tone as a pill: what a finding is, coloured by how grave. */
export const Pill = ({ tone, children }: { tone: IssueTone; children: ReactNode }) => <span className={`sec-pill t-${tone}`}>{children}</span>;

/** What a threat or a crossing is on, as a group's title: a piece, or the flow between two («backend → postgres»), each with its project. */
export function PieceTitle({ g, element }: { g: Indexed | null; element: string }) {
  const ends = element.split(/\s*->\s*/);
  return (
    <span className="sec-svc-t">{ends.map((id, i) => {
      const n = g?.nodes.get(homeOf(g, id.trim())) ?? g?.nodes.get(id.trim());
      return (
        <span key={id} className="sec-svc-t">{i > 0 && <span aria-hidden="true">→</span>}
          {n ? <><TechIcon g={g} node={n} size={15} fallback={ICON[n.type] ?? Server} /><a className="rowlink" href={href('map', n.id)}>{n.name}</a>{i === ends.length - 1 && n.repo && <span className="faint">{tr('proyecto {p}', { p: n.repo })}</span>}</> : <code>{id}</code>}
        </span>
      );
    })}</span>
  );
}
