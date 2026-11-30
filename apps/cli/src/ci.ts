/** `laru gate` and `laru ci`: the workspace's quality gates, and one command with no screen for a CI job around them. */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import {
  auditWorkspace, changesFromWorktrees, CI_TOOLS, ciFlows, ciJunit, ciPassed, ciPipelineFile, ciSummary, gates, git, impact, loadGraph, loadKnowledge, refreshMap, syncRepos, workspaceChanges,
  type CiReport, type Gate, type Graph, type Workspace,
} from '@laru/core';
import { exportRunEvidence, listEnvs, listFlows, runFlows, ScenarioConfirm } from '@laru/runtime';
import { VERSION } from './version.ts';

const FLAGS = CI_TOOLS.map((t) => `--${t}`).join('|');

type Out = { log: (s: string) => void; err: (s: string) => void };
type Opts = Record<string, string | boolean | undefined>;

const line = (c: Gate) => `${c.skipped ? '·' : c.ok ? '✓' : '✕'} ${c.name.padEnd(17)} ${c.summary}`;
const print = (io: Out, c: Gate) => { io.log(line(c)); if (!c.ok && !c.skipped) for (const f of c.failures.slice(0, 20)) io.log(`    ${f}`); };
const graphOf = (w: Workspace): Graph | null => { try { return loadGraph(w); } catch { return null; /* no map yet: what needs it says so */ } };

/** The workspace's files a CI run changed since `base`; null when that commit cannot be read (a first push, a shallow clone): then every flow plays. */
async function committed(w: Workspace, base: string): Promise<string[] | null> {
  if (/^0*$/.test(base)) return null;
  const out = await git(w.root, ['diff', '--name-only', '--relative', `${base}...HEAD`]).catch(() => null);
  return out === null ? null : out.split('\n').filter(Boolean);
}

