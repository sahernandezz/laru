/** Storage in plain sight: sizes, the retention plan and its execution, the machine's config file. No Docker. */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, win32 } from 'node:path';
import { test } from 'node:test';
import type { Workspace } from '@laru/core';
import { applyPrune, CONFIG_DEFAULTS, diskReport, inRun, dirBytes, dirSize, forgetSizes, planPrune, prune, readConfig, retained, runRows, staleImages, writeConfig, RUNNER_IMAGE, type RunRow } from '../src/index.ts';

const NOW = Date.parse('2026-10-23T12:00:00Z');
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const row = (id: string, days: number, o: Partial<RunRow> = {}): RunRow => ({ id, env: 'local', status: 'passed', startedAt: ago(days), flows: 1, slugs: [], running: false, bytes: 1000, raw: [], media: [], results: {}, ...o });
const POLICY = CONFIG_DEFAULTS.retention;
const ids = (plan: ReturnType<typeof planPrune>, what: string) => plan.filter((a) => a.what === what).map((a) => a.run);

test('retention keeps each flow\'s last runs and, always, its last passed one (its pivot); older runs go', () => {
  // flow a: 1 passed, 2..8 failed; flow b: only in 9 and 10. keepRuns 5: a keeps 4..8 and its pivot 1; 2 and 3 go.
  const rows = [...Array.from({ length: 8 }, (_, i) => row(String(i + 1), 40 - i, { slugs: ['a'], status: i ? 'failed' : 'passed' })), row('9', 1, { slugs: ['b'] }), row('10', 0.5, { slugs: ['b'] })];
  const index = [{ run: '1', flow: 'a', status: 'passed' }, ...[2, 3, 4, 5, 6, 7, 8].map((n) => ({ run: String(n), flow: 'a', status: 'failed' })), { run: '9', flow: 'b', status: 'passed' }, { run: '10', flow: 'b', status: 'failed' }];
  const plan = planPrune(rows, index, POLICY, NOW);
  assert.deepEqual(ids(plan, 'run'), ['2', '3'], 'the pivot stays however old it is, and the last five of a stay');
  assert.ok(!plan.some((a) => a.run === '1'), 'the pivot keeps its video and screenshots too');
  const { pivot, recent } = retained(rows.map((r) => ({ id: r.id, flows: r.slugs })), index, 5);
  assert.deepEqual([...pivot], [['1', ['a']], ['9', ['b']]]);
  assert.deepEqual([...recent.keys()], ['4', '5', '6', '7', '8', '9', '10']);
});

test('a run counts for every flow it played, a cached pass keeps the run it was cached from, and a run with no flow counts with its kind', () => {
  // 1 played a and b; a ran five more times since, b never: 1 is still among b's last runs, and b's pivot
  const rows = [row('1', 30, { slugs: ['a', 'b'] }), ...[2, 3, 4, 5, 6].map((n) => row(String(n), 30 - n, { slugs: ['a'], status: 'failed' }))];
  const index = [{ run: '1', flow: 'a', status: 'passed' }, { run: '1', flow: 'b', status: 'passed' }, ...[2, 3, 4, 5, 6].map((n) => ({ run: String(n), flow: 'a', status: 'failed' }))];
  assert.deepEqual(ids(planPrune(rows, index, POLICY, NOW), 'run'), []);
  // a's last pass is a cached result of 7: 7 holds its evidence and stays though it fell out of a's last runs
  const cached = [row('7', 20, { slugs: ['a'] }), ...[8, 9, 10, 11, 12].map((n) => row(String(n), 20 - n, { slugs: ['a'], status: 'failed' })), row('13', 1, { slugs: ['a'], results: { a: { status: 'cached', cachedFrom: '7' } } })];
  const cindex = [{ run: '7', flow: 'a', status: 'passed' }, ...[8, 9, 10, 11, 12].map((n) => ({ run: String(n), flow: 'a', status: 'failed' })), { run: '13', flow: 'a', status: 'cached' }];
  assert.deepEqual(ids(planPrune(cached, cindex, POLICY, NOW), 'run'), ['8']);
  // runs that died before playing any flow: the last five of them stay
  const dead = Array.from({ length: 7 }, (_, i) => row(String(i + 1), 10 - i, { status: 'error' }));
  assert.deepEqual(ids(planPrune(dead, [], POLICY, NOW), 'run'), ['1', '2']);
});

