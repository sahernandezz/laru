/**
 * Environments: what runs, where to reach it and what it says. The service runs ups and downs detached, so the
 * screen follows two streams (the env's events and its masked logs) and polls the status while an operation runs.
 */
import { FidelityTable } from './Sheets.tsx';
import { openStudio } from './Live.tsx';
import { AppWindow, ArrowLeftRight, ArrowDown, CircleX, Database, FlaskConical, GitBranch, Globe, Hammer, Laptop, Play, Plus, RotateCcw, Square, Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, useApi, type Address, type Admission, type DestroyReport, type EnvDetail, type EnvEvent, type EnvSummary, type JointProposal, type RepoStatus, type ServiceStatus, type WorkspaceRow, apiUrl, type Indexed } from '../api.ts';
import { ActionButton, Code, CodeBlock, CopyButton, Dialog, Dot, Lead, Level, MoreMenu, PathChip, Segmented, Skeleton, Status, toast, type DotState } from '../components/ui.tsx';
import { askFirst, Cancelled } from '../lib/ask.ts';
import { admissionText, BUILT, envState, HEALTH, laruLine, MODE, PHASE, phaseNote, plural, secs, upError } from '../lib/es.ts';
import { HOME, href } from '../lib/route.ts';
import { appsOf } from '../lib/sysmap.ts';
import { MountAll } from '../components/MountAll.tsx';
import { EnvMocks } from '../components/EnvMocks.tsx';
import { tr, LOCALE } from '../lib/i18n.ts';
import { fromService } from '../lib/service-es.ts';

const HEALTH_DOT: Record<ServiceStatus['health'], DotState> = {
  healthy: 'ok', running: 'ok', host: 'ok', done: 'ok', starting: 'run', waiting: 'run', unhealthy: 'err', exited: 'err', oom: 'err', absent: 'idle',
};
const FAILED = new Set(['unhealthy', 'exited', 'oom']);
const PHASES = ['snapshot', 'import', 'values', 'render', 'pull', 'build', 'ready'];
const INIT = 'laru env init local --from <repo>:<compose>';

const nf = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 });
const mem = (b: number) => (b < 2 ** 30 ? `${Math.round(b / 2 ** 20)} MB` : `${nf.format(b / 2 ** 30)} GB`);

