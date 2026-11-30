/**
 * Projects: git repos by URL and branch, or plain folders. Where each one stands, where it lives on this machine, and
 * the sheet extracted from what the map read (a repo's reference branch, a folder's content now).
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Bug, ChevronRight, CircleCheck, CircleDashed, CircleX, Download, FileCode, Folder, FolderOpen, Gauge, GitBranch, Pencil, Plus, RefreshCw, ScanText, Server, TriangleAlert } from 'lucide-react';
import { api, useApi, type AppCoverage, type DiffCoverage, type DiskReport, type EnvSummary, type Indexed, type KnowledgeData, type MutationCounts, type RepoCoverage, type RepoMutation, type RepoStatus } from '../api.ts';
import { ActionButton, CopyButton, Dialog, Origin, PathChip, Segmented, Skeleton, Status, Tabs, toast } from '../components/ui.tsx';
import { KIND, kindOf, pieceLabel, piecesLabel, plural, STATE_DOT } from '../lib/es.ts';
import { Inline } from '../lib/md.tsx';
import { href, pageOf } from '../lib/route.ts';
import { ago, dec, ENV_STATE, pct, size } from '../lib/es.ts';
import { tr, LOCALE } from '../lib/i18n.ts';
import { fromService } from '../lib/service-es.ts';
import { AddMenu, PieceFields, PieceRow } from './Docs.tsx';
import { Ring, type TestRun } from '../components/TestList.tsx';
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
          : !g ? <Skeleton lines={5} /> : <RepoSheet key={sel.name} g={g} k={kd.data} repo={sel} tab={tab} refresh={refresh(false)} snapshots={(disk.data?.snapshots ?? []).filter((s) => s.repo === sel.name)} />}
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
/** Why Laru could not measure a build, by its code. */
const SKIPPED: Record<string, string> = {
  'vitest-no-coverage': tr('Vitest mide la cobertura con @vitest/coverage-v8 (o -istanbul) y el proyecto no lo tiene: añádelo a sus devDependencies.'),
  'python-no-coverage': tr('pytest mide la cobertura con pytest-cov (o coverage) y el proyecto no declara ninguno: añade pytest-cov a sus dependencias de desarrollo.'),
  'dotnet-no-coverlet': tr('dotnet test mide la cobertura con el paquete coverlet.collector y ningún proyecto de pruebas lo tiene: añádelo al proyecto de pruebas.'),
  'ruby-no-simplecov': tr('Ruby mide la cobertura con SimpleCov y el Gemfile no lo tiene: añade gem «simplecov» a su grupo de pruebas.'),
  'php-no-phpunit': tr('PHP mide la cobertura con PHPUnit y composer.json no lo pide.'),
  'rust-no-llvm-cov': tr('Rust mide la cobertura con cargo-llvm-cov y esta máquina no lo tiene: cargo install cargo-llvm-cov.'),
};

