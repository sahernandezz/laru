/** A recorded video as Laru keeps it: H.264, smaller, every frame at its instant; the recorded one stays when it cannot be. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { RunnerEvent } from '@laru/trace';
import { encodeRecorded, FFMPEG } from '../src/runs.ts';
import { encodeSlot, instants, optimizeVideo, renamedInFlow, sameInstants } from '../src/encode.ts';
import { optimizeVideos } from '../src/video.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'laru-encode-'));
// the machine's encode lock and config.yaml of a Laru home of the tests' own
process.env.LARU_HOME = dir();
/** 4 s of a moving test card as Playwright records it (VP9 WebM, 1 ms time base), each frame at an uneven instant and 16 dropped */
const recorded = (file: string) => execFileSync(FFMPEG, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=640x360:r=25:d=4',
  '-vf', 'settb=1/1000,setpts=N*33+mod(N\\,3)*7,select=not(between(n\\,30\\,45))', '-fps_mode', 'passthrough', '-enc_time_base', '1:1000',
  '-pix_fmt', 'yuv420p', '-c:v', 'libvpx-vp9', '-b:v', '400k', '-deadline', 'realtime', '-cpu-used', '8', file]);
const leftovers = (d: string) => readdirSync(d).filter((n) => n.includes('.part'));

test('a recorded WebM becomes an MP4 a fraction of its size with every frame at the instant it had, so the trace still finds each step in it', async () => {
  const d = dir(), webm = join(d, 'video.webm');
  recorded(webm);
  const was = (await instants(FFMPEG, webm))!;
  assert.equal(was.ms.length, 84, 'the dropped frames are a gap, not frames');
  assert.deepEqual(was.ms.slice(0, 5), [0, 40, 80, 99, 139], 'uneven instants, as a screencast gives them');
  let both: boolean[] = [];
  const r = await optimizeVideo(FFMPEG, webm, { crf: 26, renamed: (to) => { both = [existsSync(webm), existsSync(to)]; } });
  assert.equal(r.kept, undefined);
  assert.equal(r.file, join(d, 'video.mp4'));
  assert.deepEqual(both, [true, true], 'what names the video is told while both files are there');
  assert.ok(!existsSync(webm), 'then the recorded one goes');
  assert.ok(r.after < r.before && r.after === statSync(r.file).size, `${r.before} → ${r.after}`);
  const now = (await instants(FFMPEG, r.file, true))!;
  assert.deepEqual(now.ms, was.ms, 'the same frames at the same instants, to the ms');
  assert.ok(now.ours);
  // made as an MP4 is by default (constant rate), frames move: what the check catches
  execFileSync(FFMPEG, ['-loglevel', 'error', '-y', '-i', r.file, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(d, 'cfr.mp4')]);
  assert.equal(sameInstants(was.ms, (await instants(FFMPEG, join(d, 'cfr.mp4')))!.ms), false);
  // one of Laru's is never encoded again: each pass would lose a little
  assert.deepEqual(await optimizeVideo(FFMPEG, r.file), { file: r.file, before: r.after, after: r.after, kept: 'ours' });
  assert.deepEqual(leftovers(d), []);
});

test('a run encodes its videos before it keeps its evidence: its events name each .mp4, so every name is written once', async () => {
  const d = dir(), out = join(d, 'out'), home = join(out, 'results', 'a');
  mkdirSync(home, { recursive: true });
  recorded(join(home, 'video.webm'));
  copyFileSync(join(home, 'video.webm'), join(home, 'video-1.webm'));
  // out/ is the runner's: a link it left where the encode writes its .part is not written through
  writeFileSync(join(d, 'precious.txt'), 'not the run\'s');
  symlinkSync('../../../precious.txt', join(home, `video.mp4.${process.pid}.part.mp4`));
  const ev = [{ e: 'test-end', t: 0, test: 'historia', status: 'passed', durationMs: 0, video: '/ks/out/results/a/video.webm', screens: [{ name: 'luis', video: '/ks/out/results/a/video-1.webm' }, { name: 'ana', video: '/ks/out/results/a/nada.webm' }] }] as RunnerEvent[];
  await encodeRecorded(out, ev);
  const end = ev[0] as Extract<RunnerEvent, { e: 'test-end' }>;
  assert.deepEqual([end.video, end.screens?.map((s) => s.video)], ['/ks/out/results/a/video.mp4', ['/ks/out/results/a/video-1.mp4', '/ks/out/results/a/nada.webm']], 'one the runner did not leave names what it named');
  assert.deepEqual(readdirSync(home).sort(), ['video-1.mp4', 'video.mp4']);
  assert.equal(readFileSync(join(d, 'precious.txt'), 'utf8'), 'not the run\'s');
  assert.ok(lstatSync(join(home, 'video.mp4')).isFile(), 'the video is the encoded file, not the link');
});

