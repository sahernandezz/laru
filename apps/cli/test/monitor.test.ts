/** Monitoring mode: only on purpose, it measures the service as it works and leaves a report with nothing secret in it. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { run } from '../src/cli.ts';
import { startDaemon, writeDaemonFile, removeDaemonFile } from '../src/daemon.ts';
import { commandOf, monitorState, noteError, profileTop, reportOf, routeOf, scrub, startMonitor, stopMonitor, type Seen } from '../src/monitor.ts';

/** A home of its own: the service's daemon.json and the reports never touch the person's. */
const home = () => (process.env.LARU_HOME = mkdtempSync(join(tmpdir(), 'laru-monitor-')));
const capture = () => { const out: string[] = []; return { out, io: { log: (s: string) => out.push(s), err: (s: string) => out.push(s) } }; };

test('a route, a process and a line as the report keeps them: no workspace id, no argument, no secret', () => {
  assert.equal(routeOf('/api/w/shop~ab12/flows?env=local&token=x'), '/api/w/:ws/flows');
  assert.equal(routeOf('/w/shop/'), '/w/:ws/');
  assert.equal(routeOf('/api/runs/44/files'), '/api/runs/:n/files');
  assert.equal(routeOf('/assets/index-ab12.js'), '/assets/*');
  assert.equal(routeOf(''), '/');
  assert.equal(commandOf(['docker', 'compose', '-p', 'shop-local', 'up', '-d']), 'docker compose');
  assert.equal(commandOf(['/usr/local/bin/git', '-C', '/repos/shop', 'status']), 'git', 'a flag\'s value is never taken for its subcommand');
  assert.equal(commandOf(['git', 'rev-parse', 'HEAD']), 'git rev-parse');
  assert.equal(commandOf(['sh', '-c', 'docker ps | grep shop']), 'sh', 'a shell line is never kept');
  assert.equal(commandOf([process.execPath, '/opt/laru/apps/cli/bin/laru.js', 'serve']), 'node laru.js');
  assert.equal(commandOf([]), '?');
  const line = scrub('GET /?token=abcdefabcdef1234 Cookie: laru_4100=s3ss10nvalue password=hunter2isnot');
  assert.ok(!/abcdefabcdef1234|s3ss10nvalue|hunter2isnot/.test(line), line);
  assert.match(scrub(`${process.env.HOME}/.laru/x`), /^~\/\.laru\/x$/);
});

test('a CPU profile read: the functions that ran most by their own time, with garbage collection and idling apart', () => {
  const frame = (functionName: string, url = '', lineNumber = 0) => ({ functionName, url, lineNumber });
  const top = profileTop({
    startTime: 0, endTime: 100_000,
    nodes: [
      { id: 1, callFrame: frame('(root)'), hitCount: 0 },
      { id: 2, callFrame: frame('(idle)'), hitCount: 40 },
      { id: 3, callFrame: frame('(garbage collector)'), hitCount: 10 },
      { id: 4, callFrame: frame('loadKnowledge', `file://${join(import.meta.dirname, '..', '..', '..')}/packages/core/src/knowledge/store.ts`, 41), hitCount: 30 },
      { id: 5, callFrame: frame('', 'node:internal/fs', 9), hitCount: 20 },
    ],
  });
  assert.deepEqual(top.top.map((f) => [f.fn, f.at, f.ms]), [['loadKnowledge', 'packages/core/src/knowledge/store.ts:42', 30], ['(anonymous)', 'node:internal/fs:10', 20]]);
  assert.deepEqual([top.total, top.gc, top.idle], [100, 10, 40]);
});

const quiet = (o: Partial<Seen> = {}): Seen => ({
  started: Date.parse('2026-12-04T15:00:00'), ended: Date.parse('2026-12-04T15:15:00'), why: 'its time ran out',
  requests: [], stalls: [], loop: { p50: 0.1, p99: 2, max: 9 }, spawns: {}, peakProcesses: 0, samples: [], errors: [], warnings: [], output: [], page: {}, ...o,
});

