/**
 * The day, under the architecture: the environments with their addresses and the studio, the last runs, what the
 * changes since the last run touch, what disagrees between the code, the documentation and the runs, and what to review.
 */
import { AppWindow, Container, ExternalLink, History, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { EnvSummary, Indexed, KnowledgeData, Overview } from '../api.ts';
import { front } from './RunningEnvs.tsx';
import { ActionButton, Dot, type DotState } from './ui.tsx';
import {
  ago,
  ENV_STATE,
  FINDING,
  findingText,
  plural,
  RUN_DOT,
  RUN_PHASE,
  RUN_STATUS,
  secs,
  SEVERITY,
  whyText,
} from '../lib/es.ts';
import { findingHome, href, pageOf } from '../lib/route.ts';
import { Inline } from '../lib/md.tsx';
import { tr } from '../lib/i18n.ts';

/** Opens an env in the studio (pages/Live.tsx's, passed down: a component does not reach into a page). */
type Studio = (env: string) => Promise<unknown>;
const ENV_DOT: Record<string, DotState> = {
  ready: 'ok',
  starting: 'run',
  failed: 'err',
  stopped: 'idle',
  absent: 'idle',
};
const took = (r: Overview['runs'][number]) =>
  r.endedAt ? secs(Date.parse(r.endedAt) - Date.parse(r.startedAt)) : undefined;

/**
 * The open findings by type, the most first; the passive DAST's as one chip, since they are about one subject and land
 * on one panel, which says them header by header.
 */
function chipsOf(f: Overview['findings']): Array<[string, number, string[] | undefined, string]> {
  const all = Object.entries(f.byType).map(
    ([t, n]) =>
      [t, n ?? 0, f.subjects?.[t as keyof typeof f.byType], FINDING[t] ?? t] as [
        string,
        number,
        string[] | undefined,
        string,
      ],
  );
  const dast = all.filter(([t]) => t.startsWith('dast-'));
  const merged =
    dast.length > 1
      ? [
          [
            dast[0][0],
            dast.reduce((n, x) => n + x[1], 0),
            [...new Set(dast.flatMap((x) => x[2] ?? []))],
            tr('DAST pasivo'),
          ] as [string, number, string[], string],
        ]
      : dast;
  return [...all.filter(([t]) => !t.startsWith('dast-')), ...merged].sort((a, b) => b[1] - a[1]);
}

function Panel({ id, h, meta, children }: { id: string; h: ReactNode; meta: ReactNode; children: ReactNode }) {
  return (
    <section className="panel" aria-labelledby={id}>
      <header>
        <h3 id={id}>{h}</h3>
        <div className="meta">{meta}</div>
      </header>
      {children}
    </section>
  );
}

/** One env as a card: its state, how many of its services are up, and when up its ports, the studio and its front. */
function EnvCard({
  e,
  full,
  g,
  studio,
}: {
  e: Overview['envs'][number];
  full?: EnvSummary;
  g: Indexed | null;
  studio: Studio;
}) {
  const on = e.state === 'ready',
    open = on && full ? front(full, g) : undefined;
  return (
    <div className={`ov-env${on ? ' on' : ''}`}>
      <div className="ov-env-h">
        <Dot state={ENV_DOT[e.state] ?? 'idle'} />
        <a className="rowlink mono" href={href('envs', e.env)}>
          {e.env}
        </a>
        <span className="faint">{ENV_STATE[e.state] ?? e.state}</span>
      </div>
      <div
        className="ov-health"
        role="img"
        aria-label={tr('{healthy} de {services} servicios sanos', { healthy: e.healthy, services: e.services })}
      >
        {Array.from({ length: e.services }, (_, i) => (
          <i key={i} className={i < e.healthy ? 'ok' : on ? 'bad' : ''} />
        ))}
      </div>
      <div className="ov-env-f faint">
        <span>
          {e.services
            ? tr('{healthy} de {plural} sanos', {
                healthy: e.healthy,
                plural: plural(e.services, tr('servicio'), tr('servicios')),
              })
            : tr('sin servicios')}
        </span>
        <span>
          {e.source ? <span className="mono">{e.source}</span> : null}
          {e.lastReadyAt ? ` · ${ago(e.lastReadyAt)}` : ''}
        </span>
      </div>
      {/* the addresses live on the env's page: here, only how many, so a big app's card stays a card */}
      {on && full && full.addresses.length > 0 && (
        <a className="rowlink ov-env-ports" href={href('envs', e.env)}>
          {plural(full.addresses.length, tr('dirección'), tr('direcciones'))} ›
        </a>
      )}
      {on && (
        <div className="mc-env-act">
          <ActionButton icon={AppWindow} sm run={() => studio(e.env)}>
            {tr('Estudio')}
          </ActionButton>
          {open && (
            <a className="btn sm" href={open.url} target="_blank" rel="noreferrer">
              <ExternalLink />
              {tr('Abrir')} {open.service}
            </a>
          )}
        </div>
      )}
    </div>
  );
}

function EnvsPanel({ d, envs, g, studio }: { d: Overview; envs?: EnvSummary[]; g: Indexed | null; studio: Studio }) {
  return (
    <Panel
      id="mc-envs"
      h={
        <>
          <Container size={14} className="mc-h-i" />
          {tr('Entornos')}
        </>
      }
      meta={
        <a className="more" href={href('envs')}>
          {tr('Todos los entornos')}
        </a>
      }
    >
      {d.envs.length ? (
        <div className="mc-envs">
          {d.envs.map((e) => (
            <EnvCard key={e.env} e={e} full={envs?.find((x) => x.env === e.env)} g={g} studio={studio} />
          ))}
        </div>
      ) : (
        <div className="empty">
          {tr('Todavía no hay entornos. Crea el primero en')}{' '}
          <a className="rowlink" href={href('envs')}>
            {tr('Servicios y entornos')}
          </a>{' '}
          {tr('o con')} <code>laru env init local --from &lt;repo&gt;:&lt;compose&gt;</code>.
        </div>
      )}
    </Panel>
  );
}

function RunsPanel({ d }: { d: Overview }) {
  const done = d.runs.filter((r) => r.phase === 'done');
  const passed = done.filter((r) => r.status === 'passed').length,
    failed = done.filter((r) => r.status === 'failed' || r.status === 'error').length;
  const titleOf = new Map(d.flows.map((f) => [f.slug, f.title]));
  const meta = (
    <>
      {d.runs.length
        ? `${plural(passed, tr('correcto'), tr('correctos'))}, ${plural(failed, tr('con fallos'), tr('con fallos'))} · `
        : ''}
      <a className="more" href={href('runs')}>
        Runs
      </a>
    </>
  );
  return (
    <Panel id="mc-runs" h={tr('Últimos runs')} meta={meta}>
      {d.runs.length ? (
        <ul className="feed">
          {d.runs.map((r) => (
            <li key={r.id}>
              <Dot state={RUN_DOT[r.status] ?? 'idle'} />
              <a className="main rowlink" href={href('runs', r.id)} title={r.flows.join(', ')}>
                <span className="mono">#{r.id}</span>{' '}
                {r.kind === 'session'
                  ? (r.title ?? tr('Sesión en vivo'))
                  : r.flows.map((f) => titleOf.get(f) ?? f).join(', ')}
                <span className="sr-only">, {r.phase === 'done' ? RUN_STATUS[r.status] : RUN_PHASE[r.phase]}</span>
              </a>
              <span className="when num">{took(r) ?? '—'}</span>
              <span className="when">{ago(r.startedAt)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty">
          {tr('Todavía no hay runs. Ejecuta flujos desde')}{' '}
          <a className="rowlink" href={href('docs')}>
            {tr('Escenarios y flujos')}
          </a>{' '}
          {tr('o con')} <code>laru test</code>.
        </div>
      )}
    </Panel>
  );
}

function ChangesPanel({ d, affected }: { d: Overview; affected: string[] }) {
  const im = d.impact,
    whys = [...new Set((im?.flows ?? []).flatMap((f) => f.why))];
  return (
    <Panel id="mc-impact" h={tr('Tus cambios')} meta={tr('desde el último run')}>
      {!im ? (
        <div className="empty">
          {tr('No se pudo calcular: hace falta el mapa. Pulsa «Releer el código» en')}{' '}
          <a className="rowlink" href={href('repos')}>
            {tr('Proyectos')}
          </a>
          .
        </div>
      ) : (
        <p className="impact-sum">
          {im.changes
            ? plural(im.changes, tr('fichero cambiado'), tr('ficheros cambiados'))
            : tr('Ningún fichero del código cambiado')}
          {im.services.length ? (
            <>
              {tr(', en')}{' '}
              {im.services.map((s, i) => (
                <span key={s.id}>
                  {i ? ', ' : ' '}
                  <a className="rowlink mono" href={href('map', s.id)}>
                    {s.id.replace(/^svc:/, '')}
                  </a>
                </span>
              ))}
            </>
          ) : null}
          {affected.length
            ? tr('; {plural}', { plural: plural(affected.length, tr('flujo afectado'), tr('flujos afectados')) })
            : ''}
          {affected.length && whys.length === 1 ? tr(', porque {why}', { why: whyText(whys[0]) }) : ''}.
        </p>
      )}
    </Panel>
  );
}

function FindingsPanel({ d, g, k }: { d: Overview; g: Indexed | null; k?: KnowledgeData }) {
  const f = d.findings,
    high = f.errors.length;
  const home = (t: string, subjects?: string[]) =>
    findingHome(t, subjects, (id) => Boolean(g?.nodes.has(id)), k?.pieces);
  const meta = (
    <>
      {plural(f.open, tr('abierto'), tr('abiertos'))}
      {high ? ` · ${plural(high, tr('grave'), tr('graves'))}` : ''}
      {f.accepted ? ` · ${plural(f.accepted, tr('aceptado'), tr('aceptados'))}` : ''}
    </>
  );
  // the grave ones first, each a link to where it is fixed; then every open one by type
  const body = Object.keys(f.byType).length ? (
    <>
      {high > 0 && (
        <ul className="feed">
          {f.errors.map((x) => (
            <li key={x.key} className="feed-2">
              <span className={`sev ${SEVERITY[x.severity].cls}`}>
                <i />
                {SEVERITY[x.severity].label}
              </span>
              {/* a secret is said by its file's name: its whole path, on hover */}
              <a className="main rowlink" href={home(x.type, [x.subject])} title={x.type === 'secret-in-code' ? x.subject : undefined}>
                <Inline text={findingText(x)} />
              </a>
            </li>
          ))}
        </ul>
      )}
      <div className="body ov-chips">
        {chipsOf(f).map(([t, n, subjects, label]) => (
          <a key={t} className="chip" href={home(t, subjects)}>
            {label}
            <b className="num">{n}</b>
          </a>
        ))}
      </div>
    </>
  ) : (
    <div className="empty">{tr('Nada abierto: el código, la documentación y los runs coinciden.')}</div>
  );
  return (
    <Panel
      id="mc-findings"
      h={
        <>
          <TriangleAlert size={14} className="mc-h-i" />
          {tr('Desacuerdos')}
        </>
      }
      meta={meta}
    >
      {body}
    </Panel>
  );
}

/** The day: the environments, the last runs, and what the changes touch, what disagrees and what to review. */
export function DayStrip({
  d,
  envs,
  g,
  k,
  affected,
  studio,
}: {
  d: Overview;
  envs?: EnvSummary[];
  g: Indexed | null;
  k?: KnowledgeData;
  affected: string[];
  studio: Studio;
}) {
  return (
    <div className="mc-day">
      <EnvsPanel d={d} envs={envs} g={g} studio={studio} />
      <RunsPanel d={d} />
      <div className="mc-day-c">
        <ChangesPanel d={d} affected={affected} />
        <FindingsPanel d={d} g={g} k={k} />
        {d.stale.length > 0 && (
          <Panel
            id="mc-stale"
            h={
              <>
                <History size={14} className="mc-h-i" />
                {tr('Por revisar')}
              </>
            }
            meta={tr('su código anclado cambió')}
          >
            <ul className="feed">
              {d.stale.map((s) => (
                <li key={s.id}>
                  <a className="main rowlink" href={pageOf(s.id)}>
                    {s.title}
                  </a>
                  <span className="mono faint">{s.id}</span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </div>
  );
}