export function Envs({ selected, g }: { selected?: string; g?: Indexed | null }) {
  const envs = useApi<EnvSummary[]>('/api/envs');
  const list = envs.data ?? [];
  // Without one in the address, the env that is ready; kept while the screen is open, so a Destruir does not jump away.
  const auto = useRef<string>(undefined);
  const name = list.find((e) => e.env === selected)?.env ?? (auto.current ??= list.find((e) => e.state === 'ready')?.env ?? list[0]?.env);
  const [joining, setJoining] = useState(false);
  const [adding, setAdding] = useState(false);
  const added = (n: string) => { envs.reload(); location.hash = href('envs', n).replace(/^#?/, '#'); };
  const addUrl = adding && <NewUrlEnv envs={list} onClose={() => setAdding(false)} onDone={added} />;
  if (envs.error) return <div className="page"><div className="notice" role="alert"><CircleX />{envs.error}</div></div>;
  if (!envs.data) return <div className="page wide"><div className="envs"><Skeleton lines={3} /><Skeleton lines={6} /></div></div>;
  if (!name) return <><NoEnvs onUrl={() => setAdding(true)} />{addUrl}</>;
  // With several projects: each project's own envs, then the joint ones («Conjuntos» only when there is one); the apps by URL apart.
  const several = new Set(list.flatMap((e) => e.projects ?? [])).size > 1;
  const byUrl = list.filter((e) => e.url), own = list.filter((e) => !/^f-/.test(e.env) && !e.url), ofFlows = list.filter((e) => /^f-/.test(e.env));
  const groups: Array<[string | null, EnvSummary[]]> = [
    ...(several ? [[tr('Por proyecto'), own.filter((e) => !e.join)], [tr('Conjuntos'), own.filter((e) => e.join)]] as Array<[string | null, EnvSummary[]]> : [[ofFlows.length || byUrl.length ? tr('Del proyecto') : null, own] as [string | null, EnvSummary[]]]),
    ...(byUrl.length ? [[tr('Por URL'), byUrl] as [string | null, EnvSummary[]]] : []),
    ...(ofFlows.length ? [[tr('De los flujos'), ofFlows] as [string | null, EnvSummary[]]] : []),
  ];
  return (
    <div className="page wide">
      <div className="head"><div><h1>{tr('Entornos')}</h1><p>{tr('Dónde corre cada servicio: el entorno del proyecto y el de cada flujo, con sus datos y variables.')}</p></div><div className="actions"><MountAll /></div></div>
      <div className="envs">
        <nav className="env-list" aria-label={tr('Entornos')}>
          {groups.filter(([, es]) => es.length).map(([title, es]) => (
            <div key={title ?? 'all'} className="env-group">
              {title && <h2 className="env-group-h">{title}</h2>}
              {es.map((e) => {
                const [dot, label] = envState(e);
                return <a key={e.env} href={href('envs', e.env)} aria-current={e.env === name ? 'page' : undefined}><Dot state={dot} /><b className="mono">{e.env}</b><span>{label}{e.url ? `. ${new URL(e.url).host}` : several && e.projects ? `. ${e.projects.join(' · ')}` : e.source ? `. ${e.source}` : ''}</span></a>;
              })}
            </div>
          ))}
          {several ? <button className="btn sm" onClick={() => setJoining(true)}><Plus />{tr('Nuevo entorno conjunto')}</button> : <p className="faint" style={{ margin: 0, fontSize: 'var(--t-12)' }}>{tr('Un entorno conjunto junta varios proyectos.')}{' '}<a href={href('repos')}>{tr('Añade otro proyecto')}</a>{' '}{tr('para crearlo.')}</p>}
          <button className="btn sm" onClick={() => setAdding(true)} title={tr('Una aplicación que ya corre: en tu máquina, un QA o un sitio público')}><Globe />{tr('Nuevo entorno por URL')}</button>
        </nav>
        <EnvView key={name} name={name} onChange={envs.reload} g={g} />
      </div>
      {joining && <NewJoint envs={list} onClose={() => setJoining(false)} onDone={added} />}
      {addUrl}
    </div>
  );
}

/** «Nuevo entorno conjunto»: the projects to run together, each with its env (or one to create), and what Laru proposes. */
function NewJoint({ envs, onClose, onDone }: { envs: EnvSummary[]; onClose: () => void; onDone: (name: string) => void }) {
  const repos = useApi<RepoStatus[]>('/api/repos');
  const projects = (repos.data ?? []).map((r) => r.name);
  const [name, setName] = useState('all');
  const [picked, setPicked] = useState<string[] | null>(null);
  const chosen = picked ?? projects;
  const [envOf, setEnvOf] = useState<Record<string, string>>({});
  const [off, setOff] = useState<Set<string>>(new Set());
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const members = chosen.map((r) => envOf[r] ?? r);
  const prop = useApi<JointProposal>(chosen.length > 1 ? `/api/env/join-proposal?name=${encodeURIComponent(name)}&members=${encodeURIComponent(members.join(','))}` : null);
  const p = prop.data;
  const share = useMemo(() => Object.fromEntries(Object.entries(p?.share ?? {}).filter(([k]) => !off.has(k))), [p, off]);
  const yaml = p ? `join: [${p.members.map((m) => m.env).join(', ')}]\n${Object.keys(share).length ? `share: { ${Object.entries(share).map(([a, b]) => `${a}: ${b}`).join(', ')} }\n` : ''}persistent: true\n` : '';
  const own = (repo: string) => envs.filter((e) => !e.join && e.projects?.length === 1 && e.projects[0] === repo).map((e) => e.env);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!p) return;
    setBusy(true); setError('');
    try {
      await api('/api/env/create', { method: 'POST', body: { name, join: p.members.map((m) => m.env), share, create: p.members.filter((m) => m.create).map((m) => ({ env: m.env, from: m.create })) } });
      toast(tr('envs/{name}.yaml escrito. Levántalo con «Levantar»', { name }));
      onDone(name); onClose();
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  const repoOf = (u: string) => p?.collisions.find((c) => Object.values(c.as).includes(u)) ? Object.entries(p!.collisions.find((c) => Object.values(c.as).includes(u))!.as).find(([, v]) => v === u)?.[0] : undefined;
  return (
    <Dialog title={tr('Nuevo entorno conjunto')} onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="dlg-body form">
          <label className="fld"><span className="l">{tr('Nombre')}</span><input className="mono" data-autofocus required value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} pattern="[a-z0-9][a-z0-9\-]*" autoComplete="off" spellCheck={false} /></label>
          <fieldset className="fld"><legend className="l">{tr('Proyectos')}</legend>
            {projects.map((r) => {
              const m = p?.members.find((x) => x.repo === r);
              const mine = own(r);
              return (
                <div key={r} className="check" style={{ alignItems: 'center' }}>
                  <input type="checkbox" id={`j-${r}`} checked={chosen.includes(r)} onChange={(e) => setPicked(e.target.checked ? [...chosen, r] : chosen.filter((x) => x !== r))} />
                  <label htmlFor={`j-${r}`} className="mono">{r}</label>
                  {chosen.includes(r) && (m?.create ? <span className="faint">{tr('sin entorno propio: se crea')}{' '}<span className="mono">{m.env}</span>{' '}{tr('desde')}{' '}<span className="mono">{m.create}</span></span>
                    : mine.length > 1 ? <Segmented label={tr('Entorno de {r}', { r })} value={envOf[r] ?? m?.env ?? mine[0]} onChange={(v) => setEnvOf({ ...envOf, [r]: v })} options={mine.map((x) => ({ key: x, label: x }))} />
                    : <span className="faint">{tr('con su entorno')}{' '}<span className="mono">{m?.env ?? mine[0]}</span></span>)}
                </div>
              );
            })}
          </fieldset>
          {chosen.length < 2 ? <p className="h">{tr('Elige al menos dos proyectos.')}</p> : prop.error ? <p className="form-err" role="alert">{prop.error}</p> : !p ? <Skeleton lines={3} /> : <>
            {Object.keys(p.share).length > 0 && <fieldset className="fld"><legend className="l">{tr('Compartir')}</legend>
              {Object.entries(p.share).map(([dropped, used]) => (
                <label key={dropped} className="check"><input type="checkbox" checked={!off.has(dropped)} onChange={(e) => { const n = new Set(off); if (e.target.checked) n.delete(dropped); else n.add(dropped); setOff(n); }} />
                  <span>{repoOf(dropped) ?? dropped}{' '}{tr('usa el')}{' '}<span className="mono">{used}</span>{' '}{tr('de')}{' '}{repoOf(used) ?? tr('el otro proyecto')}{' '}{tr('— consume')}{' '}<span className="mono">{p.shareWhy[dropped]}</span>{tr(', que publica el otro')}</span></label>
              ))}
            </fieldset>}
            {p.collisions.length > 0 && <div className="fld"><span className="l">{tr('Nombres')}</span>
              <p className="h">{p.collisions.map((c) => c.name).join(' y ')}{' '}{tr('existen en')}{' '}{Object.keys(p.collisions[0].as).length > 2 ? tr('varios') : tr('los dos')}{tr(': cada proyecto conserva el suyo dentro de su red; fuera se llaman')}{' '}{p.collisions.map((c) => Object.values(c.as).join(' / ')).join(' y ')}.</p></div>}
            <div className="fld"><span className="l">{tr('Cómo se hablan')}</span>
              {p.talks.length ? <ul className="plain">{p.talks.map((x, i) => <li key={i} className="mono" title={x.at}>{x.from.replace(/^svc:/, '')} → {x.to.replace(/^(svc|ep|ds):/, '')}{x.note ? <span className="faint"> ({x.note.replace(/,? ?across projects/, '')})</span> : null}</li>)}</ul> : <p className="h">{tr('El mapa no ve llamadas entre estos proyectos.')}</p>}
            </div>
            <div className="fld"><span className="l">envs/{name}.yaml</span><CodeBlock text={yaml} lang="text" className="yaml" label={tr('envs/{name}.yaml', { name })} /></div>
          </>}
          {error && <p className="form-err" role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" className="btn" onClick={onClose}>{tr('Cancelar')}</button>
          <button className="btn primary" disabled={busy || !p || chosen.length < 2}>{tr('Crear entorno')}</button>
        </footer>
      </form>
    </Dialog>
  );
}

const NoEnvs = ({ onUrl }: { onUrl: () => void }) => (
  <div className="page">
    <div className="head"><div><h1>{tr('Entornos')}</h1><Lead short={tr('Tu producción en local, con datos que puedes tirar')}>{tr('Producción en local a partir del compose de cada proyecto: las mismas imágenes, direcciones estables y datos que se pueden tirar.')}</Lead></div></div>
    <section className="panel">
      <div className="empty">
        <span>{tr('Todavía no hay entornos. Crea el primero a partir del compose de un proyecto:')}</span>
        <span className="cmd"><code>{INIT}</code><CopyButton value={INIT} label={tr('Copiar el comando')} /></span>
        <span>{tr('Después levántalo aquí con «Levantar» o con')}{' '}<code>laru up local</code>.</span>
        <span>{tr('O apunta a una aplicación que ya corre, en tu máquina, un QA o un sitio público:')}</span>
        <button className="btn sm" onClick={onUrl}><Globe />{tr('Nuevo entorno por URL')}</button>
      </div>
    </section>
  </div>
);

/**
 * «Nuevo entorno por URL»: the app already running at an address — yours on localhost, a QA, a public site. Laru never
 * runs or changes it: its browser is the trace. The name is guessed from the host until the person writes one.
 */
function NewUrlEnv({ envs, onClose, onDone }: { envs: EnvSummary[]; onClose: () => void; onDone: (name: string) => void }) {
  const [url, setUrl] = useState('');
  const [named, setName] = useState<string>();
  const guess = (() => {
    try {
      const n = (new URL(url).hostname.split('.').find((x) => x !== 'www') ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '');
      return !n ? '' : envs.some((e) => e.env === n) ? `${n}-web` : n;
    } catch { return ''; }
  })();
  const name = named ?? guess;
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await api('/api/env/create', { method: 'POST', body: { name, url } });
      toast(tr('envs/{name}.yaml escrito: ábrelo en el estudio para grabar un flujo', { name }));
      onDone(name); onClose();
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <Dialog title={tr('Nuevo entorno por URL')} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="dlg-body form">
          <label className="fld"><span className="l">{tr('Dirección de la aplicación')}</span><input type="url" className="mono" data-autofocus required value={url} onChange={(e) => setUrl(e.target.value.trim())} placeholder="https://qa.example.com" autoComplete="off" spellCheck={false} /></label>
          <p className="h">{tr('La que abres en el navegador: en tu máquina (http://localhost:4200), un QA o un sitio público. Sin usuario ni contraseña: entras en la propia página.')}</p>
          <label className="fld"><span className="l">{tr('Nombre')}</span><input className="mono" required value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} pattern="[a-z0-9][a-z0-9\-]*" autoComplete="off" spellCheck={false} /></label>
          <p className="h">{tr('Laru no la levanta ni la cambia: la abre en su navegador y graba cada petición que hace la página y lo que dice en su consola. Esa es la traza de sus flujos.')}</p>
          {error && <p className="form-err" role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" className="btn" onClick={onClose}>{tr('Cancelar')}</button>
          <button className="btn primary" disabled={busy || !url || !name}>{tr('Crear entorno')}</button>
        </footer>
      </form>
    </Dialog>
  );
}

/**
 * An env by URL: the app at an address, which Laru neither starts nor stops. It is opened in the studio (the session's
 * browser keeps each request and what the page says) and its flows run against it; there are no containers to show.
 */
function UrlEnvView({ name, d }: { name: string; d: EnvDetail }) {
  const [dot, label] = envState(d);
  const ready = d.state === 'ready';
  const why = ready ? undefined : tr('{url} no responde: arranca la aplicación donde vive', { url: d.url });
  return (
    <div style={{ minWidth: 0 }}>
      <div className="head">
        <div style={{ minWidth: 0 }}>
          <div className="status env-state"><Dot state={dot} />{label}</div>
          <h1 className="mono env-name">{name}</h1>
          <p>{tr('La aplicación en')}{' '}<a className="rowlink mono" href={d.url} target="_blank" rel="noreferrer">{d.url}</a>{tr('. Laru no la levanta ni la cambia: la abre en su navegador y graba lo que este pide y lo que dice la página.')}</p>
          <p className="run-dir"><span className="faint">{tr('Carpeta del entorno')}</span> <PathChip path={d.dir} reveal={{ what: 'env', id: name }} /></p>
        </div>
        <div className="actions">
          <ActionButton icon={AppWindow} primary disabled={!ready} title={why ?? tr('Usa la aplicación en el estudio y mira cada petición del navegador y su consola mientras lo haces; al parar, conviértelo en flujo')} run={() => openStudio(name)}>{tr('Abrir en el estudio')}</ActionButton>
          <ActionButton icon={FlaskConical} disabled={!ready} title={why ?? tr('Ejecuta los flujos contra esta dirección')}
            run={() => askFirst((confirm) => api<{ id: string }>('/api/runs/start', { method: 'POST', body: { env: name, confirm } }).then((r) => { location.hash = href('runs', r.id); }), tr('Ejecutar'))}>{tr('Probar aquí')}</ActionButton>
        </div>
      </div>
      {!ready && <div className="notice warn" role="status"><CircleX /><div>{why}</div></div>}
      <section className="panel block"><header><h3>{tr('Qué se graba')}</h3><div className="meta">{tr('Lo que da el navegador')}</div></header>
        <ul className="body plain">
          <li>{tr('Cada petición de la página: método, dirección, estado, cabeceras, el cuerpo cuando es texto y cuánto tardó.')}</li>
          <li>{tr('Lo que dice en su consola y los errores que lanza, como el log del navegador.')}</li>
          <li>{tr('El vídeo y tus acciones, como en cualquier sesión.')}</li>
          <li className="faint">{tr('Lo que pasa detrás de la aplicación (sus servicios, bases y colas) no se ve: no corre en Laru.')}</li>
        </ul>
      </section>
    </div>
  );
}

/** The events of the env's last up. The service replays the file from the start on every connection. */
function useEnvEvents(env: string) {
  const [events, set] = useState<EnvEvent[]>([]);
  useEffect(() => {
    const es = new EventSource(apiUrl(`/api/env/events?env=${encodeURIComponent(env)}`));
    es.onopen = () => set([]);
    es.onmessage = (m) => {
      let e: EnvEvent;
      try { e = JSON.parse(m.data) as EnvEvent; } catch { return; }
      set((l) => (e.kind === 'phase' && e.phase === 'snapshot' ? [e] : [...l, e]));
    };
    return () => es.close();
  }, [env]);
  return [events, () => set([])] as const;
}

function EnvView({ name, onChange, g }: { name: string; onChange: () => void; g?: Indexed | null }) {
  const detail = useApi<EnvDetail>(`/api/env?env=${encodeURIComponent(name)}`);
  const [events, clearEvents] = useEnvEvents(name);
  const [destroying, setDestroying] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const opened = useRef(Date.now());
  const d = detail.data;
  const busy = Boolean(d?.op && !d.op.done);
  const { reload } = detail;

  // An operation is polled every 2 s until it settles; otherwise CPU and memory refresh every 15 s.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && reload(), busy ? 2000 : 15_000);
    return () => clearInterval(t);
  }, [busy, reload]);
  const wasBusy = useRef(busy);
  useEffect(() => { if (wasBusy.current && !busy) onChange(); wasBusy.current = busy; }, [busy, onChange]);
  // A service changing state is worth a fresh status, once the burst settles.
  const last = events.at(-1);
  useEffect(() => {
    if (!last || last.t < opened.current || last.kind === 'log') return;
    const t = setTimeout(reload, 800);
    return () => clearTimeout(t);
  }, [last, reload]);

  if (detail.error) return <div className="notice" role="alert"><CircleX />{detail.error}</div>;
  if (!d) return <div style={{ minWidth: 0 }}><Skeleton lines={2} /><div style={{ height: 16 }} /><Skeleton lines={6} /></div>;
  if (d.url) return <UrlEnvView name={name} d={d} />;

  const terminal = events.findLast((e) => e.kind === 'ready' || e.kind === 'error');
  const failure = terminal?.kind === 'error' ? terminal : null;
  const upRunning = d.op ? d.op.kind === 'up' && !d.op.done : Boolean(last && !terminal && Date.now() - last.t < 10 * 60_000);
  const [dot, label]: [DotState, string] = upRunning ? ['run', tr('Levantando')] : envState(d);
  const from = d.spec?.from;
  // An up started from the CLI shows only through its events: it blocks the buttons all the same.
  const blocked = busy || upRunning;
  const ready = d.state === 'ready' && !blocked;

  const startUp = async (worktree = false) => {
    clearEvents();
    await api('/api/env/up', { method: 'POST', body: { env: name, worktree } });
    reload();
    onChange();
  };

  return (
    <div style={{ minWidth: 0 }}>
      <div className="head">
        <div style={{ minWidth: 0 }}>
          <div className="status env-state"><Dot state={dot} />{label}{d.spec ? (d.spec.persistent ? tr(', persistente') : tr(', efímero')) : ''}</div>
          <h1 className="mono env-name">{name}</h1>
          <p>
            {from ? <>{tr('Compose de')}{' '}<span className="mono">{from.repo}:{from.path}</span></> : d.spec?.join ? <>{tr('Conjunto de')}{' '}<span className="mono">{d.spec.join.join(' + ')}</span>{Object.keys(d.spec.share).length ? <>; {Object.entries(d.spec.share).map(([a, b]) => tr('{a} usa {b}', { a, b })).join(', ')}</> : null}</> : tr('Sin compose de origen')}
            {d.sources ? <>{' '}{tr('en')}{' '}<span className="mono">{d.sources.join(' · ')}</span></> : d.source ? <>{' '}{tr('en')}{' '}<span className="mono">{d.source}</span></> : null}.
            {d.subnets ? <>{' '}{tr('Redes:')}{' '}<span className="mono">{Object.entries(d.subnets).map(([r, n]) => `${r} 172.30.${n}.0/24`).join(' · ')}</span>.</> : null}
            {terminal?.kind === 'ready' ? tr(' Último arranque en {secs}.', { secs: secs(terminal.ms) }) : ''}
          </p>
          <p className="run-dir"><span className="faint">{tr('Carpeta del entorno')}</span> <PathChip path={d.dir} reveal={{ what: 'env', id: name }} /></p>
        </div>
        <div className="actions">
          <ActionButton icon={Play} primary disabled={blocked} run={() => startUp()} done={() => tr('Levantando {name}', { name })}>{tr('Levantar')}</ActionButton>
          <ActionButton icon={AppWindow} disabled={!ready} title={ready ? tr('Usa la aplicación en el estudio: tu navegador, la arquitectura, cada mensaje y su línea de tiempo, mientras lo haces') : tr('{name} tiene que estar listo', { name })} run={() => openStudio(name)}>{tr('Abrir en el estudio')}</ActionButton>
          <ActionButton icon={FlaskConical} disabled={!ready} title={ready ? tr('Ejecuta los flujos sobre este entorno, sin crear otro') : tr('{name} tiene que estar listo', { name })}
            run={() => askFirst((confirm) => api<{ id: string }>('/api/runs/start', { method: 'POST', body: { env: name, confirm } }).then((r) => { location.hash = href('runs', r.id); }), tr('Ejecutar'))}>{tr('Probar aquí')}</ActionButton>
          <MoreMenu items={[
            { icon: GitBranch, label: tr('Recargar desde mi copia'), disabled: !ready, title: ready ? tr('Construye desde tus copias de trabajo, también lo que no has commiteado: solo se reconstruye y se reemplaza lo que cambió') : tr('{name} tiene que estar listo', { name }), run: () => startUp(true), done: tr('Recargando {name} desde tu copia', { name }) },
            { icon: Hammer, label: tr('Reconstruir sin caché'), disabled: !ready, title: ready ? tr('Construye de nuevo, sin la caché de Docker, los servicios que elijas, y vuelve a crear sus contenedores') : tr('{name} tiene que estar listo', { name }), run: () => setRebuilding(true) },
            { icon: RotateCcw, label: tr('Resetear datos'), disabled: !ready, title: ready ? undefined : tr('{name} tiene que estar listo', { name }), run: () => setResetting(true) },
            d.spec?.persistent && !/^f-/.test(name) ? { icon: Square, label: tr('Detener'), title: tr('Lo detiene y conserva sus datos; también puedes borrarlos'), disabled: blocked, run: () => setDestroying(true) }
              : { icon: Trash2, label: tr('Destruir'), danger: true, disabled: blocked, run: () => setDestroying(true) },
          ]} />
        </div>
      </div>

      {d.specError && <div className="notice" role="alert"><CircleX /><div><b>envs/{name}{tr('.yaml no es válido.')}</b> <span className="mono">{d.specError}</span></div></div>}
      {failure && <Failure name={name} e={failure} onForce={async () => { clearEvents(); await api('/api/env/up', { method: 'POST', body: { env: name, force: true } }); reload(); onChange(); }} />}
      {d.op?.kind === 'down' && d.op.done && d.op.error && <div className="notice" role="alert"><CircleX /><div><b>{tr('No se pudo destruir')}{' '}{name}.</b> {fromService(d.op.error)}</div></div>}
      {(upRunning || failure) && <Progress events={events} failed={Boolean(failure)} />}

      {d.state === 'absent' && !upRunning ? (
        <section className="panel"><div className="empty">{name}{' '}{tr('todavía no se ha levantado. Pulsa «Levantar» o ejecuta')}{' '}<code>laru up {name}</code>.</div></section>
      ) : (
        <>
          <Addresses addresses={d.addresses} services={d.services} />
          <EnvMocks env={name} g={g} />
          <section className="panel block"><header><h3>{tr('Fidelidad con producción')}</h3><div className="meta">{tr('Solo lo que se diferencia; el detalle está en')}{' '}<a className="rowlink" href={href('docs')}>{tr('la infraestructura')}</a></div></header><FidelityTable env={name} compact /></section>
          <Services env={name} services={d.services} source={d.source} g={g} />
          <Logs env={name} services={d.services.filter((s) => s.container).map((s) => s.service)} epoch={d.services.map((s) => s.container?.id ?? '').join()} />
        </>
      )}
      {destroying && <Destroy env={name} onClose={() => setDestroying(false)} onStarted={() => { reload(); onChange(); }} />}
      {resetting && <Reset env={name} onClose={() => setResetting(false)} />}
      {rebuilding && <Rebuild env={name} services={d.services.filter((s) => s.built === 'built' || s.built === 'cached').map((s) => s.service)} onClose={() => setRebuilding(false)} onStarted={() => { clearEvents(); reload(); onChange(); }} />}
    </div>
  );
}

