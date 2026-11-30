/**
 * A piece's tests, said in their own words: by level, with what each level starts and what its failure says; each file
 * by what it tests (its class's @DisplayName or Javadoc, else the class its name names) and each case by its title (its
 * @DisplayName, an `it`'s text), its method small beside it. Each file and case says how it did in its newest report,
 * as a ring and a circle, turning while it runs again from here. The service's sheet and a piece's documentation show them.
 */
import { CircleCheck, CircleDashed, CircleMinus, CircleX, LoaderCircle, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, useApi, type MapNode } from '../api.ts';
import { ago, plural, secs } from '../lib/es.ts';
import { tr } from '../lib/i18n.ts';
import { ActionButton } from './ui.tsx';

export type CaseState = { status: 'passed' | 'failed' | 'skipped'; ms?: number; message?: string };
/** A file's newest report: when it was written, whether the file changed after it, each case's state by its name. */
export type TestState = { report: string; at: number; stale: boolean; cases: Record<string, CaseState> };
export type LiveTest = { file: string; level: string; count: number; title?: string; cases: Array<{ name: string; line: number; title?: string }>; state?: TestState };
/** A run of a project's tests Laru started: what it runs, how it ended (`code`, none while it goes), its output's last lines and first errors. */
export type TestRun = { id: number; name: string; tool: string; files: string[]; coverage?: string; mutation?: string; ci?: string; startedAt: string; endedAt?: string; code?: number; tail: string[]; errors: string[] };

export const LEVEL: Record<string, string> = { unit: tr('Unitarias'), integration: tr('De integración'), e2e: tr('De punta a punta') };
/** What a level of tests is, for whoever reads it: what it starts and what a failure there says. */
const LEVEL_WHY: Record<string, string> = {
  unit: tr('Prueban una pieza sola (una clase, un módulo, un hook), sin arrancar la aplicación: son rápidas y, si fallan, señalan la pieza exacta.'),
  integration: tr('Arrancan la aplicación, o parte de ella, y la usan como lo haría otro servicio: por sus endpoints, con su seguridad y su base de datos.'),
  e2e: tr('Un navegador recorre la aplicación entera, como una persona.'),
};
const TOOL: Record<string, string> = { maven: 'Maven', gradle: 'Gradle', vitest: 'Vitest', jest: 'Jest' };
/** A case that says nothing of itself, read from its method's name: `validateToken_expiredToken` is «Validate token · expired token». */
export const caseWords = (name: string) => {
  const s = name.split('_').filter(Boolean).map((p) => p.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase()).join(' · ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
/** Cases shown at once; the rest open with a click. */
const FEW = 8;

export type Tally = { passed: number; failed: number; skipped: number; none: number };
/** How the cases of some files did in their newest reports; `none`: the cases no report names. */
export function tally(files: LiveTest[]): Tally {
  const all = files.flatMap((x) => x.cases.map((c) => x.state?.cases[c.name]?.status));
  return { passed: all.filter((s) => s === 'passed').length, failed: all.filter((s) => s === 'failed').length, skipped: all.filter((s) => s === 'skipped').length, none: all.filter((s) => !s).length };
}

/**
 * The runs of these files Laru started, asked again while one goes, and the tests with them (`refresh`): a file takes its
 * result as soon as its report lands (Maven writes each class's as it ends), the others keep turning.
 */
export function useTestRuns(files: string[], refresh: () => void) {
  const r = useApi<TestRun[]>('/api/tests/runs');
  const mine = (r.data ?? []).filter((x) => x.files.some((f) => files.includes(f)));
  const going = mine.filter((x) => x.code === undefined), finished = mine.length - going.length;
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!r.data) return;
    if (seen.current !== null && finished > seen.current) refresh();
    seen.current = finished;
  }, [finished, Boolean(r.data)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!going.length) return;
    const t = setInterval(() => { r.reload(); refresh(); }, 1500);
    return () => clearInterval(t);
  }, [going.length > 0, r.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const after = (x: LiveTest, run: TestRun) => (x.state?.at ?? 0) >= Date.parse(run.startedAt) - 1000;
  return {
    runs: mine, going,
    running: (file: string) => going.some((x) => x.files.includes(file)),
    /** A file a run is on that has no result of it yet: it turns. */
    pending: (x: LiveTest) => going.some((run) => run.files.includes(x.file) && !after(x, run)),
    /** The newest run of a file that ended, when it left no result of it (it did not compile, its tool is missing). */
    lost: (x: LiveTest) => { const run = mine.filter((y) => y.code !== undefined && y.files.includes(x.file)).at(-1); return run && !after(x, run) ? run : undefined; },
    start: (some: string[]) => api('/api/tests/run', { method: 'POST', body: { files: some } }).then(r.reload),
  };
}
export type TestRuns = ReturnType<typeof useTestRuns>;

