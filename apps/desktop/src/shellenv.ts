/**
 * The PATH Laru's service runs with. An app opened from the Finder gets launchd's (/usr/bin:/bin:/usr/sbin:/sbin), and
 * one opened from a Linux desktop may miss what the person's shell profile adds: no docker, no Homebrew, none of the
 * person's tools. So the person's own PATH is asked once of their login shell. Windows gives an app the person's PATH.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MARK = '__LARU_PATH__';

/** The PATH of the person's terminal: their login, interactive shell asked once; nothing when it does not answer in time, or on Windows. */
export function shellPath(shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh'), timeoutMs = 5000): Promise<string | undefined> {
  if (process.platform === 'win32') return Promise.resolve(undefined);
  return new Promise((ok) => {
    execFile(shell, ['-ilc', `printf '${MARK}%s${MARK}' "$PATH"`], { timeout: timeoutMs }, (_e, out) => {
      ok(new RegExp(`${MARK}(.*?)${MARK}`, 's').exec(String(out ?? ''))?.[1] || undefined);
    });
  });
}

/**
 * The person's PATH without waiting for their shell: the one it gave last time, at once, while it is asked again for the
 * next start (a login shell takes 0.6 to 0.9 s, and the service could not start before it); the first time, waited for.
 */
export function shellPathKept(home: string, ask: () => Promise<string | undefined> = () => shellPath()): Promise<string | undefined> {
  const file = join(home, 'shell-path.json');
  let kept: string | undefined;
  try { kept = (JSON.parse(readFileSync(file, 'utf8')) as { path?: string }).path || undefined; } catch { /* never asked yet */ }
  const fresh = ask().then((path) => {
    if (path && path !== kept) try { mkdirSync(home, { recursive: true }); writeFileSync(file, JSON.stringify({ path })); } catch { /* asked again next time */ }
    return path;
  });
  return kept ? Promise.resolve(kept) : fresh;
}

export const COMMAND_LINE_TOOLS = '/Library/Developer/CommandLineTools/usr/bin';

/**
 * The person's PATH, with the usual places of docker after it, in case the shell did not answer: on a Mac, Homebrew's,
 * and Apple's Command Line Tools first when they are there (an Xcode whose license was never accepted turns `git` into
 * an error, and Laru reads every repository with git); on Linux, the system's and snap's. Undefined on Windows, whose
 * app keeps the PATH it was given.
 */
export function servicePath(person: string | undefined, has: (dir: string) => boolean, platform: string = process.platform): string | undefined {
  if (platform === 'win32') return undefined;
  const mac = platform === 'darwin';
  const dirs = [...(mac && has(COMMAND_LINE_TOOLS) ? [COMMAND_LINE_TOOLS] : []), ...(person ?? '').split(':'), '/usr/local/bin', ...(mac ? ['/opt/homebrew/bin'] : []), '/usr/bin', '/bin', '/usr/sbin', '/sbin', ...(mac ? [] : ['/snap/bin'])];
  return [...new Set(dirs.filter(Boolean))].join(':');
}
