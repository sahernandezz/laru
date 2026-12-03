/**
 * The live kit: how a panel says what it holds and what its actions are doing, in the language the tests already speak.
 * A donut of tone parts with a turning arc while something works; a hook that follows any background job of the service
 * (start, then its status, and the job already going when the page opens); the action button that turns into that job
 * as it goes (its phase in words, how far, how long, its output) and into its result when it ends, the result's numbers
 * counting up once; a panel's head (donut, a sentence, counts by tone); a bar of severities and a meter against a target;
 * and what Laru could not measure, each with its command and, when the page can, the button that measures it.
 *
 * Motion says only «working» or «just changed», and stops when the person asks for less of it.
 */
import { CircleDashed, CircleX, Gauge, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { api, useApi, type ApiError, type EnvSummary, type Gap, type Job, type JobName, type JobPhase } from '../api.ts';
import { dec, gapText, pct, plural, secs } from '../lib/es.ts';
import { tr } from '../lib/i18n.ts';
import { fromService } from '../lib/service-es.ts';
import { Inline } from '../lib/md.tsx';
import { plainOf } from '../lib/titles.ts';
import { ActionButton, CopyButton, reveal } from './ui.tsx';

/* ------------------------------------------------------------------ donut */

/** ok green, warn amber, err red, run blue (still going, or queued), idle grey: never alone, always with a word or a count. */
export type Tone = 'ok' | 'warn' | 'err' | 'run' | 'idle';
export interface Part { tone: Tone; n: number; label?: string }

/**
 * Parts of a whole as a ring: each tone its arc, in the order given, what they leave of `total` the bare track; a
 * turning arc while it works (`running`), and a figure in its middle when it is big enough to hold one. `label` names it
 * for a screen reader; without one it is decoration of the words beside it.
 */
export function Donut({ parts, total, size = 34, running, figure, label }: { parts: Part[]; total?: number; size?: number; running?: boolean; figure?: ReactNode; label?: string }) {
  const stroke = size >= 32 ? 4 : 2.5, r = (size - stroke) / 2, c = 2 * Math.PI * r, mid = size / 2;
  const sum = parts.reduce((n, p) => n + Math.max(0, p.n), 0), all = Math.max(total ?? sum, sum);
  const gap = size >= 32 && parts.filter((p) => p.n > 0).length > 1 ? 2 : 0;
  let at = 0;
  const arcs = parts.map((p, i) => {
    if (p.n <= 0 || !all) return null;
    const len = (p.n / all) * c, el = <circle key={i} className={`dn-${p.tone}`} cx={mid} cy={mid} r={r} strokeWidth={stroke} strokeDasharray={`${Math.max(len - gap, 0.5)} ${c}`} strokeDashoffset={-at} />;
    at += len;
    return el;
  });
  const ring = (
    <svg className="tring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle className="tr-track" cx={mid} cy={mid} r={r} strokeWidth={stroke} />
      <g transform={`rotate(-90 ${mid} ${mid})`}>{arcs}</g>
      {running && <circle className="tr-run" cx={mid} cy={mid} r={r} strokeWidth={stroke} strokeDasharray={`${c * 0.22} ${c}`} />}
    </svg>
  );
  if (figure === undefined && !label) return ring;
  return (
    <span className="donut" style={{ width: size, height: size }} role={label ? 'img' : undefined} aria-label={label}>
      {ring}{figure !== undefined && size >= 40 && <b className="donut-fig num" aria-hidden={label ? true : undefined}>{figure}</b>}
    </span>
  );
}

/* ----------------------------------------------------------- a counted number */

const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A number that says it just changed by counting to its new value (once: from `from` when it first shows, given one;
 * from the value it had, when it changes). Still when the person asks for less motion.
 */
export function Count({ n, from, format = dec }: { n: number; from?: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(from ?? n), was = useRef(from ?? n);
  useEffect(() => {
    const start = was.current;
    was.current = n;
    if (start === n || still()) { setShown(n); return; }
    let raf = 0;
    const t0 = performance.now(), MS = 700;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / MS), eased = 1 - (1 - k) ** 3;
      setShown(Math.round(start + (n - start) * eased));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [n]);
  return <span className="num">{format(shown)}</span>;
}

/* ---------------------------------------------------------------- jobs */

/** How to start a job of the service (a POST, with what it needs) and where to ask how it goes. */
export interface JobSpec { start: string; status: string; body?: Record<string, unknown> }
/**
 * Each background job of the service by its name, as a gap's `auto` names it: a project's coverage, mutation and
 * pipeline take its repo (`{ repo }`), and are followed by it.
 */
export function jobSpec(job: JobName, body: Record<string, unknown> = {}): JobSpec {
  const of = (path: string) => (body.repo ? `${path}?repo=${encodeURIComponent(String(body.repo))}` : path);
  const at: Record<JobName, [string, string]> = {
    audit: ['/api/vulnerabilities', '/api/vulnerabilities'], images: ['/api/images', '/api/images'], videos: ['/api/videos/optimize', '/api/videos/optimize'],
    coverage: ['/api/coverage/run', of('/api/coverage/run')], mutation: ['/api/mutation/run', of('/api/mutation/run')], pipeline: ['/api/ci/local', of('/api/ci/local')],
    contracts: ['/api/contract-tests', '/api/contract-tests/job'], ci: ['/api/ci/status', '/api/ci/status'], map: ['/api/map/refresh', '/api/map/refresh'],
  };
  return { start: at[job][0], status: at[job][1], body };
}

export type JobState = 'idle' | 'running' | 'done' | 'failed';
/** A job as a page shows it: its state, what it does and how far, how long it took, its output, and what it gave or why it failed. */
export interface LiveJob<R = unknown, D = Record<string, unknown>> {
  state: JobState;
  phase?: JobPhase;
  done?: number;
  total?: number;
  /** ms since it started (until it ended, once it did) */
  elapsed: number;
  tail: string[];
  result?: R;
  /** why it failed, in the person's language */
  error?: string;
  /** the status route's whole answer (the audit's `last`, the videos' bytes) */
  data?: Job<R> & D;
  /** its status has not answered yet: the panel cannot tell «never done» from «not read yet» */
  loading: boolean;
  /** it ended while this page watched it: its result shows with a highlight and its numbers count */
  fresh: boolean;
  /** starts it (or finds the one going): `body` adds to the spec's */
  start: (body?: Record<string, unknown>) => Promise<void>;
  reload: () => void;
}

/**
 * Follows a background job of the service: its status on mount (one already going is found, and followed), asked every
 * second while it works; `start` posts it, detached, and the page turns to it at once. `onEnd` runs when one this page
 * saw working ends (to read again what it changed).
 */
export function useJob<R = unknown, D = Record<string, unknown>>(spec: JobSpec | null, onEnd?: (j: LiveJob<R, D>) => void): LiveJob<R, D> {
  const { data, error: unread, reload } = useApi<Job<R> & D>(spec?.status ?? null);
  const [asked, setAsked] = useState<number>(), [refused, setRefused] = useState<string>(), [fresh, setFresh] = useState(false), [, tick] = useState(0);
  // asked, until the service says it works on it (or ended after the ask)
  const pending = asked !== undefined && !data?.running && !(data?.endedAt && Date.parse(data.endedAt) >= asked - 1000);
  const running = Boolean(data?.running) || pending;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => { reload(); tick((n) => n + 1); }, 1000);
    return () => clearInterval(t);
  }, [running, reload]);
  const state: JobState = refused ? 'failed' : running ? 'running' : data?.error ? 'failed' : data?.endedAt ? 'done' : 'idle';
  // asked, and the status still speaks of the job before: its count, its clock and its output are not this one's
  const cur = data?.running ? data : pending ? undefined : data;
  const started = cur?.startedAt ? Date.parse(cur.startedAt) : asked;
  const elapsed = started ? (running || !cur?.endedAt ? Date.now() : Date.parse(cur.endedAt)) - started : 0;
  const start = async (body?: Record<string, unknown>) => {
    if (!spec) return;
    setRefused(undefined); setFresh(false); setAsked(Date.now());
    try {
      const r = await api<Record<string, unknown> | null>(spec.start, { method: 'POST', body: { ...spec.body, ...body, detach: true } });
      // an answer that only says what it skipped (a pipeline with nothing to run) started nothing: no job to wait for
      if (r && typeof r === 'object' && Object.keys(r).join() === 'skipped') setAsked(undefined);
    } catch (e) { setAsked(undefined); setRefused((e as ApiError).message); }
    reload();
  };
  const job: LiveJob<R, D> = {
    state, phase: running ? cur?.phase : undefined, done: cur?.done, total: cur?.total, elapsed, tail: cur?.tail ?? [], result: cur?.result,
    error: refused ?? (data?.error ? fromService(data.error) : undefined), data, loading: Boolean(spec) && data === undefined && !unread, fresh, start, reload,
  };
  // one this page saw working ended: say it fresh, and let the panel read again what it changed
  const was = useRef(running), last = useRef({ job, onEnd });
  last.current = { job, onEnd };
  useEffect(() => {
    if (was.current && !running) { setAsked(undefined); setFresh(true); last.current.onEnd?.(last.current.job); }
    was.current = running;
  }, [running]);
  return job;
}

