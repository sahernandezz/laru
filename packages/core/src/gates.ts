/**
 * The workspace's quality gates: the check's errors and each policy its laru.yaml declares (`policies`), each passed or
 * failed with what fails it. What a CI job holds a change to (`laru gate`, and `laru ci` around it), with its JUnit
 * report, its Markdown summary and the workspace's own pipeline file that runs it.
 */
import { existsSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { changeText, openApiChanges, pieceChanges, type ContractDiff } from './breaking.ts';
import { diffCoverage, laruCoverage, pct, repoCoverage } from './codecoverage.ts';
import { junitXml, readHistory } from './codetests.ts';
import { contractReports } from './contracttests.ts';
import { acceptedRisks, computeFindings, lastTraces, loadAccepted, runIndex, type Finding } from './findings.ts';
import { git } from './git.ts';
import type { Graph } from './graph.ts';
import type { Row } from './knowledge/piece.ts';
import { loadContrast, loadLine } from './knowledge/loadplan.ts';
import { sloContrast, sloLine } from './knowledge/slo.ts';
import { loadKnowledge, type Knowledge } from './knowledge/store.ts';
import { checkWorkspace, type CheckResult } from './knowledge/write.ts';
import { levelsOf } from './knowledge/testplan.ts';
import { mutationLines, repoMutation } from './mutation.ts';
import { securityContext, securityInputs } from './security.ts';
import type { PipelineTool } from './pipelines.ts';
import { lastVisual } from './visual.ts';
import { lastAudit, lastImageAudit, type ImageScan } from './vulns.ts';
import { VITALS } from './webquality.ts';
import { VULN_LEVELS, WorkspaceError, type Workspace } from './workspace.ts';

/**
 * A gate, a step of a CI job or a flow it played: passed or not, said in a line, and each thing that fails it. A gate
 * with nothing to measure is `skipped`, `unmeasured` naming why for the web (`no-report`, `no-history`…).
 */
export interface Gate { name: string; ok: boolean; summary: string; failures: string[]; ms?: number; skipped?: boolean; unmeasured?: string }

/** A vulnerability's severity against the levels a policy allows; one OSV gives no severity for counts as high. */
const RANK: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, UNKNOWN: 3, CRITICAL: 4, MALICIOUS: 5 };

/** Whether a flow or a test file has the 3 results that 2 changes of result take: a fresh CI machine has none to tell. */
export const enoughHistory = (ws: Workspace) => {
  const n = new Map<string, number>(), third = (k: string) => n.set(k, (n.get(k) ?? 0) + 1).get(k)! >= 3;
  return runIndex(ws).some((r) => (r.status === 'passed' || r.status === 'failed') && third(`flow ${r.flow}`)) || readHistory(ws).some((r) => third(`${r.file} ${r.hash}`));
};

