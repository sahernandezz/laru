/**
 * Monitoring mode, `laru serve --monitor [--minutes n]`: for a while the service measures itself and writes what it saw
 * to a report in ~/.laru/monitor/: its HTTP answers by route, the event loop's stalls and what was in flight in each,
 * every process it started, its memory, CPU and open handles over time, a CPU profile with the functions that took the
 * most, the page's long tasks, its errors and its own output, masked. Never on by itself: only that flag starts it (no
 * variable, no setting kept), it ends on its own, and every page shows it while it lasts.
 *
 * It listens on Node's diagnostics channels, so no route and no call site changes. Whatever fails in it is swallowed:
 * measuring never breaks what it measures.
 */
import type { ChildProcess } from 'node:child_process';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Session } from 'node:inspector/promises';
import { arch, cpus, homedir, platform, release, totalmem } from 'node:os';
import { basename, join, sep } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { laruHome } from '@laru/core';
import { createMasker } from '@laru/trace';
import { VERSION } from './version.ts';

/** How long it measures unless told otherwise, and the most it will: it is a diagnosis, not a way of running. */
export const MONITOR_MINUTES = 15, MONITOR_MAX_MINUTES = 240;
const SLOW_MS = 1000, STALL_MS = 200, SAMPLE_MS = 5000, PROFILE_US = 10_000, LOOP_MS = 10;
/** Laru's own folder, so the profile names its files from there. */
const ROOT = join(import.meta.dirname, '..', '..', '..');

interface Stat { n: number; total: number; max: number }
/** What a monitoring run saw: plain data, which the report is written from. */
export interface Seen {
  started: number; ended: number; why: string; profileFile?: string;
  requests: Array<{ route: string; status: number; ms: number; at: number }>;
  stalls: Array<{ at: number; ms: number; during: string[] }>;
  loop: { p50: number; p99: number; max: number };
  spawns: Record<string, Stat>; peakProcesses: number;
  samples: Array<{ at: number; rss: number; heap: number; cpu: number; handles: number }>;
  errors: Array<{ at: number; route: string; message: string }>;
  warnings: string[]; output: string[];
  page: Record<string, Stat>;
  profile?: { top: Array<{ fn: string; at: string; ms: number }>; total: number; gc: number; idle: number };
}

