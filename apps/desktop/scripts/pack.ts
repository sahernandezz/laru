/**
 * Laru's app for the system this runs on (macOS, Windows or Linux): the app's own code, Electron, and Laru inside it as
 * a release carries it, with the dependencies it runs with and its web built; then the archive a release carries for
 * this system (`assetName`: what the app's updates look for). It never publishes anything. Each system's app is made
 * on that system, for Laru's dependencies inside are the ones this machine installed (ffmpeg's binary among them).
 *
 *   pnpm desktop:pack   →   apps/desktop/out/Laru.app (macOS), out/Laru/Laru.exe (Windows) or out/Laru/Laru (Linux),
 *                            and out/Laru-<version>-mac-<arch>.zip, -win-<arch>.zip or -linux-<arch>.tar.gz
 *
 * On a Mac it is signed ad hoc, which runs on the Mac that built it; one downloaded from a release needs a Developer ID
 * signature and Apple's notarization (TRABAJO.md, «App de escritorio»). Windows' goes unsigned: SmartScreen asks once.
 */
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetName } from '../src/updates.ts';

const os = process.platform, arch = process.arch as 'arm64' | 'x64';
if (os !== 'darwin' && os !== 'win32' && os !== 'linux') throw new Error(`Laru's app is made on macOS, Windows or Linux, not ${os}.`);
const root = fileURLToPath(new URL('../../../', import.meta.url));
const desk = join(root, 'apps/desktop'), out = join(desk, 'out'), stage = join(out, 'stage'), laru = join(stage, 'laru');
const { version } = JSON.parse(readFileSync(join(desk, 'package.json'), 'utf8')) as { version: string };
// pnpm is a .cmd on Windows, which only a shell runs (its arguments here are plain words); Windows' own tar, never
// Git's, which makes no zip
const tar = os === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const sh = (cmd: string, args: string[], cwd = root) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], shell: os === 'win32' && cmd === 'pnpm' });

rmSync(out, { recursive: true, force: true });
mkdirSync(laru, { recursive: true });

// 1. Laru as a release carries it: the committed tree, without what belongs to how Laru is made (scripts/release.sh)
sh('git', ['archive', '--format=tar', '-o', join(stage, 'laru.tar'), 'HEAD']);
sh(tar, ['-xf', join(stage, 'laru.tar'), '-C', laru]);
rmSync(join(stage, 'laru.tar'));
for (const x of ['.claude', 'AGENTS.md', 'CLAUDE.md', 'TRABAJO.md', 'SPEC.md', 'PLAN-runtime.md', 'evidence', 'design', 'scripts', '.graphifyignore', 'apps/desktop/src', 'apps/desktop/test', 'apps/desktop/scripts', 'apps/desktop/build']) {
  rmSync(join(laru, x), { recursive: true, force: true });
}

// 2. its web, built here, and the dependencies Laru runs with: no build tools, the web being built already. Flat on
// Windows, where pnpm's links are junctions to absolute paths that would point at the stage once it is moved
sh('pnpm', ['build']);
cpSync(join(root, 'apps/web/dist'), join(laru, 'apps/web/dist'), { recursive: true });
sh('pnpm', ['install', '--prod', '--frozen-lockfile', '--offline', '--ignore-scripts', '--filter', 'laru...', ...(os === 'win32' ? ['--config.node-linker=hoisted'] : [])], laru);
createRequire(join(laru, 'apps/cli/package.json')).resolve('zod'); // throws when Laru's dependencies did not install
// ffmpeg comes with Laru (ffmpeg-static downloads it on install): the one this machine has, as an install offline gets none
const ffmpeg = (base: string) => { try { return join(dirname(createRequire(join(base, 'packages/runtime/package.json')).resolve('ffmpeg-static')), os === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'); } catch { return undefined; } };
const have = ffmpeg(root), into = ffmpeg(laru);
if (have && into && existsSync(have)) cpSync(have, into);

// 3. the app: its code is src, build (its icons) and package.json; Electron's binary from the cache it was installed from
const [built] = await packager({
  dir: desk, out, overwrite: true, name: 'Laru', executableName: 'Laru', platform: os, arch, appVersion: version,
  appCopyright: '@sahernandezz', icon: join(desk, 'build', os === 'darwin' ? 'icon.icns' : 'icon.ico'), asar: false, prune: false,
  ignore: [/^\/(out|scripts|test|node_modules)(\/|$)/],
  appBundleId: 'io.github.sahernandezz.laru', appCategoryType: 'public.app-category.developer-tools',
  win32metadata: { CompanyName: 'sahernandezz', ProductName: 'Laru', FileDescription: 'Laru' },
});
const app = join(out, os === 'darwin' ? 'Laru.app' : 'Laru');
renameSync(os === 'darwin' ? join(built, 'Laru.app') : built, app);
rmSync(built, { recursive: true, force: true });
// Laru in its resources, moved whole: pnpm's links are relative and stay so (a copy that resolves them would point them
// at the stage, outside the app, and a Mac's signature refuses them)
renameSync(laru, join(app, os === 'darwin' ? 'Contents/Resources' : 'resources', 'laru'));
if (os === 'darwin') {
  sh('codesign', ['--force', '--deep', '--sign', '-', app]);
  sh('codesign', ['--verify', '--deep', '--strict', app]);
}

// 4. the archive a release carries, which the app's updates look for: a tarball on Linux keeps the links and the modes
const archive = join(out, assetName(version, arch, os));
if (os === 'darwin') sh('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, archive]);
else if (os === 'win32') sh(tar, ['-a', '-c', '-f', archive, '-C', out, 'Laru']);
else sh(tar, ['-czf', archive, '-C', out, 'Laru']);
rmSync(stage, { recursive: true, force: true });
console.log(`${app}\n${archive}`);
