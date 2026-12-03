/**
 * «Flujos»: the flows, what they prove and trying them live, as one section. On top how it stands: the flows' last
 * runs, the criteria they prove and the sessions going on now. Then each module with its flows, each flow with the
 * criteria it proves and the way to try it live, and under them what that module still has no flow for. The scenarios
 * the flows start from close it.
 */
import { CircleDashed, Plus, Radio, Workflow } from 'lucide-react';
import { useMemo } from 'react';
import { useApi, type EnvSummary, type FlowInfo, type KnowledgeData, type RunInfo, type TraceRow } from '../api.ts';
import { Donut, type Tone } from '../components/Live.tsx';
import { Lead, Skeleton } from '../components/ui.tsx';
import { plural } from '../lib/es.ts';
import { iconOf } from '../lib/pieceMenu.ts';
import { href, pageOf } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';
import { flowDot, lastWord, RunFlows, Spark, usePick } from './Flows.tsx';
import { Scenarios } from './Scenarios.tsx';

/** A criterion's state as a tone: proven green, failing red, anything else (not run, no flow) grey. */
const critTone = (r: TraceRow): Tone => (r.status === 'proven' ? 'ok' : r.status === 'failing' ? 'err' : 'idle');
/** The gaps a module shows before «and N more»: what it lacks is a list to act on, not to scroll. */
const GAPS = 4;

