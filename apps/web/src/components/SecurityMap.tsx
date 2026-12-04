/**
 * «Seguridad»'s own map (lib/secmap.ts): the application as an attacker sees it, a column per trust zone and the
 * boundaries between them. Each piece is a card of how risky it is and why («Riesgo»), or of the sensitive data it keeps
 * and touches («Datos»); the way in from Internet to that data is drawn in red and said in words. A piece opens its
 * sheet under the map, with each reason leading to the part of «Seguridad» that has it.
 */
import { Globe, Server, ShieldAlert, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Indexed, SecurityContext } from '../api.ts';
import { tr } from '../lib/i18n.ts';
import { href } from '../lib/route.ts';
import { INTERNET, securityLayout, securityModel, ZONE_TITLE, type DataClass, type Level, type SecLink, type SecPiece } from '../lib/secmap.ts';
import { EdgeLabel, ICON, MapCanvas } from './MapCanvas.tsx';
import { Segmented } from './ui.tsx';
import { TechIcon } from './TechIcon.tsx';
import { fitText } from '../lib/es.ts';

const CARD = { w: 236, h: 118 };
const FONT = '600 14px Geist, ui-sans-serif, system-ui, sans-serif';
export const LEVEL: Record<Level, string> = { critical: tr('crítico'), high: tr('alto'), medium: tr('medio'), low: tr('bajo'), unknown: tr('sin medir') };
const CLASS_WORD: Record<DataClass, [string, string]> = { secret: [tr('secreta'), tr('secretas')], financial: [tr('financiera'), tr('financieras')], personal: [tr('personal'), tr('personales')] };
const STRIDE = [['spoofing', 'S'], ['tampering', 'T'], ['repudiation', 'R'], ['information-disclosure', 'I'], ['denial-of-service', 'D'], ['elevation-of-privilege', 'E']] as const;
export type Lens = 'risk' | 'data';

/** The sensitive columns a store keeps, in a few words. */
const keepsSaid = (k: SecPiece['keeps']) => (Object.keys(CLASS_WORD) as DataClass[]).filter((c) => k[c]).map((c) => `${k[c]} ${CLASS_WORD[c][k[c] === 1 ? 0 : 1]}`).join(' · ');
/** What a piece reads and writes of the data, from the links that carry it. */
const touches = (links: SecLink[], id: string) => [...new Set(links.filter((l) => l.from === id).flatMap((l) => l.carries))];

function Card({ p, x, y, lens, links, g, dim, sel, onPick, onFocus }: { p: SecPiece; x: number; y: number; lens: Lens; links: SecLink[]; g: Indexed | null; dim: boolean; sel: boolean; onPick: () => void; onFocus: (id: string | null) => void }) {
  const internet = p.id === INTERNET, Icon = internet ? Globe : ICON[p.node.type] ?? Server;
  const entries = links.filter((l) => l.from === INTERNET);
  const data = lens === 'data' ? (p.node.type === 'datastore' ? keepsSaid(p.keeps) : touches(links, p.id).map((c) => CLASS_WORD[c][1]).join(', ')) : '';
  const said = internet ? tr('Internet: quien sea, sin sesión; {n} entradas', { n: entries.length }) : [p.name, `${tr('riesgo')} ${LEVEL[p.level]}`, ...p.why.map((w) => w.text), keepsSaid(p.keeps)].filter(Boolean).join('. ');
  return (
    <li className={['sm-card', `l-${internet ? 'net' : p.level}`, dim && 'dim', sel && 'sel'].filter(Boolean).join(' ')} data-node={p.id} style={{ left: x, top: y, width: CARD.w, height: CARD.h }}
      role="button" tabIndex={0} aria-pressed={sel} aria-label={said} title={said} onClick={onPick} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } }}
      onPointerEnter={() => onFocus(p.id)} onPointerLeave={() => onFocus(null)}>
      <div className="sm-h">{internet ? <Icon size={18} aria-hidden="true" /> : <TechIcon g={g} node={p.node} size={18} fallback={Icon} />}<b>{fitText(p.name, FONT, internet ? 170 : 120)}</b>{!internet && <span className="sm-level">{LEVEL[p.level]}</span>}</div>
      {internet ? (
        <>
          <div className="sm-why">{tr('quien sea, sin sesión')}</div>
          <div className="sm-why">{entries.length ? tr('{n} entradas al sistema', { n: entries.length }) : tr('ninguna entrada vista')}</div>
        </>
      ) : lens === 'data' ? (
        <div className="sm-why">{data || (p.node.type === 'datastore' ? tr('ningún dato sensible clasificado') : tr('no lee ni escribe datos sensibles'))}</div>
      ) : (
        <ul className="sm-why-l">{p.why.slice(0, 2).map((w, i) => <li key={i} className={`t-${w.tone}`}>{w.text}</li>)}{!p.why.length && <li className="t-ok">{p.level === 'unknown' ? tr('sin modelar ni medir') : tr('nada abierto')}</li>}{p.why.length > 2 && <li className="more">{tr('y {n} más', { n: p.why.length - 2 })}</li>}</ul>
      )}
      {!internet && (
        <div className="sm-f">
          <span className="sm-stride" aria-hidden="true">{STRIDE.map(([k, l]) => <i key={k} className={p.threats.stride.includes(k) ? 'on' : undefined}>{l}</i>)}</span>
          {p.ports.length > 0 && p.zone !== 'perimeter' && p.zone !== 'outside' && <span className="sm-port">{tr('puerto {p}', { p: p.ports.join(', ') })}</span>}
          {lens === 'risk' && p.node.type === 'datastore' && keepsSaid(p.keeps) && <span className="sm-keeps">{keepsSaid(p.keeps)}</span>}
        </div>
      )}
    </li>
  );
}

