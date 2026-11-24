/**
 * The code a piece is anchored to, as a pull request shows it: each file its anchors cover that changed, with its hunks.
 * From the commit the piece was verified against (else the one the map read) to the person's working copy, from where
 * their branch left that commit, as a pull request compares. Laru's own clone is fetched but never checked out: its tree is
 * work only when someone changed it, or committed on top of what the map read; else it is a tree left behind, and the other
 * end is what the map read. A folder is compared with itself now. Read-only.
 *
 * A piece of a ticket reads its own branch, whatever the linked copy has out: the branch its meta names for the project
 * (`branch: repo:name`, or a name for all), else the one that carries its ticket's key (SHOP-1107, from its title or its
 * id), its own or its container's. Its work is read where it is: a worktree of the repository that has it out (its tree,
 * as it is now), else the branch or `origin/`'s, from where it left the project's reference branch. Two tickets of one
 * project read side by side, and the link never moves. When the piece's branch is not on this machine it says so, with
 * the linked copy's branch, how far behind the reference it is, and whether it is another ticket's.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agreementRules, loadAgreement } from './agreement.ts';
import { loadExtraction } from './extract.ts';
import { gitOf, SECRET_FILE, treeNow } from './folder.ts';
import { git, tryGit } from './git.ts';
import type { Piece, Verified } from './knowledge/piece.ts';
import { anchorCovers, anchorResolver, globRe } from './knowledge/store.ts';
import { isManaged, resolveRef } from './repos.ts';
import { stateDir, type Workspace } from './workspace.ts';

/** A line of a hunk: its mark, its number before (`a`) and after (`b`), its text. */
export interface DiffLine { t: ' ' | '+' | '-'; a?: number; b?: number; s: string }
export interface DiffHunk { at: string; lines: DiffLine[] }
export interface FileDiff {
  repo: string; path: string; status: 'M' | 'A' | 'D'; added: number; removed: number; hunks: DiffHunk[];
  binary?: boolean;
  /** a secrets file (`.env`): it changed, and what it holds is not shown */
  secret?: boolean;
  /** longer than what is shown: the lines after MAX_LINES are counted, not listed */
  cut?: boolean;
}
/**
 * The two ends compared in a project: `since` the piece's verification, the map's read or where its branch left the
 * reference; `to` a working copy, the map's read or its branch's last commit (`head`); `from`, the verification's commit
 * when the working copy's branch left it earlier and `base` is where; `laru`, the working copy is Laru's own clone, where
 * someone worked.
 */
export interface ReviewSide {
  repo: string; base: string; since: 'verified' | 'map' | 'branch'; to: 'work' | 'map' | 'branch'; head?: string; from?: string; laru?: true;
  /** the piece's own branch (`origin/…` when only the remote has it), where its worktree is when it is not the linked copy, the ticket's key that found it, the reference it left */
  branch?: string; at?: string; key?: string; ref?: string;
  /** what the piece asks and this machine lacks: the branch its meta names (nothing compared), or the key no branch carries (the linked copy compared) */
  missing?: string;
  /** the linked copy, when it is what is compared or the piece's branch is missing: its branch, how far behind the reference, whether it is another ticket's, its folder (the person's clone) or Laru's own clone */
  on?: string; behind?: number; other?: true; checkout?: string; managed?: true;
  /** with `missing`: the commands that bring the piece's branch here (`<folder>` stands for the person's clone) */
  fix?: string[];
}
export interface CodeReview { sides: ReviewSide[]; files: FileDiff[]; problems: string[] }

const MAX_LINES = 3000, MAX_FILES = 300, BIG = 1_000_000;
type Patch = Pick<FileDiff, 'hunks' | 'added' | 'removed' | 'binary' | 'cut'>;

