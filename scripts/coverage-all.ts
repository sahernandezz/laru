#!/usr/bin/env node
/**
 * Real coverage (CONSTRAINTS.md, «Cobertura real»): the lcov of the test run plus every `src/**` file of packages/ and
 * apps/ that no test loaded, each line of it counted as not covered (as Node counts a loaded file: every line).
 * `node scripts/coverage-all.ts coverage/lcov.info --min-total=67 --min-web=35`. Exit 0 met, 1 under a minimum, 2 it
 * could not run.
 */
import { existsSync, globSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { readLcov } from './coverage-diff.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { 'min-total': { type: 'string', default: '0' }, 'min-web': { type: 'string', default: '0' } },
});
const [lcov] = positionals,
  minTotal = Number(values['min-total']),
  minWeb = Number(values['min-web']);
if (!lcov || !existsSync(lcov) || Number.isNaN(minTotal) || Number.isNaN(minWeb)) {
  console.error(
    'coverage-all: usage: coverage-all.ts <lcov.info> [--min-total=<percent>] [--min-web=<percent>] (is the lcov there?)',
  );
  process.exit(2);
}
const cov = readLcov(readFileSync(lcov, 'utf8'));
const sum = { total: { lines: 0, hit: 0, unloaded: 0 }, web: { lines: 0, hit: 0, unloaded: 0 } };
const add = (file: string, lines: number, hit: number, unloaded: boolean) => {
  for (const s of file.startsWith('apps/web/') ? [sum.total, sum.web] : [sum.total]) {
    s.lines += lines;
    s.hit += hit;
    if (unloaded) s.unloaded++;
  }
};
for (const [file, lines] of cov) add(file, lines.size, [...lines.values()].filter((h) => h > 0).length, false);
for (const file of globSync(['packages/*/src/**/*.{ts,tsx}', 'apps/*/src/**/*.{ts,tsx}']).sort()) {
  if (file.endsWith('.d.ts') || cov.has(file)) continue;
  const text = readFileSync(file, 'utf8');
  add(file, text.replace(/\n$/, '').split('\n').length, 0, true);
}
if (!sum.total.lines) {
  console.error(`coverage-all: no line in ${lcov} nor in src/`);
  process.exit(2);
}
const pct = (s: { lines: number; hit: number }) => (s.lines ? (100 * s.hit) / s.lines : 0);
let ok = true;
for (const [name, s, min] of [
  ['total', sum.total, minTotal],
  ['web', sum.web, minWeb],
] as const) {
  const p = pct(s),
    met = p >= min;
  ok &&= met;
  console[met ? 'log' : 'error'](
    `coverage-all: ${name} ${p.toFixed(1)} % of ${s.lines} lines (files no test loads: ${s.unloaded}), minimum ${min} %`,
  );
}
process.exit(ok ? 0 : 1);
