/**
 * A Spec beside the work around it, both ways: the ticket it answers (a GitHub or GitLab issue read and closed with the
 * person's own `gh` or `glab`, a Jira one with their `jira` once it is set up; a Linear one only linked) and the pull
 * request that builds it, its description written from the Spec, its address kept in the Spec's meta and its state read
 * back; and from a ticket, a pull request or a branch, the Spec it is about. Laru calls those CLIs only on an explicit
 * action, and changes nothing on a forge or a tracker without the person's yes.
 */
import { securityImpactLines } from './secimpact.ts';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { promisify } from 'node:util';
import { forgeOf, type Forge } from './ci.ts';
import { diffCoverage, pct, type DiffCoverage } from './codecoverage.ts';
import { onPath } from './codetests.ts';
import { gitOf } from './folder.ts';
import { normalizeUrl, tryGit } from './git.ts';
import type { Graph } from './graph.ts';
import { changesFromWorktrees, impact, workspaceChanges, type Impact } from './impact.ts';
import { lastResults, specProgress, type SpecState } from './knowledge/coverage.ts';
import type { Row } from './knowledge/piece.ts';
import type { Knowledge, Loaded } from './knowledge/store.ts';
import { knowledgeWrite } from './knowledge/write.ts';
import { stateDir, WorkspaceError, type Workspace } from './workspace.ts';

const exec = promisify(execFile);

export interface Ticket { ref: string; kind: 'github' | 'gitlab' | 'jira' | 'linear' | 'key' | 'link'; url?: string; repo?: string; number?: number; host?: string; key?: string }
/** Where a project's remote lives, as a ticket's `#12` is read against it. */
export interface Remote { forge: Forge; host: string; path: string }

/** `org/name` of a GitHub remote. */
export const githubOf = (url?: string): string | undefined => /^github\.com\/([^/]+\/[^/]+)$/.exec(normalizeUrl(url ?? ''))?.[1];

/** A remote on GitHub (github.com) or GitLab (by its host, or by its pipeline file when self-hosted under any name). */
export function remoteOf(url?: string, gitlabCi = false): Remote | undefined {
  const gh = githubOf(url);
  if (gh) return { forge: 'github', host: 'github.com', path: gh };
  if (!url || forgeOf(url, gitlabCi ? ['.gitlab-ci.yml'] : []) !== 'gitlab') return undefined;
  const [host, ...path] = normalizeUrl(url).split('/');
  // an ssh remote's port is not its web address's
  return path.length >= 2 ? { forge: 'gitlab', host: /^https?:/i.test(url) ? host : host.replace(/:\d+$/, ''), path: path.join('/') } : undefined;
}

const KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

/**
 * A ticket as a Spec writes it: a URL, `org/name#12` or `#12` (an issue of the project's GitHub or GitLab repo), or a
 * key like PROJ-123 (Jira's, or Linear's: only Jira's CLI can tell).
 */
export function ticketOf(ref: string, remote?: Remote): Ticket {
  const r = ref.trim();
  let m = /^https?:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)/i.exec(r);
  if (m) return { ref: r, kind: 'github', url: r, repo: m[1], number: Number(m[2]) };
  m = /^https?:\/\/([^/]+)\/(.+?)\/-\/issues\/(\d+)/i.exec(r);
  if (m) return { ref: r, kind: 'gitlab', url: r, host: m[1], repo: m[2], number: Number(m[3]) };
  m = /^([\w.-]+(?:\/[\w.-]+)+)?#(\d+)$/.exec(r);
  const repo = m?.[1] ?? remote?.path;
  if (m && repo && remote?.forge === 'gitlab') return { ref: r, kind: 'gitlab', url: `https://${remote.host}/${repo}/-/issues/${m[2]}`, host: remote.host, repo, number: Number(m[2]) };
  if (m && repo?.split('/').length === 2) return { ref: r, kind: 'github', url: `https://github.com/${repo}/issues/${m[2]}`, repo, number: Number(m[2]) };
  if (/^https?:\/\//i.test(r)) {
    const kind = /atlassian\.net\/|\/browse\/[A-Z]/.test(r) ? 'jira' : /linear\.app\//.test(r) ? 'linear' : 'link';
    const key = kind === 'jira' ? /\/browse\/([A-Z][A-Z0-9_]*-\d+)/.exec(r)?.[1] : kind === 'linear' ? /linear\.app\/[^/]+\/issue\/([a-z][a-z0-9]*-\d+)/i.exec(r)?.[1]?.toUpperCase() : undefined;
    return { ref: r, kind, url: r, ...(key ? { key } : {}) };
  }
  return { ref: r, kind: 'key', ...(KEY.test(r) ? { key: r } : {}) };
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