const TOOL: Record<string, string> = { maven: 'Maven', gradle: 'Gradle', vitest: 'Vitest', jest: 'Jest', pytest: 'pytest', go: 'go test', dotnet: 'dotnet test', rspec: 'RSpec', minitest: 'Minitest', phpunit: 'PHPUnit', cargo: 'cargo', act: 'act', 'gitlab-ci-local': 'gitlab-ci-local', stryker: 'Stryker', 'stryker-net': 'Stryker.NET', pit: 'PIT', mutmut: 'mutmut', infection: 'Infection', 'cargo-mutants': 'cargo-mutants', gremlins: 'gremlins', 'go-mutesting': 'go-mutesting', mutant: 'mutant' };
/** A tool by the name people know it by. */
export const toolName = (t: string) => TOOL[t] ?? t;
const bare = (id: string) => id.replace(/^(svc|repo|ctr|app):/, '');
/** A build by its own name, without the project it is of: «e-commerce:api» is «api». */
const buildName = (name: string) => name.replace(/^[^:]+:/, '');

/** What a job is doing, in a few words. */
export function phaseText(p?: JobPhase): string {
  if (!p) return tr('Trabajando…');
  switch (p.key) {
    case 'download': return tr('Descargando la base de vulnerabilidades de OSV para {what}', { what: p.what });
    case 'tree': return tr('{tool} resuelve el árbol de dependencias de {service}', { tool: toolName(p.tool), service: bare(p.service) });
    case 'match': return tr('Cruzando {n} librerías con OSV ({what})', { n: p.libraries, what: p.what });
    case 'scan': return tr('Trivy revisa la imagen de {service} en {env}', { service: bare(p.service), env: p.env });
    case 'build': return tr('{tool} en {name}', { tool: toolName(p.tool), name: buildName(p.name) });
    case 'operation': return tr('{operation} de {contract}', { operation: p.operation, contract: bare(p.contract) });
    case 'ci': return tr('Preguntando por los pipelines de {repo}', { repo: p.repo });
    case 'video': return tr('Reduciendo los vídeos');
    case 'map': return tr('Leyendo el código');
  }
}

