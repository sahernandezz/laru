/**
 * The desktop app's own rules, without Electron: which release is newer, that an update waits for the runs, where the
 * `laru` command goes and that it runs, the service's PATH, and the service itself, started and stopped in a home of
 * its own (never the person's).
 */
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { addToPath, install, onWinPath, ours, profileLine, script, where, winDir, winPathCommand } from '../src/cli-install.ts';
import { atWorkspace, homeOf, openRuns, openService, recordApp, running, signIn, stopService, whenFree, type Open } from '../src/service.ts';
import { COMMAND_LINE_TOOLS, servicePath, shellPathKept } from '../src/shellenv.ts';
import { assetName, check, compare, installWhenFree, newest } from '../src/updates.ts';
import { noZsh } from './guard.ts';
import { fileURLToPath } from 'node:url';

test('versions go in SemVer\'s order, a beta below its release and beta.10 above beta.9', () => {
  const order = ['0.1.0-beta.9', '0.1.0-beta.10', '0.1.0-beta.21', '0.1.0-rc.1', '0.1.0', '0.1.1-beta.1', '0.2.0', '1.0.0'];
  for (let i = 0; i + 1 < order.length; i++) {
    assert.ok(compare(order[i], order[i + 1]) < 0, `${order[i]} < ${order[i + 1]}`);
    assert.ok(compare(order[i + 1], order[i]) > 0, `${order[i + 1]} > ${order[i]}`);
  }
  assert.equal(compare('v0.1.0-beta.21', '0.1.0-beta.21'), 0, 'a tag and its version are one');
});

test('a release carries the app of each system by its own name, the one pack.ts makes', () => {
  assert.equal(assetName('0.2.0', 'arm64', 'darwin'), 'Laru-0.2.0-mac-arm64.zip');
  assert.equal(assetName('0.2.0', 'x64', 'win32'), 'Laru-0.2.0-win-x64.zip');
  assert.equal(assetName('0.2.0', 'x64', 'linux'), 'Laru-0.2.0-linux-x64.tar.gz', 'a tarball keeps the links and the modes Linux needs');
});

test('the newest release is the highest version, drafts aside, with its app for this Mac when it carries one', () => {
  const list = [
    { tag_name: 'v0.1.0-beta.21', html_url: 'https://github.com/sahernandezz/laru/releases/tag/v0.1.0-beta.21', assets: [{ name: assetName('0.1.0-beta.21', 'arm64'), browser_download_url: 'https://github.com/sahernandezz/laru/releases/download/v0.1.0-beta.21/a.zip', size: 9 }] },
    { tag_name: 'v0.1.0-beta.23', draft: true },
    { tag_name: 'v0.1.0-beta.22', html_url: 'https://github.com/sahernandezz/laru/releases/tag/v0.1.0-beta.22', assets: [{ name: assetName('0.1.0-beta.22', 'x64'), browser_download_url: 'https://github.com/sahernandezz/laru/releases/download/v0.1.0-beta.22/Laru-0.1.0-beta.22-mac-x64.zip', size: 9 }] },
  ];
  assert.deepEqual(newest(list, 'arm64'), { version: '0.1.0-beta.22', page: 'https://github.com/sahernandezz/laru/releases/tag/v0.1.0-beta.22' }, 'no app for this Mac: the page to read');
  assert.deepEqual(newest(list, 'x64')?.app, { name: assetName('0.1.0-beta.22', 'x64'), url: 'https://github.com/sahernandezz/laru/releases/download/v0.1.0-beta.22/Laru-0.1.0-beta.22-mac-x64.zip', size: 9 });
  assert.equal(newest({ message: 'API rate limit exceeded' }, 'arm64'), undefined, 'an error from GitHub is no release');
  // what a release names off Laru's own GitHub is neither downloaded nor opened: not another host, nor a path that climbs out
  const off = [{ tag_name: 'v0.1.0-beta.23', html_url: 'https://evil.example/laru', assets: [{ name: assetName('0.1.0-beta.23', 'arm64'), browser_download_url: 'https://github.com/sahernandezz/laru/../../evil/x/Laru.zip', size: 9 }] }];
  assert.deepEqual(newest(off, 'arm64'), { version: '0.1.0-beta.23', page: 'https://github.com/sahernandezz/laru/releases' });
});

