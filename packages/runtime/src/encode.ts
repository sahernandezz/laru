/**
 * How Laru keeps a recorded video: H.264 in MP4, encoded again from what the browser, a phone or a live session recorded
 * (VP9 or VP8 WebM at about 480 kb/s, a phone's high-bitrate MP4), every frame at its own instant: the trace finds a
 * step's moment in the video by its clock, so nothing is trimmed, dropped or retimed. Measured on Playwright's recordings
 * of a UI: 2 minutes of 1280x720 go from 7.5 MB to 1.4 MB at SSIM 0.998, the text as sharp, in 4 s on an M3. The new
 * file stands for the recorded one only when it is smaller, decodes and keeps every frame's instant.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, type Stats } from 'node:fs';
import { setPriority } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { laruHome, withLock } from '@laru/core';
import { readConfig } from './config.ts';

/** what an MP4 of Laru's says of itself: it is never encoded again (each pass would lose a little) */
const MARK = 'laru';
/** H.264 at `crf` for a screen's recording: still most of the time, with text that must stay sharp */
export const x264 = (crf: number) => ['-c:v', 'libx264', '-preset', 'slow', '-tune', 'stillimage', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-metadata', `comment=${MARK}`];

/**
 * One encode at a time in this process, in the order asked: each takes every core already. Another process's (the
 * service, a run, `laru videos optimize`) go meanwhile, each ffmpeg below the tests' priority (runFfmpeg), so none waits
 * for another's: only the instant a video is put in place is the machine's, one at a time (putInPlace).
 */
let encoding = false;
const waiting: Array<() => void> = [];
export async function encodeSlot<T>(f: () => Promise<T>): Promise<T> {
  if (encoding) await new Promise<void>((go) => waiting.push(go));
  else encoding = true;
  try { return await f(); }
  finally { const next = waiting.shift(); if (next) next(); else encoding = false; }
}

/** this process's ffmpegs and the .part files they write: none outlives it when it exits (`laru serve --stop`, a Ctrl-C the command turns into an exit) */
const children = new Set<ChildProcess>(), parts = new Set<string>();
process.on('exit', () => {
  for (const p of children) p.kill('SIGKILL');
  for (const f of parts) rmSync(f, { force: true });
});
/** a SIGTERM (cancelRun's, a plain kill) ends a process without its 'exit' handlers: while an ffmpeg of it runs, it is an exit */
const term = () => process.exit(143);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
const PART = /\.(\d+)\.part\.mp4$/;
/** where `out` is written until it is whole: beside it (a rename is atomic within its folder), under this process's pid; `drop` once done */
export const partOf = (out: string) => { const f = `${out}.${process.pid}.part.mp4`; parts.add(f); return f; };
export const dropPart = (f: string) => { rmSync(f, { force: true }); parts.delete(f); };
/** the .part files in `dir` of a process that is gone (killed mid-encode, before it could remove them) */
export function sweepParts(dir: string): void {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return; }
  for (const n of names) { const pid = Number(PART.exec(n)?.[1]); if (pid && !alive(pid)) rmSync(join(dir, n), { force: true }); }
}

/** ffmpeg (`bin`) with `args`, below the service's priority: its exit code (null: there is no ffmpeg), what it wrote and its errors. */
export function runFfmpeg(bin: string, args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((done) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    if (p.pid) try { setPriority(p.pid, 10); } catch { /* left at the service's own priority */ }
    if (!children.size) process.on('SIGTERM', term);
    children.add(p);
    // 'close' also follows a spawn that failed ('exit' does not)
    p.on('close', () => { children.delete(p); if (!children.size) process.off('SIGTERM', term); });
    let out = '', err = '';
    p.stdout.on('data', (c) => (out += c));
    p.stderr.on('data', (c) => (err += c));
    p.on('error', () => done({ code: null, out, err }));
    p.on('close', (code) => done({ code, out, err }));
  });
}

/**
 * Each frame's instant in ms, in order (its packet's pts, when a player shows it), and whether the file is one of
 * Laru's; nothing when ffmpeg reads no video in it. `decode`: every frame is decoded too, and one that does not ends it.
 */