/** A running time as a person reads it: «12 s», «1 min 5 s»; under a second it says so, never «0 s» (it ran: it was quick). */
const clock = (ms: number) => (ms < 1000 ? tr('menos de 1 s') : secs(Math.floor(ms / 1000) * 1000));
/** How far a job is, in what it counts: «2.000 de 7.272 avisos», «1 de 3 builds». */
function countText(p: JobPhase | undefined, done: number, total: number): string {
  const n = { done: dec(done), total: dec(total) };
  const of: Partial<Record<JobPhase['key'], string>> = { match: tr('{done} de {total} avisos de OSV', n), build: tr('{done} de {total} builds', n), operation: tr('{done} de {total} operaciones', n), scan: tr('{done} de {total} imágenes', n), video: tr('{done} de {total} vídeos', n) };
  return (p && of[p.key]) ?? tr('{done} de {total}', n);
}

/**
 * An action of the service as it goes. Before: its button. While it works: a turning ring (filling as it counts), what it
 * does in words, how far («3 de 9»), for how long, and its output folded under («Ver la salida»), with a bar when it
 * counts. When it ends: `result` in a line that lights up once (its numbers counting, given `<Count from={0}>` while
 * `fresh`) beside the button to do it again; when it fails, its real cause and its last lines.
 */
