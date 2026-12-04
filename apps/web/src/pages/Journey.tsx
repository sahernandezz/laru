/**
 * «Recorrido»: the steps of a flow, the actions in each and what each action set off, in one list (it took in «Pasos» and
 * «Cadena»). A step says what it expects, how it went and how long it took. An action says what the person did, and
 * opens on every request it caused, in order and under what caused it, with its way drawn across the pieces (a sequence
 * in miniature), what it carried and got back in a line, a «?» where its cause is only possible, and the same request
 * many times as one row. What the list folds (assets, preflights, greetings) is counted, and shown on demand. The row
 * picked opens in place, unless its message is shown beside. A run's page, its studio and the live studio show it.
 */
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronRight, CircleX, Footprints, Zap } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Act } from '@laru/trace/chain';
import type { Exchange, Trace } from '../api.ts';
import { CodeBlock, Explain, HttpStatus } from '../components/ui.tsx';
import { plural, secs, midCut, faultLabel } from '../lib/es.ts';
import { brief, chip, say, type SayCtx } from '../lib/say.ts';
import { ends, route } from '../lib/seq.ts';
import { langOf } from '../lib/syntax.ts';
import { tr } from '../lib/i18n.ts';
import { Inline } from '../lib/md.tsx';
import { actName, foldedSaid, Said } from './Chain.tsx';

const header = (h: Record<string, string> | undefined, name: string) => Object.entries(h ?? {}).find(([k]) => k.toLowerCase() === name)?.[1];
const WHAT: Partial<Record<Exchange['kind'], string>> = { sql: tr('Sentencia'), kafka: tr('Mensaje'), sse: tr('Flujo') };
/** «620 bytes sin capturar»: a side that carried bytes the capture did not keep (a TCP exchange, a body past the cut) */
const uncaught = (b: Exchange['req']) => (b && !b.text && !b.note && b.bytes ? tr('{bytes} bytes sin capturar', { bytes: b.bytes }) : '');

/** A body: SQL, JSON (by its type or its look) formatted, anything else as text. Masks stay marked in all of them. */
export function Body({ text, headers, kind, label }: { text: string; headers?: Record<string, string>; kind: Exchange['kind']; label: string }) {
  return <CodeBlock text={text} lang={kind === 'sql' ? 'sql' : langOf(text, header(headers, 'content-type'))} format label={label} />;
}

/** What a statement returned: its tag, its columns and the first rows (masked as a body is), and how many more there were. */
export function ResultTable({ r }: { r: NonNullable<Exchange['result']> }) {
  const n = r.rows.length + r.more;
  return (
    <div className="pg-result">
      <p className="pg-tag"><span className="mono">{r.tag ?? tr('Hecho')}</span>{r.cols.length ? <span className="faint">{n === 0 ? tr('ninguna fila') : n === 1 ? tr('1 fila') : tr('{n} filas', { n })}{r.more ? tr(', se muestran {length}', { length: r.rows.length }) : ''}</span> : null}</p>
      {r.cols.length > 0 && r.rows.length > 0 && (
        <div className="scroll-x"><table className="t pg-rows">
          <thead><tr>{r.cols.map((c, i) => <th key={i} className="mono">{c}</th>)}</tr></thead>
          <tbody>{r.rows.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j} className={`mono${v === 'NULL' ? ' faint' : ''}`} title={v}>{v}</td>)}</tr>)}</tbody>
        </table></div>
      )}
    </div>
  );
}

/** Headers as a table to read, not a block to decode: the name dim, the value in full (masks stay marked as the body has them). */
export function Headers({ h, first }: { h?: Record<string, string>; first?: string }) {
  const rows = Object.entries(h ?? {});
  if (!rows.length && !first) return null;
  return (
    <dl className="hdrs">
      {first && <><dt className="hdrs-first">{first}</dt><dd /></>}
      {rows.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd className="mono">{v}</dd></Fragment>)}
    </dl>
  );
}

/** The headers under the body, folded: they are there when wanted, not in the way of what was said. */
function Folded({ h }: { h?: Record<string, string> }) {
  const n = Object.keys(h ?? {}).length;
  if (!n) return null;
  return <details className="hdrs-fold"><summary>{tr('Cabeceras')}{' '}<span className="num faint">{n}</span></summary><Headers h={h} /></details>;
}