/** The check's errors, then every policy the workspace declares, measured now from what Laru kept here (audits, runs, reports). */
export async function gates(ws: Workspace, g: Graph | null): Promise<Gate[]> {
  const p = ws.policies ?? {}, out: Gate[] = [], k = loadKnowledge(ws);
  const add = (name: string, failures: string[], pass: string, fail: string) => out.push({ name, ok: !failures.length, summary: failures.length ? fail : pass, failures });
  // A declared policy with nothing to measure here is said so, not passed: a CI job has no coverage report nor run history.
  const unmeasured = (name: string, key: string, why: string) => out.push({ name, ok: true, skipped: true, unmeasured: key, summary: `not measured: ${why}`, failures: [] });
  const check = await checkWorkspace(ws, g);
  const said = (i: CheckResult['issues'][number]) => `${i.id ?? i.path} ${i.at}: ${i.message}`;
  const errors = check.issues.filter((i) => i.level === 'error' && i.block !== 'policy').map(said);
  add('check', errors, `${check.pieces} pieces, no errors`, `${errors.length} errors in the documentation`);
  for (const [name, key, what] of [['documento', 'policy-documento', 'document'], ['hoja', 'policy-hoja', 'sheet']] as const) {
    if (p[name] === undefined) continue;
    const under = check.issues.filter((i) => i.key === key).map(said);
    add(name, under, `every ${what}'s note is ${p[name]} or more`, `${under.length} ${what}s under ${p[name]}`);
  }
  const git = ws.repos.filter((x) => x.source === 'git');
  if (p.cobertura !== undefined) {
    const failures: string[] = [], bad: string[] = [], run: string[] = [];
    for (const r of git) {
      try {
        const d = await diffCoverage(ws, r.name);
        if (d.lines.total) run.push(`${r.name} ${pct(d.lines)}%`);
        if (!d.below) continue;
        bad.push(r.name);
        failures.push(`${r.name}: its tests run ${pct(d.lines)}% of the ${d.lines.total} changed lines`, ...d.files.filter((f) => f.uncovered.length).map((f) => `${r.name}/${f.file}: lines ${f.uncovered.join(', ')} did not run`));
      } catch (e) { bad.push(r.name); failures.push(`${r.name}: ${(e as Error).message}`); }
    }
    const reports = () => git.some((r) => ws.checkouts[r.name] && repoCoverage(r.name, ws.checkouts[r.name], laruCoverage(ws, r.name)).reports.length);
    if (failures.length || run.length) add('cobertura', failures, `changed lines run: ${run.join(', ')} (minimum ${p.cobertura}%)`, `${bad.join(', ')} under ${p.cobertura}% of the changed lines`);
    else if (reports()) unmeasured('cobertura', 'no-changed-lines', 'no changed line a coverage report counts');
    else unmeasured('cobertura', 'no-report', 'no coverage report (the projects\' tests have not run here: laru tests coverage <repo>)');
  }
  if (p.mutacion !== undefined) {
    const ms = git.map((r) => repoMutation(ws, r.name)).filter((m) => m.score !== undefined), low = ms.filter((m) => m.below);
    if (!ms.length) unmeasured('mutacion', 'no-mutation', 'no mutation testing has run here (laru tests mutation <repo>)');
    else add('mutacion', low.flatMap((m) => { const [all, ...rest] = mutationLines(m); return [`${m.repo}: ${all}`, ...rest.filter((l) => l.startsWith('  - ')).map((l) => `${m.repo}: ${l.slice(4)}`)]; }),
      `mutants killed: ${ms.map((m) => `${m.repo} ${m.score}%`).join(', ')} (minimum ${p.mutacion}%)`, `${low.map((m) => m.repo).join(', ')} under ${p.mutacion}% of their mutants killed`);
  }
  if (p.vulnerabilidades !== undefined) {
    const a = lastAudit(ws), allowed = VULN_LEVELS.indexOf(p.vulnerabilidades);
    const over = a ? Object.entries(a.services).flatMap(([s, x]) => x.packages.flatMap((pk) => {
      const vs = pk.vulns.filter((v) => (RANK[v.severity] ?? RANK.UNKNOWN) > allowed);
      return vs.length ? [`${s}: ${pk.name} ${pk.version}${pk.direct ? '' : ' (transitive)'}: ${vs.map((v) => `${v.id} ${v.severity}${v.fixed ? `, fixed in ${v.fixed}` : ''}`).join('; ')}`] : [];
    })) : ['no audit yet: laru deps audit'];
    add('vulnerabilidades', over, `none above ${p.vulnerabilidades} (audited ${a?.at.slice(0, 10)})`, a ? `${over.length} libraries with one above ${p.vulnerabilidades}` : 'no audit yet');
  }
  if (p.imagenes !== undefined) {
    // an image two envs build is scanned once: said once, with both
    const allowed = VULN_LEVELS.indexOf(p.imagenes), images = new Map<string, { at: string[]; scan: ImageScan }>();
    for (const [env, s] of Object.entries(lastImageAudit(ws)?.envs ?? {})) for (const [svc, x] of Object.entries(s)) {
      if (x.error) continue;
      const id = `${x.image} ${x.digest ?? ''}`;
      images.set(id, { at: [...(images.get(id)?.at ?? []), `${env} ${svc}`], scan: x });
    }
    const over = [...images.values()].flatMap(({ at, scan: x }) => {
      const vs = x.vulns.filter((v) => (RANK[v.severity] ?? RANK.UNKNOWN) > allowed);
      return vs.length ? [`${at.join(', ')} (${x.image}): ${vs.length} above ${p.imagenes}: ${vs.slice(0, 5).map((v) => `${v.id} ${v.severity} in ${v.pkg} ${v.version}${v.fixed ? `, fixed in ${v.fixed}` : ''}`).join('; ')}${vs.length > 5 ? '; …' : ''}`] : [];
    });
    if (!images.size) unmeasured('imagenes', 'no-image', lastImageAudit(ws) ? 'no image could be scanned here (each is built by laru up)' : 'no image audit yet (laru images audit <env>)');
    else add('imagenes', over, `none above ${p.imagenes} in ${images.size} images`, `${over.length} images with one above ${p.imagenes}`);
  }
  // What the findings say (the last runs' traces, their screenshots, the contracts tested, the secrets in the code), computed
  // once when a policy asks; a type ending in - is a family (dast-).
  let found: Finding[] | undefined, played: ReturnType<typeof lastTraces> | undefined;
  const every = async () => (found ??= await computeFindings(ws, g, k));
  const open = async (...types: string[]) => (await every()).filter((f) => !f.accepted && types.some((t) => (t.endsWith('-') ? f.type.startsWith(t) : f.type === t))).map((f) => `${f.message} (${f.key})`);
  const traces = () => (played ??= lastTraces(ws));
  if (p.secretos) { const s = await open('secret-in-code'); add('secretos', s, 'no secret written in the code', `${s.length} secrets written in the code`); }
  if (p.inestables) {
    const u = await open('test-unstable', 'flow-unstable');
    if (!u.length && !enoughHistory(ws)) unmeasured('inestables', 'no-history', 'no flow or test has run here the 3 times that tell one that flips');
    else add('inestables', u, 'no unstable test or flow', `${u.length} unstable tests or flows`);
  }
  if (p.visual !== undefined) {
    const compared = k.pieces.filter((x) => x.type === 'flow' && lastVisual(ws, x.dir, x.id.replace(/^flow:/, '')));
    if (!compared.length) unmeasured('visual', 'no-visual', 'no flow with approved screenshots has played here since they were approved');
    else { const d = await open('visual-drift'); add('visual', d, `${compared.length} flows look as approved (up to ${p.visual}% of a step's pixels)`, `${d.length} flows look different from their approved screenshots`); }
  }
  for (const kind of ['a11y', ...VITALS] as const) {
    if (p[kind] === undefined) continue;
    const steps = traces().flatMap((t) => t.steps ?? []);
    if (!steps.some((s) => (kind === 'a11y' ? s.a11y : s.vitals?.[kind] !== undefined))) { unmeasured(kind, kind === 'a11y' ? 'no-axe' : 'no-vital', kind === 'a11y' ? 'no page of a flow went through axe-core here' : `no page of a flow measured its ${kind.toUpperCase()} here`); continue; }
    const bad = kind === 'a11y' ? await open('a11y-violation') : (await open('web-vital-over-budget')).filter((f) => f.endsWith(`:${kind})`));
    add(kind, bad, kind === 'a11y' ? `no axe-core violation above ${p.a11y}` : `every page's ${kind.toUpperCase()} within ${p[kind]}${kind === 'cls' ? '' : ' ms'}`, `${bad.length} flows over the budget`);
  }
  if (p.incompatibles) {
    // each contract against its last version: the pieces at the workspace's last tag, the OpenAPI files at their project's
    // only a contract compared counts: the summary names each, so one left uncompared (no tag) is not passed in silence
    const ds = [...pieceChanges(ws, k), ...ws.repos.map((r) => openApiChanges(ws, r.name)).filter((d): d is ContractDiff => !!d)];
    const broken = ds.flatMap((d) => d.changes.filter((c) => c.breaking).map((c) => `${d.id} (since ${d.since}): ${changeText(c)}`));
    if (ds.length) add('incompatibles', broken, `no breaking change since their last tag in ${ds.map((d) => d.id).join(', ')}`, `${broken.length} breaking changes in the contracts since their last tag`);
    else if (k.pieces.some((x) => x.type === 'contract')) unmeasured('incompatibles', 'no-tag', 'no contract has a last version to compare with (no tag)');
    else unmeasured('incompatibles', 'no-contract', 'no contract piece, nor an OpenAPI file in a project at its last tag');
  }
  if (p.carga) {
    const rows = k.pieces.filter((x) => x.type === 'test-plan').flatMap((tp) => loadContrast(ws, tp)), ran = rows.filter((r) => r.result);
    if (!ran.length) unmeasured('carga', rows.length ? 'no-load-run' : 'no-load-rows', rows.length ? 'no load row has run here (laru test load <env>)' : 'no test plan has «Carga» rows');
    else { const bad = ran.filter((r) => r.over.length || r.result!.error).map((r) => loadLine(r).slice(2)); add('carga', bad, `${ran.length} load rows within their budgets`, `${bad.length} load rows over their budget or failed`); }
  }
  if (p.slo) {
    const rs = k.pieces.filter((x) => x.type === 'infrastructure').flatMap((x) => sloContrast(ws, k, g, x)), seen = rs.filter((r) => r.got || r.load?.length);
    if (!seen.length) unmeasured('slo', rs.length ? 'no-slo-requests' : 'no-slo-rows', rs.length ? 'no request of the last runs reached what the SLOs measure' : 'no infrastructure piece has «SLO» rows');
    else { const bad = seen.filter((r) => r.breached.length || r.load?.some((l) => l.breached.length)).map((r) => sloLine(r).slice(2)); add('slo', bad, `${seen.length} SLOs held in the last runs`, `${bad.length} SLOs breached`); }
  }
  if (p.contratos) {
    if (!contractReports(ws).length) unmeasured('contratos', 'no-contract-run', 'no contract has been tested against an env here (laru test contracts <env>)');
    else { const b = await open('contract-broken'); add('contratos', b, 'every operation tested answers as its contract says', `${b.length} operations break their contract`); }
  }
  if (p.dast) {
    if (!traces().length) unmeasured('dast', 'no-flow-run', 'no flow has played here: passive DAST reads what the browser received');
    else { const d = await open('dast-'); add('dast', d, 'nothing the browser received from the application\'s services is a DAST finding', `${d.length} DAST findings`); }
  }
  if (p.asvs) {
    const a = securityContext(k, g, lastAudit(ws), await every(), undefined, await securityInputs(ws, k)).asvs!;
    const short = a.requirements.filter((r) => r.level <= p.asvs! && !['met', 'declared', 'not-applicable'].includes(r.state)).map((r) => `${r.id} (L${r.level}) ${r.title}: ${r.state === 'unknown' ? 'no evidence' : r.state}: ${r.why}`);
    add('asvs', short, `OWASP ASVS level ${a.level} reached among the ${a.requirements.length} requirements Laru checks or you declared`, `${short.length} requirements of ASVS level ${p.asvs} not met (level ${a.level} reached)`);
  }
  if (p.aceptados) {
    const risks = acceptedRisks(loadAccepted(ws), await every()), soon = risks.filter((r) => r.state === 'active' && (r.days ?? 99) <= 14);
    const bad = risks.filter((r) => r.state === 'expired' || r.state === 'incomplete').map((r) => `${r.key}: ${r.state === 'expired' ? `its acceptance expired on ${r.until}` : `accepted with no ${r.owner ? 'date' : r.until ? 'owner' : 'owner nor date'}`} (${r.reason})`);
    add('aceptados', bad, `${risks.filter((r) => r.state === 'active').length} risks accepted, each with its owner and date${soon.length ? `; ${soon.length} expire within 14 days` : ''}`, `${bad.length} accepted risks expired or with no owner or date`);
  }
  return out;
}

