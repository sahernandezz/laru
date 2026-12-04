/** Monitoring mode as the page sees it: the pulse turns it on and off, the page sends its long tasks, its end says where. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const page = globalThis as Record<string, unknown>;
page.location = { pathname: '/w/shop/', hash: '#/runs/44' };
page.document = { addEventListener: () => {}, documentElement: {} };
const sent: Array<{ url: string; body: unknown }> = [];
page.fetch = async (url: string, init: { body?: string }) => {
  sent.push({ url, body: init.body ? JSON.parse(init.body) : undefined });
  const body = url.endsWith('/monitor/stop') ? { file: '/home/x/.laru/monitor/laru-monitor-b.md' } : { ok: true };
  return { ok: true, status: 200, json: async () => body, headers: { get: () => null } };
};
let watcher: { f: (l: { getEntries: () => Array<{ duration: number }> }) => void; watching?: string; off?: boolean } | undefined;
page.PerformanceObserver = class {
  constructor(f: NonNullable<typeof watcher>['f']) { watcher = { f }; }
  observe(o: { type: string }) { watcher!.watching = o.type; }
  disconnect() { watcher!.off = true; }
};
const { endMonitor, monitorNow, onMonitor, setMonitor } = await import('../src/lib/monitor.ts');
const { notices } = await import('../src/lib/notices.ts');

test('on, the page watches its long tasks by screen; off, it sends them and a notice says where the report is', () => {
  let told = 0;
  const off = onMonitor(() => { told++; });
  setMonitor({ on: true, until: 1_000, file: '/home/x/.laru/monitor/laru-monitor-a.md' });
  setMonitor({ on: true, until: 1_000, file: '/home/x/.laru/monitor/laru-monitor-a.md' });
  assert.deepEqual([monitorNow().on, told, watcher?.watching], [true, 1, 'longtask'], 'the same pulse twice changes nothing');
  watcher!.f({ getEntries: () => [{ duration: 120.4 }, { duration: 80 }] });
  setMonitor(undefined);
  assert.equal(monitorNow().on, true, 'a pulse that says nothing leaves it as it was');
  setMonitor({ on: false, last: { file: '/home/x/.laru/monitor/laru-monitor-a.md', at: 2_000, why: 'its time ran out' } });
  assert.deepEqual(sent.at(-1), { url: '/api/monitor/page', body: { screen: '#/runs', tasks: [120, 80] } }, 'the long tasks go to the service, by screen, not under the workspace');
  assert.equal(watcher?.off, true);
  assert.deepEqual([notices().list[0]?.kind, notices().list[0]?.detail, told], ['monitor', '/home/x/.laru/monitor/laru-monitor-a.md', 2]);
  off();
});

test('ended from the page: the service writes its report, and the page says where', async () => {
  setMonitor({ on: true, until: 5_000, file: '/home/x/.laru/monitor/laru-monitor-b.md' });
  await endMonitor();
  assert.equal(sent.at(-1)?.url, '/api/monitor/stop');
  const now = monitorNow();
  assert.ok(!now.on && now.last?.file === '/home/x/.laru/monitor/laru-monitor-b.md');
  assert.equal(notices().list[0]?.detail, '/home/x/.laru/monitor/laru-monitor-b.md');
});
