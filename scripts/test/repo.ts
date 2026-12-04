/** A throwaway git repository whose origin/main is its first commit, and a script of scripts/ run inside it. */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// the machine's git config (hooks, signing, excludes) stays out
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

export function repo(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'laru-scripts-'));
  const git = (...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], {
      cwd: dir,
      env,
      encoding: 'utf8',
    });
  const write = (f: Record<string, string>) => {
    for (const [p, t] of Object.entries(f)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
  };
  git('init', '-q', '-b', 'main');
  write(files);
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const run = (script: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], {
      cwd: dir,
      env,
      encoding: 'utf8',
    });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  return { dir, git, write, run, rm: () => rmSync(dir, { recursive: true, force: true }) };
}
