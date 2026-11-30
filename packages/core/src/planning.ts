/**
 * A Spec beside the work around it: the ticket it answers (a GitHub issue read and closed with the person's own `gh`;
 * one of Jira or Linear only linked) and the pull request that builds it, its description written from the Spec, the
 * impact of the current changes, their diff coverage and the evidence of its flows. Laru calls `gh` only on an
 * explicit action, and changes nothing on GitHub without the person's yes.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { diffCoverage, pct, type DiffCoverage } from './codecoverage.ts';
import { gitOf } from './folder.ts';
import { normalizeUrl, tryGit } from './git.ts';
import type { Graph } from './graph.ts';
import { changesFromWorktrees, impact, workspaceChanges, type Impact } from './impact.ts';
import { lastResults, specProgress, type SpecState } from './knowledge/coverage.ts';
import type { Row } from './knowledge/piece.ts';
import type { Knowledge, Loaded } from './knowledge/store.ts';
import { stateDir, WorkspaceError, type Workspace } from './workspace.ts';

const exec = promisify(execFile);

export interface Ticket { ref: string; kind: 'github' | 'jira' | 'linear' | 'key' | 'link'; url?: string; repo?: string; number?: number }

/** `org/name` of a GitHub remote. */
export const githubOf = (url?: string): string | undefined => /^github\.com\/([^/]+\/[^/]+)$/.exec(normalizeUrl(url ?? ''))?.[1];

/** A ticket as a Spec writes it: a URL, `org/name#12` or `#12` (an issue of the project's GitHub repo), or a key like PROJ-123. */
export function ticketOf(ref: string, github?: string): Ticket {
  const r = ref.trim();
  let m = /^https?:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)/i.exec(r);
  if (m) return { ref: r, kind: 'github', url: r, repo: m[1], number: Number(m[2]) };
  m = /^([\w.-]+\/[\w.-]+)?#(\d+)$/.exec(r);
  const repo = m?.[1] ?? github;
  if (m && repo) return { ref: r, kind: 'github', url: `https://github.com/${repo}/issues/${m[2]}`, repo, number: Number(m[2]) };
  if (/^https?:\/\//i.test(r)) return { ref: r, kind: /atlassian\.net\/|\/browse\/[A-Z]/.test(r) ? 'jira' : /linear\.app\//.test(r) ? 'linear' : 'link', url: r };
  return { ref: r, kind: 'key' };
}

/**
 * The project a Spec is built in: the one named, else the only one its changed pieces (and its module) are anchored
 * in, else the workspace's only git project.
 */
export function specRepo(ws: Workspace, k: Knowledge, p: Loaded, repo?: string): string | undefined {
  if (repo) { if (!ws.repos.some((r) => r.name === repo)) throw new WorkspaceError(`no repo "${repo}" in laru.yaml`); return repo; }
  const touched = [...((p.fields.changes ?? []) as Row[]).map((c) => k.byId.get(c.piece ?? '')), k.byId.get(p.parent ?? '')];
  const anchored = new Set(touched.flatMap((x) => x?.anchors ?? []).map((a) => a.split(':')[0]));
  if (anchored.size) return anchored.size === 1 ? [...anchored][0] : undefined;
  const git = ws.repos.filter((r) => r.source === 'git');
  return git.length === 1 ? git[0].name : undefined;
}

/**
 * A Spec's ticket, with `#12` read against its project's GitHub remote; only when its project cannot be told, against
 * the workspace's only GitHub one. A project that is not on GitHub leaves `#12` a key.
 */
export function specTicket(ws: Workspace, k: Knowledge, p: Loaded): Ticket | undefined {
  const ref = p.meta?.ticket;
  if (typeof ref !== 'string' || !ref.trim()) return undefined;
  const own = specRepo(ws, k, p), all = [...new Set(ws.repos.map((r) => githubOf(r.url)).filter(Boolean))];
  return ticketOf(ref, own ? githubOf(ws.repos.find((r) => r.name === own)?.url) : all.length === 1 ? all[0] : undefined);
}

/** The person's own `gh`, run without a prompt: tests hand their own. */
export type Gh = (args: string[], cwd?: string) => Promise<string>;
export const gh: Gh = async (args, cwd) => {
  try { return (await exec('gh', args, { cwd, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } })).stdout; }
  catch (e) {
    const x = e as NodeJS.ErrnoException & { stderr?: string };
    throw new Error(x.code === 'ENOENT' ? 'gh is not installed: https://cli.github.com' : `gh ${args.slice(0, 2).join(' ')} failed: ${String(x.stderr ?? '').trim() || x.message}`);
  }
};

function githubTicket(ws: Workspace, k: Knowledge, p: Loaded): Ticket {
  const t = specTicket(ws, k, p);
  if (!t) throw new Error(`${p.id} names no ticket: write it in its meta ticket`);
  if (t.kind !== 'github') throw new Error(`${t.ref} is not a GitHub issue: Laru only links it`);
  return t;
}