export async function ciCommand(cmd: string, args: string[], o: Opts, ws: () => Workspace, io: Out, cwd: string): Promise<number> {
  const w = ws();
  if (cmd === 'gate') {
    const r = await gates(w, graphOf(w));
    if (o.json) io.log(JSON.stringify(r, null, 2)); else for (const c of r) print(io, c);
    // the pipeline's last step: its verdict in the CI's test view, and after what laru ci said in the summary
    const report: CiReport = { title: `${w.title} · gates`, steps: [], gates: r, flows: [] };
    write(o, cwd, 'junit', () => ciJunit(report));
    write(o, cwd, 'summary', () => `\n${ciSummary(report)}`, true);
    return ciPassed(report) ? 0 : 1;
  }
  if (args[0] === 'init') return init(w, o, io);
  if (args.length) { io.err(`usage: laru ci [--env <env> [--yes] [--base <commit>] [--evidence <dir>]] [--junit <file>] [--summary <file>] [--no-gates] | ci init ${FLAGS} [--force] | ci status [--json] | ci local <repo> [--file <pipeline file>] [--job <id>]`); return 2; }

  const report: CiReport = { title: w.title, steps: [], gates: [], flows: [], ...(o.env ? { env: String(o.env) } : {}) };
  const step = async (name: string, fn: () => Promise<string | Pick<Gate, 'summary' | 'failures'>>) => {
    const t0 = Date.now();
    try { const r = await fn(); const x = typeof r === 'string' ? { summary: r, failures: [] } : r; report.steps.push({ name, ok: !x.failures.length, ...x, ms: Date.now() - t0 }); }
    catch (e) { const m = (e as Error).message; report.steps.push({ name, ok: false, summary: m.split('\n')[0], failures: [m], ms: Date.now() - t0 }); }
    print(io, report.steps.at(-1)!);
  };
  await step('sync', async () => {
    const st = await syncRepos(w, { fetch: true }), bad = st.filter((r) => r.problem);
    return { summary: `${st.length - bad.length} of ${st.length} projects ready`, failures: bad.map((r) => `${r.name}: ${r.problem}`) };
  });
  await step('map', async () => { const { map, ms } = await refreshMap(w); return `${map.nodes.length} nodes and ${map.facts.length} facts in ${ms} ms`; });
  const g = graphOf(w);
  if (w.policies?.vulnerabilidades !== undefined && g) await step('audit', async () => {
    const a = await auditWorkspace(w, g), s = Object.values(a.services);
    return `${s.reduce((n, x) => n + x.checked, 0)} libraries of ${s.length} services against OSV`;
  });
  if (report.env) {
    const env = report.env, all = listFlows(w).filter((f) => f.exists).map((f) => f.slug);
    const since = typeof o.base === 'string' ? await committed(w, o.base) : [];
    const changes = g ? await changesFromWorktrees(w) : [];
    const flows = !g || since === null ? all : impact(w, g, loadKnowledge(w), changes, [...(await workspaceChanges(w)), ...since]).flows.map((f) => f.id.replace(/^flow:/, '')).filter((f) => all.includes(f));
    if (!flows.length) { report.steps.push({ name: 'flows', ok: true, skipped: true, summary: `no flow the change affects: ${env} not brought up`, failures: [] }); print(io, report.steps.at(-1)!); }
    else await step('flows', async () => {
      const r = await runFlows(w, { env, flows, worktree: changes.length > 0, confirm: Boolean(o.yes) })
        .catch((e) => { throw e instanceof ScenarioConfirm ? new Error(`${e.message}\nTo go ahead: laru ci --yes`) : e; });
      // the run stays on this machine: a CI job keeps a masked copy of each failure for its artifact
      const saved: Record<string, string> = {};
      if (typeof o.evidence === 'string') for (const [flow, x] of Object.entries(r.results)) {
        const dir = x.status === 'failed' || x.status === 'error' ? exportRunEvidence(w, r.id, flow, resolve(cwd, o.evidence)) : undefined;
        if (dir) saved[flow] = relative(cwd, dir).split(sep).join('/');
      }
      report.flows = ciFlows(r, saved);
      for (const c of report.flows) print(io, c);
      return { summary: `${flows.length} flows on ${env}, run ${r.id}: ${r.status}`, failures: r.status === 'error' ? [r.error ?? 'the run ended in an error'] : [] };
    });
  }

  // the gates last: what the flows just played measured (their pages, their screenshots, their flips) counts. A pipeline
  // that measures more after this leaves them to its laru gate (--no-gates): what an agent kept of a build before is no gate
  if (!o['no-gates']) {
    report.gates = await gates(w, g);
    for (const c of report.gates) print(io, c);
  }
  write(o, cwd, 'junit', () => ciJunit(report));
  write(o, cwd, 'summary', () => ciSummary(report));
  const failed = [...report.steps, ...report.gates, ...report.flows].filter((c) => !c.ok && !c.skipped).map((c) => c.name);
  io.log(`\nlaru ci ${failed.length ? `failed: ${failed.join(', ')}` : 'passed'}`);
  return ciPassed(report) ? 0 : 1;
}

/** A report to the file its flag names, if one does; `append`, after what is there (a step summary gathers several). */
function write(o: Opts, cwd: string, flag: 'junit' | 'summary', text: () => string, append = false) {
  if (typeof o[flag] !== 'string') return;
  const file = resolve(cwd, o[flag]);
  mkdirSync(dirname(file), { recursive: true });
  (append ? appendFileSync : writeFileSync)(file, text());
}

/** Writes the workspace's own pipeline at the root of its git, never in a project's repo. */
async function init(w: Workspace, o: Opts, io: Out): Promise<number> {
  const tool = CI_TOOLS.find((t) => o[t]);
  if (!tool) { io.err(`usage: laru ci init ${FLAGS} [--env <env>] [--force]   the workspace's own pipeline, running laru ci and what its documentation asks`); return 2; }
  const p = await ciPipelineFile(w, loadKnowledge(w), { tool, ...(typeof o.env === 'string' ? { env: o.env } : {}), envs: listEnvs(w), version: VERSION });
  if (p.exists && !o.force) { io.err(`${p.file} already exists; --force writes it again`); return 1; }
  mkdirSync(dirname(p.path), { recursive: true });
  writeFileSync(p.path, p.text);
  io.log(`wrote ${p.path}: laru ci${p.env ? ` with the env ${p.env} its test plans name` : ', with no env (no test plan names one)'}, then laru gate. Commit it to the workspace's repo.`);
  return 0;
}
