/**
 * Docker through its CLI, never a shell: arguments are an array, and the process gets a minimal environment so
 * nothing from the user's shell leaks into a compose interpolation. Everything Laru creates carries its labels,
 * and everything Laru removes is selected by those labels — never by a project name, never by `compose down`.
 */
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { laruHome, withLock, workspaceKey, type Workspace } from '@laru/core';

export { withLock, workspaceKey };

/**
 * The labels keep the name the product had before it was called Laru: containers, networks and volumes made then carry them,
 * and a new name would leave them unseen (never stopped, never removed). Known limit: renaming them needs every env destroyed first.
 */
export const LABEL = {
  workspace: 'keelson.workspace', // legacy-name
  app: 'keelson.app', // legacy-name
  env: 'keelson.env', // legacy-name
  run: 'keelson.run', // legacy-name
  service: 'keelson.service', // legacy-name
  cache: 'keelson.cache', // legacy-name
  tool: 'keelson.tool', // legacy-name
} as const;

/** The environment a docker process runs with: PATH, HOME, DOCKER_* and whatever the caller adds (KS_* values). */
export function dockerEnv(extra: Record<string, string> = {}): Record<string, string> {
  const keep = Object.entries(process.env).filter(([k]) => k === 'PATH' || k === 'HOME' || k.startsWith('DOCKER_')) as Array<[string, string]>;
  return { ...Object.fromEntries(keep), ...extra };
}

export class DockerError extends Error {
  readonly stderr: string;
  readonly args: string[];
  /** it ran out of time: Docker hung */
  readonly timedOut: boolean;
  constructor(args: string[], stderr: string, timedOut = false) { super(`docker ${args.slice(0, 3).join(' ')}: ${timedOut ? 'Docker did not answer in time' : stderr.trim().split('\n').slice(-3).join(' ')}`); this.stderr = stderr; this.args = args; this.timedOut = timedOut; }
}

/**
 * How long a question to Docker (ps, inspect, stats, a list) may take before it is given up on: one that hangs never holds
 * a screen, even when Docker answered a moment before. A build, an up or an exec has no limit unless its caller gives one.
 */
export const DOCKER_READ = { ms: 20_000 };
const isRead = (args: string[]) => ['ps', 'inspect', 'stats', 'info', 'version'].includes(args[0]) || ['ls', 'inspect'].includes(args[1]);

/**
 * What Docker says of Laru's containers and networks, asked once for every screen that wants it. Callers at once share
 * one question. In Laru's service, which follows Docker's events (followDocker), an answer is kept until an event says a
 * container or network changed, a docker command of Laru's changes one, or 30 s pass: every `docker` a screen started was
 * a process, and from Windows each one holds the service's only thread for about a tenth of a second while it starts.
 * Anywhere else (a command, a test) every call asks.
 */