/** What its own tests run of its code, by the report each of its builds left: lines and branches, and the least covered files. */
function CoveragePanel({ cov, known, repo, reload }: { cov?: RepoCoverage; known?: CoverageSkip[]; repo: string; reload: () => void }) {
  const runs = useApi<TestRun[]>('/api/tests/runs');
  const mine = (runs.data ?? []).filter((r) => r.coverage === repo), going = mine.filter((r) => r.code === undefined);
  // the last measurement of each build, when it did not end well: what it said
  const failed = [...new Map(mine.filter((r) => r.code !== undefined).map((r) => [r.name, r])).values()].filter((r) => r.code !== 0 && !going.some((g) => g.name === r.name));
  const [measured, setSkipped] = useState<CoverageSkip[]>([]);
  // the builds Laru cannot measure are said from the start (the service reads their manifests), not only after «Medir»
  const skipped = measured.length ? measured : known ?? [];
  // while it measures, ask how it goes; when a measurement ends, read the reports again
  const busy = going.length > 0;
  useEffect(() => { if (!busy) return; const t = setInterval(runs.reload, 1500); return () => clearInterval(t); }, [busy, runs.reload]);
  const ended = mine.length - going.length, seen = useRef(ended);
  useEffect(() => { if (ended > seen.current) reload(); seen.current = ended; }, [ended, reload]);
  const diff = useApi<DiffCoverage>(`/api/diff-coverage?repo=${encodeURIComponent(repo)}`).data;
  const measure = () => api<{ skipped: CoverageSkip[] }>('/api/coverage/run', { method: 'POST', body: { repo } }).then((r) => { setSkipped(r.skipped); runs.reload(); });
  return (
    <section className="panel" aria-labelledby="cov-h">
      <header><h3 id="cov-h">{tr('Cobertura de su código')}</h3><div className="meta"><Origin of="extracted" />{' '}<ActionButton sm icon={Gauge} disabled={busy} run={measure}>{tr('Medir la cobertura')}</ActionButton></div></header>
      <p className="api-note">{tr('Lo que sus propias pruebas ejecutan de su código, según el informe que deja cada build en su formato: JaCoCo, lcov, Cobertura, go test, Clover o SimpleCov. «Medir la cobertura» corre todas sus pruebas con cobertura, con la herramienta de cada lenguaje.')}</p>
      {going.map((r) => <div key={r.id} className="notice info"><CircleDashed /><div><b>{tr('Midiendo {name} con {tool}…', { name: r.name, tool: r.tool })}</b>{r.tail.length > 0 && <div className="faint mono">{r.tail.at(-1)}</div>}</div></div>)}
      {skipped.map((s) => <div key={s.name} className="notice warn"><TriangleAlert /><div><b>{s.name}</b>: {SKIPPED[s.key] ?? s.why}</div></div>)}
      {failed.map((r) => <div key={r.id} className="notice warn"><CircleX /><div><b>{tr('La medición de {name} terminó con {code}', { name: r.name, code: r.code ?? '' })}</b><pre className="trun-tail">{(r.errors.length ? r.errors : r.tail.slice(-14)).join('\n')}</pre></div></div>)}
      {diff && (diff.lines.total > 0 || diff.unmeasured.length > 0) && (
        <section className="link-group" aria-label={tr('Lo que cambiaste')}>
          <h4>{tr('Lo que cambiaste')} <span className="faint">{tr('desde {base}', { base: diff.base.slice(0, 7) })}</span></h4>
          {diff.lines.total > 0 && <p className="group-why"><span className={`chip ${diff.below ? 'err' : 'ok'}`}>{tr('{pct} % de {n} líneas cambiadas', { pct: pct(diff.lines) ?? 0, n: diff.lines.total })}</span>{' '}{tr('mínimo {m} %', { m: diff.minimum })}{diff.stale ? <span className="faint">{' · '}{tr('el informe es anterior al cambio: vuelve a medirla')}</span> : null}</p>}
          <ul className="feed">
            {diff.files.filter((f) => f.uncovered.length).map((f) => <li key={f.file}><span className="mono">{f.file}</span>{' '}<span className="faint">{tr('sin ejecutar: líneas {lines}', { lines: f.uncovered.join(', ') })}</span></li>)}
            {diff.unmeasured.map((f) => <li key={f}><span className="mono">{f}</span>{' '}<span className="faint">{tr('ningún informe la cuenta')}</span></li>)}
          </ul>
        </section>
      )}
      {diff && !diff.lines.total && !diff.unmeasured.length && <p className="api-note">{tr('Nada ha cambiado desde {base}: la cobertura de lo cambiado (mínimo {m} %) no tiene líneas que medir.', { base: diff.base.slice(0, 7), m: diff.minimum })}</p>}
      {!cov ? <div className="body"><Skeleton lines={3} /></div>
        : !cov.reports.length ? <div className="empty">{tr('Ningún build de este proyecto ha dejado un informe de cobertura. «Medir la cobertura» corre sus pruebas con ella, o la de su propio build aparece aquí.')}</div>
        : cov.reports.map((r) => (
          <section key={r.path} className="link-group" aria-label={r.project || '.'}>
            <h4><span className="mono">{r.project || '.'}</span>{' '}<span className="faint">{TOOL[r.tool]} · {r.byLaru ? tr('medida por Laru') : r.path} · {ago(new Date(r.at).toISOString())}</span></h4>
            <div className="facts"><div><b className="num">{pct(r.lines)} %</b><span>{tr('de {n} líneas', { n: r.lines.total })}</span></div>{r.branches && <div><b className="num">{pct(r.branches)} %</b><span>{tr('de {n} ramas', { n: r.branches.total })}</span></div>}<div><b className="num">{r.files}</b><span>{tr('ficheros')}</span></div></div>
            {r.worst.length > 0 && <div className="scroll-x"><table className="t"><thead><tr><th>{tr('Los ficheros menos cubiertos')}</th><th>{tr('Líneas cubiertas')}</th></tr></thead>
              <tbody>{r.worst.map((f) => <tr key={f.file}><td className="mono" title={f.file}><span className="faint">{f.file.slice(0, f.file.lastIndexOf('/') + 1)}</span>{f.file.split('/').pop()}</td><td className="num">{f.covered} / {f.total} · {pct(f)} %</td></tr>)}</tbody></table></div>}
          </section>
        ))}
    </section>
  );
}

