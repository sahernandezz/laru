/**
 * «Flujos»: the heart of Laru. Every flow of the application in one place, grouped by the module it belongs to, with
 * how it did, the scenario it starts from, its own environment and the two things you do with a flow: understand it
 * (open its sheet) and try it live. Picking several runs them together.
 */
import { Play, Radio, Workflow } from 'lucide-react';
import { useMemo } from 'react';
import { useApi, type EnvSummary, type FlowInfo, type KnowledgeData, type SecurityContext } from '../api.ts';
import { Dot, Skeleton, Status } from '../components/ui.tsx';
import { plural } from '../lib/es.ts';
import { href, pageOf } from '../lib/route.ts';
import { flowDot, lastWord, RunFlows, Spark, usePick } from './Flows.tsx';
import { iconOf } from '../lib/pieceMenu.ts';
import { tr } from '../lib/i18n.ts';

/** Where an abuse case's vulnerability was found, by the key it replays: its group in «Seguridad». */
const FOUND_BY: Record<string, string> = { authz: tr('Autorización'), inject: tr('Inyección'), fuzz: tr('Fuzzing'), zap: tr('ZAP'), session: tr('Sesiones y tokens'), redteam: tr('Equipo rojo'), threat: tr('Amenazas del modelo') };

/**
 * `abuse`: «Seguridad»'s own list, the abuse cases only, each grouped by what found its vulnerability; its numbers read
 * as such: a case that fails is an attack that still works.
 */