function Failure({ name, e, onForce }: { name: string; e: Extract<EnvEvent, { kind: 'error' }>; onForce: () => Promise<void> }) {
  if (e.admission) return <Refused name={name} a={e.admission} onForce={onForce} />;
  const { title, detail, vars } = upError(e.message, name, e.service);
  return (
    <div className="notice" role="alert">
      <CircleX />
      <div>
        <b>{title}</b>
        {vars && <> <a className="rowlink" href={href('vars', name)}>{tr('Revísalos en Variables y secretos')}</a>{tr(', cada uno con su arreglo.')}</>}
        {detail && <div className="pre-line">{detail}</div>}
        {e.logs?.length ? <><div className="faint notice-sub">{tr('Últimas líneas')}{e.service ? tr(' de {service}', { service: e.service }) : ''}</div><CodeBlock className="ctx tail" text={e.logs.join('\n')} lang="log" label={tr('Últimas líneas{p0}', { p0: e.service ? tr(' de {service}', { service: e.service }) : '' })} /></> : null}
      </div>
    </div>
  );
}

/**
 * An up that was not admitted: who runs, and what to do — stop one of them (through its own workspace, with the dry run
 * first) or, for memory only, start it anyway. maxEnvs is changed on the home page («Esta máquina»).
 */
function Refused({ name, a, onForce }: { name: string; a: Admission; onForce: () => Promise<void> }) {
  const rows = useApi<WorkspaceRow[]>('/api/workspaces');
  const [stopping, setStopping] = useState<{ ws: string; env: string; label: string } | null>(null);
  const idOf = (key: string) => rows.data?.find((w) => w.key === key)?.id ?? null;
  return (
    <div className="notice" role="alert">
      <CircleX />
      <div>
        <b>{tr('No se ha levantado')}{' '}{name}.</b> {admissionText(a, name)}{a.kind === 'maxEnvs' && <> <a className="rowlink" href={HOME}>{tr('Ir a Esta máquina')}</a></>}
        <div className="actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {a.others.filter((o) => !/ \(run \d+\)$|^tool$/.test(o.env)).map((o) => {
            const ws = idOf(o.key);
            return ws && <button key={`${o.key}/${o.env}`} className="btn sm danger" onClick={() => setStopping({ ws, env: o.env, label: `${o.app}/${o.env}` })}><Square />{tr('Detener')}{' '}{o.app}/{o.env}</button>;
          })}
          {a.kind === 'memory' && <ActionButton icon={Play} sm run={onForce} done={() => tr('Levantando {name}', { name })}>{tr('Levantar igualmente')}</ActionButton>}
        </div>
      </div>
      {stopping && <Destroy env={stopping.env} ws={stopping.ws} label={stopping.label} onClose={() => setStopping(null)} onStarted={() => toast(tr('Cuando {label} se detenga, pulsa «Levantar»', { label: stopping.label }))} />}
    </div>
  );
}