/** One file's unified diff, read into hunks with both line numbers. */
export function parsePatch(text: string): Patch {
  const out: Patch = { hunks: [], added: 0, removed: 0 };
  let a = 0, b = 0, shown = 0;
  for (const l of text.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { a = Number(h[1]); b = Number(h[2]); out.hunks.push({ at: l, lines: [] }); continue; }
    if (!out.hunks.length) { if (l.startsWith('Binary files ')) out.binary = true; continue; }
    const t = l[0];
    if (t !== ' ' && t !== '+' && t !== '-') continue; // «\ No newline at end of file»
    if (t === '+') out.added++; else if (t === '-') out.removed++;
    if (++shown > MAX_LINES) out.cut = true;
    else out.hunks.at(-1)!.lines.push(t === '+' ? { t, b, s: l.slice(1) } : t === '-' ? { t, a, s: l.slice(1) } : { t, a, b, s: l.slice(1) });
    if (t !== '+') a++;
    if (t !== '-') b++;
  }
  return out;
}

/**
 * A new file git does not track yet: every line added. A link is not followed: one made on this machine could point out
 * of the project (a key, a credentials file) and the review would show it.
 */
function untracked(abs: string): Patch {
  const st = lstatSync(abs);
  if (!st.isFile()) return { hunks: [], added: 0, removed: 0, binary: true };
  if (st.size > BIG) return { hunks: [], added: 0, removed: 0, cut: true };
  const buf = readFileSync(abs);
  if (buf.subarray(0, 8000).includes(0)) return { hunks: [], added: 0, removed: 0, binary: true };
  const lines = buf.toString('utf8').replace(/\n$/, '').split('\n');
  return parsePatch([`@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join('\n'));
}

/** A ticket's keys, as a title (`SHOP-1107 Ajustar…`) or the start of an id (`mod:shop-1107-…`) carries them. */
export function ticketKeys(p: { id: string; title?: string }): string[] {
  const keys = new Set<string>();
  for (const m of (p.title ?? '').matchAll(/(?<![A-Za-z0-9])([A-Z]{2,}[A-Z0-9_]*-\d+)(?![0-9])/g)) keys.add(m[1]);
  const slug = /^[a-z-]+:([a-z]{2,}[a-z0-9_]*-\d+)(?![0-9])/.exec(p.id);
  if (slug) keys.add(slug[1].toUpperCase());
  return [...keys];
}
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const prefixOf = (key: string) => key.replace(/-\d+$/, '');
/** Whether a branch's name carries a key: `SHOP-1107-fix`, `feature/shop-1107`; never `SHOP-11070` or `XSHOP-1107`. */
export const carries = (branch: string, key: string) => new RegExp(`(^|[^a-z0-9])${escaped(key)}(?![0-9])`, 'i').test(branch);

/** Where a branch is on this machine: a worktree that has it out, a local branch, or the remote's; the newest first. */
interface Place { name: string; how: 'worktree' | 'branch' | 'remote'; commit: string; dir?: string }
async function placesOf(cwd: string): Promise<Place[]> {
  const out: Place[] = [];
  for (const block of ((await tryGit(cwd, ['worktree', 'list', '--porcelain'])) ?? '').split(/\n\s*\n/)) {
    const dir = /^worktree (.+)$/m.exec(block)?.[1], head = /^HEAD ([0-9a-f]+)$/m.exec(block)?.[1], name = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
    if (dir && head && name) out.push({ name, how: 'worktree', commit: head, dir });
  }
  const refs = (await tryGit(cwd, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%09%(objectname)', 'refs/heads', 'refs/remotes/origin'])) ?? '';
  for (const [ref, commit] of refs.split('\n').filter(Boolean).map((l) => l.split('\t'))) {
    if (ref.startsWith('refs/heads/')) out.push({ name: ref.slice('refs/heads/'.length), how: 'branch', commit });
    else if (ref !== 'refs/remotes/origin/HEAD') out.push({ name: ref.slice('refs/remotes/'.length), how: 'remote', commit });
  }
  const rank = { worktree: 0, branch: 1, remote: 2 };
  return out.sort((a, b) => rank[a.how] - rank[b.how]);
}

/** The branch a piece's meta names for a project (`repo:name` for that one, a bare name for all), its own before its containers'. */
function namedBranch(chain: Array<Pick<Piece, 'meta'>>, repo: string): string | undefined {
  for (const x of chain) {
    const v = x.meta?.branch, list = Array.isArray(v) ? v : v ? [v] : [];
    const own = list.find((b) => b.startsWith(`${repo}:`));
    if (own) return own.slice(repo.length + 1);
    const all = list.find((b) => !b.includes(':'));
    if (all) return all;
  }
  return undefined;
}

/**
 * The branch code_worktree was given for a piece that neither names it nor carries its key: Laru's own record on this
 * machine (in its state, never in the documentation, whose write would verify the piece), so «Código» still finds it.
 */
const recordFile = (ws: Workspace) => join(stateDir(ws), 'worktrees.json');
const records = (ws: Workspace): Record<string, Record<string, string>> => { try { return JSON.parse(readFileSync(recordFile(ws), 'utf8')); } catch { return {}; } };
function recordedBranch(ws: Workspace, chain: Array<{ id?: string }>, repo: string): string | undefined {
  const all = records(ws);
  for (const x of chain) if (x.id && all[x.id]?.[repo]) return all[x.id][repo];
  return undefined;
}

/** What the review reads of a piece: its anchors and verification, and what finds its branch (its meta, title, id, container). */
type Reviewed = { id?: string; title?: string; meta?: Piece['meta']; parent?: string | null; anchors?: string[]; verified?: Verified };
/**
 * `byId` gives a piece its containers, whose branch or ticket a piece of theirs (a contract of a story) shares. A piece
 * that names no branch and carries no key, nor its containers, reads the linked copy as before.
 */
export async function codeReview(ws: Workspace, p: Reviewed, byId?: Map<string, Reviewed>): Promise<CodeReview> {
  const out: CodeReview = { sides: [], files: [], problems: [] };
  const resolve = anchorResolver(ws);
  const chain: Reviewed[] = [p];
  for (let x = byId?.get(p.parent ?? ''); x && chain.length < 32; x = byId?.get(x.parent ?? '')) chain.push(x);
  const keys: string[] = chain.map((x) => (x.id ? ticketKeys({ id: x.id, title: x.title }) : [])).find((k) => k.length) ?? [];
  for (const repo of [...new Set((p.anchors ?? []).map((a) => a.split(':')[0]))]) {
    const r = ws.repos.find((x) => x.name === repo), ex = loadExtraction(ws, repo), dir = ws.checkouts[repo];
    if (!r) { out.problems.push(`${repo}: no project of that name in the workspace`); continue; }
    if (!dir || !existsSync(dir)) { out.problems.push(`${repo}: ${r.source === 'folder' ? 'folder not linked on this machine' : 'not cloned on this machine'}`); continue; }
    if (!ex) { out.problems.push(`${repo}: the map has not read it yet`); continue; }
    const { cwd, env } = gitOf(ws, repo);
    // the verification's commit (a folder's tree) when this machine has it, else the map's
    const said = p.verified?.commits[repo];
    const verified = said ? await tryGit(cwd, ['rev-parse', '--verify', '--quiet', `${said}^{${r.source === 'folder' ? 'tree' : 'commit'}}`], env) : null;
    const managed = r.source === 'git' && isManaged(ws, dir);
    const from = verified ?? ex.commit;

    // the piece's own branch, where this machine has it
    const named = r.source === 'git' ? namedBranch(chain, repo) : undefined;
    // the branch code_worktree made for it: read where this machine still has it, else as if it had none
    const made = r.source === 'git' && !named ? recordedBranch(ws, chain, repo) : undefined;
    const ref = r.source === 'git' ? await resolveRef(cwd, r.branch) : null;
    let place: Place | undefined, key: string | undefined;
    if (r.source === 'git' && (named || made || keys.length)) {
      const places = await placesOf(cwd);
      const byName = (b: string) => places.find((x) => x.name === b || (x.how === 'remote' && x.name === `origin/${b}`));
      place = named ? byName(named) : (made && byName(made)) || places.find((x) => keys.some((k) => carries(x.name, k) && (key = k)));
    }
    // the linked copy, when it stands for the piece or the piece's branch is missing: where it is, and whose
    const copy = async () => {
      const on = await tryGit(cwd, ['branch', '--show-current']) || undefined;
      const behind = ref ? Number(await tryGit(cwd, ['rev-list', '--count', `HEAD..${ref.commit}`]) ?? 0) : 0;
      // another ticket of the same project: a key with the piece's prefix and another number (release-2024-11 is no ticket's)
      const other = Boolean(on && ticketKeys({ id: '', title: on.toUpperCase() }).some((k) => keys.some((m) => prefixOf(m) === prefixOf(k)) && !keys.some((m) => carries(k, m))));
      return { ...(on ? { on } : {}), ...(behind ? { behind } : {}), ...(other ? { other: true as const } : {}), ...(ref ? { ref: ref.name } : {}), ...(managed ? { managed: true as const } : { checkout: dir }) };
    };
    if (named && !place) {
      const side: ReviewSide = { repo, base: '', since: 'branch', to: 'branch', branch: named, missing: named, ...(await copy()) };
      out.sides.push({ ...side, fix: branchFix(side) });
      continue;
    }

    let wd = cwd, base: string, head: string | undefined, side: ReviewSide;
    if (place) {
      wd = place.dir ?? cwd;
      const at = place.how === 'worktree' ? 'HEAD' : place.commit;
      base = (ref ? await tryGit(wd, ['merge-base', ref.commit, at]) : null) ?? from;
      if (place.how !== 'worktree') head = place.commit;
      side = { repo, base: base.slice(0, 7), since: 'branch', to: head ? 'branch' : 'work', ...(head ? { head: head.slice(0, 7) } : {}), branch: place.name, ...(place.dir && place.dir !== dir ? { at: place.dir } : {}), ...(key ? { key } : {}), ...(ref ? { ref: ref.name } : {}) };
    } else {
      // Laru's clone holds work when its tree changed, or when it committed on top of what the map read
      const work = !managed || Boolean(await tryGit(cwd, ['status', '--porcelain']))
        || ((await tryGit(cwd, ['rev-parse', 'HEAD'])) !== ex.commit && (await tryGit(cwd, ['merge-base', '--is-ancestor', ex.commit, 'HEAD'])) !== null);
      base = from;
      if (r.source === 'folder') head = await treeNow(ws, repo);
      else if (!work) head = ex.commit;
      else base = (await tryGit(cwd, ['merge-base', from, 'HEAD'])) ?? from;
      side = { repo, base: base.slice(0, 7), since: verified ? 'verified' : 'map', to: work ? 'work' : 'map', ...(work ? {} : { head: ex.commit.slice(0, 7) }), ...(base === from ? {} : { from: from.slice(0, 7) }), ...(work && managed ? { laru: true as const } : {}) };
      // a ticket's piece whose branch this machine lacks: the copy compared instead says where it is
      if (r.source === 'git' && keys.length) { side = { ...side, missing: keys[0], ...(await copy()) }; side.fix = branchFix(side); }
    }
    out.sides.push(side);

    const ends = head ? [base, head] : [base];
    const listed = (await git(wd, ['diff', '-z', '--name-status', '--no-renames', ...ends], env)).split('\0');
    const rows: Array<{ status: FileDiff['status']; path: string; fresh?: true }> = [];
    for (let i = 0; i + 1 < listed.length; i += 2) rows.push({ status: listed[i][0] === 'A' ? 'A' : listed[i][0] === 'D' ? 'D' : 'M', path: listed[i + 1] });
    if (!head) for (const path of (await git(wd, ['ls-files', '-z', '-o', '--exclude-standard'], env)).split('\0').filter(Boolean)) rows.push({ status: 'A', path, fresh: true });
    const anchors = (p.anchors ?? []).filter((a) => a.startsWith(`${repo}:`));
    // by path, as a pull request lists them: the new ones among the rest
    const mine = rows.filter((x) => anchors.some((a) => anchorCovers(resolve, a, repo, x.path))).sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
    const room = Math.max(0, MAX_FILES - out.files.length);
    if (mine.length > room) out.problems.push(`${repo}: ${mine.length - room} more changed files not shown`);
    // a few git processes at a time, each with one file's patch: nothing to untangle between files
    const lit = { ...env, GIT_LITERAL_PATHSPECS: '1' };
    for (let i = 0; i < Math.min(mine.length, room); i += 8) {
      out.files.push(...await Promise.all(mine.slice(i, Math.min(i + 8, room)).map(async ({ status, path, fresh }): Promise<FileDiff> => {
        if (SECRET_FILE.test(path)) return { repo, path, status, added: 0, removed: 0, hunks: [], secret: true };
        if (fresh) return { repo, path, status, ...untracked(join(wd, path)) };
        const patch = await git(wd, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '-U3', ...ends, '--', path], lit, { raw: true });
        return { repo, path, status, ...parsePatch(patch) };
      })));
    }
  }
  return out;
}

/** Where a ticket's worktree goes: beside the project's copy, by its number (`shop-api-1107`), else by its branch's name. */
const worktreeDir = (checkout: string, want: string) => `${checkout}-${/-(\d+)/.exec(want)?.[1] ?? want.replace(/[^\w-]+/g, '-')}`;

/** A project's folder for a piece's code: the worktree of its branch (made now, or there already), or why there is none. */
export interface Worktree { repo: string; dir?: string; branch?: string; made?: 'branch' | 'reference'; from?: string; unfetched?: true; folder?: true; problem?: string }

/**
 * Where a piece's code is changed: in each project its anchors cover, the worktree of its ticket's branch (`branch`, or
 * the one its meta names, else one that carries its key, its own or its container's), made the first time beside the
 * project's copy as `<copy>-<number>`, where «Código» reads it: from that branch when this machine has it (local, or the
 * remote's, tracked), else as a new branch named by the key from the reference branch, fetched first. The linked copy
 * only when it has that branch out already: it is never switched. A folder project has no branches: its folder.
 * `make: false` only finds them.
 */
export async function ticketWorktrees(ws: Workspace, p: Reviewed, byId?: Map<string, Reviewed>, o: { branch?: string; make?: boolean } = {}): Promise<Worktree[]> {
  const chain: Reviewed[] = [p];
  for (let x = byId?.get(p.parent ?? ''); x && chain.length < 32; x = byId?.get(x.parent ?? '')) chain.push(x);
  const keys: string[] = chain.map((x) => (x.id ? ticketKeys({ id: x.id, title: x.title }) : [])).find((k) => k.length) ?? [];
  const kept = agreementRules(loadAgreement(ws)).protected, rec = records(ws);
  let recorded = false;
  const out: Worktree[] = [];
  for (const repo of [...new Set((p.anchors ?? []).map((a) => a.split(':')[0]))]) {
    const r = ws.repos.find((x) => x.name === repo), dir = ws.checkouts[repo];
    if (!r) { out.push({ repo, problem: 'no project of that name in the workspace' }); continue; }
    if (!dir || !existsSync(dir)) { out.push({ repo, problem: r.source === 'folder' ? 'folder not linked on this machine' : 'not cloned on this machine' }); continue; }
    if (r.source === 'folder') { out.push({ repo, dir, folder: true }); continue; }
    const named = o.branch ?? namedBranch(chain, repo) ?? recordedBranch(ws, chain, repo), want = named ?? keys[0];
    if (!want) { out.push({ repo, problem: 'the piece carries no ticket key (as SHOP-1107 in its title) and names no branch: give the branch' }); continue; }
    try {
      const places = await placesOf(dir);
      const place = named ? places.find((x) => x.name === named || (x.how === 'remote' && x.name === `origin/${named}`)) : places.find((x) => keys.some((k) => carries(x.name, k)));
      const branch = place?.how === 'remote' ? place.name.slice('origin/'.length) : place?.name ?? want;
      // the reference branch, or one the working agreement keeps, is never where a ticket's work goes
      if (branch === r.branch) { out.push({ repo, problem: `${branch} is the project's reference branch: a ticket's work goes on a branch of its own; give one` }); continue; }
      if (kept.some((g) => globRe(g).test(branch))) { out.push({ repo, problem: `${branch} is a branch the working agreement keeps: a ticket's work goes on a branch of its own; give one` }); continue; }
      // a branch given that neither the piece's meta nor its key would find: recorded, so «Código» reads it
      if (o.branch && p.id && !keys.some((k) => carries(branch, k)) && namedBranch(chain, repo) !== branch && rec[p.id]?.[repo] !== branch) { rec[p.id] = { ...rec[p.id], [repo]: branch }; recorded = true; }
      if (place?.how === 'worktree') { out.push({ repo, dir: place.dir, branch: place.name }); continue; }
      if (o.make === false) { out.push({ repo, problem: place ? `its branch ${place.name} has no worktree yet` : 'no branch on this machine is its ticket\'s yet' }); continue; }
      const at = [worktreeDir(dir, want), `${dir}-${want.replace(/[^\w-]+/g, '-')}`].find((d) => !existsSync(d));
      if (!at) { out.push({ repo, problem: `${worktreeDir(dir, want)} is a folder already, and not its worktree` }); continue; }
      if (place) {
        const local = place.how === 'remote' ? place.name.slice('origin/'.length) : place.name;
        await git(dir, ['worktree', 'add', ...(place.how === 'remote' ? ['--track', '-b', local, at, place.name] : [at, local])]);
        out.push({ repo, dir: at, branch: local, made: 'branch' });
        continue;
      }
      const fetched = (await tryGit(dir, ['fetch', 'origin', r.branch])) !== null;
      const ref = await resolveRef(dir, r.branch);
      if (!ref) { out.push({ repo, problem: `its reference branch ${r.branch} is not on this machine` }); continue; }
      await git(dir, ['worktree', 'add', '--no-track', '-b', want, at, ref.name]);
      out.push({ repo, dir: at, branch: want, made: 'reference', from: ref.name, ...(fetched ? {} : { unfetched: true as const }) });
    } catch (e) { out.push({ repo, problem: (e as Error).message.split('\n')[0] }); }
  }
  if (recorded) { mkdirSync(stateDir(ws), { recursive: true }); writeFileSync(recordFile(ws), `${JSON.stringify(rec, null, 2)}\n`); }
  return out;
}