export interface IssueState { state: string; title: string; url: string }
/** Where a Spec's GitHub issue stands, as `gh issue view` says it. */
export async function issueState(ws: Workspace, k: Knowledge, p: Loaded, run: Gh = gh): Promise<IssueState> {
  const t = githubTicket(ws, k, p);
  const j = JSON.parse(await run(['issue', 'view', String(t.number), '--repo', t.repo!, '--json', 'state,title,url'])) as Partial<IssueState>;
  return { state: String(j.state ?? ''), title: String(j.title ?? ''), url: String(j.url ?? t.url) };
}

type L = (en: string, es: string) => string;
const langOf = (ws: Workspace): L => (ws.docsLanguage === 'es' ? (_en, es) => es : (en) => en);
const STATE: Record<SpecState, [string, string]> = { pending: ['not started', 'sin empezar'], building: ['being built', 'en construcción'], done: ['done', 'hecha'] };

/** Each acceptance criterion with its flow and that flow's last result. */
function criteriaLines(ws: Workspace, p: Loaded, L: L, checkbox: boolean): string[] {
  const last = lastResults(ws);
  return ((p.fields.acceptance ?? []) as Row[]).map((c) => {
    const r = c.flow ? last.get(c.flow.replace(/^flow:/, '')) : undefined;
    const result = !c.flow ? L('names no flow', 'no nombra ningún flujo') : !r ? L('not run yet', 'sin ejecutar') : `${r.status === 'passed' ? L('passed', 'pasó') : r.status === 'failed' ? L('failed', 'falló') : r.status} ${L('in run', 'en el run')} ${r.run}${r.at ? `, ${r.at.slice(0, 10)}` : ''}`;
    return `- ${checkbox ? (r?.status === 'passed' ? '[x] ' : '[ ] ') : ''}${c.criterion ?? ''}${c.flow ? ` — \`${c.flow}\`` : ''}: ${result}`;
  });
}

/**
 * Closes a Spec's GitHub issue with a comment of what proves it, only once the Spec is done and only with `yes`;
 * without it, says what it would do.
 */
export async function closeIssue(ws: Workspace, k: Knowledge, p: Loaded, o: { yes?: boolean; run?: Gh } = {}): Promise<{ closed: boolean; ticket: Ticket; comment: string }> {
  const t = githubTicket(ws, k, p), progress = specProgress(ws, k, p), L = langOf(ws);
  if (progress.state !== 'done') throw new Error(`${p.id} is not done yet: ${progress.reasons.map((r) => r.text).join('; ')}`);
  const comment = [`${L('Done in Laru', 'Hecha en Laru')}: **${p.title}** (\`${p.id}\`). ${L('Its acceptance criteria pass:', 'Sus criterios de aceptación pasan:')}`, '', ...criteriaLines(ws, p, L, false)].join('\n');
  if (!o.yes) return { closed: false, ticket: t, comment };
  await (o.run ?? gh)(['issue', 'close', String(t.number), '--repo', t.repo!, '--comment', comment]);
  return { closed: true, ticket: t, comment };
}

/** The web address of the workspace's own remote, for links to its evidence: GitHub and GitLab. */
async function evidenceUrl(ws: Workspace): Promise<string | undefined> {
  const remote = normalizeUrl((await tryGit(ws.root, ['remote', 'get-url', 'origin'])) ?? '');
  return remote.startsWith('github.com/') ? `https://${remote}/tree/HEAD/evidence` : remote.startsWith('gitlab.com/') ? `https://${remote}/-/tree/HEAD/evidence` : undefined;
}

function impactLines(im: Impact, L: L): string[] {
  if (!im.changes.length) return [L('No change in the working copy against the commit the map read.', 'Ningún cambio en la copia de trabajo frente al commit que leyó el mapa.')];
  const list = (label: string, xs: string[]) => (xs.length ? [`- ${label}: ${xs.join(', ')}`] : []);
  return [
    `- ${L('Changed files', 'Ficheros cambiados')}: ${im.changes.length}`,
    ...list(L('Services', 'Servicios'), im.services.map((s) => `\`${s.id}\` (${s.files})`)),
    ...list(L('Endpoints', 'Endpoints'), im.endpoints.map((e) => `\`${e.id}\`${e.change === 'touched' ? '' : ` (${e.change})`}`)),
    ...list(L('Contracts to review', 'Contratos que revisar'), im.contracts.map((c) => `\`${c.id}\` (${c.why})`)),
    ...list(L('Conventions broken', 'Convenciones incumplidas'), im.conventions.map((c) => `${c.file}${c.line ? `:${c.line}` : ''} «${c.title}»`)),
    ...list(L('Pieces whose code moved', 'Piezas cuyo código cambió'), im.stale.map((s) => `\`${s}\``)),
    ...list(L('Flows it reaches', 'Flujos que alcanza'), im.flows.map((f) => `\`${f.id}\` (${f.why[0]})`)),
  ];
}

function diffLines(d: DiffCoverage, L: L): string[] {
  if (!d.lines.total) return [L(`No changed line any coverage report counts, since ${d.base.slice(0, 7)}.`, `Ninguna línea cambiada la cuenta un informe de cobertura, desde ${d.base.slice(0, 7)}.`)];
  return [
    `- ${pct(d.lines)} % ${L('of the', 'de las')} ${d.lines.total} ${L('changed lines run in its tests', 'líneas cambiadas corren en sus pruebas')} (${L('minimum', 'mínimo')} ${d.minimum} %), ${L('since', 'desde')} ${d.base.slice(0, 7)}${d.below ? ` — ${L('under the minimum', 'por debajo del mínimo')}` : ''}${d.stale ? ` — ${L('the newest report is older than the change', 'el informe más nuevo es anterior al cambio')}` : ''}`,
    ...d.files.filter((f) => f.uncovered.length).slice(0, 10).map((f) => `- \`${f.file}\`: ${L('lines', 'líneas')} ${f.uncovered.join(', ')} ${L('did not run', 'no corrieron')}`),
    ...d.unmeasured.slice(0, 10).map((f) => `- \`${f}\`: ${L('no coverage report counts it', 'ningún informe de cobertura lo cuenta')}`),
  ];
}

export interface PrBody { title: string; body: string; repo?: string }

/**
 * A pull request's description from a Spec, in the documentation's language: its goal, its changes, its criteria with
 * their flows and last results, the impact of the current changes, their diff coverage and the evidence of its flows.
 */
export async function prBody(ws: Workspace, k: Knowledge, g: Graph | null, p: Loaded, o: { repo?: string } = {}): Promise<PrBody> {
  const L = langOf(ws), repo = specRepo(ws, k, p, o.repo), ticket = specTicket(ws, k, p);
  const im = g ? impact(ws, g, k, await changesFromWorktrees(ws, repo ? [repo] : undefined), await workspaceChanges(ws)) : null;
  const diff = repo ? await diffCoverage(ws, repo).catch(() => null) : null;
  const web = await evidenceUrl(ws);
  const flows = [...new Set(((p.fields.acceptance ?? []) as Row[]).map((c) => c.flow).filter((f): f is string => !!f))];
  const evidence = flows.map((f) => f.replace(/^flow:/, '')).filter((slug) => existsSync(join(ws.root, 'evidence', slug, 'evidence.json')))
    .map((slug) => `- \`flow:${slug}\`: ${web ? `[evidence/${slug}](${web}/${slug})` : `\`evidence/${slug}/\``}`);
  const out = [
    p.summary,
    ...(ticket ? ['', `Ticket: ${ticket.url ? `[${ticket.ref}](${ticket.url})` : ticket.ref}`] : []),
    '', `## ${L('Goal', 'Objetivo')}`, '', String(p.fields.goal ?? '').trim(),
    '', `## ${L('Changes', 'Cambios')}`, '', ...((p.fields.changes ?? []) as Row[]).map((c) => `- \`${c.piece}\`: ${c.change ?? ''}`),
    '', `## ${L('Acceptance criteria', 'Criterios de aceptación')} (${L(...STATE[specProgress(ws, k, p).state])})`, '', ...criteriaLines(ws, p, L, true),
    ...(im ? ['', `## ${L('Impact', 'Impacto')}`, '', ...impactLines(im, L)] : []),
    ...(diff ? ['', `## ${L('Coverage of what changed', 'Cobertura de lo que cambió')}${repo ? ` (${repo})` : ''}`, '', ...diffLines(diff, L)] : []),
    ...(evidence.length ? ['', `## ${L('Evidence', 'Evidencia')}`, '', ...evidence] : []),
    '', `<sub>${L('Written by Laru from', 'Escrita por Laru desde')} \`${p.id}\`.</sub>`,
  ];
  return { title: p.title, body: out.join('\n') + '\n', ...(repo ? { repo } : {}) };
}

/**
 * Opens the pull request of a Spec in its project with `gh pr create`, from the branch its checkout is on, only with
 * `yes`; without it, says what it would open. The description goes through a file in Laru's state, never the repo.
 */
export async function openPr(ws: Workspace, k: Knowledge, g: Graph | null, p: Loaded, o: { repo?: string; yes?: boolean; run?: Gh } = {}): Promise<PrBody & { repo: string; url?: string }> {
  const b = await prBody(ws, k, g, p, o);
  if (!b.repo) throw new Error(`which project is ${p.id} built in? name it with --repo`);
  const repo = b.repo;
  if (ws.repos.find((r) => r.name === repo)?.source !== 'git') throw new Error(`${repo} is a folder project: it has no pull requests`);
  if (!o.yes) return { ...b, repo };
  const { cwd } = gitOf(ws, repo), dir = join(stateDir(ws), 'pr'), file = join(dir, `${p.id.replace(/\W+/g, '-')}.md`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, b.body);
  try {
    const said = await (o.run ?? gh)(['pr', 'create', '--title', b.title, '--body-file', file], cwd);
    return { ...b, repo, url: said.trim().split('\n').at(-1) };
  } finally { rmSync(file, { force: true }); }
}
