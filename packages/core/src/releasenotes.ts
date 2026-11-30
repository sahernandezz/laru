/**
 * What a project's next version brings, from what the documentation and git already say: since its last tag, the Specs
 * that became done, the ADRs accepted, its commits by kind (Conventional Commits: feat, fix, perf…) and what changed in
 * its contracts (its OpenAPI files, and the contract pieces of its services), with the next version they ask for
 * (semver: a breaking change a major, a feature a minor, the rest a patch). In any language.
 */
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { changeText, openApiChanges, pieceChanges, type ContractChange } from './breaking.ts';
import { loadExtraction } from './extract.ts';
import { loadGraph } from './graph.ts';
import { gitOf } from './folder.ts';
import { tryGit } from './git.ts';
import { specProgress } from './knowledge/coverage.ts';
import type { Knowledge, Loaded } from './knowledge/store.ts';
import type { Workspace } from './workspace.ts';

export type CommitKind = 'breaking' | 'feat' | 'fix' | 'perf' | 'refactor' | 'docs' | 'test' | 'build' | 'other';
export interface ReleaseNotes {
  repo: string;
  /** the tag it starts from and when it was made; absent when the project has none yet */
  since?: { tag: string; date: string };
  /** the commit it reaches: the reference branch the map read */
  to: string;
  next?: string;
  specs: Array<{ id: string; title: string; summary: string }>;
  adrs: Array<{ id: string; number?: string; title: string }>;
  commits: Array<{ sha: string; subject: string; kind: CommitKind }>;
  /** what changed in its contracts since then: a breaking one asks for a major (a minor before 1.0) */
  contracts: ContractChange[];
}

/** A commit's kind by its Conventional Commits prefix: `feat(x)!:` or a BREAKING CHANGE is breaking. */
export function commitKind(subject: string, body = ''): CommitKind {
  const m = /^(\w+)(\([^)]*\))?(!)?:/.exec(subject);
  if (m?.[3] || /BREAKING[ -]CHANGE/.test(body)) return 'breaking';
  const t = m?.[1]?.toLowerCase();
  return t === 'feat' || t === 'fix' || t === 'perf' || t === 'refactor' || t === 'docs' || t === 'test' ? t : t === 'build' || t === 'ci' || t === 'chore' ? 'build' : 'other';
}

/** The version that follows a tag for these commits, keeping its form (`v1.2.3`, `1.2.3`, `1.0.0-beta.4`). */
export function nextVersion(tag: string, kinds: CommitKind[]): string | undefined {
  const m = /^(v?)(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+?)(\d+))?$/.exec(tag);
  if (!m || !kinds.length) return undefined;
  const [, v, a, b, c, pre, n] = m;
  if (pre !== undefined) return `${v}${a}.${b}.${c}-${pre}${Number(n) + 1}`;
  const [x, y, z] = [Number(a), Number(b), Number(c)];
  // before 1.0.0 a breaking change bumps the minor, as semver allows
  return kinds.includes('breaking') ? (x === 0 ? `${v}0.${y + 1}.0` : `${v}${x + 1}.0.0`) : kinds.includes('feat') ? `${v}${x}.${y + 1}.0` : `${v}${x}.${y}.${z + 1}`;
}

/** When a piece was last changed: its file's last commit in the workspace's git, or its file's date. */
async function changedAt(ws: Workspace, p: Loaded): Promise<number> {
  const at = existsSync(join(ws.root, '.git')) ? await tryGit(ws.root, ['log', '-1', '--format=%cI', '--', p.path]) : null;
  if (at) return Date.parse(at.trim());
  try { return statSync(join(ws.root, p.path)).mtimeMs; } catch { return 0; }
}

