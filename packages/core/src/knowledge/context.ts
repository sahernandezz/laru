/** What the AI reads about the declared side: a piece with its chain, facets, inherited conventions and code. */
import type { Graph } from '../graph.ts';
import type { Workspace } from '../workspace.ts';
import { coverage, endpointOwner, specProgress } from './coverage.ts';
import { testLines, withStates } from '../codetests.ts';
import { homesOf, liveOf } from './live.ts';
import { owedLine, sheetNote } from './sheet.ts';
import type { Row } from './piece.ts';
import { anchorCovers, anchorResolver, ancestors, childrenOf, freshness, type Knowledge, type Loaded } from './store.ts';
import { isContainer, STANDARD } from './standard.ts';
import { terraformOf, TF_KINDS } from '../terraform.ts';
import { k8sOf } from '../k8s.ts';
import { lastCost } from '../infracost.ts';
import { deliveryOf } from '../pipelines.ts';
import { flagsOf } from '../flags.ts';
import { changeText, openApiChanges, pieceChanges, type ContractChange } from '../breaking.ts';
import { normalizePath } from '@laru/detect';
import { pieceCoverage, testPlanContrast } from './testplan.ts';
import { loadContrast, loadLine } from './loadplan.ts';
import { sloContrast, sloLine } from './slo.ts';
import { pct } from '../codecoverage.ts';
import { lastTraces, runIndex } from '../findings.ts';
import { budgetLine, webBudget, webQualityLines } from '../webquality.ts';
import { lastVisual, visualLines } from '../visual.ts';
import { traceability, traceSummary } from './traceability.ts';
import { threatsToConsider } from './security.ts';
import { isRunbook, postmortemActions, runbookCheck } from './operate.ts';
import { appDebt, appDebtLines, architectureLines, architectureOf, debtLines, debtOf } from '../quality.ts';

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
/** A diagram reads as its class and title (`[sequenceDiagram «La subida»]`): its source, cut, says nothing; the file has it whole. */
export const diagramsNamed = (s: string) => s.replace(/```mermaid\s*([\s\S]*?)```/g, (_, body: string) => {
  const kind = body.replace(/^\s*---[\s\S]*?---\s*/, '').match(/^\s*([\w-]+)/)?.[1] ?? 'mermaid';
  const title = body.match(/^\s*title:?\s+(.+?)\s*$/m)?.[1];
  return `[${kind}${title ? ` «${title}»` : ''}]`;
});
const fieldLine = (p: Loaded, name: string): string | null => {
  const v = p.fields[name];
  if (v === undefined) return null;
  if (typeof v === 'string') return clip(diagramsNamed(v).replace(/\s+/g, ' '), 500);
  if (v.length && typeof v[0] === 'string') return (v as string[]).map((x) => clip(x, 120)).join('; ');
  return (v as Row[]).map((r) => Object.values(r).join(' · ')).slice(0, 8).join(' | ') + ((v as Row[]).length > 8 ? ` | … ${(v as Row[]).length - 8} more` : '');
};

export function pieceSummaryLine(k: Knowledge, p: Loaded, ws: Workspace): string {
  const f = freshness(ws, p);
  return `- ${p.id} [${p.type}${p.kind ? `/${p.kind}` : ''}, ${p.status}${p.type === 'specification' ? `, ${specProgress(ws, k, p).state}` : ''}${f === 'stale' ? ', STALE' : ''}] ${p.title} — ${p.summary}`;
}