let generation = 0, following = false;
/** Commands that change no container or network: they leave what was asked as it was. */
const KEEPS = new Set(['exec', 'logs', 'cp', 'stats', 'events', 'build', 'buildx', 'pull', 'push', 'image', 'images', 'tag', 'save', 'load', 'history', 'top', 'port', 'diff', 'export', 'login', 'logout', 'context', 'manifest']);
const changing = (args: string[]) => { if (!isRead(args) && !KEEPS.has(args[0] ?? '')) generation++; };
export function untilChange<T>(ask: () => Promise<T>): () => Promise<T> {
  let kept: { p: Promise<T>; at: number; done: boolean; gen: number } | undefined;
  return () => {
    if (kept && kept.gen === generation && (!kept.done || (following && Date.now() - kept.at < 30_000))) return kept.p;
    const me = { p: ask(), at: Date.now(), done: false, gen: generation };
    kept = me;
    me.p.then(() => { me.done = true; me.at = Date.now(); }, () => { if (kept === me) kept = undefined; });
    return me.p;
  };
}
/** How many times Docker's state changed, while this process follows its events; undefined when it does not (then nothing is known to hold). */
export const dockerChanges = (): number | undefined => (following ? generation : undefined);
/** The events that change a container's or a network's state; not a healthcheck's exec, which comes every few seconds. */
const EVENTS = ['create', 'start', 'restart', 'stop', 'die', 'kill', 'destroy', 'pause', 'unpause', 'oom', 'rename', 'update', 'health_status', 'connect', 'disconnect', 'remove'];
let follower: ReturnType<typeof spawn> | undefined;
/** Follows Docker's events for as long as this process lives (Laru's service): what untilChange keeps lasts until one comes. */
export function followDocker(): void {
  if (follower) return;
  const p = spawn('docker', ['events', '--format', '{{.Type}}', '--filter', 'type=container', '--filter', 'type=network', ...EVENTS.flatMap((e) => ['--filter', `event=${e}`])], { env: dockerEnv(), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  follower = p;
  p.stdout?.on('data', () => { generation++; });
  p.once('spawn', () => { generation++; following = true; });
  // Docker down, restarted or not there: every call asks again until it follows again
  let over = false;
  const end = () => { if (over) return; over = true; following = false; generation++; follower = undefined; setTimeout(followDocker, 30_000).unref(); };
  p.once('close', end).once('error', end);
  p.unref();
  (p.stdout as { unref?: () => void } | null)?.unref?.();
  if (!exitHook) { exitHook = true; process.once('exit', () => follower?.kill()); }
}
let exitHook = false;

export function docker(args: string[], opts: { env?: Record<string, string>; input?: string; cwd?: string; timeoutMs?: number; watch?: boolean } = {}): Promise<string> {
  changing(args);
  return new Promise((resolve, reject) => {
    const child = execFile('docker', args, { env: dockerEnv(opts.env), cwd: opts.cwd, maxBuffer: 512 * 1024 * 1024, timeout: opts.timeoutMs ?? (isRead(args) ? DOCKER_READ.ms : 0) }, (err, stdout, stderr) => {
      changing(args);
      // a question that ran out of time: until the next ask, screens take Docker as not answering
      // a question that ran out of time: until the next ask, screens take Docker as not answering (a hung engine holds no screen)
      // (the watch's own question is judged by checkDocker, which tells a slow engine from a hung one)
      if (err?.killed) { if (!opts.watch) noteDocker(false, undefined, 'Docker did not answer in time'); return reject(new DockerError(args, String(stderr), true)); }
      if (err) return reject(new DockerError(args, String(stderr || err.message)));
      resolve(String(stdout));
    });
    if (opts.input !== undefined) { child.stdin?.end(opts.input); }
  });
}

/** Streams a long docker command (build, up) line by line into `onLine`, and resolves with its exit code. */
/**
 * Laru's own BuildKit (`docker buildx`, docker-container driver): what Laru builds leaves its cache there, Laru's alone,
 * and that is the only build cache its cleanup trims. Docker's own builder, shared with every other project on the
 * machine, is never touched. Created on first use; false when it cannot be (then Laru builds with Docker's own).
 */
export const BUILDER = 'laru';
let builderReady: Promise<boolean> | undefined;
// Laru marks the builder it creates; one named `laru` without the mark is someone else's and is never used or trimmed
const MARK = 'LARU_BUILDER';
const inspectBuilder = () => docker(['buildx', 'inspect', BUILDER], { timeoutMs: DOCKER_READ.ms }).then((o) => (o.includes(MARK) ? 'ours' : 'theirs'), () => 'none');
export const hasBuilder = async () => (await inspectBuilder()) === 'ours';
export const laruBuilder = (): Promise<boolean> => (builderReady ??= inspectBuilder().then((s) => s !== 'none' ? s === 'ours'
  // two ups at once both create it: the one that loses still finds it
  : docker(['buildx', 'create', '--name', BUILDER, '--driver', 'docker-container', '--driver-opt', `env.${MARK}=1`], { timeoutMs: 120_000 }).then(() => true, hasBuilder)));
/** A build Laru's builder cannot do and Docker's own can: an image only on this machine, a registry behind its own certificate or network. */
export const BUILDER_REACH = /failed to resolve source metadata|pull access denied|x509|certificate|no such host|failed to do request|i\/o timeout|connection refused|no builder/i;

export function dockerStream(args: string[], onLine: (line: string) => void, opts: { env?: Record<string, string>; cwd?: string; signal?: AbortSignal; input?: string } = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    changing(args);
    const child = spawn('docker', args, { env: dockerEnv(opts.env), cwd: opts.cwd, signal: opts.signal });
    if (opts.input !== undefined) child.stdin.end(opts.input);
    let buf = '';
    const feed = (c: Buffer) => { buf += c.toString(); const lines = buf.split('\n'); buf = lines.pop()!; lines.forEach(onLine); };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', (e) => (e.name === 'AbortError' ? resolve(0) : reject(e)));
    child.on('close', (code) => { changing(args); if (buf) onLine(buf); resolve(code ?? 1); });
  });
}