/** How some cases did as a ring: what passes, fails and was skipped out of all, and a turning arc while they run. */
export function Ring({ t, size, running }: { t: Tally; size: number; running?: boolean }) {
  const stroke = size >= 32 ? 4 : 2.5, r = (size - stroke) / 2, c = 2 * Math.PI * r, all = t.passed + t.failed + t.skipped + t.none, mid = size / 2;
  const gap = size >= 32 && [t.passed, t.failed, t.skipped].filter(Boolean).length > 1 ? 2 : 0;
  let at = 0;
  const arcs = (['passed', 'failed', 'skipped'] as const).map((k) => {
    if (!t[k] || !all) return null;
    const len = (t[k] / all) * c, el = <circle key={k} className={`tr-${k}`} cx={mid} cy={mid} r={r} strokeWidth={stroke} strokeDasharray={`${Math.max(len - gap, 0.5)} ${c}`} strokeDashoffset={-at} />;
    at += len;
    return el;
  });
  return (
    <svg className="tring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle className="tr-track" cx={mid} cy={mid} r={r} strokeWidth={stroke} />
      <g transform={`rotate(-90 ${mid} ${mid})`}>{arcs}</g>
      {running && <circle className="tr-run" cx={mid} cy={mid} r={r} strokeWidth={stroke} strokeDasharray={`${c * 0.22} ${c}`} />}
    </svg>
  );
}

/** The cases' state in a few words, as the headline says it. */
function headline(t: Tally, cases: number): string {
  if (t.failed) return t.failed === 1 ? tr('1 de {all} falla', { all: cases }) : tr('{n} de {all} fallan', { n: t.failed, all: cases });
  if (t.passed) return t.passed === cases ? tr('Todos pasan') : tr('{n} de {all} pasan', { n: t.passed, all: cases });
  return t.skipped ? tr('Ninguno se ejecutó') : tr('Sin ejecutar');
}

/**
 * The panel's summary, one row: a ring of how all its cases did, what it says in words, and the run of all of them; while
 * a run goes, how many of its files are done, a bar, and its output folded under.
 */
