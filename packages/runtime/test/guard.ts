/**
 * Docker tests run on a machine with other people's containers. `guard` records every container that is not this
 * test's (id and state) and `check` asserts nothing about them changed.
 */
import { execFileSync } from 'node:child_process';
import { strict as assert } from 'node:assert';
import { BUILDER } from '../src/docker.ts';

// A run's runner of another workspace comes and goes on its own (a run in progress elsewhere): it is not watched, nor
// Laru's own BuildKit, which the first build of the machine creates and every later one shares.
const ps = (key: string) => execFileSync('docker', ['ps', '-a', '--no-trunc', '--format', '{{.ID}} {{.State}} {{.Label "keelson.workspace"}} {{.Label "keelson.run"}} {{.Names}}'], { encoding: 'utf8' })
  .split('\n').filter(Boolean).map((l) => l.split(' ')).filter(([, , ws, run, name]) => ws !== key && !run && name !== `buildx_buildkit_${BUILDER}0`).map(([id, state]) => `${id} ${state}`).sort();

export const dockerUp = (() => { try { execFileSync('docker', ['version'], { stdio: 'ignore', timeout: 10_000 }); return true; } catch { return false; } })();

/**
 * A runner reaches an app on this machine's localhost through Docker Desktop (macOS, Windows); with Docker Engine on
 * Linux it does not yet (CONSTRAINTS.md, E6).
 */
export const noHostLoopback: string | false = !dockerUp ? 'Docker is not running' : process.platform === 'linux' ? "Docker Engine on Linux: a runner does not reach this machine's localhost yet (CONSTRAINTS.md, E6)" : false;

export function guard(workspaceKey: string) {
  const before = ps(workspaceKey);
  return { check: () => assert.deepEqual(ps(workspaceKey), before, 'a container that is not this test\'s changed') };
}