/** A project's remote, a self-hosted GitLab told by the pipeline file its checkout has. */
function projectRemote(ws: Workspace, name?: string): Remote | undefined {
  const r = ws.repos.find((x) => x.name === name), dir = ws.checkouts?.[name ?? ''];
  return r && remoteOf(r.url, !!dir && existsSync(join(dir, '.gitlab-ci.yml')));
}
/** The workspace's only GitHub or GitLab remote, for a `#12` whose project cannot be told. */
function onlyRemote(ws: Workspace): Remote | undefined {
  const all = new Map(ws.repos.map((r) => projectRemote(ws, r.name)).filter((x): x is Remote => !!x).map((x) => [`${x.host}/${x.path}`, x]));
  return all.size === 1 ? [...all.values()][0] : undefined;
}

/**
 * A Spec's ticket, with `#12` read against its project's GitHub or GitLab remote; only when its project cannot be told,
 * against the workspace's only one. A project on neither leaves `#12` a key.
 */
export function specTicket(ws: Workspace, k: Knowledge, p: Loaded): Ticket | undefined {
  const ref = p.meta?.ticket;
  if (typeof ref !== 'string' || !ref.trim()) return undefined;
  const own = specRepo(ws, k, p);
  return ticketOf(ref, own ? projectRemote(ws, own) : onlyRemote(ws));
}

/** The person's own CLI that reads and changes a ticket or a pull request. */
export type Tracker = 'gh' | 'glab' | 'jira';
/** Why Laru only links a ticket, by a code the web says in its language: Linear's, Jira's without its CLI set up, or anything else. */
export type LinkOnly = 'linear' | 'jira-cli' | 'link';
/** The person's own CLI, run without a prompt: tests hand their own. */
export type Cli = (cli: Tracker, args: string[], cwd?: string) => Promise<string>;
const INSTALL: Record<Tracker, string> = { gh: 'https://cli.github.com', glab: 'https://gitlab.com/gitlab-org/cli', jira: 'https://github.com/ankitpokhrel/jira-cli' };
export const cli: Cli = async (name, args, cwd) => {
  try { return (await exec(onPath(name) ?? name, args, { cwd, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_PROMPT: '1', NO_COLOR: '1' } })).stdout; }
  catch (e) {
    const x = e as NodeJS.ErrnoException & { stderr?: string };
    throw new Error(x.code === 'ENOENT' ? `${name} is not installed: ${INSTALL[name]}` : `the command ${[name, ...args.slice(0, 2)].join(' ')} failed: ${String(x.stderr ?? '').trim() || x.message}`);
  }
};

/** jira-cli (ankitpokhrel/jira-cli) installed and set up: its config where `jira init` writes it, or JIRA_CONFIG_FILE. */
const jiraReady = () => !!onPath('jira') && existsSync(process.env.JIRA_CONFIG_FILE || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), '.jira', '.config.yml'));

/** The CLI that reads and closes a ticket: gh, glab, or jira for a Jira key once its CLI is set up; none, only a link. */
export function trackerOf(t: Ticket): Tracker | undefined {
  return t.kind === 'github' ? 'gh' : t.kind === 'gitlab' ? 'glab' : t.key && t.kind !== 'linear' && jiraReady() ? 'jira' : undefined;
}
export const linkOnly = (t: Ticket): LinkOnly => (t.kind === 'linear' ? 'linear' : t.key ? 'jira-cli' : 'link');

function trackedTicket(ws: Workspace, k: Knowledge, p: Loaded): { t: Ticket; via: Tracker } {
  const t = specTicket(ws, k, p);
  if (!t) throw new Error(`${p.id} names no ticket: write it in its meta ticket`);
  const via = trackerOf(t), why = linkOnly(t);
  if (via) return { t, via };
  throw new Error(why === 'linear' ? `${t.ref} is a Linear issue: Laru only links it` : why === 'jira-cli' ? `${t.ref} is read and moved with your jira CLI (https://github.com/ankitpokhrel/jira-cli), installed and set up with \`jira init\`: until then Laru only links it` : `${t.ref} is not an issue of GitHub, GitLab or Jira: Laru only links it`);
}

