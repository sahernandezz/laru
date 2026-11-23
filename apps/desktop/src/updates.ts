/**
 * The app's updates: the newest release of Laru on GitHub, with the app for this system when it carries one, and, on a
 * Mac, its installation once nothing runs: a restart of the service would cut a run, or a live session, in the middle.
 */
import { whenFree, type Open } from './service.ts';

export const REPO = 'sahernandezz/laru';
/**
 * An address of Laru's own on GitHub (its releases' pages and downloads), as fetch would resolve it: what a release
 * names elsewhere is not followed, nor downloaded and installed.
 */
const ours = (url: string | undefined): string | undefined => {
  try { const u = new URL(url ?? ''); return u.origin === 'https://github.com' && u.pathname.startsWith(`/${REPO}/`) ? u.href : undefined; } catch { return undefined; }
};

const parse = (v: string) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(v.trim());
  return m ? { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4]?.split('.') ?? [] } : undefined;
};

/** SemVer's order: by number, a release above its pre-releases, pre-release parts as numbers when they are. */
export function compare(a: string, b: string): number {
  const x = parse(a), y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (!x.pre.length || !y.pre.length) return (y.pre.length ? 1 : 0) - (x.pre.length ? 1 : 0);
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) { if (Number(p) !== Number(q)) return Number(p) - Number(q); }
    else if (pn !== qn) return pn ? -1 : 1;
    else if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

/** The app of a version for this system and architecture, as a release carries it (what `pack.ts` makes). */
export const assetName = (version: string, arch: string, platform: string = process.platform): string =>
  platform === 'win32' ? `Laru-${version}-win-${arch}.zip` : platform === 'linux' ? `Laru-${version}-linux-${arch}.tar.gz` : `Laru-${version}-mac-${arch}.zip`;

export interface Release { version: string; page: string; app?: { name: string; url: string; size: number } }

interface GitHubRelease { tag_name?: string; draft?: boolean; html_url?: string; assets?: Array<{ name?: string; browser_download_url?: string; size?: number }> }

/** The newest of the releases GitHub lists (drafts aside), and its app for this architecture when it carries one. */
export function newest(list: unknown, arch: string): Release | undefined {
  const all = (Array.isArray(list) ? (list as GitHubRelease[]) : []).filter((r) => !r.draft && r.tag_name && parse(r.tag_name));
  const top = all.sort((a, b) => compare(b.tag_name!, a.tag_name!))[0];
  if (!top) return undefined;
  const version = top.tag_name!.replace(/^v/, '');
  const a = top.assets?.find((x) => x.name === assetName(version, arch) && ours(x.browser_download_url));
  return { version, page: ours(top.html_url) ?? `https://github.com/${REPO}/releases`, ...(a ? { app: { name: a.name!, url: ours(a.browser_download_url)!, size: a.size ?? 0 } } : {}) };
}

/** A release newer than `current`, from GitHub's list (pre-releases count: Laru is in beta). */
export async function check(current: string, arch: string, get: (url: string) => Promise<unknown> = getJson): Promise<Release | undefined> {
  const r = newest(await get(`https://api.github.com/repos/${REPO}/releases?per_page=30`), arch);
  return r && compare(r.version, current) > 0 ? r : undefined;
}

async function getJson(url: string): Promise<unknown> {
  const r = await fetch(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Laru-desktop' }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  return r.json();
}

/** What an installation does, each step its own so its order can be checked without an app to replace. */
export interface Steps {
  /** the new app, downloaded and checked; its path */
  fetchApp: () => Promise<string>;
  /** what runs now */
  open: () => Promise<Open[]>;
  stop: () => Promise<unknown>;
  /** the new app in place of this one */
  swap: (next: string) => Promise<unknown>;
  relaunch: () => void;
  everyMs?: number;
  onWait?: (open: Open[] | Error) => void;
  /** gives up waiting (an AbortError) */
  signal?: AbortSignal;
}

/**
 * The new app is fetched first (the slow part, while the runs go on); then, once nothing runs, the service stops, the
 * new app takes this one's place and starts.
 * Known limit: a run started between the last «nothing runs» and the stop is cut; ask the service to hold new runs if it shows.
 */
export async function installWhenFree(s: Steps): Promise<void> {
  const next = await s.fetchApp();
  await whenFree(s.open, { everyMs: s.everyMs, onWait: s.onWait, signal: s.signal });
  await s.stop();
  await s.swap(next);
  s.relaunch();
}
