#!/usr/bin/env node
/**
 * Coverage of the lines a change adds (CONSTRAINTS.md, «Cobertura de las líneas nuevas»), from the lcov the test run
 * already wrote: `node scripts/coverage-diff.ts coverage/lcov.info [--base origin/main] [--min=90]`. As diff-cover does,
 * a line counts when the lcov measures it; a file no test loaded is for coverage-all.ts. Exit 0 met (or nothing
 * measured), 1 under the minimum, 2 it could not run.
 */
import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { changes } from './changed.ts';

/** lcov → file (relative to here) → line → hits. */
export function readLcov(text: string): Map<string, Map<number, number>> {
  const files = new Map<string, Map<number, number>>();
  let lines: Map<number, number> | undefined;
  for (const l of text.split('\n')) {
    if (l.startsWith('SF:')) files.set(relative(process.cwd(), resolve(l.slice(3).trim())), (lines = new Map()));
    else if (l.startsWith('DA:') && lines) {
      const [n, hits] = l.slice(3).split(',');
      lines.set(Number(n), Math.max(lines.get(Number(n)) ?? 0, Number(hits)));
    }
  }
  return files;
}

/**
 * Code that runs in another process, which the coverage of the test run cannot see (CONSTRAINTS.md, E5): flow.ts runs
 * in the runner's Playwright worker and, stringified, in the page. Its tests drive it there; its new lines are named,
 * never counted.
 */
export const OUT_OF_PROCESS = new Set(['packages/trace/src/flow.ts']);

/** `[1, 2, 3, 7]` → `1-3, 7`. */
const ranges = (ns: number[]) =>
  ns
    .reduce<Array<[number, number]>>((r, n) => {
      const last = r.at(-1);
      if (last && n === last[1] + 1) last[1] = n;
      else r.push([n, n]);
      return r;
    }, [])
    .map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`))
    .join(', ');

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { base: { type: 'string', default: 'origin/main' }, min: { type: 'string', default: '90' } },
  });
  const [lcov] = positionals,
    min = Number(values.min);
  if (!lcov || !existsSync(lcov) || Number.isNaN(min)) {
    console.error(
      'coverage-diff: usage: coverage-diff.ts <lcov.info> [--base <ref>] [--min=<percent>] (is the lcov there?)',
    );
    process.exit(2);
  }
  let measured = 0,
    covered = 0;
  const misses: string[] = [],
    elsewhere: string[] = [];
  try {
    const cov = readLcov(readFileSync(lcov, 'utf8'));
    for (const c of changes(values.base)) {
      const lines = cov.get(c.file);
      if (!lines) continue;
      if (OUT_OF_PROCESS.has(c.file)) {
        if (c.added.length) elsewhere.push(c.file);
        continue;
      }
      const missed: number[] = [];
      for (const { line } of c.added) {
        const hits = lines.get(line);
        if (hits === undefined) continue;
        measured++;
        if (hits > 0) covered++;
        else missed.push(line);
      }
      if (missed.length) misses.push(`  ${c.file}: ${ranges(missed)}`);
    }
  } catch (e) {
    console.error(`coverage-diff: could not run against ${values.base}: ${(e as Error).message.split('\n')[0]}`);
    process.exit(2);
  }
  if (!measured) {
    console.log(`coverage-diff: no new line the lcov measures, against ${values.base}`);
    process.exit(0);
  }
  const pct = (100 * covered) / measured,
    ok = pct >= min;
  console[ok ? 'log' : 'error'](
    `coverage-diff: ${covered}/${measured} new lines covered (${pct.toFixed(1)} %, minimum ${min} %) against ${values.base}${misses.length ? '; not covered:' : ''}`,
  );
  for (const m of misses) console[ok ? 'log' : 'error'](m);
  if (elsewhere.length) console.log(`coverage-diff: runs in another process, not measured here (CONSTRAINTS.md, E5): ${elsewhere.join(', ')}`);
  process.exit(ok ? 0 : 1);
}