test('retention removes in order: raw runner media, media past videoDays, runs out of their flows\' last ones, then the oldest while over the cap', () => {
  const raw = [{ path: 'out/results/a/video.webm', bytes: 100 }];
  const media = [{ path: 'flows/a/video.webm', bytes: 200 }, { path: 'flows/a/s2.png', bytes: 10 }];
  const rows = [
    row('1', 2, { raw, media, slugs: ['a'] }), row('2', 10, { raw, media, slugs: ['a'] }), row('3', 40, { raw, media, slugs: ['a'] }),
    row('4', 1, { raw, running: true, slugs: ['a'] }), row('5', 1, { slugs: ['a'] }), row('6', 1, { slugs: ['a'] }), row('7', 1, { slugs: ['a'] }),
  ];
  const plan = planPrune(rows, [], { ...POLICY, keepRuns: 6 }, NOW);
  // the last six by number are 2..7: 1 goes whole; 2 and 3 stay but lose their video past videoDays; 4 is running
  assert.deepEqual(plan.map((a) => `${a.what}:${a.run}`), ['raw:2', 'raw:3', 'media:2', 'media:3', 'run:1'], 'a running run is untouched; a run that goes takes its raw media with it');
  assert.deepEqual(plan.find((a) => a.what === 'media')!.paths, ['flows/a/video.webm', 'flows/a/s2.png']);
  // a running run is never touched, however old and whatever the cap
  assert.deepEqual(planPrune([row('11', 40, { raw, media, running: true })], [], { ...POLICY, maxGB: 0 }, NOW), []);
  // the cap: every run weighs 1000 bytes; the pivot stays, then the oldest of the rest go until 2500 bytes are left
  const capped = planPrune([row('7', 3, { slugs: ['x'] }), row('8', 2, { slugs: ['x'] }), row('9', 1, { slugs: ['x'] }), row('10', 0.5, { slugs: ['x'] })], [{ run: '7', flow: 'x', status: 'passed' }], { ...POLICY, maxGB: 2500 / 1e9 }, NOW);
  assert.deepEqual(ids(capped, 'run'), ['8', '9'], '7 is x\'s last pass: kept; the oldest of the rest go until under the cap');
});