const note = (text: string) => <pre className="json"><span className="faint">{text}</span></pre>;

/**
 * What a hop carried and what came back: the request's payload and the response's body (a statement and its rows),
 * the headers folded under each. `reply` dims the side the cursor is not on.
 */
export function ExchangeIO({ ex, names, reply }: { ex: Exchange; names: Map<string, string>; reply?: boolean }) {
  const sql = ex.kind === 'sql';
  const [stmt, params] = sql ? (ex.req?.text ?? ex.label).split('\n-- ') : [];
  const who = (id: string) => names.get(id) ?? id;
  return (
    <div className="inspector insp-io">
      <div className={reply === true ? 'dim' : undefined}>
        <h4><ArrowUpRight />{sql ? tr('Consulta') : WHAT[ex.kind] ?? tr('Petición')}<span className="grow" /><span className="mono faint">{who(ends(ex)[0])}</span></h4>
        {sql ? <>
          <CodeBlock text={stmt} lang="sql" format label={tr('La sentencia')} />
          {params && <Headers h={Object.fromEntries([...params.matchAll(/(\$\d+) = ('(?:[^']|'')*'|NULL|[^,]+)/g)].map((m) => [m[1], m[2]]))} />}
        </> : <>
          {ex.req?.text ? <Body text={ex.req.text} headers={ex.reqHeaders} kind={ex.kind} label={tr('Cuerpo de la petición')} /> : note(ex.req?.note || uncaught(ex.req) || tr('Sin cuerpo.'))}
          <Folded h={ex.reqHeaders} />
        </>}
      </div>
      <div className={reply === false ? 'dim' : undefined}>
        <h4><ArrowDownLeft />{sql ? tr('Resultado') : tr('Respuesta')}<span className="grow" /><span className="mono faint">{who(ends(ex)[1])}</span></h4>
        {sql ? (ex.error ? <CodeBlock className="json err-ink" text={ex.error} lang="log" label={tr('Lo que respondió Postgres')} />
          : ex.result ? <ResultTable r={ex.result} />
          : <p className="empty insp-note">{ex.ok ? tr('Se ejecutó sin error.') : tr('Postgres la rechazó.')}{' '}{tr('Esta traza no trae las filas: es de antes de que el tap leyera Postgres, o la conexión iba cifrada.')}</p>)
          : ex.error ? <CodeBlock className="json err-ink" text={ex.error} lang="log" label={tr('Error')} /> : ex.res || ex.resHeaders ? <>
            {ex.res?.text ? <Body text={ex.res.text} headers={ex.resHeaders} kind={ex.kind} label={tr('Cuerpo de la respuesta')} /> : note(ex.res?.note || uncaught(ex.res) || tr('Sin cuerpo.'))}
            <Folded h={ex.resHeaders} />
          </> : <p className="empty insp-note">{ex.kind === 'kafka' ? tr('Kafka no responde: quien consume lo hace por su cuenta.') : ex.t1 === undefined ? tr('No llegó respuesta en la ventana de la prueba.') : tr('Sin cuerpo.')}</p>}
      </div>
    </div>
  );
}

/**
 * The way the message travels, drawn as it plays: every piece from the first sender to the last that served it,
 * the hop open now lit, a packet that goes there and, when it answered, comes back. Replayed on every message.
 */
export function RouteStrip({ way, at, reply, names }: { way: Exchange[]; at: number; reply: boolean; names: Map<string, string> }) {
  if (!way.length) return null;
  const name = (id: string) => names.get(id) ?? id;
  const stops = [ends(way[0])[0], ...way.map((e) => ends(e)[1])];
  const answered = way[at]?.t1 !== undefined;
  return (
    <div className={`route-strip k-${way[at]?.kind ?? 'http'}`} aria-hidden="true" key={`${way[at]?.id}${reply ? 'r' : ''}`}>
      {stops.map((p, i) => (
        <Fragment key={i}>
          {i > 0 && <span className={`rs-wire${i - 1 < at ? ' past' : i - 1 === at ? ' now' : ''}${i - 1 === at && way[at].ok === false ? ' bad' : ''}`}>
            {i - 1 === at && <i className={`rs-packet${reply ? ' back' : ''}${answered && !reply ? ' round' : ''}`} />}
          </span>}
          <span className={`rs-node${i === at || i === at + 1 ? ' on' : ''}`} title={name(p)}>{name(p)}</span>
        </Fragment>
      ))}
    </div>
  );
}

// ---------- the list ----------

/** A request as a row: its first hop and the forwards it went through (front → gateway → service), how deep it sits, and the same request again right after it. */
interface Item { e: Exchange; via: Exchange[]; d: number; noise: boolean; more: Item[] }
interface Group { key: string; act?: Act; title: string; items: Item[]; folded: string[] }
type Step = Trace['steps'][number];
/** A step and what happened in it; what happened before the first one has none. */
interface Part { step?: Step; groups: Group[] }

/** A body in a line: what it said, without its spaces. */
const line = (t?: string) => (t ? t.replace(/\s+/g, ' ').trim().slice(0, 200) : '');
function peek(e: Exchange): { up: string; down: string } {
  if (e.kind === 'sql') {
    const n = e.result ? e.result.rows.length + e.result.more : undefined;
    return { up: '', down: e.error ? line(e.error) : e.result ? `${e.result.tag ?? tr('Hecho')}${e.result.cols.length ? ` · ${n === 1 ? tr('1 fila') : tr('{n} filas', { n })}` : ''}${e.result.rows[0] ? ` · ${e.result.rows[0].join(', ')}` : ''}` : '' };
  }
  return { up: line(e.req?.text), down: line(e.error ?? e.res?.text) };
}
const sig = (it: Item) => `${it.d} ${it.e.from} ${it.e.to} ${it.e.label} ${it.via.length}`;

/** What the player can be asked from the list, when there is one behind it (a run): its actions, what it folds, its failure. */
export interface Walk {
  /** the action the player is at, and its number */
  act?: string;
  actNo: Map<string, number>;
  /** folded rows on show: all, or an action's */
  showAll: boolean;
  setShowAll: (b: boolean) => void;
  unfolded: Set<string>;
  toggleFold: (act: string) => void;
  /** an action picked, walked from, and the failure */
  onAct: (a: Act) => void;
  onWalk: (a: Act) => void;
  fail?: { at: boolean; onPick: () => void };
}

export function Journey({ trace, ctx, lanes, sel, onPick, hot, time, follow, steps, walk, beside }: {
  trace: Trace; ctx: SayCtx; lanes: Array<{ id: string; name: string }>;
  /** the exchange picked: its row is open */
  sel?: string; onPick: (id: string) => void;
  /** the exchanges happening now, lit */
  hot?: Set<string>;
  time: (t: number) => string;
  /** live: the list keeps its end in view as hops arrive, unless the person scrolled up to read */
  follow?: boolean;
  /** its steps as the list's headings, each opening what happened in it: the one the player is in, how each is said, and what goes before and after them all */
  steps?: { cur?: number; head: (s: Step, fold: { open: boolean; toggle: () => void; n: number }) => ReactNode; before?: ReactNode; after?: ReactNode };
  walk?: Walk;
  /** the message picked is shown beside: its row does not open */
  beside?: boolean;
}) {
  const ch = ctx.chain, headed = Boolean(steps), act = walk?.act;
  const names = useMemo(() => new Map(lanes.map((l) => [l.id, l.name])), [lanes]);
  const shows = (a: string) => Boolean(walk && (walk.showAll || walk.unfolded.has(a)));
  const parts = useMemo(() => {
    const ex = new Map(trace.exchanges.map((e) => [e.id, e]));
    const forwards = (id: string) => (ch.effects.get(id) ?? []).filter((k) => ch.cause.get(k)?.how === 'forward');
    // a forward that is its parent's only one is part of that parent's row
    const tail = (id: string) => { const c = ch.cause.get(id); return c?.how === 'forward' && forwards(c.parent).length === 1; };
    const through = (id: string) => { const xs = [id]; for (let f = forwards(id); f.length === 1 && xs.length < 20; f = forwards(xs.at(-1)!)) xs.push(f[0]); return xs; };
    const depth = (id: string) => { let d = 0; for (let p = ch.cause.get(id)?.parent, i = 0; p && i < 200; p = ch.cause.get(p)?.parent, i++) if (!tail(p)) d++; return d; };
    const by = new Map<string, Item[]>(), folded = new Map<string, string[]>();
    for (const e of trace.exchanges) {
      const a = ch.actOf.get(e.id) ?? '', noise = ch.noise.has(e.id);
      if (noise) (folded.get(a) ?? folded.set(a, []).get(a)!).push(e.id);
      if ((noise && !shows(a)) || tail(e.id)) continue;
      (by.get(a) ?? by.set(a, []).get(a)!).push({ e, via: through(e.id).map((id) => ex.get(id)!).filter(Boolean), d: depth(e.id), noise, more: [] });
    }
    // what set it off before what it set off, then by time; the same request right after itself is one row, ×n
    for (const [a, l] of by) {
      l.sort((x, y) => x.e.t0 - y.e.t0 || x.d - y.d);
      const kept: Item[] = [];
      for (const it of l) { const last = kept.at(-1); if (last && sig(last) === sig(it) && !it.noise) last.more.push(it); else kept.push(it); }
      by.set(a, kept);
    }
    // a step is a part, with messages or without any; an action with no step of its own is the one's it happens in
    const out: Part[] = [{ groups: [] }], at = new Map(trace.steps.map((s) => [s.n, { step: s, groups: [] as Group[] }]));
    let part = out[0];
    for (const a of ch.acts) {
      const items = by.get(a.id) ?? [];
      if (!items.length && !a.marks.length && !folded.get(a.id)?.length) continue;
      part = (a.step !== undefined && at.get(a.step)) || part;
      part.groups.push({ key: a.id, act: a, title: say({ kind: 'act', act: a }, ctx), items, folded: folded.get(a.id) ?? [] });
    }
    const none: Part = { groups: by.get('')?.length ? [{ key: '', title: tr('Sin causa visible: nadie de los que se ven lo pidió'), items: by.get('')!, folded: folded.get('') ?? [] }] : [] };
    return [...out, ...at.values(), none].filter((p) => p.groups.length || (p.step && headed));
  }, [trace, ctx, ch, headed, walk?.showAll, walk?.unfolded]); // eslint-disable-line react-hooks/exhaustive-deps -- the steps and their sayings are read from these; the helpers they call are rebuilt each render
  // the rows as they can be walked: a run of the same request, each of them when it is open
  const [same, setSame] = useState<Set<string>>(() => new Set());
  const has = (it: Item, id?: string): boolean => it.via.some((v) => v.id === id) || it.more.some((m) => has(m, id));
  const rows = (g: Group) => g.items.flatMap((it) => (it.more.length && (same.has(it.e.id) || has(it, sel)) ? [it, ...it.more] : [it]));
  const flat = useMemo(() => parts.flatMap((p) => p.groups.flatMap(rows)), [parts, same, sel]); // eslint-disable-line react-hooks/exhaustive-deps -- rows reads only same and sel, listed
  const open = flat.find((it) => it.via.some((v) => v.id === sel));
  const inPart = (p: Part) => p.groups.some((g) => (open ? g.items.some((it) => it === open || it.more.includes(open)) : act !== undefined && g.key === act));
  // a step is open when the player is in it (its message, its action or its clock), or when the person left it so
  const inStep = parts.find(inPart)?.step?.n ?? (walk?.fail?.at ? trace.failure?.step : undefined) ?? steps?.cur;
  const [left, setLeft] = useState<Map<number, boolean>>(() => new Map());
  const opened = (n: number) => left.get(n) ?? n === inStep, allOpen = trace.steps.length > 0 && trace.steps.every((s) => opened(s.n));
  // an action is open unless the person folded it; the one the player is in always is
  const [shut, setShut] = useState<Set<string>>(() => new Set());
  const actOpen = (g: Group) => !shut.has(g.key) || g.key === act || g.items.some((it) => it === open || it.more.includes(open!));

  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useEffect(() => { if (follow && atEnd.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [follow, flat.length]);
  // the row picked, or the last one happening now, in view
  const lit = flat.findLast((it) => it.via.some((v) => hot?.has(v.id)))?.e.id;
  const bar = () => box.current?.querySelector('.jr-top')?.clientHeight ?? 0;
  // a row into the list's own view: scrollIntoView moves the page too, and walking step by step lost its controls
  const nearest = (el: Element | null | undefined) => {
    const b = box.current;
    if (!b || !el) return;
    const r = el.getBoundingClientRect(), o = b.getBoundingClientRect(), top = o.top + bar();
    if (r.top < top) b.scrollTop -= top - r.top; else if (r.bottom > o.bottom) b.scrollTop += r.bottom - o.bottom;
  };
  // the step the player enters, at the top of the list; then its row, its action or its failure in view
  useEffect(() => {
    const b = box.current, el = b?.querySelector(`[data-step="${inStep}"]`), top = b?.querySelector('.jr-top');
    if (!headed || !b || !el || !top) return;
    // and again if what is over it takes another line as the page settles
    const since = performance.now(), o = new ResizeObserver(() => { if (performance.now() - since < 2000) b.scrollTop += el.getBoundingClientRect().top - b.getBoundingClientRect().top - top.clientHeight; });
    o.observe(top);
    return () => o.disconnect();
  }, [inStep, headed]);
  useEffect(() => { nearest(box.current?.querySelector('.jr-row.sel, .jr-act-h.sel, .jr-fail.sel')); }, [open?.e.id, act, walk?.fail?.at]); // eslint-disable-line react-hooks/exhaustive-deps -- it scrolls only when what is chosen changes, not on every render
  // live keeps the end in view itself, and only while the person is there: a row lit must not pull them away from what they read
  useEffect(() => { if (lit && !open && !follow) nearest(box.current?.querySelector(`[data-ex="${CSS.escape(lit)}"]`)); }, [lit]); // eslint-disable-line react-hooks/exhaustive-deps

  // under its steps it has half a page or a panel: narrower lanes leave the room to the words
  const LW = Math.max(12, Math.min(headed ? 18 : 26, Math.floor(240 / Math.max(1, lanes.length))));
  const W = lanes.length * LW;
  const lane = new Map(lanes.map((l, i) => [l.id, i * LW + LW / 2]));

  // ↑ ↓ move from row to row, and the video with them
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' || e.metaKey || e.ctrlKey || e.altKey || !flat.length) return;
    e.preventDefault();
    const i = open ? flat.indexOf(open) : -1;
    const to = flat[Math.max(0, Math.min(flat.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    onPick(to.e.id);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('.jr-row.sel .jr-hit')?.focus({ preventScroll: true }));
  };

  const row = (it: Item) => {
    const { e, via } = it;
    const last = via.at(-1)!;
    const isOpen = open === it;
    const shown = via.find((v) => v.id === sel) ?? e;
    const ok = via.every((v) => v.ok !== false);
    const status = [...via].reverse().find((v) => v.status !== undefined)?.status ?? e.status;
    const ms = e.t1 !== undefined ? e.t1 - e.t0 : undefined;
    const b = brief(e, ctx), c = ch.cause.get(e.id);
    const p = peek(last.res?.text || last.kind === 'sql' ? last : e);
    const xs = [ends(via[0])[0], ...via.map((v) => ends(v)[1])].map((id) => lane.get(id) ?? 0);
    const many = it.more.length > 0, spread = many && (same.has(e.id) || has(it, sel));
    return (
      <li key={e.id} data-ex={e.id} className={`jr-row k-${e.kind}${isOpen ? ' sel' : ''}${via.some((v) => hot?.has(v.id)) ? ' now' : ''}${ok ? '' : ' bad'}${it.noise ? ' noise' : ''}`}>
        <button type="button" className="jr-hit" {...(beside ? { 'aria-pressed': isOpen } : { 'aria-expanded': isOpen })} onClick={() => onPick(e.id)} style={{ ['--d' as string]: Math.min(it.d, 6) }}>
          <svg className="jr-way" width={W} height={30} aria-hidden="true">
            {lanes.map((l, i) => <line key={l.id} x1={i * LW + LW / 2} x2={i * LW + LW / 2} y1={0} y2={30} />)}
            {xs.every((x) => x === xs[0]) ? <circle className="jr-self" cx={xs[0] + 5} cy={15} r={5} />
              : <polyline points={xs.map((x) => `${x},15`).join(' ')} />}
            {xs.map((x, i) => <circle key={i} className={i === 0 ? 'jr-from' : i === xs.length - 1 ? 'jr-to' : 'jr-via'} cx={x} cy={15} r={i === 0 || i === xs.length - 1 ? 3.5 : 2.5} />)}
          </svg>
          <span className="jr-text">
            <span className="jr-what"><span>{b.what}</span>{b.note && <span className="faint jr-note"><Inline text={b.note} /></span>}</span>
            {(p.up || p.down) && <span className="jr-peek mono">{p.up && <span><ArrowUpRight aria-label={tr('llevó')} />{p.up}</span>}{p.down && <span className={ok ? undefined : 'err-ink'}><ArrowDownLeft aria-label={tr('recibió')} />{p.down}</span>}</span>}
          </span>
          <span className="jr-end">
            {c?.certainty === 'possible' && <span className="ct-maybe" title={chip(c, ctx)} aria-label={tr('Causa posible, no segura')}>?</span>}
            {status !== undefined ? <HttpStatus n={status} /> : !ok ? <span className="chip err">{tr('falló')}</span> : null}
            {e.fault && <span className="chip run"><Zap />{faultLabel(e.fault)}</span>}{e.mock && <span className="chip">mock</span>}
            <span className="faint num">{ms !== undefined ? secs(ms) : time(e.t0)}</span>
          </span>
        </button>
        {many && <button type="button" className="jr-many num" aria-expanded={spread} title={spread ? tr('Juntarlas') : tr('Verlas una a una')} onClick={() => setSame((x) => { const n = new Set(x); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); return n; })}>×{it.more.length + 1}</button>}
        {isOpen && !beside && (
          <div className="jr-open">
            {via.length > 1 && (
              <div className="jr-legs" role="group" aria-label={tr('Tramo')}>
                {via.map((v) => <button key={v.id} type="button" className="btn sm" aria-pressed={v === shown} onClick={() => onPick(v.id)}>{route(v, (id) => names.get(id) ?? id)}</button>)}
              </div>
            )}
            <RouteStrip way={via} at={Math.max(0, via.indexOf(shown))} reply={false} names={names} />
            <p className="jr-label mono">{shown.method ? <><b>{shown.method}</b> {shown.path ?? '/'}{shown.query ? `?${shown.query}` : ''}</> : shown.label}<span className="faint">{time(shown.t0)}{shown.t1 !== undefined ? ` · ${secs(shown.t1 - shown.t0)}` : ''}</span></p>
            <ExchangeIO ex={shown} names={names} />
          </div>
        )}
      </li>
    );
  };
  const group = (g: Group) => {
    const isOpen = !walk || actOpen(g), unfolded = shows(g.key), here = Boolean(g.act && g.key === act && !open);
    return (
      <section key={g.key} className="jr-act">
        <div className={`jr-act-h${here ? ' sel' : ''}`}>
          {walk && <button type="button" className="icon-btn jr-fold" aria-expanded={isOpen} aria-label={isOpen ? tr('Plegar la acción') : tr('Abrir la acción')} onClick={() => setShut((x) => { const n = new Set(x); if (isOpen) n.add(g.key); else n.delete(g.key); return n; })}>{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>}
          {walk && g.act ? <button type="button" className="jr-act-go" onClick={() => walk.onAct(g.act!)}><b>{actName({ act: g.act, actNo: walk.actNo.get(g.key) })}</b> · <Said text={g.title} /></button> : <span className="jr-act-go">{g.title}</span>}
          {g.act && <span className="faint num">{time(g.act.t0)}</span>}
          {g.folded.length > 0 && (walk
            ? <button type="button" className="jr-folded" aria-pressed={unfolded} disabled={walk.showAll} title={unfolded ? tr('Volver a plegarlos') : tr('Verlos en la lista')} onClick={() => walk.toggleFold(g.key)}>⋯ {foldedSaid(g.folded, ctx)}</button>
            : <span className="faint" title={tr('Recursos, avisos y saludos plegados')}>+{g.folded.length}</span>)}
          {walk && g.act && <button type="button" className="btn sm jr-walk" title={tr('Paso a paso desde aquí')} onClick={() => walk.onWalk(g.act!)}><Footprints />{tr('Paso a paso')}</button>}
        </div>
        {isOpen && g.items.length > 0 && <ul>{g.items.flatMap((it) => [row(it), ...((same.has(it.e.id) || has(it, sel)) && it.more.length ? it.more.map(row) : [])])}</ul>}
      </section>
    );
  };
  const failure = trace.failure && walk?.fail && (
    <button type="button" className={`jr-fail${walk.fail.at ? ' sel' : ''}`} onClick={walk.fail.onPick}><CircleX size={14} /><span>{tr('Aquí falla la prueba:')}{' '}{trace.failure.message.split('\n')[0]}</span></button>
  );
  const failIn = trace.failure && trace.steps.some((s) => s.n === trace.failure!.step) ? trace.failure.step : undefined;
  const possible = [...ch.cause.values()].filter((c) => c.certainty === 'possible').length;

  if (!parts.length && !steps?.after) return <div className="journey"><p className="empty">{tr('Todavía no ha pasado nada: cada acción aparece aquí con todo lo que provoca, de pieza en pieza.')}</p></div>;
  return (
    <div className="journey" ref={box} onKeyDown={keys} onScroll={(e) => { const b = e.currentTarget; atEnd.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40; }}
      role="group" aria-label={tr('Recorrido: {plural} en orden, cada una con lo que llevó y lo que recibió. Las flechas arriba y abajo pasan de una a otra.', { plural: plural(flat.length, tr('petición'), tr('peticiones')) })}>
      {steps?.before}
      <div className="jr-top">
        {walk && (
          <div className="jr-tools">
            {steps && <button type="button" className="btn sm" onClick={() => setLeft(new Map(trace.steps.map((s) => [s.n, !allOpen])))}>{allOpen ? tr('Plegar los pasos') : tr('Abrir los pasos')}</button>}
            <button type="button" className="btn sm" aria-pressed={walk.showAll} onClick={() => walk.setShowAll(!walk.showAll)}>{tr('Mostrar lo plegado')}</button>
            <span className="faint num">{[steps && plural(trace.steps.length, tr('paso'), tr('pasos')), plural(walk.actNo.size, tr('acción'), tr('acciones')), possible ? tr('{possible} con causa dudosa (?)', { possible }) : ''].filter(Boolean).join(' · ')}</span>
          </div>
        )}
        {/* each lane numbered on its own column, and what each number is, in one line beside: no names standing on end */}
        <div className="jr-names" aria-hidden="true">
          <svg width={W} height={20} className="jr-nums">{lanes.map((l, i) => <g key={l.id}><circle cx={i * LW + LW / 2} cy={10} r={Math.min(8, LW / 2 - 1)} /><text x={i * LW + LW / 2} y={13.5}>{i + 1}</text></g>)}</svg>
          <Explain id="journey-lanes" className="jr-legend">{lanes.map((l, i) => <span key={l.id} title={l.name}><b>{i + 1}</b>{midCut(l.name, 24)}</span>)}</Explain>
        </div>
      </div>
      {parts.map((p) => {
        const n = p.step?.n;
        if (!steps || !p.step || n === undefined) return <Fragment key={n ?? p.groups[0].key}>{p.step && <div className="jr-band"><b>{p.step.n}. {p.step.title}</b>{p.step.status === 'failed' && <span className="chip err">{tr('falló')}</span>}<span className="faint num">{time(p.step.t0)}</span></div>}{p.groups.map(group)}</Fragment>;
        const isOpen = opened(n);
        return (
          <section key={n} data-step={n} className={`jr-step${n === inStep ? ' cur' : ''}`}>
            <div className="jr-step-h">{steps.head(p.step, { open: isOpen, toggle: () => setLeft((l) => new Map(l).set(n, !isOpen)), n: p.groups.reduce((x, g) => x + g.items.reduce((y, it) => y + 1 + it.more.length, 0), 0) })}</div>
            {isOpen && (p.groups.length ? p.groups.map(group) : <p className="faint jr-none">{tr('Sin mensajes: la persona no pidió nada en este paso.')}</p>)}
            {isOpen && n === failIn && failure}
          </section>
        );
      })}
      {failIn === undefined && failure}
      {steps?.after}
    </div>
  );
}