export const dockerJson = async <T>(args: string[]): Promise<T> => JSON.parse(await docker(args)) as T;

export async function dockerAvailable(): Promise<{ ok: boolean; server?: string; error?: string }> {
  try { return { ok: true, server: (await docker(['version', '--format', '{{.Server.Version}}'], { timeoutMs: 10_000 })).trim() }; }
  catch (e) { const msg = (e as Error).message, hint = dockerHint(msg, inWsl()); return { ok: false, error: hint ? `${msg.split('\n')[0]}. ${hint}` : msg }; }
}

/**
 * Docker as last seen: whether it answers, its version or what it said, and since when it is so. One place asks
 * (`docker version`, at most every 10 s, never for longer than 5 s) and every screen reads what it found: a screen that
 * only shows an env's state does not wait on a Docker that is down or hung (each request it held took one of the
 * browser's six connections, and the evidence waited behind them). `ok` is null until the first answer.
 */
export interface DockerState { ok: boolean | null; version?: string; error?: string; since: number; at: number }
let seen: DockerState = { ok: null, since: Date.now(), at: 0 }, asking: Promise<boolean> | undefined, lastOk = 0;
const noteDocker = (ok: boolean, version?: string, error?: string): boolean => {
  const now = Date.now();
  seen = { ok, version, error, since: ok === seen.ok ? seen.since : now, at: now };
  if (ok) lastOk = now;
  return ok;
};
/**
 * The watch's own question (`docker version`) that ran out of time: Docker is slow, not down (an engine in WSL starting,
 * Docker Desktop's VM waking from Resource Saver, a busy machine), and only taken as down when it has not answered for a
 * minute. Down at the first slow answer, a WSL engine read «Docker caído» every few minutes while it was there. Another
 * question that hangs while `version` answers is a hung engine, and screens stop asking it (docker() above).
 */
export const SLOW_GRACE = { ms: 60_000 };
const noteSlow = (): boolean => (seen.ok && Date.now() - lastOk < SLOW_GRACE.ms ? true : noteDocker(false, undefined, 'Docker did not answer in time'));
export const dockerState = (): DockerState => seen;
/** Asks Docker now (one ask at a time: a second caller shares it). */
export function checkDocker(): Promise<boolean> {
  return asking ??= docker(['version', '--format', '{{.Server.Version}}'], { timeoutMs: DOCKER_CHECK.ms, watch: true })
    .then((v) => { const was = seen.ok; const ok = noteDocker(true, v.trim()); if (was === false) void keepEngineOn(); return ok; }, (e: Error) => {
      if (e instanceof DockerError && e.timedOut) return noteSlow();
      // from Windows, an engine in a WSL distribution that WSL shut down: start that distribution again, and keep it on
      if (process.platform === 'win32') void wakeEngine();
      const msg = e.message.split('\n')[0], hint = dockerHint(msg, inWsl());
      return noteDocker(false, undefined, hint ? `${msg}. ${hint}` : msg);
    })
    .finally(() => { asking = undefined; });
}
/** Whether Docker answers, by the last ask when it is under 10 s old; only the very first ask is waited for. */
export function dockerAnswers(): Promise<boolean> {
  if (Date.now() - seen.at > 10_000) void checkDocker();
  return seen.ok === null ? (asking ?? checkDocker()) : Promise.resolve(seen.ok);
}

