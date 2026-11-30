/** Operating the application on its pieces' pages: a runbook against the map and Laru, a postmortem's actions against what became of them. */
import { useApi, type ActionState, type RunbookCheck } from '../api.ts';
import { Origin, Skeleton } from '../components/ui.tsx';
import { plural, PROGRESS } from '../lib/es.ts';
import { tr } from '../lib/i18n.ts';
import { pageOf } from '../lib/route.ts';
import { titles } from '../lib/titles.ts';

/** What a runbook names, by kind: the pieces it links apart from the names it writes in code, so the two never read as one list. */
const NAMED: Record<string, string> = { link: tr('Piezas'), command: tr('Comandos'), env: tr('Entornos'), service: tr('Servicios'), variable: tr('Variables'), topic: tr('Temas'), table: tr('Tablas'), store: tr('Almacenes'), external: tr('Externos') };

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
          <div className="need-groups">{[...new Set(r.items.map((i) => i.kind))].map((kind) => (
            <div key={kind}><span className="faint">{NAMED[kind] ?? kind}</span><span className="chips-inline">{[...r.missing, ...r.items.filter((i) => i.ok)].filter((i) => i.kind === kind).map((i) => i.kind === 'link'
              ? <a key={i.name} className={`chip ${i.ok ? 'ok' : 'err'}`} href={pageOf(i.name)} title={i.name}>{titles.get(i.name) ?? i.name}</a>
              : <span key={i.name} className={`chip ${i.ok ? 'ok' : 'err'}`}>{i.name}</span>)}</span></div>
          ))}</div>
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
      <p className="api-note"><span>{tr('Una acción que lleva una Spec está hecha cuando la Spec lo está, por sus flujos; otra, cuando su columna Hecha dice')} <code>yes</code>.</span></p>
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
