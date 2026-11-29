/**
 * The workspace's quality gates: the check's errors and each policy its laru.yaml declares (`policies`), each passed or
 * failed with what fails it. What a CI job holds a change to (`laru gate`, and `laru ci` around it), with its JUnit
 * report, its Markdown summary and the workspace's own pipeline file that runs it.
 */
import { diffCoverage, pct } from './codecoverage.ts';
import { junitXml } from './codetests.ts';
import { computeFindings } from './findings.ts';
import type { Graph } from './graph.ts';
import { loadKnowledge, type Knowledge } from './knowledge/store.ts';
import { checkWorkspace, type CheckResult } from './knowledge/write.ts';
import { lastAudit } from './vulns.ts';
import { VULN_LEVELS, type Workspace } from './workspace.ts';

/** A gate, a step of a CI job or a flow it played: passed or not, said in a line, and each thing that fails it. */
export interface Gate { name: string; ok: boolean; summary: string; failures: string[]; ms?: number; skipped?: boolean }

/** A vulnerability's severity against the levels a policy allows; one OSV gives no severity for counts as high. */
const RANK: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, UNKNOWN: 3, CRITICAL: 4, MALICIOUS: 5 };

/** The check's errors, then every policy the workspace declares, measured now (the vulnerabilities from the last audit). */
export async function gates(ws: Workspace, g: Graph | null): Promise<Gate[]> {
  const p = ws.policies ?? {}, out: Gate[] = [];
  const add = (name: string, failures: string[], pass: string, fail: string) => out.push({ name, ok: !failures.length, summary: failures.length ? fail : pass, failures });
  const check = await checkWorkspace(ws, g);
  const said = (i: CheckResult['issues'][number]) => `${i.id ?? i.path} ${i.at}: ${i.message}`;
  const errors = check.issues.filter((i) => i.level === 'error' && i.block !== 'policy').map(said);
  add('check', errors, `${check.pieces} pieces, no errors`, `${errors.length} errors in the documentation`);
  for (const [name, key, what] of [['documento', 'policy-documento', 'document'], ['hoja', 'policy-hoja', 'sheet']] as const) {
    if (p[name] === undefined) continue;
    const under = check.issues.filter((i) => i.key === key).map(said);
    add(name, under, `every ${what}'s note is ${p[name]} or more`, `${under.length} ${what}s under ${p[name]}`);
  }
  if (p.cobertura !== undefined) {
    const failures: string[] = [], bad: string[] = [], run: string[] = [];
    for (const r of ws.repos.filter((x) => x.source === 'git')) {
      try {
        const d = await diffCoverage(ws, r.name);
        if (d.lines.total) run.push(`${r.name} ${pct(d.lines)}%`);
        if (!d.below) continue;
        bad.push(r.name);
        failures.push(`${r.name}: its tests run ${pct(d.lines)}% of the ${d.lines.total} changed lines`, ...d.files.filter((f) => f.uncovered.length).map((f) => `${r.name}/${f.file}: lines ${f.uncovered.join(', ')} did not run`));
      } catch (e) { bad.push(r.name); failures.push(`${r.name}: ${(e as Error).message}`); }
    }
    add('cobertura', failures, run.length ? `changed lines run: ${run.join(', ')} (minimum ${p.cobertura}%)` : 'no changed line a coverage report counts', `${bad.join(', ')} under ${p.cobertura}% of the changed lines`);
  }
  if (p.vulnerabilidades !== undefined) {
    const a = lastAudit(ws), allowed = VULN_LEVELS.indexOf(p.vulnerabilidades);
    const over = a ? Object.entries(a.services).flatMap(([s, x]) => x.packages.flatMap((pk) => {
      const vs = pk.vulns.filter((v) => (RANK[v.severity] ?? RANK.UNKNOWN) > allowed);
      return vs.length ? [`${s}: ${pk.name} ${pk.version}${pk.direct ? '' : ' (transitive)'}: ${vs.map((v) => `${v.id} ${v.severity}${v.fixed ? `, fixed in ${v.fixed}` : ''}`).join('; ')}`] : [];
    })) : ['no audit yet: laru deps audit'];
    add('vulnerabilidades', over, `none above ${p.vulnerabilidades} (audited ${a?.at.slice(0, 10)})`, a ? `${over.length} libraries with one above ${p.vulnerabilidades}` : 'no audit yet');
  }
  if (p.secretos || p.inestables) {
    const open = (await computeFindings(ws, g, loadKnowledge(ws))).filter((f) => !f.accepted);
    const of = (...types: string[]) => open.filter((f) => types.includes(f.type)).map((f) => `${f.message} (${f.key})`);
    if (p.secretos) { const s = of('secret-in-code'); add('secretos', s, 'no secret written in the code', `${s.length} secrets written in the code`); }
    if (p.inestables) { const u = of('test-unstable', 'flow-unstable'); add('inestables', u, 'no unstable test or flow', `${u.length} unstable tests or flows`); }
  }
  return out;
}