export function LiveAction<R = unknown, D = Record<string, unknown>>({ job, icon, label, again, title, phase, result, body, disabled, primary }: {
  job: LiveJob<R, D>; icon: LucideIcon; label: string; again?: string; title?: string;
  /** the phase in this panel's words, when the job's own are too general */
  phase?: (j: LiveJob<R, D>) => ReactNode;
  /** the result line: `fresh` when it just ended here */
  result?: (r: R, fresh: boolean) => ReactNode;
  body?: Record<string, unknown>; disabled?: boolean; primary?: boolean;
}) {
  const button = <ActionButton sm primary={primary} icon={icon} disabled={disabled} title={title} run={() => job.start(body)}>{job.state === 'idle' ? label : again ?? label}</ActionButton>;
  if (job.state === 'running') {
    // one step only («0 de 1» for minutes) says nothing: its bar goes back and forth instead
    const counts = job.total !== undefined && job.total > 1, done = Math.min(job.done ?? 0, job.total ?? 0);
    return (
      <div className="lv lv-run" role="status">
        <Donut size={18} parts={counts ? [{ tone: 'ok', n: done }] : []} total={job.total} running />
        <div className="lv-body">
          <p className="lv-line"><span className="lv-phase">{phase?.(job) ?? phaseText(job.phase)}</span>
            {counts && <span className="lv-count num">{countText(job.phase, done, job.total!)}</span>}
            <span className="lv-time num">{clock(job.elapsed)}</span></p>
          {counts ? <span className="tbar" aria-hidden="true"><i style={{ width: `${Math.max(4, (done / job.total!) * 100)}%` }} /></span> : <span className="tbar indet" aria-hidden="true"><i /></span>}
          {job.tail.length > 0 && <details className="tout"><summary className="linkish">{tr('Ver la salida')}</summary><pre className="trun-tail">{job.tail.slice(-14).join('\n')}</pre></details>}
        </div>
      </div>
    );
  }
  if (job.state === 'failed') {
    // its first line in the sentence, the rest (a build's first errors) as they were written
    const [head, ...rest] = (job.error ?? '').split('\n');
    return (
      <div className="lv lv-end">
        <div className="lv-fail" role="alert">
          <p><CircleX className="tc-i tc-failed" aria-hidden="true" />{tr('No terminó:')} <span>{head}</span></p>
          {rest.length > 0 && <pre className="trun-tail">{rest.join('\n')}</pre>}
          {job.tail.length > 0 && <details><summary className="linkish">{tr('Ver sus últimas líneas')}</summary><pre className="trun-tail">{job.tail.join('\n')}</pre></details>}
        </div>
        {button}
      </div>
    );
  }
  const said = job.state === 'done' && job.result !== undefined && result ? result(job.result, job.fresh) : null;
  return (
    <div className="lv lv-end">
      {/* the sentence one piece, so its words keep their spaces; the gap only parts it from its time */}
      {said !== null && <p className={`lv-result${job.fresh ? ' lv-new' : ''}`} role={job.fresh ? 'status' : undefined}><span>{said}</span>{job.fresh && job.elapsed > 0 && <span className="lv-time num">{clock(job.elapsed)}</span>}</p>}
      {button}
    </div>
  );
}

/** A job's build in its panel's words, without the project the page already is: «Midiendo api con Gradle…». */
export const building = (say: (v: { name: string; tool: string }) => string) => (j: LiveJob) => (j.phase?.key === 'build' ? say({ name: buildName(j.phase.name), tool: toolName(j.phase.tool) }) : undefined);