/** The workspace as a ticket's work sees it: each project's checkout is the ticket's worktree, where it has one. */
export const inWorktrees = (ws: Workspace, trees: Worktree[]): Workspace => ({ ...ws, checkouts: { ...ws.checkouts, ...Object.fromEntries(trees.flatMap((t) => (t.dir ? [[t.repo, t.dir]] : []))) } });

/** `ticketWorktrees` for an agent: each project's folder and branch, or why it has none, and what to do there. */
export function worktreesText(id: string, trees: Worktree[]): string {
  if (!trees.length) return `${id} anchors no code a project here has: anchor it first.`;
  return [`Where ${id}'s code is changed:`, ...trees.map((t) => `- ${t.repo}: ${!t.dir ? t.problem
    : t.folder ? `${t.dir} (a folder project has no branches: its folder)`
    : `${t.dir} (branch ${t.branch}${t.made === 'reference' ? `, made now from ${t.from}${t.unfetched ? ', as this machine had it: fetching it failed' : ''}` : t.made === 'branch' ? ', its worktree made now' : ''})`}`),
  ...(trees.some((t) => t.dir) ? [`Edit only in these folders (a repo:path is a path inside its project's), never in a project's linked copy. This session's impact and tests_run read them, and code_changes ${id} shows them as a pull request.`] : [])].join('\n');
}

