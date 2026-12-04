/**
 * Laru's service, as the app sees it: started (or found running) through `laru open`, asked what is running, stopped
 * through `laru serve --stop`. The app runs Laru's own CLI with its own binary as Node (ELECTRON_RUN_AS_NODE), so there
 * is no other Node to install, and every rule of the service (one per machine, its token, its home) stays Laru's.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** How to run Laru: the binary that runs as Node, Laru's CLI, and the environment it runs in. */
export interface Laru { node: string; cli: string; env: NodeJS.ProcessEnv }

/** Runs Laru's CLI and gives what it printed. Its output may carry the token: it is returned, never logged. */
export function laru(l: Laru, args: string[], timeoutMs = 60_000): Promise<string> {
  return new Promise((ok, fail) => {
    execFile(l.node, [l.cli, ...args], { env: { ...l.env, ELECTRON_RUN_AS_NODE: '1' }, cwd: homedir(), timeout: timeoutMs, maxBuffer: 1 << 20 }, (e, out, err) => {
      if (e) fail(new Error(String(err).trim() || e.message));
      else ok(out);
    });
  });
}

/** Laru's home, as Laru finds it (packages/core/src/workspace.ts): LARU_HOME, else ~/.laru, else the old ~/.keelson alone. */
export function homeOf(env: NodeJS.ProcessEnv): string {
  const set = env.LARU_HOME ?? env.KEELSON_HOME; // legacy-name
  if (set) return set;
  const fresh = join(homedir(), '.laru'), old = join(homedir(), '.keelson'); // legacy-name
  return !existsSync(fresh) && existsSync(old) ? old : fresh;
}

/** The service daemon.json names, while its process is alive. */
export function running(home: string): { pid: number; port: number; version?: string } | undefined {
  try {
    const d = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8')) as { pid: number; port: number; version?: string };
    process.kill(d.pid, 0);
    return { pid: d.pid, port: d.port, version: d.version };
  } catch { return undefined; }
}

/** The service: its address with the token (for the window to sign in), its port, its version, and whether the app started it. */
export interface Service { url: string; port: number; version?: string; started: boolean }

/**
 * The address with the token of the service daemon.json names, when it answers to that token: the app opens at once,
 * with no CLI started to find it (a quarter of a second). Anything else (none, a stale file, another token) is undefined.
 */
async function liveService(home: string): Promise<Omit<Service, 'started'> | undefined> {
  try {
    const d = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8')) as { pid: number; port: number; token?: string; version?: string };
    process.kill(d.pid, 0);
    if (!d.token) return undefined;
    const url = `http://127.0.0.1:${d.port}/?token=${encodeURIComponent(d.token)}`;
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
    return r.status === 303 ? { url, port: d.port, version: d.version } : undefined;
  } catch { return undefined; /* no service, or not this one */ }
}

/**
 * Starts the service, or finds the one already running: by its file first, else as `laru open --browser` does. `monitor`
 * starts it in monitoring mode, for that many minutes (`laru serve --monitor`), never taking one already running.
 */
export async function openService(l: Laru, o: { monitor?: number } = {}): Promise<Service> {
  const home = homeOf(l.env);
  const live = o.monitor ? undefined : await liveService(home);
  if (live) return { ...live, started: false };
  const before = running(home);
  const url = (await laru(l, ['open', '--browser', ...(o.monitor ? ['--monitor', '--minutes', String(o.monitor)] : [])])).trim().split('\n').pop() ?? '';
  if (!/^http:\/\/127\.0\.0\.1:\d+\//.test(url)) throw new Error('`laru open` gave no address');
  const now = running(home);
  return { url, port: Number(new URL(url).port), version: now?.version, started: !before || before.pid !== now?.pid };
}

export const stopService = (l: Laru): Promise<string> => laru(l, ['serve', '--stop']);

/** The service's address on a workspace's page (`laru open` from inside one): the token signs in there as on the home page. */
export function atWorkspace(url: string, id?: string): string {
  if (!id) return url;
  const u = new URL(url);
  u.pathname = `/w/${encodeURIComponent(id)}/`;
  return u.toString();
}
/** Where the app is, written by the app each time it starts: what `laru open` launches instead of printing an address. */
export function recordApp(home: string, exec: string, version: string): void {
  try { mkdirSync(home, { recursive: true }); writeFileSync(join(home, 'app.json'), JSON.stringify({ exec, version })); } catch { /* a home it cannot write: laru open prints the address */ }
}

/** The API's session, in exchange for the token in the service's address: the cookie the page itself gets. */
export interface Api { base: string; cookie: string }
export async function signIn(url: string): Promise<Api> {
  const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
  if (r.status !== 303 || !cookie.startsWith('laru_')) throw new Error(`the service did not take its token (${r.status})`);
  return { base: new URL(url).origin, cookie };
}

/** Something a restart of the service would cut: a run in progress, or a live session («Probar en vivo»). */
export interface Open { workspace: string; id: string; kind?: string; title?: string }

/** What is running now, in every workspace the service knows. */
export async function openRuns(api: Api): Promise<Open[]> {
  const get = async <T>(path: string): Promise<T> => {
    const r = await fetch(api.base + path, { headers: { cookie: api.cookie }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`${path} answered ${r.status}`);
    return r.json() as Promise<T>;
  };
  const out: Open[] = [];
  for (const w of await get<Array<{ id?: string; exists?: boolean }>>('/api/workspaces')) {
    if (!w.id || w.exists === false) continue;
    for (const r of await get<Array<{ id: string | number; kind?: string; title?: string }>>(`/api/w/${encodeURIComponent(w.id)}/runs?running=1`)) {
      out.push({ workspace: w.id, id: String(r.id), kind: r.kind, title: r.title });
    }
  }
  return out;
}

/**
 * Waits until nothing runs: asks every `everyMs`, and tells `onWait` what is still running each time. A question that
 * fails is asked again, never taken for «nothing runs».
 */
export async function whenFree(list: () => Promise<Open[]>, o: { everyMs?: number; onWait?: (open: Open[] | Error) => void; signal?: AbortSignal } = {}): Promise<void> {
  for (;;) {
    o.signal?.throwIfAborted();
    const open = await list().catch((e: Error) => e);
    if (Array.isArray(open) && !open.length) return;
    o.onWait?.(open);
    await new Promise((r) => setTimeout(r, o.everyMs ?? 15_000));
  }
}