/** Linux inside WSL2: Docker there is Docker Desktop's integration or Docker Engine installed in the distribution. */
export const inWsl = (): boolean => {
  try { return process.platform === 'linux' && /microsoft/i.test(readFileSync('/proc/version', 'utf8')); } catch { return false; }
};
/** How long the watch's own question may take: through WSL an answer takes longer (wsl.exe in between, an engine waking). */
export const DOCKER_CHECK = { ms: process.platform === 'win32' || inWsl() ? 15_000 : 5000 };

/** `docker info`'s `{{.OperatingSystem}}|{{.KernelVersion}}`: an engine on WSL's kernel that is not Docker Desktop's (or Rancher's) runs in a distribution of the user's. */
export const wslEngine = (info: string): boolean => {
  const [os = '', kernel = ''] = info.trim().split('|');
  return /microsoft/i.test(kernel) && !/Docker Desktop|Rancher Desktop/i.test(os);
};
/** The distributions `wsl.exe -l -q` names (UTF-16 unless WSL_UTF8 is heard), without Docker Desktop's and Rancher's own. */
export const wslNames = (out: Buffer): string[] => (out.includes(0) ? out.toString('utf16le') : out.toString('utf8')).split(/\r?\n/)
  .map((l) => l.replace(/^\uFEFF/, '').trim()).filter((d) => d && !/^(docker-desktop|rancher-desktop)/i.test(d));
const wslExe = (args: string[]) => new Promise<{ ok: boolean; out: Buffer }>((done) =>
  execFile('wsl.exe', args, { encoding: 'buffer', env: { ...process.env, WSL_UTF8: '1' }, timeout: 15_000, windowsHide: true }, (e, out) => done({ ok: !e, out })));
/**
 * While a container runs in the distribution (its shim is a process there) or Laru's service runs (its daemon.json, $1,
 * a Windows path when Laru runs on Windows, read through wslpath), and one such loop at a time. Kept on only while
 * containers ran, the engine went down with the last one, and Laru read «Docker caído» until someone opened WSL.
 */
const KEEP_ON = "exec flock -n /tmp/laru-keeps-docker-on sh -c 'f=$(wslpath -u \"$1\" 2>/dev/null || printf %s \"$1\"); while grep -qsx containerd-shim /proc/[0-9]*/comm || [ -f \"$f\" ]; do sleep 30; done' sh \"$1\"";
const keepOn = (distro: string) => spawn('wsl.exe', ['-d', distro, '-e', 'sh', '-c', KEEP_ON, 'sh', join(laruHome(), 'daemon.json')], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => undefined).unref();
/** The distribution the engine was found in, kept in Laru's home: from Windows, the one to start when Docker no longer answers. */
const engineFile = () => join(laruHome(), 'wsl-engine.json');
const rememberedEngine = (): string | undefined => { try { return (JSON.parse(readFileSync(engineFile(), 'utf8')) as { distro?: string }).distro; } catch { return undefined; } };
let wokenAt = 0;
/** Starts the remembered distribution and its keep-on loop (which is what starts it), at most once a minute. */
async function wakeEngine(): Promise<void> {
  const distro = engineDistro || rememberedEngine();
  if (!distro || Date.now() - wokenAt < 60_000) return;
  wokenAt = Date.now();
  keepOn(distro);
}
let engineDistro: string | null | undefined;
/**
 * Docker Engine installed in a WSL distribution: WSL shuts a distribution down 15 s after its last session from Windows
 * ends (instanceIdleTimeout), dockerd and every container with it, so an env died between two runs. From the service's
 * start and every up, run or session, a session of Laru's keeps that distribution on while Laru's service or any
 * container runs there, and ends by itself when neither is left.
 * From Windows it is the running distribution where dockerd is; inside WSL, Laru's own (its terminal may close).
 * Docker Desktop keeps its own on. Says which, once.
 */
