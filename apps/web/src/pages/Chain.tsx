/**
 * «Este mensaje»: the card of the stop the player is at (what it does, what caused it and what it caused), and the words
 * «Recorrido» says the chain with. It reads one cursor, the player's, and moves it only through `go`.
 */
import { ArrowLeft, ArrowRight, CircleCheck, CircleX, Footprints, ListOrdered, MessagesSquare, Timer } from 'lucide-react';
import { Fragment, useMemo, type ReactNode } from 'react';
import type { Act, Noise } from '@laru/trace/chain';
import type { Exchange } from '@laru/trace/trace';
import type { LogLine, Step } from '../api.ts';
import { Code, Level } from '../components/ui.tsx';
import { plural, secs } from '../lib/es.ts';
import { actFacts, at, brief, chip, failCount, markSaid, say, sayCause, saidParts, statusText, type SayCtx } from '../lib/say.ts';
import { actSpan, clock, ends, hopLogs, route, stepOf, type SeqLayout, type Stop } from '../lib/seq.ts';
import { tr } from '../lib/i18n.ts';


/** Where the cursor is, in words: «Acción 3 de 7 · mensaje 4 de 41 · paso 2». */
export interface Where { act?: Act; actNo?: number; acts: number; m?: number; n?: number; step?: Step; fail?: boolean; /** nothing at the cursor */ none?: boolean }
export const actName = (w: Pick<Where, 'act' | 'actNo' | 'fail' | 'none'>) => (w.fail ? tr('El fallo') : w.none ? tr('Ningún mensaje') : !w.act ? tr('Sin causa visible') : w.act.id === 'preparacion' ? tr('Preparación') : tr('Acción {actNo}', { actNo: w.actNo }));

/** The folded rows of an act in a line: «10 recursos, canal de avisos, 3 «connected»». */
export function foldedSaid(ids: string[], ctx: SayCtx): string {
  const ex = new Map(ctx.trace.exchanges.map((e) => [e.id, e]));
  const by = new Map<Noise, string[]>();
  for (const id of ids) { const n = ctx.chain.noise.get(id); if (n) (by.get(n) ?? by.set(n, []).get(n)!).push(id); }
  const out: string[] = [];
  const assets = (by.get('asset') ?? []).reduce((s, id) => s + (ex.get(id)?.asset ?? 0), 0);
  if (assets) out.push(plural(assets, tr('recurso'), tr('recursos')));
  if (by.get('stream')?.length) out.push(tr('canal de avisos'));
  const hellos = Map.groupBy(by.get('hello') ?? [], (id) => ex.get(id)!.label.replace(/^evento /, ''));
  for (const [name, xs] of hellos) out.push(`${xs.length} «${name}»`);
  if (by.get('preflight')?.length) out.push(plural(by.get('preflight')!.length, tr('preflight'), tr('preflights')));
  if (by.get('foreign')?.length) out.push(plural(by.get('foreign')!.length, tr('ajeno'), tr('ajenos')));
  return out.join(', ');
}

// ---------- the colour of what is said ----------

/**
 * A sentence with its names coloured: a name between «» green, as the string it is in the test's code (the field the
 * person typed in, the button it pressed, an entity), a request as its method and path. The words are the sentence's.
 */
export function Said({ text }: { text: string }) {
  return <>{saidParts(text).map((p, i) => (p.kind === 'name' ? <span key={i} className="said-name">{p.text}</span>
    : p.kind === 'path' ? <span key={i} className="mono said-req">{p.method && <><span className={`m-${p.method.toLowerCase()}`}>{p.method}</span> </>}{p.text}</span>
    : p.text))}</>;
}

/** Who to whom: the names, the arrows quiet, the last one (who it reached) brightest. An event's arrows are dashed. */
function Route({ ids, ctx, dashed }: { ids: string[]; ctx: SayCtx; dashed?: boolean }) {
  return <span className="mono rt">{ids.map((id, i) => <Fragment key={i}>{i > 0 && <span className="rt-a">{dashed ? ' ⇢ ' : ' → '}</span>}<span className={i === ids.length - 1 ? 'rt-to' : undefined}>{ctx.name(id)}</span></Fragment>)}</span>;
}
const routeOf = (e: Exchange, ctx: SayCtx, more: string[] = []) => <Route ids={[...ends(e), ...more]} ctx={ctx} dashed={e.kind === 'sse' || e.kind === 'kafka'} />;

