/** Operating the application on its pieces' pages: a runbook against the map and Laru, a postmortem's actions against what became of them. */
import { useApi, type ActionState, type RunbookCheck } from '../api.ts';
import { Origin, Skeleton } from '../components/ui.tsx';
import { plural, PROGRESS } from '../lib/es.ts';
import { tr } from '../lib/i18n.ts';
import { pageOf } from '../lib/route.ts';

const NAMED: Record<string, string> = { link: tr('pieza enlazada'), command: tr('comando'), env: tr('entorno'), service: tr('servicio'), variable: tr('variable'), topic: tr('tema'), table: tr('tabla'), store: tr('almacén'), external: tr('sistema externo') };

/** Each name a runbook gives, and whether the map and Laru still have it: what no longer exists first. Nothing for a guide that is no runbook. */
export function RunbookLive({ id }: { id: string }) {
  const r = useApi<RunbookCheck | null>(`/api/runbook?id=${encodeURIComponent(id)}`).data;
  if (r === null) return null;
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="rb-h">
      <header><h3 id="rb-h">{tr('Verificado contra el mapa')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <p className="api-note">{tr('Cada nombre que da el runbook, contra lo que tienen ahora el mapa y Laru: las piezas que enlaza, los comandos de laru que corre, los entornos en los que actúa y los servicios, variables, temas, tablas y almacenes que nombra en código.')}</p>
      {!r ? <div className="body"><Skeleton lines={2} /></div> : !r.items.length ? <div className="empty">{tr('No nombra nada que se pueda comprobar.')}</div> : (
        <div className="body">
          <p>{r.missing.length ? <b>{plural(r.missing.length, tr('nombre ya no existe'), tr('nombres ya no existen'))}</b> : tr('Todo lo que nombra existe.')}</p>
          <span className="chips-inline">{[...r.missing, ...r.items.filter((i) => i.ok)].map((i) => <span key={`${i.kind}:${i.name}`} className={`chip ${i.ok ? 'ok' : 'err'}`} title={NAMED[i.kind]}>{i.name}</span>)}</span>
        </div>
      )}
    </section>
  );
}

/** A postmortem's actions with what became of each: done, open or overdue, and where the Spec that carries it stands. */
export function PostmortemLive({ id }: { id: string }) {
  const rows = useApi<ActionState[]>(`/api/postmortem?id=${encodeURIComponent(id)}`).data;
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="pm-h">
      <header><h3 id="pm-h">{tr('Lo que fue de sus acciones')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <p className="api-note">{tr('Una acción que lleva una Spec está hecha cuando la Spec lo está, por sus flujos; otra, cuando su columna Hecha dice yes.')}</p>
      {!rows ? <div className="body"><Skeleton lines={2} /></div> : !rows.length ? <div className="empty">{tr('Sin acciones.')}</div> : (
        <div className="scroll-x"><table className="t">
          <thead><tr><th>{tr('Acción')}</th><th>{tr('Responsable')}</th><th>{tr('Fecha')}</th><th>{tr('Estado')}</th></tr></thead>
          <tbody>{rows.map((a, n) => (
            <tr key={n}>
              <td className="two">{a.action}</td>
              <td className="two">{a.owner ?? '—'}</td>
              <td className="two mono">{a.due ?? '—'}</td>
              <td className="two"><span className={`chip ${a.done ? 'ok' : a.overdue ? 'err' : 'warn'}`}>{a.done ? tr('Hecha') : a.overdue ? tr('Vencida') : tr('Abierta')}</span>
                {a.link && (a.link.startsWith('sp:') ? <a className="sub" href={pageOf(a.link)}>{a.link}{a.spec ? ` · ${a.spec === 'missing' ? tr('sin escribir') : PROGRESS[a.spec]}` : ''}</a> : <span className="sub">{a.link}</span>)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  );
}