test('prune: a dry run lists exactly what an execution removes; paths outside a run are refused; sizes never follow a symlink', async (t) => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-disk-')));
  const saved = process.env.LARU_HOME;
  process.env.LARU_HOME = join(tmp, 'home');
  t.after(() => { if (saved === undefined) delete process.env.LARU_HOME; else process.env.LARU_HOME = saved; });
  const ws = { root: join(tmp, 'ws'), app: 'shop', repos: [{ name: 'api', source: 'git' }], checkouts: {} } as unknown as Workspace;
  const runs = join(ws.root, '.laru', 'runs');
  const put = (p: string, bytes = 4096) => { mkdirSync(dirname(join(runs, p)), { recursive: true }); writeFileSync(join(runs, p), Buffer.alloc(bytes, 1)); };
  const run = (id: string, days: number, status = 'passed') => {
    put(`${id}/run.json`, 0);
    writeFileSync(join(runs, id, 'run.json'), JSON.stringify({ id, env: 'local', flows: ['a'], status, startedAt: new Date(Date.now() - days * 86_400_000).toISOString(), pid: 1, results: { a: { status, trace: 'flows/a/trace.json', video: 'flows/a/video.webm' } } }));
    put(`${id}/flows/a/trace.json`); put(`${id}/flows/a/video.webm`, 64 * 1024); put(`${id}/flows/a/video-ana.webm`, 16 * 1024); put(`${id}/flows/a/s1.png`);
    writeFileSync(join(runs, id, 'flows', 'a', 'trace.json'), JSON.stringify({ test: 'historia', video: 'video.webm', screens: [{ name: 'ana', video: 'video-ana.webm' }], steps: [{ n: 1, title: 'Abrir', screenshot: 's1.png' }, { n: 2, title: 'Pagar' }] }));
    writeFileSync(join(runs, id, 'flows', 'a', 'variants.json'), JSON.stringify([{ test: 'caso', steps: [{ n: 1, screenshot: 's1.png' }] }]));
    put(`${id}/out/results/case/video.webm`, 64 * 1024); put(`${id}/out/results/case/s1.png`); put(`${id}/out/events.jsonl`);
  };
  run('1', 40); run('2', 10); run('3', 2, 'failed'); run('4', 1);
  writeFileSync(join(runs, 'index.jsonl'), ['1', '2', '4'].map((r) => JSON.stringify({ run: r, flow: 'a', status: 'passed' })).concat(JSON.stringify({ run: '3', flow: 'a', status: 'failed' })).join('\n') + '\n');

  // the last three runs of a stay (2, 3, 4; 4 is its last pass, its pivot); 1 is older and goes
  writeConfig({ retention: { keepRuns: 3 } });
  const dry = await prune(ws, { dryRun: true, what: ['runs'] });
  assert.deepEqual(dry.runs.map((a) => `${a.what}:${a.run}`), ['raw:2', 'raw:3', 'raw:4', 'media:2', 'run:1']);
  assert.ok(existsSync(join(runs, '1')) && existsSync(join(runs, '2', 'out', 'results', 'case', 'video.webm')), 'a dry run removes nothing');
  const done = await prune(ws, { what: ['runs'] });
  assert.deepEqual(done.runs, dry.runs, 'the same plan, executed');
  assert.ok(!existsSync(join(runs, '1')));
  for (const id of ['2', '3', '4']) assert.ok(!existsSync(join(runs, id, 'out', 'results', 'case', 'video.webm')) && existsSync(join(runs, id, 'out', 'events.jsonl')) && existsSync(join(runs, id, 'flows', 'a', 'trace.json')));
  assert.ok(!existsSync(join(runs, '2', 'flows', 'a', 'video.webm')) && existsSync(join(runs, '4', 'flows', 'a', 'video.webm')));
  const pruned = JSON.parse(readFileSync(join(runs, '2', 'run.json'), 'utf8'));
  assert.deepEqual([pruned.pruned.what, pruned.results.a], ['media', { status: 'passed', trace: 'flows/a/trace.json' }]);
  // the player reads the trace: once the media is gone it names no video and no screenshot (a kept run still does)
  const trace = (id: string, f = 'trace.json') => JSON.parse(readFileSync(join(runs, id, 'flows', 'a', f), 'utf8'));
  assert.deepEqual(trace('2'), { test: 'historia', screens: [{ name: 'ana' }], steps: [{ n: 1, title: 'Abrir' }, { n: 2, title: 'Pagar' }] });
  assert.ok(!existsSync(join(runs, '2', 'flows', 'a', 'video-ana.webm')), 'another screen\'s video goes with the media too');
  assert.deepEqual(trace('2', 'variants.json'), [{ test: 'caso', steps: [{ n: 1 }] }]);
  assert.equal(trace('4').video, 'video.webm');
  assert.deepEqual(JSON.parse(readFileSync(join(runs, 'prune.json'), 'utf8')).removed.runs, 1);
  assert.deepEqual(runRows(ws).map((r) => r.id), ['2', '3', '4'], 'index.jsonl keeps its rows; the folders are what went');

  // Snapshots: the 2 newest commits of each project stay, and any an env started from, however old.
  const snaps = join(tmp, 'home', 'shop', 'snapshots');
  ['other@c0', 'api@c1', 'api@c2', 'api@c3', 'api@c4'].forEach((id, i) => { mkdirSync(join(snaps, id), { recursive: true }); utimesSync(join(snaps, id), 1e9 + i * 1000, 1e9 + i * 1000); });
  mkdirSync(join(ws.root, 'envs'), { recursive: true });
  writeFileSync(join(ws.root, 'envs', 'local.yaml'), 'from: api:docker-compose.yml\n');
  mkdirSync(join(ws.root, '.laru', 'envs', 'local'), { recursive: true });
  writeFileSync(join(ws.root, '.laru', 'envs', 'local', 'state.json'), JSON.stringify({ subnet: 1, entrance: 0, ports: {}, sources: ['api@c1'] }));
  assert.deepEqual((await prune(ws, { dryRun: true, what: ['snapshots'] })).snapshots.map((x) => x.path), [join(snaps, 'api@c2')]);
  await prune(ws, { what: ['snapshots'] });
  assert.deepEqual(readdirSync(snaps).sort(), ['api@c1', 'api@c3', 'api@c4', 'other@c0'], 'a removed project\'s are trimmed the same way: its 2 newest stay');

  // Refused: an id that is not a number, a path that leaves its run, a run folder that is a symlink to elsewhere.
  const outside = join(tmp, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'keep.txt'), 'x');
  symlinkSync(outside, join(runs, '9'));
  assert.throws(() => applyPrune(ws, [{ run: '../x', what: 'run', bytes: 0, paths: ['.'] }]), /refused/);
  assert.throws(() => applyPrune(ws, [{ run: '9', what: 'run', bytes: 0, paths: ['.'] }]), /refused/);
  assert.throws(() => applyPrune(ws, [{ run: '4', what: 'raw', bytes: 0, paths: ['../../outside/keep.txt'] }]), /refused/);
  assert.ok(existsSync(join(outside, 'keep.txt')));

  // dirBytes counts a symlink as itself: the 1 MB behind it is not added, and a link to a parent does not loop.
  const d = join(tmp, 'sized');
  mkdirSync(d);
  writeFileSync(join(d, 'own.bin'), Buffer.alloc(100 * 1024, 1));
  writeFileSync(join(tmp, 'big.bin'), Buffer.alloc(1024 * 1024, 1));
  symlinkSync(join(tmp, 'big.bin'), join(d, 'link.bin'));
  symlinkSync(tmp, join(d, 'up'));
  const n = dirBytes(d);
  assert.ok(n >= 100 * 1024 && n < 300 * 1024, `${n}`);
  // dirSize: the same count, walked without holding the service: a timer set before it fires while it walks, and two asking share one walk
  forgetSizes();
  for (let i = 0; i < 300; i++) writeFileSync(join(d, `f${i}.txt`), "x");
  let ticked = false;
  setTimeout(() => { ticked = true; }, 0);
  const [a, b] = [dirSize(d), dirSize(d)];
  assert.equal(a, b, "one walk for both");
  const sized = await a;
  assert.ok(ticked, "the event loop ran during the walk");
  forgetSizes();
  assert.equal(sized, dirBytes(d));
});