/** Sections for the context renderer, in priority order. */
export function pieceSections(ws: Workspace, k: Knowledge, g: Graph | null, p: Loaded): { header: string[]; sections: Array<{ title: string; lines: string[]; more?: string }> } {
  const std = STANDARD[p.type];
  const chain = ancestors(k, p.id);
  const f = freshness(ws, p);
  const header = [
    `# ${p.id}`,
    `${std.label.en}${p.kind ? ` (${p.kind})` : ''}, ${p.status}: ${p.summary}`,
    chain.length ? `Inside ${chain.map((c) => c.id).join(' > ')}.` : '',
    typeof p.meta?.ticket === 'string' ? `Ticket: ${p.meta.ticket} (\`laru spec ticket ${p.id}\` reads its issue's state on GitHub, GitLab or Jira; \`laru pr body ${p.id}\` writes its pull request's description)` : '',
    typeof p.meta?.pr === 'string' ? `Pull request: ${p.meta.pr} (\`laru pr status ${p.id}\` reads its state, review and merge)` : '',
    f === 'stale' ? `STALE: the anchored code changed since ${Object.entries(p.verified!.commits).map(([r, c]) => `${r}@${c}`).join(', ')}: \`code_changes\` shows how, as a pull request. Review it against the code before trusting it, then \`verify\`.` : '',
    `File: ${p.path}`,
  ].filter(Boolean);
  const fields = std.fields.map((fd) => { const v = fieldLine(p, fd.name); return v ? `- ${fd.name}: ${v}` : null; }).filter(Boolean) as string[];
  const facets = childrenOf(k, p.id).filter((c) => !isContainer(c.type)).map((c) => pieceSummaryLine(k, c, ws));
  const kids = childrenOf(k, p.id).filter((c) => isContainer(c.type)).map((c) => pieceSummaryLine(k, c, ws));
  // Conventions rule code: they go with what code is written under (a container), not with a guide, a decision or a flow.
  const inherited = !isContainer(p.type) ? [] : [...chain].reverse().flatMap((a) => childrenOf(k, a.id).filter((c) => c.type === 'convention').map((c) => `- ${c.id} (from ${a.id}) ${c.title}: ${clip(String(c.fields.rule ?? ''), 200)}`));
  const progress = p.type === 'specification' ? (({ state, reasons }) => reasons.map((r) => `- ${state} — ${r.text}`))(specProgress(ws, k, p)) : [];
  // what the code deploys, beside what the piece says: the cloud resources the checkouts' Terraform declares, and the node of the map each one is
  const inMap = new Map((g?.map.nodes ?? []).filter((n) => n.attrs?.terraform).map((n) => [String(n.attrs!.terraform), n.id]));
  const deployed = p.type === 'infrastructure' ? terraformOf(ws).resources.filter((r) => TF_KINDS[r.type]).map((r) => { const at = `${r.repo}:${r.file}:${r.line}`, node = inMap.get(`${r.type}.${r.name} (${at})`); return `- ${r.type}.${r.name} (${TF_KINDS[r.type][1]}${r.attrs.engine ? `, ${r.attrs.engine}` : ''}) in ${at}${node ? ` → ${node}` : ''}`; }) : [];
  // and what its Kubernetes manifests and Helm charts declare (a chart filled from its values.yaml)
  const workloads = p.type !== 'infrastructure' ? [] : k8sOf(ws).map((o) => `- ${o.kind} ${o.namespace}/${o.name}${o.containers?.length ? ` (${o.containers.map((c) => `${c.image}${c.ports.length ? ` :${c.ports.join(',')}` : ''}`).join('; ')})` : ''}${o.backends?.length ? ` → ${o.backends.join(', ')}` : ''} in ${o.repo}:${o.file}${o.chart ? ` (chart ${o.chart})` : ''}`);
  // what it costs a month, by the last `laru infra cost` (infracost)
  const priced = p.type === 'infrastructure' ? lastCost(ws) : null;
  const cost = priced ? [`- ${priced.total.toFixed(2)} ${priced.currency} a month in all, as of ${priced.at.slice(0, 10)}`, ...priced.resources.filter((r) => r.monthly).sort((a, b) => b.monthly! - a.monthly!).slice(0, 20).map((r) => `- ${r.name}: ${r.monthly!.toFixed(2)} ${priced.currency} (${r.repo}:${r.dir})`)] : [];
  // how a change reaches each environment, as the repos' pipelines say it, and where that disagrees with the piece
  const delivery = p.type === 'infrastructure' ? (({ pipelines, undocumented, undeployed }) => [
    ...pipelines.map((x) => `- ${x.repo}:${x.file} (${x.tool}, on ${x.triggers.join(', ') || 'what its tool decides'}): ${x.jobs.map((j) => `${j.name}${j.does.length ? ` [${j.does.join(', ')}]` : ''}${j.environment ? ` → ${j.environment}` : ''}`).join('; ')}`),
    ...undocumented.map((e) => `- A pipeline deploys to ${e}, and this piece does not name it among its environments.`),
    ...undeployed.map((e) => `- ${e} is among its environments and no pipeline of the repos deploys it, nor does its «Quién despliega» say who (by hand, or from somewhere else: say so there).`),
  ])(deliveryOf(ws, k)) : [];
  // a contract against its last version: its own file at the workspace's last tag, and the OpenAPI files of its services' projects (its operations only)
  const changed = p.type === 'contract' ? (() => {
    const rows = (p.fields.operations ?? []) as Row[], ops = new Set(rows.map((r) => `${r.method?.toUpperCase()} ${normalizePath(r.path ?? '')}`));
    const mine = (c: ContractChange) => [c.op, c.to].some((x) => x && ops.has(x.replace(/ (\S+)$/, (_, path: string) => ` ${normalizePath(path)}`)));
    const repos = [...new Set(rows.map((r) => g?.nodes.get(r.service ?? '')?.repo).filter((x): x is string => !!x))];
    const said = [...pieceChanges(ws, { pieces: [p] }).map((d) => ({ from: `this piece since ${d.since}`, changes: d.changes })), ...repos.flatMap((r) => { const d = openApiChanges(ws, r); return d ? [{ from: `${r}'s OpenAPI since ${d.since}`, changes: d.changes.filter(mine) }] : []; })];
    return said.flatMap((d) => d.changes.map((c) => ({ c, from: d.from }))).sort((a, b) => Number(b.c.breaking) - Number(a.c.breaking)).map(({ c, from }) => `- ${c.breaking ? 'BREAKING' : 'compatible'} (${from}): ${changeText(c)}`);
  })() : [];
  // the feature flags the code reads, against the piece's «Feature flags»
  const flagged = p.type === 'versioning' ? (({ flags, gone }) => [
    ...flags.map((f) => `- ${f.name}: read by ${f.reads.map((r) => `${r.service}${r.at ? ` (${r.at.repo}:${r.at.path}${r.at.line ? `:${r.at.line}` : ''})` : ''}`).join(', ')}; ${f.documented ? `documented in ${f.documented.piece}${f.documented.removeBy ? `, remove by ${f.documented.removeBy}` : ''}${f.overdue ? ' — OVERDUE, still in the code' : ''}` : 'UNDOCUMENTED: add it to «Feature flags»'}`),
    ...gone.map((r) => `- ${r.flag}: in «Feature flags» of ${r.piece} and no code reads it any more: remove its row.`),
  ])(flagsOf(g, k)) : [];
  // the threats the map suggests the threat model consider, each marked when a row of «Modelo de amenazas» already does
  const threats = p.type === 'architecture' ? threatsToConsider(k, g).map((t) => `- ${t.element} · ${t.stride}${t.modeled ? ' (in the model)' : ''}: ${t.text}`) : [];
  // each SLO against what the last runs measured through the tap
  const slo = p.type === 'infrastructure' ? sloContrast(ws, k, g, p).map(sloLine) : [];
  // a test plan against what proves it; a module's or a process's code, how much of it its tests run
  const proven = p.type === 'test-plan' ? testPlanContrast(ws, k, g, p).map((r) => `- ${r.target}${r.unknown ? ' (not a piece)' : ''}: asks ${r.levels.join(', ') || 'no level'}; has ${r.found.unit} unit, ${r.found.integration} integration, ${r.found.contract} contract cases and ${r.found.e2e} e2e (flows and tests)${r.missing.length ? `; MISSING ${r.missing.join(', ')}` : ''}${r.coverage ? `; coverage ${pct(r.coverage)}% of ${r.coverage.total} lines${r.minimum ? ` (minimum ${r.minimum}%${r.below ? ', UNDER IT' : ''})` : ''}` : r.minimum ? `; no coverage report for its code (minimum ${r.minimum}%)` : ''}`) : [];
  // its load rows, each with its last result against its budgets
  const loaded = p.type === 'test-plan' ? loadContrast(ws, p).map(loadLine) : [];
  // the application's traceability matrix, budgeted: how many of each, then what is not proven yet
  const trace = p.type === 'application' ? traceSummary(traceability(ws, k)) : [];
  // a runbook against the map and Laru; a postmortem's actions against what became of them
  const verified = isRunbook(p) ? (({ items, missing }) => missing.length ? missing.map((m) => `- NO LONGER EXISTS: ${m.name} (${m.kind}, ${m.at})`) : items.length ? [`- every name it gives exists: ${items.map((i) => i.name).join(', ')}`] : [])(runbookCheck(ws, k, g, p)) : [];
  const actions = p.type === 'postmortem' ? postmortemActions(ws, k, p).map((a) => `- "${a.action}" (${a.owner ?? 'no owner'}, due ${a.due ?? 'no date'}): ${a.done ? 'done' : a.overdue ? 'OVERDUE' : 'open'}${a.spec ? `; ${a.link} ${a.spec === 'missing' ? 'is not written' : `is ${a.spec}`}` : a.link ? `; ${a.link}` : ''}`) : [];
  const ownCoverage = (p.type === 'module' || p.type === 'process' || p.type === 'service') && p.anchors?.length ? pieceCoverage(ws, k, g, p) : undefined;
  // the dependency rules against the imports of the code; a module's debt, and the worst of the application's
  const rules = p.type === 'architecture' ? architectureOf(ws, k, g).filter((a) => a.piece === p.id).flatMap((a) => architectureLines(a)) : [];
  const ownDebt = p.type === 'module' && p.anchors?.length ? debtOf(ws, k, p.id).get(p.id) : undefined;
  const debt = ownDebt ? debtLines(ownDebt) : p.type === 'application' ? appDebtLines(appDebt(ws, k)).filter((l) => !l.startsWith('- No code')) : [];
  const cov = isContainer(p.type) ? coverage(ws, k, g, p).filter((c) => c.required || c.state !== 'na').map((c) => `- ${c.stage}: ${c.state}${c.required ? '' : ' (not required)'} — ${c.reasons.map((r) => r.text).join('; ')}`) : [];
  const resolve = anchorResolver(ws);
  const code = (p.anchors ?? []).map((a) => `- ${a} → ${(resolve(a) ?? []).length} files`);
  const owns = endpointOwner(ws, p);
  const eps = g ? g.ofType('endpoint').filter((e) => e.anchor && owns(e.anchor.repo, e.anchor.path, String(e.attrs?.handler ?? ''))).map((e) => `- ${e.id}`) : [];
  // The live sections of the sheet: what it owes, and what its code says (names only, never values).
  const note = isContainer(p.type) ? sheetNote(ws, k, g, p) : null;
  const owed = note ? [`- document ${note.doc}${note.sheet !== null ? `, sheet ${note.sheet}` : ''}`, ...note.owed.map((i) => `- ${i.kind === 'structure' ? 'structure' : 'contrast'}: ${owedLine(i)}`)] : [];
  // What the code says: a container's or a flow's own, never a facet's anchors (a convention's are where its rule applies).
  const live = (isContainer(p.type) && p.anchors?.length) || p.type === 'flow' ? liveOf(ws, k, g, p) : null;
  // each test file with its state in its newest report: how many pass, fail, and the failing ones with why
  const tests = live ? testLines(withStates(ws, live.tests)) : [];
  // One line per file, as tests: the path once, then each name with its line.
  const varFiles = new Map<string, string[]>();
  for (const v of live?.vars ?? []) (varFiles.get(v.file) ?? varFiles.set(v.file, []).get(v.file)!).push(`${v.name}${v.secret ? ' (secret)' : ''}${v.line ? `:${v.line}` : ''}`);
  const vars = [...varFiles].map(([file, names]) => `- ${file}: ${names.join(', ')}`);
  const undeclared = [...new Set((live?.endpoints ?? []).filter((e) => !e.declared).map((e) => `- ${e.method} ${e.path}`))];
  const unbuilt = [...new Set((live?.declaredOnly ?? []).map((o) => `- ${o.method} ${o.path} (${o.contract})`))];
  // a flow's story in its newest run (trace.json, its first variant's play when it has Variantes): what each step's page
  // measured, against the workspace's budget
  const story = p.type === 'flow' ? lastTraces(ws, runIndex(ws).filter((r) => r.flow === p.id.replace(/^flow:/, '')))[0] : undefined;
  const web = story?.steps?.some((s) => s.a11y || s.vitals) ? [`- run ${story.run}. ${budgetLine(webBudget(ws))}`, ...webQualityLines(story.steps, webBudget(ws))] : [];
  // a flow's newest run against the screenshots approved with its behavior
  const visual = p.type === 'flow' ? lastVisual(ws, p.dir, p.id.replace(/^flow:/, '')) : null;
  return {
    header,
    sections: [
      { title: 'Where it stands (from its flows and the pieces it changes)', lines: progress },
      { title: 'What it owes', lines: owed },
      { title: 'Traceability: each acceptance criterion and use case, and what proves it', lines: trace, more: 'laru docs trace' },
      { title: 'Threats to consider, from the map (STRIDE: write each in «Modelo de amenazas» with its mitigation)', lines: threats },
      { title: 'Deployed, as the Terraform of the repos declares it (diagram: deployment)', lines: deployed },
      { title: 'Deployed, as the Kubernetes manifests and Helm charts of the repos declare it (diagram: deployment)', lines: workloads },
      { title: 'Monthly cost, by infracost (laru infra cost)', lines: cost },
      { title: 'Delivery, as the pipelines of the repos say it', lines: delivery },
      { title: 'Changes since its last version (a breaking one asks for a major)', lines: changed },
      { title: 'Feature flags in the code, against «Feature flags»', lines: flagged },
      { title: 'SLO, against what the last runs measured', lines: slo },
      { title: 'Against what proves it (tests of its code in any language, flows, coverage)', lines: proven },
      { title: 'Under load, against its budgets (laru test load <env> runs it with k6)', lines: loaded },
      { title: 'Verified against the map (runbook)', lines: verified },
      { title: 'Its actions, against what became of them', lines: actions },
      { title: 'Coverage of its code', lines: ownCoverage ? [`- ${pct(ownCoverage)}% of ${ownCoverage.total} lines its tests run (newest coverage reports)`] : [] },
      { title: 'Dependency rules, against the imports of the code (tests aside)', lines: rules },
      { title: 'Declared', lines: fields },
      { title: 'Accessibility (axe-core) and Web Vitals of each step, in its last run', lines: web },
      { title: 'Coverage by stage', lines: cov },
      { title: p.type === 'application' ? 'Technical debt, the worst of its code (tests aside)' : 'Technical debt of its code (tests aside)', lines: debt },
      { title: 'Endpoints in the code and in no contract', lines: undeclared },
      { title: 'Endpoints in a contract and not in the code', lines: unbuilt },
      { title: 'Visual regression (its step screenshots against the approved ones)', lines: visual ? visualLines(visual) : [] },
      { title: 'Tests of its code', lines: tests },
      { title: 'Variables its code reads', lines: vars },
      { title: 'Facets', lines: facets, more: 'context <id>' },
      { title: 'Conventions inherited', lines: inherited },
      { title: 'Inside it', lines: kids },
      { title: 'Code anchored', lines: code },
      { title: 'Where its code lives', lines: homesLines(g, p) },
      { title: 'Endpoints in its code', lines: eps },
    ],
  };
}

/** Each project a piece's code is in, with the services of it that hold that code. */
function homesLines(g: Graph | null, p: Loaded): string[] {
  if (!g || !p.anchors?.length) return [];
  const h = homesOf(g, p.anchors);
  return h.projects.map((r) => `- ${r}: ${h.services.filter((s) => `repo:${g.nodes.get(s)?.repo}` === r).join(', ') || 'no service of it'}`);
}

/** The documented features (modules and processes) whose code lives in a service or a project of the map. */
export function featuresIn(k: Knowledge, g: Graph, id: string): Loaded[] {
  return k.pieces.filter((p) => (p.type === 'module' || p.type === 'process') && p.anchors?.length && (({ services, projects }) => services.includes(id) || projects.includes(id))(homesOf(g, p.anchors)));
}

/** Pieces whose code anchors cover a file, innermost first. */
export function piecesForFile(k: Knowledge, repo: string, path: string): Loaded[] {
  return k.pieces.filter((p) => (p.anchors ?? []).some((a) => anchorCovers(a, repo, path))).sort((a, b) => ancestors(k, b.id).length - ancestors(k, a.id).length);
}