/** The build's own lines as they come, following the end unless the person scrolled up. */
function BuildLog({ lines }: { lines: Array<{ source: string; line: string }> }) {
  const box = useRef<HTMLPreElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => { const b = box.current; if (b && stick.current) b.scrollTop = b.scrollHeight; }, [lines.length]);
  return (
    <details className="buildlog" open>
      <summary>{tr('Registro de la construcción')}{' '}<span className="faint num">{plural(lines.length, tr('línea'), tr('líneas'))}</span></summary>
      <pre ref={box} className="mono" tabIndex={0} aria-label={tr('Registro de la construcción')} onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 24; }}>{lines.map((l) => (l.source === 'laru' ? laruLine(l.line) : l.line)).join('\n')}</pre>
    </details>
  );
}

function Progress({ events, failed }: { events: EnvEvent[]; failed: boolean }) {
  const done = new Map<string, Extract<EnvEvent, { kind: 'phase' }>>();
  const trail = new Map<string, Array<Extract<EnvEvent, { kind: 'service' }>>>();
  for (const e of events) {
    if (e.kind === 'phase') done.set(e.phase, e);
    if (e.kind === 'service') (trail.get(e.service) ?? trail.set(e.service, []).get(e.service)!).push(e);
  }
  const current = PHASES.find((p) => !done.has(p));
  const start = events[0]?.t ?? 0;
  const log = events.findLast((e) => e.kind === 'log');
  const building = events.filter((e): e is Extract<EnvEvent, { kind: 'log' }> => e.kind === 'log' && ['build', 'pull', 'laru'].includes(e.source)).slice(-120);
  return (
    <section className="panel block" aria-labelledby="progress-h">
      <header><h3 id="progress-h">{tr('Progreso')}</h3><div className="meta" aria-live="polite">{failed ? tr('Se detuvo con un error') : current ? `${PHASE[current]}…` : tr('Terminando')}</div></header>
      <div className="progress">
        <ol className="phase-list">
          {PHASES.map((p) => {
            const e = done.get(p);
            const state: DotState = e ? 'ok' : p === current ? (failed ? 'err' : 'run') : 'idle';
            return <li key={p}><Dot state={state} /><span className={e || p === current ? undefined : 'faint'}>{PHASE[p]}</span><span className="note">{phaseNote(e?.note)}</span><span className="num faint">{e ? secs(e.ms) : ''}</span></li>;
          })}
        </ol>
        <ul className="svc-trail" aria-label={tr('Servicios')}>
          {[...trail].map(([s, t]) => (
            <li key={s}>
              <Status state={HEALTH_DOT[t.at(-1)!.health]}>{s}</Status>
              <span className="trail">{t.map((x) => `${HEALTH[x.health]} ${secs(x.t - start)}`).join(' → ')}</span>
            </li>
          ))}
          {!trail.size && <li className="faint">{tr('Los servicios aparecen al arrancar sus contenedores.')}</li>}
        </ul>
      </div>
      {building.length > 0 && <BuildLog lines={building} />}
      {log?.kind === 'log' && <div className="lastlog mono" title={log.line}><span className="faint">{log.source}</span> {log.source === 'laru' ? laruLine(log.line) : log.line}</div>}
    </section>
  );
}