/**
 * The commands that bring a piece's branch to this machine: into Laru's own clone a sync fetches what was pushed, and a
 * link to the person's clone finds every ticket's worktree; in the person's clone, a fetch, then the ticket's worktree
 * (the branch named, or one with the ticket's key from the reference), beside the clone as `<clone>-<number>`.
 */
function branchFix(s: ReviewSide, clone = '<folder>'): string[] {
  const want = s.missing ?? s.branch ?? '';
  if (s.managed || !s.checkout) return ['laru sync', `laru repo link ${s.repo} ${clone}`];
  const named = s.since === 'branch';
  return [
    `git -C "${s.checkout}" fetch origin${named ? ` ${want}` : ''}`,
    `git -C "${s.checkout}" worktree add "${worktreeDir(s.checkout, want)}" ${named ? want : `-b ${want} ${s.ref ?? 'HEAD'}`}`,
  ];
}

/** Where a project's side compares from and to, for an agent. */
function sideText(s: ReviewSide): string {
  const copy = `${s.on ? ` the linked copy is on ${s.on}` : ' the linked copy has no branch out'}${s.behind ? `, ${s.behind} commits behind ${s.ref}` : ''}${s.other ? ", another ticket's branch" : ''}`;
  if (s.since === 'branch' && s.missing) return `${s.repo}: its branch ${s.missing} is not on this machine (${copy.trim()}): nothing compared. code_worktree on this piece makes its worktree; by hand: ${(s.fix ?? []).join(' ; ')}`;
  if (s.since === 'branch') return `${s.repo}: its branch ${s.branch}${s.key ? ` (found by ${s.key})` : ''}, from ${s.base}, where it left ${s.ref ?? 'the reference'}, to ${s.to === 'work' ? `its working tree${s.at ? ` at ${s.at}` : ''}` : s.head}`;
  const line = `${s.repo}: from ${s.base} (${s.since === 'verified' ? 'its verification' : "the map's read"})${s.from ? `, where the branch left ${s.from}` : ''} to ${s.to === 'work' ? `the working copy${s.laru ? " (Laru's own clone, worked in)" : ''}` : `the map's read ${s.head}`}`;
  return s.missing ? `${line}. No branch on this machine carries ${s.missing}, so${copy}${s.other ? ': what changed is that ticket\'s work' : ''}. code_worktree on this piece makes its worktree; by hand: ${(s.fix ?? []).join(' ; ')}` : line;
}