const masker = createMasker([]);
/** A line as the report keeps it: secrets, tokens, session cookies and the home folder masked. */
export const scrub = (s: string) => masker.text(s.replaceAll(homedir(), '~')).replace(/([?&]token=)[^&\s"']+/g, '$1…').replace(/(laru_\d+=)[^;\s"']+/g, '$1…');

/** A request's route: no query, no workspace id, no number; a static file as its folder. */
export function routeOf(url = '/'): string {
  const path = url.split('?')[0] || '/';
  if (path.startsWith('/assets/')) return '/assets/*';
  return path.replace(/^\/api\/w\/[^/]+\//, '/api/w/:ws/').replace(/^\/w\/[^/]+\//, '/w/:ws/').replace(/\/\d+(?=\/|$)/g, '/:n');
}

/** A process by its program and subcommand alone (`docker ps`, `git log`, `node laru.js`): never its arguments. */
export function commandOf(args: readonly string[] = []): string {
  const [file = '?', ...rest] = args;
  const bin = basename(file).replace(/\.(exe|cmd|bat)$/i, '');
  const sub = rest.find((a) => !a.startsWith('-'));
  if (file === process.execPath || bin === 'node') return `node${sub ? ` ${basename(sub)}` : ''}`;
  return sub && /^[a-z][a-z-]{0,30}$/.test(sub) ? `${bin} ${sub}` : bin;
}

const add = (m: Record<string, Stat>, k: string, ms: number) => { const s = (m[k] ??= { n: 0, total: 0, max: 0 }); s.n++; s.total += ms; s.max = Math.max(s.max, ms); };
const safe = <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => { try { f(...a); } catch { /* measuring never breaks what it measures */ } };

interface Profile { nodes: Array<{ id: number; callFrame: { functionName: string; url: string; lineNumber: number }; hitCount?: number }>; samples?: number[]; timeDeltas?: number[]; startTime: number; endTime: number }
/** The functions a CPU profile caught running most (self time), with how much went to garbage collection and to idling. */
export function profileTop(p: Profile, n = 20): NonNullable<Seen['profile']> {
  const hits = p.nodes.reduce((s, x) => s + (x.hitCount ?? 0), 0) || 1, msPer = (p.endTime - p.startTime) / 1000 / hits;
  const by = new Map<string, { fn: string; at: string; ms: number }>();
  let gc = 0, idle = 0;
  for (const x of p.nodes) {
    const ms = (x.hitCount ?? 0) * msPer, { functionName: name, url, lineNumber } = x.callFrame;
    if (!ms) continue;
    if (name === '(garbage collector)') { gc += ms; continue; }
    if (name === '(idle)' || name === '(program)' || name === '(root)') { idle += ms; continue; }
    const file = url.replace(/^file:\/\//, '').replace(ROOT + sep, '').replaceAll(homedir(), '~');
    const at = file ? `${file}:${lineNumber + 1}` : '(native)', k = `${name}@${at}`;
    const e = by.get(k) ?? { fn: name || '(anonymous)', at, ms: 0 };
    e.ms += ms;
    by.set(k, e);
  }
  return { top: [...by.values()].sort((a, b) => b.ms - a.ms).slice(0, n), total: hits * msPer, gc, idle };
}

interface Run { seen: Omit<Seen, 'ended' | 'why' | 'loop'>; until: number; file: string; session?: Session; off: Array<() => void>; loop: ReturnType<typeof monitorEventLoopDelay>; onEnd?: (file: string, why: string) => void }
let run: Run | null = null;
let last: { file: string; at: number; why: string } | null = null;

/** Starts measuring for `minutes` (one at a time): where its report will go and when it ends on its own. */
export async function startMonitor(minutes = MONITOR_MINUTES, o: { dir?: string; profile?: boolean; onEnd?: (file: string, why: string) => void } = {}): Promise<{ until: number; file: string }> {
  if (run) return { until: run.until, file: run.file };
  const started = Date.now(), until = started + Math.min(Math.max(minutes, 1), MONITOR_MAX_MINUTES) * 60_000;
  const dir = o.dir ?? join(laruHome(), 'monitor');
  mkdirSync(dir, { recursive: true });
  // named by the local time it started, as every page and the command say it
  const file = join(dir, `laru-monitor-${new Date(started).toLocaleString('sv').replace(/[: ]/g, '-')}.md`);
  const seen: Run['seen'] = { started, requests: [], stalls: [], spawns: {}, peakProcesses: 0, samples: [], errors: [], warnings: [], output: [], page: {} };
  const loop = monitorEventLoopDelay({ resolution: LOOP_MS });
  loop.enable();
  const r: Run = { seen, until, file, off: [() => loop.disable()], loop, onEnd: o.onEnd };
  const on = <T>(channel: string, f: (m: T) => void) => { const g = safe((m: unknown) => f(m as T)); subscribe(channel, g); r.off.push(() => unsubscribe(channel, g)); };

  // every answer by its route, and what is in flight (a stall says what it caught half-way)
  const flight = new Map<IncomingMessage, { route: string; at: number }>();
  on<{ request: IncomingMessage }>('http.server.request.start', ({ request }) => {
    flight.set(request, { route: `${request.method} ${routeOf(request.url)}`, at: performance.now() });
    request.once('close', () => flight.delete(request));
  });
  on<{ request: IncomingMessage; response: ServerResponse }>('http.server.response.finish', ({ request, response }) => {
    const f = flight.get(request);
    if (!f) return;
    flight.delete(request);
    if (seen.requests.length < 200_000) seen.requests.push({ route: f.route, status: response.statusCode, ms: performance.now() - f.at, at: Date.now() });
  });
  // every process it starts, read when it ends (its arguments do not exist yet when it is announced)
  let live = 0;
  on<{ process: ChildProcess }>('child_process', ({ process: child }) => {
    const t0 = performance.now();
    seen.peakProcesses = Math.max(seen.peakProcesses, ++live);
    child.once('close', safe(() => { live--; add(seen.spawns, commandOf(child.spawnargs), performance.now() - t0); }));
  });
  // a stall: a 100 ms tick that came late
  let due = performance.now() + 100;
  const tick = setInterval(safe(() => {
    const now = performance.now(), late = now - due;
    due = now + 100;
    if (late > STALL_MS && seen.stalls.length < 5000) seen.stalls.push({ at: Date.now(), ms: Math.round(late), during: [...new Set([...flight.values()].filter((f) => now - f.at < 30_000).map((f) => f.route))] });
  }), 100);
  // memory, CPU (of one core) and open handles, every few seconds
  let cpu = process.cpuUsage(), wall = performance.now();
  const sample = setInterval(safe(() => {
    const c = process.cpuUsage(cpu), w = performance.now() - wall, m = process.memoryUsage();
    cpu = process.cpuUsage(); wall = performance.now();
    seen.samples.push({ at: Date.now(), rss: m.rss, heap: m.heapUsed, cpu: ((c.user + c.system) / 1000 / w) * 100, handles: process.getActiveResourcesInfo().length });
  }), SAMPLE_MS);
  tick.unref(); sample.unref();
  r.off.push(() => { clearInterval(tick); clearInterval(sample); });
  // its own output and Node's warnings, masked
  for (const s of [process.stdout, process.stderr]) {
    const write = s.write;
    s.write = function (this: NodeJS.WriteStream, chunk: unknown, ...rest: unknown[]) {
      safe(() => { for (const l of String(chunk).split('\n')) if (l.trim() && seen.output.length < 5000) seen.output.push(`${clock(Date.now())} ${scrub(l)}`); })();
      return (write as (...a: unknown[]) => boolean).call(this, chunk, ...rest);
    };
    r.off.push(() => { s.write = write; });
  }
  const warned = safe((w: Error) => { if (seen.warnings.length < 500) seen.warnings.push(`${clock(Date.now())} ${w.name}: ${scrub(w.message)}`); });
  process.on('warning', warned);
  r.off.push(() => process.off('warning', warned));
  // where the CPU goes: sampled every 10 ms, light enough to leave on for hours
  if (o.profile !== false) {
    try {
      const s = new Session();
      s.connect();
      await s.post('Profiler.enable');
      await s.post('Profiler.setSamplingInterval', { interval: PROFILE_US });
      await s.post('Profiler.start');
      r.session = s;
    } catch { /* no profile: the rest still measures */ }
  }
  const end = setTimeout(() => void stopMonitor('its time ran out'), until - started);
  end.unref();
  r.off.push(() => clearTimeout(end));
  run = r;
  return { until, file };
}

/** Stops measuring and writes the report (and the CPU profile beside it): its path, or null when nothing was measuring. */
export async function stopMonitor(why: string): Promise<string | null> {
  const r = run;
  if (!r) return null;
  run = null;
  for (const f of r.off) { try { f(); } catch { /* already undone */ } }
  // the histogram counts each whole interval: what is late is what goes past it
  const late = (ns: number) => Math.max(0, ns / 1e6 - LOOP_MS);
  const seen: Seen = { ...r.seen, ended: Date.now(), why, loop: { p50: late(r.loop.percentile(50)), p99: late(r.loop.percentile(99)), max: late(r.loop.max) } };
  if (r.session) {
    try {
      const { profile } = (await r.session.post('Profiler.stop')) as { profile: Profile };
      seen.profileFile = r.file.replace(/\.md$/, '.cpuprofile');
      writeFileSync(seen.profileFile, JSON.stringify(profile));
      seen.profile = profileTop(profile);
    } catch { /* the report goes without it */ }
    r.session.disconnect();
  }
  writeFileSync(r.file, reportOf(seen));
  last = { file: r.file, at: seen.ended, why };
  try { r.onEnd?.(r.file, why); } catch { /* the report is written all the same */ }
  return r.file;
}

/** For every page: whether it is measuring and until when, or the report it wrote last. */
export const monitorState = () => (run ? { on: true as const, until: run.until, file: run.file } : { on: false as const, ...(last ? { last } : {}) });
/** A request the service answered with an error (5xx): its route and its message, masked. */
export function noteError(url: string | undefined, method: string | undefined, e: unknown) {
  if (run && run.seen.errors.length < 1000) run.seen.errors.push({ at: Date.now(), route: `${method ?? '?'} ${routeOf(url)}`, message: scrub(e instanceof Error ? e.message : String(e)).slice(0, 400) });
}
/** The page's long tasks (over 50 ms of its own thread), by screen, as it sends them while monitoring. */
export function notePage(b: { screen?: unknown; tasks?: unknown }) {
  if (!run || typeof b.screen !== 'string' || !Array.isArray(b.tasks)) return;
  const screen = b.screen.replace(/[^#/a-z0-9-]/gi, '').slice(0, 60) || '#/';
  for (const ms of b.tasks.slice(0, 500)) if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) add(run.seen.page, screen, ms);
}

/* ------------------------------------------------------------ the report */

const clock = (t: number) => new Date(t).toTimeString().slice(0, 8);
const ms = (x: number) => (x >= 1000 ? `${(x / 1000).toFixed(1)} s` : `${x < 10 ? x.toFixed(1) : Math.round(x)} ms`);
const mb = (b: number) => `${Math.round(b / 1048576)} MB`;
const pct = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor((q / 100) * sorted.length))] ?? 0;
const table = (head: string[], rows: string[][]) => (rows.length ? [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map((c) => c.replaceAll('|', '\\|')).join(' | ')} |`)].join('\n') : '_Nothing._');

/** What a monitoring run saw, as Markdown: the summary, what to look at first, then each measure in full. */
export function reportOf(s: Seen): string {
  const routes = new Map<string, number[]>(), fails = new Map<string, number>();
  for (const q of s.requests) { (routes.get(q.route) ?? routes.set(q.route, []).get(q.route)!).push(q.ms); if (q.status >= 500) fails.set(q.route, (fails.get(q.route) ?? 0) + 1); }
  const byRoute = [...routes].map(([route, xs]) => { const v = [...xs].sort((a, b) => a - b); return { route, n: v.length, mean: v.reduce((a, b) => a + b, 0) / v.length, p95: pct(v, 95), max: v.at(-1) ?? 0, total: v.reduce((a, b) => a + b, 0), failed: fails.get(route) ?? 0 }; }).sort((a, b) => b.total - a.total);
  const slow = s.requests.filter((q) => q.ms > SLOW_MS), spawns = Object.entries(s.spawns).sort((a, b) => b[1].total - a[1].total);
  const first = s.samples[0], lastS = s.samples.at(-1), cpuMean = s.samples.reduce((a, x) => a + x.cpu, 0) / (s.samples.length || 1);
  const pageTasks = Object.values(s.page).reduce((a, x) => a + x.n, 0), pageWorst = Object.entries(s.page).sort((a, b) => b[1].max - a[1].max)[0];
  const minutes = Math.max(1, Math.round((s.ended - s.started) / 60_000));

  const look: string[] = [];
  const big = s.stalls.filter((x) => x.ms >= 500);
  if (big.length) look.push(`The service froze ${big.length} time(s) for over 0.5 s (the longest ${ms(Math.max(...big.map((x) => x.ms)))}). Nothing else is answered while it is frozen; it was in the middle of: ${[...new Set(big.flatMap((x) => x.during))].slice(0, 6).join(', ') || 'no request (a timer or a watcher)'}. The CPU profile below says which functions held it.`);
  for (const r of byRoute.filter((x) => x.p95 >= SLOW_MS).slice(0, 5)) look.push(`\`${r.route}\` takes ${ms(r.p95)} at p95 over ${r.n} call(s) (the slowest ${ms(r.max)}).`);
  // a process worth a look takes a twentieth of the time watched, or starts more than once a second
  const wall = s.ended - s.started;
  for (const [k, x] of spawns.filter(([, x]) => x.total >= wall / 20 || x.n > wall / 1000).slice(0, 4)) look.push(`\`${k}\` ran ${x.n} time(s), ${ms(x.total)} in all (${ms(x.total / x.n)} each): the service waits on it.`);
  if (first && lastS && lastS.rss > first.rss * 1.5 && lastS.rss - first.rss > 100 * 1048576) look.push(`Memory grew from ${mb(first.rss)} to ${mb(lastS.rss)}: a leak if it keeps growing with nothing new open.`);
  if (first && lastS && lastS.handles > Math.max(first.handles * 2, first.handles + 50)) look.push(`Open handles went from ${first.handles} to ${lastS.handles}: files, sockets, timers or processes left open.`);
  if (s.profile && s.profile.gc / (s.profile.total - s.profile.idle || 1) > 0.1) look.push(`Garbage collection took ${Math.round((100 * s.profile.gc) / (s.profile.total - s.profile.idle || 1))} % of the busy time: too many short-lived objects (big JSON parsed or built again and again).`);
  if (s.errors.length) look.push(`${s.errors.length} request(s) failed with a 5xx: see «Errors».`);
  if (pageWorst && pageWorst[1].max >= 200) look.push(`The page froze ${ms(pageWorst[1].max)} on \`${pageWorst[0]}\` (${pageTasks} long task(s) in all): that is the browser's own work, drawing or computing, not the service's.`);

  return [
    '# Laru monitoring report',
    '',
    `Laru ${VERSION} · Node ${process.version} · ${platform()} ${release()} ${arch()} · ${cpus().length} CPUs · ${mb(totalmem())}`,
    `From ${new Date(s.started).toLocaleString('sv')} to ${clock(s.ended)} (${minutes} min) · ended because ${s.why}.`,
    s.profileFile ? `CPU profile beside it: \`${basename(s.profileFile)}\` (open it in Chrome DevTools › Performance, or in VS Code).` : 'No CPU profile was taken.',
    '',
    '> What this holds: the routes of Laru\'s API (no workspace ids, no query strings), the kind of each process it started (its program and subcommand), its numbers, and its own output and errors with secrets, tokens and your home folder masked. Lines of output and errors can still name a workspace, a project or a service: read them before you share this file.',
    '',
    '## Summary',
    '',
    `- **Requests:** ${s.requests.length} answered · ${slow.length} over ${ms(SLOW_MS)} · ${s.requests.filter((q) => q.status >= 500).length} errors (5xx)${byRoute[0] ? ` · most time spent on \`${byRoute[0].route}\`` : ''}`,
    `- **Event loop:** p50 ${ms(s.loop.p50)} · p99 ${ms(s.loop.p99)} · max ${ms(s.loop.max)} · ${s.stalls.length} stall(s) over ${STALL_MS} ms`,
    `- **Processes started:** ${spawns.reduce((a, [, x]) => a + x.n, 0)}${spawns.length ? ` (${spawns.slice(0, 4).map(([k, x]) => `${k} ${x.n}`).join(', ')})` : ''} · at most ${s.peakProcesses} at once`,
    first && lastS ? `- **Memory:** RSS ${mb(first.rss)} → ${mb(lastS.rss)} (max ${mb(Math.max(...s.samples.map((x) => x.rss)))}) · heap ${mb(first.heap)} → ${mb(lastS.heap)} · open handles ${first.handles} → ${lastS.handles}` : '- **Memory:** not sampled (it ended within seconds)',
    `- **CPU:** ${Math.round(cpuMean)} % on average, ${Math.round(Math.max(0, ...s.samples.map((x) => x.cpu)))} % at most (of one core)${s.profile ? ` · garbage collection ${Math.round((100 * s.profile.gc) / (s.profile.total - s.profile.idle || 1))} % of the busy time` : ''}`,
    `- **Page:** ${pageTasks ? `${pageTasks} long task(s) over 50 ms, the longest ${ms(pageWorst[1].max)} on \`${pageWorst[0]}\`` : 'no long task reported (or no page was open)'}`,
    '',
    '## What to look at first',
    '',
    look.length ? look.map((x) => `- ${x}`).join('\n') : 'Nothing stood out: no stall over 0.5 s, no route slow at p95, no process run too often, no growth in memory or handles.',
    '',
    '## Time by route',
    '',
    table(['Route', 'Calls', 'Mean', 'p95', 'Max', 'Total', '5xx'], byRoute.slice(0, 40).map((r) => [`\`${r.route}\``, String(r.n), ms(r.mean), ms(r.p95), ms(r.max), ms(r.total), String(r.failed || '')])),
    '',
    `## The slowest requests (over ${ms(SLOW_MS)})`,
    '',
    table(['At', 'Route', 'Status', 'Took'], [...slow].sort((a, b) => b.ms - a.ms).slice(0, 30).map((q) => [clock(q.at), `\`${q.route}\``, String(q.status), ms(q.ms)])),
    '',
    `## Event loop stalls (over ${STALL_MS} ms)`,
    '',
    table(['At', 'Frozen', 'Answering then'], [...s.stalls].sort((a, b) => b.ms - a.ms).slice(0, 40).map((x) => [clock(x.at), ms(x.ms), x.during.map((d) => `\`${d}\``).join(', ') || '—'])),
    '',
    '## Processes it started',
    '',
    table(['Program', 'Times', 'Mean', 'Max', 'Total'], spawns.slice(0, 30).map(([k, x]) => [`\`${k}\``, String(x.n), ms(x.total / x.n), ms(x.max), ms(x.total)])),
    '',
    '## Where the CPU went (profile, self time)',
    '',
    s.profile ? table(['Function', 'Where', 'Time', 'Of the busy time'], s.profile.top.map((f) => [`\`${f.fn}\``, `\`${f.at}\``, ms(f.ms), `${((100 * f.ms) / (s.profile!.total - s.profile!.idle || 1)).toFixed(1)} %`])) : '_No profile._',
    '',
    '## Memory, CPU and handles over time (each minute)',
    '',
    table(['At', 'RSS', 'Heap', 'CPU', 'Handles'], s.samples.filter((_, i) => i % 12 === 0 || i === s.samples.length - 1).map((x) => [clock(x.at), mb(x.rss), mb(x.heap), `${Math.round(x.cpu)} %`, String(x.handles)])),
    '',
    '## The page: long tasks by screen',
    '',
    table(['Screen', 'Long tasks', 'Mean', 'Longest', 'Total'], Object.entries(s.page).sort((a, b) => b[1].total - a[1].total).map(([k, x]) => [`\`${k}\``, String(x.n), ms(x.total / x.n), ms(x.max), ms(x.total)])),
    '',
    '## Errors (5xx)',
    '',
    table(['At', 'Route', 'Message'], s.errors.slice(-100).map((e) => [clock(e.at), `\`${e.route}\``, e.message])),
    '',
    '## Node\'s warnings',
    '',
    s.warnings.length ? s.warnings.map((w) => `- ${w}`).join('\n') : '_None._',
    '',
    '## The service\'s output (the last 300 lines)',
    '',
    s.output.length ? ['```', ...s.output.slice(-300), '```'].join('\n') : '_It wrote nothing._',
    '',
  ].join('\n');
}
