import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { adbArg, adbText, launch, phoneSteps, trimToPlay, type MaestroCommand } from '../src/mobile.ts';
import { FFMPEG } from '../src/runs.ts';

// Maestro's debug output (commands.json) of a real play on an iOS simulator, its fields as Laru reads them: a launchApp
// with a label, a runFlow with a label and two commands inside it, then an assertion with a label that failed.
const PLAY = [{"command": {"defineVariablesCommand": {}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450754196, "duration": 2, "depth": 0}}, {"command": {"applyConfigurationCommand": {}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450754199, "duration": 0, "depth": 0}}, {"command": {"launchAppCommand": {"label": "Abrir Ajustes"}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450754199, "duration": 1096, "depth": 0}}, {"command": {"runFlowCommand": {"label": "Ver la secci\u00f3n General"}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450755296, "duration": 5750, "depth": 0}}, {"command": {"tapOnElement": {}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450755304, "duration": 5551, "depth": 1}}, {"command": {"assertConditionCommand": {}}, "metadata": {"status": "COMPLETED", "timestamp": 1795450760855, "duration": 191, "depth": 1}}, {"command": {"assertConditionCommand": {"label": "Un paso que falla"}}, "metadata": {"status": "FAILED", "timestamp": 1795450761046, "duration": 17290, "depth": 0, "error": {"message": "Assertion is false: \"NoExisteEsto\" is visible"}, "artifacts": [{"type": "SCREEN_HIERARCHY", "path": "screen-hierarchy/step-007-assertCondition-NoExisteEsto.json"}, {"type": "SCREENSHOT", "path": "screenshots/step-007-assertCondition-NoExisteEsto.png"}]}}] as MaestroCommand[];

test("a phone's steps are Maestro's labelled top-level commands: when each began and ended, its state, its error and screenshot", () => {
  const s = phoneSteps(PLAY);
  assert.deepEqual(s.map((x) => [x.title, x.status]), [['Abrir Ajustes', 'passed'], ['Ver la sección General', 'passed'], ['Un paso que falla', 'failed']], "the variables and the config Maestro applies are no step; the runFlow's own commands are inside its step");
  assert.equal(s[1].t1 - s[1].t0, 5750, 'a step lasts its command, a runFlow all of its commands');
  assert.equal(s[2].error, 'Assertion is false: "NoExisteEsto" is visible');
  assert.equal(s[2].screenshot, 'screenshots/step-007-assertCondition-NoExisteEsto.png', "Maestro's own screenshot of the failure");
  assert.equal(s[0].screenshot, undefined);
});

test('a command with no label belongs to the step before it: it widens it, and fails it when it fails', () => {
  const at = (t: number, ms: number, label?: string, status = 'COMPLETED'): MaestroCommand => ({ command: { tapOnElement: label ? { label } : {} }, metadata: { status, timestamp: t, duration: ms, depth: 0, ...(status === 'FAILED' ? { error: { message: 'Element not found' } } : {}) } });
  const s = phoneSteps([at(0, 10), at(100, 50, 'Entrar'), at(150, 30), at(200, 20, 'Ver'), at(220, 40, undefined, 'FAILED'), at(260, 5, undefined, 'SKIPPED')]);
  assert.deepEqual(s.map((x) => [x.title, x.t0, x.t1, x.status, x.error ?? '']), [['Entrar', 100, 180, 'passed', ''], ['Ver', 200, 265, 'failed', 'Element not found']], 'before the first label: no step');
});

test("what the person types reaches an emulator as adb types it: a space is %s, a shell's character escaped", () => {
  assert.equal(adbText('informe anual'), 'informe%sanual');
  assert.equal(adbText(`a'b"c$(d)&e;f|g`), `a\\'b\\"c\\$\\(d\\)\\&e\\;f\\|g`);
});

test("an address reaches the emulator's shell as one quoted word: & ; $( ) and quotes run nothing there", () => {
  assert.equal(adbArg("http://frontend.app.localhost:4180/a&b;c$(reboot)'d"), "'http://frontend.app.localhost:4180/a&b;c$(reboot)'\\''d'");
});

test('Maestro on Windows is a maestro.bat, which only cmd.exe starts: each argument reaches it as written, " & % ! and all', () => {
  assert.deepEqual(launch('/opt/homebrew/bin/maestro', ['test', 'a b']), { file: '/opt/homebrew/bin/maestro', args: ['test', 'a b'], verbatim: false });
  const bat = launch('C:\\Users\\Ana María\\.maestro\\bin\\maestro.bat', ['test', 'C:\\ws\\f.maestro.yaml', '-e', 'PASSWORD=a"b&c%d!\\']);
  assert.deepEqual([bat.file, ...bat.args.slice(0, 3), bat.verbatim], [process.env.ComSpec ?? 'cmd.exe', '/d', '/s', '/c', true]);
  // cmd takes off one ^ of each pair, the .bat the other when it reads %*; the quotes and backslashes are Windows' own splitting
  assert.equal(bat.args[3], '"C:\\Users\\Ana^ María\\.maestro\\bin\\maestro.bat ^^^"test^^^" ^^^"C:\\ws\\f.maestro.yaml^^^" ^^^"-e^^^" ^^^"PASSWORD=a\\^^^"b^^^&c^^^%d^^^!\\\\^^^""');
  assert.equal(launch('C:\\maestro\\bin\\MAESTRO.CMD', []).verbatim, true);
});