/** What a project's next version brings, since a tag (its last by default) up to the reference the map read. */
export async function releaseNotes(ws: Workspace, k: Knowledge, repo: string, since?: string): Promise<ReleaseNotes> {
  const to = loadExtraction(ws, repo)?.commit;
  if (!to) throw new Error(`the map has not read ${repo} yet: laru map`);
  const { cwd, env } = gitOf(ws, repo);
  const tag = since ?? (await tryGit(cwd, ['describe', '--tags', '--abbrev=0', to], env))?.trim() ?? undefined;
  const date = tag ? (await tryGit(cwd, ['log', '-1', '--format=%cI', tag], env))?.trim() : undefined;
  const log = await tryGit(cwd, ['log', '--no-merges', '--format=%h%x09%s%x09%b%x1e', ...(tag ? [`${tag}..${to}`] : [to, '-n', '200'])], env) ?? '';
  const commits = log.split('\x1e').map((e) => e.trim()).filter(Boolean).map((e) => { const [sha, subject, ...body] = e.split('\t'); return { sha, subject, kind: commitKind(subject, body.join('\t')) }; });
  const from = date ? Date.parse(date) : 0;
  // the Specs and ADRs of this project: one whose pieces are anchored in it, or one of the whole application
  const ofRepo = (p: Loaded) => {
    const touched = p.type === 'specification' ? ((p.fields.changes ?? []) as Array<{ piece?: string }>).map((c) => k.byId.get(c.piece ?? '')).filter((x): x is Loaded => !!x) : [p];
    const anchors = touched.flatMap((x) => x.anchors ?? []);
    return !anchors.length || anchors.some((a) => a.startsWith(`${repo}:`));
  };
  const specs: ReleaseNotes['specs'] = [], adrs: ReleaseNotes['adrs'] = [];
  for (const p of k.pieces) {
    if (p.type === 'specification' && ofRepo(p) && specProgress(ws, k, p).state === 'done' && (await changedAt(ws, p)) >= from) specs.push({ id: p.id, title: p.title, summary: p.summary });
    if (p.type === 'decision' && p.status === 'accepted' && ofRepo(p) && (await changedAt(ws, p)) >= from) adrs.push({ id: p.id, ...(p.meta?.number ? { number: String(p.meta.number) } : {}), title: p.title });
  }
  // its OpenAPI files since the tag, and the contract pieces (since the workspace's last tag: the tag is the project's git) of its services, or of no service the map knows
  let g: ReturnType<typeof loadGraph> | null = null;
  try { g = loadGraph(ws); } catch { /* no map: every contract is the project's */ }
  const ours = (svc?: string) => !svc || !g?.nodes.get(svc)?.repo || g.nodes.get(svc)?.repo === repo;
  const contracts = [...(tag ? openApiChanges(ws, repo, tag)?.changes ?? [] : []), ...pieceChanges(ws, k).flatMap((d) => d.changes.filter((c) => ours(c.service)))];
  const next = tag ? nextVersion(tag, [...commits.map((c) => c.kind), ...(contracts.some((c) => c.breaking) ? ['breaking' as const] : [])]) : undefined;
  return { repo, ...(tag && date ? { since: { tag, date } } : {}), to, ...(next ? { next } : {}), specs, adrs, commits, contracts };
}

const KIND_TITLE: Record<CommitKind, [string, string]> = {
  breaking: ['Breaking changes', 'Cambios incompatibles'], feat: ['Features', 'Features'], fix: ['Fixes', 'Correcciones'], perf: ['Performance', 'Rendimiento'],
  refactor: ['Refactors', 'Refactorizaciones'], docs: ['Documentation', 'Documentación'], test: ['Tests', 'Pruebas'], build: ['Build and CI', 'Build y CI'], other: ['Other', 'Otros'],
};
/** The notes as Markdown, in the documentation's language: ready for a CHANGELOG or a release. */
export function releaseNotesMd(n: ReleaseNotes, lang: 'en' | 'es' = 'en'): string {
  const es = lang === 'es', L = (en: string, sp: string) => (es ? sp : en);
  const out = [`## ${n.repo} ${n.next ?? L('next version', 'siguiente versión')}${n.since ? ` (${L('since', 'desde')} ${n.since.tag}, ${n.since.date.slice(0, 10)})` : ''}`];
  if (n.specs.length) out.push('', `### ${L('Specs done', 'Specs hechas')}`, ...n.specs.map((s) => `- **${s.title}** — ${s.summary} (\`${s.id}\`)`));
  if (n.adrs.length) out.push('', `### ${L('ADRs accepted', 'ADR aceptados')}`, ...n.adrs.map((a) => `- ${a.number ? `${a.number} ` : ''}${a.title} (\`${a.id}\`)`));
  const broken = n.contracts.filter((c) => c.breaking), kept = n.contracts.filter((c) => !c.breaking);
  if (broken.length) out.push('', `### ${L('Breaking changes in contracts', 'Cambios incompatibles en contratos')}`, ...broken.map((c) => `- ${changeText(c, lang)}`));
  if (kept.length) out.push('', `### ${L('Compatible changes in contracts', 'Cambios compatibles en contratos')}`, ...kept.map((c) => `- ${changeText(c, lang)}`));
  for (const kind of Object.keys(KIND_TITLE) as CommitKind[]) {
    const cs = n.commits.filter((c) => c.kind === kind);
    if (cs.length) out.push('', `### ${KIND_TITLE[kind][es ? 1 : 0]}`, ...cs.map((c) => `- ${c.subject} (${c.sha})`));
  }
  if (out.length === 1) out.push('', L('Nothing since its last version.', 'Nada desde su última versión.'));
  return out.join('\n') + '\n';
}