/**
 * The review as an agent reads it: each project's two ends, then each file with its status and counts and its hunks,
 * each line with its number (the old one for a removed line, the new one else), up to `budget` characters: what is left
 * is counted, never dropped without a word. A secrets file says it changed, never what it holds.
 */
export function reviewText(r: CodeReview, budget = 6000): string {
  const out: string[] = [];
  let used = 0, lines = 0, files = 0;
  const say = (s: string) => { out.push(s); used += s.length + 1; };
  for (const s of r.sides) say(sideText(s));
  if (!r.files.length) say(r.sides.length ? 'Nothing changed in its code.' : 'It anchors no code a project here has.');
  for (const f of r.files) {
    if (used >= budget) { files++; continue; }
    say(`${f.status} ${f.repo}:${f.path} +${f.added} -${f.removed}${f.secret ? ' (a secrets file: it changed, what it holds is not shown)' : f.binary ? ' (binary)' : ''}`);
    for (const h of f.hunks) for (const l of [h.at, ...h.lines.map((x) => `${x.t}${(x.t === '-' ? x.a : x.b) ?? ''}\t${x.s}`)]) { if (used < budget) say(l); else lines++; }
    if (f.cut) say('  … longer than this: the rest is counted, not listed');
  }
  if (lines || files) say(`… ${[lines ? `${lines} more line${lines === 1 ? '' : 's'}` : '', files ? `${files} more file${files === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ')} not shown: a larger budget shows them`);
  for (const p of r.problems) say(`! ${p}`);
  return out.join('\n');
}
