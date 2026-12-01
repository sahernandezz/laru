/**
 * Projects: git repos by URL and branch, or plain folders. Where each one stands, where it lives on this machine, and
 * the sheet extracted from what the map read (a repo's reference branch, a folder's content now).
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Bug, ChevronRight, CircleCheck, CircleDashed, CircleX, Download, FileCode, Folder, FolderOpen, Gauge, GitBranch, LoaderCircle, Pencil, Plus, RefreshCw, ScanText, Server, ShieldCheck, TriangleAlert } from 'lucide-react';
import { api, useApi, type AppCoverage, type AppDebt, type Audit, type DiffCoverage, type DiskReport, type EnvSummary, type Gap, type Indexed, type KnowledgeData, type MutationCounts, type RepoCoverage, type RepoMutation, type RepoStatus } from '../api.ts';
import { ActionButton, CopyButton, Dialog, Origin, PathChip, Segmented, Skeleton, slashed, Status, Tabs, toast } from '../components/ui.tsx';
import { KIND, kindOf, MUTATION_SKIPPED, pieceLabel, piecesLabel, plural, STATE_DOT } from '../lib/es.ts';
import { Inline } from '../lib/md.tsx';
import { href, pageOf } from '../lib/route.ts';
import { ago, dec, ENV_STATE, pct, size } from '../lib/es.ts';
import { tr, LOCALE } from '../lib/i18n.ts';
import { fromService } from '../lib/service-es.ts';
import { AddMenu, PieceFields, PieceRow } from './Docs.tsx';
import { Donut, Gaps, jobSpec, LiveAction, Meter, SeverityBar, SummaryHead, toolName, useJob, type LiveJob, type Part } from '../components/Live.tsx';
import { Bar, Complexity, COMPLEX, DUPLICATED, over, percent, share as shareOf } from '../components/Quality.tsx';
import { TechIcon } from '../components/TechIcon.tsx';
import { download } from '../components/Viewer.tsx';

const ROLE: Record<string, string> = { service: tr('Servicio'), frontend: tr('Front'), library: tr('Librería'), infra: tr('Infraestructura'), docs: tr('Documentación') };


export function Repos({ g, selected, tab, reloadMap }: { g: Indexed | null; selected?: string; tab?: string; reloadMap: () => void }) {
  const repos = useApi<RepoStatus[]>('/api/repos');
  const kd = useApi<KnowledgeData>('/api/knowledge');
  const docOf = (name: string) => kd.data?.pieces.find((p) => p.id === `repo:${name}`);
  const envs = useApi<EnvSummary[]>('/api/envs'), disk = useApi<DiskReport>('/api/disk');
  const list = repos.data ?? [];
  const [adding, setAdding] = useState(false);
  const refresh = (primary: boolean) => <ActionButton icon={ScanText} primary={primary} run={() => api<{ ms: number }>('/api/map/refresh', { method: 'POST' }).then((r) => { reloadMap(); repos.reload(); return r; })} done={(r) => tr('Código releído en {ms} ms', { ms: (r as { ms: number }).ms })}>{tr('Releer el código')}</ActionButton>;

  // One project: its own page, so a workspace of many projects never puts one under the list of all of them.
  if (selected) {
    const sel = list.find((r) => r.name === selected);
    return (
      <div className="page wide">
        <nav className="crumbs" aria-label={tr('Ruta')}><a href={href('repos')}>{tr('Proyectos')}</a><ChevronRight /><span>{selected}</span></nav>
        {repos.loading && !repos.data ? <Skeleton lines={5} /> : repos.error ? <div className="notice">{repos.error}</div>
          : !sel ? <section className="panel"><div className="empty">{tr('Este workspace no tiene un proyecto llamado {name}.', { name: selected })}{' '}<a className="rowlink" href={href('repos')}>{tr('Ver los proyectos')}</a></div></section>
          : !g ? <Skeleton lines={5} /> : <RepoSheet key={sel.name} g={g} k={kd.data} repo={sel} tab={tab} refresh={refresh(false)} reread={() => { reloadMap(); repos.reload(); }} snapshots={(disk.data?.snapshots ?? []).filter((s) => s.repo === sel.name)} />}
      </div>
    );
  }

  return (
    <div className="page wide">
      <div className="head">
        <div>
          <h1>{tr('Proyectos')}</h1>
          <p>{tr('Cada proyecto es un repositorio git o una carpeta. Laru solo los lee: dónde está cada uno en esta máquina es un dato local que no se versiona.')}</p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => setAdding(true)}><Plus />{tr('Añadir proyecto')}</button>
          <ActionButton icon={RefreshCw} run={async () => { await api('/api/repos/sync', { method: 'POST' }); repos.reload(); }} done={() => tr('Proyectos sincronizados')}>{tr('Sincronizar')}</ActionButton>
          {refresh(true)}
        </div>
      </div>

      {repos.loading && !repos.data ? <Skeleton lines={5} /> : repos.error ? <div className="notice">{repos.error}</div> : !list.length ? (
        <section className="panel"><div className="empty">{tr('Este workspace no tiene proyectos. Añade un repositorio o una carpeta —')}{' '}<code>{tr('laru repo add <url|carpeta>')}</code></div></section>
      ) : (
        <section className="panel">
          <ReposSummary list={list} services={g ? list.reduce((n, r) => n + g.out(`repo:${r.name}`).filter((f) => f.p === 'contains').length, 0) : undefined} />
          <div className="scroll-x">
            <table className="t">
              <thead><tr><th>{tr('Proyecto')}</th><th>{tr('Origen')}</th><th>{tr('Dónde está')}</th><th>{tr('Referencia')}</th><th className="r">{tr('Cambios')}</th><th>{tr('Servicios')}</th></tr></thead>
              <tbody>
                {list.map((r) => {
                  const services = g ? g.out(`repo:${r.name}`).filter((f) => f.p === 'contains').map((f) => g.nodes.get(f.o)!).filter(Boolean) : [];
                  const folder = r.source === 'folder';
                  const own = (envs.data ?? []).filter((e) => !e.join?.length && e.projects?.length === 1 && e.projects[0] === r.name);
                  const warnings = [...(r.nested ?? []).map((d) => tr('subcarpeta con su propio git: {d}/ — no se incluye', { d })), ...(r.skipped ?? []).map((f) => tr('más de 50 MB: {f} — no se incluye', { f }))];
                  return (
                    <tr key={r.name}>
                      <td>
                        <a className="rowlink" href={href('repos', r.name)} style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontWeight: 500 }}>{folder ? <FolderOpen /> : <GitBranch />}{r.name}</a>{' '}
                        <span className="chip">{ROLE[r.role] ?? r.role}</span>
                        {r.title && r.title !== r.name && <div className="faint" style={{ fontSize: 12 }}>{r.title}</div>}
                        {kd.data && (docOf(r.name) ? <div className="repo-doc">{docOf(r.name)!.summary}</div> : <div><a className="chip" href={href('repos', r.name)}>{tr('Sin documentar')}</a></div>)}
                        {warnings.map((w) => <div key={w} className="faint" style={{ fontSize: 11.5, display: 'flex', gap: 4, alignItems: 'center' }}><TriangleAlert size={12} aria-label={tr('Aviso')} />{w}</div>)}
                      </td>
                      <td className="wrap" style={{ overflowWrap: 'anywhere', minWidth: 160 }}>
                        <span className="chip">{folder ? tr('carpeta') : tr('git · {branch}', { branch: r.branch })}</span>
                        <div className="faint mono" style={{ fontSize: 11.5 }}>{folder ? tr('sin git') : r.url}</div>
                      </td>
                      <td className="mono wrap" style={{ minWidth: 200 }}>
                        {r.checkout ? <PathChip path={r.checkout} reveal={{ what: 'project', id: r.name }} /> : <span className="faint">{fromService(r.problem ?? '')}</span>}
                        {r.checkout && <div className="faint" style={{ fontSize: 11.5, fontFamily: 'var(--sans)' }}>{folder ? tr('tu carpeta') : r.managed ? tr('clon de Laru') : tr('tu clon')}</div>}
                      </td>
                      <td className="mono">
                        {folder ? <>{r.tree ? <>{tr('árbol')}{' '}<span className="faint">{r.tree.slice(0, 7)}</span></> : <span className="faint">{tr('sin leer')}</span>}<div className="faint" style={{ fontSize: 11.5, fontFamily: 'var(--sans)' }}>{r.readAt ? tr('leído {ago}', { ago: ago(r.readAt) }) : tr('pulsa «Releer el código»')}</div></>
                          : <>{r.refName ?? r.branch} <span className="faint">{r.ref?.slice(0, 7)}</span><div><RepoState r={r} /></div></>}
                      </td>
                      <td className={`r num ${(folder ? r.changed : r.dirty) ? '' : 'faint'}`}>
                        {folder ? (r.changed ? tr('{changed} fich.', { changed: r.changed }) : '—') : r.problem ? '' : <>{r.dirty ? tr('{dirty} sin commitear', { dirty: r.dirty }) : '—'}{r.localBranch !== r.branch && <div className="chip accent">{r.localBranch ?? tr('detached')}</div>}{r.ahead || r.behind ? <div className="faint">{r.ahead}↑ {r.behind}↓</div> : null}</>}
                      </td>
                      <td className="wrap" style={{ minWidth: 280 }}>{services.length ? <span className="chips-inline">{services.map((s) => <a key={s.id} className="chip" href={href('map', s.id)}>{s.name}</a>)}</span> : <span className="faint">{r.role === 'library' ? tr('No se despliega') : tr('Ninguno detectado')}</span>}
                        {own.length > 0 && <div className="faint" style={{ fontSize: 11.5, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 4 }}><span style={{ whiteSpace: 'nowrap' }}>{tr('Entorno propio:')}</span>{own.map((e) => <a key={e.env} href={href('envs', e.env)} title={ENV_STATE[e.state]}><Status state={STATE_DOT[e.state]}>{e.env}</Status></a>)}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {adding && <AddProject onClose={() => setAdding(false)} onDone={() => { repos.reload(); toast(tr('Añadido. Pulsa «Releer el código»')); }} />}
    </div>
  );
}

interface Probe { exists: boolean; isGit: boolean; origin: string | null; files: number; overlap?: string; wide?: true }
const kebab = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');

/** «Añadir proyecto»: a git repo (cloned by Laru or one you have) or a folder, probed as you type its path. */
function AddProject({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState<'git' | 'folder'>('git');
  const [url, setUrl] = useState(''), [branch, setBranch] = useState(''), [name, setName] = useState(''), [title, setTitle] = useState(''), [role, setRole] = useState('service');
  const [clone, setClone] = useState<'laru' | 'mine'>('laru'), [path, setPath] = useState(''), [ignore, setIgnore] = useState('');
  const [probe, setProbe] = useState<Probe | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const ids = useId();
  const local = kind === 'folder' || clone === 'mine';
  useEffect(() => {
    if (!local || !path.trim()) { setProbe(null); return; }
    const t = setTimeout(() => api<Probe>(`/api/repos/probe?path=${encodeURIComponent(path.trim())}${kind === 'folder' && ignore.trim() ? `&ignore=${encodeURIComponent(ignore)}` : ''}`).then(setProbe, () => setProbe(null)), 300);
    return () => clearTimeout(t);
  }, [local, path, kind, ignore]);
  const probeText = !probe ? '' : !probe.exists ? tr('No existe esa carpeta') : probe.wide ? tr('Es demasiado amplia para ser un proyecto: elige la carpeta del proyecto') : probe.overlap ? tr('Se solapa con {overlap}', { overlap: probe.overlap }) : probe.origin ? tr('Es un clon de {origin}: se añade como repositorio git', { origin: probe.origin }) : `${probe.files >= 20000 ? tr('20.000+ ficheros: añade «Ignorar además» para lo generado') : tr('{n} ficheros', { n: probe.files.toLocaleString(LOCALE) })}${probe.isGit ? tr(', git sin remoto') : tr(', sin git')}`;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await api<{ name: string; cloning?: boolean }>('/api/repos/add', { method: 'POST', body: kind === 'folder'
        ? { source: path.trim(), name: name || undefined, title: title || undefined, role, ignore: ignore.split(',').map((x) => x.trim()).filter(Boolean) }
        : { source: url.trim(), branch: branch || undefined, name: name || undefined, role, ...(clone === 'mine' ? { link: path.trim() } : {}) } });
      if (r.cloning) toast(tr('Clonando {name}…', { name: r.name }));
      onDone(); onClose();
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  const roles = Object.entries(ROLE).map(([key, label]) => ({ key, label }));
  return (
    <Dialog title={tr('Añadir proyecto')} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="dlg-body form">
          <Segmented label={tr('Tipo de proyecto')} value={kind} onChange={(k) => { setKind(k); setProbe(null); }} options={[{ key: 'git', label: tr('Repositorio git') }, { key: 'folder', label: tr('Carpeta') }]} />
          {kind === 'git' ? <>
            <label className="fld"><span className="l">URL</span><input className="mono" data-autofocus required value={url} onChange={(e) => { setUrl(e.target.value); if (!name) setName(''); }} placeholder="git@github.com:org/payments.git" autoComplete="off" spellCheck={false} /></label>
            <label className="fld"><span className="l">{tr('Rama')}</span><input className="mono" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder={tr('main')} autoComplete="off" spellCheck={false} aria-describedby={`${ids}-b`} /><span className="h" id={`${ids}-b`}>{tr('Vacío: la rama por defecto del remoto')}</span></label>
            <div className="fld">
              <span className="l" aria-hidden="true">{tr('Clon')}</span>
              <Segmented label={tr('Clon')} value={clone} onChange={setClone} options={[{ key: 'laru', label: tr('Que Laru lo clone') }, { key: 'mine', label: tr('Ya lo tengo') }]} />
            </div>
          </> : null}
          {local && (
            <label className="fld">
              <span className="l">{kind === 'folder' ? tr('Carpeta') : tr('Ya lo tengo en')}</span>
              <input className="mono" data-autofocus={kind === 'folder' || undefined} required value={path} onChange={(e) => { setPath(e.target.value); if (kind === 'folder' && !name) setName(''); }} placeholder="~/code/vaultflow-audit" autoComplete="off" spellCheck={false} aria-describedby={`${ids}-p`} />
              <span className="h" id={`${ids}-p`} aria-live="polite">{probeText}</span>
            </label>
          )}
          <label className="fld"><span className="l">{tr('Nombre')}</span><input className="mono" value={name} onChange={(e) => setName(kebab(e.target.value))} placeholder={kind === 'folder' ? kebab(path.split('/').pop() ?? '') || tr('audit') : kebab((url.split(/[/:]/).pop() ?? '').replace(/\.git$/, '')) || tr('payments')} autoComplete="off" spellCheck={false} /></label>
          {kind === 'folder' && <label className="fld"><span className="l">{tr('Título')}</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={tr('Auditoría')} autoComplete="off" /></label>}
          <div className="fld"><span className="l" aria-hidden="true">{tr('Papel')}</span><Segmented label={tr('Papel')} value={role} onChange={setRole} options={roles} /></div>
          {kind === 'folder' && <>
            <p className="h">{tr('Se ignoran node_modules/, target/, .env… y lo que diga su .gitignore.')}</p>
            <label className="fld"><span className="l">{tr('Ignorar además')}</span><input className="mono" value={ignore} onChange={(e) => setIgnore(e.target.value)} placeholder={tr('data/, *.zip')} autoComplete="off" spellCheck={false} /></label>
          </>}
          {error && <p className="form-err" role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" className="btn" onClick={onClose}>{tr('Cancelar')}</button>
          <button className="btn primary" disabled={busy || Boolean(local && probe && (!probe.exists || probe.wide || probe.overlap))}>{tr('Añadir')}</button>
        </footer>
      </form>
    </Dialog>
  );
}

/**
 * A project: what its documentation says of it (why it exists, how to work in it, how it ships, what must pass, how its
 * code is organised, its traps), what its code holds by the map, the features whose code lives in it, and the pieces
 * that live in it (its conventions, guides, versioning, artifacts, stack). Its documentation is a piece whose id is the
 * project's own, as a service's is: written from here, read by the agents with the rest.
 */
const TOOL: Record<string, string> = { jacoco: 'JaCoCo', lcov: 'lcov', cobertura: 'Cobertura', goprofile: 'go test', clover: 'Clover', simplecov: 'SimpleCov' };
/** A build Laru could not measure, and why (the service's key, and its English). */
type CoverageSkip = { name: string; key: string; why: string };

/** Covered of all in percent, one decimal, as a number (`pct` says it in words). */
const share = (c: { covered: number; total: number }) => (c.total ? Math.round((c.covered / c.total) * 1000) / 10 : 0);
const pctText = (n: number) => `${dec(n)} %`;
/** A percent in a donut's middle: whole, its sign small. */
const fig = (n: number) => <>{dec(Math.round(n * 10) / 10)}<small>%</small></>;
/** A meter as wide as its place (it is only as wide as its words otherwise). */
const WIDE = { display: 'inline-grid', minWidth: 240, maxWidth: '100%' } as const;
/**
 * A fact with its ring beside it (above it, where the fact is too narrow): the ring's arcs move to a new measurement, and
 * it turns while one is taken.
 */
const RingFact = ({ parts, total, value, of, running }: { parts: Part[]; total: number; value: string; of: string; running?: boolean }) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px' }}>
    <Donut size={36} parts={parts} total={total} running={running} />
    <span style={{ display: 'grid', gap: 2, color: 'var(--ink-1)' }}><b className="num">{value}</b><span>{of}</span></span>
  </div>
);
/** A job's build in its panel's words, without the project the page already is: «Midiendo api con Gradle…». */
const building = (say: (v: { name: string; tool: string }) => string) => (j: LiveJob) => (j.phase?.key === 'build' ? say({ name: j.phase.name.replace(/^[^:]+:/, ''), tool: toolName(j.phase.tool) }) : undefined);
/** The folder the files of a list all share, said once over them («com/acme/»); none for a single file. */
const commonDir = (files: string[]) => {
  if (files.length < 2) return '';
  let c = files[0].slice(0, files[0].lastIndexOf('/') + 1);
  for (const f of files) while (c && !f.startsWith(c)) c = c.slice(0, c.slice(0, -1).lastIndexOf('/') + 1);
  return c;
};

/**
 * What its own tests run of its code, by the report each of its builds left: a ring of all its lines, measured again from
 * here as the job goes (each build a step, its output folded), then each build's lines and branches as rings and its least
 * covered files against the minimum; what it changed against the same minimum; the builds Laru cannot measure and why.
 */
function CoveragePanel({ cov, repo, job }: { cov?: RepoCoverage; repo: string; job: LiveJob }) {
  const diff = useApi<DiffCoverage>(`/api/diff-coverage?repo=${encodeURIComponent(repo)}`).data;
  const on = job.phase?.key === 'build' ? job.phase.name : undefined, has = Boolean(cov?.reports.length);
  // what it was when a measurement started: the result says whether it moved, and only a move counts up
  const before = useRef<number | undefined>(undefined);
  useEffect(() => { if (job.state === 'running') before.current = cov?.reports.length ? share(cov.lines) : undefined; }, [job.state]); // eslint-disable-line react-hooks/exhaustive-deps -- once per measurement, when it starts
  const moved = before.current !== undefined && cov ? Math.round((share(cov.lines) - before.current) * 10) / 10 : undefined;
  return (
    <section className="panel" aria-labelledby="cov-h">
      <header><h3 id="cov-h">{tr('Cobertura de su código')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      {cov && <SummaryHead parts={has ? [{ tone: 'ok', n: cov.lines.covered, label: tr('líneas ejecutadas') }, { tone: 'idle', n: cov.lines.total - cov.lines.covered, label: tr('sin ejecutar') }] : []} total={cov.lines.total}
        figure={has ? fig(share(cov.lines)) : undefined} running={job.state === 'running'} fresh={job.fresh && moved !== 0}
        headline={has ? tr('Sus pruebas ejecutan el {pct} % de sus líneas', { pct: pct(cov.lines) }) : tr('Sin medir')}
        sub={has && cov.branches && <span>{pct(cov.branches)} % {tr('de {n} ramas', { n: cov.branches.total })}</span>}
        action={<LiveAction job={job} icon={Gauge} label={tr('Medir la cobertura')} again={tr('Medir de nuevo')} phase={building((v) => tr('Midiendo {name} con {tool}…', v))}
          result={(_r, fresh) => (fresh && has && cov ? <span>{pct(cov.lines)} % {tr('de {n} líneas', { n: cov.lines.total })}{moved !== undefined && <span className="faint">{' · '}{moved ? tr('{d} puntos', { d: `${moved > 0 ? '+' : ''}${dec(moved)}` }) : tr('sin cambios')}</span>}</span> : null)} />} />}
      <p className="api-note">{tr('Lo que sus propias pruebas ejecutan de su código, según el informe que deja cada build en su formato: JaCoCo, lcov, Cobertura, go test, Clover o SimpleCov. «Medir la cobertura» corre todas sus pruebas con cobertura, con la herramienta de cada lenguaje.')}</p>
      <Gaps subject={`repo:${repo}`} of={(x) => x.key === 'coverage-tool'} />
      {diff && (diff.lines.total > 0 || diff.unmeasured.length > 0) && (
        <section className="link-group" aria-label={tr('Lo que cambiaste')}>
          <h4>{tr('Lo que cambiaste')} <span className="faint">{tr('desde {base}', { base: diff.base.slice(0, 7) })}</span></h4>
          {diff.lines.total > 0 && <p className="group-why"><span style={WIDE}><Meter value={share(diff.lines)} target={diff.minimum} max={100} label={plural(diff.lines.total, tr('línea'), tr('líneas'))} format={pctText} /></span>{diff.stale ? <span className="faint">{' · '}{tr('el informe es anterior al cambio: vuelve a medirla')}</span> : null}</p>}
          <ul className="feed">
            {diff.files.filter((f) => f.uncovered.length).map((f) => <li key={f.file}><span className="mono">{f.file}</span>{' '}<span className="faint">{tr('sin ejecutar: líneas {lines}', { lines: f.uncovered.join(', ') })}</span></li>)}
            {diff.unmeasured.map((f) => <li key={f}><span className="mono">{f}</span>{' '}<span className="faint">{tr('ningún informe la cuenta')}</span></li>)}
          </ul>
        </section>
      )}
      {diff && !diff.lines.total && !diff.unmeasured.length && <p className="api-note">{tr('Nada ha cambiado desde {base}: la cobertura de lo cambiado (mínimo {m} %) no tiene líneas que medir.', { base: diff.base.slice(0, 7), m: diff.minimum })}</p>}
      {!cov ? <div className="body"><Skeleton lines={3} /></div>
        : !cov.reports.length ? <div className="empty">{tr('Ningún build de este proyecto ha dejado un informe de cobertura. «Medir la cobertura» corre sus pruebas con ella, o la de su propio build aparece aquí.')}</div>
        : cov.reports.map((r) => {
          const ring = on === `${repo}:${r.project || '.'}`, common = commonDir(r.worst.map((f) => f.file));
          return (
            <section key={r.path} className="link-group" aria-label={r.project || '.'} aria-busy={ring || undefined}>
              <h4><span className="mono">{r.project || '.'}</span>{' '}<span className="faint">{TOOL[r.tool]} · {r.byLaru ? tr('medida por Laru') : r.path} · {ago(new Date(r.at).toISOString())}</span>
                {ring && <span className="tstat run"><LoaderCircle className="tc-spin" aria-hidden="true" />{tr('Midiendo…')}</span>}</h4>
              <div className="facts">
                <RingFact parts={[{ tone: 'ok', n: r.lines.covered }]} total={r.lines.total} value={`${pct(r.lines)} %`} of={tr('de {n} líneas', { n: r.lines.total })} running={ring} />
                {r.branches && <RingFact parts={[{ tone: 'ok', n: r.branches.covered }]} total={r.branches.total} value={`${pct(r.branches)} %`} of={tr('de {n} ramas', { n: r.branches.total })} running={ring} />}
                <div><b className="num">{r.files}</b><span>{tr('ficheros')}</span></div>
              </div>
              {r.worst.length > 0 && <div className="scroll-x"><table className="t cov-worst">{common && <caption className="faint">{tr('Bajo {dir}', { dir: common })}</caption>}<thead><tr><th>{tr('Los ficheros menos cubiertos')}</th><th>{tr('Líneas cubiertas')}</th></tr></thead>
                <tbody>{r.worst.map((f) => (
                  <tr key={f.file}><td className="mono" title={f.file}><span className="faint">{slashed(f.file.slice(common.length, f.file.lastIndexOf('/') + 1))}</span><span style={{ whiteSpace: 'nowrap' }}>{f.file.split('/').pop()}</span></td>
                    {/* against the minimum the project holds what it changes to: how far each file is from it */}
                    <td>{diff ? <span style={WIDE}><Meter value={share(f)} target={diff.minimum} max={100} label={<span className="num">{f.covered} / {f.total}</span>} format={pctText} /></span> : <span className="num">{f.covered} / {f.total} · {pct(f)} %</span>}</td></tr>
                ))}</tbody></table></div>}
            </section>
          );
        })}
    </section>
  );
}

/** Killed (or timed out) of the valid mutants, as the tools count their score. */
const killed = (c: MutationCounts) => ({ covered: c.killed + c.timeout, total: c.killed + c.timeout + c.survived + c.noCoverage });
/** Mutants as a ring: those the tests kill, those that survive them, and those no test runs. */
const mutants = (c: MutationCounts): Part[] => [{ tone: 'ok', n: killed(c).covered, label: tr('muertos') }, { tone: 'err', n: c.survived, label: tr('sobreviven') }, { tone: 'warn', n: c.noCoverage, label: tr('ninguna prueba los ejecuta') }];
type MutationAsked = { skipped: CoverageSkip[]; unplanned: string[] };

/**
 * How many mutants of what changed its tests kill: a ring of all of them against the minimum, mutated again from here as
 * the job goes (each build a step, its output folded), each build's ring and every mutant its tests let live; the builds
 * Laru cannot mutate and why.
 */
function MutationPanel({ repo }: { repo: string }) {
  const { data: m, reload } = useApi<RepoMutation>(`/api/mutation?repo=${encodeURIComponent(repo)}`);
  const gaps = useApi<Gap[]>('/api/gaps').data;
  const job = useJob(jobSpec('mutation', { repo }), reload);
  const [asked, setAsked] = useState<MutationAsked>();
  // started here rather than by the job's own start: its answer says the builds it could not mutate and what no build of a
  // language it mutates holds, which its status does not keep
  const live: LiveJob = { ...job, start: () => api<MutationAsked>('/api/mutation/run', { method: 'POST', body: { repo } }).then((r) => { setAsked(r); job.reload(); }) };
  // a build the gaps already say (from the start) is not said twice
  const skipped = (asked?.skipped ?? []).filter((s) => !gaps?.some((x) => x.key === 'mutation-tool' && x.params.build === s.name));
  const has = m?.score !== undefined;
  // nothing changed since the reference: no mutant to make (the coverage panel says it too)
  const diff = useApi<DiffCoverage>(`/api/diff-coverage?repo=${encodeURIComponent(repo)}`).data, still = Boolean(diff && !diff.lines.total && !diff.unmeasured.length);
  return (
    <section className="panel" aria-labelledby="mut-h">
      <header><h3 id="mut-h">{tr('Pruebas de mutación de lo cambiado')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      {m && <SummaryHead parts={has ? mutants(m.counts) : []} total={killed(m.counts).total} figure={has ? fig(m.score!) : undefined} running={job.state === 'running'} fresh={job.fresh}
        headline={has ? tr('{pct} % de los mutantes muertos', { pct: dec(m.score!) }) : still ? tr('Nada que mutar') : tr('Sin medir')}
        sub={m.minimum === undefined ? undefined : has ? <span style={WIDE}><Meter value={m.score!} target={m.minimum} max={100} label={tr('Mutantes muertos')} format={pctText} /></span> : <span>{tr('mínimo {m} %', { m: m.minimum })}</span>}
        action={<LiveAction job={live} icon={Bug} label={tr('Mutar lo cambiado')} disabled={still && job.state !== 'running'} title={still ? tr('Nada ha cambiado desde la referencia') : undefined} phase={building((v) => tr('Mutando {name} con {tool}…', v))}
          result={(_r, fresh) => (fresh && has ? <span>{tr('{pct} % de los mutantes muertos', { pct: dec(m.score!) })}</span> : null)} />} />}
      <p className="api-note">{tr('Cuántos de los mutantes que la herramienta de cada lenguaje hace del código que cambiaste desde la referencia matan sus pruebas: Stryker, Stryker.NET, PIT, mutmut, Infection, cargo-mutants, mutant y, en Go, gremlins o go-mutesting. Cada mutante que sobrevive es una prueba por escribir.')}</p>
      <Gaps subject={`repo:${repo}`} of={(x) => x.key === 'mutation-tool'} />
      {skipped.map((s) => <div key={s.name} className="notice warn"><TriangleAlert /><div><b>{s.name}</b>: {MUTATION_SKIPPED[s.key] ?? s.why}</div></div>)}
      {(asked?.unplanned.length ?? 0) > 0 && <div className="notice info"><TriangleAlert /><div>{tr('Sin mutar, porque ningún build de un lenguaje que Laru muta lo tiene:')}{' '}<span className="mono">{asked!.unplanned.join(', ')}</span></div></div>}
      {!m ? <div className="body"><Skeleton lines={2} /></div>
        : !m.reports.length ? <div className="empty">{still && diff ? tr('Nada ha cambiado desde {base}: no hay mutantes que hacer.', { base: diff.base.slice(0, 7) }) : tr('Todavía no se ha mutado lo que cambió en este proyecto. «Mutar lo cambiado» lo hace con la herramienta de su lenguaje.')}</div>
        : m.reports.map((r) => (
            <section key={r.project} className="link-group" aria-label={r.project || '.'}>
              <h4><span className="mono">{r.project || '.'}</span>{' '}<span className="faint">{toolName(r.tool)} · {tr('desde {base}', { base: r.base.slice(0, 7) })} · {ago(new Date(r.at).toISOString())}</span></h4>
              <div className="facts"><RingFact parts={mutants(r.counts)} total={killed(r.counts).total} value={`${pct(killed(r.counts)) ?? 0} %`} of={tr('de {n} mutantes', { n: killed(r.counts).total })} running={job.phase?.key === 'build' && job.phase.name === `${repo}:${r.project || '.'}`} /><div><b className="num">{r.counts.survived}</b><span>{tr('sobreviven')}</span></div><div><b className="num">{r.counts.noCoverage}</b><span>{tr('ninguna prueba los ejecuta')}</span></div></div>
              {r.files.length > 0 && <div className="scroll-x"><table className="t"><thead><tr><th>{tr('Fichero cambiado')}</th><th>{tr('Mutantes muertos')}</th></tr></thead>
                <tbody>{r.files.map((f) => <tr key={f.file}><td className="mono">{f.file}</td><td className="num">{killed(f).covered} / {killed(f).total}{killed(f).total ? ` · ${pct(killed(f))} %` : ''}</td></tr>)}</tbody></table></div>}
              {r.survivors.length > 0 && <ul className="feed" aria-label={tr('Mutantes que sobreviven')}>
                {r.survivors.slice(0, 50).map((s, i) => <li key={i}><span className="mono">{s.file || '?'}{s.line ? `:${s.line}` : ''}</span>{' '}{s.mutator}{s.description ? <span className="faint">{' · '}{s.description}</span> : null}{' '}<span className={`chip ${s.uncovered ? 'warn' : 'err'}`}>{s.uncovered ? tr('ninguna prueba lo ejecuta') : tr('sobrevive')}</span></li>)}
                {r.survivors.length > 50 && <li className="faint">{tr('y {n} más', { n: r.survivors.length - 50 })}</li>}
              </ul>}
            </section>
          ))}
    </section>
  );
}

/** A project's sections, each a step of the history (`#/repos/<name>/t/<tab>`), «Documentación» at the project's own address. */
const REPO_TABS = ['doc', 'features', 'coverage', 'code'];

function RepoSheet({ g, k, repo, snapshots, refresh, reread, tab: asked }: { g: Indexed; k?: KnowledgeData; repo: RepoStatus; snapshots: DiskReport['snapshots']; refresh: ReactNode; reread: () => void; tab?: string }) {
  const tree = useApi<{ dirs: string[]; commit: string }>(`/api/repo-tree?repo=${encodeURIComponent(repo.name)}`);
  const covApi = useApi<AppCoverage & { skipped?: CoverageSkip[] }>(`/api/coverage?repo=${encodeURIComponent(repo.name)}`), cov = covApi.data?.repos[0];
  // a measurement goes on whichever tab is open: its tab and its fact say so; when it ends, its reports and what changed are read again
  const diffApi = useApi<DiffCoverage>(`/api/diff-coverage?repo=${encodeURIComponent(repo.name)}`);
  const covJob = useJob(jobSpec('coverage', { repo: repo.name }), () => { covApi.reload(); diffApi.reload(); }), measuring = covJob.state === 'running';
  const tab = REPO_TABS.includes(asked ?? '') ? asked! : 'doc';
  const setTab = (t: string) => { location.hash = t === 'doc' ? href('repos', repo.name) : href('repos', repo.name, 't', t); };
  const node = g.nodes.get(`repo:${repo.name}`);
  if (!node) return <section className="panel repo-sheet"><div className="empty">{tr('Aún no se ha leído el código de')}{' '}{repo.name}{tr('. Pulsa «Releer el código».')}</div></section>;
  const piece = k?.pieces.find((p) => p.id === node.id), app = k?.pieces.find((p) => p.type === 'application');
  const services = g.out(node.id).filter((f) => f.p === 'contains').map((f) => g.nodes.get(f.o)!);
  // the documented features whose anchored code is in this project, each with the services of it that hold that code
  const features = (k?.pieces ?? []).filter((p) => (p.type === 'module' || p.type === 'process') && p.homes?.projects.includes(node.id));
  const facets = piece && k ? k.pieces.filter((p) => p.parent === piece.id) : [];
  const sum = (p: string) => services.reduce((n, s) => n + g.out(s.id).filter((f) => f.p === p).length, 0);
  const tests = services.reduce((n, s) => n + Object.values((s.attrs?.tests ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0), 0);
  const roots = new Map(services.map((s) => [String(s.attrs?.dir), s]));
  const facts: Array<[number | string, string, string?]> = [[services.length, tr('Servicios')], [features.length, tr('Features')], [sum('exposes'), 'Endpoints'], [new Set(services.flatMap((s) => g.out(s.id).filter((f) => f.p === 'maps-table').map((f) => f.o))).size, tr('Tablas')], [new Set(services.flatMap((s) => g.out(s.id).filter((f) => f.p === 'publishes' || f.p === 'consumes').map((f) => f.o))).size, tr('Temas')], [new Set(services.flatMap((s) => g.out(s.id).filter((f) => f.p === 'reads-var').map((f) => f.o))).size, tr('Variables leídas')], [tests, tr('Pruebas')], [measuring ? tr('Midiendo…') : !covApi.data ? '…' : cov?.reports.length ? `${pct(cov.lines)} %` : tr('Sin medir'),
    tr('Cobertura'), cov?.reports.length && covApi.data?.skipped?.length ? tr('Cobertura de {builds}', { builds: cov.reports.map((r) => r.project.split('/').pop() || '.').join(', ') }) : undefined]];
  const anchor = `repo:${repo.name}@${String(node.attrs?.commit).slice(0, 7)}`;
  const kinds = [...new Set(facets.map((f) => f.type))];
  const write = href('docs', 'new', 'project', app?.id ?? '-', node.id);

  return (
    <>
    <div className="head">
      <div style={{ minWidth: 0 }}>
        <span className="type-badge">{repo.source === 'folder' ? <FolderOpen /> : <GitBranch />}{tr('Proyecto')}{ROLE[repo.role] ? `, ${ROLE[repo.role].toLowerCase()}` : ''}</span>
        <h1 style={{ marginTop: 10 }}>{repo.name}</h1>
        <p>{piece ? <Inline text={piece.summary} /> : <span className="faint">{tr('Sin documentar todavía.')}</span>}</p>
        <div className="idline"><span className="mono">{anchor}</span><CopyButton value={anchor} label={tr('Copiar el ancla')} /><Origin of="extracted" /><span className="mono">{repo.checkout}</span></div>
      </div>
      <div className="actions">
        {k && (piece ? <><a className="btn" href={href('docs', piece.id, 'edit')}><Pencil />{tr('Editar la documentación')}</a><AddMenu k={k} p={piece} /></>
          : <a className="btn primary" href={write}><Pencil />{tr('Documentar')}</a>)}
        {refresh}
      </div>
    </div>
    <section className="panel repo-sheet">
      {snapshots.length > 0 && <div className="faint" style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', alignItems: 'center', padding: '6px 16px', fontSize: 12 }}>{tr('Instantáneas (lo que se construyó):')}{' '}{snapshots.map((s) => <span key={s.id} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><span className="mono">{s.id}</span> · {size(s.bytes)}<PathChip path={s.path} reveal={{ what: 'snapshot', id: s.id }} hide /></span>)}</div>}
      <div className="facts">{facts.map(([n, l, t]) => <div key={l} title={t}><b className="num">{n}</b><span>{l}{t && <span className="sr-only"> ({t})</span>}</span></div>)}</div>
      {/* what the map of it lacks (read by an older Laru), with the reading that brings it */}
      <Gaps subject={node.id} of={(x) => x.key === 'old-map'} onEnd={reread} />
    </section>

    <Tabs id="project" label={tr('Secciones de {name}', { name: repo.name })} value={tab} onChange={setTab} className="tabs piece-tabs" tabs={[{ key: 'doc', label: tr('Documentación') }, { key: 'features', label: tr('Features'), n: features.length }, { key: 'coverage', label: measuring ? <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><Donut size={12} parts={[]} running label={tr('Midiendo la cobertura')} />{tr('Cobertura')}</span> : tr('Cobertura') }, { key: 'code', label: tr('Código') }]} />
    <div role="tabpanel" id="project-panel" aria-labelledby={`project-tab-${tab}`}>
      {tab === 'doc' && (!k ? <section className="panel"><div className="body"><Skeleton lines={4} /></div></section> : piece ? (
        <>
          <PieceFields k={k} p={piece} />
          {kinds.map((t) => (
            <section key={t} className="panel" style={{ marginTop: 16 }}><header><h3>{piecesLabel(t)}</h3></header>
              <ul className="feed">{facets.filter((f) => f.type === t).map((x) => <PieceRow key={x.id} k={k} x={x} />)}</ul>
            </section>
          ))}
        </>
      ) : (
        <section className="panel"><div className="empty repo-undoc">
          <p>{tr('Este proyecto todavía no tiene documentación: lo que su código no dice de sí mismo, para quien trabaja en él y para los agentes.')}</p>
          <p className="faint">{tr('Se escribe en estas secciones:')}{' '}{(k.shapes.project?.fields ?? []).filter((f) => f.name !== 'diagrams').map((f) => f.heading).join(', ')}.</p>
          <a className="btn primary" href={write}><Pencil />{tr('Documentar')}</a>
        </div></section>
      ))}
      {tab === 'features' && (
        <section className="panel" aria-labelledby="feat-h">
          <header><h3 id="feat-h">{tr('Features en su código')}</h3><div className="meta"><Origin of="declared" /></div></header>
          <p className="api-note">{tr('Los módulos y procesos documentados cuyo código vive en este proyecto, por sus anclas, y el servicio que guarda cada uno: lo que Laru une del mapa y de la documentación.')}</p>
          {!k ? <div className="body"><Skeleton lines={3} /></div> : features.length ? (
            <ul className="feed">{features.map((p) => (
              <li key={p.id} className="feed-2 piece-row">
                <span className="piece-row-h"><a className="main rowlink" href={pageOf(p.id)}>{p.title}</a><span className="faint">{pieceLabel(p.type)}{p.kind ? `, ${KIND[p.kind] ?? p.kind}` : ''}</span></span>
                {p.summary && <span className="piece-row-d"><Inline text={p.summary} /></span>}
                {(p.homes?.services ?? []).some((id) => services.some((s) => s.id === id)) && <span className="chips-inline">{(p.homes?.services ?? []).flatMap((id) => services.find((s) => s.id === id) ?? []).map((s) => <a key={s.id} className="chip" href={href('map', s.id)}><Server size={12} />{s.name}</a>)}</span>}
              </li>
            ))}</ul>
          ) : <div className="empty">{tr('Ninguna feature documentada está anclada a su código: un módulo se ancla con')}{' '}<code>{repo.name}:ruta/**</code>.</div>}
        </section>
      )}
      {tab === 'coverage' && <><CoveragePanel cov={cov} repo={repo.name} job={covJob} /><div style={{ height: 16 }} /><MutationPanel repo={repo.name} /></>}
      {tab === 'code' && <>
        <section className="panel" aria-labelledby="code-h">
          <header><h3 id="code-h">{tr('Su código')}</h3><div className="meta"><Origin of="extracted" /></div></header>
          <div className="grid cols-2" style={{ gap: 0 }}>
            <div style={{ borderRight: '1px solid var(--line-1)' }}>
              {tree.loading ? <div className="body"><div className="sk" style={{ height: 120 }} /></div> : (
                <ul className="dirs" aria-label={tr('Estructura del proyecto')}>
                  {(tree.data?.dirs ?? []).map((d) => {
                    const depth = d.split('/').length - 1;
                    const svc = roots.get(d);
                    return <li key={d} style={{ paddingLeft: depth * 16 }}><Folder size={13} />{d.split('/').pop()}/{svc && <a className="chip accent svc" href={href('map', svc.id)}><Server size={12} />{svc.name}</a>}</li>;
                  })}
                </ul>
              )}
            </div>
            <div>
              <table className="t">
                <thead><tr><th>{tr('Servicio')}</th><th>{tr('Tecnología')}</th><th className="r">Endpoints</th><th className="r">{tr('Pruebas')}</th></tr></thead>
                <tbody>{services.map((s) => (
                  <tr key={s.id}>
                    <td><a className="rowlink" href={href('map', s.id)} style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><Server />{s.name}</a></td>
                    {/* a container says what runs in it when its logo knows (Spring Boot), not «contenedor» */}
                    <td><span className="lib-name">{s.kind === 'docker' && !s.attrs?.stack ? <TechIcon g={g} node={s} size={14} fallback={Server} named={kindOf(s)} /> : <><TechIcon g={g} node={s} size={14} fallback={Server} />{kindOf(s)}</>}</span></td>
                    <td className="r num">{g.out(s.id).filter((f) => f.p === 'exposes').length}</td>
                    <td className="r num">{Object.values((s.attrs?.tests ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0) || <span className="faint">0</span>}</td>
                  </tr>
                ))}</tbody>
              </table>
              {!services.length && <div className="empty"><FileCode size={14} />{tr('Ningún servicio detectado: si este proyecto despliega algo, decláralo en')}{' '}<code>services:</code>{' '}{tr('de laru.yaml.')}</div>}
            </div>
          </div>
        </section>
        <div style={{ height: 16 }} />
        <SbomPanel id={node.id} name={repo.name} services={services.map((s) => s.id)} jvm={services.filter((s) => g.out(s.id).some((f) => f.o.startsWith('dep:maven:'))).map((s) => s.id)} />
        <div style={{ height: 16 }} />
        <DebtSummary repo={repo.name} features={features.map((f) => f.id)} app={app?.id} />
      </>}
    </div>
    </>
  );
}

/** A component of a CycloneDX SBOM, as much of it as its summary reads. */
type SbomComponent = { type: string; name: string; purl: string; version?: string };

/** A purl type as said: a base image, or its ecosystem's own name. */
const ECO: Record<string, [string, string]> = { docker: [tr('imagen base'), tr('imágenes base')], maven: ['Maven', 'Maven'], npm: ['npm', 'npm'], pypi: ['PyPI', 'PyPI'], golang: ['Go', 'Go'], nuget: ['NuGet', 'NuGet'], gem: ['RubyGems', 'RubyGems'], composer: ['Packagist', 'Packagist'], cargo: ['crates.io', 'crates.io'] };

/**
 * What its SBOM lists: a ring of its components with a version and those without one (no audit can read those), how many
 * of each kind of package (its libraries by ecosystem, its base images), the download, and what Laru could not work out of
 * those versions and why.
 */
function SbomPanel({ id, name, services, jvm }: { id: string; name: string; services: string[]; jvm: string[] }) {
  const sbom = useApi<{ components: SbomComponent[] }>(`/api/sbom?id=${encodeURIComponent(id)}`), all = sbom.data?.components;
  // its components against the last audit: the versions it resolved fill the SBOM, and those it found vulnerable are said
  const job = useJob<unknown, { last: Audit | null }>(jobSpec('audit'), sbom.reload), last = job.data?.last;
  const bad = new Map((last ? services.flatMap((s) => last.services[s]?.packages ?? []) : []).map((p) => [`${p.name}@${p.version}`, p]));
  const hit = (all ?? []).flatMap((c) => { const p = c.version && bad.get(`${c.name}@${c.version}`); return p ? [p] : []; });
  const none = all?.filter((c) => !c.version).length ?? 0, vulnerable = hit.length, eco = new Map<string, number>();
  const severities: Partial<Record<string, number>> = {};
  for (const v of hit.flatMap((p) => p.vulns)) severities[v.severity] = (severities[v.severity] ?? 0) + 1;
  for (const c of all ?? []) { const k = /^pkg:([^/]+)/.exec(c.purl)?.[1] ?? '?'; eco.set(k, (eco.get(k) ?? 0) + 1); }
  return (
    <section className="panel" aria-labelledby="sbom-h">
      <header><h3 id="sbom-h">{tr('Lista de materiales (SBOM)')}</h3><div className="meta"><Origin of="extracted" />{' '}<ActionButton sm icon={Download} run={() => api(`/api/sbom?id=${encodeURIComponent(id)}`).then((b) => download(`${name}.cdx.json`, JSON.stringify(b, null, 2), 'application/vnd.cyclonedx+json'))}>{tr('Descargar el SBOM')}</ActionButton></div></header>
      {!all ? <div className="body"><Skeleton lines={2} /></div> : (
        <SummaryHead parts={[{ tone: 'err', n: vulnerable, label: tr('con vulnerabilidades') }, { tone: 'ok', n: all.length - none - vulnerable, label: last ? tr('sin vulnerabilidades conocidas') : tr('con versión') }, { tone: 'warn', n: none, label: tr('sin versión') }]} total={all.length}
          running={job.state === 'running'} fresh={job.fresh}
          headline={vulnerable ? tr('{n} de {all} componentes con vulnerabilidades conocidas', { n: vulnerable, all: all.length }) : plural(all.length, tr('componente'), tr('componentes'))}
          sub={<>{[...eco].map(([k, n]) => <span key={k}>{ECO[k] ? plural(n, ECO[k][0], ECO[k][1]) : `${n} ${k}`}</span>)}{last && <span>{tr('revisadas {ago} con OSV', { ago: ago(last.at) })}</span>}</>}
          action={<LiveAction job={job} icon={ShieldCheck} primary={!last} label={last ? tr('Revisar de nuevo') : tr('Revisar vulnerabilidades')} again={tr('Revisar de nuevo')} body={jvm.length ? { resolve: jvm } : undefined}
            title={jvm.length ? tr('Su propio Maven o Gradle resuelve el árbol de sus dependencias y se cruzan todas con OSV') : undefined} result={(_r, fresh) => (fresh ? tr('Revisión terminada') : null)} />} />
      )}
      {vulnerable > 0 && <div className="body" style={{ paddingTop: 0 }}><SeverityBar counts={severities} fresh={job.fresh} /></div>}
      <p className="api-note">{tr('CycloneDX 1.5: las librerías de sus servicios con la versión que resolvió su lockfile, en cada lenguaje, y sus imágenes base')}</p>
      <Gaps subject={services} of={(x) => x.key === 'versions' || x.key === 'lockfile' || x.key === 'tree-failed'} />
    </section>
  );
}

/**
 * The worst of the application's code that lives in this project (its most complex and its longest function, its biggest
 * file), tests aside, and its features by their duplicated code, with the way to all of the application's.
 */
function DebtSummary({ repo, features, app }: { repo: string; features: string[]; app?: string }) {
  const d = useApi<AppDebt>('/api/debt').data;
  const mine = (f: { file: string }) => f.file.startsWith(`${repo}:`), at = (file: string) => file.slice(repo.length + 1);
  const complex = d?.complex.find(mine), longest = d?.longest.find(mine), largest = d?.largest.find(mine), mods = d?.modules.filter((m) => features.includes(m.id)) ?? [];
  // none of the application's worst is here: nothing to say of it on this page (the application's page has it all)
  if (d?.files && !complex && !longest && !largest && !mods.length) return null;
  return (
    <section className="panel" aria-labelledby="debt-h">
      <header><h3 id="debt-h">{tr('Deuda técnica')}</h3><div className="meta"><Origin of="extracted" />{app && <>{' · '}<a className="rowlink" href={pageOf(app)}>{tr('Del aplicativo')} ›</a></>}</div></header>
      {!d ? <div className="body"><Skeleton lines={2} /></div> : !d.files ? <div className="empty">{tr('Todavía no hay código leído que medir.')}</div> : <>
        <div className="body"><div className="stats">
          {complex && <div className="stat"><span className="k">{tr('Lo más complejo')}</span><span className="v" style={over(complex.complexity > COMPLEX)}>{complex.complexity}</span><span className="s clip" title={`${at(complex.file)}:${complex.line}`}>{tr('de complejidad, {name}', { name: complex.name })}</span><Complexity n={complex.complexity} top={complex.complexity} /></div>}
          {longest && <div className="stat"><span className="k">{tr('La función más larga')}</span><span className="v">{tr('{n} líneas', { n: longest.length.toLocaleString(LOCALE) })}</span><span className="s clip" title={`${at(longest.file)}:${longest.line}`}>{longest.name}</span></div>}
          {largest && <div className="stat"><span className="k">{tr('El fichero más grande')}</span><span className="v">{tr('{n} líneas', { n: largest.code.toLocaleString(LOCALE) })}</span><span className="s clip" title={at(largest.file)}>{largest.file.split('/').pop()}</span></div>}
          {mods.length > 0 && (() => { const dup = mods.reduce((n, m) => n + m.duplicated, 0), code = mods.reduce((n, m) => n + m.code, 0); return (
            <div className="stat"><span className="k">{tr('Duplicado')}</span><span className="v" style={over(shareOf(dup, code) > DUPLICATED)}>{tr('{n} líneas', { n: dup.toLocaleString(LOCALE) })}</span><span className="s">{tr('en bloques que se repiten')}</span><Bar value={shareOf(dup, code)} target={DUPLICATED} better="lower" format={percent} /></div>
          ); })()}
        </div></div>
        {mods.length > 0 && (
          <section className="link-group" aria-label={tr('Por módulo')}><h4>{tr('Por módulo')}</h4>
            <div className="scroll-x"><table className="t">
              <thead><tr><th>{tr('Módulo')}</th><th className="r">{tr('Líneas de código')}</th><th style={{ width: '15em' }}>{tr('Duplicado')}</th><th style={{ width: '14em' }}>{tr('Complejidad máxima')}</th><th className="r">{tr('Marcas de deuda')}</th></tr></thead>
              <tbody>{mods.map((m) => (
                <tr key={m.id}><td className="two"><a className="rowlink" href={href('docs', m.id, 't', 'code')}>{m.title}</a></td><td className="two r num">{m.code.toLocaleString(LOCALE)}</td>
                  <td className="two"><Bar value={shareOf(m.duplicated, m.code)} target={DUPLICATED} better="lower" max={Math.max(DUPLICATED * 1.5, ...mods.map((x) => shareOf(x.duplicated, x.code)))} format={percent} /><span className="sub">{plural(m.duplicated, tr('línea'), tr('líneas'))}</span></td>
                  <td className="two">{m.worst ? <Complexity n={m.worst} top={Math.max(...mods.map((x) => x.worst))} /> : '—'}</td><td className="two r num">{m.markers}</td></tr>
              ))}</tbody>
            </table></div>
          </section>
        )}
      </>}
    </section>
  );
}

/** Where a project stands against what Laru read of it: up to date, with new code to read, never verified, or unreadable here. */
const stateOf = (r: RepoStatus): 'ok' | 'new' | 'none' | 'err' =>
  r.problem || !r.checkout ? 'err' : r.source === 'folder' ? (!r.readAt ? 'none' : r.changed ? 'new' : 'ok') : r.sinceVerified === null ? 'none' : r.sinceVerified ? 'new' : 'ok';

/** A project's state in a few words beside its icon. */
function RepoState({ r }: { r: RepoStatus }) {
  const st = stateOf(r);
  const [Icon, text] = st === 'ok' ? [CircleCheck, tr('Al día')] : st === 'new' ? [RefreshCw, r.source === 'folder' ? tr('{changed} fich. cambiaron desde que se leyó', { changed: r.changed ?? 0 }) : tr('+{sinceVerified} commits desde lo verificado', { sinceVerified: r.sinceVerified ?? 0 })]
    : st === 'none' ? [CircleDashed, tr('Sin verificar')] : [CircleX, r.problem ?? tr('No está en esta máquina')];
  return <span className={`tstat ${st === 'ok' ? 'ok' : st === 'new' ? 'run' : st === 'err' ? 'err' : ''}`}><Icon aria-hidden="true" />{text}</span>;
}

/**
 * The projects as one line: a ring of where they stand against what Laru read (up to date, new code to read or never
 * verified, unreadable here), what it says in words, and what they hold.
 */
function ReposSummary({ list, services }: { list: RepoStatus[]; services?: number }) {
  const states = list.map(stateOf), dirty = list.filter((r) => r.dirty > 0).length;
  const t = { passed: states.filter((x) => x === 'ok').length, failed: states.filter((x) => x === 'err').length, skipped: 0, none: states.filter((x) => x === 'new' || x === 'none').length };
  return (
    <div className="tsum">
      <Donut parts={[{ tone: 'ok', n: t.passed }, { tone: 'warn', n: t.none }, { tone: 'err', n: t.failed }]} total={list.length} size={34} />
      <div className="tsum-text">
        <p className="tsum-h">{t.failed ? tr('{n} de {all} no están en esta máquina', { n: t.failed, all: list.length }) : t.none ? tr('{n} de {all} con código que Laru no ha leído', { n: t.none, all: list.length }) : tr('Laru está al día con su código')}</p>
        <p className="tsum-sub"><span>{plural(list.length, tr('proyecto'), tr('proyectos'))}</span>{services !== undefined && <span>{plural(services, tr('servicio'), tr('servicios'))}</span>}{dirty > 0 && <span>{tr('{n} con cambios sin commitear', { n: dirty })}</span>}</p>
      </div>
    </div>
  );
}