/** The checkout a Spec is built in, where glab reads its project's host and login. */
const checkoutOf = (ws: Workspace, k: Knowledge, p: Loaded) => { const dir = ws.checkouts?.[specRepo(ws, k, p) ?? '']; return dir && existsSync(dir) ? dir : undefined; };
const gitlabProject = (t: Ticket) => `https://${t.host}/${t.repo}`;
const browse = (self: unknown, key: string) => { try { return `${new URL(String(self)).origin}/browse/${key}`; } catch { return ''; } };

/** Where a Spec's ticket stands, as gh, glab or jira say it; `closed` when it is done there. */
export interface IssueState { state: string; title: string; url: string; closed: boolean }
export async function issueState(ws: Workspace, k: Knowledge, p: Loaded, run: Cli = cli): Promise<IssueState> {
  const { t, via } = trackedTicket(ws, k, p);
  if (via === 'gh') {
    const j = JSON.parse(await run('gh', ['issue', 'view', String(t.number), '--repo', t.repo!, '--json', 'state,title,url'])) as { state?: string; title?: string; url?: string };
    return { state: String(j.state ?? ''), title: String(j.title ?? ''), url: String(j.url ?? t.url), closed: j.state === 'CLOSED' };
  }
  if (via === 'glab') {
    const j = JSON.parse(await run('glab', ['issue', 'view', String(t.number), '-R', gitlabProject(t), '-F', 'json'], checkoutOf(ws, k, p))) as { state?: string; title?: string; web_url?: string };
    return { state: j.state === 'closed' ? 'CLOSED' : 'OPEN', title: String(j.title ?? ''), url: String(j.web_url ?? t.url), closed: j.state === 'closed' };
  }
  const j = JSON.parse(await run('jira', ['issue', 'view', t.key!, '--raw'])) as { self?: string; fields?: { summary?: string; status?: { name?: string; statusCategory?: { key?: string } } } };
  return { state: String(j.fields?.status?.name ?? ''), title: String(j.fields?.summary ?? ''), url: t.url ?? browse(j.self, t.key!), closed: j.fields?.status?.statusCategory?.key === 'done' };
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
 * Closes a Spec's ticket with a comment of what proves it, only once the Spec is done and only with `yes`: a GitHub or
 * GitLab issue closed, a Jira one moved to `status` (Done unless said). Without it, says what it would do.
 */
export async function closeIssue(ws: Workspace, k: Knowledge, p: Loaded, o: { yes?: boolean; run?: Cli; status?: string } = {}): Promise<{ closed: boolean; ticket: Ticket; comment: string; status?: string }> {
  const { t, via } = trackedTicket(ws, k, p), progress = specProgress(ws, k, p), L = langOf(ws);
  if (progress.state !== 'done') throw new Error(`${p.id} is not done yet: ${progress.reasons.map((r) => r.text).join('; ')}`);
  const comment = [`${L('Done in Laru', 'Hecha en Laru')}: **${p.title}** (\`${p.id}\`). ${L('Its acceptance criteria pass:', 'Sus criterios de aceptación pasan:')}`, '', ...criteriaLines(ws, p, L, false)].join('\n');
  const status = via === 'jira' ? o.status?.trim() || 'Done' : undefined, said = { ticket: t, comment, ...(status ? { status } : {}) };
  if (!o.yes) return { closed: false, ...said };
  const run = o.run ?? cli, n = String(t.number);
  if (via === 'gh') await run('gh', ['issue', 'close', n, '--repo', t.repo!, '--comment', comment]);
  else if (via === 'jira') await run('jira', ['issue', 'move', t.key!, status!, '--comment', comment]);
  else {
    // glab closes without a comment: the note goes first
    const cwd = checkoutOf(ws, k, p), R = ['-R', gitlabProject(t)];
    await run('glab', ['issue', 'note', n, ...R, '-m', comment], cwd);
    await run('glab', ['issue', 'close', n, ...R], cwd);
  }
  return { closed: true, ...said };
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
    // the line a reader and `specForPr` follow back to the Spec
    '', `Spec: ${p.id}`,
    '', `## ${L('Goal', 'Objetivo')}`, '', String(p.fields.goal ?? '').trim(),
    '', `## ${L('Changes', 'Cambios')}`, '', ...((p.fields.changes ?? []) as Row[]).map((c) => `- \`${c.piece}\`: ${c.change ?? ''}`),
    '', `## ${L('Acceptance criteria', 'Criterios de aceptación')} (${L(...STATE[specProgress(ws, k, p).state])})`, '', ...criteriaLines(ws, p, L, true),
    ...(im ? ['', `## ${L('Impact', 'Impacto')}`, '', ...impactLines(im, L)] : []),
    ...(im?.security && securityImpactLines(im.security, L).length ? ['', `## ${L('Security', 'Seguridad')}`, '', ...securityImpactLines(im.security, L).map((l) => `- ${l.replace(/^! /, '⚠ ')}`)] : []),
    ...(diff ? ['', `## ${L('Coverage of what changed', 'Cobertura de lo que cambió')}${repo ? ` (${repo})` : ''}`, '', ...diffLines(diff, L)] : []),
    ...(evidence.length ? ['', `## ${L('Evidence', 'Evidencia')}`, '', ...evidence] : []),
    '', `<sub>${L('Written by Laru from', 'Escrita por Laru desde')} \`${p.id}\`.</sub>`,
  ];
  return { title: p.title, body: out.join('\n') + '\n', ...(repo ? { repo } : {}) };
}

