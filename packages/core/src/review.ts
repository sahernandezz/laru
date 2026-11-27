/**
 * The code a piece is anchored to, as a pull request shows it: each file its anchors cover that changed, with its hunks.
 * From the commit the piece was verified against (else the one the map read) to the person's working copy, from where
 * their branch left that commit, as a pull request compares. Laru's own clone is fetched but never checked out: its tree is
 * work only when someone changed it, or committed on top of what the map read; else it is a tree left behind, and the other
 * end is what the map read. A folder is compared with itself now. Read-only.
 */
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadExtraction } from './extract.ts';
import { gitOf, SECRET_FILE, treeNow } from './folder.ts';
import { git, tryGit } from './git.ts';
import type { Verified } from './knowledge/piece.ts';
import { anchorCovers, anchorResolver } from './knowledge/store.ts';
import { isManaged } from './repos.ts';
import type { Workspace } from './workspace.ts';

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
 * The two ends compared in a project: `since` the piece's verification or the map's read, `to` the working copy or the map's
 * read; `from`, that commit when the working copy's branch left it earlier and `base` is where; `laru`, the working copy is
 * Laru's own clone, where someone worked.
 */
export interface ReviewSide { repo: string; base: string; since: 'verified' | 'map'; to: 'work' | 'map'; head?: string; from?: string; laru?: true }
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

export async function codeReview(ws: Workspace, p: { anchors?: string[]; verified?: Verified }): Promise<CodeReview> {
  const out: CodeReview = { sides: [], files: [], problems: [] };
  const resolve = anchorResolver(ws);
  for (const repo of [...new Set((p.anchors ?? []).map((a) => a.split(':')[0]))]) {
    const r = ws.repos.find((x) => x.name === repo), ex = loadExtraction(ws, repo), dir = ws.checkouts[repo];
    if (!r) { out.problems.push(`${repo}: no project of that name in the workspace`); continue; }
    if (!dir || !existsSync(dir)) { out.problems.push(`${repo}: ${r.source === 'folder' ? 'folder not linked on this machine' : 'not cloned on this machine'}`); continue; }
    if (!ex) { out.problems.push(`${repo}: the map has not read it yet`); continue; }
    const { cwd, env } = gitOf(ws, repo);
    // the verification's commit (a folder's tree) when this machine has it, else the map's
    const said = p.verified?.commits[repo];
    const verified = said ? await tryGit(cwd, ['rev-parse', '--verify', '--quiet', `${said}^{${r.source === 'folder' ? 'tree' : 'commit'}}`], env) : null;
    // Laru's clone holds work when its tree changed, or when it committed on top of what the map read
    const managed = r.source === 'git' && isManaged(ws, dir);
    const work = !managed || Boolean(await tryGit(cwd, ['status', '--porcelain']))
      || ((await tryGit(cwd, ['rev-parse', 'HEAD'])) !== ex.commit && (await tryGit(cwd, ['merge-base', '--is-ancestor', ex.commit, 'HEAD'])) !== null);
    const from = verified ?? ex.commit;
    let base = from, head: string | undefined;
    if (r.source === 'folder') head = await treeNow(ws, repo);
    else if (!work) head = ex.commit;
    else base = (await tryGit(cwd, ['merge-base', from, 'HEAD'])) ?? from;
    out.sides.push({ repo, base: base.slice(0, 7), since: verified ? 'verified' : 'map', to: work ? 'work' : 'map', ...(work ? {} : { head: ex.commit.slice(0, 7) }), ...(base === from ? {} : { from: from.slice(0, 7) }), ...(work && managed ? { laru: true as const } : {}) });

    const ends = head ? [base, head] : [base];
    const listed = (await git(cwd, ['diff', '-z', '--name-status', '--no-renames', ...ends], env)).split('\0');
    const rows: Array<{ status: FileDiff['status']; path: string; fresh?: true }> = [];
    for (let i = 0; i + 1 < listed.length; i += 2) rows.push({ status: listed[i][0] === 'A' ? 'A' : listed[i][0] === 'D' ? 'D' : 'M', path: listed[i + 1] });
    if (!head) for (const path of (await git(cwd, ['ls-files', '-z', '-o', '--exclude-standard'], env)).split('\0').filter(Boolean)) rows.push({ status: 'A', path, fresh: true });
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
        if (fresh) return { repo, path, status, ...untracked(join(dir, path)) };
        const patch = await git(cwd, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '-U3', ...ends, '--', path], lit, { raw: true });
        return { repo, path, status, ...parsePatch(patch) };
      })));
    }
  }
  return out;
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
  for (const s of r.sides) say(`${s.repo}: from ${s.base} (${s.since === 'verified' ? 'its verification' : "the map's read"})${s.from ? `, where the branch left ${s.from}` : ''} to ${s.to === 'work' ? `the working copy${s.laru ? " (Laru's own clone, worked in)" : ''}` : `the map's read ${s.head}`}`);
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
