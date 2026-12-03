/**
 * The four DORA metrics of the application, from what git and the documentation already say: how often it deploys
 * (its tags, or the pushes to its reference branch when a pipeline deploys on each one), how long a change takes to
 * reach a release (commit → the first tag that contains it), how many releases needed a fix (a fix or a revert within
 * days of it, or a postmortem when the documentation has them) and how long service takes to restore (the
 * postmortems' durations). Nothing is typed by hand, and what cannot be told is said as such.
 */
import { loadExtraction } from './extract.ts';
import { gitOf } from './folder.ts';
import { tryGit } from './git.ts';
import type { Loaded } from './knowledge/store.ts';
import { pipelinesOf, runsOnPush } from './pipelines.ts';
import { commitKind } from './releasenotes.ts';
import type { Workspace } from './workspace.ts';

export type DeploySource = 'tags' | 'pushes' | 'none';
export interface DoraRepo { repo: string; source: DeploySource; deployments: number; leadTimeHours?: number; failed: number; pipelines: string[] }
export interface Dora {
  days: number;
  /** the start of the window, ISO */
  from: string;
  repos: DoraRepo[];
  deployments: number;
  perWeek: number;
  /** median, commit → its first tag */
  leadTimeHours?: number;
  changeFailureRate?: number;
  failed: number;
  releases: number;
  failureSource: 'fixes' | 'postmortems';
  /** median of the postmortems' durations */
  restoreHours?: number;
  incidents: number;
}