/**
 * Opens the pull request of a Spec in its project, from the branch its checkout is on, only with `yes`: `gh pr create`,
 * or on GitLab `glab mr create`; without it, says what it would open. The description goes to gh through a file in
 * Laru's state, never the repo. Its address goes in the Spec's meta `pr`, through the write path so the piece stays
 * valid; `recorded` says whether it could.
 */
export async function openPr(ws: Workspace, k: Knowledge, g: Graph | null, p: Loaded, o: { repo?: string; yes?: boolean; run?: Cli } = {}): Promise<PrBody & { repo: string; forge: Forge; url?: string; recorded?: boolean }> {
  const b = await prBody(ws, k, g, p, o);
  if (!b.repo) throw new Error(`which project is ${p.id} built in? name it with --repo`);
  const repo = b.repo, forge = projectRemote(ws, repo)?.forge ?? 'github';
  if (ws.repos.find((r) => r.name === repo)?.source !== 'git') throw new Error(`${repo} is a folder project: it has no pull requests`);
  if (!o.yes) return { ...b, repo, forge };
  const { cwd } = gitOf(ws, repo), run = o.run ?? cli;
  let said: string;
  if (forge === 'gitlab') said = await run('glab', ['mr', 'create', '--title', b.title, '--description', b.body, '--yes'], cwd);
  else {
    const dir = join(stateDir(ws), 'pr'), file = join(dir, `${p.id.replace(/\W+/g, '-')}.md`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, b.body);
    try { said = await run('gh', ['pr', 'create', '--title', b.title, '--body-file', file], cwd); } finally { rmSync(file, { force: true }); }
  }
  const url = said.match(/https?:\/\/\S+/g)?.at(-1);
  if (!url) return { ...b, repo, forge };
  const w = knowledgeWrite(ws, { type: p.type, id: p.id, title: p.title, kind: p.kind, status: p.status, summary: p.summary, owner: p.owner, anchors: p.anchors, meta: { ...p.meta, pr: url }, relations: p.relations, fields: p.fields }, g);
  return { ...b, repo, forge, url, recorded: w.ok };
}

/** How gh (asked for `fields`) or glab view a pull request's or a merge request's address. */
function prView(url: string, fields: string): { cli: Tracker; args: string[] } | undefined {
  if (/^https?:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/i.test(url)) return { cli: 'gh', args: ['pr', 'view', url, '--json', fields] };
  const m = /^(https?:\/\/[^/]+\/.+?)\/-\/merge_requests\/(\d+)/.exec(url);
  return m ? { cli: 'glab', args: ['mr', 'view', m[2], '-R', m[1], '-F', 'json'] } : undefined;
}