/** A message by its label as captured, coloured as the code it is: a request line, a statement, a topic in its kind's colour. */
function Label({ e }: { e: Exchange }) {
  return e.kind === 'http' || e.kind === 'sql' ? <span className="mono what"><Code text={e.label} lang={e.kind} /></span> : <span className={`mono what what-verb k-${e.kind}`}>{e.label}</span>;
}

// ---------- «Este mensaje» ----------

interface CardProps {
  ctx: SayCtx;
  layout: SeqLayout;
  cur: Stop | null;
  go: (s: Stop) => void;
  where: Where;
  logs: LogLine[];
  onLogs: () => void;
  /** clock mode: walking from an act starts here */
  onWalk?: (s: Stop) => void;
}

const MAX_EFFECTS = 5;

/**
 * The act over time, a lane for each participant it reached: each message a bar from its start to its end in the colour
 * of its kind (a failed one striped red, what is folded faint) and the person's actions as green marks on top, the
 * message at the cursor ringed. A drawing for the eye: the chain and the lists say the same in words, and a bar clicked
 * opens its message.
 */
function ActLine({ act, ctx, layout, sel, go, reqOf }: { act: Act; ctx: SayCtx; layout: SeqLayout; sel?: string; go: (s: Stop) => void; reqOf: (id: string) => Stop }) {
  const all = useMemo(() => ctx.trace.exchanges.filter((e) => ctx.chain.actOf.get(e.id) === act.id), [ctx, act]);
  // the scale is what the act did: a stream left open (folded) to the end of the run would squash it into a corner
  const [t0, t1] = actSpan(act, all, (id) => ctx.chain.noise.has(id));
  const mine = all.filter((e) => e.t0 <= t1);
  if (!mine.length) return null;
  const span = Math.max(t1 - t0, 1), x = (t: number) => `${((t - t0) / span) * 100}%`;
  const lanes = layout.lanes.filter((l) => mine.some((e) => ends(e)[1] === l.id));
  const guides = act.marks.map((m, i) => <i key={`g${i}`} className="tl-guide" style={{ left: x(m.t0) }} />);
  return (
    <div className="tl" aria-hidden="true">
      {act.marks.length > 0 && (
        <div className="tl-lane tl-person"><span className="tl-name">{tr('La persona')}</span>
          <span className="tl-track">{act.marks.map((m, i) => <i key={i} className="tl-mark" style={{ left: x(m.t0) }} title={`${clock(m.t0)} ${markSaid(m, act, ctx)}`} />)}</span>
        </div>
      )}
      {lanes.map((l) => (
        <div key={l.id} className={`tl-lane${mine.some((e) => e.id === sel && ends(e)[1] === l.id) ? ' on' : ''}`}><span className="tl-name">{l.name}</span>
          <span className="tl-track">{guides}{mine.filter((e) => ends(e)[1] === l.id).map((e) => (
            <span key={e.id} className={['tl-bar', `k-${e.kind}`, !e.ok && 'bad', ctx.chain.noise.has(e.id) && 'noise', (e.t1 ?? e.t0) > t1 && 'cut', e.id === sel && 'sel'].filter(Boolean).join(' ')}
              style={{ left: x(e.t0), width: x(t0 + Math.min(e.t1 ?? e.t0, t1) - e.t0) }} title={`${route(e, ctx.name)} · ${brief(e, ctx).what}${e.t1 !== undefined ? ` · ${secs(e.t1 - e.t0)}` : ''}${e.ok ? '' : ` · ${tr('falló')}`}`}
              onClick={() => go(reqOf(e.id))} />
          ))}</span>
        </div>
      ))}
      <div className="tl-lane tl-axis num"><span /><span className="tl-ticks"><span>{at(t0)}</span><span>{secs(span)}</span><span>{at(t1)}</span></span></div>
    </div>
  );
}