test('the report: what to look at first, from what it saw; and nothing to look at when nothing stood out', () => {
  assert.match(reportOf(quiet()), /## What to look at first\n\nNothing stood out/);
  const t = Date.parse('2026-12-04T15:05:00');
  const busy = reportOf(quiet({
    requests: [...Array.from({ length: 20 }, () => ({ route: 'GET /api/w/:ws/flows', status: 200, ms: 1800, at: t })), { route: 'POST /api/w/:ws/env/up', status: 500, ms: 40, at: t }],
    stalls: [{ at: t, ms: 900, during: ['GET /api/w/:ws/flows'] }, { at: t, ms: 250, during: [] }],
    spawns: { 'docker ps': { n: 400, total: 60_000, max: 900 }, 'docker version': { n: 180, total: 11_000, max: 99 } }, peakProcesses: 7,
    samples: [{ at: t, rss: 150e6, heap: 80e6, cpu: 20, handles: 40 }, { at: t + 600_000, rss: 420e6, heap: 300e6, cpu: 95, handles: 160 }],
    errors: [{ at: t, route: 'POST /api/w/:ws/env/up', message: 'Docker did not answer' }],
    warnings: ['15:05:00 MaxListenersExceededWarning: 11 listeners'], output: ['15:05:00 laru: hello'],
    page: { '#/runs': { n: 3, total: 1500, max: 900 } },
    profileFile: '/x/laru-monitor-a.cpuprofile', profile: { top: [{ fn: 'loadKnowledge', at: 'packages/core/src/knowledge/store.ts:42', ms: 4000 }], total: 20_000, gc: 3000, idle: 10_000 },
  }));
  for (const re of [
    /froze 1 time\(s\) for over 0\.5 s \(the longest 900 ms\)[^\n]*GET \/api\/w\/:ws\/flows/,
    /`GET \/api\/w\/:ws\/flows` takes 1\.8 s at p95 over 20 call\(s\)/,
    /`docker ps` ran 400 time\(s\), 60\.0 s in all/,
    /Memory grew from 143 MB to 401 MB/,
    /Open handles went from 40 to 160/,
    /Garbage collection took 30 % of the busy time/,
    /1 request\(s\) failed with a 5xx/,
    /The page froze 900 ms on `#\/runs`/,
    /\| `loadKnowledge` \| `packages\/core\/src\/knowledge\/store\.ts:42` \| 4\.0 s \| 40\.0 % \|/,
    /CPU profile beside it: `laru-monitor-a\.cpuprofile`/,
    /\| 15:05:00 \| 900 ms \| `GET \/api\/w\/:ws\/flows` \|/,
  ]) assert.match(busy, re);
  assert.doesNotMatch(busy, /`docker version` ran/, 'a light poll, once every 5 s, is not where the time goes');
});

test('monitoring a real service: its requests, a process, a stall, its output masked, the page\'s long tasks, ended from the page', async () => {
  const dir = join(home(), 'monitor');
  const d = await startDaemon(0);
  const ended: string[] = [];
  try {
    const m = await startMonitor(1, { dir, profile: false, onEnd: (f, why) => ended.push(`${why}: ${f}`) });
    assert.deepEqual(await startMonitor(5), m, 'one run at a time');
    const pulse = await (await fetch(`${d.url}api/pulse`)).json() as { monitor: { on: boolean; until: number } };
    assert.deepEqual([pulse.monitor.on, pulse.monitor.until], [true, m.until], 'every page learns it from the pulse');
    for (let i = 0; i < 3; i++) await (await fetch(`${d.url}api/ping`)).text();
    await (await fetch(`${d.url}api/w/nope/flows`)).text();
    await new Promise((ok) => execFile(process.execPath, ['-e', ''], ok));
    const t0 = Date.now();
    while (Date.now() - t0 < 350) { /* the event loop held, as a synchronous read of a big folder would */ }
    await new Promise((ok) => setTimeout(ok, 150));
    process.stderr.write('laru: open http://127.0.0.1:4100/?token=abcdefabcdef1234abcd\n');
    noteError('/api/w/shop/env/up?env=local', 'POST', new Error('Docker did not answer'));
    const page = await fetch(`${d.url}api/monitor/page`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ screen: '#/runs', tasks: [120, 80, 'x'] }) });
    assert.deepEqual(await page.json(), { ok: true });
    const stop = await fetch(`${d.url}api/monitor/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const { file } = await stop.json() as { file: string };
    assert.equal(file, m.file);
    assert.deepEqual(ended, [`it was ended from the page: ${m.file}`]);
    const state = monitorState();
    assert.ok(!state.on && state.last?.file === m.file, 'once ended, the pulse says where its report is');
    const report = readFileSync(file, 'utf8');
    for (const re of [/\| `GET \/api\/ping` \| 3 \|/, /`GET \/api\/w\/:ws\/flows`/, /\| `node` \| 1 \|/, /## Event loop stalls[^#]*\| \d\d:\d\d:\d\d \| \d{3} ms \|/, /\| `#\/runs` \| 2 \| 100 ms \| 120 ms \| 200 ms \|/, /\| `POST \/api\/w\/:ws\/env\/up` \| Docker did not answer \|/, /laru: open http:\/\/127\.0\.0\.1:4100\/\?token=…/]) assert.match(report, re);
    assert.ok(!report.includes('abcdefabcdef1234abcd') && !report.includes('nope'), 'no token, no workspace id');
    assert.ok(!existsSync(file.replace(/\.md$/, '.cpuprofile')) && report.includes('No CPU profile was taken.'), 'with no profile asked, none');
    assert.deepEqual(await (await fetch(`${d.url}api/monitor/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json(), { file: null }, 'nothing measuring: nothing to end');
    assert.equal(await stopMonitor('again'), null);
  } finally { await stopMonitor('the test ended'); await d.close(); }
});

// In a process of its own: an inspector session profiling the CPU would mix with this suite's own coverage.
test('the CPU profile: taken while it measures, kept beside the report for DevTools, its busiest functions in it', async () => {
  const dir = join(home(), 'monitor'), at = pathToFileURL(join(import.meta.dirname, '..', 'src', 'monitor.ts')).href;
  const script = `const m = await import(${JSON.stringify(at)}); await m.startMonitor(1, { dir: ${JSON.stringify(dir)} }); const busy = () => { let x = 0; for (let i = 0; i < 3e7; i++) x += i % 7; return x; }; busy(); console.log(await m.stopMonitor('the test ended'));`;
  const out = await new Promise<string>((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, NODE_V8_COVERAGE: '' } }, (e, o) => (e ? fail(e) : ok(o))));
  const file = out.trim().split('\n').at(-1)!, report = readFileSync(file, 'utf8');
  const profile = JSON.parse(readFileSync(file.replace(/\.md$/, '.cpuprofile'), 'utf8')) as { nodes: Array<{ callFrame: { functionName: string } }> };
  assert.ok(profile.nodes.some((n) => n.callFrame.functionName === 'busy'), 'a profile DevTools opens, with what ran');
  assert.match(report, /CPU profile beside it: `laru-monitor-[\d-]+\.cpuprofile`/);
  assert.match(report, /## Where the CPU went \(profile, self time\)\n\n\| Function \| Where \| Time \| Of the busy time \|[\s\S]*`busy`/);
});

test('it starts only when asked for in so many words, and only with a new service', async () => {
  home();
  const c = capture();
  assert.equal(await run(['serve', '--minutes', '5'], c.io), 2);
  assert.match(c.out.at(-1)!, /--minutes goes with --monitor/);
  assert.equal(await run(['serve', '--monitor', '--minutes', '999'], c.io), 2);
  assert.match(c.out.at(-1)!, /from 1 to 240/);
  assert.equal(await run(['serve', '--monitor', '--minutes', '2.5'], c.io), 2);
  assert.equal(await run(['open', '--monitor'], c.io), 2);
  assert.match(c.out.at(-1)!, /starts with the service: laru serve --monitor/);
  const d = await startDaemon(0);
  writeDaemonFile(d);
  try {
    assert.equal(await run(['serve', '--monitor'], c.io), 1);
    assert.match(c.out.at(-1)!, /already running on 127\.0\.0\.1:\d+ \(pid \d+\), and monitoring starts with the service\. Stop it first/);
    assert.equal(monitorState().on, false, 'nothing measures a service it did not start');
  } finally { removeDaemonFile(); await d.close(); }
});