test("a phone's play writes the events a runner writes: its file as Linux names it (Windows' \\ too), Maestro's steps with their screenshot, its result", () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-phone-'));
  // no phone here: an SDK whose adb answers nothing, so the screen is not recorded
  mkdirSync(join(dir, 'sdk', 'platform-tools'), { recursive: true });
  writeFileSync(join(dir, 'sdk', 'platform-tools', 'adb'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  // Maestro writes the play's commands where --debug-output says: «Abrir» passed, «Ver» failed with its screenshot
  const cmds = [{ command: { launchAppCommand: { label: 'Abrir' } }, metadata: { status: 'COMPLETED', timestamp: 1000, duration: 50, depth: 0 } },
    { command: { assertConditionCommand: { label: 'Ver' } }, metadata: { status: 'FAILED', timestamp: 1100, duration: 20, depth: 0, error: { message: 'Assertion is false' }, artifacts: [{ type: 'SCREENSHOT', path: 'shots/ver.png' }] } }];
  writeFileSync(join(dir, 'maestro.cjs'), `const fs = require('fs'), a = process.argv, d = a[a.indexOf('--debug-output') + 1];\nfs.mkdirSync(d + '/shots', { recursive: true });\nfs.writeFileSync(d + '/shots/ver.png', 'png');\nfs.writeFileSync(d + '/commands.json', ${JSON.stringify(JSON.stringify(cmds))});\nprocess.exit(1);\n`);
  writeFileSync(join(dir, 'maestro'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(dir, 'maestro.cjs'))} "$@"\n`, { mode: 0o755 });
  writeFileSync(join(dir, 'f.maestro.yaml'), '');
  const plays = [{ test: 'f-0-0-0', title: 'F', yaml: join(dir, 'f.maestro.yaml'), file: '/ws/docs\\modules\\m\\flows\\f\\f.maestro.yaml', vars: { BASE_URL: 'http://localhost:4180' } }];
  const play = `const { playOnPhone } = await import(${JSON.stringify(fileURLToPath(new URL('../src/mobile.ts', import.meta.url)))});
    process.stdout.write(String(await playOnPhone({ device: { platform: 'android', id: 'emulator-none', name: 'none' }, out: ${JSON.stringify(join(dir, 'out'))}, events: 'events-0.jsonl', results: 'results-900', plays: ${JSON.stringify(plays)}, ffmpeg: 'ffmpeg', maestro: ${JSON.stringify(join(dir, 'maestro'))}, log: () => undefined })));`;
  const exit = execFileSync(process.execPath, ['--input-type=module', '-e', play], { env: { ...process.env, ANDROID_HOME: join(dir, 'sdk') }, encoding: 'utf8' });
  assert.equal(exit, '1', 'a step failed');
  const ev = readFileSync(join(dir, 'out', 'events-0.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(ev.map((e) => [e.e, e.title ?? e.status, e.status ?? '']), [['test-begin', 'F', ''], ['step-begin', 'Abrir', ''], ['step-end', 'Abrir', 'passed'], ['step-begin', 'Ver', ''], ['step-end', 'Ver', 'failed'], ['test-end', 'failed', 'failed']]);
  assert.equal(ev[0].file, '/ws/docs/modules/m/flows/f/f.maestro.yaml', 'the run finds the flow\'s tests by this name');
  assert.equal(ev.at(-1).error, 'Assertion is false');
  assert.equal(ev.at(-1).video, undefined, 'nothing recorded, no video named');
  assert.ok(existsSync(join(dir, 'out', 'results-900', 'f-0-0-0', 's2.png')), "Maestro's screenshot of the failure is the step's");
});

test("a phone's video starts a second before its play, not while Maestro readied its driver: cut on a keyframe, its start still exact", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-trim-'));
  // 12 s at 10 fps: every frame a keyframe, as the emulator records; and one a second, as a simulator's h264 can be
  const make = (file: string, codec: string[]) => { execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=12', ...codec, join(dir, file)]); return join(dir, file); };
  const seconds = (f: string) => { const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(spawnSync(FFMPEG, ['-hide_banner', '-i', f], { encoding: 'utf8' }).stderr)!; return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]); };
  const t0 = 1_000_000;
  const emulator = make('emu.webm', ['-c:v', 'libvpx', '-g', '1', '-b:v', '200k']);
  assert.equal(await trimToPlay(FFMPEG, emulator, t0, t0 + 9000), t0 + 8000, 'a second before the first command, to the frame');
  assert.ok(Math.abs(seconds(emulator) - 4) < 0.15, `4 s are left of 12: ${seconds(emulator)}`);
  const simulator = make('sim.mp4', ['-c:v', 'libx264', '-g', '10', '-keyint_min', '10', '-sc_threshold', '0', '-pix_fmt', 'yuv420p']);
  assert.equal(await trimToPlay(FFMPEG, simulator, t0, t0 + 8550), t0 + 7000, 'the keyframe before: the first frame is still the instant said');
  assert.ok(Math.abs(seconds(simulator) - 5) < 0.15, `5 s are left of 12: ${seconds(simulator)}`);
  const short = make('short.webm', ['-c:v', 'libvpx', '-g', '1', '-b:v', '200k']);
  assert.equal(await trimToPlay(FFMPEG, short, t0, t0 + 2500), t0, 'under 2 s of wait: left whole');
  assert.ok(Math.abs(seconds(short) - 12) < 0.15);
});
