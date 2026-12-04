#!/usr/bin/env node
/**
 * What a change touches: the diff from its merge base with `--base` (default origin/main) to the working tree, untracked
 * files included. As a module it gives that diff parsed (floor-guard.ts, coverage-diff.ts). As a command it prints the
 * changed files, or runs `-- <command>` with them appended, and runs nothing when there are none; with `--tests` the
 * files are the tests that reach the change (by imports, dependency-cruiser) plus the tests of each package it touches.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { globSync, readFileSync } from 'node:fs';

export type FileChange = {
  file: string;
  deleted: boolean;
  added: Array<{ line: number; text: string }>;
  removed: string[];
};

const git = (args: string[], cwd: string) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] });

/** The commit the change left `base` at; throws when there is none (no such ref, not a repository). */
export const mergeBase = (base: string, cwd = process.cwd()) => git(['merge-base', base, 'HEAD'], cwd).trim();

/** The change file by file: its added lines with their number, its removed lines, and whether the file is gone. */
export function changes(base = 'origin/main', cwd = process.cwd()): FileChange[] {
  const diff = git(
    [
      '-c',
      'core.quotePath=false',
      'diff',
      '--no-color',
      '--no-ext-diff',
      '--no-prefix',
      '-M',
      '--unified=0',
      mergeBase(base, cwd),
      '--',
    ],
    cwd,
  );
  const out: FileChange[] = [];
  let cur: FileChange | undefined,
    line = 0,
    from = '';
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) {
      cur = undefined;
      from = '';
      continue;
    }
    if (!cur) {
      if (l.startsWith('--- ')) from = l.slice(4);
      else if (l.startsWith('+++ '))
        out.push(
          (cur = {
            file: l === '+++ /dev/null' ? from : l.slice(4),
            deleted: l === '+++ /dev/null',
            added: [],
            removed: [],
          }),
        );
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l);
    if (hunk) line = Number(hunk[1]);
    else if (l.startsWith('+')) cur.added.push({ line: line++, text: l.slice(1) });
    else if (l.startsWith('-')) cur.removed.push(l.slice(1));
  }
  for (const file of git(['ls-files', '-z', '--others', '--exclude-standard'], cwd).split('\0').filter(Boolean)) {
    const text = readFileSync(`${cwd}/${file}`, 'utf8');
    const lines = text.includes('\0') ? [] : text.replace(/\n$/, '').split('\n');
    out.push({ file, deleted: false, added: lines.map((t, i) => ({ line: i + 1, text: t })), removed: [] });
  }
  return out;
}

/** The tests a change can break: those that import it (transitively) and those of each package it touches. */
function testsOf(files: string[], base: string, cwd: string): string[] {
  // its entry run by this Node: .bin holds sh scripts (cmd shims on Windows), and a URL's pathname is /C:/… there
  const depcruise = fileURLToPath(new URL('../tools/quality/node_modules/dependency-cruiser/bin/dependency-cruiser.mjs', import.meta.url));
  const reached = new Set(
    (
      JSON.parse(
        execFileSync(process.execPath, [depcruise, 'packages', 'apps', '--affected', mergeBase(base, cwd), '-T', 'json'], {
          cwd,
          encoding: 'utf8',
          maxBuffer: 1 << 30,
        }),
      ) as { modules: Array<{ source: string }> }
    ).modules.map((m) => m.source),
  );
  const owner = (f: string) => (f.startsWith('scripts/') ? 'scripts' : f.split('/').slice(0, 2).join('/'));
  const touched = new Set(files.map(owner));
  return globSync(['packages/*/test/*.test.ts', 'apps/*/test/*.test.ts', 'scripts/test/*.test.ts'], { cwd })
    .sort()
    .filter((t) => reached.has(t) || touched.has(owner(t)));
}

if (import.meta.main) {
  // `--base <ref>` and `--tests` are taken wherever they are, so `pnpm <script> --base <ref>` reaches them past `--`.
  const args = process.argv.slice(2),
    at = args.indexOf('--base');
  const base = at < 0 ? 'origin/main' : args.splice(at, 2)[1],
    tests = args.includes('--tests');
  const rest = args.filter((a) => a !== '--tests'),
    dash = rest.indexOf('--'),
    command = dash < 0 ? [] : rest.slice(dash + 1);
  let files: string[];
  try {
    const all = changes(base);
    files = tests
      ? testsOf(
          all.map((c) => c.file),
          base,
          process.cwd(),
        )
      : all.filter((c) => !c.deleted).map((c) => c.file);
  } catch (e) {
    console.error(`changed: could not read the change against ${base}: ${(e as Error).message.split('\n')[0]}`);
    process.exit(2);
  }
  if (!command.length) {
    if (files.length) console.log(files.join('\n'));
    process.exit(0);
  }
  if (!files.length) {
    console.log(`changed: nothing changed against ${base}, ${command[0].split('/').pop()} not run`);
    process.exit(0);
  }
  process.exit(spawnSync(command[0] === 'node' ? process.execPath : command[0], [...command.slice(1), ...files], { stdio: 'inherit' }).status ?? 2);
}