test('an update is one only when it is newer than the app', async () => {
  const feed = async () => [{ tag_name: 'v0.1.0-beta.21', html_url: 'https://github.com/sahernandezz/laru/releases/tag/v0.1.0-beta.21' }];
  assert.equal(await check('0.1.0-beta.21', 'arm64', feed), undefined);
  assert.equal((await check('0.1.0-beta.20', 'arm64', feed))?.version, '0.1.0-beta.21');
});

test('an update downloads first, then waits for every run to end before it stops the service and replaces the app', async () => {
  const did: string[] = [];
  const runs: Open[][] = [[{ workspace: 'vaultflow', id: '31', kind: 'session' }, { workspace: 'shop', id: '7' }], [{ workspace: 'shop', id: '7' }], []];
  const waited: Array<Open[] | Error> = [];
  await installWhenFree({
    fetchApp: async () => { did.push('fetch'); return '/tmp/Laru.app'; },
    open: async () => { did.push('ask'); return runs.shift()!; },
    stop: async () => { did.push('stop'); },
    swap: async (next) => { did.push(`swap ${next}`); },
    relaunch: () => { did.push('relaunch'); },
    everyMs: 1,
    onWait: (o) => waited.push(o),
  });
  assert.deepEqual(did, ['fetch', 'ask', 'ask', 'ask', 'stop', 'swap /tmp/Laru.app', 'relaunch'], 'nothing stops while a run or a session is open');
  assert.equal(waited.length, 2);
});

test('a question about the runs that fails is asked again, never taken for «nothing runs»', async () => {
  const answers: Array<Open[] | Error> = [new Error('the service did not answer'), []];
  const seen: Array<Open[] | Error> = [];
  await whenFree(async () => { const a = answers.shift()!; if (a instanceof Error) throw a; return a; }, { everyMs: 1, onWait: (o) => seen.push(o) });
  assert.equal(seen.length, 1);
  assert.ok(seen[0] instanceof Error);
  // a service that never answers again is asked until whoever waits gives up, and then the update stops there
  const giveUp = new AbortController();
  const did: string[] = [];
  const update = installWhenFree({
    fetchApp: async () => '/tmp/Laru.app', open: async () => { throw new Error('connection refused'); },
    stop: async () => { did.push('stop'); }, swap: async () => { did.push('swap'); }, relaunch: () => did.push('relaunch'),
    everyMs: 1, signal: giveUp.signal, onWait: () => { if (did.push('asked') >= 3) giveUp.abort(); },
  });
  await assert.rejects(update, { name: 'AbortError' });
  assert.deepEqual(did, ['asked', 'asked', 'asked']);
});

test('the service runs with the person\'s PATH, the Command Line Tools first on a Mac when they are there', () => {
  const p = servicePath('/opt/homebrew/bin:/Users/a/.nvm/bin:/usr/bin', (d) => d === COMMAND_LINE_TOOLS, 'darwin')!.split(':');
  assert.equal(p[0], COMMAND_LINE_TOOLS);
  assert.deepEqual(p.slice(1, 4), ['/opt/homebrew/bin', '/Users/a/.nvm/bin', '/usr/bin'], 'then the person\'s own, in their order');
  assert.ok(p.includes('/usr/local/bin'), 'where Docker Desktop puts docker');
  assert.equal(new Set(p).size, p.length, 'each place once');
  assert.ok(!servicePath(undefined, () => false, 'darwin')!.startsWith(COMMAND_LINE_TOOLS), 'none when they are not installed');
  // Linux: the person's, then the system's and snap's (Docker's snap); nothing of Apple's or Homebrew's
  const l = servicePath('/home/a/.local/bin:/usr/bin', () => true, 'linux')!.split(':');
  assert.deepEqual(l.slice(0, 2), ['/home/a/.local/bin', '/usr/bin']);
  assert.ok(l.includes('/snap/bin') && !l.includes(COMMAND_LINE_TOOLS) && !l.includes('/opt/homebrew/bin'));
  assert.equal(servicePath('C:\\Windows', () => true, 'win32'), undefined, 'Windows keeps the PATH the app was given');
});

