#!/usr/bin/env node
/**
 * `node scripts/with.ts [VAR=value …] [--fresh <file> …] -- <command> [args …]`: a command with these variables, after
 * emptying each --fresh file (its folder made). What package.json's scripts said with `VAR=value cmd`, `mkdir -p` and
 * `: >`, which only sh reads: Windows runs scripts with cmd. `node` is this very Node. Exits with the command's code.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const args = process.argv.slice(2),
  dash = args.indexOf('--');
if (dash < 1 && dash !== 0) {
  console.error('with: usage: with.ts [VAR=value …] [--fresh <file> …] -- <command> [args …]');
  process.exit(2);
}
const env = { ...process.env };
for (let i = 0; i < dash; i++) {
  const a = args[i] ?? '';
  if (a === '--fresh') {
    const f = args[++i] ?? '';
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, '');
    continue;
  }
  const eq = a.indexOf('=');
  if (eq < 1) {
    console.error(`with: "${a}" is neither VAR=value nor --fresh <file>`);
    process.exit(2);
  }
  env[a.slice(0, eq)] = a.slice(eq + 1);
}
const [cmd = '', ...rest] = args.slice(dash + 1);
process.exit(spawnSync(cmd === 'node' ? process.execPath : cmd, rest, { stdio: 'inherit', env }).status ?? 2);