const MAX_ROOTS = 6;
/** What an act sent first: the same request once with how many times, the folded ones (assets, preflights) only counted, at most 6. */
function Roots({ ids, ctx, ex, open, link }: { ids: string[]; ctx: SayCtx; ex: Map<string, Exchange>; open: (id: string) => void; link: (id: string) => ReactNode }) {
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    if (ctx.chain.noise.has(id)) continue;
    const e = ex.get(id)!, key = `${route(e, ctx.name)} ${e.label}`;
    groups.set(key, [...(groups.get(key) ?? []), id]);
  }
  const all = [...groups.values()], quiet = ids.filter((id) => ctx.chain.noise.has(id)).length;
  return (
    <ul className="sc-list">
      {all.slice(0, MAX_ROOTS).map((g) => <li key={g[0]}><button type="button" className="ex-go" onClick={() => open(g[0])}>{g.length > 1 && <><span className="ct-n num">×{g.length}</span> </>}{link(g[0])}</button></li>)}
      {(all.length > MAX_ROOTS || quiet > 0) && <li className="faint">{[all.length > MAX_ROOTS && tr('{n} más', { n: all.length - MAX_ROOTS }), quiet > 0 && tr('{n} plegados (recursos, preflight)', { n: quiet })].filter(Boolean).join(' · ')}</li>}
    </ul>
  );
}

