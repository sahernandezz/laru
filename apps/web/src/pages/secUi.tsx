/**
 * What every part of «Seguridad» lists its findings with: a row that says what and where in one line, and opens to
 * why and how it is fixed (the explanation no longer sits under every row); a band of counts; and a filter.
 */
import type { ReactNode } from 'react';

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