export function FlowList({ embedded, abuse: only }: { embedded?: boolean; abuse?: boolean }) {
  const kd = useApi<KnowledgeData>('/api/knowledge');
  const flows = useApi<FlowInfo[]>('/api/flows');
  const envs = useApi<EnvSummary[]>('/api/envs');
  const pick = usePick(() => []);
  // what found each abuse case's vulnerability, by the case Seguridad knows replays it (one written before cases named it too)
  const sec = useApi<SecurityContext>(only ? '/api/security' : null);
  // the abuse cases live in «Seguridad», apart from the business journeys
  const abuse = useMemo(() => new Set((kd.data?.pieces ?? []).filter((p) => p.type === 'flow' && p.kind === 'abuse').map((p) => p.id)), [kd.data]);
  const rows = useMemo(() => (flows.data ?? []).filter((f) => abuse.has(f.id) === Boolean(only)), [flows.data, abuse, only]);
  const byEnv = useMemo(() => new Map((envs.data ?? []).map((e) => [e.env, e])), [envs.data]);
  const groups = useMemo(() => {
    const parentOf = new Map((kd.data?.pieces ?? []).filter((p) => p.type === 'flow').map((p) => [p.id, p.parent]));
    const title = new Map((kd.data?.pieces ?? []).map((p) => [p.id, p]));
    const out = new Map<string, FlowInfo[]>();
    // an abuse case by what found it (the key it replays), not by the application all of them live in
    const replays = (id: string) => String(title.get(id)?.meta?.replays ?? sec.data?.replays.find((r) => r.flow === id)?.key ?? '').split(':')[0];
    for (const f of rows) { const k = only ? (FOUND_BY[replays(f.id)] ? replays(f.id) : '') : parentOf.get(f.id) ?? ''; out.set(k, [...(out.get(k) ?? []), f]); }
    return [...out].map(([id, list]) => ({ id, piece: only ? undefined : title.get(id), label: only ? FOUND_BY[id] ?? tr('Escritos a mano') : undefined, list }));
  }, [rows, kd.data, only, sec.data]);
  const n = (pred: (f: FlowInfo) => boolean) => rows.filter(pred).length;
  const failing = n((f) => flowDot(f) === 'err'), passing = n((f) => flowDot(f) === 'ok'), idle = n((f) => f.exists && flowDot(f) === 'idle'), bare = n((f) => !f.exists);

  if (flows.error) return <div className="page"><div className="notice" role="alert">{flows.error}</div></div>;
  return (
    <div className={embedded || only ? undefined : 'page wide'}>
      <div className="head">
        {only ? <div><h1>{tr('Flujos de seguridad')}</h1><p>{tr('Los casos de abuso: cada uno repite un ataque que encontró Laru (las pruebas de seguridad, el equipo rojo, el modelo de amenazas). Falla mientras la app lo deja pasar y pasa cuando lo rechaza. Ábrelo para ver su último run paso a paso, o ejecútalos juntos.')}</p></div>
          : <div>{embedded ? <h2 className="section-h">{tr('Flujos')}</h2> : <h1>{tr('Flujos')}</h1>}{!embedded && <p>{tr('Cada flujo es un recorrido de negocio que se documenta y se prueba a la vez. Ábrelo para entenderlo, pruébalo en vivo con sus datos, o ejecútalos juntos.')}</p>}</div>}
        <div className="actions">{pick.picked.size > 0 ? <RunFlows chosen={rows.filter((f) => pick.picked.has(f.slug))} envs={envs.data} /> : null}</div>
      </div>
      {!only && abuse.size > 0 && <p className="faint">{plural(abuse.size, tr('caso de abuso'), tr('casos de abuso'))} {tr('viven aparte, en Seguridad: repiten un ataque y pasan cuando la app lo rechaza.')} <a className="rowlink" href={href('security', 'replay')}>{tr('Ir a Reproducir')}</a></p>}
      {!flows.data ? <Skeleton lines={6} /> : !rows.length && only ? (
        <section className="panel"><div className="empty">{tr('Ningún caso de abuso todavía: créalos desde lo que encontró Laru en')}{' '}<a className="rowlink" href={href('security', 'replay')}>{tr('Reproducir')}</a>.</div></section>
      ) : !rows.length ? (
        <section className="panel"><div className="empty">{tr('Todavía no hay flujos. Documenta uno desde la')}{' '}<a className="rowlink" href={href('docs')}>{tr('documentación')}</a>{' '}{tr('o pídeselo a Claude con')}{' '}<code>knowledge_write</code>{' '}{tr('(type: flow).')}</div></section>
      ) : (
        <>
          <div className="stats">
            <div className="stat"><span className="k"><Workflow />{only ? tr('Casos de abuso') : tr('Flujos')}</span><span className="v">{rows.length}</span><span className="s">{bare ? tr('{bare} sin prueba escrita', { bare }) : tr('todos con prueba')}</span></div>
            <div className="stat"><span className="k"><Dot state="ok" />{only ? tr('La app los rechaza') : tr('Pasan')}</span><span className="v">{passing}</span><span className="s">{tr('en su último run')}</span></div>
            <div className="stat"><span className="k"><Dot state="err" />{only ? tr('Se reproducen') : tr('Fallan')}</span><span className="v">{failing}</span><span className="s">{failing ? (only ? tr('el ataque aún funciona, o falta escribirlo: ábrelos') : tr('ábrelos para ver dónde')) : tr('ninguno')}</span></div>
            <div className="stat"><span className="k"><Dot state="idle" />{tr('Sin ejecutar')}</span><span className="v">{idle}</span><span className="s">{tr('tienen prueba pero no han corrido')}</span></div>
          </div>
          <section className="panel" style={{ marginTop: 16 }}>
            <div className="scroll-x"><table className={`t flows${embedded ? ' compact' : ''}`}>
              <thead><tr><th className="pick" /><th>{tr('Flujo')}</th><th className="c-last">{tr('Último')}</th><th className="c-spark">{tr('Últimos 10')}</th><th>{tr('Escenario')}</th><th className="c-env">{tr('Su entorno')}</th><th className="r c-act">{tr('Acciones')}</th></tr></thead>
              {groups.map(({ id, piece, label, list }) => {
                const I = piece ? iconOf(piece) : Workflow;
                return (
                  <tbody key={id}>
                    <tr className="grp"><th colSpan={7} scope="colgroup"><I size={14} />{piece ? <a className="rowlink" href={pageOf(piece.id)}>{piece.title}</a> : label ?? tr('Sin módulo')}<span className="faint"> · {plural(list.length, tr('flujo'), tr('flujos'))}</span></th></tr>
                    {list.map((f) => {
                      const [dot, word] = lastWord(f);
                      const inst = byEnv.get(`f-${f.slug}`);
                      return (
                        <tr key={f.slug} className="clickrow" onClick={(e) => { if (!(e.target as HTMLElement).closest('a,button,input,select')) location.hash = pageOf(f.id); }}>
                          <td className="pick">{f.exists && <input type="checkbox" aria-label={tr('Elegir {title}', { title: f.title })} checked={pick.picked.has(f.slug)} onChange={() => pick.toggle(f.slug)} />}</td>
                          <td className="wrap"><a className="rowlink" href={pageOf(f.id)} style={{ fontWeight: 500 }}>{f.title}</a><div className="faint sub">{plural(f.steps.length, tr('paso'), tr('pasos'))}</div></td>
                          <td className="c-last"><Status state={dot}>{word}</Status></td>
                          <td className="c-spark"><Spark history={f.history} /></td>
                          <td>{f.scenario ? <a className="rowlink mono" href={pageOf(f.scenario)}>{f.scenario.replace(/^scn:/, '')}</a> : <span className="faint">{tr('ninguno')}</span>}</td>
                          <td className="c-env">{inst ? <a className="rowlink" href={href('envs', inst.env)}><Status state={inst.state === 'ready' ? 'ok' : inst.state === 'starting' ? 'run' : 'idle'}>{inst.state === 'ready' ? tr('listo') : inst.state === 'starting' ? tr('levantándose') : tr('parado')}</Status></a> : <span className="faint">{tr('sin aprovisionar')}</span>}</td>
                          <td className="r c-act"><span className="row-actions" style={{ justifyContent: 'flex-end' }}>
                            <a className="btn sm" href={href('docs', f.id, 't', 'live')}><Radio />{tr('Probar en vivo')}</a>
                            <a className="btn sm" href={pageOf(f.id)}><Play />{tr('Abrir')}</a>
                          </span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                );
              })}
            </table></div>
          </section>
        </>
      )}
    </div>
  );
}