/** What the cursor is at, said: the stop's sentence, where it sits, what caused it and what it caused. */
export function StepCard({ ctx, layout, cur, go, where, logs, onLogs, onWalk }: CardProps) {
  const ch = ctx.chain;
  const ex = useMemo(() => new Map(ctx.trace.exchanges.map((e) => [e.id, e])), [ctx]);
  const reqOf = (id: string): Stop => ({ kind: 'row', i: layout.rows.findIndex((r) => r.ex.id === id && !r.reply) });
  const link = (id: string) => { const e = ex.get(id)!; return <>{routeOf(e, ctx)} <Label e={e} /></>; };
  const head = (t: number) => (
    <p className="sc-where">
      <b>{actName(where)}</b>
      {where.m ? <span className="sc-fact"><MessagesSquare />{tr('mensaje {m} de {n}', { m: where.m, n: where.n })}</span> : where.act ? <span className="sc-fact"><MessagesSquare />{plural(where.n ?? 0, tr('mensaje'), tr('mensajes'))}</span> : null}
      <span className="sc-fact num"><Timer />{at(t)}</span>
      {where.step && <span className="sc-fact"><ListOrdered />{tr('paso {n} del flujo', { n: where.step.n })}</span>}
    </p>
  );
  const line = where.act && <ActLine act={where.act} ctx={ctx} layout={layout} sel={cur?.kind === 'row' ? layout.rows[cur.i]?.ex.id : undefined} go={go} reqOf={reqOf} />;
  if (!cur) return <p className="empty">{tr('Elige un mensaje en el diagrama, un nodo de la cadena, un paso o una fila de Red: aquí se dice qué hace, quién lo provocó y qué provocó.')}</p>;

  if (cur.kind === 'fail') {
    const lines = say(cur, ctx).split('\n');
    return <div className="step-card">{lines.map((l, i) => <p key={i} className={i ? 'sc-line' : 'sc-say err-ink'}>{l}</p>)}</div>;
  }

  if (cur.kind === 'act') {
    const a = cur.act, f = actFacts(a, ctx);
    return (
      <div className="step-card">
        {head(a.t0)}
        <p className="sc-say"><Said text={say(cur, ctx)} /></p>
        {line}
        <p className="sc-facts">
          {f.services.length > 0 && <span className="sc-thru">{tr('Recorre')}{f.services.map((s) => <span key={s} className="sc-node mono">{ctx.name(s)}</span>)}</span>}
          {f.said.map((x, i) => <span key={i}><Said text={x} /></span>)}
          <span className={f.bad ? 'sc-bad' : 'sc-ok'}>{f.bad ? <CircleX /> : <CircleCheck />}{failCount(f.bad)}</span>
        </p>
        {a.marks.length > 0 && (
          <dl className="sc-dl"><dt>{tr('Marcas')}</dt><dd><ol className="sc-marks">{a.marks.map((m, i) => <li key={i}><span className="sc-t num">{clock(m.t0)}</span><span><Said text={markSaid(m, a, ctx)} />{m.target ? <code className="sc-code"><Code text={m.target} lang="ts" /></code> : null}</span></li>)}</ol></dd></dl>
        )}
        <dl className="sc-dl"><dt>{tr('Empieza por')}</dt><dd>{a.roots.length ? <Roots ids={a.roots} ctx={ctx} ex={ex} open={(id) => go(reqOf(id))} link={link} /> : <span className="faint">{tr('No sale ninguna petición.')}</span>}</dd></dl>
        {onWalk && <button type="button" className="btn sm" onClick={() => onWalk(cur)}><Footprints />{tr('Recorrer paso a paso')}</button>}
      </div>
    );
  }

  const r = layout.rows[cur.i];
  if (!r) return null;
  const e = r.ex, c = ch.cause.get(e.id);
  const effects = ch.effects.get(e.id) ?? [];
  const lines = hopLogs(e, logs);
  const services = [...new Set(lines.map((l) => l.service))];
  const both = (e.kind === 'http' || e.kind === 'ws') && !e.asset && e.t1 !== undefined;
  const reqI = layout.rows.findIndex((x) => x.ex.id === e.id && !x.reply), resI = layout.rows.findIndex((x) => x.ex.id === e.id && x.reply);
  return (
    <div className="step-card">
      {head(r.t)}
      <p className="sc-say"><Said text={say(cur, ctx)} /></p>
      {line}
      <div className="sc-links">
        {(c || where.act) && <button type="button" className="ex-go" onClick={() => go(c ? reqOf(c.parent) : { kind: 'act', act: where.act! })} title={sayCause(e, ctx)}><ArrowLeft /> {c ? link(c.parent) : actName(where)}{c?.certainty === 'possible' && <span className="ct-maybe" title={chip(c, ctx)}>?</span>}</button>}
        {effects.slice(0, MAX_EFFECTS).map((id) => <button key={id} type="button" className="ex-go" onClick={() => go(reqOf(id))}><ArrowRight /> {link(id)}</button>)}
        {effects.length > MAX_EFFECTS && <span className="faint">{tr('… y')}{' '}{effects.length - MAX_EFFECTS}{' '}{tr('más')}</span>}
      </div>
      {both ? (
        <div className="sc-rr" role="group" aria-label={tr('Petición y respuesta (R salta entre ellas)')}>
          <button type="button" className="btn sm" aria-pressed={!r.reply} onClick={() => go({ kind: 'row', i: reqI })}>{tr('Petición')}{' '}<Label e={e} /></button>
          <button type="button" className="btn sm" aria-pressed={r.reply} onClick={() => go({ kind: 'row', i: resI })}>{tr('Respuesta')}{' '}<span className="mono">{e.status !== undefined ? statusText(e.status) : e.error ?? tr('sin respuesta')} · {secs(e.t1! - e.t0)}</span></button>
        </div>
      ) : null}
      <details className="sc-logs">
        <summary>{lines.length ? tr('Logs de {join} en este salto ({length})', { join: services.join(' y '), length: lines.length }) : tr('Ningún log de estos servicios en este salto')}</summary>
        {lines.map((l) => <div key={l.id} className="sc-log"><span className="faint num">{at(l.t)}</span><Level lv={l.level} /><span className="mono">{l.line}</span></div>)}
        <button type="button" className="btn sm" onClick={onLogs}>{tr('Ver todos en Logs')}</button>
      </details>
    </div>
  );
}

/** The step a stop belongs to, and its act and counters, for the card and the transport. */
export function whereOf(cur: Stop | null, ctx: SayCtx, layout: SeqLayout, walkRows: number[], actNo: Map<string, number>, steps: Step[], t: number): Where {
  const ch = ctx.chain;
  const acts = actNo.size;
  const step = stepOf(steps, t);
  if (!cur || cur.kind === 'fail') return { acts, step, fail: cur?.kind === 'fail', none: !cur };
  const id = cur.kind === 'act' ? cur.act.id : ch.actOf.get(layout.rows[cur.i]?.ex.id ?? '');
  const act = cur.kind === 'act' ? cur.act : ch.acts.find((a) => a.id === id);
  if (!act) return { acts, step };
  const mine = walkRows.filter((i) => ch.actOf.get(layout.rows[i].ex.id) === act.id);
  const m = cur.kind === 'row' ? mine.indexOf(cur.i) + 1 || undefined : undefined;
  return { act, actNo: actNo.get(act.id), acts, m, n: mine.length, step };
}