/** What a CI job did: its steps (sync, map, audit, the env), the gates, and the flows it played on its env. */
export interface CiReport { title: string; steps: Gate[]; gates: Gate[]; flows: Gate[]; env?: string }
export const ciPassed = (r: CiReport) => [...r.steps, ...r.gates, ...r.flows].every((c) => c.ok || c.skipped);

type FlowResult = { status: string; ms?: number; steps?: number; failedStep?: number; cachedFrom?: string };
/** Each flow a run played as a case: one that passed before with the same inputs passes; a failure says where to look. */
export const ciFlows = (run: { id: string; results: Record<string, FlowResult> }): Gate[] => Object.entries(run.results).map(([flow, x]) => ({
  name: flow, ok: x.status === 'passed' || x.status === 'cached', ...(x.status === 'skipped' ? { skipped: true } : {}), ...(x.ms !== undefined ? { ms: x.ms } : {}),
  summary: x.status === 'cached' ? `passed before with the same inputs (run ${x.cachedFrom})` : `${x.status}${x.failedStep ? ` at step ${x.failedStep} of ${x.steps}` : ''}`,
  failures: x.status === 'failed' || x.status === 'error' ? [`its evidence: laru runs show ${run.id} --flow ${flow}`] : [],
}));

const MAX = 50;
const capped = (xs: string[]) => (xs.length > MAX ? [...xs.slice(0, MAX), `… ${xs.length - MAX} more`] : xs);

/** The job as a JUnit report, one case per step, gate and flow, for the CI's own test view. */
export const ciJunit = (r: CiReport, at?: number) => junitXml((['steps', 'gates', 'flows'] as const).flatMap((s) => r[s].map((c) => ({
  classname: s, name: c.name, ms: c.ms, status: c.skipped ? ('skipped' as const) : c.ok ? ('passed' as const) : ('failed' as const), message: [c.summary, ...capped(c.failures)].join('; '),
}))), at);

const md = (s: string) => s.replace(/\n/g, ' ').replace(/</g, '&lt;');
/** The job in Markdown, for `$GITHUB_STEP_SUMMARY` or a merge request: a table per part, then what fails each failing one. */
export function ciSummary(r: CiReport): string {
  const mark = (c: Gate) => (c.skipped ? '·' : c.ok ? '✓' : '✕');
  const table = (head: string, rows: Gate[]) => (rows.length ? [`| | ${head} | |`, '|:-:|---|---|', ...rows.map((c) => `| ${mark(c)} | ${c.name} | ${md(c.summary).replace(/\|/g, '\\|')} |`), ''] : []);
  return [
    `## Laru · ${md(r.title)}: ${ciPassed(r) ? 'passed' : 'failed'}`, '',
    ...table('Step', r.steps), ...table('Gate', r.gates), ...table(`Flow${r.env ? ` on ${r.env}` : ''}`, r.flows),
    ...[...r.steps, ...r.gates, ...r.flows].filter((c) => !c.ok && !c.skipped && c.failures.length).flatMap((c) => [`### ${c.name}`, '', ...capped(c.failures).map((f) => `- ${md(f)}`), '']),
  ].join('\n');
}

/** The env a CI job plays its flows on: the first of the workspace's envs a test plan's «Entornos y datos de prueba» names. */
export function planEnv(k: Pick<Knowledge, 'pieces'>, envs: string[]): string | undefined {
  const text = k.pieces.filter((p) => p.type === 'test-plan' && p.status !== 'deprecated').map((p) => String(p.fields.environments ?? '')).join('\n');
  return envs.find((e) => new RegExp(`(^|[^\\w-])${e}([^\\w-]|$)`, 'i').test(text)); // env names are kebab-case
}