test('images: beyond the newest of each service, never one a container uses, by tag or by id; an unknown app\'s and an old runner all go', () => {
  const img = (tag: string, day: number, repo = 'ks-shop-api') => ({ Repository: repo, Tag: tag, ID: `${tag}0000000000`.slice(0, 12), CreatedAt: `2026-10-${String(day).padStart(2, '0')} 10:00:00 -0500 -05`, Size: '10MB' });
  const rows = [img('t1', 1), img('t2', 2), img('t3', 3), img('t4', 4), img('t5', 5), img('t6', 6), img('w1', 1, 'ks-shop-web')];
  // t6 is the newest; t3 runs by its tag, t2 by its id; t5, t4, t1 go; the web has one image
  assert.deepEqual(staleImages(rows, ['ks-shop-api:t3', `sha256:${img('t2', 2).ID}ffffffffffff`, 'postgres:16']).map((x) => x.ref), ['ks-shop-api:t5', 'ks-shop-api:t4', 'ks-shop-api:t1']);
  assert.deepEqual(staleImages(rows, []).map((x) => x.ref), ['ks-shop-api:t5', 'ks-shop-api:t4', 'ks-shop-api:t3', 'ks-shop-api:t2', 'ks-shop-api:t1']);
  // with the apps that have a workspace here: «shop» keeps its newest, «gone» keeps only what a container uses, the runner only the current one
  const two = [img('a1', 1, 'ks-shop/api'), img('a2', 2, 'ks-shop/api'), img('o1', 1, 'ks-gone/api'), img('o2', 2, 'ks-gone/api'), img('1.0', 1, 'keelson/runner'), img('0.9', 1, 'laru/runner'), img(RUNNER_IMAGE.split(':')[1], 2, 'laru/runner')];
  assert.deepEqual(staleImages(two, ['ks-gone/api:o1'], new Set(['shop'])).map((x) => x.ref).sort(), ['keelson/runner:1.0', 'ks-gone/api:o2', 'ks-shop/api:a1', 'laru/runner:0.9']);
});

test('retention never touches a run whose process is alive and has not ended, whatever its result says (destroying its env)', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-alive-')), gone = 2 ** 22 + 9;
  const put = (id: string, r: object) => { mkdirSync(join(root, '.laru', 'runs', id), { recursive: true }); writeFileSync(join(root, '.laru', 'runs', id, 'run.json'), JSON.stringify({ id, env: 'local', flows: [], startedAt: '', ...r })); };
  put('1', { status: 'passed', phase: 'destroy', pid: process.pid });
  put('2', { status: 'running', phase: 'tests', pid: process.pid });
  put('3', { status: 'passed', phase: 'done', pid: process.pid });
  put('4', { status: 'passed', phase: 'destroy', pid: gone });
  assert.deepEqual(runRows({ root }).map((r) => r.running), [true, true, false, false]);
});