export function TestsSummary({ files, runs }: { files: LiveTest[]; runs: TestRuns }) {
  const t = tally(files), cases = files.reduce((n, x) => n + x.cases.length, 0);
  const going = runs.going[0], on = files.filter((x) => runs.running(x.file)), done = on.filter((x) => !runs.pending(x)).length;
  const newest = Math.max(0, ...files.map((x) => x.state?.at ?? 0));
  const [, tick] = useState(0);
  useEffect(() => { if (!going) return; const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, [going?.id]);
  // the counts only when they are not all one thing: «Todos pasan» says the rest
  const mixed = t.failed > 0 || t.skipped > 0 || (t.none > 0 && t.none < cases);
  return (
    <div className="tsum">
      <Ring t={t} size={34} running={Boolean(going)} />
      <div className="tsum-text" role="status">
        <p className="tsum-h">{going ? tr('{tool} ejecuta {files} de {project}', { tool: TOOL[going.tool] ?? going.tool, files: plural(going.files.length, tr('fichero'), tr('ficheros')), project: going.name }) : headline(t, cases)}</p>
        <p className="tsum-sub">{going ? <><span>{tr('{done} de {all} listos', { done, all: on.length })}</span><span>{secs(Date.now() - Date.parse(going.startedAt))}</span></> : <>
          {mixed && t.failed > 0 && <span className="err">{plural(t.failed, tr('falla'), tr('fallan'))}</span>}
          {mixed && t.passed > 0 && <span className="ok">{plural(t.passed, tr('pasa'), tr('pasan'))}</span>}
          {mixed && t.skipped > 0 && <span>{plural(t.skipped, tr('omitida'), tr('omitidas'))}</span>}
          {mixed && t.none > 0 && <span>{tr('{n} sin resultado', { n: t.none })}</span>}
          {!mixed && <span>{plural(cases, tr('caso'), tr('casos'))}</span>}
          <span>{plural(files.length, tr('fichero'), tr('ficheros'))}</span>
          {newest > 0 && <span>{tr('último resultado {when}', { when: ago(new Date(newest).toISOString()) })}</span>}
        </>}</p>
        {going && <span className="tbar" aria-hidden="true"><i style={{ width: `${on.length ? Math.max(6, (done / on.length) * 100) : 6}%` }} /></span>}
        {going && going.tail.length > 0 && <details className="tout"><summary className="linkish">{tr('Ver la salida')}</summary><pre className="trun-tail">{going.tail.slice(-12).join('\n')}</pre></details>}
      </div>
      {files.length > 0 && <ActionButton sm icon={Play} disabled={Boolean(going)} title={tr('Ejecuta todas estas pruebas con la herramienta de cada proyecto (Maven, Gradle, Vitest o Jest), en esta máquina')} run={() => runs.start(files.map((x) => x.file))}>{going ? tr('Ejecutando…') : tr('Ejecutar todas')}</ActionButton>}
    </div>
  );
}

/**
 * The last run that ended without a result for some of these files (it did not compile, its tool is not installed): its
 * first errors say why, all its last lines folded under. A run that left its results says nothing here.
 */
export function RunBox({ files, runs }: { files: LiveTest[]; runs: TestRuns }) {
  const last = runs.runs.filter((x) => x.code !== undefined).at(-1);
  const lost = last && !runs.going.length ? files.filter((x) => runs.lost(x) === last) : [];
  if (!last || !lost.length) return null;
  return (
    <div className="trun bad">
      <p><CircleX className="tc-i tc-failed" aria-hidden="true" />{tr('La última ejecución en {project} terminó sin resultado de {files}', { project: last.name, files: plural(lost.length, tr('fichero'), tr('ficheros')) })}{last.code ? ` (${tr('código {code}', { code: last.code })})` : ''}. <span className="faint">{tr('Su salida dice por qué:')}</span></p>
      <pre className="trun-tail">{(last.errors.length ? last.errors : last.tail.slice(-14)).join('\n')}</pre>
      {last.errors.length > 0 && <details><summary className="linkish">{tr('Ver sus últimas líneas')}</summary><pre className="trun-tail">{last.tail.join('\n')}</pre></details>}
    </div>
  );
}

export function TestLevels({ files, eps = [], runs }: { files: LiveTest[]; eps?: MapNode[]; runs?: TestRuns }) {
  return <>{['unit', 'integration', 'e2e'].filter((l) => files.some((x) => x.level === l)).map((l) => {
    const mine = files.filter((x) => x.level === l), t = tally(mine);
    return (
      <section key={l} className="link-group" aria-label={LEVEL[l]}>
        <h4>{LEVEL[l]} <span className="faint">{plural(mine.reduce((n, x) => n + x.count, 0), tr('prueba'), tr('pruebas'))}</span>
          {t.passed + t.failed > 0 && <span className="tlevel">{t.failed > 0 && <span className="err">{plural(t.failed, tr('falla'), tr('fallan'))}</span>}<span className="ok">{plural(t.passed, tr('pasa'), tr('pasan'))}</span></span>}
        </h4>
        <p className="group-why">{LEVEL_WHY[l]}</p>
        <div>{mine.map((x) => <TestSuite key={x.file} x={x} eps={eps} runs={runs} />)}</div>
      </section>
    );
  })}</>;
}

/** How a file did, in words beside its icon: turning while it runs, else what passed or failed, or that it has no result. */
function SuiteState({ x, pending, lost }: { x: LiveTest; pending: boolean; lost: boolean }) {
  if (pending) return <span className="tstat run"><LoaderCircle className="tc-spin" aria-hidden="true" />{tr('Ejecutando…')}</span>;
  if (lost) return <span className="tstat err"><CircleX aria-hidden="true" />{tr('la última ejecución no dio resultado')}</span>;
  if (!x.state) return <span className="tstat"><CircleDashed aria-hidden="true" />{tr('Sin ejecutar')}</span>;
  const t = tally([x]), Icon = t.failed ? CircleX : t.passed ? CircleCheck : CircleMinus;
  return <span className={`tstat${t.failed ? ' err' : t.passed ? ' ok' : ''}`}><Icon aria-hidden="true" />{headline(t, x.cases.length)}</span>;
}

const CASE_ICON = { passed: CircleCheck, failed: CircleX, skipped: CircleMinus };
const CASE_SAID: Record<CaseState['status'], string> = { passed: tr('Pasa'), failed: tr('Falla'), skipped: tr('Omitida') };

/** One test file: its ring, what it tests in its words or by its class, how it did, and its cases, those that failed first. */
function TestSuite({ x, eps, runs }: { x: LiveTest; eps: MapNode[]; runs?: TestRuns }) {
  const [all, setAll] = useState(false);
  const name = x.file.slice(x.file.indexOf(':') + 1).split('/').at(-1)!;
  // the class its name names (`JwtTokenProviderTest` tests JwtTokenProvider), and that class's endpoints
  const cls = name.replace(/\.[^.]+$/, '').replace(/(\.test|\.spec|Tests?|IT|Spec)$/, '');
  const own = eps.filter((ep) => String(ep.attrs?.handler ?? '').split('.')[0] === cls);
  const st = (c: LiveTest['cases'][number]) => x.state?.cases[c.name];
  const cases = [...x.cases].sort((a, b) => Number(st(b)?.status === 'failed') - Number(st(a)?.status === 'failed'));
  const shown = all ? cases : cases.slice(0, FEW), pending = runs?.pending(x) ?? false, running = runs?.running(x.file) ?? false, lost = Boolean(runs?.lost(x));
  const t = tally([x]);
  return (
    <article className="tsuite">
      <header className="tsuite-h">
        <Ring t={t} size={18} running={pending} />
        <div className="tsuite-t">
          <h5>{x.title ?? tr('Prueba {cls}', { cls })}</h5>
          <p className="faint">
            <span className="mono" title={x.file}>{name}</span> · {plural(x.count, tr('caso'), tr('casos'))}{own.length ? ` · ${plural(own.length, tr('endpoint'), tr('endpoints'))}` : ''}
            {x.state && !pending ? <> · <span title={x.state.report}>{ago(new Date(x.state.at).toISOString())}</span></> : null}
            {x.state?.stale && !pending ? <> · <span className="tstale">{tr('el fichero cambió después')}</span></> : null}
          </p>
        </div>
        <SuiteState x={x} pending={pending} lost={lost} />
        {runs && <button className="icon-btn trun-btn" aria-disabled={running || undefined} title={tr('Ejecuta las pruebas de este fichero con la herramienta de su proyecto, en esta máquina')} aria-label={tr('Ejecutar {file}', { file: name })}
          onClick={() => { if (!running) void runs.start([x.file]).catch(() => undefined); }}>
          <Play aria-hidden="true" />
        </button>}
      </header>
      <ul className="tcases">{shown.map((c) => {
        const s = st(c), Icon = pending ? LoaderCircle : s ? CASE_ICON[s.status] : CircleDashed;
        return (
          <li key={c.line} className={pending ? 't-run' : s ? `t-${s.status}` : 't-none'}>
            <Icon className={`tc-i${pending ? ' tc-spin' : ''}`} aria-hidden="true" />
            <span className={c.title || /\s/.test(c.name) ? 'case-t' : 'case-t guessed'}>{s && !pending && <span className="sr-only">{CASE_SAID[s.status]}: </span>}{c.title ?? (/\s/.test(c.name) ? c.name : caseWords(c.name))}</span>
            {c.title && <span className="mono faint case-m">{c.name}()</span>}
            <span className="mono faint case-d">{s?.ms !== undefined && !pending ? secs(s.ms) : ''}</span>
            <span className="mono faint case-l" title={`${x.file}:${c.line}`}>:{c.line}</span>
            {s?.message && !pending && <pre className="case-why">{s.message}</pre>}
          </li>
        );
      })}</ul>
      {x.cases.length > FEW && <button className="linkish tmore" onClick={() => setAll(!all)} aria-expanded={all}>{all ? tr('Ver menos') : tr('Ver los {n} casos', { n: x.cases.length })}</button>}
    </article>
  );
}