const share = (c: { covered: number; total: number }) => Math.round((c.covered / c.total) * 1000) / 10;
/**
 * «Medir la cobertura» of a project as it goes, wherever a page shows its coverage: each build it measures in words, and
 * when it ends, the `lines` covered that the page read again and whether they moved («sin cambios», «+2,5 puntos»).
 */
export function CoverageAction({ job, lines }: { job: LiveJob; lines?: { covered: number; total: number } }) {
  // what it was when a measurement started: the result says whether it moved
  const before = useRef<number | undefined>(undefined);
  useEffect(() => { if (job.state === 'running') before.current = lines?.total ? share(lines) : undefined; }, [job.state]); // eslint-disable-line react-hooks/exhaustive-deps -- once per measurement, when it starts
  const moved = before.current !== undefined && lines?.total ? Math.round((share(lines) - before.current) * 10) / 10 : undefined;
  return (
    <LiveAction job={job} icon={Gauge} label={tr('Medir la cobertura')} again={tr('Medir de nuevo')} phase={building((v) => tr('Midiendo {name} con {tool}…', v))}
      result={(_r, fresh) => (fresh && lines?.total ? <span>{pct(lines)} % {tr('de {n} líneas', { n: lines.total })}{moved !== undefined && <span className="faint">{' · '}{moved ? tr('{d} puntos', { d: `${moved > 0 ? '+' : ''}${dec(moved)}` }) : tr('sin cambios')}</span>}</span> : null)} />
  );
}

/* ------------------------------------------------------------- a panel's head */

export const CHIP: Record<Tone, string> = { ok: 'chip ok', warn: 'chip warn', err: 'chip err', run: 'chip queue', idle: 'chip' };

/**
 * The head of a feature's panel, one row as the tests' summary: a donut of its parts, one sentence of how it stands, its
 * counts as chips of their tone (those with a label), and its action at the end. A count that changes counts to its new
 * value; one that did not stays still.
 */
export function SummaryHead({ parts, total, headline, sub, running, figure, action }: { parts: Part[]; total?: number; headline: ReactNode; sub?: ReactNode; running?: boolean; figure?: ReactNode; action?: ReactNode }) {
  const chips = parts.filter((p) => p.label && p.n > 0);
  return (
    <div className="tsum lv-head">
      <Donut parts={parts} total={total} size={figure !== undefined ? 44 : 34} running={running} figure={figure} />
      <div className="tsum-text" role="status">
        <p className="tsum-h">{headline}</p>
        {(chips.length > 0 || sub) && <p className="lv-chips">{chips.map((p) => <span key={p.tone + p.label} className={CHIP[p.tone]}><Count n={p.n} /> {p.label}</span>)}{sub && <span className="tsum-sub">{sub}</span>}</p>}
      </div>
      {action}
    </div>
  );
}

/* -------------------------------------------------------- a sheet's summary */

/** A key figure of a sheet: its name, the figure (beside a ring of its parts, given some), a few words under it, where it leads (`to`) or the section it opens (`open`). */
export interface Tile { label: string; icon?: LucideIcon; value: ReactNode; sub?: ReactNode; parts?: Part[]; total?: number; running?: boolean; to?: string; open?: string; title?: string }
/** One thing still missing: what, in one short line (`plain` whole on hover), and its button or link. */
export interface Todo { key: string; text: ReactNode; plain: string; action?: ReactNode }
export interface SheetState { tone: Tone; word: string; title?: string }

/**
 * What every sheet opens with, in one card and no prose: what it is (its kind and name, its own one-line summary, whole on
 * hover), how it is doing as chips of their tone, three to five key figures, and the first three things it still lacks,
 * each with its way out. `more` leads to the whole list when there are more.
 */