const ADDR_ICON = { http: Globe, tcp: ArrowLeftRight, store: Database };

function Addresses({ addresses, services }: { addresses: Address[]; services: ServiceStatus[] }) {
  const of = (svc: string) => services.find((s) => s.service === svc);
  const what = (a: Address) => {
    const s = of(a.service);
    if (a.kind === 'http') return s?.mode === 'host' ? tr('HTTP, en tu máquina') : tr('HTTP por la entrada');
    const image = s?.built === 'image' || !s?.built ? s?.image : undefined;
    return `${a.kind === 'tcp' ? 'TCP' : tr('Almacén')}${image ? `, ${image}` : ''}`;
  };
  return (
    <section className="panel block clip">
      <header><h3>{tr('Direcciones')}</h3><div className="meta">{tr('Estables entre arranques')}</div></header>
      {addresses.length ? (
        <div className="urls">
          {addresses.map((a) => {
            const Icon = ADDR_ICON[a.kind];
            return (
              <div className="url" key={a.url}>
                <span className="h"><Icon />{a.service}{a.kind !== 'http' && a.port ? `:${a.port}` : ''}</span>
                <span className="u">
                  {a.kind === 'http'
                    ? <a href={a.url} target="_blank" rel="noreferrer"><code>{a.url.replace(/^http:\/\//, '')}</code><span className="sr-only">{' '}{tr('(se abre en otra pestaña)')}</span></a>
                    : <code>{a.url}</code>}
                  <CopyButton value={a.url} label={tr('Copiar la dirección de {service}', { service: a.service })} />
                </span>
                <span className="s">{what(a)}</span>
              </div>
            );
          })}
        </div>
      ) : <div className="empty">{tr('Sin direcciones: aparecen cuando el entorno arranca.')}</div>}
    </section>
  );
}

function Services({ env, services, source, g }: { env: string; services: ServiceStatus[]; source?: string; g?: Indexed | null }) {
  // with several applications in the workspace, which one each service belongs to (a store or an external: by who uses it)
  const apps = g ? appsOf(g) : undefined;
  const appOf = (svc: string) => ['svc', 'ds', 'ext'].map((p) => apps?.get(`${p}:${svc}`)).find(Boolean);
  return (
    <section className="panel block">
      <header><h3>{tr('Servicios')}</h3><div className="meta">{tr('Construido y sano se miden por separado')}</div></header>
      <div className="scroll-x">
        <table className="t">
          <thead><tr><th>{tr('Servicio')}</th>{apps && <th>{tr('Aplicativo')}</th>}<th>{tr('Origen')}</th><th>{tr('Construido')}</th><th>{tr('Sano')}</th><th>{tr('Modo')}</th><th className="r">{tr('CPU y memoria')}</th></tr></thead>
          <tbody>
            {services.map((s) => {
              const fromRepo = s.mode === 'host' || s.built === 'cached' || s.built === 'built';
              const probe = FAILED.has(s.health) ? s.note?.trim().split('\n').pop() : undefined;
              return (
                <tr key={s.compose}>
                  <td style={{ fontWeight: 500 }}>{s.service}</td>
                  {apps && <td>{appOf(s.service) ?? <span className="faint">—</span>}</td>}
                  <td className="mono">{fromRepo ? <>{source ?? '—'} <span className="faint">{tr('build')}</span></> : s.image ?? <span className="faint">—</span>}</td>
                  <td>{s.built ? BUILT[s.built] : <span className="faint">—</span>}</td>
                  <td className="wrap" style={{ minWidth: 150 }}>
                    <Status state={HEALTH_DOT[s.health]}>{s.health === 'exited' && s.container ? tr('{exited} (código {exitCode})', { exited: HEALTH.exited, exitCode: s.container.exitCode }) : HEALTH[s.health]}</Status>
                    {probe && <div className="probe mono" title={s.note}>{probe}</div>}
                    {s.mode === 'host' && s.health === 'waiting' && <div className="probe mono">{tr('laru run --env')}{' '}{env}{' '}{tr('--service')}{' '}{s.service} -- …</div>}
                  </td>
                  <td>{s.mode === 'host' ? <span className="chip accent"><Laptop />{tr('En tu máquina')}</span> : <span className="faint">{MODE[s.mode]}</span>}</td>
                  <td className="r num">{s.mode === 'host' ? <span className="faint">{tr('En tu máquina')}</span> : s.memBytes ? `${nf.format(s.cpu ?? 0)} %, ${mem(s.memBytes)}` : <span className="faint">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

interface Line { id: number; service: string; at: string; time: string; text: string; lv: '' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' }
const KEEP = 500;
const LEVEL_OF = (t: string): Line['lv'] => (/\b(ERROR|FATAL|SEVERE)\b|level[=":]+(error|fatal)/.test(t) ? 'ERROR' : /\bWARN(ING)?\b|level[=":]+warn/.test(t) ? 'WARN' : /\bINFO\b|level[=":]+info/.test(t) ? 'INFO' : /\bDEBUG\b|level[=":]+debug/.test(t) ? 'DEBUG' : '');

/** Docker prefixes each line with an RFC 3339 time whose fraction drops trailing zeros: padded, it sorts as text. */
function parseLine(id: number, service: string, line: string): Line {
  const m = line.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?Z /);
  if (!m) return { id, service, at: '', time: '', text: line, lv: LEVEL_OF(line) };
  const frac = (m[2] ?? '').padEnd(9, '0');
  const text = line.slice(m[0].length);
  return { id, service, at: `${m[1]}.${frac}`, time: `${new Date(`${m[1]}Z`).toTimeString().slice(0, 8)}.${frac.slice(0, 3)}`, text, lv: LEVEL_OF(text) };
}

/** `epoch` names the containers: `docker logs -f` ends with its container, so a recreated one needs a new stream. */
function Logs({ env, services, epoch }: { env: string; services: string[]; epoch: string }) {
  const [filter, setFilter] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState('');
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLines([]);
    setError('');
    let pending: Line[] = [], n = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      const batch = pending;
      pending = [];
      setLines((l) => [...l, ...batch].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-KEEP));
    };
    const q = new URLSearchParams({ env, tail: filter ? String(KEEP) : '60', ...(filter ? { service: filter } : {}) });
    const es = new EventSource(apiUrl(`/api/env/logs?${q}`));
    es.onmessage = (m) => {
      const { service, line } = JSON.parse(m.data) as { service: string; line: string };
      pending.push(parseLine(n++, service, line));
      timer ??= setTimeout(flush, 150);
    };
    es.addEventListener('error', (m) => { if (m instanceof MessageEvent) setError(JSON.parse(m.data)); });
    return () => { es.close(); clearTimeout(timer); };
  }, [env, filter, epoch]);

  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, follow]);

  return (
    <section className="panel" aria-labelledby="logs-h">
      <header>
        <h3 id="logs-h">{tr('Registro')}</h3>
        <div className="meta">
          {!follow && <button className="btn sm" onClick={() => { setFollow(true); box.current?.focus(); }}><ArrowDown />{tr('Ir al final')}</button>}
          <span className="num">{plural(lines.length, tr('línea'), tr('líneas'))}{lines.length >= KEEP ? tr(', las últimas') : ''}</span>
        </div>
      </header>
      <div className="toolbar">
        <Segmented className="seg log-filter" label={tr('Servicio')} value={filter} onChange={setFilter} options={['', ...services].map((s) => ({ key: s, label: s || tr('Todos') }))} />
      </div>
      {error && <div className="notice warn" style={{ margin: 12 }}>{error}</div>}
      <div className="logs" ref={box} role="log" aria-live="polite" aria-label={tr('Registro de {p0}', { p0: filter || env })} tabIndex={0}
        onScroll={(e) => { const el = e.currentTarget; setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24); }}>
        {lines.map((l) => (
          <div key={l.id}>
            <span className="ts num">{l.time}</span><span className="sv">{l.service}</span>
            <Level lv={l.lv} /><span className="msg"><Code text={l.text} lang="log" /></span>
          </div>
        ))}
        {!lines.length && !error && <p className="faint logs-empty">{tr('Sin líneas todavía.')}</p>}
      </div>
    </section>
  );
}

/**
 * «Destruir» / «Detener» with its dry run first. A person's env stops and keeps its data unless they tick deleting it too; a
 * flow's env goes whole. `ws`: an env of another workspace (the home page, an admission refusal).
 */
export function Destroy({ env, ws, label = env, onClose, onStarted }: { env: string; ws?: string; label?: string; onClose: () => void; onStarted: () => void }) {
  const [report, setReport] = useState<DestroyReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState(false);
  const url = ws ? `/api/w/${encodeURIComponent(ws)}/env/down` : '/api/env/down';
  useEffect(() => {
    setReport(null);
    api<DestroyReport>(url, { method: 'POST', body: { env, dryRun: true, data } }).then(setReport, (e: Error) => setError(e.message));
  }, [env, url, data]);
  const keeps = Boolean(report?.kept), theirs = keeps || data;
  const nothing = report && !report.containers && !report.networks && !report.volumes;
  const confirm = async () => {
    setBusy(true);
    try {
      await api(url, { method: 'POST', body: { env, data } });
      toast(keeps ? tr('Deteniendo {label}; sus datos se conservan', { label }) : tr('Destruyendo {label}', { label }));
      onStarted();
      onClose();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <Dialog title={theirs && !data ? tr('Detener {label}', { label }) : tr('Destruir {label}', { label })} onClose={onClose}>
      <div className="dlg-body" aria-live="polite">
        {error ? <p className="form-err" role="alert">{error}</p>
          : !report ? <><div className="sk" style={{ height: 14, width: '86%' }} /><span className="sr-only">{tr('Contando lo que se borrará…')}</span></>
          : keeps ? <p>{nothing ? tr('{label} ya está detenido; sus datos siguen ahí.', { label }) : tr('Se detienen sus {plural} y sus datos se conservan: cuando lo levantes otra vez, está como lo dejaste.', { plural: plural(report.containers, tr('contenedor'), tr('contenedores')) })}</p>
          : nothing ? <p>{tr('No queda nada con las etiquetas de')}{' '}{label}{tr(': no hay qué borrar.')}</p>
          : <p>{tr('Se borrarán por etiqueta')}{' '}{plural(report.containers, tr('contenedor'), tr('contenedores'))}, {plural(report.networks, tr('red'), tr('redes'))}{' '}{tr('y')}{' '}{plural(report.volumes, tr('volumen'), tr('volúmenes'))}{tr('; las cachés se conservan.')}</p>}
        {theirs && <label className="check"><input type="checkbox" checked={data} onChange={(e) => setData(e.target.checked)} /><span>{tr('Borrar también sus datos (no se pueden recuperar)')}</span></label>}
        <p className="faint">{tr('Solo se toca lo que lleva las etiquetas de este entorno. El código, el vault y los demás contenedores de la máquina no cambian.')}</p>
      </div>
      <footer>
        <button type="button" className="btn" data-autofocus onClick={onClose}>{tr('Cancelar')}</button>
        <button type="button" className="btn destroy" disabled={!report || Boolean(nothing) || busy} onClick={confirm}>{keeps ? <><Square />{tr('Detener')}</> : <><Trash2 />{tr('Destruir')}</>}</button>
      </footer>
    </Dialog>
  );
}

/** Every Postgres of the env back to its «base» snapshot. The services reconnect through their pools. */
/** «Reconstruir sin caché»: which services are built again from their code with no Docker cache, and their containers replaced. */
function Rebuild({ env, services, onClose, onStarted }: { env: string; services: string[]; onClose: () => void; onStarted: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toggle = (s: string) => setPicked((l) => (l.includes(s) ? l.filter((x) => x !== s) : [...l, s]));
  const go = async () => {
    if (busy || !picked.length) return;
    setBusy(true); setError('');
    try {
      // on a persistent env that is running the service asks first, with what it will do
      await askFirst((confirm) => api('/api/env/up', { method: 'POST', body: { env, rebuild: picked, confirm } }), tr('Reconstruir'), tr('Reconstruir {join} sin caché', { join: picked.join(', ') }));
      toast(tr('Reconstruyendo {join} sin caché', { join: picked.join(', ') }));
      onStarted(); onClose();
    } catch (e) { if (!(e instanceof Cancelled)) setError((e as Error).message); setBusy(false); }
  };
  return (
    <Dialog title={tr('Reconstruir sin caché en {env}', { env })} onClose={onClose}>
      <div className="dlg-body">
        <p>{tr('Elige los servicios que se construyen de nuevo desde su código, sin usar la caché de Docker. Solo se vuelven a crear sus contenedores; los datos de las bases se conservan.')}</p>
        {!services.length ? <p className="faint">{env}{' '}{tr('no tiene servicios que se construyan del código.')}</p> : (
          <fieldset className="pick-list"><legend className="sr-only">{tr('Servicios')}</legend>
            <label><input type="checkbox" checked={picked.length === services.length} onChange={() => setPicked(picked.length === services.length ? [] : [...services])} /> <b>{tr('Todos')}</b></label>
            {services.map((s) => <label key={s}><input type="checkbox" checked={picked.includes(s)} onChange={() => toggle(s)} /> <span className="mono">{s}</span></label>)}
          </fieldset>
        )}
        {error && <p className="form-err" role="alert">{error}</p>}
      </div>
      <footer>
        <button type="button" className="btn" data-autofocus onClick={onClose}>{tr('Cancelar')}</button>
        <button type="button" className="btn primary" aria-disabled={!picked.length || busy || undefined} onClick={go}><Hammer className={busy ? 'spin' : undefined} />{tr('Reconstruir')}{picked.length ? ` ${picked.length}` : ''}</button>
      </footer>
    </Dialog>
  );
}

function Reset({ env, onClose }: { env: string; onClose: () => void }) {
  const [stores, setStores] = useState<Array<{ service: string; kind: string; db: string }> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<Array<{ service: string; kind: string; db: string }>>(`/api/db/stores?env=${encodeURIComponent(env)}`).then((l) => setStores(l.filter((s) => s.kind === 'postgres')), (e: Error) => setError(e.message));
  }, [env]);
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await api<Array<{ service: string; ms: number }>>('/api/env/reset', { method: 'POST', body: { env } });
      toast(r.length ? tr('Datos de {env} devueltos a «base» en {secs}', { env, secs: secs(Math.max(...r.map((x) => x.ms))) }) : tr('No había nada que resetear'));
      onClose();
    } catch (e) {
      const m = (e as Error).message.match(/^(\S+) has no snapshot yet/);
      setError(m ? tr('{p0} todavía no tiene instantánea «base». Tómala con laru snapshot {env} y vuelve a intentarlo.', { p0: m[1], env }) : (e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog title={tr('Resetear los datos de {env}', { env })} onClose={onClose}>
      <div className="dlg-body" aria-live="polite">
        {!stores && !error ? <><div className="sk" style={{ height: 14, width: '80%' }} /><span className="sr-only">{tr('Buscando las bases del entorno…')}</span></>
          : stores && !stores.length ? <p>{env}{' '}{tr('no tiene ninguna base Postgres en marcha: no hay qué resetear.')}</p>
          : stores ? <p>{tr('Vuelven a la instantánea «base»')}{' '}{stores.map((s) => `${s.service} (${s.db})`).join(', ')}{tr('. Todo lo escrito desde entonces se pierde; los servicios se reconectan solos.')}</p> : null}
        {error && <p className="form-err" role="alert">{error}</p>}
        <p className="faint">{tr('MinIO y los offsets de Kafka no se resetean: cada flujo se aísla con un sufijo propio.')}</p>
      </div>
      <footer>
        <button type="button" className="btn" data-autofocus onClick={onClose}>{tr('Cancelar')}</button>
        <button type="button" className="btn destroy" aria-disabled={!stores?.length || busy || undefined} onClick={() => stores?.length && confirm()}><RotateCcw className={busy ? 'spin' : undefined} />{tr('Resetear datos')}</button>
      </footer>
    </Dialog>
  );
}