export async function keepEngineOn(log: (line: string) => void = () => undefined): Promise<void> {
  if (engineDistro === null || !(process.platform === 'win32' || inWsl())) return;
  try {
    if (engineDistro === undefined) {
      if (!wslEngine(await docker(['info', '--format', '{{.OperatingSystem}}|{{.KernelVersion}}'], { timeoutMs: 10_000 }))) { engineDistro = null; return; }
      let found = process.platform === 'win32' ? undefined : process.env.WSL_DISTRO_NAME;
      if (process.platform === 'win32') for (const d of wslNames((await wslExe(['-l', '-q', '--running'])).out)) if ((await wslExe(['-d', d, '-e', 'sh', '-c', 'grep -qsx dockerd /proc/[0-9]*/comm'])).ok) { found = d; break; }
      engineDistro = found ?? null;
      if (found) {
        try { mkdirSync(laruHome(), { recursive: true }); writeFileSync(engineFile(), JSON.stringify({ distro: found })); } catch { /* found again next time */ }
        log(`laru: Docker runs in the WSL distribution ${found}; Laru keeps it on while Laru's service or its containers run (WSL shuts an idle one down, and Docker with it)\n`);
      }
    }
    if (engineDistro) keepOn(engineDistro);
  } catch {
    // Docker did not answer: from Windows, the distribution it ran in last time is started; the next up or run asks again
    if (process.platform === 'win32') void wakeEngine();
  }
}

/**
 * What to do when Docker does not answer, from what it said. Inside WSL2 without Docker Desktop, Docker Engine lives in
 * the distribution itself: nothing starts its daemon unless systemd does, and the socket is root's until the user
 * joins the docker group.
 */
export function dockerHint(error: string, wsl: boolean): string | undefined {
  if (/ENOENT|not found|command not found/i.test(error)) return wsl
    ? 'Docker is not installed in this WSL distribution: install Docker Engine in it (docs.docker.com/engine/install/ubuntu) or turn on Docker Desktop\'s WSL integration for it'
    : 'Docker is not installed, or not on PATH: install Docker Desktop or Docker Engine';
  if (/permission denied/i.test(error)) return 'your user cannot use the Docker socket: run `sudo usermod -aG docker $USER`, then open a new terminal';
  if (/cannot connect to the docker daemon|is the docker daemon running|error during connect|no such file or directory.*docker\.sock/i.test(error)) return wsl
    ? 'the Docker daemon is not running in this WSL distribution: start it with `sudo service docker start`; to have WSL start it, set `[boot] systemd=true` in /etc/wsl.conf, run `wsl --shutdown` from Windows, then `sudo systemctl enable --now docker`'
    : 'the Docker daemon is not running: start Docker Desktop, or `sudo systemctl start docker`';
  return undefined;
}

/** `--filter label=…` arguments for this workspace, optionally narrowed to an env and a run. */
export function byLabel(ws: Pick<Workspace, 'root'>, scope: { env?: string; run?: string } = {}): string[] {
  const f = ['--filter', `label=${LABEL.workspace}=${workspaceKey(ws)}`];
  if (scope.env) f.push('--filter', `label=${LABEL.env}=${scope.env}`);
  if (scope.run) f.push('--filter', `label=${LABEL.run}=${scope.run}`);
  return f;
}

const ids = (out: string) => out.split('\n').map((s) => s.trim()).filter(Boolean);

export interface DestroyReport {
  containers: number; networks: number; volumes: number; left: string[];
  /** stopped, not removed: its containers and their volumes (its data) are there at its next up */
  kept?: boolean;
}

/**
 * Removes what carries this workspace's (and env's) labels: containers with their anonymous volumes, networks,
 * then named volumes except caches. It re-queries at the end and names anything left over.
 */
