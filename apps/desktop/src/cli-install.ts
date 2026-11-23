/**
 * The `laru` command for agents and the terminal, from the app: a small script on the PATH that runs the app's own
 * Laru with the app's binary as Node, as Docker Desktop puts `docker` there. It names where the app is, so the app
 * writes it again when it moves. On macOS and Linux a shell script; on Windows `laru.cmd`, which cmd and PowerShell run.
 */
import { accessSync, appendFileSync, constants, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, win32 } from 'node:path';

const MARK = 'laru: the command of the Laru app';
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The script: Laru's CLI run by the app's binary as Node. */
export const script = (node: string, cli: string, platform: string = process.platform): string =>
  platform === 'win32'
    // cmd reads %% as one %; a path holds no double quote
    ? `@echo off\r\nrem ${MARK}, written by it again when the app moves\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${node.replace(/%/g, '%%')}" "${cli.replace(/%/g, '%%')}" %*\r\n`
    : `#!/bin/sh\n# ${MARK}, written by it again when the app moves\nELECTRON_RUN_AS_NODE=1 exec ${quote(node)} ${quote(cli)} "$@"\n`;

/** Whether this text is a `laru` the app wrote. */
export const ours = (text: string | undefined): boolean => Boolean(text?.includes(MARK));

/** Where the command goes; `replaces` is another `laru` already on the PATH, which goes only with the person's yes. */
export interface Where { at: string; onPath: boolean; replaces?: string }

export interface Disk { read: (file: string) => string | undefined; writable: (dir: string) => boolean }
export const disk: Disk = {
  read: (f) => { try { return readFileSync(f, 'utf8'); } catch { return undefined; } },
  writable: (d) => { try { accessSync(d, constants.W_OK); return true; } catch { return false; } },
};

/**
 * Over the `laru` already on the PATH: the app's own, or another one with the person's yes (another one further down
 * the PATH would never run). Else in the first of /usr/local/bin, /opt/homebrew/bin, ~/.local/bin and ~/bin that is on
 * the PATH and writable; else in ~/.local/bin, which the person's shell must then add to its PATH.
 */
export function where(path: string, home: string, d: Disk = disk): Where {
  const dirs = path.split(':').filter(Boolean);
  for (const dir of dirs) {
    const at = join(dir, 'laru'), text = d.read(at);
    if (text !== undefined) return ours(text) ? { at, onPath: true } : { at, onPath: true, replaces: at };
  }
  const good = ['/usr/local/bin', '/opt/homebrew/bin', join(home, '.local/bin'), join(home, 'bin')].find((x) => dirs.includes(x) && d.writable(x));
  return good ? { at: join(good, 'laru'), onPath: true } : { at: join(home, '.local/bin', 'laru'), onPath: false };
}

/** Writes the command, whole or not at all, executable. */
export function install(at: string, text: string): void {
  mkdirSync(dirname(at), { recursive: true });
  const tmp = `${at}.${process.pid}`;
  writeFileSync(tmp, text);
  chmodSync(tmp, 0o755);
  renameSync(tmp, at);
}

/**
 * The line that puts `dir` on the PATH of the person's login shell, and the file it goes in. Bash on Linux reads
 * `.profile` unless there is a `.bash_profile`, which would hide it: a new one is never made there.
 */
export function profileLine(shell: string, home: string, dir: string, has: (file: string) => boolean = existsSync, platform: string = process.platform): { file: string; line: string } {
  const name = shell.split('/').pop();
  if (name === 'fish') return { file: join(home, '.config/fish/conf.d/laru.fish'), line: `fish_add_path ${quote(dir)}` };
  const bash = platform === 'darwin' || has(join(home, '.bash_profile')) ? '.bash_profile' : '.profile';
  return { file: join(home, name === 'bash' ? bash : '.zprofile'), line: `export PATH=${quote(dir)}:"$PATH"` };
}

/** On Windows the command goes in a folder of the app's own, which goes first on the person's PATH. */
export const winDir = (localAppData: string): string => win32.join(localAppData, 'Laru', 'bin');

/** Whether a Windows PATH holds `dir` (Windows compares paths without case, and a trailing \ is the same folder). */
export const onWinPath = (path: string, dir: string): boolean => path.split(';').some((d) => d.replace(/\\+$/, '').toLowerCase() === dir.toLowerCase());

/**
 * The PowerShell line that puts `dir` first on the person's own PATH (the user's, not the machine's), once; new
 * terminals see it. Known limit: .NET reads the user's PATH expanded and writes it back so (%USERPROFILE%\x becomes the
 * folder it names); the same folders for that person, read the raw registry value if that ever matters.
 */
export const winPathCommand = (dir: string): string => {
  const d = `'${dir.replace(/'/g, "''")}'`;
  return `$d = ${d}; $p = [Environment]::GetEnvironmentVariable('Path', 'User'); if (-not (($p -split ';') -contains $d)) { [Environment]::SetEnvironmentVariable('Path', ((@($d) + @($p -split ';' | Where-Object { $_ })) -join ';'), 'User') }`;
};

/** Adds that line once, with a word on whose it is; a profile that has it already is left as it is. */
export function addToPath(p: { file: string; line: string }): void {
  const now = disk.read(p.file) ?? '';
  if (now.split('\n').includes(p.line)) return;
  mkdirSync(dirname(p.file), { recursive: true });
  appendFileSync(p.file, `${now && !now.endsWith('\n') ? '\n' : ''}# Laru: its \`laru\` command\n${p.line}\n`);
}