const MUTATION_TOOL: Record<string, string> = { stryker: 'Stryker', 'stryker-net': 'Stryker.NET', pit: 'PIT', mutmut: 'mutmut', infection: 'Infection', 'cargo-mutants': 'cargo-mutants', gremlins: 'gremlins', 'go-mutesting': 'go-mutesting', mutant: 'mutant' };
/** Why Laru could not mutate a build, by its code. */
const MUTATION_SKIPPED: Record<string, string> = {
  'stryker-missing': tr('Stryker muta JavaScript y TypeScript y el proyecto no tiene @stryker-mutator/core: añádelo, con el runner de sus pruebas, a sus devDependencies.'),
  'pit-junit5': tr('PIT corre las pruebas de JUnit 5 con pitest-junit5-plugin, una dependencia del plugin pitest-maven: añade los dos al pom.'),
  'dotnet-no-stryker': tr('Stryker.NET muta el código .NET y ni las herramientas del proyecto (.config/dotnet-tools.json) ni esta máquina tienen dotnet-stryker: dotnet tool install dotnet-stryker.'),
  'python-no-mutmut': tr('Python muta con mutmut y el proyecto no lo declara: añade mutmut a sus dependencias de desarrollo.'),
  'php-no-infection': tr('PHP muta con Infection y composer.json no pide infection/infection.'),
  'rust-no-mutants': tr('Rust muta con cargo-mutants y esta máquina no lo tiene: cargo install cargo-mutants.'),
  'go-no-mutation': tr('Go muta con gremlins o go-mutesting y esta máquina no tiene ninguno: go install github.com/go-gremlins/gremlins/cmd/gremlins@latest.'),
  'ruby-no-mutant': tr('Ruby muta con mutant y el Gemfile no lo tiene: añade gem «mutant» y su integración (mutant-rspec o mutant-minitest).'),
  'ruby-mutant-config': tr('mutant lee su integración, sus requires y su uso de .mutant.yml y el proyecto no lo tiene: añádelo.'),
};
/** Killed (or timed out) of the valid mutants, as the tools count their score. */
const killed = (c: MutationCounts) => ({ covered: c.killed + c.timeout, total: c.killed + c.timeout + c.survived + c.noCoverage });

