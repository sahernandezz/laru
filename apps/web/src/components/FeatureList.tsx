/**
 * What Laru does about something (security, tests) and how the application stands on each: how many hold, then each by
 * its group, with its state, what is open or missing, when it last ran and the part of the section that has it.
 */
import { ago, dec } from '../lib/es.ts';
import { href } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';

export interface Feature { key: string; group: string; state: 'ok' | 'problems' | 'pending' | 'available'; n?: number; of?: number; /** what was measured, in % */ value?: number; how?: string; at?: string; env?: string }
/** A feature's words: its name, what it looks at, what `n` of it are missing while it is pending, or (`none`) that there is nothing at all, and its part. */
export interface FeatureWords { name: string; what: string; todo?: string; none?: string; part?: string }

const WORD: Record<Feature['state'], string> = { ok: tr('cumple'), problems: tr('con problemas'), pending: tr('pendiente'), available: tr('disponible') };
const TONE: Record<Feature['state'], string> = { ok: 't-ok', problems: 't-err', pending: 't-warn', available: 't-idle' };

/** What a feature says beyond its state: what is open, what is missing, or what was measured. */
function said(f: Feature, w?: FeatureWords): string {
  const n = f.n === undefined ? '' : f.of ? tr('{n} de {of}', { n: f.n, of: f.of }) : String(f.n);
  if (f.value !== undefined) return `${dec(f.value)} %`;
  if (f.state === 'problems') return tr('{n} por resolver', { n });
  if (f.state === 'pending' && f.n === undefined && w?.none) return w.none;
  if (f.state === 'pending') return w?.todo ? `${n} ${w.todo}`.trim() : tr('sin correr: {how}', { how: f.how ?? '' });
  return '';
}

export function FeatureList({ fs, words, groups, screen, title }: { fs: Feature[]; words: Record<string, FeatureWords>; groups: Record<string, string>; screen: string; title: string }) {
  const n = (s: Feature['state']) => fs.filter((f) => f.state === s).length;
  return (
    <>
      <div className="sec-map"><h2 className="section-h">{title}</h2></div>
      <div className="fh-band sec-band">
        <div className="fh-card sec-card"><span className="k">{tr('Cumplen')}</span><span className="v"><b className="num">{n('ok')}</b><span className="faint">{tr('de {n}', { n: fs.length })}</span></span><span className="s">{tr('corrieron y no hay nada abierto')}</span></div>
        <div className={`fh-card sec-card${n('problems') ? ' bad' : ''}`}><span className="k">{tr('Con problemas')}</span><span className="v"><b className="num">{n('problems')}</b></span><span className="s">{tr('tienen algo por resolver')}</span></div>
        <div className={`fh-card sec-card${n('pending') ? ' warn' : ''}`}><span className="k">{tr('Pendientes')}</span><span className="v"><b className="num">{n('pending')}</b></span><span className="s">{tr('sin correr o sin declarar')}</span></div>
        {n('available') > 0 && <div className="fh-card sec-card"><span className="k">{tr('Disponibles')}</span><span className="v"><b className="num">{n('available')}</b></span><span className="s">{tr('ayudan al agente, no miden la app')}</span></div>}
      </div>
      {Object.entries(groups).map(([key, label]) => {
        const mine = fs.filter((f) => f.group === key);
        return (
          <section key={key} className="panel sec-block">
            <header><h3>{label}</h3><div className="meta faint">{tr('{ok} de {n} cumplen', { ok: mine.filter((f) => f.state === 'ok').length, n: mine.length })}</div></header>
            <div className="body"><ul className="sec-items">{mine.map((f) => { const w = words[f.key]; return (
              <li key={f.key} className={TONE[f.state]}>
                <span className="sec-sev">{WORD[f.state]}</span>{w?.part ? <a className="rowlink" href={href(screen, w.part)}>{w.name}</a> : <span>{w?.name ?? f.key}</span>}
                <span className="grow" />{f.at && <span className="faint">{ago(f.at)}{f.env ? ` · ${f.env}` : ''}</span>}
                <span className="sec-text faint">{[w?.what, said(f, w)].filter(Boolean).join(' · ')}</span>
              </li>
            ); })}</ul></div>
          </section>
        );
      })}
    </>
  );
}