export function FlowsHub({ k }: { k: KnowledgeData }) {
  const flows = useApi<FlowInfo[]>('/api/flows');
  const trace = useApi<TraceRow[]>('/api/traceability');
  const runs = useApi<RunInfo[]>('/api/runs');
  const envs = useApi<EnvSummary[]>('/api/envs');
  const pick = usePick(() => []);
  const app = k.pieces.find((p) => p.type === 'application');
  // the abuse cases live in «Seguridad», apart from the business journeys
  const abuse = useMemo(() => new Set(k.pieces.filter((p) => p.type === 'flow' && p.kind === 'abuse').map((p) => p.id)), [k.pieces]);
  const rows = useMemo(() => (flows.data ?? []).filter((f) => !abuse.has(f.id)), [flows.data, abuse]), crit = useMemo(() => trace.data ?? [], [trace.data]);
  const live = (runs.data ?? []).filter((r) => r.kind === 'session' && r.phase !== 'done');

  // each module (or Spec) with its flows and what it still has no flow for, the ones that fail first
  const groups = useMemo(() => {
    const byId = new Map(k.pieces.map((p) => [p.id, p]));
    const out = new Map<string, { flows: FlowInfo[]; gaps: TraceRow[] }>();
    const at = (id: string) => out.get(id) ?? (out.set(id, { flows: [], gaps: [] }), out.get(id)!);
    for (const f of rows) at(byId.get(f.id)?.parent ?? '').flows.push(f);
    for (const r of crit) if (!r.flow) at(r.piece).gaps.push(r);
    const worst = (g: { flows: FlowInfo[] }) => (g.flows.some((f) => flowDot(f) === 'err') ? 0 : 1);
    return [...out].map(([id, g]) => ({ id, piece: byId.get(id), ...g })).sort((a, b) => worst(a) - worst(b));
  }, [rows, crit, k.pieces]);
  const proves = useMemo(() => Map.groupBy(crit.filter((r) => r.flow), (r) => r.flow!), [crit]);

  const dots = rows.map(flowDot), count = (s: string) => dots.filter((d) => d === s).length;
  const tones = crit.map(critTone), tally = (t: Tone) => tones.filter((x) => x === t).length;
  const noFlow = crit.filter((r) => !r.flow).length;

  if (flows.error) return <div className="notice" role="alert">{flows.error}</div>;
  return (
    <>
      <div className="head">
        <div>
          <h1>{tr('Flujos')}</h1>
          <Lead short={tr('Si cada recorrido pasa, qué prueba y cómo probarlo tú')}>{tr('Cada flujo es un recorrido de negocio que se documenta y se prueba a la vez: aquí su último resultado, los criterios de aceptación y casos de uso que prueba, lo que falta por probar y cómo recorrerlo tú mismo en vivo.')}</Lead>
        </div>
        <div className="actions">{pick.picked.size > 0 && <RunFlows chosen={rows.filter((f) => pick.picked.has(f.slug))} envs={envs.data} />}<a className="btn" href={href('live')}><Radio />{tr('Probar en vivo')}</a></div>
      </div>

      <div className="fh-band">
        <section className="fh-card">
          <span className="k"><Workflow aria-hidden="true" />{tr('Flujos')}</span>
          <span className="v"><Donut size={30} parts={[{ tone: 'ok', n: count('ok') }, { tone: 'err', n: count('err') }]} total={rows.length} /><b className="num">{count('ok')} / {rows.length}</b></span>
          <span className="s">{count('err') ? plural(count('err'), tr('falla'), tr('fallan')) : count('idle') ? tr('{n} sin ejecutar', { n: count('idle') }) : tr('todos pasan')}</span>
        </section>
        <section className="fh-card">
          <span className="k"><CircleDashed aria-hidden="true" />{tr('Trazabilidad')}</span>
          <span className="v"><Donut size={30} parts={[{ tone: 'ok', n: tally('ok') }, { tone: 'err', n: tally('err') }]} total={crit.length} /><b className="num">{tally('ok')} / {crit.length}</b></span>
          <span className="s">{crit.length ? <>{tr('criterios probados')}{noFlow ? ` · ${tr('{n} sin flujo', { n: noFlow })}` : ''} · <a className="rowlink" href={app ? href('docs', app.id, 't', 'trace') : href('docs')}>{tr('ver la matriz')}</a></> : tr('ningún criterio escrito')}</span>
        </section>
        <section className={`fh-card${live.length ? ' on' : ''}`}>
          <span className="k"><Radio aria-hidden="true" />{tr('En vivo')}</span>
          <span className="v">{live.length ? <span className="fh-pulse" aria-hidden="true" /> : null}<b className="num">{live.length}</b></span>
          <span className="s">{live.length ? live.slice(0, 2).map((r, i) => <span key={r.id}>{i ? ' · ' : ''}<a className="rowlink" href={href('live', r.id)}>{r.title ?? tr('Sesión {id}', { id: r.id })}</a></span>) : <>{tr('ninguna sesión en curso')} · <a className="rowlink" href={href('live')}>{tr('empezar una')}</a></>}</span>
        </section>
      </div>

      {abuse.size > 0 && <p className="faint">{plural(abuse.size, tr('caso de abuso'), tr('casos de abuso'))} {tr('viven aparte, en Seguridad: repiten un ataque y pasan cuando la app lo rechaza.')} <a className="rowlink" href={href('security', 'replay')}>{tr('Ir a Reproducir')}</a></p>}
      {!flows.data || !trace.data ? <Skeleton lines={6} /> : groups.map(({ id, piece, flows: list, gaps }) => {
        const I = piece ? iconOf(piece) : Workflow, mine = crit.filter((r) => r.piece === id);
        return (
          <section key={id || 'none'} className="panel fh-group">
            <header>
              <h3><I size={16} aria-hidden="true" />{piece ? <a className="rowlink" href={pageOf(piece.id)}>{piece.title}</a> : tr('Sin módulo')}</h3>
              <div className="meta faint">
                {list.length > 0 && plural(list.length, tr('flujo'), tr('flujos'))}
                {mine.length > 0 && <span className="fh-crit"><Donut size={16} parts={[{ tone: 'ok', n: mine.filter((r) => critTone(r) === 'ok').length }, { tone: 'err', n: mine.filter((r) => critTone(r) === 'err').length }]} total={mine.length} />{tr('{n} de {all} criterios probados', { n: mine.filter((r) => r.status === 'proven').length, all: mine.length })}</span>}
              </div>
            </header>
            <ul className="fh-flows">
              {list.map((f) => {
                const [dot, word] = lastWord(f), why = proves.get(f.id) ?? [];
                return (
                  <li key={f.slug} className={`fh-flow t-${dot}`}>
                    {f.exists ? <input type="checkbox" aria-label={tr('Elegir {title}', { title: f.title })} checked={pick.picked.has(f.slug)} onChange={() => pick.toggle(f.slug)} /> : <span />}
                    <span className="fh-name"><a className="rowlink" href={pageOf(f.id)}>{f.title}</a><span className="faint">{plural(f.steps.length, tr('paso'), tr('pasos'))}{f.scenario ? ` · ${tr('desde {s}', { s: f.scenario.replace(/^scn:/, '') })}` : ''}</span></span>
                    <span className="fh-proves" title={why.map((r) => `• ${r.criterion}`).join('\n') || undefined}>{why.length ? plural(why.length, tr('criterio'), tr('criterios')) : <span className="faint">—</span>}</span>
                    <Spark history={f.history} />
                    <span className={`fh-last t-${dot}`}>{word}</span>
                    <a className="btn sm" href={href('docs', f.id, 't', 'live')}><Radio />{tr('En vivo')}</a>
                  </li>
                );
              })}
              {gaps.slice(0, GAPS).map((r, i) => (
                <li key={`gap${i}`} className="fh-gap">
                  <CircleDashed aria-hidden="true" />
                  <span className="fh-name"><span>{r.criterion}</span><span className="faint">{r.from === 'usecases' ? tr('Caso de uso sin flujo') : tr('Criterio sin flujo')}</span></span>
                  <a className="btn sm" href={href('docs', 'new', 'flow', id || app?.id || '-')}><Plus />{tr('Crear flujo')}</a>
                </li>
              ))}
              {gaps.length > GAPS && <li className="fh-more"><a className="rowlink" href={app ? href('docs', app.id, 't', 'trace') : href('docs')}>{tr('y {n} más sin flujo', { n: gaps.length - GAPS })}</a></li>}
            </ul>
          </section>
        );
      })}

      <div style={{ height: 24 }} />
      <Scenarios embedded />
    </>
  );
}