/** How many mutants of what changed its tests kill, build by build, each tool's own, and every mutant they let live. */
function MutationPanel({ repo }: { repo: string }) {
  const { data: m, reload } = useApi<RepoMutation>(`/api/mutation?repo=${encodeURIComponent(repo)}`);
  const runs = useApi<TestRun[]>('/api/tests/runs');
  const mine = (runs.data ?? []).filter((r) => r.mutation === repo), going = mine.filter((r) => r.code === undefined);
  const failed = [...new Map(mine.filter((r) => r.code !== undefined).map((r) => [r.name, r])).values()].filter((r) => r.code !== 0 && !going.some((g) => g.name === r.name));
  const [skipped, setSkipped] = useState<Array<{ name: string; key: string; why: string }>>([]);
  const [unplanned, setUnplanned] = useState<string[]>([]);
  const busy = going.length > 0;
  useEffect(() => { if (!busy) return; const t = setInterval(runs.reload, 1500); return () => clearInterval(t); }, [busy, runs.reload]);
  const ended = mine.length - going.length, seen = useRef(ended);
  useEffect(() => { if (ended > seen.current) reload(); seen.current = ended; }, [ended, reload]);
  const run = () => api<{ skipped: Array<{ name: string; key: string; why: string }>; unplanned: string[] }>('/api/mutation/run', { method: 'POST', body: { repo } }).then((r) => { setSkipped(r.skipped); setUnplanned(r.unplanned); runs.reload(); });
  return (
    <section className="panel" aria-labelledby="mut-h">
      <header><h3 id="mut-h">{tr('Pruebas de mutación de lo cambiado')}</h3><div className="meta"><Origin of="extracted" />{' '}<ActionButton sm icon={Bug} disabled={busy} run={run}>{tr('Mutar lo cambiado')}</ActionButton></div></header>
      <p className="api-note">{tr('Cuántos de los mutantes que la herramienta de cada lenguaje hace del código que cambiaste desde la referencia matan sus pruebas: Stryker, Stryker.NET, PIT, mutmut, Infection, cargo-mutants, mutant y, en Go, gremlins o go-mutesting. Cada mutante que sobrevive es una prueba por escribir.')}</p>
      {going.map((r) => <div key={r.id} className="notice info"><CircleDashed /><div><b>{tr('Mutando {name} con {tool}…', { name: r.name, tool: MUTATION_TOOL[r.tool] ?? r.tool })}</b>{r.tail.length > 0 && <div className="faint mono">{r.tail.at(-1)}</div>}</div></div>)}
      {skipped.map((s) => <div key={s.name} className="notice warn"><TriangleAlert /><div><b>{s.name}</b>: {MUTATION_SKIPPED[s.key] ?? s.why}</div></div>)}
      {unplanned.length > 0 && <div className="notice info"><TriangleAlert /><div>{tr('Sin mutar, porque ningún build de un lenguaje que Laru muta lo tiene:')}{' '}<span className="mono">{unplanned.join(', ')}</span></div></div>}
      {failed.map((r) => <div key={r.id} className="notice warn"><CircleX /><div><b>{tr('La mutación de {name} terminó con {code} sin dejar informe', { name: r.name, code: r.code ?? '' })}</b><pre className="trun-tail">{(r.errors.length ? r.errors : r.tail.slice(-14)).join('\n')}</pre></div></div>)}
      {!m ? <div className="body"><Skeleton lines={2} /></div>
        : !m.reports.length ? <div className="empty">{tr('Todavía no se ha mutado lo que cambió en este proyecto. «Mutar lo cambiado» lo hace con la herramienta de su lenguaje.')}</div>
        : <>
          {m.score !== undefined && <div className="link-group"><p className="group-why"><span className={`chip ${m.below ? 'err' : 'ok'}`}>{tr('{pct} % de los mutantes muertos', { pct: dec(m.score) })}</span>{m.minimum !== undefined && <>{' '}{tr('mínimo {m} %', { m: m.minimum })}</>}</p></div>}
          {m.reports.map((r) => (
            <section key={r.project} className="link-group" aria-label={r.project || '.'}>
              <h4><span className="mono">{r.project || '.'}</span>{' '}<span className="faint">{MUTATION_TOOL[r.tool] ?? r.tool} · {tr('desde {base}', { base: r.base.slice(0, 7) })} · {ago(new Date(r.at).toISOString())}</span></h4>
              <div className="facts"><div><b className="num">{pct(killed(r.counts)) ?? '—'} %</b><span>{tr('de {n} mutantes', { n: killed(r.counts).total })}</span></div><div><b className="num">{r.counts.survived}</b><span>{tr('sobreviven')}</span></div><div><b className="num">{r.counts.noCoverage}</b><span>{tr('ninguna prueba los ejecuta')}</span></div></div>
              {r.files.length > 0 && <div className="scroll-x"><table className="t"><thead><tr><th>{tr('Fichero cambiado')}</th><th>{tr('Mutantes muertos')}</th></tr></thead>
                <tbody>{r.files.map((f) => <tr key={f.file}><td className="mono">{f.file}</td><td className="num">{killed(f).covered} / {killed(f).total}{killed(f).total ? ` · ${pct(killed(f))} %` : ''}</td></tr>)}</tbody></table></div>}
              {r.survivors.length > 0 && <ul className="feed" aria-label={tr('Mutantes que sobreviven')}>
                {r.survivors.slice(0, 50).map((s, i) => <li key={i}><span className="mono">{s.file || '?'}{s.line ? `:${s.line}` : ''}</span>{' '}{s.mutator}{s.description ? <span className="faint">{' · '}{s.description}</span> : null}{' '}<span className={`chip ${s.uncovered ? 'warn' : 'err'}`}>{s.uncovered ? tr('ninguna prueba lo ejecuta') : tr('sobrevive')}</span></li>)}
                {r.survivors.length > 50 && <li className="faint">{tr('y {n} más', { n: r.survivors.length - 50 })}</li>}
              </ul>}
            </section>
          ))}
        </>}
    </section>
  );
}

/** A project's sections, each a step of the history (`#/repos/<name>/t/<tab>`), «Documentación» at the project's own address. */
const REPO_TABS = ['doc', 'features', 'coverage', 'code'];