test('the person\'s PATH is the one their shell gave last time, at once, and asked again for the next start; the first time it is waited for', async () => {
  const home = mkdtempSync(join(tmpdir(), 'laru-path-'));
  let asks = 0;
  const slow = (path: string) => () => { asks++; return new Promise<string>((ok) => setTimeout(() => ok(path), 150)); };
  assert.equal(await shellPathKept(home, slow('/a/bin:/usr/bin')), '/a/bin:/usr/bin', 'nothing kept: waited for');
  const t0 = Date.now();
  assert.equal(await shellPathKept(home, slow('/b/bin:/usr/bin')), '/a/bin:/usr/bin', 'kept: at once');
  assert.ok(Date.now() - t0 < 100, `${Date.now() - t0} ms`);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(asks, 2, 'asked again all the same');
  assert.equal(await shellPathKept(home, slow('/b/bin:/usr/bin')), '/b/bin:/usr/bin', 'what it answered last is the next start\'s');
  // where the app is, for `laru open`
  recordApp(home, '/Applications/Laru.app/Contents/MacOS/Laru', '1.0.0');
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'app.json'), 'utf8')), { exec: '/Applications/Laru.app/Contents/MacOS/Laru', version: '1.0.0' });
});

test('`laru` goes over the app\'s own, asks before another one, else to the first writable place on the PATH', () => {
  const home = '/Users/a', files: Record<string, string> = {};
  const d = { read: (f: string) => files[f], writable: (dir: string) => dir !== '/usr/local/bin' };
  assert.deepEqual(where('/usr/bin:/usr/local/bin:/opt/homebrew/bin', home, d), { at: '/opt/homebrew/bin/laru', onPath: true }, '/usr/local/bin is not writable here');
  assert.deepEqual(where('/usr/bin', home, d), { at: '/Users/a/.local/bin/laru', onPath: false }, 'nowhere on the PATH: the shell must add it');
  files['/Users/a/.npm/bin/laru'] = 'import "../src/main.ts";';
  assert.deepEqual(where('/Users/a/.npm/bin:/opt/homebrew/bin', home, d), { at: '/Users/a/.npm/bin/laru', onPath: true, replaces: '/Users/a/.npm/bin/laru' }, 'another laru first on the PATH: replaced only with a yes');
  files['/Users/a/.npm/bin/laru'] = script('/Applications/Laru.app/Contents/MacOS/Laru', '/x/laru.js');
  assert.deepEqual(where('/Users/a/.npm/bin', home, d), { at: '/Users/a/.npm/bin/laru', onPath: true }, 'its own: written again in place');
});

test('the `laru` the app writes runs Laru\'s CLI with the app\'s binary as Node, whatever its paths hold', () => {
  const dir = mkdtempSync(join(tmpdir(), "laru app's bin "));
  const cli = join(dir, 'Laru "beta".app', 'laru.js');
  mkdirSync(join(dir, 'Laru "beta".app'));
  writeFileSync(cli, 'console.log(JSON.stringify({ args: process.argv.slice(2), asNode: process.env.ELECTRON_RUN_AS_NODE }));');
  const at = join(dir, 'bin', 'laru');
  install(at, script(process.execPath, cli));
  assert.ok(ours(script(process.execPath, cli)));
  const out = JSON.parse(execFileSync(at, ['context', 'svc:file service'], { encoding: 'utf8' }));
  assert.deepEqual(out, { args: ['context', 'svc:file service'], asNode: '1' });
});