test('the recorded video stays as it was when it cannot be kept smaller: no ffmpeg, not a video, an encode that fails or would weigh more', async () => {
  const d = dir(), webm = join(d, 'video.webm');
  recorded(webm);
  const bytes = readFileSync(webm);
  const stays = async (o: Parameters<typeof optimizeVideo>[2], why: string, bin = FFMPEG) => {
    const r = await optimizeVideo(bin, webm, o);
    assert.deepEqual(r, { file: webm, before: bytes.length, after: bytes.length, kept: why });
    assert.deepEqual(readFileSync(webm), bytes, `${why}: byte for byte`);
    assert.deepEqual(readdirSync(d), ['video.webm'], `${why}: no .mp4 and no .part left`);
  };
  await stays({}, 'unreadable', join(d, 'no-ffmpeg'));
  await stays({ crf: -5 }, 'failed'); // ffmpeg refuses it
  await stays({ crf: 0 }, 'bigger');
  await stays({ dryRun: true }, 'dry-run');
  writeFileSync(join(d, 'junk.webm'), Buffer.alloc(5000, 3));
  assert.equal((await optimizeVideo(FFMPEG, join(d, 'junk.webm'))).kept, 'unreadable');
  assert.equal((await optimizeVideo(FFMPEG, join(d, 'gone.webm'))).kept, 'unreadable');
  assert.deepEqual(leftovers(d), []);
});

test('a new name is written where the flow names it, whole names only, and never through a link', () => {
  const d = dir(), flow = join(d, 'runs', '1', 'flows', 'f'), ev = join(d, 'evidence', 'f');
  mkdirSync(flow, { recursive: true });
  mkdirSync(join(ev, 'flows', 'f'), { recursive: true });
  writeFileSync(join(flow, 'trace.json'), JSON.stringify({ video: 'video.webm', screens: [{ name: 'luis', video: 'video-luis.webm' }], note: 'video.webm' }));
  writeFileSync(join(flow, 'variants.json'), JSON.stringify([{ video: 'v2-video.webm' }]));
  writeFileSync(join(d, 'runs', '1', 'run.json'), JSON.stringify({ results: { f: { video: 'flows/f/video.webm' }, g: { video: 'flows/g/video.webm' } } }, null, 2));
  renamedInFlow(flow, 'video.webm', 'video.mp4');
  assert.deepEqual(JSON.parse(readFileSync(join(flow, 'trace.json'), 'utf8')), { video: 'video.mp4', screens: [{ name: 'luis', video: 'video-luis.webm' }], note: 'video.mp4' });
  assert.deepEqual(JSON.parse(readFileSync(join(flow, 'variants.json'), 'utf8')), [{ video: 'v2-video.webm' }], 'another variant\'s video is another name');
  assert.equal(readFileSync(join(d, 'runs', '1', 'run.json'), 'utf8'), JSON.stringify({ results: { f: { video: 'flows/f/video.mp4' }, g: { video: 'flows/g/video.webm' } } }, null, 2), 'only this flow\'s, the rest as it was');
  // a shared evidence: its result is in evidence.json, and a trace.json that is a link (git can carry one) is not written
  writeFileSync(join(ev, 'evidence.json'), `${JSON.stringify({ run: { results: { f: { video: 'flows/f/video.webm' } } } }, null, 2)}\n`);
  writeFileSync(join(d, 'elsewhere.json'), '"video.webm"');
  symlinkSync(join(d, 'elsewhere.json'), join(ev, 'flows', 'f', 'trace.json'));
  renamedInFlow(join(ev, 'flows', 'f'), 'video.webm', 'video.mp4');
  assert.match(readFileSync(join(ev, 'evidence.json'), 'utf8'), /"flows\/f\/video\.mp4"\n/);
  assert.equal(readFileSync(join(d, 'elsewhere.json'), 'utf8'), '"video.webm"');
});