const HOUR = 3_600_000, DAY = 24 * HOUR;
const median = (xs: number[]) => { if (!xs.length) return undefined; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const hours = (ms?: number) => (ms === undefined ? undefined : Math.round((ms / HOUR) * 10) / 10);
const isFix = (subject: string) => commitKind(subject) === 'fix' || /^revert\b/i.test(subject);
const lines = (s: string | null) => (s ?? '').split('\n').filter(Boolean);

/**
 * When an incident began and ended, as its postmortem says (meta or sections): started or detected, restored or
 * resolved; else its «Línea de tiempo», which goes from when it started to the recovery.
 */
export function incidentOf(p: Pick<Loaded, 'meta' | 'fields'>): { start: number; end?: number } | undefined {
  const time = (v: unknown) => (typeof v === 'string' ? Date.parse(v.trim()) : NaN);
  const at = (...names: string[]) => {
    for (const n of names) { const t = time(p.meta?.[n] ?? p.fields[n]); if (!Number.isNaN(t)) return t; }
    return undefined;
  };
  const start = at('started', 'start', 'detected', 'began');
  if (start !== undefined) return { start, end: at('restored', 'resolved', 'ended', 'end') };
  const rows = Array.isArray(p.fields.timeline) ? p.fields.timeline : [];
  const times = rows.map((r) => time(typeof r === 'object' && r ? (r as Record<string, unknown>).time : undefined)).filter((t) => !Number.isNaN(t));
  return times.length ? { start: Math.min(...times), ...(times.length > 1 ? { end: Math.max(...times) } : {}) } : undefined;
}

/** The DORA metrics of the last `days` (90), each project from the reference branch the map read. */
export async function dora(ws: Workspace, k: { pieces: Array<Pick<Loaded, 'type' | 'meta' | 'fields'>> }, o: { days?: number; failWithin?: number; now?: number } = {}): Promise<Dora> {
  const days = o.days ?? 90, within = (o.failWithin ?? 7) * DAY, now = o.now ?? Date.now(), from = now - days * DAY;
  const pipelines = pipelinesOf(ws);
  const deployments: Array<{ at: number; tag: boolean; failed: boolean }> = [], lead: number[] = [], repos: DoraRepo[] = [];
  for (const r of ws.repos.filter((x) => x.source === 'git')) {
    const to = loadExtraction(ws, r.name)?.commit;
    let cwd: string;
    try { cwd = gitOf(ws, r.name).cwd; } catch { continue; /* not cloned here */ }
    if (!to) continue;
    const deploys = pipelines.filter((p) => p.repo === r.name).flatMap((p) => p.jobs.filter((j) => j.does.includes('deploy')).map((j) => ({ label: `${p.file}: ${j.name}${j.environment ? ` → ${j.environment}` : ''}`, onPush: runsOnPush(j, r.branch) })));
    const tags = lines(await tryGit(cwd, ['tag', '--merged', to, '--sort=creatordate', '--format=%(refname:short)%09%(creatordate:iso-strict)'])).map((l) => { const [name, at] = l.split('\t'); return { name, at: Date.parse(at) }; });
    const released = tags.map((t, i) => ({ ...t, prev: tags[i - 1]?.name })).filter((t) => t.at >= from && t.at <= now);
    // the fixes and reverts after the window opened: a release followed by one within `failWithin` days needed it
    const fixes = lines(await tryGit(cwd, ['log', '--no-merges', `--since=${new Date(from).toISOString()}`, '--format=%cI%x09%s', to])).map((l) => { const [at, ...s] = l.split('\t'); return { at: Date.parse(at), subject: s.join('\t') }; }).filter((c) => isFix(c.subject));
    // what each release brought: ponytail: a project's first tag counts only the commits of the window, not its whole history
    const brought = await Promise.all(released.map((t) => tryGit(cwd, ['log', '--no-merges', '--format=%cI', ...(t.prev ? [`${t.prev}..${t.name}`] : [`--since=${new Date(from).toISOString()}`, t.name])])));
    // each fix is blamed on the last release before it, as an incident is: one fix fails one release, not every recent one
    const blamed = new Set<number>();
    for (const c of fixes) { const i = released.findLastIndex((t) => t.at < c.at); if (i >= 0 && c.at - released[i].at <= within) blamed.add(i); }
    const mine: number[] = [], failed = blamed.size;
    released.forEach((t, i) => {
      for (const c of lines(brought[i])) mine.push(Math.max(0, t.at - Date.parse(c)));
      deployments.push({ at: t.at, tag: true, failed: blamed.has(i) });
    });
    let source: DeploySource = released.length ? 'tags' : 'none', count = released.length;
    // no release tagged, and a pipeline deploys on every push to the reference branch (not on tags, by hand or on another
    // branch): each change that reached it is a deployment
    if (!released.length && deploys.some((d) => d.onPush)) {
      const pushes = lines(await tryGit(cwd, ['log', '--first-parent', `--since=${new Date(from).toISOString()}`, '--format=%cI', to])).map(Date.parse).filter((at) => at <= now);
      for (const at of pushes) deployments.push({ at, tag: false, failed: false });
      source = pushes.length ? 'pushes' : 'none';
      count = pushes.length;
    }
    lead.push(...mine);
    repos.push({ repo: r.name, source, deployments: count, ...(mine.length ? { leadTimeHours: hours(median(mine)) } : {}), failed, pipelines: deploys.map((d) => d.label) });
  }
  // with postmortems, a failure is the incident they write down, blamed on the last deployment before it began
  const postmortems = k.pieces.filter((p) => (p.type as string) === 'postmortem');
  const incidents = postmortems.map(incidentOf).filter((x): x is { start: number; end?: number } => !!x && x.start >= from && x.start <= now);
  let failed: number, releases: number;
  if (postmortems.length) {
    const blamed = new Set<number>();
    for (const inc of incidents) {
      const i = deployments.reduce((best, d, j) => (d.at <= inc.start && inc.start - d.at <= within && (best < 0 || d.at > deployments[best].at) ? j : best), -1);
      if (i >= 0) blamed.add(i);
    }
    [failed, releases] = [blamed.size, deployments.length];
  } else [failed, releases] = [deployments.filter((d) => d.failed).length, deployments.filter((d) => d.tag).length];
  const restore = incidents.flatMap((x) => (x.end !== undefined && x.end >= x.start ? [x.end - x.start] : []));
  return {
    days, from: new Date(from).toISOString(), repos,
    deployments: deployments.length, perWeek: Math.round((deployments.length / (days / 7)) * 10) / 10,
    ...(lead.length ? { leadTimeHours: hours(median(lead)) } : {}),
    ...(releases ? { changeFailureRate: Math.round((failed / releases) * 1000) / 10 } : {}),
    failed, releases, failureSource: postmortems.length ? 'postmortems' : 'fixes',
    ...(restore.length ? { restoreHours: hours(median(restore)) } : {}),
    incidents: incidents.length,
  };
}

const span = (h?: number) => (h === undefined ? 'n/a' : h < 48 ? `${h} h` : `${Math.round((h / 24) * 10) / 10} days`);
/** The metrics as text, for the CLI. */
export function doraLines(d: Dora): string[] {
  return [
    `DORA, the last ${d.days} days (since ${d.from.slice(0, 10)})`,
    `- Deployment frequency: ${d.deployments} (${d.perWeek} a week)`,
    ...d.repos.map((r) => `  - ${r.repo}: ${r.deployments} ${r.source === 'tags' ? 'tags' : r.source === 'pushes' ? 'pushes a pipeline deploys' : 'deployments: no tag in the window and no pipeline that deploys on each push to its branch'}${r.pipelines.length ? `; deploys with ${r.pipelines.join(', ')}` : ''}`),
    `- Lead time for changes: ${span(d.leadTimeHours)}${d.leadTimeHours === undefined ? ' (no tag in the window: commit → first tag)' : ' (median, commit → first tag that contains it)'}`,
    `- Change failure rate: ${d.changeFailureRate === undefined ? 'n/a' : `${d.changeFailureRate} % (${d.failed} of ${d.releases} releases`}${d.changeFailureRate === undefined ? (d.failureSource === 'postmortems' ? ' (no deployment)' : ' (no tagged release)') : d.failureSource === 'postmortems' ? ' followed by a postmortem)' : ' followed by a fix or a revert)'}`,
    `- Time to restore: ${span(d.restoreHours)}${d.restoreHours === undefined ? ' (no postmortem with when it started and was restored)' : ` (median of ${d.incidents} incidents)`}`,
  ];
}