test('a place off the PATH goes on it in the person\'s login shell, once, with a word on whose line it is', () => {
  const home = mkdtempSync(join(tmpdir(), 'laru-profile-')), dir = join(home, '.local/bin');
  assert.deepEqual(profileLine('/bin/zsh', home, dir), { file: join(home, '.zprofile'), line: `export PATH='${dir}':"$PATH"` });
  assert.equal(profileLine('/bin/bash', home, dir, () => false, 'darwin').file, join(home, '.bash_profile'));
  assert.equal(profileLine('/bin/bash', home, dir, () => false, 'linux').file, join(home, '.profile'), 'Linux: a new .bash_profile would hide .profile');
  assert.equal(profileLine('/bin/bash', home, dir, (f) => f === join(home, '.bash_profile'), 'linux').file, join(home, '.bash_profile'), 'unless there is one');
  assert.deepEqual(profileLine('/opt/homebrew/bin/fish', home, dir), { file: join(home, '.config/fish/conf.d/laru.fish'), line: `fish_add_path '${dir}'` });
  const p = profileLine('/bin/zsh', home, dir);
  writeFileSync(p.file, 'eval "$(/opt/homebrew/bin/brew shellenv)"');
  addToPath(p);
  addToPath(p);
  assert.equal(readFileSync(p.file, 'utf8'), `eval "$(/opt/homebrew/bin/brew shellenv)"\n# Laru: its \`laru\` command\n${p.line}\n`);
});

test('zsh reads that line and puts the folder first on its PATH', { skip: noZsh }, () => {
  const home = mkdtempSync(join(tmpdir(), 'laru-profile-')), dir = join(home, '.local/bin');
  const p = profileLine('/bin/zsh', home, dir);
  addToPath(p);
  assert.equal(execFileSync('/bin/zsh', ['-c', `source ${p.file} 2>/dev/null; print -r -- "$PATH"`], { encoding: 'utf8' }).split(':')[0], dir, 'first on the PATH');
});

test('on Windows `laru` is a laru.cmd in the app\'s own folder, put first on the person\'s PATH once', () => {
  const cmd = script('C:\\Program Files\\Laru\\Laru.exe', 'C:\\Users\\Ana\\100%\\laru.js', 'win32');
  assert.ok(ours(cmd));
  assert.match(cmd, /^@echo off\r\n/, 'cmd\'s line ends');
  assert.match(cmd, /\r\nset ELECTRON_RUN_AS_NODE=1\r\n"C:\\Program Files\\Laru\\Laru\.exe" "C:\\Users\\Ana\\100%%\\laru\.js" %\*\r\n$/, 'quoted, a % doubled, every argument passed');
  const dir = winDir('C:\\Users\\Ana\\AppData\\Local');
  assert.equal(dir, 'C:\\Users\\Ana\\AppData\\Local\\Laru\\bin');
  assert.ok(onWinPath('C:\\Windows;c:\\users\\ana\\appdata\\local\\laru\\bin\\', dir), 'without case, with a trailing \\');
  assert.ok(!onWinPath('C:\\Windows;C:\\Users\\Ana\\AppData\\Local\\Laru', dir));
  assert.ok(winPathCommand("C:\\Users\\O'Brien\\AppData\\Local\\Laru\\bin").startsWith("$d = 'C:\\Users\\O''Brien\\AppData\\Local\\Laru\\bin'; "), 'a quote in the folder is PowerShell\'s doubled one');
});

test('the app starts Laru\'s service, signs in with its token, sees nothing running, finds it again and stops it', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'laru-desktop-home-'));
  const cli = fileURLToPath(new URL('../../cli/bin/laru.js', import.meta.url));
  // node runs it as the app's binary would (it ignores ELECTRON_RUN_AS_NODE); a home of its own, never the person's
  const l = { node: process.execPath, cli, env: { ...process.env, LARU_HOME: home, LARU_DOCKER_CLEANUP: '0' } };
  assert.equal(homeOf(l.env), home);
  const s = await openService(l);
  try {
    assert.equal(s.started, true);
    assert.match(s.url, /^http:\/\/127\.0\.0\.1:\d+\/\?token=/);
    assert.equal(running(home)?.port, s.port);
    const api = await signIn(s.url);
    assert.deepEqual(await openRuns(api), []);
    const again = await openService(l);
    assert.deepEqual([again.started, again.port], [false, s.port], 'one service per machine: found, not started twice');
    // found by its file and its token, with no CLI to start: a CLI that cannot run changes nothing
    const fast = await openService({ ...l, cli: join(home, 'no-such-cli.js') });
    assert.deepEqual([fast.started, fast.port, fast.url], [false, s.port, s.url]);
    assert.equal(atWorkspace(s.url, 'mi app'), s.url.replace('/?token=', '/w/mi%20app/?token='), 'and on a workspace\'s page, the token signing in there');
  } finally {
    await stopService(l);
  }
  assert.equal(running(home), undefined);
});