/** What a CI job did: its steps (sync, map, audit, the env), the gates, and the flows it played on its env. */
export interface CiReport { title: string; steps: Gate[]; gates: Gate[]; flows: Gate[]; env?: string }
export const ciPassed = (r: CiReport) => [...r.steps, ...r.gates, ...r.flows].every((c) => c.ok || c.skipped);

type FlowResult = { status: string; ms?: number; steps?: number; failedStep?: number; cachedFrom?: string };
/**
 * Each flow a run played as a case: one that passed before with the same inputs passes; a failure says where to look,
 * the masked copy `saved` names (a CI job's artifact) or else the run on this machine.
 */
export const ciFlows = (run: { id: string; results: Record<string, FlowResult> }, saved: Record<string, string> = {}): Gate[] => Object.entries(run.results).map(([flow, x]) => ({
  name: flow, ok: x.status === 'passed' || x.status === 'cached', ...(x.status === 'skipped' ? { skipped: true } : {}), ...(x.ms !== undefined ? { ms: x.ms } : {}),
  summary: x.status === 'cached' ? `passed before with the same inputs (run ${x.cachedFrom})` : `${x.status}${x.failedStep ? ` at step ${x.failedStep} of ${x.steps}` : ''}`,
  failures: x.status === 'failed' || x.status === 'error' ? [saved[flow] ? `its evidence, masked: ${saved[flow]}` : `its evidence: laru runs show ${run.id} --flow ${flow}`] : [],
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

export type CiTool = PipelineTool;
export const CI_TOOLS: CiTool[] = ['github', 'gitlab', 'jenkins', 'azure', 'bitbucket'];

/** A step of the pipeline after `laru ci`; one whose result a policy's gate holds (`policy`) does not stop the job: `laru gate` decides. */
export interface CiStep { name: string; run: string; policy?: string }
/**
 * What the workspace's documentation asks of its pipeline after `laru ci`: its contracts tested against the env (a test
 * plan asks the contract level), its test plans' «Carga» rows, the images' audit and the mutation testing (of what
 * laru.lock has not verified) its policies ask, and the breaking changes of its contracts; `laru gate` last, with
 * everything measured. `dir`: the workspace's folder in its git.
 */
export function ciSteps(ws: Pick<Workspace, 'repos' | 'policies'>, k: Pick<Knowledge, 'pieces'>, env: string | undefined, dir = ''): CiStep[] {
  const p = ws.policies ?? {}, laru = `laru${dir ? ` -C "${dir}"` : ''}`;
  const live = k.pieces.filter((x) => x.status !== 'deprecated'), plans = live.filter((x) => x.type === 'test-plan');
  const rows = (field: string) => plans.flatMap((x) => (x.fields[field] ?? []) as Row[]), contracts = live.some((x) => x.type === 'contract');
  const policy = (...names: Array<keyof NonNullable<Workspace['policies']>>) => { const n = names.find((x) => p[x] !== undefined && p[x] !== false); return n ? { policy: n } : {}; };
  const onEnv: CiStep[] = env ? [
    ...(contracts && rows('scope').some((r) => levelsOf(r.levels).includes('contract')) ? [{ name: 'contract tests', run: `${laru} test contracts ${env}`, ...policy('contratos') }] : []),
    ...(rows('load').some((r) => r.target) ? [{ name: 'load tests', run: `${laru} test load ${env}`, ...policy('carga', 'slo') }] : []),
    ...(p.imagenes ? [{ name: 'image audit', run: `${laru} images audit ${env}`, policy: 'imagenes' }] : []),
  ] : [];
  return [
    ...(onEnv.length ? [{ name: `up ${env}`, run: `${laru} up ${env}` }, ...onEnv] : []),
    // a CI job's clone is at the commit its map reads: its change is what laru.lock has not verified yet
    ...(p.mutacion !== undefined ? ws.repos.filter((r) => r.source === 'git').map((r) => ({ name: `mutation testing of ${r.name}`, run: `${laru} tests mutation ${r.name} --since-verified`, policy: 'mutacion' })) : []),
    ...(contracts ? [{ name: 'breaking changes', run: `${laru} docs contract-changes`, ...policy('incompatibles') }] : []),
    { name: 'laru gate', run: `${laru} gate` },
  ];
}

/** Laru as its README installs it, at the tag of the version that writes the pipeline; its web interface is left unbuilt: a CI job has no screen. */
const LARU_GIT = 'https://github.com/sahernandezz/laru.git';
/** The GitHub actions it uses, pinned by commit (a tag can move), their tag beside. */
const ACTIONS = {
  checkout: 'actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0',
  pnpm: 'pnpm/action-setup@fc06bc1257f339d1d5d8b3a19a8cae5388b55320 # v4.4.0',
  node: 'actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0',
  upload: 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2',
};
/** The pipeline's comments in the workspace's language, as the rest of what it writes for the team. */
type Say = (en: string, es: string) => string;
const PRIVATE = (how: string, t: Say) => `${t('The projects are cloned by `laru sync`; a private one needs git to have a token, e.g.', '`laru sync` clona los proyectos; uno privado necesita que git tenga un token, p. ej.')}\n${how}`;
const comment = (indent: string, text: string, mark = '#') => text.split('\n').map((l) => `${indent}${mark} ${l}`.trimEnd()).join('\n');
/** An env reads the vault's secrets: the CI machine gets the key from a CI secret, kept in a file (a runner has no keychain). */
const VAULT = (where: [string, string], t: Say) => t(`The env reads the secrets of vault/secrets.enc: ${t(...where)} LARU_VAULT_KEY holds what\n\`laru vault key export\` prints on a machine that has the key.`, `El entorno lee los secretos de vault/secrets.enc: ${t(...where)} LARU_VAULT_KEY guarda lo que\nimprime \`laru vault key export\` en una máquina que tiene la clave.`);
/** Where a failed flow's evidence goes, masked, for the job's artifact: the run itself stays on the job's machine. */
const EVIDENCE = 'laru-evidence';
/** The gates' own JUnit report, beside laru ci's: laru gate writes it last. */
const GATES = 'laru-gates.xml';
/** The env runs in Docker on the job's own machine, reached on localhost, which a Docker-in-Docker service does not give. */
const SHELL = (runner: string, t: Say) => t(`The env runs in Docker on the machine of the job and Laru reaches it on localhost, which a Docker-in-Docker\nservice does not give: ${runner} with Node 24, pnpm 10, Docker and Chromium's libraries runs this job.`, `El entorno corre en Docker en la máquina del job y Laru lo alcanza en localhost, lo que un servicio Docker-in-Docker\nno da: este job lo corre ${runner} con Node 24, pnpm 10, Docker y las librerías de Chromium.`);
/** A Groovy string in single quotes: the shell's $ stay as they are. */
const groovy = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/**
 * The workspace's own pipeline (never a project's), for the CI its git is on: Node 24, Laru at `version` installed as
 * its README says, `laru ci` (with the env its test plans name, the flows a change affects played there), then the
 * steps its documentation asks (`ciSteps`), `laru gate` last: the gates, in the job's test report and summary, only
 * there. `dir` is the workspace's folder in its git, `branch` the one a push to checks.
 */
export function ciPipeline(o: { tool: CiTool; env?: string; branch: string; dir: string; version: string; steps: CiStep[]; lang?: string }): { file: string; text: string } {
  const t: Say = (en, es) => (o.lang === 'es' ? es : en);
  const laru = `laru${o.dir ? ` -C "${o.dir}"` : ''}`, env = o.env;
  const key = `if [ -f "${o.dir ? `${o.dir}/` : ''}vault/secrets.enc" ]; then printf %s "$LARU_VAULT_KEY" | ${laru} vault key import; fi`;
  const clone = (into: string) => `git clone --depth 1 --branch v${o.version} ${LARU_GIT} ${into}`;
  const install = ['pnpm install --frozen-lockfile', 'pnpm --dir apps/cli link --global'];
  // laru ci leaves the gates to laru gate, last, with all measured: its report and summary after laru ci's
  const ci = (base: string, junit: string, summary: string) => `${laru} ci${env ? ` --env ${env} --yes --base "${base}" --evidence ${EVIDENCE}` : ''} --no-gates --junit ${junit} --summary ${summary}`;
  const run = (x: CiStep, junit: string, summary: string) => (x.name === 'laru gate' ? `${x.run} --junit ${junit} --summary ${summary}` : x.run);
  const asked = o.steps.filter((x) => x.name !== 'laru gate').map((x) => x.name);
  const head = (flag: string, mark = '#') => comment('', t(`Laru's pipeline for this workspace, written by \`laru ci init --${flag}\` with Laru ${o.version}: the documentation checked
and the quality gates of laru.yaml (policies)${env ? `, and the flows a change affects played on the env ${env}` : ''}.${asked.length ? `
Then what the documentation asks: ${asked.join(', ')}; a step whose result a policy holds
does not stop the job, laru gate decides on it.` : ''} It is yours to change.`, `El pipeline de Laru de este workspace, escrito por \`laru ci init --${flag}\` con Laru ${o.version}: la documentación comprobada
y los quality gates de laru.yaml (policies)${env ? `, y los flujos a los que afecta un cambio jugados en el entorno ${env}` : ''}.${asked.length ? `
Después, lo que pide la documentación: ${asked.join(', ')}; un paso cuyo resultado vigila una política
no para el job: lo decide laru gate.` : ''} Es tuyo: cámbialo si hace falta.`), mark);
  const held = (x: CiStep) => t(`policies.${x.policy}: laru gate decides`, `policies.${x.policy}: lo decide laru gate`);

  if (o.tool === 'github') return {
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
    timeout-minutes: 60${env ? '\n    env:\n      LARU_VAULT_KEYSTORE: file' : ''}
    steps:
      - uses: ${ACTIONS.checkout}
        with:
          fetch-depth: 0
      - uses: ${ACTIONS.pnpm}
        with:
          version: 10
      - uses: ${ACTIONS.node}
        with:
          node-version: 24
      - name: install Laru ${o.version}
        run: |
          ${clone('"$RUNNER_TEMP/laru"')}
          cd "$RUNNER_TEMP/laru"
          ${install.join('\n          ')}${env ? '\n          pnpm exec playwright install --with-deps chromium' : ''}
${comment('      ', PRIVATE('  git config --global url."https://x-access-token:${{ secrets.LARU_REPOS_TOKEN }}@github.com/".insteadOf "https://github.com/"', t))}${env ? `
${comment('      ', VAULT(['the repository\'s secret', 'el secreto del repositorio'], t))}
      - name: the vault key
        env:
          LARU_VAULT_KEY: \${{ secrets.LARU_VAULT_KEY }}
        run: ${key}` : ''}
      - name: laru ci
        run: ${ci('${{ github.event.pull_request.base.sha || github.event.before }}', 'laru-junit.xml', '"$GITHUB_STEP_SUMMARY"')}
${o.steps.map((x) => `      - name: ${x.name}\n        run: ${run(x, GATES, '"$GITHUB_STEP_SUMMARY"')}${x.policy ? `\n        continue-on-error: true # ${held(x)}` : ''}`).join('\n')}
      - uses: ${ACTIONS.upload}
        if: always()
        with:
          name: laru-junit
          path: |
            laru-junit.xml
            ${GATES}${env ? `
      - uses: ${ACTIONS.upload}
        if: failure()
        with:
          name: ${EVIDENCE}
          path: ${EVIDENCE}/
          if-no-files-found: ignore` : ''}
`,
  };

  if (o.tool === 'gitlab') return {
    file: '.gitlab-ci.yml',
    text: `${head('gitlab')}
laru:
${env ? comment('  ', SHELL(t('a shell runner', 'un runner shell'), t)) : '  image: node:24'}
  variables:
    GIT_DEPTH: "0"${env ? '\n    LARU_VAULT_KEYSTORE: file' : ''}
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  script:
    - export PNPM_HOME="$HOME/.local/share/pnpm" PATH="$HOME/.local/share/pnpm:$PATH"${env ? '' : '\n    - corepack enable'}
    - LARU_SRC="$(mktemp -d)/laru" && ${clone('"$LARU_SRC"')}
    - (cd "$LARU_SRC" && ${install.join(' && ')}${env ? ' && pnpm exec playwright install chromium' : ''})
${comment('    ', PRIVATE('  git config --global url."https://gitlab-ci-token:${CI_JOB_TOKEN}@gitlab.com/".insteadOf "https://gitlab.com/"', t))}${env ? `
${comment('    ', VAULT(['a masked CI/CD variable', 'una variable CI/CD enmascarada'], t))}
    - ${key}` : ''}
    - ${ci('${CI_MERGE_REQUEST_DIFF_BASE_SHA:-$CI_COMMIT_BEFORE_SHA}', 'laru-junit.xml', 'laru-summary.md')}
${o.steps.map((x) => `    - ${run(x, GATES, 'laru-summary.md')}${x.policy ? ` || true # ${held(x)}` : ''}`).join('\n')}
  artifacts:
    when: always
    paths: [laru-summary.md${env ? `, ${EVIDENCE}/` : ''}]
    reports:
      junit: [laru-junit.xml, ${GATES}]
`,
  };

  if (o.tool === 'jenkins') {
    const stage = (name: string, body: string[]) => `    stage(${groovy(name)}) {\n      steps {\n${body.flatMap((l) => l.split('\n')).map((l) => `        ${l}`).join('\n')}\n      }\n    }`;
    const install_ = [
      "sh '''", '  rm -rf "$WORKSPACE_TMP/laru"', `  ${clone('"$WORKSPACE_TMP/laru"')}`, '  cd "$WORKSPACE_TMP/laru"', ...install.map((l) => `  ${l}`), ...(env ? ['  pnpm exec playwright install chromium'] : []), "'''",
      comment('', PRIVATE(`  withCredentials([gitUsernamePassword(credentialsId: '${t('<the credential>', '<la credencial>')}')]) { … }`, t), '//'),
    ];
    const vault = [comment('', VAULT(['a secret text credential', 'una credencial de texto secreto'], t), '//'), "withCredentials([string(credentialsId: 'LARU_VAULT_KEY', variable: 'LARU_VAULT_KEY')]) {", `  sh ${groovy(key)}`, '}'];
    return {
      file: 'Jenkinsfile',
      text: `${head('jenkins', '//')}
${comment('', t(`An agent with Node 24, pnpm 10 and git${env ? ", Docker and Chromium's libraries (the env runs in its Docker, reached on localhost)" : ''} runs it.`, `Lo corre un agente con Node 24, pnpm 10${env ? ', git, Docker y las librerías de Chromium (el entorno corre en su Docker y se alcanza en localhost)' : ' y git'}.`), '//')}
pipeline {
  agent any
  options {
    timeout(time: 60, unit: 'MINUTES')
    disableConcurrentBuilds(abortPrevious: true)
  }
  environment {
    PNPM_HOME = "\${env.HOME}/.local/share/pnpm"
    PATH = "\${env.HOME}/.local/share/pnpm:\${env.PATH}"${env ? "\n    LARU_VAULT_KEYSTORE = 'file'" : ''}
  }
  stages {
${[
  stage(`install Laru ${o.version}`, install_),
  ...(env ? [stage('the vault key', vault)] : []),
  stage('laru ci', [
    `// ${t('the agent keeps its workspace between builds: what one measured before is no gate of this one', 'el agente guarda su workspace entre builds: lo que midió uno anterior no es gate de este')}`,
    `sh ${groovy(`rm -rf ${o.dir ? `"${o.dir}/.laru"` : '.laru'} ${EVIDENCE} laru-junit.xml ${GATES} laru-summary.md`)}`,
    `sh ${groovy(ci('${GIT_PREVIOUS_SUCCESSFUL_COMMIT:-}', 'laru-junit.xml', 'laru-summary.md'))}`,
  ]),
  ...o.steps.map((x) => { const sh = `sh ${groovy(run(x, GATES, 'laru-summary.md'))}`; return stage(x.name, x.policy ? [`// ${held(x)}`, `catchError(buildResult: 'SUCCESS', stageResult: 'UNSTABLE') { ${sh} }`] : [sh]); }),
].join('\n')}
  }
  post {
    always {
      junit allowEmptyResults: true, testResults: 'laru-junit.xml,${GATES}'
      archiveArtifacts artifacts: 'laru-summary.md', allowEmptyArchive: true
    }${env ? `
    failure {
      archiveArtifacts artifacts: '${EVIDENCE}/**', allowEmptyArchive: true
    }` : ''}
  }
}
`,
    };
  }

  if (o.tool === 'azure') {
    const step = (run: string, name: string, more = '') => `      - script: ${run}\n        displayName: ${name}${more}`;
    return {
      file: 'azure-pipelines.yml',
      text: `${head('azure')}
trigger:
  branches:
    include: [${JSON.stringify(o.branch)}]
pr:
  branches:
    include: ["*"]

pool:
  vmImage: ubuntu-latest

jobs:
  - job: laru
    timeoutInMinutes: 60${env ? '\n    variables:\n      LARU_VAULT_KEYSTORE: file' : ''}
    steps:
      - checkout: self
        fetchDepth: 0
        fetchTags: true
        clean: true
      - task: NodeTool@0
        inputs:
          versionSpec: "24.x"
      - script: |
          export PNPM_HOME="$HOME/.local/share/pnpm" PATH="$HOME/.local/share/pnpm:$PATH"
          corepack enable
          ${clone('"$(Agent.TempDirectory)/laru"')}
          cd "$(Agent.TempDirectory)/laru"
          ${install.join('\n          ')}${env ? '\n          pnpm exec playwright install --with-deps chromium' : ''}
          echo "##vso[task.prependpath]$PNPM_HOME"
        displayName: install Laru ${o.version}
${comment('      ', PRIVATE('  git config --global url."https://x:$SYSTEM_ACCESSTOKEN@dev.azure.com/".insteadOf "https://dev.azure.com/"', t))}${env ? `
${comment('      ', VAULT(['a secret variable', 'una variable secreta'], t))}
${step(key, 'the vault key', '\n        env:\n          LARU_VAULT_KEY: $(LARU_VAULT_KEY)')}` : ''}
${step(ci('${SYSTEM_PULLREQUEST_TARGETBRANCH:+origin/${SYSTEM_PULLREQUEST_TARGETBRANCH#refs/heads/}}', 'laru-junit.xml', 'laru-summary.md'), 'laru ci')}
${o.steps.map((x) => step(run(x, GATES, 'laru-summary.md'), x.name, x.policy ? `\n        continueOnError: true # ${held(x)}` : '')).join('\n')}
${step('echo "##vso[task.uploadsummary]$(System.DefaultWorkingDirectory)/laru-summary.md"', 'the summary', '\n        condition: succeededOrFailed()')}
      - task: PublishTestResults@2
        condition: succeededOrFailed()
        inputs:
          testResultsFormat: JUnit
          testResultsFiles: laru-*.xml${env ? `
${step(`if [ -d ${EVIDENCE} ]; then echo "##vso[artifact.upload containerfolder=${EVIDENCE};artifactname=${EVIDENCE}]$(System.DefaultWorkingDirectory)/${EVIDENCE}"; fi`, 'the evidence of the failed flows', '\n        condition: failed()')}` : ''}
`,
    };
  }

  // Bitbucket reads a JUnit report under test-results/ on its own
  return {
    file: 'bitbucket-pipelines.yml',
    text: `${head('bitbucket')}
${env ? '' : 'image: node:24\n\n'}definitions:
  steps:
    - step: &laru
        name: laru
        max-time: 60${env ? `\n${comment('        ', SHELL(t('a self-hosted Linux shell runner', 'un runner shell Linux propio'), t))}\n        runs-on: [self.hosted, linux.shell]` : ''}
        clone:
          depth: full
        script:
          - export PNPM_HOME="$HOME/.local/share/pnpm" PATH="$HOME/.local/share/pnpm:$PATH"${env ? '\n          - export LARU_VAULT_KEYSTORE=file' : '\n          - corepack enable'}
          - LARU_SRC="$(mktemp -d)/laru" && ${clone('"$LARU_SRC"')}
          - (cd "$LARU_SRC" && ${install.join(' && ')}${env ? ' && pnpm exec playwright install chromium' : ''})
${comment('          ', PRIVATE('  git config --global url."https://x-token-auth:$LARU_REPOS_TOKEN@bitbucket.org/".insteadOf "https://bitbucket.org/"', t))}${env ? `
${comment('          ', VAULT(['a secured repository variable', 'una variable segura del repositorio'], t))}
          - ${key}` : ''}
          - ${ci('${BITBUCKET_PR_DESTINATION_BRANCH:+origin/$BITBUCKET_PR_DESTINATION_BRANCH}', 'test-results/laru-junit.xml', 'laru-summary.md')}
${o.steps.map((x) => `          - ${run(x, `test-results/${GATES}`, 'laru-summary.md')}${x.policy ? ` || true # ${held(x)}` : ''}`).join('\n')}
        artifacts:
          - laru-summary.md${env ? `\n          - ${EVIDENCE}/**` : ''}

pipelines:
  pull-requests:
    "**":
      - step: *laru
  branches:
    ${JSON.stringify(o.branch)}:
      - step: *laru
`,
  };
}

/**
 * Where the workspace's own pipeline goes, at the root of its git, and what it says, from the documentation: the env
 * given or the one its test plans name among `envs`. Never in a project's repo: the workspace inside one is refused.
 */
export async function ciPipelineFile(ws: Workspace, k: Knowledge, o: { tool: CiTool; env?: string; envs: string[]; version: string }): Promise<{ path: string; file: string; text: string; env?: string; exists: boolean }> {
  const root = realpathSync(ws.root), top = realpathSync((await git(root, ['rev-parse', '--show-toplevel']).catch(() => '')) || root);
  const real = (p: string) => { try { return realpathSync(p); } catch { return p; /* not on this machine */ } };
  const inside = Object.entries(ws.checkouts).find(([, c]) => c && (top === real(c) || top.startsWith(real(c) + sep)));
  if (inside) throw new WorkspaceError(`the workspace's git is the repo of the project ${inside[0]}: Laru writes nothing in a project`);
  const env = o.env ?? planEnv(k, o.envs), dir = relative(top, root).split(sep).join('/');
  const branch = (await git(top, ['symbolic-ref', '--short', 'HEAD']).catch(() => '')) || 'main';
  const p = ciPipeline({ tool: o.tool, env, branch, dir, version: o.version, steps: ciSteps(ws, k, env, dir), lang: ws.docsLanguage });
  const path = join(top, p.file);
  return { ...p, path, ...(env ? { env } : {}), exists: existsSync(path) };
}