/** The sheet of the piece picked: every reason with the part that has it, and what it keeps and publishes. */
function Sheet({ p, onClose }: { p: SecPiece; onClose: () => void }) {
  return (
    <section className="sm-sheet" aria-label={tr('Ficha de seguridad de {name}', { name: p.name })}>
      <header><b>{p.name}</b><span className={`sm-level l-${p.level}`}>{tr('riesgo {l}', { l: LEVEL[p.level] })}</span><span className="faint">{ZONE_TITLE[p.zone]}{p.declared ? '' : ` · ${tr('zona propuesta')}`}</span><span className="grow" />
        <a className="btn sm" href={href('map', p.id)}>{tr('Abrir su ficha')}</a><button type="button" className="icon-btn" aria-label={tr('Cerrar')} onClick={onClose}><X /></button></header>
      {p.why.length ? <ul className="sec-items">{p.why.map((w, i) => <li key={i} className={`t-${w.tone}`}><span>{w.text}</span><span className="grow" /><a className="rowlink" href={href('security', w.part)}>{tr('Ver')}</a></li>)}</ul>
        : <p className="faint">{p.level === 'unknown' ? tr('Nada modelado ni medido de esta pieza todavía.') : tr('Nada abierto: sus amenazas están mitigadas o aceptadas.')}</p>}
      <p className="faint sm-facts">{[p.threats.all ? tr('{open} de {all} amenazas abiertas', { open: p.threats.open, all: p.threats.all }) : tr('sin amenazas modeladas'), p.endpoints ? tr('{n} de {all} endpoints sin auth', { n: p.open, all: p.endpoints }) : '', p.libs.vulnerable ? tr('{n} librerías vulnerables, {g} graves', { n: p.libs.vulnerable, g: p.libs.grave }) : '', p.ports.length ? tr('publica {p}', { p: p.ports.join(', ') }) : '', keepsSaid(p.keeps) ? tr('guarda columnas: {k}', { k: keepsSaid(p.keeps) }) : ''].filter(Boolean).join(' · ')}</p>
    </section>
  );
}

