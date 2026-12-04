/**
 * Monitoring mode as the page sees it (`laru serve --monitor`): the pulse says whether the service is measuring itself
 * and until when. While it is, the page sends its own long tasks (over 50 ms of its thread) by screen, for the report's
 * «The page» part; when it ends, a notice says where the report is.
 */
import { api } from '../api.ts';
import { tr } from './i18n.ts';
import { notify } from './notices.ts';
import { screenOnly } from './route.ts';

export type MonitorState = { on: true; until: number; file: string } | { on: false; last?: { file: string; at: number; why: string } };

let state: MonitorState = { on: false };
const subs = new Set<() => void>();
export const monitorNow = () => state;
export const onMonitor = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** What the page's long tasks were, by screen, until they are sent. */
const pending = new Map<string, number[]>();
let watch: { observer?: PerformanceObserver; timer: ReturnType<typeof setInterval> } | undefined;
const send = () => {
  for (const [screen, tasks] of pending) void api('/api/monitor/page', { method: 'POST', body: { screen, tasks } }).catch(() => undefined);
  pending.clear();
};
function startWatching() {
  let observer: PerformanceObserver | undefined;
  try {
    observer = new PerformanceObserver((l) => {
      const screen = screenOnly(location.hash) || '#/';
      for (const e of l.getEntries()) (pending.get(screen) ?? pending.set(screen, []).get(screen)!).push(Math.round(e.duration));
    });
    observer.observe({ type: 'longtask' });
  } catch { observer = undefined; /* a browser with no long tasks: the service still measures itself */ }
  watch = { observer, timer: setInterval(send, 10_000) };
}
function stopWatching() {
  watch?.observer?.disconnect();
  if (watch) clearInterval(watch.timer);
  watch = undefined;
  send();
}

/** What a pulse said: the bar follows it, the page measures itself while it is on, and its end says where the report is. */
export function setMonitor(next: MonitorState | undefined) {
  if (!next || (next.on === state.on && (next.on ? next.until === (state as { until: number }).until : next.last?.at === (state as { last?: { at: number } }).last?.at))) return;
  const was = state;
  state = next;
  if (next.on && !watch && typeof PerformanceObserver !== 'undefined') startWatching();
  if (!next.on && watch) stopWatching();
  if (was.on && !next.on && next.last) notify({ kind: 'monitor', title: tr('Informe de monitoreo guardado'), detail: next.last.file, state: 'ok' });
  for (const f of subs) f();
}

/** Ends it from the page: the service writes its report, and the bar goes. */
export async function endMonitor() {
  const r = await api<{ file: string | null }>('/api/monitor/stop', { method: 'POST' });
  setMonitor(r.file ? { on: false, last: { file: r.file, at: Date.now(), why: 'it was ended from the page' } } : { on: false });
}
