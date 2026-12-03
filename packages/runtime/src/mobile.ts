/**
 * Flows on a phone. A flow whose flow.md names a `device` (ios, android, or the name of a simulator or emulator of this
 * machine) plays `<slug>.maestro.yaml` with Maestro on an iOS simulator or an Android emulator, booting it when it is off
 * and installing its `app` when it names one, and records the device's screen. It writes the events the browser runner
 * writes (a play's begin, each labelled step's begin and end with its state and error, its end with its video), so its
 * trace, steps, screenshots (drawn from the video at each step's end, Maestro's own when one failed), variants, evidence
 * and results are a flow's. The phone reaches the env through its entrance, as a person's browser does: the tap sees
 * what it sent.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type { Workspace } from '@laru/core';
import type { RunnerEvent, StepStatus } from '@laru/trace';
import { appendRunnerFile, linuxPath } from './runner-file.ts';

export type Platform = 'ios' | 'android';
export interface Device { platform: Platform; id: string; name: string }

const WINDOWS = process.platform === 'win32', EXE = WINDOWS ? '.exe' : '';
/** The Android SDK of this machine: ANDROID_HOME, else where Android Studio (on Windows, in %LOCALAPPDATA%) or Homebrew put one with its adb. */
const SDK = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'), '/opt/homebrew/share/android-commandlinetools', join(homedir(), 'Library/Android/sdk'), join(homedir(), 'Android/Sdk')]
  .find((d): d is string => Boolean(d && existsSync(join(d, 'platform-tools', `adb${EXE}`))));
const ADB = SDK ? join(SDK, 'platform-tools', `adb${EXE}`) : 'adb';
const EMULATOR = SDK && existsSync(join(SDK, 'emulator', `emulator${EXE}`)) ? join(SDK, 'emulator', `emulator${EXE}`) : 'emulator';

/** Maestro: on the PATH (on Windows by the extensions PATHEXT lists: it is a maestro.bat there), else where its installer leaves it. */
function maestroBin(): string {
  const exts = WINDOWS ? (process.env.PATHEXT ?? '.EXE;.BAT;.CMD').split(';').filter(Boolean).map((x) => x.toLowerCase()) : [''];
  const dirs = [...(process.env.PATH ?? '').split(delimiter).map((d) => d.replace(/^"(.*)"$/, '$1')), join(homedir(), '.maestro', 'bin')].filter(Boolean);
  return dirs.flatMap((d) => exts.map((x) => join(d, `maestro${x}`))).find((f) => existsSync(f) && statSync(f).isFile()) ?? 'maestro';
}
const INSTALL_MAESTRO = process.platform === 'darwin' ? 'brew install mobile-dev-inc/tap/maestro'
  : WINDOWS ? 'unzip maestro.zip from https://github.com/mobile-dev-inc/maestro/releases and put its bin folder on the PATH' : 'curl -Ls "https://get.maestro.mobile.dev" | bash';

/**
 * How Node starts `exe` with `args`: as it is, or through cmd.exe when it is a .bat or .cmd (Maestro on Windows), which
 * Node does not start itself. cmd reads the line, and the batch file reads its arguments (%*) a second time: each one is
 * quoted as Windows splits a line into arguments, then every character cmd reads is escaped (^) twice. The escaping is
 * cross-spawn's (https://qntm.org/cmd): a password with " & % ! reaches Maestro as it is.
 */