function RepoSheet({ g, k, repo, snapshots, refresh, tab: asked }: { g: Indexed; k?: KnowledgeData; repo: RepoStatus; snapshots: DiskReport['snapshots']; refresh: ReactNode; tab?: string }) {
  const tree = useApi<{ dirs: string[]; commit: string }>(`/api/repo-tree?repo=${encodeURIComponent(repo.name)}`);
  const covApi = useApi<AppCoverage & { skipped?: CoverageSkip[] }>(`/api/coverage?repo=${encodeURIComponent(repo.name)}`), cov = covApi.data?.repos[0];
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
  const facts: Array<[number | string, string]> = [[services.length, tr('Servicios')], [features.length, tr('Features')], [sum('exposes'), 'Endpoints'], [new Set(services.flatMap((s) => g.out(s.id).filter((f) => f.p === 'maps-table').map((f) => f.o))).size, tr('Tablas')], [new Set(services.flatMap((s) => g.out(s.id).filter((f) => f.p === 'publishes' || f.p === 'consumes').map((f) => f.o))).size, tr('Temas')], [new Set(services.flatMap((s) => g.out(s.id).filter((f) => f.p === 'reads-var').map((f) => f.o))).size, tr('Variables leídas')], [tests, tr('Pruebas')], [cov?.reports.length ? `${pct(cov.lines)} %${covApi.data?.skipped?.length ? ` · ${cov.reports.map((r) => r.project.split('/').pop() || '.').join(', ')}` : ''}` : '—', tr('Cobertura')]];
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
      <div className="facts">{facts.map(([n, l]) => <div key={l}><b className="num">{n}</b><span>{l}</span></div>)}</div>
    </section>

    <Tabs id="project" label={tr('Secciones de {name}', { name: repo.name })} value={tab} onChange={setTab} className="tabs piece-tabs" tabs={[{ key: 'doc', label: tr('Documentación') }, { key: 'features', label: tr('Features'), n: features.length }, { key: 'coverage', label: tr('Cobertura') }, { key: 'code', label: tr('Código') }]} />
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
      {tab === 'coverage' && <><CoveragePanel cov={cov} known={covApi.data?.skipped} repo={repo.name} reload={covApi.reload} /><div style={{ height: 16 }} /><MutationPanel repo={repo.name} /></>}
      {tab === 'code' && (
        <section className="panel" aria-labelledby="code-h">
          <header><h3 id="code-h">{tr('Su código')}</h3><div className="meta"><Origin of="extracted" />{' '}<ActionButton sm icon={Download} title={tr('CycloneDX 1.5: las librerías de sus servicios con la versión que resolvió su lockfile, en cada lenguaje, y sus imágenes base')} run={() => api(`/api/sbom?id=${encodeURIComponent(node.id)}`).then((b) => download(`${repo.name}.cdx.json`, JSON.stringify(b, null, 2), 'application/vnd.cyclonedx+json'))}>{tr('Descargar el SBOM')}</ActionButton></div></header>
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
                    <td><span className="lib-name"><TechIcon g={g} node={s} size={14} fallback={Server} />{kindOf(s)}</span></td>
                    <td className="r num">{g.out(s.id).filter((f) => f.p === 'exposes').length}</td>
                    <td className="r num">{Object.values((s.attrs?.tests ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0) || <span className="faint">0</span>}</td>
                  </tr>
                ))}</tbody>
              </table>
              {!services.length && <div className="empty"><FileCode size={14} />{tr('Ningún servicio detectado: si este proyecto despliega algo, decláralo en')}{' '}<code>services:</code>{' '}{tr('de laru.yaml.')}</div>}
            </div>
          </div>
        </section>
      )}
    </div>
    </>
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
      <Ring t={t} size={34} />
      <div className="tsum-text">
        <p className="tsum-h">{t.failed ? tr('{n} de {all} no están en esta máquina', { n: t.failed, all: list.length }) : t.none ? tr('{n} de {all} con código que Laru no ha leído', { n: t.none, all: list.length }) : tr('Laru está al día con su código')}</p>
        <p className="tsum-sub"><span>{plural(list.length, tr('proyecto'), tr('proyectos'))}</span>{services !== undefined && <span>{plural(services, tr('servicio'), tr('servicios'))}</span>}{dirty > 0 && <span>{tr('{n} con cambios sin commitear', { n: dirty })}</span>}</p>
      </div>
    </div>
  );
}