export function SecurityMap({ g, c, initial = 'risk' }: { g: Indexed; c: SecurityContext; initial?: Lens }) {
  const [lens, setLens] = useState<Lens>(initial), [sel, setSel] = useState<string | null>(null), [focus, setFocus] = useState<string | null>(null), [found, setFound] = useState<string[]>([]);
  const m = useMemo(() => securityModel(g, c), [g, c]);
  const lay = useMemo(() => securityLayout(m, CARD, (l) => (lens === 'data' ? l.carries.map((k) => CLASS_WORD[k][1]).join(', ') : l.label || (l.open ? tr('{n} sin auth', { n: l.open }) : ''))), [m, lens]);
  const at = new Map(m.pieces.map((p) => [p.id, p]));
  const near = focus ? new Set([focus, ...m.links.filter((l) => l.from === focus || l.to === focus).flatMap((l) => [l.from, l.to])]) : found.length ? new Set(found) : null;
  const faded = (l: SecLink) => Boolean(near && !(near.has(l.from) && near.has(l.to)));
  const edges = lay.edges;
  const path = m.attack.map((id) => at.get(id)!.name), goal = at.get(m.attack.at(-1) ?? '');
  const picked = sel ? at.get(sel) : undefined;
  return (
    <div className="sec-map2">
      <div className="sm-top">
        <Segmented label={tr('Qué enseña')} value={lens} onChange={(v) => setLens(v)} options={[{ key: 'risk', label: tr('Riesgo') }, { key: 'data', label: tr('Datos sensibles') }]} />
        {m.attack.length > 1 && <p className="sm-attack"><ShieldAlert aria-hidden="true" /><span><b>{tr('Camino de entrada a los datos:')}</b> {path.join(' → ')}{goal ? ` · ${tr('guarda {k}', { k: keepsSaid(goal.keeps) })}` : ''}</span></p>}
      </div>
      <MapCanvas lay={lay} label={tr('Mapa de seguridad: {n} piezas en sus zonas de confianza', { n: m.pieces.length - 1 })} mini={false} onFound={setFound} onBackground={() => setSel(null)}
        legend={<>
          {(['critical', 'high', 'medium', 'low'] as Level[]).map((l) => <span key={l}><i className={`sm-sw l-${l}`} aria-hidden="true" />{LEVEL[l]}</span>)}
          <span><svg className="lg" width="22" height="8" aria-hidden="true"><path d="M1 4H21" className="e sm-attack" /></svg>{tr('camino de entrada a los datos')}</span>
          <span><svg className="lg" width="22" height="8" aria-hidden="true"><path d="M1 4H21" className="e sm-out" /></svg>{tr('sale del sistema')}</span>
          <span><svg className="lg" width="12" height="12" aria-hidden="true"><path d="M6 0V12" className="sm-boundary" /></svg>{tr('frontera de confianza')}</span>
        </>}
        overlay={<ul className="sm-cards" role="list">{lay.nodes.map(({ node, x, y }) => { const p = at.get(node.id)!; return <Card key={p.id} p={p} x={x} y={y} lens={lens} links={m.links} g={g} dim={Boolean(near && !near.has(p.id))} sel={sel === p.id} onPick={() => setSel(sel === p.id || p.id === INTERNET ? null : p.id)} onFocus={setFocus} />; })}</ul>}>
        <g aria-hidden="true">{lay.boundaries.map((b) => <line key={b.x} className="sm-boundary" x1={b.x} x2={b.x} y1={b.top} y2={b.bottom} />)}</g>
        <g aria-hidden="true">{edges.map((e) => <path key={e.id} d={e.d} className={['e', e.kind, e.crossing === 'out' && 'sm-out', (e.crossing === 'skips' || e.exposed) && 'sm-skip', e.attack && 'sm-attack', faded(e) && 'dim'].filter(Boolean).join(' ')} markerEnd={`url(#${e.attack || e.exposed ? 'arrow-err' : 'arrow'})`} />)}</g>
        <g aria-hidden="true">{edges.filter((e) => e.attack).map((e) => <circle key={e.id} className="packet sm-pk" r={4}><animateMotion dur="1.6s" repeatCount="indefinite" path={e.d} /></circle>)}</g>
        <g aria-hidden="true">{edges.filter((e) => e.label).map((e) => <g key={e.id} className={faded(e) ? 'fe-l dim' : 'fe-l'}><EdgeLabel e={e} className={e.attack || e.exposed ? 'bad' : ''} /></g>)}</g>
      </MapCanvas>
      {picked && <Sheet p={picked} onClose={() => setSel(null)} />}
    </div>
  );
}