export function launch(exe: string, args: string[]): { file: string; args: string[]; verbatim: boolean } {
  if (!/\.(bat|cmd)$/i.test(exe)) return { file: exe, args, verbatim: false };
  const meta = /([()\][%!^"`<>&|;, *?])/g;
  const quoted = (a: string) => `"${a.replace(/(?=(\\+?)?)\1"/g, '$1$1\\"').replace(/(?=(\\+?)?)\1$/, '$1$1')}"`;
  return { file: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${[exe.replace(meta, '^$1'), ...args.map((a) => quoted(a).replace(meta, '^^^$1'))].join(' ')}"`], verbatim: true };
}

const sh = (cmd: string, args: string[], timeout = 60_000) => new Promise<string>((ok, fail) =>
  execFile(cmd, args, { timeout, maxBuffer: 16 * 2 ** 20 }, (e, out, err) => (e ? fail(new Error(`${cmd} ${args.join(' ')}: ${(String(err).trim() || e.message).split('\n').slice(-3).join(' ')}`)) : ok(String(out)))));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Simulator { udid: string; name: string; state: string }
async function simulators(): Promise<Simulator[]> {
  const j = JSON.parse(await sh('xcrun', ['simctl', 'list', 'devices', 'available', '--json'])) as { devices: Record<string, Simulator[]> };
  return Object.entries(j.devices).filter(([rt]) => /iOS/i.test(rt)).flatMap(([, ds]) => ds);
}
/** The emulators adb sees running, by serial. */
const running = async () => (await sh(ADB, ['devices'])).split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter(([id, st]) => id?.startsWith('emulator-') && st === 'device').map(([id]) => id);
const avdOf = async (serial: string) => (await sh(ADB, ['-s', serial, 'emu', 'avd', 'name']).catch(() => '')).split('\n')[0].trim();
const booted = async (serial: string) => (await sh(ADB, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed']).catch(() => '')).trim() === '1';

/**
 * The device a flow names, ready: `ios` is the booted simulator (else an iPhone, booted), `android` a running emulator
 * (else the first AVD, started without a window); any other word is a simulator's or AVD's name. Throws, in words,
 * saying which exist when none is that.
 */
export async function deviceFor(want: string, log: (l: string) => void = () => undefined): Promise<Device> {
  const w = want.trim().toLowerCase();
  if (w !== 'android') {
    const sims = await simulators().catch(() => [] as Simulator[]);
    const pick = w === 'ios' ? sims.find((s) => s.state === 'Booted') ?? sims.find((s) => /iphone/i.test(s.name)) : sims.find((s) => s.name.toLowerCase() === w || s.udid.toLowerCase() === w);
    if (pick) {
      if (pick.state !== 'Booted') { log(`laru: booting the iOS simulator ${pick.name}\n`); await sh('xcrun', ['simctl', 'boot', pick.udid]).catch((e: Error) => { if (!/Booted/.test(e.message)) throw e; }); }
      await sh('xcrun', ['simctl', 'bootstatus', pick.udid, '-b'], 300_000);
      return { platform: 'ios', id: pick.udid, name: pick.name };
    }
    if (w === 'ios') throw new Error('no iOS simulator on this machine: add one in Xcode › Settings › Components');
  }
  const avds = (await sh(EMULATOR, ['-list-avds']).catch(() => '')).split('\n').map((l) => l.trim()).filter((l) => l && !/^INFO|^WARNING/.test(l));
  const serials = await running().catch(() => [] as string[]);
  for (const id of serials) { const avd = await avdOf(id); if (w === 'android' || avd.toLowerCase() === w) return { platform: 'android', id, name: avd || id }; }
  const avd = w === 'android' ? avds[0] : avds.find((a) => a.toLowerCase() === w);
  if (!avd) {
    const sims = (await simulators().catch(() => [] as Simulator[])).map((s) => s.name);
    throw new Error(`no device «${want}» on this machine; simulators: ${[...new Set(sims)].join(', ') || 'none'}; Android emulators: ${avds.join(', ') || 'none (install the Android SDK and create one with avdmanager)'}`);
  }
  log(`laru: starting the Android emulator ${avd}\n`);
  spawn(EMULATOR, ['-avd', avd, '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot-save'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  for (const t0 = Date.now(); Date.now() - t0 < 300_000; await sleep(2000)) {
    for (const id of await running().catch(() => [] as string[])) if (!serials.includes(id) && (await avdOf(id)) === avd && (await booted(id))) return { platform: 'android', id, name: avd };
  }
  throw new Error(`the Android emulator ${avd} did not finish booting in 5 minutes`);
}

/** Installs a native app on the device: a .app on a simulator, an .apk on an emulator. */
export async function install(d: Device, app: string): Promise<void> {
  if (d.platform === 'ios') await sh('xcrun', ['simctl', 'install', d.id, app], 300_000);
  else await sh(ADB, ['-s', d.id, 'install', '-r', app], 300_000);
}

/** An Android emulator reaches the env's entrance on this machine through adb: its own `localhost:<port>` is this one's. */
export async function reachHost(d: Device, url: string): Promise<void> {
  if (d.platform !== 'android') return; // a simulator shares this machine's network and resolver
  const port = new URL(url).port || '80';
  await sh(ADB, ['-s', d.id, 'reverse', `tcp:${port}`, `tcp:${port}`]);
}

/**
 * Records the device's screen into `file` (.mp4 on iOS, .webm on Android) until the returned stop is called; `t0` is
 * when it began, the instant the video's first frame stands for.
 */
export async function record(d: Device, file: string): Promise<{ t0: number; stop: () => Promise<void> }> {
  mkdirSync(dirname(file), { recursive: true });
  if (d.platform === 'ios') {
    const p: ChildProcess = spawn('xcrun', ['simctl', 'io', d.id, 'recordVideo', '--codec=h264', '--force', file], { stdio: ['ignore', 'ignore', 'pipe'] });
    // it says when it records: its first line on stderr
    const t0 = await new Promise<number>((ok) => { const at = setTimeout(() => ok(Date.now()), 3000); p.stderr?.once('data', () => { clearTimeout(at); ok(Date.now()); }); });
    return { t0, stop: () => new Promise<void>((ok) => { p.once('close', () => ok()); p.kill('SIGINT'); setTimeout(ok, 15_000); }) };
  }
  // the emulator records its whole display at 24 fps and about 6 Mbps whatever --bit-rate says (219 MB in a session of
  // 5 minutes): at half its size and 10 fps it reads the same, at a tenth (0.6 Mbps while scrolling); up to 4 hours
  const [w, h] = (await sh(ADB, ['-s', d.id, 'shell', 'wm', 'size']).catch(() => '')).match(/(\d+)x(\d+)/)?.slice(1).map(Number) ?? [1080, 2400];
  const half = (n: number) => Math.round(n / 4) * 2;
  await sh(ADB, ['-s', d.id, 'emu', 'screenrecord', 'start', '--size', `${half(w)}x${half(h)}`, '--fps', '10', '--bit-rate', '1000000', '--time-limit', '14400', file]);
  const t0 = Date.now();
  return { t0, stop: async () => { await sh(ADB, ['-s', d.id, 'emu', 'screenrecord', 'stop']).catch(() => undefined); for (let i = 0; i < 20 && !existsSync(file); i++) await sleep(250); await sleep(500); } };
}

/** One command of Maestro's debug output (`commands.json`), as far as Laru reads it. */
export interface MaestroCommand {
  command?: Record<string, { label?: string } | undefined>;
  metadata?: { status?: string; timestamp?: number; duration?: number; depth?: number; error?: { message?: string }; artifacts?: Array<{ type?: string; path?: string }> };
}
export interface PhoneStep { title: string; t0: number; t1: number; status: StepStatus; error?: string; screenshot?: string }
const INTERNAL = /^(defineVariables|applyConfiguration)Command$/;
/**
 * The steps of a Maestro play from its debug output: each top-level command with a label is one, its state, when it
 * began and ended, its error and Maestro's screenshot when it failed; a command with no label belongs to the step
 * before it (it widens it, and fails it when it fails). Commands before the first label are no step.
 */
export function phoneSteps(cmds: MaestroCommand[]): PhoneStep[] {
  const out: PhoneStep[] = [];
  for (const c of cmds) {
    const md = c.metadata ?? {}, [kind, body] = Object.entries(c.command ?? {})[0] ?? [];
    if ((md.depth ?? 0) !== 0 || !kind || INTERNAL.test(kind) || md.timestamp === undefined) continue;
    const t0 = md.timestamp, t1 = t0 + (md.duration ?? 0), failed = md.status === 'FAILED';
    const status: StepStatus = failed ? 'failed' : md.status === 'SKIPPED' ? 'skipped' : 'passed';
    const shot = failed ? md.artifacts?.find((a) => a.type === 'SCREENSHOT')?.path : undefined;
    const error = failed ? md.error?.message ?? 'failed' : undefined;
    if (body?.label) { out.push({ title: body.label, t0, t1, status, ...(error ? { error } : {}), ...(shot ? { screenshot: shot } : {}) }); continue; }
    const last = out.at(-1);
    if (!last) continue;
    last.t1 = Math.max(last.t1, t1);
    if (failed && last.status !== 'failed') Object.assign(last, { status, error, ...(shot ? { screenshot: shot } : {}) });
  }
  return out;
}

/** The keyframes of `video` in its first `upTo` seconds, in seconds from its start: ffmpeg decodes only those. */
const keyframes = (ffmpeg: string, video: string, upTo: number) => new Promise<number[]>((ok) =>
  execFile(ffmpeg, ['-hide_banner', '-nostats', '-skip_frame', 'nokey', '-t', String(upTo), '-i', video, '-map', '0:v:0', '-vf', 'showinfo', '-f', 'null', '-'], { timeout: 120_000, maxBuffer: 64 * 2 ** 20 },
    (_e, _out, err) => { const all = [...String(err).matchAll(/pts_time:\s*(-?[\d.]+)/g)].map((m) => Number(m[1])); ok(all.map((t) => t - (all[0] ?? 0))); }));

/**
 * A phone's video from just before its play began: Maestro readies its driver on the phone first (18 s on this Mac's
 * emulator, a minute on a slower machine), which the video recorded as a still screen. Cut at the last keyframe a second
 * before `at` (the first command, on this machine's clock), copying the stream: the emulator's recording is all
 * keyframes, a simulator's is cut at the one before, so the first frame is still exactly the instant answered. Under 2 s
 * of wait, or when ffmpeg cannot, the video stays whole and its start is `t0`.
 */
export async function trimToPlay(ffmpeg: string, video: string, t0: number, at: number): Promise<number> {
  const wait = (at - 1000 - t0) / 1000;
  if (wait < 2) return t0;
  const cut = (await keyframes(ffmpeg, video, wait + 1)).filter((k) => k <= wait).at(-1);
  if (!cut || cut < 1) return t0;
  const out = video.replace(/(\.\w+)$/, '.cut$1');
  try {
    await sh(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', cut.toFixed(3), '-i', video, '-map', '0', '-c', 'copy', out], 300_000);
    renameSync(out, video);
    return t0 + Math.round(cut * 1000);
  } catch { rmSync(out, { force: true }); return t0; }
}

/** A frame of `video` at `ms` from its start, as a PNG: what the device showed as a step ended. */
const frame = (ffmpeg: string, video: string, ms: number, png: string) =>
  sh(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', (Math.max(0, ms) / 1000).toFixed(3), '-i', video, '-frames:v', '1', png], 60_000).catch(() => undefined);

export interface PhonePlay {
  /** the test's id, unique in the run, and its title (the flow's, with its variant's name) */
  test: string; title: string; variant?: string;
  /** the flow's Maestro file, absolute, and the path its events name it by (ending in /<slug>.maestro.yaml) */
  yaml: string; file: string;
  vars: Record<string, string>;
  timeoutMs?: number;
}

/**
 * Plays one flow's Maestro file on a device, once per play (its story, or each of its variants), and writes each play's
 * events to `out/<events>`, its video and screenshots under `out/<results>/<test>/` (named as the browser runner names
 * them: the evidence finds them alike). The exit code: 0 when every play passed.
 */
export async function playOnPhone(o: { device: Device; out: string; events: string; results: string; plays: PhonePlay[]; ffmpeg: string; log: (l: string) => void; maestro?: string }): Promise<number> {
  let exit = 0;
  const emit = (e: RunnerEvent) => appendRunnerFile(o.out, o.events, `${JSON.stringify(e)}\n`);
  for (const play of o.plays) {
    const home = join(o.out, o.results, play.test.replace(/[^\w.-]+/g, '-')), dbg = join(home, 'maestro');
    mkdirSync(dbg, { recursive: true });
    const video = join(home, `video.${o.device.platform === 'ios' ? 'mp4' : 'webm'}`), rel = (f: string) => `/ks/out/${linuxPath(f.slice(o.out.length + 1))}`;
    const t0 = Date.now();
    // the runner's events name a spec and a video as Linux does; a run finds a flow's tests by that name
    emit({ e: 'test-begin', t: t0, test: play.test, title: play.title, file: linuxPath(play.file), story: true, device: o.device.name, ...(play.variant ? { variant: play.variant } : {}) });
    const rec = await record(o.device, video).catch((e: Error) => { o.log(`laru: the device's screen could not be recorded: ${e.message}\n`); return undefined; });
    const args = ['--device', o.device.id, 'test', play.yaml, '--format', 'junit', '--output', join(home, 'junit.xml'), '--debug-output', dbg, '--flatten-debug-output', ...Object.entries(play.vars).flatMap(([k, v]) => ['-e', `${k}=${v}`])];
    o.log(`$ maestro ${args.filter((a, i, all) => all[i - 1] !== '-e').join(' ')}\n`);
    const code = await new Promise<number>((done) => {
      const run = launch(o.maestro ?? maestroBin(), args);
      const p = spawn(run.file, run.args, { cwd: dirname(play.yaml), env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: '1', MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true', ...(SDK ? { ANDROID_HOME: SDK } : {}) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, windowsVerbatimArguments: run.verbatim });
      // on Windows Maestro's Java runs under cmd.exe: the whole tree goes
      const stop = () => (WINDOWS && p.pid ? execFile('taskkill', ['/pid', String(p.pid), '/T', '/F'], () => undefined) : p.kill('SIGTERM'));
      const slow = play.timeoutMs ? setTimeout(() => { o.log(`laru: ${play.title} passed its ${play.timeoutMs! / 1000} s: stopped\n`); stop(); }, play.timeoutMs) : undefined;
      const line = (c: Buffer) => { for (const l of c.toString().split(/\r?\n/)) if (l.trim()) o.log(`${l.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')}\n`); };
      p.stdout.on('data', line);
      p.stderr.on('data', line);
      p.on('error', (e) => { clearTimeout(slow); o.log(`laru: maestro could not start: ${e.message}\n`); done(127); });
      p.on('close', (c) => { clearTimeout(slow); done(c ?? 1); });
    });
    await rec?.stop();
    // the flattened debug output keeps the play's commands in one file, wherever Maestro named its folder
    const found = [join(dbg, 'commands.json'), ...readdirSync(dbg, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(dbg, d.name, 'commands.json'))].find(existsSync);
    let cmds: MaestroCommand[] = [];
    try { cmds = found ? JSON.parse(readFileSync(found, 'utf8')) as MaestroCommand[] : []; } catch { /* half written: no steps */ }
    const steps = phoneSteps(cmds);
    // the video begins a second before the play's first command, not while Maestro readied its driver
    const first = Math.min(...cmds.filter((c) => (c.metadata?.depth ?? 0) === 0 && c.metadata?.timestamp !== undefined && !INTERNAL.test(Object.keys(c.command ?? {})[0] ?? '')).map((c) => c.metadata!.timestamp!));
    const v0 = rec && existsSync(video) && Number.isFinite(first) ? await trimToPlay(o.ffmpeg, video, rec.t0, first) : rec?.t0;
    if (v0 !== undefined) emit({ e: 'video-t0', t: v0, test: play.test });
    for (const [i, s] of steps.entries()) {
      emit({ e: 'step-begin', t: s.t0, test: play.test, title: s.title });
      // what the device showed as the step ended, from its video; Maestro's own screenshot when it failed
      const png = join(home, `s${i + 1}.png`);
      if (s.screenshot && found && existsSync(join(dirname(found), s.screenshot))) copyFileSync(join(dirname(found), s.screenshot), png);
      else if (v0 !== undefined && existsSync(video)) await frame(o.ffmpeg, video, s.t1 - v0, png);
      emit({ e: 'step-end', t: s.t1, test: play.test, title: s.title, t0: s.t0, status: s.status, ...(s.error ? { error: s.error } : {}) });
    }
    const failed = steps.find((s) => s.status === 'failed');
    const status = code === 0 && !failed ? 'passed' : 'failed';
    const error = failed?.error ?? (code === 0 ? undefined : code === 127 ? `maestro is not installed: ${INSTALL_MAESTRO}` : `maestro exited with ${code}`);
    emit({ e: 'test-end', t: Date.now(), test: play.test, status, ...(error ? { error } : {}), ...(rec && existsSync(video) ? { video: rel(video) } : {}), durationMs: Date.now() - t0 });
    if (status !== 'passed') exit = 1;
  }
  return exit;
}

/** The phones of this machine a flow or a session can use: its iPhone simulators and its Android emulators (AVDs), and which are on. */
export async function phonesOf(): Promise<Array<{ platform: Platform; name: string; on: boolean }>> {
  const sims = (await simulators().catch(() => [] as Simulator[])).filter((s) => /iphone/i.test(s.name));
  const ios = new Map<string, boolean>();
  for (const s of sims) ios.set(s.name, (ios.get(s.name) ?? false) || s.state === 'Booted');
  const avds = (await sh(EMULATOR, ['-list-avds']).catch(() => '')).split('\n').map((l) => l.trim()).filter((l) => l && !/^INFO|^WARNING/.test(l));
  const on = await Promise.all((await running().catch(() => [] as string[])).map(avdOf));
  return [...[...ios].map(([name, booted]) => ({ platform: 'ios' as const, name, on: booted })), ...avds.map((name) => ({ platform: 'android' as const, name, on: on.includes(name) }))];
}

/**
 * Opens a web address in the device's browser: Safari on a simulator, the default browser (Chrome) on an emulator, in
 * the tab Laru opened before (Chrome keeps one per app that asks: without it, each address was a tab more).
 */
export async function openOnPhone(d: Device, url: string): Promise<void> {
  if (d.platform === 'ios') await sh('xcrun', ['simctl', 'openurl', d.id, url]);
  else await sh(ADB, ['-s', d.id, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', adbArg(url), '--es', 'com.android.browser.application_id', 'dev.laru']);
}

/** A command's standard output as bytes, with `input` on its standard input. */
const bytes = (cmd: string, args: string[], input?: Buffer) => new Promise<Buffer>((ok, fail) => {
  const p = spawn(cmd, args, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'ignore'] });
  const out: Buffer[] = [];
  p.stdout!.on('data', (c: Buffer) => out.push(c));
  p.on('error', fail);
  p.on('close', (c) => (c === 0 ? ok(Buffer.concat(out)) : fail(new Error(`${cmd} exited with ${c}`))));
  if (input) p.stdin?.end(input);
});

/** How tall the live picture of a phone is, in its own pixels. */
const FRAME = 900;

/**
 * The device's screen for the live picture: each call answers what it shows now, a JPEG `FRAME` pixels tall, and how
 * many of the device's pixels one of its pixels is (a tap on the picture lands there on the device); nothing when the
 * screen has not changed since the call before.
 */
export function phoneScreen(d: Device, ffmpeg: string): () => Promise<{ jpeg: Buffer; scale: number } | undefined> {
  let before: Buffer | undefined;
  // simctl writes a screenshot to a file only (given `-`, it makes one by that name)
  const shot = join(tmpdir(), `laru-screen-${d.id}.png`);
  return async () => {
    const png = d.platform === 'ios'
      ? await sh('xcrun', ['simctl', 'io', d.id, 'screenshot', '--type=png', shot]).then(() => readFileSync(shot))
      : await bytes(ADB, ['-s', d.id, 'exec-out', 'screencap', '-p']);
    if (before?.equals(png)) return undefined;
    before = png;
    const tall = png.length > 24 && png.readUInt32BE(12) === 0x49484452 ? png.readUInt32BE(20) : FRAME; // IHDR: width, then height
    const jpeg = await bytes(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'png_pipe', '-i', '-', '-vf', `scale=-2:${FRAME}`, '-q:v', '5', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-'], png);
    return { jpeg, scale: tall / FRAME };
  };
}

/** What the live picture sends: the person's mouse, keys and pasted text, and the browser's buttons. */
export type PhoneInput = { t: 'move' | 'down' | 'up'; x: number; y: number } | { t: 'wheel'; x: number; y: number; dx: number; dy: number } | { t: 'key'; key: string; down: boolean } | { t: 'text'; text: string } | { t: 'nav'; to: string; url?: string };
const KEYCODE: Record<string, number> = { Enter: 66, Backspace: 67, Tab: 61, Escape: 111, ArrowLeft: 21, ArrowRight: 22, ArrowUp: 19, ArrowDown: 20, Delete: 112 };
/**
 * One word for the device's shell: `adb shell` joins its arguments into a line the emulator's shell runs, so an address
 * with & ; $( … ) unquoted would run on it.
 */
export const adbArg = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** `adb shell input text` takes no space (it is %s) and no shell character unescaped; and ASCII only (an ñ fails it whole). */
export const adbText = (s: string) => s.replace(/([\\'"`$&|;<>()*?!#~{}[\]])/g, '\\$1').replace(/ /g, '%s');

/** Calls of Chrome's DevTools on one of its pages, answered in order (Node's own WebSocket). */
type Reply = { result?: { value?: unknown } };
const devtools = (url: string, calls: Array<{ method: string; params?: object }>) => new Promise<Reply[]>((ok, fail) => {
  const ws = new WebSocket(url), out: Reply[] = [];
  const t = setTimeout(() => { ws.close(); fail(new Error('Chrome\'s DevTools did not answer')); }, 3000);
  ws.onopen = () => calls.forEach((c, i) => ws.send(JSON.stringify({ id: i + 1, ...c })));
  ws.onmessage = (m) => { const r = JSON.parse(String(m.data)) as { id?: number; result?: Reply }; if (!r.id) return; out[r.id - 1] = r.result ?? {}; if (out.filter(Boolean).length === calls.length) { clearTimeout(t); ws.close(); ok(out); } };
  ws.onerror = () => { clearTimeout(t); fail(new Error('Chrome\'s DevTools refused the connection')); };
});

/**
 * Types into the page Chrome shows when the focus is in it, through its DevTools (adb forwards to them, for this call
 * only): Input.insertText, as a keyboard's own text, any of it at once. False when no page has it (its address bar,
 * another app): adb types there instead.
 */
async function chromeText(d: Device, text: string): Promise<boolean> {
  const port = (await sh(ADB, ['-s', d.id, 'forward', 'tcp:0', 'localabstract:chrome_devtools_remote'])).trim();
  try {
    const pages = ((await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(2000) })).json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>).filter((p) => p.type === 'page' && p.webSocketDebuggerUrl);
    // the first to say it is on screen with the focus: a tab Chrome froze in the background never answers
    const url = await Promise.any(pages.map(async (p) => {
      const url = p.webSocketDebuggerUrl!.replace(/^ws:\/\/[^/]+/, `ws://127.0.0.1:${port}`);
      const [r] = await devtools(url, [{ method: 'Runtime.evaluate', params: { expression: "document.visibilityState === 'visible' && document.hasFocus()", returnByValue: true } }]);
      if (r?.result?.value !== true) throw new Error('not this one');
      return url;
    }));
    await devtools(url, [{ method: 'Input.insertText', params: { text } }]);
    return true;
  } catch { return false; } finally { await sh(ADB, ['-s', d.id, 'forward', '--remove', `tcp:${port}`]).catch(() => undefined); }
}

/**
 * The person's input on an Android emulator, from the live picture (its pixels; `scale()` turns them into the device's):
 * a click is a tap, one held half a second a long press, a drag a swipe, the wheel a scroll, a key or pasted text typed,
 * «Atrás» its back button (`adb shell input`). A simulator takes no input from outside (Xcode gives it none): it is
 * used in its own window, and here it is nothing.
 */
export function phoneInput(d: Device, scale: () => number): (i: PhoneInput) => Promise<void> {
  let down: { x: number; y: number; t: number } | undefined, wheel = 0, rolling: Promise<void> | undefined;
  const at = (v: number) => String(Math.round(v * scale()));
  const input = (...args: string[]) => sh(ADB, ['-s', d.id, 'shell', 'input', ...args]).then(() => undefined);
  // into Chrome's page when the focus is in it, accents and ñ too; else adb, which types ASCII only
  const type = async (s: string) => { if (!(await chromeText(d, s))) { const ascii = s.replace(/[^\x20-\x7e]/g, ''); if (ascii) await input('text', adbText(ascii)); } };
  return async (i) => {
    if (d.platform !== 'android') return;
    if (i.t === 'down') down = { x: i.x, y: i.y, t: Date.now() };
    else if (i.t === 'up' && down) {
      const { x, y } = down, ms = Date.now() - down.t;
      down = undefined;
      if (Math.hypot(i.x - x, i.y - y) > 8) await input('swipe', at(x), at(y), at(i.x), at(i.y), String(Math.min(Math.max(ms, 100), 2000)));
      else await (ms < 500 ? input('tap', at(x), at(y)) : input('swipe', at(x), at(y), at(x), at(y), String(Math.min(ms, 3000))));
    } else if (i.t === 'wheel') {
      // a trackpad sends dozens a second: what comes while a swipe plays is scrolled by the next one, all at once
      wheel += i.dy;
      rolling ??= (async () => {
        while (Math.abs(wheel) >= 1) {
          const dy = Math.max(-FRAME / 2, Math.min(FRAME / 2, wheel));
          wheel -= dy;
          await input('swipe', at(i.x), at((FRAME + dy) / 2), at(i.x), at((FRAME - dy) / 2), '300').catch(() => undefined);
        }
      })().finally(() => { rolling = undefined; });
    } else if (i.t === 'key' && i.down) {
      if (KEYCODE[i.key]) await input('keyevent', String(KEYCODE[i.key]));
      else if ([...i.key].length === 1) await type(i.key);
    } else if (i.t === 'text' && i.text) await type(i.text);
    else if (i.t === 'nav' && i.to === 'back') await input('keyevent', '4');
  };
}