export type CiTool = 'github' | 'gitlab';
/** Laru as its README installs it; its web interface is left unbuilt: a CI job has no screen. */
const LARU_GIT = 'https://github.com/sahernandezz/laru.git';
const PRIVATE = (how: string) => `The projects are cloned by \`laru sync\`; a private one needs git to have a token, e.g.\n${how}`;
const comment = (text: string, indent: string) => text.split('\n').map((l) => `${indent}# ${l}`.trimEnd()).join('\n');

/**
 * The workspace's own pipeline (never a project's): Node 24, Laru installed as its README says, and `laru ci`, with the
 * env its test plans name to play the flows a change affects. `dir` is the workspace's folder in its git, `branch` the
 * one a push to checks.
 */
export function ciPipeline(o: { tool: CiTool; env?: string; branch: string; dir: string }): { file: string; text: string } {
  const at = o.dir ? ` -C "${o.dir}"` : '';
  const head = (flag: string) => comment(`Laru's pipeline for this workspace, written by \`laru ci init --${flag}\`: the documentation checked and the quality gates\nof laru.yaml (policies)${o.env ? `, and the flows a change affects played on the env ${o.env}` : ''}. It is yours to change.`, '');
  if (o.tool === 'github') {
    const play = o.env ? ` --env ${o.env} --yes --base "\${{ github.event.pull_request.base.sha || github.event.before }}"` : '';
    return {
      file: '.github/workflows/laru.yml',
      text: `${head('github')}
name: laru

on:
  pull_request:
  push:
    branches: [${JSON.stringify(o.branch)}]

permissions:
  contents: read

concurrency:
  group: laru-\${{ github.ref }}
  cancel-in-progress: true

jobs:
  laru:
    runs-on: ubuntu-latest
    timeout-minutes: 60
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: pnpm/action-setup@v4
        with:
          version: 10
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - name: install Laru
        run: |
          git clone --depth 1 ${LARU_GIT} "$RUNNER_TEMP/laru"
          cd "$RUNNER_TEMP/laru"
          pnpm install --frozen-lockfile
          pnpm --dir apps/cli link --global${o.env ? '\n          pnpm exec playwright install --with-deps chromium' : ''}
${comment(PRIVATE('  git config --global url."https://x-access-token:${{ secrets.LARU_REPOS_TOKEN }}@github.com/".insteadOf "https://github.com/"'), '      ')}
      - name: laru ci
        run: laru${at} ci${play} --junit laru-junit.xml --summary "$GITHUB_STEP_SUMMARY"
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: laru-junit
          path: laru-junit.xml
`,
    };
  }
  const play = o.env ? ` --env ${o.env} --yes --base "\${CI_MERGE_REQUEST_DIFF_BASE_SHA:-$CI_COMMIT_BEFORE_SHA}"` : '';
  return {
    file: '.gitlab-ci.yml',
    text: `${head('gitlab')}
laru:
${o.env ? comment('The env runs in Docker on the machine of the job and Laru reaches it on localhost, which a docker:dind service does\nnot give: a shell runner with Node 24, pnpm 10, Docker and Chromium\'s libraries runs this job.', '  ') : '  image: node:24'}
  variables:
    GIT_DEPTH: "0"
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  script:
    - export PNPM_HOME="$HOME/.local/share/pnpm" PATH="$HOME/.local/share/pnpm:$PATH"${o.env ? '' : '\n    - corepack enable'}
    - LARU_SRC="$(mktemp -d)/laru" && git clone --depth 1 ${LARU_GIT} "$LARU_SRC"
    - (cd "$LARU_SRC" && pnpm install --frozen-lockfile && pnpm --dir apps/cli link --global${o.env ? ' && pnpm exec playwright install chromium' : ''})
${comment(PRIVATE('  git config --global url."https://gitlab-ci-token:${CI_JOB_TOKEN}@gitlab.com/".insteadOf "https://gitlab.com/"'), '    ')}
    - laru${at} ci${play} --junit laru-junit.xml --summary laru-summary.md
  artifacts:
    when: always
    paths: [laru-summary.md]
    reports:
      junit: laru-junit.xml
`,
  };
}