export async function destroyByLabel(ws: Pick<Workspace, 'root'>, scope: { env: string; run?: string; caches?: boolean; dryRun?: boolean; keep?: boolean }): Promise<DestroyReport> {
  const f = byLabel(ws, scope);
  // Without a run it is the base env: the instances of the same env (a flow's environment, a run) carry its env label too and stay.
  const base = scope.run === undefined;
  const own = async (kind: 'ps' | 'network' | 'volume') => {
    const args = kind === 'ps' ? ['ps', '-a'] : [kind, 'ls'];
    const rows = (await docker([...args, ...f, '--format', `{{${kind === 'ps' ? '.ID' : '.Name'}}}|{{.Label "${LABEL.run}"}}`])).split('\n').map((l) => l.trim()).filter(Boolean);
    return rows.map((r) => r.split('|')).filter(([, run]) => !base || !run).map(([id]) => id);
  };
  const containers = await own('ps');
  const networks = await own('network');
  const volumes = await own('volume');
  // kept: its containers stop and stay, so every volume they use (its data, an anonymous one too) is there when they start again
  if (scope.keep) {
    if (!scope.dryRun && containers.length) await docker(['stop', ...containers]);
    return { containers: containers.length, networks: 0, volumes: 0, left: [], kept: true };
  }
  // Cache volumes carry no env label, so they are only removed when asked for.
  const cacheVols = scope.caches ? ids(await docker(['volume', 'ls', '-q', '--filter', `label=${LABEL.workspace}=${workspaceKey(ws)}`, '--filter', `label=${LABEL.cache}=1`])) : [];
  const vols = [...new Set([...volumes, ...cacheVols])];
  if (scope.dryRun) return { containers: containers.length, networks: networks.length, volumes: vols.length, left: [] };
  if (containers.length) await docker(['rm', '-f', '-v', ...containers]);
  for (const n of networks) await docker(['network', 'rm', n]).catch(() => undefined);
  for (const v of vols) await docker(['volume', 'rm', '-f', v]).catch(() => undefined);
  const left = [...await own('ps'), ...await own('network'), ...await own('volume')];
  return { containers: containers.length, networks: networks.length, volumes: vols.length, left };
}

export interface ContainerState {
  id: string; name: string; service: string; state: string; health?: string; exitCode: number; oomKilled: boolean;
  /** `ip` is the first network's; a joint env's container is on several (`ips`) */
  image: string; ip?: string; ips: string[]; ports: Array<{ container: number; host?: number }>; startedAt: string; labels: Record<string, string>;
  /** output of the last failed health probe */
  probe?: string;
  /** what Docker does when it stops (`on-failure`, `always`, `unless-stopped`, or `no`), and how many times it started it again */
  restartPolicy?: string; restarts?: number;
}

/** Every container of this env with its state, health, IP and published ports, in one inspect. */
/** Each env's containers as Docker inspects them, asked once for every screen that wants them (untilChange). */
const asked = new Map<string, () => Promise<any[]>>();
const containersOf = (ws: Pick<Workspace, 'root'>, env: string, run?: string): Promise<any[]> => {
  const key = `${ws.root}\0${env}\0${run ?? ''}`;
  const ask = asked.get(key) ?? asked.set(key, untilChange(async (): Promise<any[]> => {
    for (let tries = 1; ; tries++) {
      const list = ids(await docker(['ps', '-aq', ...byLabel(ws, { env, run })]));
      if (!list.length) return [];
      // While compose recreates a service, a container listed a moment ago can be gone: list again.
      const raw = await dockerJson<any[]>(['inspect', ...list]).catch((e: Error) => { if (tries < 3 && /no such object/i.test(e.message)) return null; throw e; });
      if (raw) return raw;
    }
  })).get(key)!;
  return ask();
};