export async function instants(bin: string, file: string, decode = false): Promise<{ ms: number[]; ours: boolean } | undefined | null> {
  const r = await runFfmpeg(bin, ['-hide_banner', '-nostats', ...(decode ? ['-xerror'] : []), '-i', file, ...(decode ? ['-map', '0:v:0', '-f', 'null', '-'] : []), '-map', '0:v:0', '-c', 'copy', '-f', 'framecrc', '-']);
  const tb = /^#tb 0: (\d+)\/(\d+)$/m.exec(r.out);
  // null: there is no ffmpeg to ask, which says nothing of the video
  if (r.code === null) return null;
  if (r.code !== 0 || !tb) return undefined;
  const ms = r.out.split('\n').filter((l) => l.startsWith('0,')).map((l) => (Number(l.split(',')[2]) * Number(tb[1]) * 1000) / Number(tb[2])).sort((a, b) => a - b);
  return ms.length && ms.every(Number.isFinite) ? { ms, ours: new RegExp(`^\\s*comment\\s*: ${MARK}$`, 'm').test(r.err) } : undefined;
}

/** The same frames at the same instants, to the ms (each container keeps them in a time base of its own). */
export const sameInstants = (a: number[], b: number[]) => a.length === b.length && a.every((t, i) => Math.abs(t - b[i]) <= 1);

export interface KeptVideo {
  /** the video that stands: the new .mp4, or the one recorded */
  file: string;
  before: number;
  after: number;
  /** why it stays as it was: Laru's already, no ffmpeg on this machine, no video ffmpeg reads, ffmpeg failed, not smaller, not
   * the same frames at the same instants, or put again or gone while it was encoded; `dry-run`: it would be encoded */
  kept?: 'ours' | 'no-ffmpeg' | 'unreadable' | 'failed' | 'bigger' | 'retimed' | 'changed' | 'dry-run';
}

/** each video being encoded in this process, by its path and the file it is (its inode) */
const going = new Map<string, { ino?: number; p: Promise<KeptVideo> }>();

/**
 * `file` as Laru keeps it: H.264 beside it (<name>.mp4, through a .part file renamed when whole) when that is smaller,
 * decodes and has every frame at the instant it had; otherwise the file stays as it was. A new name goes to `renamed`
 * while both files are there, so what names the video names the new one before the recorded one goes. A second call for
 * the same file gets the first one's answer; for another file put at the same path (a screen uploaded again), its own
 * encode, after that one. Never throws.
 */
export function optimizeVideo(bin: string, file: string, o: { crf?: number; renamed?: (to: string) => void; dryRun?: boolean } = {}): Promise<KeptVideo> {
  let ino: number | undefined;
  try { ino = statSync(file).ino; } catch { /* encodeOne says so */ }
  const was = going.get(file);
  if (was && was.ino === ino) return was.p;
  const p: Promise<KeptVideo> = (was?.p ?? Promise.resolve()).then(() => encodeOne(bin, file, o)).finally(() => { if (going.get(file)?.p === p) going.delete(file); });
  going.set(file, { ino, p });
  return p;
}

/**
 * `f`, which puts videos in place (renames them and the names that follow), one at a time on the machine (encode.lock,
 * held for that instant only): two processes renaming videos of one folder (an encode, a screen's upload) never lose a name.
 */
export const putInPlace = <T>(f: () => T): Promise<T> => withLock('putting a video in place', async () => f(), undefined, join(laruHome(), 'locks', 'encode.lock'));

/** `file` is still the very file `was` says (not put again, not gone) */
const still = (file: string, was: Stats) => { try { const s = statSync(file); return s.ino === was.ino && s.size === was.size && s.mtimeMs === was.mtimeMs; } catch { return false; } };