test('config.yaml: defaults when absent; a write keeps the other keys and the comments', (t) => {
  const saved = process.env.LARU_HOME;
  process.env.LARU_HOME = mkdtempSync(join(tmpdir(), 'laru-config-'));
  t.after(() => { if (saved === undefined) delete process.env.LARU_HOME; else process.env.LARU_HOME = saved; });
  assert.deepEqual(readConfig(), { maxEnvs: 0, videoOffsetMs: 0, retention: { videoDays: 7, keepRuns: 5, maxGB: 5 }, workers: 0, stepHoldMs: 0, mask: false, buildCacheGB: 5, buildCacheDays: 7, videoCrf: 26, videoOptimize: true });
  writeFileSync(join(process.env.LARU_HOME, 'config.yaml'), 'videoCrf: 99\nvideoOptimize: false\n');
  assert.deepEqual([readConfig().videoCrf, readConfig().videoOptimize], [51, false], 'a CRF is at most 51; false keeps the videos as recorded');
  writeFileSync(join(process.env.LARU_HOME, 'config.yaml'), 'stepHoldMs: -5\n');
  assert.equal(readConfig().stepHoldMs, 0, 'a negative hold is no hold');
  writeFileSync(join(process.env.LARU_HOME, 'config.yaml'), 'stepHoldMs: 1500\n');
  assert.equal(readConfig().stepHoldMs, 1500);
  writeFileSync(join(process.env.LARU_HOME, 'config.yaml'), '# measured by laru calibrate\nvideoOffsetMs: -10\n');
  writeConfig({ maxEnvs: 2 });
  writeConfig({ retention: { videoDays: 3 } });
  const text = readFileSync(join(process.env.LARU_HOME, 'config.yaml'), 'utf8');
  assert.match(text, /^# measured by laru calibrate\nvideoOffsetMs: -10\nmaxEnvs: 2\nretention:\n  videoDays: 3\n$/);
  assert.deepEqual(readConfig(), { maxEnvs: 2, videoOffsetMs: -10, retention: { videoDays: 3, keepRuns: 5, maxGB: 5 }, workers: 0, stepHoldMs: 0, mask: false, buildCacheGB: 5, buildCacheDays: 7, videoCrf: 26, videoOptimize: true });
});

test('retention counts the raw media the runner left, in out/results and out/results-<n>, and nothing a link of the runner points at', async (t) => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-disk-raw-')));
  const saved = process.env.LARU_HOME;
  process.env.LARU_HOME = join(tmp, 'home');
  t.after(() => { if (saved === undefined) delete process.env.LARU_HOME; else process.env.LARU_HOME = saved; });
  const ws = { root: join(tmp, 'ws'), app: 'shop', repos: [], checkouts: {} } as unknown as Workspace;
  const run = join(ws.root, '.laru', 'runs', '1');
  const put = (p: string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, Buffer.alloc(4096, 1)); };
  writeFileSync(join(tmp, 'x'), '');
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, 'run.json'), JSON.stringify({ id: '1', env: 'local', flows: ['a'], status: 'passed', startedAt: new Date().toISOString(), pid: 1, results: {} }));
  put(join(run, 'out', 'results-1', 'case', 'video.webm')); put(join(run, 'out', 'results-2', 's.png')); put(join(run, 'out', 'results-1', 'notes.txt'));
  const home = join(tmp, 'home-folder');
  put(join(home, 'photo.png'));
  symlinkSync(home, join(run, 'out', 'results'));
  symlinkSync(join(home, 'photo.png'), join(run, 'out', 'results-3'));

  // a phone's recording is an MP4, and so is every video Laru encoded (encode.ts): both count as video
  put(join(run, 'out', 'results-900', 'case', 'video.mp4')); put(join(run, 'flows', 'a', 'video.mp4'));
  assert.deepEqual(runRows(ws)[0].raw.map((x) => x.path).sort(), ['out/results-1/case/video.webm', 'out/results-2/s.png', 'out/results-900/case/video.mp4'], 'the parallel runners\' folders, and not the folder behind the link');
  const report = (await diskReport(ws)).runs, block = runRows(ws)[0].media[0].bytes;
  assert.deepEqual([report.rows[0].videoBytes, report.videoBytes], [block, 3 * block], 'the run\'s own video; the runs\', with the raw ones');
  put(join(run, 'flows', 'a', 'video.mp4.4242.part.mp4'));
  assert.deepEqual(runRows(ws)[0].media.map((m) => m.path).sort(), ['flows/a/video.mp4', 'flows/a/video.mp4.4242.part.mp4'], 'the .part an encode left when its process was killed goes with the media');
  // every video of a flow counts: its other screens' and its variants', not only its first one
  for (const f of ['video-ana.webm', 'v2-video.webm', 'v2-video-ana.mp4', 'v2-s3.png', 'video-all.json', 'trace.json']) put(join(run, 'flows', 'a', f));
  assert.deepEqual(runRows(ws)[0].media.map((m) => m.path).sort(), ['flows/a/v2-s3.png', 'flows/a/v2-video-ana.mp4', 'flows/a/v2-video.webm', 'flows/a/video-ana.webm', 'flows/a/video.mp4', 'flows/a/video.mp4.4242.part.mp4']);
  assert.equal((await diskReport(ws)).runs.rows[0].videoBytes, 5 * block, 'the five videos, the .part one with them');
  await prune(ws, { what: ['runs'] });
  assert.ok(existsSync(join(home, 'photo.png')), 'what the link pointed at is untouched, and the prune did not stop for it');
  assert.ok(!existsSync(join(run, 'out', 'results-1', 'case', 'video.webm')) && !existsSync(join(run, 'out', 'results-2', 's.png')) && !existsSync(join(run, 'out', 'results-900', 'case', 'video.mp4')), 'the real raw media went');
  assert.ok(existsSync(join(run, 'out', 'results-1', 'notes.txt')), 'only video and screenshots');
});