test('an update waits for a live session in Laru\'s real service, and goes on the moment it stops', { timeout: 90_000 }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'laru-desktop-home-'));
  process.env.LARU_HOME = home; // the registry and the session below, as the service sees them: a home of its own
  const { initWorkspace, register } = await import('../../../packages/core/src/index.ts');
  const { startSession, stopSession } = await import('../../../packages/runtime/src/index.ts');
  const shop: Server = createServer((_q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end('<button>Pedir</button>'));
  const port = await new Promise<number>((ok) => shop.listen(0, '127.0.0.1', () => ok((shop.address() as { port: number }).port)));
  t.after(() => shop.close());
  const ws = initWorkspace(join(mkdtempSync(join(tmpdir(), 'laru-desktop-ws-')), 'ws'), { app: 'shop', title: 'Shop', docsLanguage: 'es' });
  mkdirSync(join(ws.root, 'envs'), { recursive: true });
  writeFileSync(join(ws.root, 'envs', 'app.yaml'), `url: http://localhost:${port}\n`);
  await register(ws.root);
  const l = { node: process.execPath, cli: fileURLToPath(new URL('../../cli/bin/laru.js', import.meta.url)), env: { ...process.env, LARU_HOME: home, LARU_DOCKER_CLEANUP: '0' } };
  const s = await openService(l);
  const giveUp = new AbortController();
  try {
    const api = await signIn(s.url);
    const session = await startSession(ws, { env: 'app', title: 'Pedir pan' });
    const did: string[] = [];
    let waits = 0;
    const update = installWhenFree({
      fetchApp: async () => { did.push('fetch'); return '/tmp/Laru.app'; },
      open: () => openRuns(api), stop: async () => { did.push('stop'); }, swap: async () => { did.push('swap'); }, relaunch: () => did.push('relaunch'),
      everyMs: 50, signal: giveUp.signal, onWait: (o) => { if (!Array.isArray(o)) return; waits++; if (!did.includes('waited')) did.push('waited'); },
    });
    update.catch(() => { /* cut short when a check below fails: the finally gives up on it */ });
    // the session is open: the service is asked again and again and nothing stops; three answers, however long they take
    while (waits < 3 && !did.includes('stop')) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(did, ['fetch', 'waited'], 'the session is open: nothing stops');
    assert.deepEqual((await openRuns(api)).map((o) => [o.workspace, o.kind]), [['shop', 'session']]);
    await stopSession(ws, session.id);
    await update;
    assert.deepEqual(did, ['fetch', 'waited', 'stop', 'swap', 'relaunch']);
  } finally {
    giveUp.abort(); // a check that failed left the update asking a service that is about to stop: never forever
    await stopService(l);
    delete process.env.LARU_HOME;
  }
});

test("the app's icon for Windows is one it reads: an ICO with the sizes its taskbar and Explorer draw, on nothing", () => {
  const ico = readFileSync(new URL('../build/icon.ico', import.meta.url));
  assert.equal(ico.readUInt16LE(2), 1, 'an icon, not a cursor');
  const frames = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const e = 6 + 16 * i;
    return { size: ico[e] || 256, png: ico.subarray(ico.readUInt32LE(e + 12), ico.readUInt32LE(e + 12) + ico.readUInt32LE(e + 8)) };
  });
  for (const s of [16, 24, 32, 48, 256]) assert.ok(frames.some((f) => f.size === s), `${s} px in ${frames.map((f) => f.size).join(', ')}`);
  // its corner is see-through: a tile behind the logo (QuickLook's white, as it was drawn before) shows round it in the
  // taskbar. A PNG's first pixel is its first bytes after the row's filter, whichever the filter
  for (const { size, png } of [...frames, { size: 'icon.png', png: readFileSync(new URL('../build/icon.png', import.meta.url)) }]) {
    assert.equal(png.readUInt8(25), 6, `${size}: RGBA`);
    const chunks = [];
    for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) if (png.toString('latin1', at + 4, at + 8) === 'IDAT') chunks.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
    assert.equal(inflateSync(Buffer.concat(chunks))[4], 0, `${size}: the corner's alpha`);
  }
});