async function encodeOne(bin: string, file: string, o: { crf?: number; renamed?: (to: string) => void; dryRun?: boolean }): Promise<KeptVideo> {
  let was: Stats | undefined, after = 0;
  const stays = (kept: KeptVideo['kept']): KeptVideo => ({ file, before: was?.size ?? 0, after: was?.size ?? 0, kept });
  // another process may encode the same video (the service, a `laru videos optimize`): each its own .part
  const out = file.replace(/\.\w+$/, '.mp4'), tmp = partOf(out);
  try {
    const why = await encodeSlot(async (): Promise<KeptVideo['kept']> => {
      sweepParts(dirname(file));
      try { was = statSync(file); } catch { return 'unreadable'; }
      const had = await instants(bin, file);
      // said apart: every video of the machine stays as recorded, five times heavier, until ffmpeg is there
      if (had === null) return 'no-ffmpeg';
      if (!had) return 'unreadable';
      if (had.ours) return 'ours';
      if (o.dryRun) return 'dry-run';
      // The name has this process's pid, so what is there is not ours: a link the runner left in its out/ would have
      // ffmpeg (-y) write through it. Removed, never followed (the runner has stopped by then).
      rmSync(tmp, { force: true });
      // passthrough with the input's own time base: each frame keeps its instant (mp4 would make it constant-rate, 1/25 s)
      const r = await runFfmpeg(bin, ['-v', 'error', '-y', '-i', file, '-map', '0:v:0', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', ...x264(o.crf ?? readConfig().videoCrf), '-fps_mode', 'passthrough', '-enc_time_base', '-1', tmp]);
      if (r.code !== 0) return 'failed';
      after = statSync(tmp).size;
      if (after >= was.size) return 'bigger';
      const now = await instants(bin, tmp, true);
      return now && sameInstants(had.ms, now.ms) ? undefined : 'retimed';
    });
    if (why) return stays(why);
    // Put again meanwhile (its own encode follows) or gone (another process kept it first): what is there stays.
    return await putInPlace(() => {
      if (!still(file, was!)) return stays('changed');
      renameSync(tmp, out);
      if (out !== file) {
        // a name that could not follow leaves both files: each name still finds its own
        try { o.renamed?.(out); } catch { return stays('failed'); }
        rmSync(file, { force: true });
      }
      return { file: out, before: was!.size, after };
    });
  } catch {
    return stays('failed');
  } finally { dropPart(tmp); }
}

/**
 * Every video of the flow folder `dir` (flows/<slug>/ of a run or of a shared evidence) as Laru keeps it, one after the
 * other, each to `each`; a name that changes is rewritten where the flow writes it, and goes to `renamed`. The joint
 * video (video-all.mp4) is made again from its screens when asked, and a screen recorded as video-all.webm (a name
 * screens no longer take) is never encoded into its place.
 */
/** The videos a flow folder keeps, by name: what `optimizeFlow` encodes (never its combined video, nor a part being written). */
export function videosIn(dir: string): string[] {
  try { return readdirSync(dir).filter((n) => /^[\w.-]+\.(webm|mp4)$/.test(n) && !n.startsWith('video-all.') && !n.includes('.part.') && lstatSync(join(dir, n)).isFile()); } catch { return []; /* gone meanwhile (retention) */ }
}

export async function optimizeFlow(bin: string, dir: string, o: { dryRun?: boolean; each?: (v: KeptVideo) => void; renamed?: (from: string, to: string) => void } = {}): Promise<KeptVideo[]> {
  sweepParts(dir);
  const names = videosIn(dir);
  const all: KeptVideo[] = [];
  for (const n of names) {
    const v = await optimizeVideo(bin, join(dir, n), { dryRun: o.dryRun, renamed: (to) => { renamedInFlow(dir, n, basename(to)); o.renamed?.(n, basename(to)); } });
    all.push(v);
    o.each?.(v);
  }
  return all;
}

/**
 * `from` in the flow folder `dir` (flows/<slug>/ of a run or of a shared evidence) is now `to`: its traces (trace.json,
 * variants.json) and its run's result (run.json, or the evidence's evidence.json) name the new one. As text, each name a
 * whole JSON string, so the rest (masked as it was shared) stays byte for byte; a link is never written through.
 */
export function renamedInFlow(dir: string, from: string, to: string): void {
  const rel = `flows/${basename(dir)}/`;
  for (const [f, a, b] of [['trace.json', from, to], ['variants.json', from, to], ['../../run.json', rel + from, rel + to], ['../../evidence.json', rel + from, rel + to]].map(([f, a, b]) => [join(dir, f), a, b])) {
    try { if (!lstatSync(f).isFile()) continue; } catch { continue; }
    const text = readFileSync(f, 'utf8'), next = text.split(JSON.stringify(a)).join(JSON.stringify(b));
    if (next !== text) writeFileSync(f, next);
  }
}