/** A pull request's or a merge request's address, and the CLI that reads it. */
export function prOf(p: Loaded): { url: string; cli?: Tracker } | undefined {
  const url = typeof p.meta?.pr === 'string' ? p.meta.pr.trim() : '', via = prView(url, '')?.cli;
  return url ? { url, ...(via ? { cli: via } : {}) } : undefined;
}

export interface PrState { url: string; title: string; state: 'OPEN' | 'CLOSED' | 'MERGED'; review?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED'; mergedAt?: string; draft?: boolean }
const GL_REVIEW: Record<string, PrState['review']> = { not_approved: 'REVIEW_REQUIRED', requested_changes: 'CHANGES_REQUESTED' };

/**
 * Where the pull request in a Spec's meta `pr` stands: open, closed or merged, its review decision and when it was
 * merged, as `gh pr view` or `glab mr view` say it. GitLab says a review only when one is missing or asks for changes.
 */
export async function prState(ws: Workspace, k: Knowledge, p: Loaded, run: Cli = cli): Promise<PrState> {
  const pr = prOf(p);
  if (!pr) throw new Error(`${p.id} names no pull request yet: \`laru pr open ${p.id} --yes\` writes it in its meta pr`);
  const view = prView(pr.url, 'state,reviewDecision,mergedAt,url,title');
  if (!view) throw new Error(`${pr.url} is not a pull request of GitHub or a merge request of GitLab: Laru only links it`);
  if (view.cli === 'gh') {
    const j = JSON.parse(await run('gh', view.args)) as { state?: string; reviewDecision?: string; mergedAt?: string; url?: string; title?: string };
    const review = (['APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED'] as const).find((r) => r === j.reviewDecision);
    return { url: j.url || pr.url, title: String(j.title ?? ''), state: j.state === 'MERGED' ? 'MERGED' : j.state === 'CLOSED' ? 'CLOSED' : 'OPEN', ...(review ? { review } : {}), ...(j.mergedAt ? { mergedAt: j.mergedAt } : {}) };
  }
  const j = JSON.parse(await run('glab', view.args, checkoutOf(ws, k, p))) as { state?: string; title?: string; web_url?: string; merged_at?: string; detailed_merge_status?: string; draft?: boolean };
  const review = GL_REVIEW[j.detailed_merge_status ?? ''];
  return { url: j.web_url || pr.url, title: String(j.title ?? ''), state: j.state === 'merged' ? 'MERGED' : j.state === 'opened' ? 'OPEN' : 'CLOSED', ...(review ? { review } : {}), ...(j.merged_at ? { mergedAt: j.merged_at } : {}), ...(j.draft ? { draft: true } : {}) };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The Spec a ticket (its key, its address, `#12`), a pull request's address or a branch is about: the one whose meta
 * names it; else, for a branch (never an address or an issue), the one whose ticket's key is in it, or whose issue of
 * the branch's project (`repo`, else the workspace's only remote) has the number that starts its last part
 * (`12-partial-returns`, as gh and GitLab name them), else the one whose slug is in it (the longest). Several alike: it
 * says which.
 */
export function specFor(ws: Workspace, k: Knowledge, ref: string, repo?: string): Loaded | undefined {
  const r = ref.trim(), specs = k.pieces.filter((p) => p.type === 'specification');
  if (!r) return undefined;
  if (repo && !ws.repos.some((x) => x.name === repo)) throw new WorkspaceError(`no repo "${repo}" in laru.yaml`);
  const one = (xs: Loaded[]) => { if (xs.length > 1) throw new WorkspaceError(`${r} names several Specs: ${xs.map((x) => x.id).join(', ')}; give the one you mean`); return xs[0]; };
  const remote = repo ? projectRemote(ws, repo) : onlyRemote(ws);
  const norm = (s?: string) => (s ?? '').trim().replace(/\/+$/, '').toLowerCase(), asked = ticketOf(r, remote);
  const tickets = new Map(specs.map((p) => [p.id, specTicket(ws, k, p)]));
  // an issue by its address, as `#12` of one project is not another's; else as said, or its key
  const said = (asked.number !== undefined ? [asked.url] : [r, asked.url, asked.key]).map(norm).filter(Boolean);
  const named = specs.filter((p) => { const t = tickets.get(p.id); return norm(prOf(p)?.url) === norm(r) || (!!t && [t.ref, t.url, t.key].some((x) => !!x && said.includes(norm(x)))); });
  if (named.length) return one(named);
  // an address or an issue no Spec names is no branch
  if (asked.kind !== 'key') return undefined;
  const branch = r.toLowerCase(), last = branch.split('/').at(-1)!;
  const inBranch = (s: string) => new RegExp(`(^|[^a-z0-9])${escapeRe(s.toLowerCase())}($|[^a-z0-9])`).test(branch);
  // `12-…` is issue 12 of the branch's own project, never another's
  const ours = (t: Ticket) => !!remote && t.kind === remote.forge && t.repo?.toLowerCase() === remote.path && (t.host ?? 'github.com').toLowerCase() === remote.host;
  const byTicket = specs.filter((p) => { const t = tickets.get(p.id); return !!t && ((!!t.key && inBranch(t.key)) || (t.number !== undefined && ours(t) && new RegExp(`^${t.number}($|[-_])`).test(last))); });
  if (byTicket.length) return one(byTicket);
  const bySlug = specs.filter((p) => inBranch(p.id.slice(p.id.indexOf(':') + 1))), longest = Math.max(0, ...bySlug.map((p) => p.id.length));
  return bySlug.length ? one(bySlug.filter((p) => p.id.length === longest)) : undefined;
}

/**
 * The Spec of a pull request's or a merge request's address no Spec's meta names: the one the `Spec: sp:x` line of its
 * description names, else its branch's in the project it is of; read with the person's gh or glab, on this ask only.
 * Any other address: none.
 */
export async function specForPr(ws: Workspace, k: Knowledge, url: string, run: Cli = cli): Promise<Loaded | undefined> {
  const view = prView(url.trim(), 'body,headRefName');
  if (!view) return undefined;
  const at = url.trim().toLowerCase().replace(/^https?:\/\//, ''), repo = ws.repos.find((r) => { const x = projectRemote(ws, r.name); return !!x && at.startsWith(`${x.host}/${x.path}/`); })?.name;
  const dir = ws.checkouts?.[repo ?? ''];
  const j = JSON.parse(await run(view.cli, view.args, dir && existsSync(dir) ? dir : undefined)) as { body?: string; description?: string; headRefName?: string; source_branch?: string };
  const named = k.byId.get(/^Spec: (sp:\S+)\s*$/m.exec(j.body ?? j.description ?? '')?.[1] ?? '');
  if (named?.type === 'specification') return named;
  const branch = j.headRefName ?? j.source_branch;
  return branch && repo ? specFor(ws, k, branch, repo) : undefined;
}

/**
 * The branch a project's checkout is on and the Spec it is about: the project named, else the one whose checkout holds
 * `cwd`, else the workspace's only git one.
 */
export async function branchSpec(ws: Workspace, k: Knowledge, o: { repo?: string; cwd?: string } = {}): Promise<{ repo: string; branch: string; spec?: Loaded }> {
  const real = (d: string) => { try { return realpathSync(d); } catch { return d; /* not on this machine */ } };
  const here = o.cwd ? real(o.cwd) : '';
  const holds = Object.entries(ws.checkouts).filter(([, d]) => d && (here === real(d) || here.startsWith(real(d) + sep))).sort((a, b) => b[1].length - a[1].length)[0]?.[0];
  const git = ws.repos.filter((r) => r.source === 'git'), repo = o.repo ?? holds ?? (git.length === 1 ? git[0].name : undefined);
  if (!repo) throw new WorkspaceError('which project\'s branch? name it with --repo');
  const r = ws.repos.find((x) => x.name === repo);
  if (!r) throw new WorkspaceError(`no repo "${repo}" in laru.yaml`);
  if (r.source !== 'git') throw new WorkspaceError(`${repo} is a folder project: it has no branch`);
  const branch = await tryGit(gitOf(ws, repo).cwd, ['branch', '--show-current']);
  if (!branch) throw new Error(`${repo} is on no branch: its checkout is at a detached commit`);
  const spec = specFor(ws, k, branch, repo);
  return { repo, branch, ...(spec ? { spec } : {}) };
}