test('a run\'s file is told by its path on any system: Windows\' backslashes included, a way out never', () => {
  const dir = 'C:\\Users\\ana\\.laru\\shop\\runs\\4';
  assert.equal(win32.join(dir, 'flows/a/video.webm').startsWith(`${dir}/`), false, 'the check this replaces refused every file on Windows, so nothing was ever pruned there');
  assert.equal(inRun(dir, 'flows/a/video.webm', win32), true, 'the paths a plan names use / and Windows reads them');
  assert.equal(inRun(dir, 'out\\results\\a\\video.webm', win32), true);
  for (const p of ['..\\..\\outside\\keep.txt', '../5/run.json', '..\\4b\\x', '.', '']) assert.equal(inRun(dir, p, win32), false, p);
  assert.equal(inRun('/home/ana/.laru/shop/runs/4', 'flows/a/video.webm'), true);
  assert.equal(inRun('/home/ana/.laru/shop/runs/4', '../../outside/keep.txt'), false);
});

test('a file that cannot go now leaves its one action undone and the rest goes on; the next retention tries again', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'laru-held-')), ws = { root: join(tmp, 'ws') } as Workspace;
  const runs = join(tmp, 'ws', '.laru', 'runs');
  for (const id of ['1', '2']) { mkdirSync(join(runs, id, 'flows', 'a'), { recursive: true }); writeFileSync(join(runs, id, 'flows', 'a', 'video.webm'), 'x'); }
  // run 2's video is held: its folder takes no change, as Windows keeps a file another process has open
  chmodSync(join(runs, '2', 'flows', 'a'), 0o555);
  t.after(() => chmodSync(join(runs, '2', 'flows', 'a'), 0o755));
  const r = applyPrune(ws, [{ run: '2', what: 'media', bytes: 1, paths: ['flows/a/video.webm'] }, { run: '1', what: 'run', bytes: 1, paths: ['.'] }]);
  assert.deepEqual([r.failed, existsSync(join(runs, '1')), existsSync(join(runs, '2', 'flows', 'a', 'video.webm'))], [1, false, true], 'run 1 went all the same; 2 keeps its video for the next time');
  chmodSync(join(runs, '2', 'flows', 'a'), 0o755);
  assert.deepEqual(applyPrune(ws, [{ run: '2', what: 'media', bytes: 1, paths: ['flows/a/video.webm'] }]), { failed: 0 });
  assert.equal(existsSync(join(runs, '2', 'flows', 'a', 'video.webm')), false);
});
