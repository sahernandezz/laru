/**
 * «Recolector de basura»: what Laru removes by itself and when. How much it could free now (its plan, a dry run), when it
 * last swept the runs and last cleaned Docker, when it cleans next, what each part of the plan weighs, and the rules it
 * keeps (what it never touches among them). Freeing now runs the same plan for real.
 */
import { Eraser, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { api, useApi, type DiskReport, type PruneReport } from '../api.ts';
import { Lead, Skeleton, toast } from '../components/ui.tsx';
import { ago, plural, size } from '../lib/es.ts';
import { tr } from '../lib/i18n.ts';

/** How often the service cleans Docker by itself (CLEANUP_EVERY_MS in packages/runtime/src/disk.ts). */
const EVERY_MS = 6 * 3600_000;
const sum = (xs: Array<{ bytes: number }>) => xs.reduce((n, x) => n + x.bytes, 0);

export function Gc() {
  const plan = useApi<PruneReport>('/api/prune/plan');
  const disk = useApi<DiskReport>('/api/disk');
  const [busy, setBusy] = useState(false);
  const r = plan.data, d = disk.data;
  const by = (w: string) => (r?.runs ?? []).filter((a) => a.what === w);
  // the plan, part by part: what each would free, the largest bar the whole width
  const parts = r ? [
    { label: tr('Copias en bruto del runner'), sub: plural(by('raw').length, 'run', 'runs'), bytes: sum(by('raw')) },
    { label: tr('Vídeos y capturas viejos'), sub: plural(by('media').length, 'run', 'runs'), bytes: sum(by('media')) },
    { label: tr('Runs enteros fuera de la retención'), sub: plural(by('run').length, 'run', 'runs'), bytes: sum(by('run')) },
    { label: tr('Instantáneas sin usar'), sub: plural(r.snapshots.length, tr('instantánea'), tr('instantáneas')), bytes: sum(r.snapshots) },
    { label: tr('Imágenes de Docker anteriores'), sub: plural(r.images.length, tr('imagen'), tr('imágenes')), bytes: sum(r.images) },
  ] : [];
  const top = Math.max(1, ...parts.map((p) => p.bytes));
  const last = d?.runs.lastPrune as { at: string; removed: { media: number; runs: number; bytes: number } } | undefined, dock = d?.docker.lastCleanup;
  const next = dock ? new Date(Date.parse(dock.at) + EVERY_MS) : undefined;
  const free = async () => {
    setBusy(true);
    try { const done = await api<PruneReport>('/api/prune', { method: 'POST', body: { dryRun: false } }); toast(tr('Liberados unos {size}', { size: size(done.bytes) })); plan.reload(); disk.reload(); }
    catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="page">
      <div className="head">
        <div><h1>{tr('Recolector de basura')}</h1><Lead short={tr('Lo que Laru borra solo, y cuándo')}>{tr('Laru limpia por sí mismo lo que ya no sirve: los runs fuera de la retención, sus vídeos viejos, las instantáneas que ningún entorno usa y las imágenes y volúmenes de Docker sin uso. Aquí ves cuánto liberaría ahora, cuándo barrió por última vez y sus reglas.')}</Lead></div>
        <div className="actions">
          <button type="button" className="icon-btn" onClick={() => { plan.reload(); disk.reload(); }} aria-label={tr('Volver a calcular')} title={tr('Volver a calcular')}><RefreshCw /></button>
          <button type="button" className="btn primary" disabled={!r || !r.bytes || busy} onClick={() => void free()}><Eraser />{busy ? tr('Liberando…') : r?.bytes ? tr('Liberar {size}', { size: size(r.bytes) }) : tr('Nada que liberar')}</button>
        </div>
      </div>

      <div className="fh-band gc-band">
        <section className="fh-card">
          <span className="k">{tr('Se puede liberar ahora')}</span>
          <span className="v"><b className="num">{r ? size(r.bytes) : '—'}</b></span>
          <span className="s">{r ? (r.bytes ? tr('en {n} partes', { n: parts.filter((p) => p.bytes).length }) : tr('todo está dentro de la retención')) : tr('calculando…')}</span>
        </section>
        <section className="fh-card">
          <span className="k">{tr('Último barrido de runs')}</span>
          <span className="v"><b>{last ? ago(last.at) : tr('nunca')}</b></span>
          <span className="s">{last ? tr('{media} con vídeo recortado, {runs} borrados, {size}', { media: last.removed.media, runs: last.removed.runs, size: size(last.removed.bytes) }) : tr('se hace al terminar los runs')}</span>
        </section>
        <section className="fh-card">
          <span className="k">{tr('Última limpieza de Docker')}</span>
          <span className="v"><b>{dock ? ago(dock.at) : tr('nunca')}</b></span>
          <span className="s">{dock ? tr('{images} imágenes y {volumes} volúmenes', { images: dock.images, volumes: dock.volumes }) : tr('al levantar o probar')}{next ? ` · ${tr('la próxima, {at}', { at: next > new Date() ? next.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : tr('en cuanto haga falta') })}` : ''}</span>
        </section>
      </div>

      <section className="panel">
        <header><h3>{tr('Lo que liberaría ahora')}</h3></header>
        {plan.error ? <div className="empty">{plan.error}</div> : !r ? <div className="body"><Skeleton lines={4} /></div> : (
          <ul className="gc-parts">
            {parts.map((p) => (
              <li key={p.label} className={p.bytes ? undefined : 'none'}>
                <span className="gc-l">{p.label}<span className="faint">{p.sub}</span></span>
                <span className="gc-bar" aria-hidden="true"><i style={{ width: `${(p.bytes / top) * 100}%` }} /></span>
                <span className="num gc-n">{p.bytes ? size(p.bytes) : '—'}</span>
              </li>
            ))}
            {(r.volumes?.length ?? 0) > 0 && <li><span className="gc-l">{tr('Volúmenes de apps que ya no están')}<span className="faint">{plural(r.volumes.length, tr('volumen'), tr('volúmenes'))}</span></span><span /><span className="num gc-n">—</span></li>}
            {r.shadow.length > 0 && <li><span className="gc-l">{tr('Compactar las sombras de carpetas')}<span className="faint">{plural(r.shadow.length, tr('sombra'), tr('sombras'))}</span></span><span /><span className="num gc-n">—</span></li>}
          </ul>
        )}
      </section>

      {d && (
        <section className="panel" style={{ marginTop: 16 }}>
          <header><h3>{tr('Sus reglas')}</h3><div className="meta faint mono">~/.laru/config.yaml</div></header>
          <dl className="gc-rules">
            <dt>{tr('Runs')}</dt><dd>{tr('Guarda los últimos {n} de cada flujo y, siempre, el último verde y el último fallido.', { n: d.runs.policy.keepRuns })}</dd>
            <dt>{tr('Vídeos')}</dt><dd>{tr('Los de más de {n} días se borran; la traza y los registros se quedan.', { n: d.runs.policy.videoDays })}</dd>
            <dt>{tr('Tope de los runs')}</dt><dd>{tr('Los runs no pasan de {n} GB: pasado el tope, se borran primero los más viejos.', { n: d.runs.policy.maxGB })}</dd>
            <dt>{tr('Caché de Docker')}</dt><dd>{d.docker.buildCacheGB ? tr('Se recorta a {gb} GB', { gb: d.docker.buildCacheGB }) : tr('Sin tope')}{d.docker.buildCacheDays ? tr(', y lo que lleve {n} días sin usarse.', { n: d.docker.buildCacheDays }) : '.'}</dd>
            <dt>{tr('Instantáneas')}</dt><dd>{tr('De cada proyecto, las 3 últimas copias de trabajo y los 2 últimos commits y carpetas; nunca una que use un entorno.')}</dd>
            <dt>{tr('Nunca toca')}</dt><dd>{tr('El código de los proyectos, lo que no es de Laru ni las imágenes y volúmenes que algo usa.')}</dd>
          </dl>
        </section>
      )}
    </div>
  );
}
