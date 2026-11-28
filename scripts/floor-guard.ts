#!/usr/bin/env node
/**
 * The floor of CONSTRAINTS.md («El mínimo») on the change: the diff from its merge base with `--base` (default
 * origin/main) to the working tree, added and removed lines, untracked files included. Exit 0 clean, 1 a move that
 * lowers the bar, 2 it could not run (never read a 2 as a 0). It names the rule and the place, never a secret.
 * ponytail: line regexes, not a parser: it catches the cheap roads to green, not a change bent on hiding.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { changes, mergeBase, type FileChange } from './changed.ts';

// The guard and its test spell out what they look for; mask.test.ts holds the fake secrets of the masking tests (E3).
const SELF = new Set(['scripts/floor-guard.ts', 'scripts/test/floor-guard.test.ts']);
const SECRET_DATA = 'packages/trace/test/mask.test.ts';

const SUPPRESSION =
  /@ts-ignore|@ts-nocheck|@ts-expect-error|biome-ignore|istanbul ignore|c8 ignore|node:coverage (?:ignore|disable)|nosemgrep|gitleaks:allow|Stryker disable/;
const ESLINT_DISABLE = /eslint-disable/,
  WITH_REASON = /eslint-disable.*\s--\s*\S/;
const NOT_IMPLEMENTED = /throw new \w*Error\(.*not implemented/i;
const EMPTY_CATCH = /\bcatch\s*(?:\([^()]*\))?\s*\{\s*\}|\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*\{\s*\}\s*\)/;
const TODO = /\b(?:TODO|FIXME)\b/,
  ISSUE = /#\d+|\/issues\/\d+/;
const SKIP = /\.(?:skip|only|todo)\s*\(|[{,]\s*(?:only|todo)\s*:/,
  SKIP_OPTION = /[{,]\s*skip\s*:/,
  GATE = /from\s+['"][^'"]*\/guard\.ts['"]/;
const ASSERTION = /\bassert(?:\.\w+)*\s*\(|\bexpect\s*\(/g;
const SECRET =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{36,}|\bgithub_pat_\w{22,}|\bxox[abposr]-[A-Za-z0-9-]{10,}|\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}|\bAIza[0-9A-Za-z_-]{35}|\b[rs]k_live_[0-9A-Za-z]{20,}|\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g;

const isTest = (f: string) => /(^|\/)test\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(f);
const isDoc = (f: string) => f.endsWith('.md');
const redact = (s: string) => s.replace(SECRET, '[redacted]').trim().slice(0, 140);

type Finding = { rule: string; at: string; text?: string };

/** The file as it was at `rev`, or undefined when it did not exist there. */
function atRev(rev: string, file: string): string | undefined {
  try {
    return execFileSync('git', ['show', `${rev}:${file}`], {
      encoding: 'utf8',
      maxBuffer: 1 << 30,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return undefined;
  }
}

/** Lines in the change that silence a check, leave work half done, skip a test or carry a secret. */
function lineRules(c: FileChange, findings: Finding[]) {
  const code = !isDoc(c.file),
    test = isTest(c.file);
  const gated = test && existsSync(c.file) && GATE.test(readFileSync(c.file, 'utf8'));
  for (const { line, text } of c.added) {
    const at = `${c.file}:${line}`,
      flag = (rule: string) => findings.push({ rule, at, text: redact(text) });
    if (c.file !== SECRET_DATA && text.match(SECRET)) findings.push({ rule: 'secret', at });
    if (!code) continue;
    if (SUPPRESSION.test(text) || (ESLINT_DISABLE.test(text) && !WITH_REASON.test(text))) flag('silenced-check');
    if (NOT_IMPLEMENTED.test(text) || EMPTY_CATCH.test(text) || (TODO.test(text) && !ISSUE.test(text)))
      flag('unfinished-work');
    if (test && (SKIP.test(text) || (SKIP_OPTION.test(text) && !gated))) flag('test-skipped');
  }
  if (test && c.deleted && /\.test\.[cm]?[jt]sx?$/.test(c.file)) findings.push({ rule: 'test-deleted', at: c.file });
  const count = (lines: string[]) => lines.reduce((n, l) => n + (l.match(ASSERTION)?.length ?? 0), 0);
  if (test && !c.deleted) {
    const lost = count(c.removed) - count(c.added.map((a) => a.text));
    if (lost > 0) findings.push({ rule: 'assertion-removed', at: c.file, text: `${lost} fewer assertion(s)` });
  }
}

/** A bulk suppression file (ESLint's, dependency-cruiser's) that grew: a new violation frozen instead of fixed. */
function baselines(rev: string, findings: Finding[]) {
  const json = (s: string | undefined) => (s === undefined ? undefined : (JSON.parse(s) as unknown));
  const was = json(atRev(rev, 'eslint-suppressions.json')) as
    Record<string, Record<string, { count: number }>> | undefined;
  if (was && existsSync('eslint-suppressions.json')) {
    const now = JSON.parse(readFileSync('eslint-suppressions.json', 'utf8')) as typeof was;
    for (const [file, rules] of Object.entries(now))
      for (const [rule, { count }] of Object.entries(rules)) {
        if (count > (was[file]?.[rule]?.count ?? 0))
          findings.push({ rule: 'suppression-added', at: `eslint-suppressions.json: ${file}`, text: rule });
      }
  }
  type Known = { rule: { name: string }; from: string; to: string };
  const known = json(atRev(rev, '.dependency-cruiser-known-violations.json')) as Known[] | undefined;
  if (known && existsSync('.dependency-cruiser-known-violations.json')) {
    const key = (v: Known) => `${v.rule.name} ${v.from} -> ${v.to}`,
      before = new Set(known.map(key));
    for (const v of JSON.parse(readFileSync('.dependency-cruiser-known-violations.json', 'utf8')) as Known[]) {
      if (!before.has(key(v)))
        findings.push({ rule: 'suppression-added', at: '.dependency-cruiser-known-violations.json', text: key(v) });
    }
  }
}

/** CONSTRAINTS.md made easier: a threshold moved the weak way, a floor rule gone, a new exception. */
function constraints(rev: string, c: FileChange | undefined, findings: Finding[]) {
  const was = atRev(rev, 'CONSTRAINTS.md');
  if (!was || !c) return; // a new standard is reviewed whole
  const nums = (s: string) =>
    (s.replace(/(\d)\.(?=\d{3}\b)/g, '$1').match(/\d+(?:,\d+)?/g) ?? []).map((n) => Number(n.replace(',', '.')));
  const key = (s: string) => (s.startsWith('|') ? s.split('|')[1] : s.split(':')[0]).trim();
  // the lower the better: a budget (<, ≤), a cap («más de»), a metric that goes down, an exception's expiry
  const lowerIsBetter = (s: string) => /[<≤]|más de|\|\s*baja\s*\||\|\s*no sube|^\|\s*E\d+\s*\|/.test(s);
  for (const r of c.removed) {
    const a = c.added.find((x) => key(x.text) && key(x.text) === key(r));
    if (!a) continue;
    const before = nums(r),
      after = nums(a.text);
    if (after.some((n, i) => i < before.length && (lowerIsBetter(r) ? n > before[i] : n < before[i])))
      findings.push({ rule: 'threshold-lowered', at: `CONSTRAINTS.md:${a.line}`, text: redact(a.text) });
  }
  const floor = (s: string) =>
    (/## El mínimo[^]*?(?=\n## )/.exec(s)?.[0] ?? '').split('\n').filter((l) => l.startsWith('- ')).length;
  if (existsSync('CONSTRAINTS.md') && floor(readFileSync('CONSTRAINTS.md', 'utf8')) < floor(was))
    findings.push({ rule: 'floor-rule-removed', at: 'CONSTRAINTS.md' });
  for (const a of c.added) {
    const id = /^\|\s*(E\d+)\s*\|/.exec(a.text)?.[1];
    if (id && !new RegExp(`^\\|\\s*${id}\\s*\\|`, 'm').test(was))
      findings.push({ rule: 'new-exception', at: `CONSTRAINTS.md:${a.line}`, text: id });
  }
}

const { values } = parseArgs({ options: { base: { type: 'string', default: 'origin/main' } } });
let findings: Finding[] = [];
try {
  const rev = mergeBase(values.base),
    all = changes(values.base);
  for (const c of all) if (!SELF.has(c.file)) lineRules(c, findings);
  baselines(rev, findings);
  constraints(
    rev,
    all.find((c) => c.file === 'CONSTRAINTS.md'),
    findings,
  );
  // a test made easier on purpose says why in a commit message that names its file
  const said = execFileSync('git', ['log', '--format=%B', `${rev}..HEAD`], { encoding: 'utf8', maxBuffer: 1 << 30 });
  findings = findings.filter(
    (f) => !/^(test-|assertion-)/.test(f.rule) || !said.includes(basename(f.at.split(':')[0])),
  );
} catch (e) {
  console.error(`floor-guard: could not run against ${values.base}: ${(e as Error).message.split('\n')[0]}`);
  process.exit(2);
}
if (!findings.length) {
  console.log(`floor-guard: clean against ${values.base}`);
  process.exit(0);
}
console.error(`floor-guard: ${findings.length} move(s) that lower the bar (CONSTRAINTS.md, «El mínimo»):`);
for (const f of findings) console.error(`  [${f.rule}] ${f.at}${f.text ? `  ${f.text}` : ''}`);
console.error(
  'Fix the code, give an eslint-disable its `-- reason`, or route it through an exception of CONSTRAINTS.md in its own change.',
);
process.exit(1);