export function SheetSummary({ badge, title, headRef, sub, states, meta, actions, tiles, todo, more }: {
  badge: ReactNode; title: ReactNode; headRef?: Ref<HTMLHeadingElement>; sub?: string; states: SheetState[]; meta?: ReactNode; actions?: ReactNode; tiles: Tile[]; todo: Todo[]; more?: ReactNode;
}) {
  const tile = (t: Tile) => {
    const inner = (
      <>
        <span className="k">{t.icon && <t.icon aria-hidden="true" />}{t.label}</span>
        <span className="v">{t.parts && <Donut size={24} parts={t.parts} total={t.total} running={t.running} />}<span>{t.value}</span></span>
        {t.sub !== undefined && <span className="s">{t.sub}</span>}
      </>
    );
    return t.to ? <a key={t.label} className="stat" href={t.to} title={t.title}>{inner}</a>
      : t.open ? <button key={t.label} type="button" className="stat" title={t.title} onClick={() => reveal(t.open!)}>{inner}</button>
      : <div key={t.label} className="stat" title={t.title}>{inner}</div>;
  };
  return (
    <section className="sheet-sum" aria-label={tr('Resumen')}>
      <div className="head">
        <div className="sheet-sum-id">
          {badge}
          <h1 ref={headRef} tabIndex={headRef ? -1 : undefined}>{title}</h1>
          {sub && <p className="sheet-sum-sub" title={plainOf(sub)}><Inline text={sub} /></p>}
          <div className="idline">{states.map((s) => <span key={s.word} className={CHIP[s.tone]} title={s.title}>{s.word}</span>)}{meta}</div>
        </div>
        {actions && <div className="actions" style={{ position: 'relative' }}>{actions}</div>}
      </div>
      {tiles.length > 0 && <div className="sheet-tiles">{tiles.slice(0, 5).map(tile)}</div>}
      {todo.length > 0 && (
        <div className="sheet-todo">
          <h2>{tr('Lo que falta')}</h2>
          <ul>{todo.slice(0, 3).map((x) => <li key={x.key}><CircleDashed aria-hidden="true" /><span className="sheet-todo-t" title={x.plain}>{x.text}</span>{x.action}</li>)}</ul>
          {todo.length > 3 && more}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------ severities */

export type Severity = 'MALICIOUS' | 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
export const SEVERITIES: Severity[] = ['MALICIOUS', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'];
/** Each severity in words, one and many: «1 crítica», «3 altas». */
export const SEVERITY_WORDS: Record<Severity, [string, string]> = {
  MALICIOUS: [tr('maliciosa'), tr('maliciosas')], CRITICAL: [tr('crítica'), tr('críticas')], HIGH: [tr('alta'), tr('altas')], MEDIUM: [tr('media'), tr('medias')],
  LOW: [tr('baja@@gravedad'), tr('bajas@@gravedad')], UNKNOWN: [tr('sin gravedad'), tr('sin gravedad')],
};
export const severityCount = (s: Severity, n: number) => plural(n, SEVERITY_WORDS[s][0], SEVERITY_WORDS[s][1]);

/**
 * How many there are of each severity as one stacked bar, the gravest first, each its colour and, under it (`legend`),
 * its count in words. Nothing at all says «ninguna».
 */
export function SeverityBar({ counts, legend = true }: { counts: Partial<Record<string, number>>; legend?: boolean }) {
  const shown = SEVERITIES.filter((s) => (counts[s] ?? 0) > 0), all = shown.reduce((n, s) => n + counts[s]!, 0);
  if (!all) return <span className="lv-sev-none faint">{tr('Ninguna conocida')}</span>;
  const words = shown.map((s) => severityCount(s, counts[s]!)).join(' · ');
  return (
    <span className="lv-sev">
      <span className="lv-sev-bar" role="img" aria-label={words}>{shown.map((s) => <i key={s} className={`sev-${s.toLowerCase()}`} style={{ flexGrow: counts[s] }} />)}</span>
      {legend && <span className="lv-sev-legend" aria-hidden="true">{shown.map((s) => <span key={s}><i className={`sev-${s.toLowerCase()}`} /><Count n={counts[s]!} /> {SEVERITY_WORDS[s][counts[s] === 1 ? 0 : 1]}</span>)}</span>}
    </span>
  );
}

/**
 * A value against its target or budget: a bar to `max`, a mark at the target, green while it meets it (at or over it when
 * `better` is higher, at or under it when lower: a latency budget) and red past it, the value and the target in words.
 */
export function Meter({ value, target, max, better = 'higher', label, format = String }: { value: number; target: number; max?: number; better?: 'higher' | 'lower'; label?: ReactNode; format?: (n: number) => string }) {
  const top = max ?? Math.max(target * (better === 'lower' ? 1.5 : 1.25), value), ok = better === 'higher' ? value >= target : value <= target;
  const at = (n: number) => `${Math.min(100, Math.max(0, (n / (top || 1)) * 100))}%`;
  return (
    <span className={`lv-meter ${ok ? 'ok' : 'err'}`}>
      {label && <span className="lv-meter-k">{label}</span>}
      <span className="lv-meter-track" role="meter" aria-valuemin={0} aria-valuemax={top} aria-valuenow={value} aria-valuetext={tr('{value} de {target}', { value: format(value), target: format(target) })}>
        <i className="lv-meter-fill" style={{ width: at(value) }} /><i className="lv-meter-target" style={{ left: at(target) }} />
      </span>
      <span className="lv-meter-v num">{format(value)} <span className="faint">/ {format(target)}</span></span>
    </span>
  );
}

/* -------------------------------------------------- what Laru could not measure */

/**
 * What Laru could not work out for a subject (a service, a project, the application; every one when none is given), as
 * lines: what and why, the command that gets it, and the button that runs it here when the service can. Each line goes
 * when what it measures ends; `onEnd` lets the panel read again what changed.
 */
export function Gaps({ subject, of, onEnd }: { subject?: string | string[]; of?: (g: Gap) => boolean; onEnd?: () => void }) {
  const all = useApi<Gap[]>('/api/gaps');
  const want = subject === undefined ? undefined : new Set([subject].flat());
  const mine = (all.data ?? []).filter((g) => (!want || want.has(g.subject)) && (!of || of(g)));
  if (!mine.length) return null;
  return (
    <ul className="lv-gaps" aria-label={tr('Lo que Laru no pudo medir')}>
      {mine.map((g) => <GapLine key={`${g.key} ${g.subject} ${g.what}`} g={g} onEnd={() => { all.reload(); onEnd?.(); }} />)}
    </ul>
  );
}

/** What a gap's button does, by the job it starts: a map is read, an audit checks, the rest measure. */
const GAP_ACTION: Partial<Record<JobName, [string, string]>> = { map: [tr('Leerlo ahora'), tr('Leerlo de nuevo')], audit: [tr('Revisarlo ahora'), tr('Revisarlo de nuevo')], images: [tr('Revisarlo ahora'), tr('Revisarlo de nuevo')] };

/** The button that measures a gap here, as it goes; named by what its job does, and off while it could only fail. */
export function GapButton({ g, onEnd }: { g: Gap & { auto: NonNullable<Gap['auto']> }; onEnd: () => void }) {
  const job = useJob(jobSpec(g.auto.job, g.auto.body), onEnd);
  // Trivy reads the images of an env that runs: with none up, its button could only fail
  const envs = useApi<EnvSummary[]>(g.auto.job === 'images' ? '/api/envs' : null).data, noEnv = g.auto.job === 'images' && !envs?.some((e) => e.state === 'ready');
  return <LiveAction job={job} icon={CircleDashed} label={GAP_ACTION[g.auto.job]?.[0] ?? tr('Medirlo ahora')} again={GAP_ACTION[g.auto.job]?.[1] ?? tr('Medirlo de nuevo')} disabled={noEnv && job.state !== 'running'} title={[noEnv && tr('Levanta un entorno para revisar sus imágenes'), g.command].filter(Boolean).join(' · ') || undefined} />;
}

function GapLine({ g, onEnd }: { g: Gap; onEnd: () => void }) {
  const said = gapText(g);
  return (
    <li className="lv-gap">
      <CircleDashed className="lv-gap-i" aria-hidden="true" />
      <div className="lv-gap-t">
        <p><b>{said.what}</b></p>
        {said.why && <p className="faint">{said.why}</p>}
        {g.command && <p className="lv-gap-cmd"><code>{g.command}</code><CopyButton value={g.command} label={tr('Copiar el comando')} /></p>}
      </div>
      {g.auto && <GapButton g={{ ...g, auto: g.auto }} onEnd={onEnd} />}
    </li>
  );
}