test('a video put again at its path while it is encoded keeps the new one: its own encode follows, the first is thrown away', async () => {
  const d = dir(), webm = join(d, 'video-luis.webm'), b = join(d, 'b.webm');
  recorded(webm);
  execFileSync(FFMPEG, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=10:d=6', '-pix_fmt', 'yuv420p', '-c:v', 'libvpx-vp9', '-b:v', '400k', '-deadline', 'realtime', '-cpu-used', '8', b]);
  const first = optimizeVideo(FFMPEG, webm, { crf: 26 });
  await new Promise((r) => setTimeout(r, 50));
  renameSync(b, webm); // as the upload route puts a screen's video again
  const second = optimizeVideo(FFMPEG, webm, { crf: 26 });
  assert.notEqual(first, second, 'another file at the same path is not the same encode');
  assert.equal((await first).kept, 'changed');
  const r = await second;
  assert.equal(r.kept, undefined);
  assert.equal((await instants(FFMPEG, r.file))!.ms.length, 60, 'the mp4 holds what was put last');
  assert.deepEqual(readdirSync(d), ['video-luis.mp4']);
});

test('a .part an encode left when its process was killed is swept; one of a process still going is not; an exit or a SIGTERM takes its ffmpeg and .part with it', async () => {
  const d = dir(), webm = join(d, 'video.webm');
  recorded(webm);
  const gone = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
  writeFileSync(join(d, `video.mp4.${gone}.part.mp4`), 'killed mid-encode');
  writeFileSync(join(d, `other.mp4.${process.pid}.part.mp4`), 'still being written');
  assert.equal((await optimizeVideo(FFMPEG, webm, { dryRun: true })).kept, 'dry-run');
  assert.deepEqual(readdirSync(d).sort(), [`other.mp4.${process.pid}.part.mp4`, 'video.webm']);
  // a process sent SIGTERM mid-encode (cancelRun's to a run's `laru test`): an exit, as `laru serve --stop` or a Ctrl-C of `laru videos optimize` is
  const script = `import { readdirSync } from 'node:fs';
import { optimizeVideo } from ${JSON.stringify(new URL('../src/encode.ts', import.meta.url).pathname)};
void optimizeVideo(${JSON.stringify(FFMPEG)}, ${JSON.stringify(webm)}, { crf: 26 });
setInterval(() => { if (readdirSync(${JSON.stringify(d)}).some((n) => n.startsWith('video.mp4.'))) process.kill(process.pid, 'SIGTERM'); }, 5);`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: process.env, timeout: 60_000 });
  assert.equal(child.status, 143, child.stderr);
  await new Promise((r) => setTimeout(r, 500)); // an ffmpeg left running would write its .part again by now
  assert.deepEqual(readdirSync(d).sort(), [`other.mp4.${process.pid}.part.mp4`, 'video.webm']);
});

test('another process never holds an encode back, only the instant a video is put in place: one encoded while it holds the lock waits for it, the recorded file still there', async () => {
  const d = dir(), webm = join(d, 'video.webm'), lock = join(process.env.LARU_HOME!, 'locks', 'encode.lock');
  recorded(webm);
  mkdirSync(join(process.env.LARU_HOME!, 'locks'), { recursive: true });
  writeFileSync(lock, JSON.stringify({ pid: process.pid, what: 'another process putting its video in place' })); // a holder that is alive
  let renamed = false;
  const going = optimizeVideo(FFMPEG, webm, { crf: 26, renamed: () => { renamed = true; } });
  await new Promise((r) => setImmediate(r)); // its encode has begun
  await encodeSlot(async () => undefined); // this process's next one goes once it is encoded: the lock held back neither
  await new Promise((r) => setImmediate(r)); // and it went on to put its video in place
  assert.deepEqual([renamed, readdirSync(d).filter((n) => !n.includes('.part'))], [false, ['video.webm']], 'it waits to put the new one in place');
  writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 1, what: 'gone' })); // its holder is gone: taken over
  assert.equal((await going).kept, undefined);
  assert.deepEqual([renamed, readdirSync(d)], [true, ['video.mp4']]);
  assert.ok(!existsSync(lock), 'and released');
});

test('`laru videos optimize` never follows a link on its way: a flows/ folder of evidence/ that leads elsewhere is not touched', async () => {
  const d = dir(), root = join(d, 'ws'), elsewhere = join(d, 'elsewhere');
  mkdirSync(join(elsewhere, 'f'), { recursive: true });
  mkdirSync(join(root, 'evidence', 'f'), { recursive: true });
  recorded(join(elsewhere, 'f', 'video.webm'));
  writeFileSync(join(elsewhere, 'f', 'trace.json'), JSON.stringify({ video: 'video.webm' }));
  symlinkSync(elsewhere, join(root, 'evidence', 'f', 'flows'));
  assert.deepEqual(await optimizeVideos({ root, app: 'x' } as never), []);
  assert.deepEqual(readdirSync(join(elsewhere, 'f')).sort(), ['trace.json', 'video.webm']);
  // the same folder, plain: encoded
  copyFileSync(join(elsewhere, 'f', 'video.webm'), join(d, 'v.webm'));
  const plain = join(root, 'evidence', 'g', 'flows', 'g');
  mkdirSync(plain, { recursive: true });
  renameSync(join(d, 'v.webm'), join(plain, 'video.webm'));
  assert.deepEqual((await optimizeVideos({ root, app: 'x' } as never)).map((v) => v.file.slice(-'evidence/g/flows/g/video.mp4'.length)), ['evidence/g/flows/g/video.mp4']);
});