/** Every container of this env with its state, health, IP and published ports, in one inspect. */
export async function inspectEnv(ws: Pick<Workspace, 'root'>, env: string, run?: string): Promise<ContainerState[]> {
  const raw = await containersOf(ws, env, run);
  return raw.map((c) => ({
    id: c.Id.slice(0, 12), name: String(c.Name).replace(/^\//, ''), service: c.Config.Labels?.[LABEL.service] ?? c.Config.Labels?.['com.docker.compose.service'] ?? '',
    state: c.State.Status, health: c.State.Health?.Status, exitCode: c.State.ExitCode, oomKilled: Boolean(c.State.OOMKilled), image: c.Config.Image,
    ip: Object.values(c.NetworkSettings?.Networks ?? {}).map((n: any) => n.IPAddress).find(Boolean),
    ips: Object.values(c.NetworkSettings?.Networks ?? {}).map((n: any) => String(n.IPAddress ?? '')).filter(Boolean),
    ports: Object.entries(c.NetworkSettings?.Ports ?? {}).map(([k, v]: [string, any]) => ({ container: parseInt(k, 10), host: v?.[0]?.HostPort ? Number(v[0].HostPort) : undefined })),
    startedAt: c.State.StartedAt, labels: c.Config.Labels ?? {},
    probe: (c.State.Health?.Log ?? []).filter((l: any) => l.ExitCode !== 0).map((l: any) => String(l.Output).trim()).pop() || undefined,
    restartPolicy: c.HostConfig?.RestartPolicy?.Name ?? '', restarts: Number(c.RestartCount ?? 0),
  }));
}

/** Docker's sizes as bytes: `77.3MB`, `20.9kB` (SI) and `1.2GiB` (binary). */
export const sizeBytes = (s: string) => { const m = s.trim().match(/^([\d.]+)\s*([KMGT]?i?B)$/i); if (!m) return 0; const u = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4 }[m[2].toUpperCase()] ?? 1; return Math.round(Number(m[1]) * u); };

export interface ContainerStats { id: string; name: string; cpu: number; memBytes: number; memLimit: number }

/** One `docker stats --no-stream` over the env's running containers. */
export async function stats(ids: string[]): Promise<ContainerStats[]> {
  if (!ids.length) return [];
  const out = await docker(['stats', '--no-stream', '--format', '{{json .}}', ...ids]).catch(() => '');
  return out.split('\n').filter(Boolean).map((l) => { const j = JSON.parse(l); const [used, limit] = String(j.MemUsage).split('/'); return { id: String(j.ID ?? ''), name: j.Name, cpu: parseFloat(j.CPUPerc) || 0, memBytes: sizeBytes(used), memLimit: sizeBytes(limit ?? '') }; });
}

/**
 * The same, for screens that show it: `docker stats` samples for about two seconds, so a page waiting on it waits that
 * long on every refresh. The last sample of those containers comes back at once and a new one is taken behind it when
 * it is older than `fresh`; only the first ask of a set waits. Decisions (admission, room for an env) keep `stats`.
 */
const sampled = new Map<string, { at: number; value: ContainerStats[]; pending?: Promise<ContainerStats[]> }>();
export function recentStats(ids: string[], fresh = 10_000): Promise<ContainerStats[]> {
  const key = [...ids].sort().join(','), now = Date.now(), hit = sampled.get(key);
  for (const [k, v] of sampled) if (now - v.at > 600_000 && !v.pending && k !== key) sampled.delete(k);
  const take = () => {
    const pending = stats(ids).then((value) => { sampled.set(key, { at: Date.now(), value }); return value; }, () => { sampled.set(key, { at: Date.now(), value: hit?.value ?? [] }); return hit?.value ?? []; });
    sampled.set(key, { at: hit?.at ?? 0, value: hit?.value ?? [], pending });
    return pending;
  };
  if (!hit) return take();
  if (!hit.at && hit.pending) return hit.pending;
  if (now - hit.at > fresh && !hit.pending) void take();
  return Promise.resolve(hit.value);
}

// Locks live in core (folder projects hash under one too), as files under ~/.laru/locks/.
/** One env (or one ephemeral run of it): its up, down, data snapshot or reset, and a whole run on it. */
export const envLock = (ws: Pick<Workspace, 'root'>, env: string, run?: string) => join(laruHome(), 'locks', `env-${workspaceKey(ws)}-${env}${run ? `-r${run}` : ''}.lock`);
/** The machine: claims, render, pull, build, admission and `compose up -d`, one env at a time. Always taken after an env lock. */
export const machineLock = () => join(laruHome(), 'locks', 'machine.lock');
/** Takes a lock and hands back its release, for a span that is not one function (an up holds the machine until compose returns). */
export const hold = (what: string, file: string, onWait?: (holder: string) => void) => new Promise<() => void>((ok, fail) => {
  withLock(what, () => new Promise<void>((release) => ok(() => release())), onWait, file).catch(fail);
});
