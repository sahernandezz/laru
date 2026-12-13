/**
 * The local service behind the interface: one per machine, a JSON API over every registered workspace plus the built
 * web app. A workspace's routes live under `/api/w/<id>/`; the machine's (`/api/workspaces`, `/api/machine`) beside
 * them. It listens on 127.0.0.1 only, accepts only `localhost` Host headers (DNS rebinding) and refuses a request that
 * another page makes (Fetch Metadata), a POST that is not JSON and being framed. `laru serve` and `laru open` always
 * start it with a token (serveOptions): every API call but `/api/ping`, and every page, needs the session cookie, handed
 * out once in exchange for the token kept in ~/.laru/daemon.json (0600), and kept across restarts. A container reaches
 * 127.0.0.1 through host.docker.internal with any Host header it likes: only that secret keeps it out.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { chmodSync, closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, watch, watchFile, unwatchFile, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream';
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { basename, dirname, extname, join, normalize, relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CLEANUP_EVERY_MS, FFMPEG, followDocker, dockerChanges, optimizeVideo, optimizeVideos, putInPlace, renamedInFlow, lastCleanup, lastRunsPrune, workspacesDisk, combineScreens, flowEnvDown, flowEnvStatus, flowEnvUp, instanceOf, instancesOf, prepareInstance, diskReport, dirBytes, dirSize, retainedOf, checkDocker, keepEngineOn, dockerAnswers, dockerState, dockerSizes, envLock, heldByEnvs, prune, readConfig, readRunnerFile, runnerFile, runnerFiles, recentStats, docker, withLock, workspaceKey, writeConfig, type PruneWhat } from '@laru/runtime';
import { testContractsOn, mail, sqs, vaultServices, shareRunEvidence, recordingOf, blobOf, browseRecorded, readKey, READS, STATE_LIMITS, WITHHELD, type Recording, envFor, envProjects, flowDir, flowProjects, runDir, proposeJoint, maskJson, mockContracts, sweepOrphans, readRules, saveFaults, setFaults, setMockMode, kafka, storage, mongo, rabbit, redis, custom, cancelRun, compareRuns, failedFlows, markSession, openSessionBrowser, phonesOf, screenOf, sessionToFlow, sessionToScenario, approveBehavior, behaviorIn, readApproved, readVisual, fidelity, applyScenario, provisionScenario, appliedOn, listScenarios, scenarioState, ScenarioConfirm, shown, sessionBrowser, sessionTrace, startSession, stopSession, listFlows, listRuns, readRun, readTrace, runsDir, startRun, connection, query as dbQuery, reset as dbReset, rows as dbRows, schema as dbSchema, snapshot as dbSnapshot, storeOf, stores as dbStores, storePassword, updateRow, updateSql, type Browse, type RowUpdate, down, envDir, envMasker, missingVars, listEnvs, loadEnvSpec, logs, revealVar, varValues, mountAll, mountedOf, rebuildText, setVar, status, unsetVar, up, varTable, importEnvFile, type Level } from '@laru/runtime';
import { endpointMatcher, flowLast, pulseOf, seenIn, seenInJournal, type EndpointMatch, type FlowLast, type Seen, type Trace, type TrafficRecord } from '@laru/trace';
import { affected, doctorChecks, hookAnswer, pickEnv, runEnv, screenFindings, writeJoint, writeUrlEnv } from './env-cli.ts';
import { agreementText, appHome, byCwd, envOf, keepKnowledge, loadAgreement, idOf, initWorkspace, isWorkspace, laruHome, loadRegistry, realRoot, register, resolveId, stateDir, touch, unregister, type HookInput } from '@laru/core';
import { toMermaid } from '@laru/diagrams';
import { deployMap, deployFeatures, infraDiagram, testFeatures, changeText, pieceChanges, infraCost, lastCost, webBudget, loadContrast, acceptFinding, ciLocalPlan, ciStatus, contractReports, withEvidence, addRepo, queueContracts, CONTAINERS, codeReview, coverage, coveragePlan, diffCoverage, planMutation, recordMutation, repoMutation, recordRun, releaseNotes, releaseNotesMd, dora, issueState, prBody, specTicket, testPlanContrast, sloContrast, traceability, specProgress, appCoverage, pieceCoverageIn, auditWorkspace, deliveryOf, lastAudit, homesOf, DEFAULT_IGNORE, docsLang, documentNote, endpointIn, deriveDiagram, derivedList, evaluateConventions, freshness, liveOf, runPlan, firstErrors, testFiles, serviceShapes, serviceTests, sheetNote, testPlan, withStates, git, gitOf, isContainer, knowledgeShape, knowledgeWrite, deletePiece, linkRepo, loadExtraction, loadGraph, loadKnowledge, knowledgeFor, forgetKnowledge, loadWorkspace, PIECE_TYPES, refreshMap, repoStatus, syncRepos, verifyPiece, writeAgentFiles, WorkspaceError, threatsToConsider, securityContext, securityInputs, systemHealth, type RepoRole, type TestPlan, type Workspace, type WriteInput } from '@laru/core';
import { isRunbook, postmortemActions, runbookCheck, stampMeasured } from '@laru/core';
import { appDebt, architectureOf, debtOf, within } from '@laru/core';
import { linkOnly, prOf, prState, trackerOf } from '@laru/core';
import { monitorState, noteError, notePage, stopMonitor } from './monitor.ts';
import { VERSION } from './version.ts';
import { chatAgents, chatTurn } from './chat.ts';
import { lastImageAudit, sbom } from '@laru/core';
import { auditImages, writeReplay } from '@laru/runtime';
import { CI_TOOLS, ciPipelineFile, gates, gaps, SEVERITIES, type Audit, type ImageAudit, type Job, type JobName, type JobPhase } from '@laru/core';

const WEB_DIST = fileURLToPath(new URL('../../web/dist/', import.meta.url));
/**
 * Which build of the page this service serves: the entry script its index.html loads. Its name is a hash that changes with
 * any change of the page, its styles and the parts it loads later included; read at each ask, for a build made while the
 * service runs is served at once. An open page compares it with its own (Shell.tsx).
 */
const webBuild = (dist: string): { web?: string } => {
  try { const m = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/.exec(readFileSync(join(dist, 'index.html'), 'utf8')); return m ? { web: m[1] } : {}; } catch { return {}; }
};
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json' };

/**
 * Playwright's own trace viewer (a static app that ships inside playwright-core, which the runner's tests already
 * need), served from disk so a trace opens with no network. Null when playwright-core is not installed.
 */
let viewerDir: string | null | undefined;
export function traceViewerDir(): string | null {
  if (viewerDir !== undefined) return viewerDir;
  try {
    const fromTrace = createRequire(join(fileURLToPath(new URL('../../../packages/trace/', import.meta.url)), 'x.js'));
    const dir = join(dirname(createRequire(fromTrace.resolve('@playwright/test/package.json')).resolve('playwright-core/package.json')), 'lib', 'vite', 'traceViewer');
    viewerDir = existsSync(join(dir, 'index.html')) ? dir : null;
  } catch { viewerDir = null; }
  return viewerDir;
}
export { VERSION };


export interface Daemon { url: string; port: number; token: string | null; close: () => Promise<void> }

/** The worst severity of each vulnerable library or image's vulnerability, counted: what a page says when a job ends. */
const bySeverity = (worst: string[]) => Object.fromEntries(SEVERITIES.map((v) => [v, worst.filter((x) => x === v).length]).filter(([, n]) => n));
/** An audit as its job ends: libraries checked and vulnerable (each by its worst severity), and those whose version is still unknown. */
const auditSummary = (a: Audit) => {
  const s = Object.values(a.services), worst = s.flatMap((x) => x.packages.map((p) => SEVERITIES.find((v) => p.vulns.some((y) => y.severity === v)) ?? 'UNKNOWN'));
  return { services: s.length, checked: s.reduce((n, x) => n + x.checked, 0), vulnerable: worst.length, severities: bySeverity(worst), unresolved: s.reduce((n, x) => n + x.unresolved.length, 0) };
};
/** An image scan as its job ends: the images scanned, those that could not be, and their vulnerabilities by severity. */
const imageSummary = (a: ImageAudit) => {
  const scans = [...new Map(Object.values(a.envs).flatMap((e) => Object.values(e)).map((x) => [`${x.image} ${x.digest ?? ''}`, x])).values()];
  return { images: scans.length, failed: scans.filter((x) => x.error).length, severities: bySeverity(scans.flatMap((x) => x.vulns.map((v) => v.severity))) };
};

/**
 * What the interface may run and load: its own scripts, and of inline ones only those of its index.html (the theme
 * line, by their hashes); no plugin and no <base>; styles inline too (the diagrams' SVG carry them); images and media
 * also as data: and blob: (an export, a video); fonts its own; and it talks to this service alone. A script slipped
 * into the page by what it shows (a piece, a trace, a mail) does not run.
 */
export const uiCsp = (html: string) => {
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => ` 'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`).join('');
  return [
    `default-src 'self'`, `script-src 'self'${inline}`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob:`,
    `font-src 'self' data:`, `media-src 'self' blob:`, `connect-src 'self'`, `worker-src 'self' blob:`,
    `frame-src 'self'`, `frame-ancestors 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`,
  ].join('; ');
};

/** An answer with its own status: 404 for what is gone, 400 for what is refused. */
class HttpError extends Error {
  readonly status: number;
  readonly extra?: Record<string, unknown>;
  constructor(status: number, message: string, extra?: Record<string, unknown>) { super(message); this.status = status; this.extra = extra; }
}
/** A scenario that would delete today's rows of a persistent env waits for the person's yes: 409 with what it would do. */
const asked = <T>(p: Promise<T>) => p.catch((e) => { throw e instanceof ScenarioConfirm ? new HttpError(409, e.message) : e; });
const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
/**
 * A GET's answer with its tag (a hash of the body): the page sends back the tag of what it holds, and an answer that did
 * not change goes back as 304 with no body, so the page keeps what it has without downloading or parsing it again. Still
 * `no-store`: the browser keeps nothing on disk, the page holds it in memory.
 */
const tagged = (req: IncomingMessage, res: ServerResponse, body: unknown) => {
  const text = JSON.stringify(body), tag = `"${createHash('sha1').update(text).digest('base64url').slice(0, 22)}"`;
  if (req.headers['if-none-match'] === tag) { res.writeHead(304, { etag: tag, 'cache-control': 'no-store' }).end(); return; }
  res.writeHead(200, { 'content-type': 'application/json', etag: tag, 'cache-control': 'no-store' }).end(text);
};
/** A JSON body, read up to 10 MB: a bigger one is refused (413) before it fills the service's memory. */
const BODY_MAX = 10 * 2 ** 20;
const readBody = (req: IncomingMessage) => new Promise<unknown>((ok, fail) => {
  const parts: Buffer[] = [];
  let size = 0;
  // past the cap the rest is read and dropped, so the 413 reaches the client instead of a cut connection
  req.on('data', (c: Buffer) => {
    size += c.length;
    if (size <= BODY_MAX) parts.push(c);
    else if (size - c.length <= BODY_MAX) {
      parts.length = 0;
      fail(new HttpError(413, 'a request body over 10 MB is not read'));
    }
  });
  req.on('end', () => {
    if (size > BODY_MAX) return;
    try { const s = Buffer.concat(parts).toString('utf8'); ok(s ? JSON.parse(s) : {}); } catch (e) { fail(e); }
  });
  req.on('error', fail);
});
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
type Handler = (req: IncomingMessage, url: URL, body: any) => Promise<unknown>;
type Stream = (req: IncomingMessage, url: URL, res: ServerResponse) => void;

/**
 * What Docker says, shared for 2 s: the views a page loads together (the shell, a run's flows, the map's envs) ask it
 * once. Docker Desktop on Windows is slow to answer each question, slower with an env's containers up. Only for what
 * views show: a decision (stop, rebuild) asks again.
 */
const lately = new Map<string, { at: number; p: Promise<unknown> }>();
function shared<T>(key: string, f: () => Promise<T>): Promise<T> {
  const hit = lately.get(key);
  if (hit && Date.now() - hit.at < 2000) return hit.p as Promise<T>;
  const p = f();
  lately.set(key, { at: Date.now(), p });
  p.catch(() => lately.delete(key));
  return p;
}
const envStatus = (w: Workspace, env: string) => shared(`status|${w.root}|${env}`, () => status(w, env));
const envsHeld = () => shared('held', heldByEnvs);

/**
 * Docker, watched in one place: while a page is open (it asks for the pulse every 3 s) this asks Docker every 5 s whether
 * it answers and which envs hold containers, and every screen reads that instead of asking. With no page open it asks
 * nothing.
 */
const watched = { held: [] as Awaited<ReturnType<typeof heldByEnvs>>, heldAt: 0, lookedAt: 0 };
async function watchDocker() {
  if (Date.now() - watched.lookedAt > 60_000) return;
  if (await checkDocker()) watched.held = await heldByEnvs().then((h) => { watched.heldAt = Date.now(); return h; }, () => watched.held);
}
// what the watch saw when it is fresh; with no page watching (the home page alone), asked as before
const heldNow = async () => (Date.now() - watched.heldAt < 10_000 ? watched.held : (await dockerAnswers()) ? envsHeld().catch(() => []) : []);
// the first page that watches also starts following Docker's events: what Docker said of an env holds until one comes
const look = () => { const first = !watched.lookedAt; watched.lookedAt = Date.now(); if (first) { followDocker(); void watchDocker(); } return dockerState(); };

/**
 * A file by ranges (a video seeks by asking for one range at a time), with what lets the browser keep what it already has:
 * an ETag and a date it asks again with (304 while the file is the same, and that costs a stat), and If-Range, so a range
 * of a file put again is never spliced into the copy it had. The file is closed as soon as the browser gives up a range,
 * which every seek does: piped, it stayed open (and, on Windows, locked) until the service ended.
 */
export function sendFile(req: IncomingMessage, res: ServerResponse, file: string, type: string): void {
  const st = statSync(file), size = st.size, etag = `"${size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`, modified = new Date(st.mtimeMs).toUTCString();
  const head = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'private, no-cache', etag, 'last-modified': modified };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, head).end(); return; }
  const same = req.headers['if-range'] === undefined || req.headers['if-range'] === etag || req.headers['if-range'] === modified;
  const m = same ? /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? '')) : null;
  let start = 0, end = size - 1;
  if (m && (m[1] || m[2])) {
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }).end(); return; }
    res.writeHead(206, { ...head, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
  } else res.writeHead(200, { ...head, 'content-length': size });
  if (!size) { res.end(); return; }
  pipeline(createReadStream(file, { start, end }), res, () => undefined);
}

/** One workspace's routes, as they were when the service served one workspace: only where `ws()` comes from changed. */
export function makeApi(root: Workspace['root']): { api: Record<string, Handler>; streams: Record<string, Stream>; recorded: Record<string, Stream> } {
  // One workspace for every request of a second (a screen's burst asks for it a dozen times, and each read laru.yaml, the
  // machine's registry and every shared evidence again); anything this service is asked to do reads it again at once.
  let wsAt = 0, wsKept: ReturnType<typeof loadWorkspace> | undefined;
  const ws = () => { if (!wsKept || Date.now() - wsAt > 1000) { wsKept = withEvidence(loadWorkspace(root)); wsAt = Date.now(); } return wsKept; };

  const envMembers = async (w: Workspace) => Promise.all(listEnvs(w).map(async (e) => ({ env: e, services: (await envStatus(w, e)).services.map((s) => s.service) })));
  const graph = (w: Workspace) => { try { return loadGraph(w); } catch { return null; } };

  /**
   * What the derived answers (the documentation with its notes, the flows with their results, the findings) are made
   * from, as file stats: docs/, envs/ and vault/, laru.yaml, laru.lock and findings.yaml, the person's working agreement,
   * the map and the code's extractions, the runs index, every env's compose (imported and rendered), state, tap rules and
   * scenarios' states (a flow's own instances included), this machine's checkouts, and the day (notes and findings go by
   * date). Anything that changes there changes it. It is
   * read at most every quarter second, so a screen's burst of requests walks it once; anything this service is asked to
   * do (a POST) reads it again on the next request, so what was just saved shows at once.
   */
  let sigAt = 0, sigLast = '';
  const sigOf = (w: Workspace): string => {
    if (Date.now() - sigAt < 250) return sigLast;
    const h = createHash('sha1'), st = stateDir(w);
    const stat = (f: string) => { try { const x = statSync(f); h.update(`${f}:${x.mtimeMs}:${x.size}\n`); } catch { h.update(`${f}:-\n`); } };
    const walk = (dir: string) => {
      let names: string[] = [];
      try { names = (readdirSync(dir, { recursive: true }) as string[]).sort(); } catch { h.update(`${dir}:-\n`); return; }
      for (const n of names) stat(join(dir, n));
    };
    for (const d of ['docs', 'envs', 'vault']) walk(join(w.root, d));
    for (const f of ['laru.yaml', 'laru.lock', 'findings.yaml']) stat(join(w.root, f));
    for (const f of ['map.json', 'observed.json', 'agreement.md', join('runs', 'index.jsonl'), 'vulnerabilities.json']) stat(join(st, f));
    walk(join(st, 'extract'));
    // a contract tested against an env is a finding when it broke
    walk(join(st, 'contract-tests'));
    // every env this machine has (a flow's own instances too, which are not in envs/), as the vault, fidelity, coverage
    // and the findings read it: its imported and rendered compose, its state, the tap's routes and rules, and its
    // scenarios' states (a setup that failed is a finding)
    let started: string[] = [];
    try { started = readdirSync(join(st, 'envs')).sort(); } catch { /* no env started yet */ }
    for (const e of new Set([...listEnvs(w), ...started])) {
      for (const f of ['normalized.json', 'compose.yml', 'state.json', join('tap', 'routes.json'), join('tap', 'rules.json')]) stat(join(envDir(w, e), f));
      walk(join(envDir(w, e), 'scenarios'));
    }
    stat(join(appHome(w.app), 'checkouts.yaml'));
    h.update(new Date().toISOString().slice(0, 10));
    sigAt = Date.now();
    return (sigLast = h.digest('hex'));
  };
  /**
   * An answer kept until what it is made from changes (sigOf), or for at most `ms` when it also reads what sigOf does not
   * walk (the projects' coverage reports); asked twice at once, it is computed once.
   */
  const kept = new Map<string, { sig: string; at: number; value: Promise<unknown> }>();
  const keep = <T>(name: string, w: Workspace, f: () => Promise<T>, ms = Infinity, also = ''): Promise<T> => {
    const sig = sigOf(w) + also, hit = kept.get(name);
    if (hit && hit.sig === sig && Date.now() - hit.at < ms) return hit.value as Promise<T>;
    const value = f();
    kept.set(name, { sig, at: Date.now(), value });
    value.catch(() => { if (kept.get(name)?.value === value) kept.delete(name); });
    return value;
  };

  // Each flow's results, oldest first, from runs/index.jsonl.
  type Row = { run: string; status: string; ms?: number; at: string };
  const history = (w: Workspace) => {
    const idx = join(runsDir(w), 'index.jsonl');
    const hist: Record<string, Row[]> = {};
    if (existsSync(idx)) for (const l of readFileSync(idx, 'utf8').split('\n').filter(Boolean)) { const x = JSON.parse(l); (hist[x.flow] ??= []).push({ run: x.run, status: x.status, ms: x.ms, at: x.at }); }
    return hist;
  };
  // The coverage rule: the newest result that is not an error; a cached one points at the run that has the evidence.
  const lastRow = (rows: Row[] = []) => rows.findLast((x) => x.status !== 'error');
  const evidenceRun = (w: Workspace, slug: string, row: Row) => (row.status === 'cached' ? readRun(w, row.run)?.results[slug]?.cachedFrom : undefined) ?? row.run;
  const testsOf = (w: Workspace, run: string, slug: string) => {
    const f = join(flowDir(w, run, slug), 'variants.json');
    return { story: readTrace(w, run, slug), variants: existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Trace[]) : [] };
  };

  // Known limit: memo per run/slug; precompute at run end if /api/flows gets slow
  const lastMemo = new Map<string, Omit<FlowLast, 'run' | 'at' | 'status'>>();
  let lastGraph: unknown;
  const lastOf = (w: Workspace, slug: string, row: Row, match: EndpointMatch): FlowLast => {
    const run = evidenceRun(w, slug, row);
    const key = `${run}/${slug}`;
    if (!lastMemo.has(key)) {
      const { story, variants } = testsOf(w, run, slug);
      lastMemo.set(key, story ? flowLast(story, variants, match) : { variants: [], nodes: [], endpoints: [] });
    }
    return { run, at: row.at, status: row.status as FlowLast['status'], ...lastMemo.get(key)! };
  };
  // What each flow's newest evidence saw, for the contracts to be read against; kept while no run and no map changes.
  let seenMemo: { key: string; g: unknown; seen: Seen } | undefined;

  // Env operations run detached: the request answers at once and the screen follows events.jsonl.
  type Op = { kind: 'up' | 'down'; startedAt: string; error?: string; done?: boolean; admission?: unknown };
  const ops = new Map<string, Op>();
  const detach = (env: string, kind: 'up' | 'down', fn: () => Promise<unknown>) => {
    const cur = ops.get(env);
    if (cur && !cur.done) throw new Error(`${env} is already running ${cur.kind}`);
    const op: Op = { kind, startedAt: new Date().toISOString() };
    ops.set(env, op);
    fn().then(() => { op.done = true; }, (e: Error & { admission?: unknown }) => { op.done = true; op.error = e.message; if (e.admission) op.admission = e.admission; });
    return op;
  };
  // The project test runs this service started, newest last: what each runs, how it ended, its output's last lines and its first errors;
  // `job` and `batch`: the job of a page they are a step of (a project's coverage, its mutation, a pipeline) and which ask of it.
  type TestRun = { id: number; root: string; project: string; name: string; tool: string; files: string[]; coverage?: string; mutation?: string; ci?: string; job?: string; batch?: number; startedAt: string; endedAt?: string; code?: number; tail: string[]; errors: string[] };
  /** A plan run detached, kept with its last lines and its first errors for the page that asks how it goes. */
  const startTestRun = (w: Workspace, p: TestPlan, o: { coverage?: string; ci?: string; job?: string; batch?: number } = {}) => {
    const r: TestRun = { id: ++testRunIds, root: w.root, project: p.project, name: p.name, tool: p.tool, files: p.files, ...(o.coverage ? { coverage: o.coverage } : {}), ...(p.mutation ? { mutation: p.mutation.repo } : {}), ...(o.ci ? { ci: o.ci } : {}), ...(o.job ? { job: o.job, batch: o.batch } : {}), startedAt: new Date().toISOString(), tail: [], errors: [] };
    testRuns.push(r);
    const old = testRuns.length > 50 ? testRuns.findIndex((x) => x.code !== undefined) : -1;
    if (old >= 0) testRuns.splice(old, 1);
    const errors = firstErrors();
    r.errors = errors.lines;
    runPlan(p, (line) => { r.tail.push(line.slice(0, 400)); if (r.tail.length > 80) r.tail.shift(); errors.push(line); })
      .catch((e: Error) => { r.tail.push(e.message); return 1; })
      .then((code) => {
        // a mutation tool that ends with 1 because mutants lived did its work: its report, kept, is what it says
        let kept = false;
        try { kept = Boolean(p.mutation && recordMutation(w, p)); } catch { /* not kept: the run says how it ended */ }
        r.code = kept ? 0 : code; r.endedAt = new Date().toISOString();
        // a measurement that passed is now's, even if its tool rewrote no report
        if (o.coverage && r.code === 0 && w.checkouts[o.coverage]) try { stampMeasured(w, o.coverage, w.checkouts[o.coverage], p.project); } catch { /* the report keeps its own time */ }
        try { if (p.files.length) recordRun(w, testFiles(w, p.files).known); } catch { /* no history this time */ }
      });
    return shownRun(r);
  };
  const testRuns: TestRun[] = [];
  /** The infracost run going on in each workspace, and how the last one ended. */
  const costs = new Map<string, { running: boolean; error?: string }>();
  let testRunIds = 0, batches = 0;
  /**
   * The background jobs of each workspace by kind (`audit`, `images`, `videos`, `contracts`, `ci`, `map`): what each does
   * now and how far, its newest lines, and how the last one ended, for a page that follows it, or opens while it works.
   */
  const jobs = new Map<string, Job>(), working = new Map<string, Promise<unknown>>();
  const jobOf = (w: Workspace, kind: JobName): Job => jobs.get(`${w.root}\n${kind}`) ?? { running: false, tail: [] };
  const sayLine = (j: Job, line: string) => { j.tail.push(line.slice(0, 400)); if (j.tail.length > 80) j.tail.shift(); };
  const stepOf = (j: Job) => (phase: JobPhase, done?: number, total?: number) => { j.phase = phase; j.done = done; j.total = total; };
  /**
   * `work` as the workspace's job of that kind, which it tells how it goes; while one works, asking again answers that one.
   * Its result is `summary` of what it gave; awaited, it is what it gave.
   */
  const startJob = <T>(w: Workspace, kind: JobName, work: (j: Job) => Promise<T>, summary: (r: T, j: Job) => unknown = (r) => r): Promise<T> => {
    const key = `${w.root}\n${kind}`, was = working.get(key);
    if (was) return was as Promise<T>;
    const j: Job = { running: true, startedAt: new Date().toISOString(), tail: [] };
    jobs.set(key, j);
    const p = work(j).then((r) => { j.result = summary(r, j); return r; }, (e: Error) => { j.error = e.message; throw e; })
      .finally(() => { j.running = false; j.endedAt = new Date().toISOString(); delete j.phase; working.delete(key); });
    working.set(key, p);
    p.catch(() => undefined); // its error is the job's: the page reads it there
    return p;
  };
  /** Started, or awaited when the ask does not say `detach`: a page follows a detached one by its status route. */
  const detachable = <T>(b: unknown, job: () => Promise<T>, w: Workspace, kind: JobName): Promise<T> | Job => {
    if ((b as { detach?: unknown } | undefined)?.detach !== true) return job();
    void job().catch(() => undefined);
    return jobOf(w, kind);
  };
  /**
   * The newest ask of a job made of test runs (a project's coverage or mutation, a pipeline) as one job: each run a build,
   * the first going the phase, its lines the tail; failed when one ended badly, with its first errors.
   */
  const runsJob = (w: Workspace, job: string): Job => {
    const mine = testRuns.filter((r) => r.root === w.root && r.job === job), batch = Math.max(0, ...mine.map((r) => r.batch ?? 0)), now = mine.filter((r) => r.batch === batch);
    if (!now.length) return { running: false, tail: [] };
    const on = now.find((r) => r.code === undefined), bad = now.filter((r) => r.code !== undefined && r.code !== 0), ended = now.filter((r) => r.code !== undefined);
    return {
      running: Boolean(on), ...(on ? { phase: { key: 'build', name: on.name, tool: on.tool } } : {}), done: ended.length, total: now.length, startedAt: now[0].startedAt,
      ...(on ? {} : { endedAt: ended.map((r) => r.endedAt!).sort().at(-1) }), tail: (on ?? now.at(-1)!).tail.slice(-40),
      result: { runs: now.map((r) => ({ id: r.id, name: r.name, tool: r.tool, ...(r.code !== undefined ? { code: r.code } : {}) })) },
      ...(on || !bad.length ? {} : { error: bad.map((r) => `${r.name}: ${(r.errors.length ? r.errors : r.tail.slice(-3)).join('\n')}`).join('\n') }),
    };
  };
  const shownRun = ({ root: _root, project: _project, ...r }: TestRun) => r;
  /** The newest `max` bytes of an env's interceptor journal as whole lines (none when it has none), and whether it holds more. */
  const journalTail = (w: Workspace, env: string, max: number): { lines?: string[]; partial: boolean } => {
    const f = join(envDir(w, env), 'tap', 'traffic.jsonl');
    if (!existsSync(f)) return { partial: false };
    const size = statSync(f).size, take = Math.min(size, max), buf = Buffer.alloc(take), fd = openSync(f, 'r');
    try { readSync(fd, buf, 0, take, size - take); } finally { closeSync(fd); }
    const lines = buf.toString('utf8').split('\n');
    if (take < size) lines.shift(); // cut in half by where the read began
    return { lines, partial: take < size };
  };
  const envName = (url: URL, b?: { env?: string }) => {
    const e = b?.env ?? url.searchParams.get('env') ?? '';
    if (!listEnvs(ws()).includes(e) && !instancesOf(ws()).includes(e)) throw new Error(`no env "${e}"`);
    return e;
  };
  const maskerFor = (w: Workspace, env: string) => envMasker(w, env);
  // What the screens show of an env with several projects: which ones it runs, what it joins and shares.
  const envShape = (w: Workspace, env: string) => {
    try { const sp = loadEnvSpec(w, env); return { projects: envProjects(w, env), ...(sp.join ? { join: sp.join, share: sp.share } : {}), ...(sp.url ? { url: sp.url } : {}) }; } catch { return {}; }
  };
  const envForOne = (w: Workspace, g: ReturnType<typeof graph>, f: { id: string; needs: string[] }, ready: Set<string>) => envFor(w, g, [f], ready);

  /**
   * What changed in the workspace from outside this service (an agent, an editor, the CLI) since it started: a number
   * the open pages poll with the heartbeat, fetching what they show anew when it moves. Writes this service makes itself
   * (the page's own saves) do not count: the page that saved already shows them. Runs, env logs and caches change all
   * the time and are left out; what a screen shows of them (a run's end, an env's state, a load test's results) is not.
   * Known limit: fs.watch, which a workspace on /mnt/c under WSL does not get events for; poll a stamp file if that matters.
   */
  let changes = 0, changedFiles: string[] = [], writing = 0, wroteAt = 0, watching = false, settle: ReturnType<typeof setTimeout> | undefined;
  const pending = new Set<string>();
  const STATE_SEEN = /^(map\.json|observed\.json|agreement\.md|runs\/index\.jsonl|envs\/[^/]+\/state\.json|instances\/[^/]+|load\/[^/]+\.json)$/;
  const SKIP = /(^|\/)(\.git|node_modules|graphify-out|target|dist|build|\.gradle|\.idea)(\/|$)|\.DS_Store$|\.log$/;
  const follow = () => {
    if (watching) return;
    watching = true;
    const w = ws(), state = relative(w.root, stateDir(w)).split(sep).join('/');
    const seen = (f: string) => f === state ? false : f.startsWith(state + '/') ? STATE_SEEN.test(f.slice(state.length + 1)) : !SKIP.test(f);
    try {
      watch(w.root, { recursive: true, persistent: false }, (_e, f) => {
        const rel = f ? String(f).split(sep).join('/') : '';
        if (rel && !seen(rel)) return;
        if (rel) pending.add(rel);
        clearTimeout(settle);
        settle = setTimeout(() => {
          if (!writing && Date.now() - wroteAt > 1500) { changes++; changedFiles = [...pending].slice(0, 5); }
          pending.clear();
        }, 600);
      }).on('error', () => { watching = false; });
    } catch { watching = false; }
  };

  // Server-sent events: the stream owns the response until the client goes away.
  const sse = (res: ServerResponse) => res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  const streams: Record<string, Stream> = {
    // a turn of the chat beside every page: the agent's answer as JSON lines while it works (chat.ts)
    'POST /api/chat': (req, _url, res) => void readBody(req).then((b) => chatTurn(ws(), b, res)).catch((e: Error) => { if (res.headersSent) res.end(); else json(res, e instanceof HttpError ? e.status : 400, { error: e.message }); }),
    'GET /api/env/events': (req, url, res) => {
      const env = envName(url);
      sse(res);
      const file = join(envDir(ws(), env), 'events.jsonl');
      let at = 0, head = '';
      const send = () => {
        if (!existsSync(file)) return;
        const text = readFileSync(file, 'utf8');
        // A new up truncates the file: its first line changes, even when it has already outgrown the old one.
        const first = text.slice(0, text.indexOf('\n') + 1);
        if (text.length < at || first !== head) { at = 0; head = first; }
        const end = text.lastIndexOf('\n') + 1; // whole lines only: a half-written one waits for the next poll
        for (const line of text.slice(at, end).split('\n').filter(Boolean)) res.write(`data: ${line}\n\n`);
        at = Math.max(at, end);
        const op = ops.get(env);
        res.write(`event: op\ndata: ${JSON.stringify(op ?? null)}\n\n`);
      };
      send();
      watchFile(file, { interval: 400 }, send);
      req.on('close', () => unwatchFile(file, send));
    },
    // The session's browser as the page sees it: its frames and where it is, relayed from its own local server.
    'GET /api/session/screen': (req, url, res) => {
      const at = screenOf(ws(), url.searchParams.get('id') ?? '');
      if (!at) { res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'the session browser is not open' })); return; }
      sse(res);
      const ctl = new AbortController();
      req.on('close', () => ctl.abort());
      fetch(`http://127.0.0.1:${at.port}/frames?token=${at.token}`, { signal: ctl.signal }).then(async (r) => {
        for await (const chunk of r.body ?? []) res.write(chunk);
        res.end();
      }).catch(() => res.end());
    },
    'GET /api/mocks/live': (req, url, res) => {
      const w = ws(), env = envName(url), svc = url.searchParams.get('service') ?? '';
      sse(res);
      const f = join(envDir(w, env), 'tap', 'traffic.jsonl');
      let at = existsSync(f) ? statSync(f).size : 0;
      const send = () => {
        if (!existsSync(f)) return;
        const size = statSync(f).size;
        if (size < at) at = 0;
        if (size === at) return;
        // Only the bytes appended since the last look: the journal can be up to 100 MB.
        const fd = openSync(f, 'r');
        const buf = Buffer.alloc(Math.min(size - at, 4 * 1024 * 1024));
        readSync(fd, buf, 0, buf.length, at);
        closeSync(fd);
        const text = buf.toString('utf8');
        at += buf.length;
        for (const l of text.split('\n').filter(Boolean)) { try { const r = JSON.parse(l); if (!svc || r.svc === svc) res.write(`data: ${l}\n\n`); } catch { /* a line cut by rotation */ } }
      };
      const timer = setInterval(send, 500);
      req.on('close', () => clearInterval(timer));
    },
    'GET /api/run/events': (req, url, res) => {
      const w = ws(), id = url.searchParams.get('id') ?? '', r = readRun(w, id);
      if (!r) throw new Error(`no run ${id}`);
      sse(res);
      const dir = runDir(w, id);
      // The runner writes raw test errors (masked in the file once it stops): every string of an event is masked.
      const m = envMasker(w, r.env, r.ephemeral ? id : undefined);
      let at = 0, last = '';
      const send = () => {
        const run = JSON.stringify(readRun(w, id));
        if (run !== last) { last = run; res.write(`event: run\ndata: ${run}\n\n`); }
        const t = readRunnerFile(dir, 'out/events.jsonl'); // the runner's file, still being written: a link is no events
        if (t === undefined) return;
        const end = t.lastIndexOf('\n') + 1;
        for (const l of t.slice(at, end).split('\n').filter(Boolean)) {
          try { res.write(`data: ${JSON.stringify(maskJson(JSON.parse(l), m))}\n\n`); } catch { /* not an event */ }
        }
        at = Math.max(at, end);
      };
      send();
      const timer = setInterval(send, 400);
      req.on('close', () => clearInterval(timer));
    },
    // An object as it is stored, for the browser's own viewers (image, video, audio, PDF), by ranges so a video can seek: it comes through a
    // pipe from the store, never whole into this process. Only those types, never sniffed, never run as a page.
    'GET /api/storage/raw': (req, url, res) => {
      const w = ws(), env = envName(url), at = url.searchParams.get('path') ?? '';
      void (async () => {
        try {
          const s = await storage.storeOfEnv(w, env), meta = await storage.stat(s, at), type = storage.contentTypeOf(meta, at), size = Number(meta.size);
          if (!storage.STREAMABLE.test(type)) { res.writeHead(415, { 'content-type': 'text/plain' }).end('only images, video, audio and PDF are streamed'); return; }
          let start = 0, end = size - 1, code = 200;
          const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
          if (m && size > 0) {
            start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
            end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
            if (start >= size || start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }).end(); return; }
            code = 206;
          }
          const headers: Record<string, string | number> = { 'content-type': type, 'content-length': size ? end - start + 1 : 0, 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
          // a vector image may carry script: it is shown as an image only. (A PDF in a sandboxed frame does not open, so it keeps no sandbox.)
          if (type === 'image/svg+xml') headers['content-security-policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'";
          if (code === 206) headers['content-range'] = `bytes ${start}-${end}/${size}`;
          res.writeHead(code, headers);
          if (!size) { res.end(); return; }
          const child = storage.slice(s, at, start, end - start + 1);
          child.stdout.pipe(res);
          res.on('close', () => child.kill());
        } catch (e) {
          if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }).end(e instanceof Error ? e.message : String(e)); else res.end();
        }
      })();
    },
    // A message as the frame draws it (its HTML made safe, with its own policy), an attachment as a download, or the original: bytes, never `json()`.
    'GET /api/mail/html': (_req, url, res) => {
      const w = ws(), env = envName(url), r = mail.part(w, env, url.searchParams.get('id') ?? '', 'html', { width: Number(url.searchParams.get('width')) || undefined });
      res.writeHead(r.status, r.headers).end(r.body);
    },
    'GET /api/mail/part': (_req, url, res) => {
      const w = ws(), env = envName(url), r = mail.part(w, env, url.searchParams.get('id') ?? '', { attachment: Number(url.searchParams.get('n')) });
      res.writeHead(r.status, r.headers).end(r.body);
    },
    'GET /api/mail/eml': (_req, url, res) => {
      const w = ws(), env = envName(url), r = mail.part(w, env, url.searchParams.get('id') ?? '', 'eml');
      res.writeHead(r.status, r.headers).end(r.body);
    },
    // New messages, as a nudge: the screen asks again when the journal grows.
    'GET /api/mail/live': (req, url, res) => {
      const w = ws(), env = envName(url), f = join(mail.mailDir(w, env), 'messages.jsonl');
      sse(res);
      let at = -1;
      const send = () => {
        const size = existsSync(f) ? statSync(f).size : 0;
        if (size === at) return;
        at = size;
        res.write(`data: ${JSON.stringify({ size })}\n\n`);
      };
      send();
      const timer = setInterval(send, 700);
      req.on('close', () => clearInterval(timer));
    },
    // A screen's video recorded outside the runner, as the body of the request: kept beside the story's, named by its screen. At most 1 GiB, to a finished run.
    'POST /api/run/screen-video': (req, url, res) => {
      const w = ws(), id = url.searchParams.get('id') ?? '', flow = url.searchParams.get('flow') ?? '', screen = url.searchParams.get('screen') ?? '';
      const fail = (code: number, error: string) => { req.resume(); json(res, code, { error }); };
      if (!/^\d+$/.test(id) || !/^[a-z0-9][a-z0-9-]*$/.test(flow) || !/^[\w-]{1,32}$/.test(screen) || screen === 'all') return fail(400, 'id, flow and screen are plain names, and a screen is never all (the joint video\'s name)');
      const r = readRun(w, id), dir = join(runsDir(w), id, 'flows', flow);
      if (!r || r.phase !== 'done' || !existsSync(dir)) return fail(409, `run ${id} has no finished evidence of ${flow}`);
      const file = join(dir, `video-${screen}.webm`), tmp = `${file}.part`, out = createWriteStream(tmp);
      let size = 0, over = false;
      req.on('data', (c: Buffer) => { size += c.length; if (size > 2 ** 30 && !over) { over = true; req.destroy(); out.destroy(); } });
      req.pipe(out);
      out.on('finish', () => {
        if (over || !size) { rmSync(tmp, { force: true }); return json(res, over ? 413 : 400, { error: over ? 'a video over 1 GiB is not kept' : 'no video in the request' }); }
        // put in place as an encode puts its own: another process's encode of this screen's earlier upload never interleaves
        void putInPlace(() => {
          renameSync(tmp, file);
          // the screen's video Laru had encoded before (video-<screen>.mp4) is this one now: its names follow the upload, then it goes
          const old = join(dir, `video-${screen}.mp4`);
          if (existsSync(old)) { renamedInFlow(dir, basename(old), basename(file)); rmSync(old, { force: true }); }
        })
          // kept as each video is (H.264 beside it, the names that change rewritten), then shared: the evidence copies the one that stands
          .then(() => (readConfig().videoOptimize ? optimizeVideo(FFMPEG, file, { renamed: (to) => renamedInFlow(dir, basename(file), basename(to)) }) : { file }))
          .then((kept) => {
            try { shareRunEvidence(w, id, flow); } catch { /* the video is kept all the same */ }
            json(res, 200, { ok: true, bytes: size, video: basename(kept.file) });
          }, () => { rmSync(tmp, { force: true }); json(res, 500, { error: 'could not keep the video' }); });
      });
      out.on('error', () => { rmSync(tmp, { force: true }); if (!res.headersSent) json(res, 500, { error: 'could not keep the video' }); });
    },
    'GET /api/run-file': (req, url, res) => {
      const w = ws(), id = url.searchParams.get('id') ?? '', rel = url.searchParams.get('path') ?? '';
      // Only the masked evidence: out/ holds the runner's raw output. And a real file: evidence is moved from what the runner wrote.
      const file = /^\d+$/.test(id) && /^(flows|raw)\//.test(rel) ? runnerFile(join(runsDir(w), id), rel) : undefined;
      if (!file) { res.writeHead(403).end('not a file of this run'); return; }
      sendFile(req, res, file, { '.webm': 'video/webm', '.mp4': 'video/mp4', '.png': 'image/png', '.json': 'application/json' }[extname(file)] ?? 'application/octet-stream');
    },
    'GET /api/env/logs': (req, url, res) => {
      const w = ws(), env = envName(url), m = maskerFor(w, env);
      sse(res);
      const ac = new AbortController();
      req.on('close', () => ac.abort());
      logs(w, env, { service: url.searchParams.get('service') || undefined, tail: Number(url.searchParams.get('tail') ?? 200), follow: true, signal: ac.signal },
        (service, line) => res.write(`data: ${JSON.stringify({ service, line: m.text(line) })}\n\n`)).catch((e: Error) => res.write(`event: error\ndata: ${JSON.stringify(e.message)}\n\n`));
    },
  };

  // The projects' changes against what the map read, for the overview and the impact: two git processes per project, so
  // asked at most every 15 s (the projects may live outside the workspace, where the watch does not see), and again after
  // anything this service is asked to do.
  let affectedAt = 0, affectedKept: ReturnType<typeof affected> | undefined;
  const affectedNow = (w: Workspace) => {
    if (!affectedKept || Date.now() - affectedAt > 15_000) { const p = affected(w); affectedKept = p; affectedAt = Date.now(); p.catch(() => { if (affectedKept === p) affectedKept = undefined; }); }
    return affectedKept;
  };

  /** Every flow with its last ten results and its last one read whole (and, with several projects, the env that runs it). */
  const flowsNow = async (w: Workspace) => {
    const g = graph(w);
    if (g !== lastGraph) { lastMemo.clear(); lastGraph = g; }
    const match = endpointMatcher(g?.map.nodes ?? []);
    const hist = history(w);
    const several = w.repos.length > 1;
    const ready = several ? new Set((await Promise.all(listEnvs(w).map((e) => envStatus(w, e).catch(() => null)))).filter((x) => x?.state === 'ready').map((x) => x!.env)) : new Set<string>();
    return listFlows(w).map((f) => {
      const row = lastRow(hist[f.slug]);
      let runsOn: { env: string; ready: boolean } | null = null;
      if (several) try { const env = envForOne(w, g, f, ready); runsOn = { env, ready: ready.has(env) }; } catch { /* no env runs its projects: a finding says so */ }
      return { ...f, history: (hist[f.slug] ?? []).slice(-10), last: row ? lastOf(w, f.slug, row, match) : null, ...(several ? { projects: flowProjects(g, f), runsOn } : {}) };
    });
  };

  const api: Record<string, Handler> = {
    'GET /api/workspace': async () => { const w = ws(); void touch(root).catch(() => undefined); return { app: w.app, title: w.title, docsLanguage: w.docsLanguage, repos: w.repos, root: w.root, id: idOf(root), key: workspaceKey(w) }; },
    'GET /api/disk': async () => diskReport(ws()),
    // the agent CLIs the chat can use on this machine, whether each is signed in, and how to install and sign in to each
    'GET /api/chat/agents': async () => chatAgents(),
    'GET /api/disk/docker': async () => dockerSizes(ws().app),
    // every video the workspace keeps, encoded again as new ones are (H.264, a fifth of the bytes), in the background: the page asks how it goes
    // as it goes: `done` of `total` videos, and how many it encoded (`videos`) with their bytes before and after so far
    'GET /api/videos/optimize': async () => { const j = jobOf(ws(), 'videos'); return { videos: 0, before: 0, after: 0, ...(j.result as object), ...j }; },
    'POST /api/videos/optimize': async () => {
      const w = ws(), shrunk = { videos: 0, before: 0, after: 0 };
      void startJob(w, 'videos', (j) => { j.phase = { key: 'video' }; j.done = 0; j.result = shrunk; return optimizeVideos(w, { total: (n) => { j.total = n; }, each: (v) => { j.done = (j.done ?? 0) + 1; if (!v.kept) { shrunk.videos++; shrunk.before += v.before; shrunk.after += v.after; } } }); }, () => shrunk).catch(() => undefined);
      const j = jobOf(w, 'videos');
      return { ...shrunk, ...(j.result as object), ...j };
    },
    'GET /api/prune/plan': async () => prune(ws(), { dryRun: true }),
    'POST /api/prune': async (_req, _url, b: { dryRun?: boolean; what?: PruneWhat[] }) => prune(ws(), { dryRun: b.dryRun !== false, what: b.what }),
    // A key, never a path: the service builds the path from what the workspace knows.
    'POST /api/reveal': async (_req, _url, b: { what?: string; id?: string; path?: unknown }) => {
      if (b.path !== undefined) throw new HttpError(400, 'reveal takes {what, id}, never a path');
      const w = ws(), id = String(b.id ?? '');
      const at: Record<string, () => string | undefined> = {
        workspace: () => w.root, state: () => stateDir(w), runs: () => runsDir(w), run: () => (/^\d+$/.test(id) ? join(runsDir(w), id) : undefined),
        // `<run>/<file>`: a file of that run's folder, selected in Finder; never a path out of it
        'run-file': () => { const m = /^(\d+)\/(.+)$/.exec(id); return m ? runnerFile(join(runsDir(w), m[1]), m[2]) : undefined; },
        project: () => (w.repos.some((r) => r.name === id) ? w.checkouts[id] : undefined), snapshot: () => { const base = join(appHome(w.app), 'snapshots'); return id.includes('@') && existsSync(base) && readdirSync(base).includes(id) ? join(base, id) : undefined; },
        env: () => (listEnvs(w).includes(id) ? envDir(w, id) : undefined), personal: () => appHome(w.app), home: () => laruHome(),
      };
      const path = at[b.what ?? '']?.();
      if (!path) throw new HttpError(400, `nothing to show for ${JSON.stringify(b.what)}${id ? ` ${id}` : ''}`);
      return reveal(path);
    },
    'GET /api/repos': async () => { const w = ws(); return Promise.all(w.repos.map((r) => repoStatus(w, r))); },
    'GET /api/repos/probe': async (_req, url) => probeFolder(ws(), url.searchParams.get('path') ?? '', (url.searchParams.get('ignore') ?? '').split(',').map((x) => x.trim()).filter(Boolean)),
    'POST /api/repos/add': async (_req, _url, b: { source: string; name?: string; branch?: string; role?: RepoRole; title?: string; ignore?: string[]; link?: string }) => {
      const w = ws();
      const local = /^[~/]/.test(b.source);
      const finish = (name: string) => { writeAgentFiles(w); return { ok: true, name }; };
      if (local) { const r = await addRepo(w, b.source, b); return finish(r.name); }
      if (b.link) { const r = await addRepo(w, b.link, { ...b, name: b.name }); return finish(r.name); }
      // A clone takes a while: it runs detached, and the row says «Clonando…» until it lands.
      const name = b.name ?? b.source.replace(/\.git$/, '').split(/[/:]/).pop()!.toLowerCase();
      detach(`repo:${name}`, 'up', () => addRepo(w, b.source, b).then(() => writeAgentFiles(w)).catch((e: Error) => { throw new Error(/auth|denied|could not read/i.test(e.message) ? 'git could not authenticate: clone it yourself and add it with «Ya lo tengo en»' : e.message); }));
      return { ok: true, name, cloning: true };
    },
    'POST /api/repos/sync': async () => { const w = ws(); const st = await syncRepos(w); writeAgentFiles(w); return st; },
    // `detach`: answered at once, followed by GET /api/map/refresh
    'POST /api/map/refresh': async (_req, _url, b) => {
      const w = ws(), read = () => startJob(w, 'map', (j) => { j.phase = { key: 'map' }; return refreshMap(w); }, ({ stats, ms, map }) => ({ stats, ms, nodes: map.nodes.length, facts: map.facts.length }));
      return detachable(b, async () => { await read(); return jobOf(w, 'map').result; }, w, 'map');
    },
    'GET /api/map/refresh': async () => jobOf(ws(), 'map'),
    // what Laru could not work out here, each with the command that gets it and the job the page starts when it can
    // the whole documentation checked, every piece: once per change, not once per screen that shows a gap
    'GET /api/gaps': async () => { const w = ws(); return keep('gaps', w, async () => { const g = graph(w); return gaps(w, g, { gates: await gates(w, g) }); }, 60_000); },
    'GET /api/map': async () => { try { return loadGraph(ws()).map; } catch { return null; } },
    'GET /api/knowledge': async () => { const w = ws(); return keep('knowledge', w, async () => {
      const k = knowledgeFor(w), g = graph(w);
      const conventions = await evaluateConventions(w, k);
      const endpoint = g ? { endpoint: endpointIn(g) } : {};
      const memo = new Map();
      return {
        lang: docsLang(w),
        issues: k.issues,
        shapes: Object.fromEntries(PIECE_TYPES.map((t) => [t, knowledgeShape(w, t, false)])),
        containers: CONTAINERS,
        conventions: Object.fromEntries(conventions),
        pieces: k.pieces.map((p) => { const { source: _s, ...rest } = p; return { ...rest, note: documentNote(p, endpoint), sheet: isContainer(p.type) ? sheetNote(w, k, g, p, conventions, memo) : undefined, freshness: freshness(w, p), coverage: isContainer(p.type) ? coverage(w, k, g, p, conventions) : undefined, progress: p.type === 'specification' ? specProgress(w, k, p) : undefined, homes: g && p.anchors?.length ? homesOf(g, p.anchors) : undefined }; }),
      };
    }); },
    'GET /api/live': async (_req, url) => { const w = ws(), k = knowledgeFor(w), p = k.byId.get(url.searchParams.get('id') ?? ''); if (!p) throw new WorkspaceError('no such piece', 'id'); const d = liveOf(w, k, graph(w), p); return { ...d, tests: withStates(w, d.tests) }; },
    // what changed in a piece's anchored code, file by file and hunk by hunk, as a pull request shows it
    'GET /api/changes': async (_req, url) => { const w = ws(), p = knowledgeFor(w).byId.get(url.searchParams.get('id') ?? ''); if (!p) throw new WorkspaceError('no such piece', 'id'); return codeReview(w, p); },
    'GET /api/service-tests': async (_req, url) => { const w = ws(), g = graph(w); return g ? withStates(w, serviceTests(w, g, url.searchParams.get('id') ?? '')) : []; },
    // A project's tests, run with its own tool: detached, one run per project at a time; the page asks for /api/tests/runs while one goes.
    'POST /api/tests/run': async (_req, _url, b: { files?: unknown }) => {
      const w = ws(), files = Array.isArray(b.files) ? b.files.filter((f): f is string => typeof f === 'string') : [];
      // only test files Laru read from the code: what runs is the project's own tool on them, never a path the page made up
      if (!files.length || testFiles(w, files).unknown.length) throw new WorkspaceError('files must be test files Laru read from the code', 'files');
      const plans = testPlan(w, files);
      const going = plans.find((p) => testRuns.some((r) => r.project === p.project && r.code === undefined));
      if (going) throw new Error(`the tests of ${going.name} are running already`);
      return plans.map((p) => startTestRun(w, p));
    },
    // a project's coverage: every test of each of its builds, with coverage on (detached, like a run of its tests)
    'POST /api/coverage/run': async (_req, _url, b: { repo?: unknown }) => {
      const w = ws(), repo = typeof b.repo === 'string' ? b.repo : '';
      if (!w.repos.some((r) => r.name === repo)) throw new WorkspaceError('no such project', 'repo');
      const { plans, skipped } = coveragePlan(w, repo);
      if (!plans.length) throw new WorkspaceError(skipped.length ? skipped.map((s) => `${s.name}: ${s.why}`).join('; ') : `no build of ${repo} has tests Laru can run with coverage (Maven, Gradle, Vitest or Jest)`, 'repo');
      const going = plans.find((p) => testRuns.some((r) => r.project === p.project && r.code === undefined));
      if (going) throw new Error(`the tests of ${going.name} are running already`);
      const batch = ++batches;
      return { runs: plans.map((p) => startTestRun(w, p, { coverage: repo, job: `coverage:${repo}`, batch })), skipped };
    },
    // how the newest measurement of a project's coverage goes: each build a step
    'GET /api/coverage/run': async (_req, url) => runsJob(ws(), `coverage:${url.searchParams.get('repo') ?? ''}`),
    // mutation testing of what changed in a project since the reference: each build with its ecosystem's tool (detached, like its coverage)
    'POST /api/mutation/run': async (_req, _url, b: { repo?: unknown }) => {
      const w = ws(), repo = typeof b.repo === 'string' ? b.repo : '';
      if (!w.repos.some((r) => r.name === repo)) throw new WorkspaceError('no such project', 'repo');
      const { plans, skipped, unplanned, base } = await planMutation(w, repo);
      if (!plans.length && !skipped.length) throw new WorkspaceError(unplanned.length ? `no build of ${repo} in a language Laru mutates holds what changed: ${unplanned.join(', ')}` : `no code of ${repo} changed since ${base.slice(0, 7)}: nothing to mutate`, 'repo');
      const going = plans.find((p) => testRuns.some((r) => r.project === p.project && r.code === undefined));
      if (going) throw new Error(`the tests of ${going.name} are running already`);
      const batch = ++batches;
      return { runs: plans.map((p) => startTestRun(w, p, { job: `mutation:${repo}`, batch })), skipped, unplanned };
    },
    'GET /api/mutation/run': async (_req, url) => runsJob(ws(), `mutation:${url.searchParams.get('repo') ?? ''}`),
    'GET /api/mutation': async (_req, url) => repoMutation(ws(), url.searchParams.get('repo') ?? ''),
    'GET /api/tests/runs': async () => { const w = ws(); return testRuns.filter((r) => r.root === w.root).map(shownRun); },
    // its code's data classes by name: what its messages and bodies carry, field by field
    'GET /api/service-shapes': async (_req, url) => { const g = graph(ws()); return g ? serviceShapes(ws(), g, url.searchParams.get('id') ?? '') : {}; },
    // how much of each project's code its own tests run, from the reports its build left (and the application's, all of them)
    // a project's own also says which of its builds Laru cannot measure and why (it only reads their manifests)
    'GET /api/coverage': async (_req, url) => {
      const w = ws(), repo = url.searchParams.get('repo') ?? undefined, cov = appCoverage(w, repo);
      if (!repo || !w.checkouts[repo]) return cov;
      try { return { ...cov, skipped: coveragePlan(w, repo).skipped }; } catch { return cov; /* not cloned: nothing to say of its builds */ }
    },
    // the known vulnerabilities of every service's libraries: the last audit, and a new one (OSV's database, matched here)
    // in the background: the first time it downloads OSV's databases (npm's is a couple of hundred MB); the page asks how it goes
    // as it goes: its phase (OSV's databases downloading, a service's tree resolved by its own tool, the libraries matched) and its tools' lines
    'GET /api/vulnerabilities': async () => { const w = ws(); return { last: lastAudit(w), ...jobOf(w, 'audit') }; },
    // `resolve`: true, or the services whose Maven or Gradle resolves its whole tree first (their own tool, on this machine);
    // by default, those that declare a library with no version of its own and have no tree newer than their build
    'POST /api/vulnerabilities': async (_req, _url, b: { resolve?: unknown }) => {
      const w = ws(), g = graph(w);
      if (!g) throw new WorkspaceError('there is no map yet: read the code first', 'map');
      const resolve = b.resolve === true ? true : Array.isArray(b.resolve) ? b.resolve.filter((x): x is string => typeof x === 'string') : 'needed';
      void startJob(w, 'audit', (j) => auditWorkspace(w, g, { resolve, step: stepOf(j), line: (l) => sayLine(j, l) }), auditSummary).catch(() => undefined);
      return jobOf(w, 'audit');
    },
    // the known vulnerabilities of the images Laru built for the envs, and a new scan (of one service's, from its page): Trivy
    // in a container of Laru's, in the background, since a first one downloads its database
    'GET /api/images': async () => { const w = ws(); return { last: lastImageAudit(w), ...jobOf(w, 'images') }; },
    'POST /api/images': async (_req, _url, body) => {
      const w = ws(), b = (body ?? {}) as { env?: unknown; service?: unknown };
      void startJob(w, 'images', (j) => auditImages(w, { env: typeof b.env === 'string' ? b.env : undefined, service: typeof b.service === 'string' ? b.service : undefined, each: (at, done, total) => stepOf(j)({ key: 'scan', ...at }, done, total) }), imageSummary).catch(() => undefined);
      return jobOf(w, 'images');
    },
    // a service's or a project's SBOM (CycloneDX 1.5), which its page downloads
    'GET /api/sbom': async (_req, url) => { const w = ws(), g = graph(w); if (!g) throw new WorkspaceError('there is no map yet: read the code first', 'map'); return sbom(w, g, url.searchParams.get('id') ?? '', { tool: VERSION }); },
    // how a change reaches each environment, by the repos' pipelines, beside what the infrastructure piece names
    // a test plan against what proves it, and how much of a piece's code its tests run
    // a runbook against the map and Laru (null for a guide that is no runbook); a postmortem's actions against what became of them
    'GET /api/runbook': async (_req, url) => { const w = ws(), k = knowledgeFor(w), p = k.byId.get(url.searchParams.get('id') ?? ''); if (!p) throw new WorkspaceError('no such piece', 'id'); return isRunbook(p) ? runbookCheck(w, k, graph(w), p) : null; },
    'GET /api/postmortem': async (_req, url) => { const w = ws(), k = knowledgeFor(w), p = k.byId.get(url.searchParams.get('id') ?? ''); if (!p || p.type !== 'postmortem') throw new WorkspaceError('no such postmortem', 'id'); return postmortemActions(w, k, p); },
    'GET /api/testplan': async (_req, url) => { const w = ws(), k = knowledgeFor(w), p = k.byId.get(url.searchParams.get('id') ?? ''); if (!p || p.type !== 'test-plan') throw new WorkspaceError('no such test plan', 'id'); return testPlanContrast(w, k, graph(w), p); },
    // a contract against an env: each operation sent to its service there; its newest result on any env
    // one test of contracts at a time in a workspace: asked while one goes, it answers that one; `detach`, at once (GET /api/contract-tests/job follows it)
    'POST /api/contract-tests': async (_req, _url, b: { env?: unknown; contract?: unknown }) => {
      const w = ws(), env = pickEnv(w, typeof b.env === 'string' && b.env ? b.env : undefined), contract = typeof b.contract === 'string' ? b.contract : undefined;
      const mark = { passed: '✓', failed: '✕', skipped: '·' } as const;
      return detachable(b, () => startJob(w, 'contracts', (j) => testContractsOn(w, env, { contract, each: (at, done, total, c) => { stepOf(j)({ key: 'operation', ...at }, done, total); if (c) sayLine(j, `${mark[c.status]} ${c.contract} ${c.method} ${c.path}${c.got ? ` → ${c.got}` : ''}${c.problems.length ? `: ${c.problems[0]}` : ''}`); } }),
        (r) => ({ env: r.env, passed: r.cases.filter((c) => c.status === 'passed').length, failed: r.cases.filter((c) => c.status === 'failed').length, skipped: r.cases.filter((c) => c.status === 'skipped').length })), w, 'contracts');
    },
    'GET /api/contract-tests/job': async () => jobOf(ws(), 'contracts'),
    'GET /api/contract-tests': async (_req, url) => contractReports(ws()).find((r) => r.cases[0]?.contract === url.searchParams.get('id')) ?? null,
    // a test plan's load rows with their last k6 result against their budgets (laru test load runs them)
    'GET /api/testplan-load': async (_req, url) => { const w = ws(), p = knowledgeFor(w).byId.get(url.searchParams.get('id') ?? ''); if (!p || p.type !== 'test-plan') throw new WorkspaceError('no such test plan', 'id'); return loadContrast(w, p); },
    'GET /api/piece-coverage': async (_req, url) => { const w = ws(), k = knowledgeFor(w), p = k.byId.get(url.searchParams.get('id') ?? ''); if (!p) throw new WorkspaceError('no such piece', 'id'); const c = pieceCoverageIn(w, k, graph(w), p); return c.counted ? { ...c.counted, measured: c.measured, unmeasured: c.unmeasured } : null; },
    'GET /api/diff-coverage': async (_req, url) => diffCoverage(ws(), url.searchParams.get('repo') ?? ''),
    // every acceptance criterion and use case, the flow and the code tests that prove it, and how they last went
    'GET /api/traceability': async () => { const w = ws(); return traceability(w, knowledgeFor(w)); },
    // what each project's next version brings, since its last tag
    'GET /api/release-notes': async () => { const w = ws(), k = knowledgeFor(w); return Promise.all(w.repos.filter((r) => r.source === 'git').map(async (r) => { try { const n = await releaseNotes(w, k, r.name); return { ...n, md: releaseNotesMd(n, w.docsLanguage === 'es' ? 'es' : 'en') }; } catch (e) { return { repo: r.name, error: (e as Error).message }; } })); },
    // what the repos' Terraform costs a month, by the person's own infracost: the last price, and a new one only when they
    // ask, in the background (it sends infracost's pricing API each resource's type, size and region, never the code)
    'GET /api/infra-cost': async () => { const w = ws(), job = costs.get(w.root); return { last: lastCost(w), running: job?.running ?? false, error: job?.error }; },
    'POST /api/infra-cost': async () => {
      const w = ws();
      if (!costs.get(w.root)?.running) {
        const job: { running: boolean; error?: string } = { running: true };
        costs.set(w.root, job);
        infraCost(w).then(() => { job.running = false; }, (e: Error) => { job.running = false; job.error = e.message; });
      }
      return { running: true };
    },
    // a Spec's ticket (its state only when asked: the person's gh), its pull request's description, and the DORA metrics
    'GET /api/spec-ticket': async (_req, url) => {
      const w = ws(), k = knowledgeFor(w), p = k.byId.get(url.searchParams.get('id') ?? '');
      if (p?.type !== 'specification') throw new HttpError(404, 'no such piece');
      const ticket = specTicket(w, k, p), reads = ticket ? trackerOf(ticket) : undefined;
      return { ticket: ticket ?? null, reads: reads ?? null, ...(ticket && !reads ? { linkOnly: linkOnly(ticket) } : {}), pr: prOf(p) ?? null, ...(url.searchParams.get('state') ? { issue: await issueState(w, k, p) } : {}) };
    },
    // the state of its pull request (its meta pr), read with the person's gh or glab only when they press it
    'GET /api/spec-pr': async (_req, url) => { const w = ws(), k = knowledgeFor(w), p = k.byId.get(url.searchParams.get('id') ?? ''); if (p?.type !== 'specification') throw new HttpError(404, 'no such piece'); return prState(w, k, p); },
    'GET /api/pr-body': async (_req, url) => { const w = ws(), k = knowledgeFor(w), p = k.byId.get(url.searchParams.get('id') ?? ''); if (p?.type !== 'specification') throw new HttpError(404, 'no such piece'); return prBody(w, k, graph(w), p); },
    'GET /api/dora': async (_req, url) => { const w = ws(); return dora(w, knowledgeFor(w), { days: Number(url.searchParams.get('days')) || undefined }); },
    'GET /api/delivery': async () => { const w = ws(); return deliveryOf(w, knowledgeFor(w)); },
    // the quality gates as laru gate says them, from what was last measured here, beside the policies they hold
    // the infrastructure the repos declare, drawn as what it is: a cloud, a Kubernetes or an on-premise one
    'GET /api/infra/diagram': async (_req, url) => { const w = ws(), d = infraDiagram(w, graph(w), url.searchParams.get('source') ?? undefined); return { ...d, mermaid: d.model ? toMermaid(d.model) : '' }; },
    'GET /api/deploy/map': async () => { const w = ws(); return deployMap(w, graph(w), await keep('findings:', w, () => screenFindings(w))); },
    'GET /api/deploy/summary': async () => { const w = ws(); return deployFeatures(w, knowledgeFor(w), graph(w), await keep('findings:', w, () => screenFindings(w))); },
    'GET /api/tests/summary': async () => { const w = ws(); return testFeatures(w, knowledgeFor(w), graph(w), await keep('findings:', w, () => screenFindings(w))); },
    'GET /api/gates': async () => { const w = ws(); return keep('gates', w, async () => ({ gates: await gates(w, graph(w)), policies: w.policies ?? {} }), 60_000); },
    // the workspace's own pipeline from its documentation: shown first, written at the root of its git only when asked
    // (`write`; over one that is there, with `force`), never in a project's repo
    'POST /api/ci/init': async (_req, _url, b: { tool?: unknown; env?: unknown; write?: unknown; force?: unknown }) => {
      const w = ws(), tool = CI_TOOLS.find((t) => t === b.tool), envs = listEnvs(w), env = typeof b.env === 'string' && b.env ? b.env : undefined;
      if (!tool) throw new WorkspaceError(`one of ${CI_TOOLS.join(', ')}`, 'tool');
      if (env && !envs.includes(env)) throw new Error(`no env "${env}"`);
      const p = await ciPipelineFile(w, loadKnowledge(w), { tool, ...(env ? { env } : {}), envs, version: VERSION });
      if (b.write === true) {
        if (p.exists && b.force !== true) throw new HttpError(409, `${p.file} is already in the workspace's git: replacing it takes force`);
        mkdirSync(dirname(p.path), { recursive: true });
        writeFileSync(p.path, p.text);
      }
      return { file: p.file, text: p.text, env: p.env ?? null, exists: p.exists, written: b.write === true };
    },
    // the last run of each pipeline, from the person's own gh or glab: a POST, asked only when they press it
    // `detach`: answered at once, followed by GET /api/ci/status (its result, each repo's pipelines)
    'POST /api/ci/status': async (_req, _url, b) => { const w = ws(); return detachable(b, () => startJob(w, 'ci', (j) => ciStatus(w, undefined, (repo, l) => { j.phase = { key: 'ci', repo }; sayLine(j, l); })), w, 'ci'); },
    'GET /api/ci/status': async () => jobOf(ws(), 'ci'),
    // a pipeline on this machine (act, gitlab-ci-local), detached and followed like a run of tests (its runs carry `ci`)
    'POST /api/ci/local': async (_req, _url, b: { repo?: unknown; file?: unknown; job?: unknown }) => {
      const w = ws(), repo = typeof b.repo === 'string' ? b.repo : '';
      const { plan, skipped } = ciLocalPlan(w, repo, { ...(typeof b.file === 'string' ? { file: b.file } : {}), ...(typeof b.job === 'string' && b.job ? { job: b.job } : {}) });
      if (!plan) return { skipped };
      const busy = testRuns.find((r) => r.project === plan.project && r.code === undefined);
      if (busy) throw new Error(`the tests of ${busy.name} are running already`);
      return { run: startTestRun(w, plan, { ci: plan.name, job: `ci:${repo}`, batch: ++batches }) };
    },
    // how the newest pipeline run of a project on this machine goes
    'GET /api/ci/local': async (_req, url) => runsJob(ws(), `ci:${url.searchParams.get('repo') ?? ''}`),
    // the threats the map suggests the Architecture's threat model consider, each marked when a row already does
    'GET /api/threats': async () => { const w = ws(); return threatsToConsider(knowledgeFor(w), graph(w)); },
    'GET /api/security': async (_req, url) => { const w = ws(), k = knowledgeFor(w); return securityContext(k, graph(w), lastAudit(w), await screenFindings(w), url.searchParams.get('service') ?? undefined, await securityInputs(w, k)); },
    // each SLO of an infrastructure piece against what the last runs measured through the tap
    'GET /api/slo': async (_req, url) => { const w = ws(), k = knowledgeFor(w), p = k.byId.get(url.searchParams.get('id') ?? ''); if (!p || p.type !== 'infrastructure') throw new WorkspaceError('no such infrastructure piece', 'id'); return sloContrast(w, k, graph(w), p); },
    // the Architecture piece's dependency rules against the imports of the code; a module's debt, or (no id) the application's worst
    'GET /api/architecture': async () => { const w = ws(); return architectureOf(w, knowledgeFor(w), graph(w)); },
    // a contract piece against its file at the workspace's last tag: what changed, breaking or not, said in both languages
    'GET /api/contract-changes': async (_req, url) => {
      const w = ws(), d = pieceChanges(w, knowledgeFor(w)).find((x) => x.id === url.searchParams.get('id'));
      return d ? { since: d.since, changes: d.changes.map((c) => ({ breaking: c.breaking, en: changeText(c), es: changeText(c, 'es') })) } : { changes: [] };
    },
    'GET /api/debt': async (_req, url) => { const w = ws(), k = knowledgeFor(w), id = url.searchParams.get('id'); if (!id) return appDebt(w, k); if (!k.byId.has(id)) throw new WorkspaceError('no such piece', 'id'); return debtOf(w, k).get(id) ?? null; },
    // Derived diagrams: read from the map and the documentation; the page places and paints them.
    'GET /api/diagrams': async () => { const w = ws(); return derivedList(w, graph(w), knowledgeFor(w), await envMembers(w)); },
    'GET /api/diagram': async (_req, url) => {
      const w = ws(), id = url.searchParams.get('id') ?? '';
      const model = deriveDiagram(w, graph(w), knowledgeFor(w), await envMembers(w), id);
      if (!model) throw new WorkspaceError('no such diagram, or the map is missing', 'id');
      return { id, kind: model.kind, title: model.title, model, mermaid: toMermaid(model), pieces: model.nodes.length, links: model.edges.length };
    },
    // A working agreement as the agent gets it: the very text it reads, whether it is the one in force, and how it reaches
    // the agent here (Claude Code's import, the MCP server, the hooks that enforce its branches and commands).
    'GET /api/agreement': async (_req, url) => {
      const w = ws(), id = url.searchParams.get('id') ?? '', p = knowledgeFor(w).pieces.find((x) => x.id === id && x.type === 'agreement');
      if (!p) throw new HttpError(404, `no agreement ${id}`);
      const read = (f: string) => { try { return readFileSync(join(w.root, f), 'utf8'); } catch { return ''; } };
      const hooks = read('.claude/settings.json');
      return {
        text: agreementText(p), inForce: loadAgreement(w)?.id === p.id,
        reaches: { claude: read('CLAUDE.local.md').includes(`@${p.path}`), mcp: /"laru"\s*:/.test(read('.mcp.json')), hooks: ['laru hook pre-edit', 'laru hook pre-bash'].every((h) => hooks.includes(h)) },
      };
    },
    'GET /api/standard': async () => { const w = ws(); return { lang: docsLang(w), types: PIECE_TYPES.map((t) => knowledgeShape(w, t, true)) }; },
    // the abuse case of one vulnerability found, written in «Seguridad» (docs/security/)
    'POST /api/security/replay': async (_req, _url, b: { key?: unknown }) => {
      if (typeof b.key !== 'string' || !b.key) throw new HttpError(400, 'say the vulnerability: its key');
      const r = await writeReplay(ws(), b.key);
      if (r.problem && !r.replay.flow) throw new HttpError(409, r.problem);
      return { id: r.id, spec: r.spec };
    },
    'POST /api/knowledge/validate': async (_req, _url, body: WriteInput) => { const w = ws(); return knowledgeWrite(w, body, graph(w), { dryRun: true }); },
    'POST /api/knowledge/write': async (_req, _url, body: WriteInput) => { const w = ws(); return knowledgeWrite(w, body, graph(w)); },
    'POST /api/knowledge/delete': async (_req, _url, body: { id: string; contents?: boolean; dryRun?: boolean }) => deletePiece(ws(), body.id, { contents: body.contents, dryRun: body.dryRun }),
    'POST /api/knowledge/verify': async (_req, _url, body: { id: string }) => verifyPiece(ws(), body.id),
    'GET /api/envs': async () => { const w = ws(); return Promise.all([...listEnvs(w), ...instancesOf(w)].map(async (e) => ({ ...(await envStatus(w, e)), ...envShape(w, e), op: ops.get(e) ?? null }))); },
    'GET /api/env': async (_req, url) => {
      const w = ws(), env = envName(url);
      let spec = null, specError = null;
      try { spec = loadEnvSpec(w, env); } catch (e) { specError = (e as Error).message; }
      return { ...(await status(w, env, { stats: true })), ...envShape(w, env), spec, specError, op: ops.get(env) ?? null, dir: envDir(w, env) };
    },
    'GET /api/env/join-proposal': async (_req, url) => {
      const w = ws(), g = graph(w);
      if (!g) throw new Error('there is no map yet: «Releer el código» first');
      const envs = listEnvs(w).flatMap((e) => { try { const sp = loadEnvSpec(w, e); return sp.from ? [{ env: e, repo: sp.from.repo }] : []; } catch { return []; } });
      const composeOf = Object.fromEntries(w.repos.map((r) => [r.name, Object.entries(loadExtraction(w, r.name)?.files ?? {}).find(([, f]) => f.findings.some((x) => x.kind === 'compose-service'))?.[0]]));
      return proposeJoint({ name: url.searchParams.get('name') || 'all', picked: (url.searchParams.get('members') ?? '').split(',').filter(Boolean), envs, map: g.map, composeOf, repos: w.repos.map((r) => r.name) });
    },
    // a joint env (`join`), or an env by URL (`url`): the app already running at that address
    'POST /api/env/create': async (_req, _url, b: { name: string; join?: string[]; share?: Record<string, string>; create?: Array<{ env: string; from: string }>; url?: string }) => {
      try { return { ok: true, written: b.url !== undefined ? [writeUrlEnv(ws(), b.name, b.url)] : writeJoint(ws(), b.name, b.join ?? [], b.share, b.create) }; }
      catch (e) { if (e instanceof WorkspaceError) throw new HttpError(400, e.message, { field: e.at }); throw e; }
    },
    // `worktree`: «Recargar desde mi copia», the env built from the working copies; images are keyed by each service's
    // tree, so only what changed is rebuilt and only its containers are replaced
    // `rebuild`: images built again without the cache and their containers replaced; on a persistent env that is running it asks first
    'POST /api/env/up': async (_req, url, b: { env: string; hybrid?: string[]; force?: boolean; worktree?: boolean; rebuild?: string[]; confirm?: boolean }) => {
      const w = ws(), env = envName(url, b), rebuild = (b.rebuild ?? []).filter((x) => typeof x === 'string' && x);
      if (rebuild.length && b.confirm !== true && loadEnvSpec(w, env).persistent !== false && ['ready', 'starting'].includes((await status(w, env)).state)) throw new HttpError(409, rebuildText(rebuild));
      return detach(env, 'up', () => up(w, { env, hybrid: b.hybrid, force: Boolean(b.force), worktree: Boolean(b.worktree), rebuild }));
    },
    // The whole project env up with every flow's scenario seeded, to walk through all the flows by hand.
    'POST /api/env/mount': async (_req, url, b: { env: string }) => { const w = ws(), env = envName(url, b); return detach(env, 'up', () => mountAll(w, { env })); },
    // With the accounts' passwords, like «reveal»: a POST, so it takes the same gate and no GET hands them out.
    'POST /api/env/mounted': async (_req, url, b: { env: string }) => ({ mounted: mountedOf(ws(), envName(url, b)) }),
    // A flow's environment: an instance of a project env with what the flow needs and its scenario in. It follows the same events and operations as any env.
    'GET /api/flow-env': async (_req, url) => { const w = ws(), r = await flowEnvStatus(w, url.searchParams.get('flow') ?? ''); return { ...r, op: ops.get(r.instance) ?? null }; },
    'POST /api/flow-env/up': async (_req, _url, b: { flow: string; from?: string; stopOffered?: boolean }) => {
      const w = ws(), env = instanceOf(String(b.flow ?? '').replace(/^flow:/, ''));
      prepareInstance(w, String(b.flow).replace(/^flow:/, ''), b.from);
      return detach(env, 'up', () => flowEnvUp(w, String(b.flow).replace(/^flow:/, ''), { from: b.from, stopOffered: b.stopOffered === true }));
    },
    'POST /api/flow-env/down': async (_req, _url, b: { flow: string }) => {
      const w = ws(), slug = String(b.flow ?? '').replace(/^flow:/, '');
      return detach(instanceOf(slug), 'down', () => flowEnvDown(w, slug));
    },
    'POST /api/env/down': async (_req, url, b: { env: string; dryRun?: boolean; caches?: boolean; data?: boolean }) => {
      const w = ws(), env = envName(url, b), data = b.data === true;
      if (b.dryRun) return down(w, env, { dryRun: true, caches: b.caches, data });
      return detach(env, 'down', () => down(w, env, { caches: b.caches, data }));
    },
    'POST /api/db/rows': async (_req, url, b: { env: string; service?: string; browse: Browse }) => dbRows(await storeOf(ws(), envName(url, b), b.service), b.browse),
    'POST /api/db/query': async (_req, url, b: { env: string; service?: string; sql: string; limit?: number }) => dbQuery(await storeOf(ws(), envName(url, b), b.service), b.sql, { limit: b.limit ?? 500 }),
    'POST /api/db/update/preview': async (_req, url, b: { env: string; service?: string; update: RowUpdate }) => { const s = await storeOf(ws(), envName(url, b), b.service); return { preview: updateSql(b.update, s.kind).preview, as: s.user }; },
    'POST /api/db/update/apply': async (_req, url, b: { env: string; service?: string; update: RowUpdate }) => updateRow(await storeOf(ws(), envName(url, b), b.service), b.update),
    'POST /api/db/password': async (_req, url, b: { env: string; service?: string }) => ({ value: await storePassword(await storeOf(ws(), envName(url, b), b.service)) }),
    'POST /api/env/snapshot': async (_req, url, b: { env: string; service?: string }) => { const w = ws(), env = envName(url, b); return withLock(`snapshot ${w.app}/${env}`, async () => { const out = []; for (const s of b.service ? [await storeOf(w, env, b.service)] : (await dbStores(w, env)).filter((x) => x.kind === 'postgres')) out.push({ service: s.service, ...(await dbSnapshot(s)) }); return out; }, undefined, envLock(w, env)); },
    'POST /api/env/reset': async (_req, url, b: { env: string; service?: string }) => { const w = ws(), env = envName(url, b); return withLock(`reset ${w.app}/${env}`, async () => { const out = []; for (const s of b.service ? [await storeOf(w, env, b.service)] : (await dbStores(w, env)).filter((x) => x.kind === 'postgres')) out.push({ service: s.service, ...(await dbReset(s)) }); return out; }, undefined, envLock(w, env)); },
    // with several projects a flow's results name the env that runs it, whose state is live; otherwise they are files only
    // (whose state is kept until Docker's events say something changed: with none followed, it is asked each time)
    'GET /api/flows': async () => { const w = ws(), d = dockerChanges(); return w.repos.length > 1 && d === undefined ? flowsNow(w) : keep('flows', w, () => flowsNow(w), Infinity, w.repos.length > 1 ? `:${d}` : ''); },
    'GET /api/runs/env': async (_req, url) => {
      const w = ws(), env = await runEnv(w, (url.searchParams.get('flows') ?? '').split(',').filter(Boolean));
      return { env, ready: (await status(w, env)).state === 'ready' };
    },
    'GET /api/seen': async () => {
      const w = ws(), g = graph(w);
      const last = Object.entries(history(w)).flatMap(([slug, rows]) => { const row = lastRow(rows); return row ? [{ slug, row, run: evidenceRun(w, slug, row) }] : []; });
      const key = last.map((x) => `${x.slug}@${x.run}@${x.row.at}`).join(',');
      if (seenMemo?.key !== key || seenMemo.g !== g) {
        const tests = last.flatMap(({ slug, row, run }) => { const { story, variants } = testsOf(w, run, slug); return [...(story ? [story] : []), ...variants].map((trace) => ({ trace, at: row.at })); });
        seenMemo = { key, g, seen: seenIn(tests, endpointMatcher(g?.map.nodes ?? [])) };
      }
      return seenMemo.seen;
    },
    'GET /api/mock-contracts': async () => mockContracts(ws()),
    // `?running=1`: only what is in progress (the shell asks it every few seconds)
    'GET /api/runs': async (_req, url) => { const l = listRuns(ws(), 50); return url.searchParams.get('running') ? l.filter((r) => r.phase !== 'done') : l; },
    // where a flow's recorded data are: its last run that played it (a reused result: the run it came from), and what it kept
    'GET /api/run/state': async (_req, url) => {
      const w = ws(), id = url.searchParams.get('id'), flow = url.searchParams.get('flow');
      let r = id ? (/^\d+$/.test(id) ? readRun(w, id) : null) : listRuns(w, 500).find((x) => x.phase === 'done' && flow && x.results?.[flow]);
      for (let hops = 0; r && flow && r.results?.[flow]?.cachedFrom && hops < 20; hops++) r = readRun(w, r.results[flow].cachedFrom!);
      if (!r) return { run: null };
      const rec = recordingOf(runDir(w, r.id));
      return { run: r.id, status: r.status, startedAt: r.startedAt, endedAt: r.endedAt, result: flow ? r.results?.[flow]?.status : undefined, recording: rec && { at: rec.at, env: rec.env, error: rec.error, cut: rec.cut, masked: rec.masked, withheld: rec.withheld?.length ?? 0 } };
    },
    'GET /api/run': async (_req, url) => {
      const w = ws(), id = url.searchParams.get('id') ?? '', r = readRun(w, id);
      if (!r || !/^\d+$/.test(id)) throw new HttpError(404, `no run ${id}`);
      const dir = runDir(w, id);
      let projects: string[] | undefined;
      if (w.repos.length > 1) try { projects = envProjects(w, r.env); } catch { /* an env file that went away */ }
      // why retention keeps it: the last passed run of a flow (its pivot, never removed), or one of a flow's last runs
      const policy = readConfig().retention, kept = retainedOf(w, policy.keepRuns);
      const keptFor = kept.pivot.has(id) ? { why: 'pivot', flows: kept.pivot.get(id)! } : kept.recent.has(id) ? { why: 'recent', flows: kept.recent.get(id)! } : undefined;
      return { ...r, dir, bytes: dirBytes(dir), ...(projects ? { projects } : {}), retention: { policy, ...(keptFor ? { keptFor } : {}) } };
    },
    'GET /api/run/trace': async (_req, url) => {
      const w = ws(), id = url.searchParams.get('id') ?? '', flow = url.searchParams.get('flow') ?? '';
      const variants = join(flowDir(w, id, flow), 'variants.json');
      // the workspace's budget beside it: the steps say what their pages measured, the screen marks what goes past it
      return { trace: readTrace(w, id, flow), variants: existsSync(variants) ? JSON.parse(readFileSync(variants, 'utf8')) : [], budget: webBudget(w) };
    },
    // The story of a run against the flow's approved behavior, for the Run screen's «Comportamiento».
    'GET /api/behavior': async (_req, url) => {
      const w = ws(), flow = url.searchParams.get('flow') ?? '', run = url.searchParams.get('run') ?? '';
      const approved = readApproved(w, flow), now = behaviorIn(w, run, flow).behavior;
      const { driftOf } = await import('@laru/trace');
      return { approved, now, drifts: approved ? driftOf(approved, now) : [] };
    },
    // The story of a run against the flow's approved screenshots, for the Run screen's «Regresión visual»: kept when the run ended.
    'GET /api/visual': async (_req, url) => readVisual(ws(), url.searchParams.get('run') ?? '', url.searchParams.get('flow') ?? ''),
    // The env card and the `infrastructure` sheet read this table: each declared aspect of production against the env.
    'GET /api/fidelity': async (_req, url) => fidelity(ws(), envName(url)),
    'POST /api/behavior/approve': async (_req, _url, b: { flow: string; run?: string; last?: number }) => approveBehavior(ws(), b.flow, { run: b.run, last: b.last }),
    'GET /api/scenarios': async (_req, url) => {
      const w = ws(), env = envName(url);
      return { applied: appliedOn(w, env), scenarios: listScenarios(w).map((s) => { const st = scenarioState(w, env, s.slug); return { ...s, state: st && shown(st) }; }) };
    },
    // No answer about scenarios carries a password (`shown`). A persistent env waits for `confirm: true`: 409 says what applying would delete.
    // Provisioning is playing the setup again from «base» and keeping what it can as snapshots; «Aplicar» does it the first time by itself.
    'POST /api/scenarios/provision': async (_req, url, b: { name: string; env?: string; confirm?: boolean }) => shown(await asked(provisionScenario(ws(), b.name, { env: envName(url, b), confirm: b.confirm === true }))),
    'POST /api/scenarios/apply': async (_req, url, b: { name: string; env?: string; confirm?: boolean }) => shown(await asked(applyScenario(ws(), b.name, { env: envName(url, b), confirm: b.confirm === true }))),
    // every screen of a flow in one video, side by side (made the first time, kept after)
    'POST /api/run/video': async (_req, _url, b: { id: string; flow: string }) => ({ file: await combineScreens(ws(), b.id, b.flow) }),
    // the phones a session or a flow can use: this machine's iPhone simulators and Android emulators
    'GET /api/phones': async () => phonesOf(),
    'POST /api/session/start': async (_req, url, b: { env?: string; title?: string; browser?: boolean; scenario?: string; flow?: string; front?: string; device?: string; phone?: string; confirm?: boolean }) => {
      const phone = typeof b.phone === 'string' && b.phone.trim() ? b.phone.trim().slice(0, 80) : undefined;
      const w = ws(), run = await asked(startSession(w, { env: envName(url, b), title: b.title, scenario: b.scenario, flow: b.flow, front: b.front, device: b.device === 'phone' ? 'phone' : undefined, phone, confirm: b.confirm === true }));
      if (b.browser || phone) openSessionBrowser(w, run.id);
      return { run };
    },
    'POST /api/session/input': async (_req, _url, b: { id: string; input: unknown }) => {
      const at = screenOf(ws(), b.id);
      if (!at) throw new HttpError(409, 'the session browser is not open');
      const r = await fetch(`http://127.0.0.1:${at.port}/input?token=${at.token}`, { method: 'POST', body: JSON.stringify(b.input) });
      return { ok: r.ok };
    },
    'POST /api/session/to-scenario': async (_req, _url, b: { id: string; in: string; title?: string }) => sessionToScenario(ws(), b.id, { in: b.in, title: b.title }),
    'POST /api/session/to-flow': async (_req, _url, b: { id: string; in: string; title?: string }) => sessionToFlow(ws(), b.id, { in: b.in, title: b.title }),
    'POST /api/session/browser': async (_req, _url, b: { id: string }) => { openSessionBrowser(ws(), b.id); return { browser: sessionBrowser(ws(), b.id) }; },
    'POST /api/session/mark': async (_req, _url, b: { id: string; text: string }) => markSession(ws(), b.id, b.text ?? ''),
    'POST /api/session/stop': async (_req, _url, b: { id: string }) => ({ run: await stopSession(ws(), b.id) }),
    'GET /api/session/trace': async (_req, url) => {
      const w = ws(), id = url.searchParams.get('id') ?? '';
      return { ...(await sessionTrace(w, id, { kafka: url.searchParams.get('kafka') !== '0' })), browser: sessionBrowser(w, id) };
    },
    'GET /api/run/files': async (_req, url) => {
      const id = url.searchParams.get('id') ?? '', base = join(runsDir(ws()), id);
      if (!/^\d+$/.test(id)) throw new Error(`no run ${id}`);
      // What /api/run-file serves: the masked evidence, never out/.
      return ['flows', 'raw'].flatMap((d) => runnerFiles(base, d)).map((path) => ({ path, bytes: statSync(join(base, path)).size }));
    },
    // A flow that starts from a scenario applies it first: on a persistent env that waits for `confirm: true` like «Aplicar» does (409 says what it would delete).
    // «Recargar y repetir»: `affected` (what the change in the working copies reaches, built from them) and `failed` (what failed unexpectedly in this env) together, once each.
    'POST /api/runs/start': async (_req, url, b: { env?: string; flows?: string[]; ephemeral?: boolean; failed?: boolean; affected?: boolean; confirm?: boolean; pwTrace?: boolean }) => {
      const w = ws();
      let worktree = false;
      if (b.failed || b.affected) {
        const picked = new Set(b.flows ?? []);
        if (b.failed) failedFlows(w, b.env).forEach((f) => picked.add(f));
        if (b.affected) { const im = await affected(w); im.flows.forEach((f) => picked.add(f.id.replace(/^flow:/, ''))); worktree = im.changes.length > 0; }
        if (!picked.size) throw new HttpError(409, b.affected ? 'nothing the change reaches, and no flow failed unexpectedly' : 'no flow failed unexpectedly in its last run');
        b.flows = [...picked];
      }
      // No env: the smallest that runs every project the flows need (local, with one project).
      const env = b.env ? envName(url, b) : await runEnv(w, b.flows ?? []);
      return { id: await asked(startRun(w, { env, flows: b.flows, ephemeral: b.ephemeral, worktree, confirm: b.confirm === true, pwTrace: b.pwTrace !== false })), env, flows: b.flows }; // the interface always records Playwright's trace
    },
    'POST /api/runs/cancel': async (_req, _url, b: { id: string }) => ({ ok: await cancelRun(ws(), b.id) }),
    'GET /api/runs/compare': async (_req, url) => compareRuns(ws(), url.searchParams.get('a') ?? '', url.searchParams.get('b') ?? ''),
    // What a dependency received and answered, from the tap's journal: the newest requests (whole, as the tap kept them:
    // already masked) and, by endpoint, how often and with which statuses. Read from the journal's end only: it can be 100 MB.
    'GET /api/mocks/traffic': async (_req, url) => {
      const w = ws(), env = envName(url), svc = url.searchParams.get('service') ?? '', limit = Math.min(200, Number(url.searchParams.get('limit')) || 60);
      const { lines, partial } = journalTail(w, env, 16 * 2 ** 20);
      if (!lines) return { records: [], operations: [], scanned: 0 };
      const mine: TrafficRecord[] = [];
      for (const l of lines) { if (!l.includes(`"svc":${JSON.stringify(svc)}`)) continue; try { mine.push(JSON.parse(l)); } catch { /* a line cut by rotation */ } }
      // its states said as the runs' are, by endpoint of the map, so its contracts show them; but only this env's
      const { endpoints, other } = seenInJournal(mine, env, endpointMatcher(graph(w)?.map.nodes ?? []));
      return { records: mine.slice(-limit).reverse(), endpoints, other: other.slice(0, 100), scanned: mine.length, partial };
    },
    // how each dependency of an env is being used, from the newest part of its journal: what the mocks list draws
    'GET /api/mocks/pulse': async (_req, url) => {
      const { lines } = journalTail(ws(), envName(url), 4 * 2 ** 20);
      const records: TrafficRecord[] = [];
      for (const l of lines ?? []) { if (!l) continue; try { records.push(JSON.parse(l)); } catch { /* a line cut by rotation */ } }
      return pulseOf(records, Date.now());
    },
    'POST /api/mocks/mode': async (_req, url, b: { env: string; service: string; mode: never }) => setMockMode(ws(), envName(url, b), b.service, b.mode),
    'POST /api/mocks/faults': async (_req, url, b: { env: string; service: string; rules: never[] }) => setFaults(ws(), envName(url, b), b.service, b.rules, false),
    'POST /api/mocks/save': async (_req, url, b: { env: string }) => { saveFaults(ws(), envName(url, b)); return { ok: true }; },
    // The topics against their contracts, the code and the runs: files only, so it answers with every env stopped.
    // SQS, read only: the queues with their counts, and a look at one's messages that hides none of them.
    'GET /api/queue/contracts': async () => { const w = ws(); return queueContracts(w, graph(w), knowledgeFor(w)); },
    'POST /api/queue/publish': async (_req, url, b: { env: string; topic: string; value: string; key?: string }) => { await kafka.publish(await kafka.brokerOf(ws(), envName(url, b)), b.topic, b.value, b.key); return { ok: true }; },
    // «Colas» for whichever broker the env has; the Kafka routes above keep their shapes.
    'POST /api/rabbit/route': async (_req, url, b: { env: string; exchange?: string; routingKey: string }) => { const w = ws(), env = envName(url, b); return { route: await rabbit.route(await rabbit.rabbitOf(w, env), b.exchange ?? '', b.routingKey, maskerFor(w, env)) }; },
    // A peek requeues what it reads (a quorum queue's order changes): a POST, never a link someone can send.
    'POST /api/rabbit/get': async (_req, url, b: { env?: string; queue: string; count?: number; reorder?: boolean }) => { const w = ws(), env = envName(url, b); return rabbit.get(await rabbit.rabbitOf(w, env), b.queue ?? '', maskerFor(w, env), Math.min(Number(b.count ?? 5), 50), b.reorder === true); },
    'POST /api/rabbit/publish': async (_req, url, b: { env: string; exchange?: string; routingKey: string; payload: string }) => ({ routed: await rabbit.publish(await rabbit.rabbitOf(ws(), envName(url, b)), b.exchange ?? '', b.routingKey, b.payload) }),
    'POST /api/redis/del': async (_req, url, b: { env: string; service?: string; key: string }) => ({ ok: await redis.del(await redis.redisOf(ws(), envName(url, b), b.service), b.key) }),
    // Stores laru.yaml explains how to look into (`stores.<name>.explore`): any engine, through its own container's command.
    'POST /api/custom/run': async (_req, url, b: { env?: string; service: string; what: 'query' | 'tables' | 'table'; input?: string }) => {
      const w = ws(), env = envName(url, b);
      return custom.customRun(w, env, b.service, { what: b.what, input: b.input }, maskerFor(w, env));
    },
    'POST /api/mongo/find': async (_req, url, b: { env: string; service?: string } & mongo.Find) => { const w = ws(), env = envName(url, b); return mongo.find(await mongo.mongoOf(w, env, b.service), b, maskerFor(w, env)); },
    'GET /api/mongo/doc': async (_req, url) => {
      const w = ws(), env = envName(url), p = (k: string) => url.searchParams.get(k) ?? '';
      return { doc: await mongo.get(await mongo.mongoOf(w, env, p('service') || undefined), p('db'), p('collection'), p('id'), maskerFor(w, env)) };
    },
    // A spreadsheet as rows, read here and masked like any text: a cell holding a vault value shows its mark, never the value.
    'POST /api/mail/enable': async (_req, url, b: { env?: string; as?: string; confirm?: boolean }) => mail.enable(ws(), envName(url, b), { as: b.as, confirm: b.confirm }),
    'POST /api/mail/clear': async (_req, url, b: { env?: string }) => mail.clear(ws(), envName(url, b)),
    'POST /api/mail/delete': async (_req, url, b: { env?: string; ids: string[] }) => mail.remove(ws(), envName(url, b), (b.ids ?? []).filter((x) => /^[0-9a-f-]{36}$|^SM[0-9a-f]{32}$/.test(x))),
    'POST /api/mail/sms-status': async (_req, url, b: { env?: string; id: string; status: 'sent' | 'delivered' | 'undelivered' | 'failed'; code?: number }) => mail.smsStatus(ws(), envName(url, b), b.id, b.status, b.code),
    'POST /api/mail/sms-reply': async (_req, url, b: { env?: string; from: string; body: string }) => mail.smsReply(ws(), envName(url, b), b.from, b.body),
    'GET /api/findings': async (_req, url) => { const w = ws(), env = url.searchParams.get('env') ?? undefined; return keep(`findings:${env ?? ''}`, w, () => screenFindings(w, env)); },
    'POST /api/findings/accept': async (_req, _url, b: { key: string; reason: string; owner?: string; until?: string }) => { acceptFinding(ws(), b.key, { reason: b.reason, owner: b.owner, until: b.until, by: process.env.USER }); return { ok: true }; },
    'GET /api/impact': async () => affectedNow(ws()),
    // how each piece of the system stands, for the architecture's home: the same findings /api/overview counts
    // ponytail: computed per request; cache with keep() once sigOf stats vulnerabilities.json, images.json and the coverage/test reports.
    'GET /api/system': async () => {
      const w = ws(), g = graph(w);
      if (!g) return null;
      const findings = await keep('findings:', w, () => screenFindings(w)).catch(() => []);
      return systemHealth(w, knowledgeFor(w), g, findings);
    },
    'GET /api/overview': async () => {
      const w = ws(), k = knowledgeFor(w);
      const [envs, findings, im] = await Promise.all([
        Promise.all(listEnvs(w).map((e) => envStatus(w, e))),
        keep('findings:', w, () => screenFindings(w)).catch(() => []),
        affectedNow(w).catch(() => null),
      ]);
      const open = findings.filter((f) => !f.accepted);
      return {
        envs: envs.map((e) => ({ env: e.env, state: e.state, source: e.source, lastReadyAt: e.lastReadyAt, services: e.services.length, healthy: e.services.filter((s) => ['healthy', 'running', 'done', 'host'].includes(s.health)).length })),
        runs: listRuns(w, 8),
        flows: listFlows(w).map((f) => ({ id: f.id, slug: f.slug, title: f.title, exists: f.exists })),
        // what each type is about, so its chip opens the sheet that lists them (one service's DAST panel, its contracts)
        findings: { open: open.length, accepted: findings.length - open.length, byType: Object.fromEntries([...new Set(open.map((f) => f.type))].map((t) => [t, open.filter((f) => f.type === t).length])), subjects: Object.fromEntries([...new Set(open.map((f) => f.type))].map((t) => [t, [...new Set(open.filter((f) => f.type === t).map((f) => f.subject))]])), errors: open.filter((f) => f.severity === 'error').slice(0, 5) },
        stale: k.pieces.filter((p) => freshness(w, p) === 'stale').map((p) => ({ id: p.id, title: p.title })),
        impact: im && { changes: im.changes.length, services: im.services, flows: im.flows },
      };
    },
    'POST /api/vars/set': async (_req, _url, b: { key: string; value: string; level: Level; scope?: string; secret?: boolean }) => { await setVar(ws(), b); return { ok: true }; },
    'POST /api/vars/unset': async (_req, _url, b: { key: string; level: Level; scope?: string }) => ({ ok: await unsetVar(ws(), b) }),
    'POST /api/vars/reveal': async (_req, url, b: { env: string; key: string; scope?: string }) => ({ value: await revealVar(ws(), envName(url, b), b.key, b.scope) }),
    'POST /api/vars/values': async (_req, url, b: { env: string }) => ({ entries: await varValues(ws(), envName(url, b)) }),
    'POST /api/vars/import': async (_req, _url, b: { from: string; env?: string }) => importEnvFile(ws(), b.from, { env: b.env }),
    'GET /api/doctor': async () => ({ checks: await doctorChecks(ws()) }),
    'GET /api/repo-tree': async (_req, url) => {
      const w = ws();
      const name = url.searchParams.get('repo') ?? '';
      const ex = loadExtraction(w, name);
      if (!ex || !w.checkouts[name] || !existsSync(w.checkouts[name])) return { dirs: [] };
      const { cwd, env } = gitOf(w, name);
      const out = await git(cwd, ['ls-tree', '-r', '-d', '--name-only', ex.commit], env);
      return { commit: ex.commit, dirs: out.split('\n').filter((d) => d && d.split('/').length <= 3 && !/(^|\/)(\.|node_modules|target|dist|build)/.test(d)) };
    },
  };

  // What every open page asks every 3 s: Docker as last seen, what changed from outside, and the runs not finished.
  // what runs now, for the pulse of every open tab: the last 50 runs read at most once a second, not once per tab and pulse
  let runningAt = 0, running: ReturnType<typeof listRuns> = [];
  const runningNow = () => { if (Date.now() - runningAt > 1000) { running = listRuns(ws(), 50).filter((r) => r.phase !== 'done'); runningAt = Date.now(); } return running; };
  api['GET /api/pulse'] = async () => { follow(); return { docker: look(), changes: { n: changes, files: changedFiles }, running: runningNow(), cleanup: { docker: lastCleanup(), runs: lastRunsPrune(ws()) }, monitor: monitorState() }; };
  for (const [k, h] of Object.entries(api)) if (!k.startsWith('GET ')) api[k] = async (...a) => { writing++; try { return await h(...a); } finally { writing--; wroteAt = Date.now(); } };
  // Each data screen's read, live: the same functions a run records its data with (READS), so a recording answers as these do.
  for (const [path, read] of Object.entries(READS)) api[`GET /api/${path}`] = async (_req, url) => {
    const w = ws(), env = envName(url);
    try { return await read(w, env, Object.fromEntries(url.searchParams), maskerFor(w, env)); }
    catch (e) { const status = (e as { status?: number }).status; throw status ? new HttpError(status, (e as Error).message) : e; }
  };
  // what this service did may have changed the files the kept answers come from: the next one reads them again
  for (const [key, handler] of Object.entries(api)) if (!key.startsWith('GET ')) api[key] = async (...a) => { try { return await handler(...a); } finally { sigAt = 0; wsAt = 0; affectedAt = 0; forgetKnowledge(); } };
  return { api, streams, recorded: recordedApi(ws) };
}

/**
 * The data screens' reads answered from a run's recording (`?run=<id>`), with the env off: what the run left, as the
 * screen would have read it live. A table, a collection, a key, a topic, a folder, a file or a mail the recording does
 * not hold says so; nothing here reaches an env, and nothing that changes one answers from a recording.
 */
const NOT_RECORDED = 'Esto no quedó en la grabación del run: se ve con el entorno en vivo.';
export const RECORDED_ONLY = 'Es la grabación de un run: aquí solo se mira lo que dejó. Para cambiar datos, abre el entorno en vivo.';
/** The data screens' paths: with `run`, only the recording answers them. */
export const DATA_PATH = /^\/api\/(db|mongo|redis|custom|brokers|queues?|rabbit|sqs|storage|mail|vars|mocks)(\/|$)/;
function recordedApi(ws: () => Workspace): Record<string, Stream> {
  const cache = new Map<string, { mtime: number; rec: Recording }>();
  const recordingFor = (url: URL) => {
    const id = url.searchParams.get('run') ?? '';
    if (!/^\d+$/.test(id)) throw new HttpError(400, 'run is the number of a run');
    const dir = runDir(ws(), id), f = join(dir, 'state', 'reads.json');
    const mtime = existsSync(f) ? statSync(f).mtimeMs : -1;
    let hit = cache.get(id);
    if (!hit || hit.mtime !== mtime) {
      const rec = recordingOf(dir);
      if (!rec) throw new HttpError(404, `run ${id} recorded no data`);
      hit = { mtime, rec };
      cache.set(id, hit);
      if (cache.size > 4) cache.delete(cache.keys().next().value!);
    }
    if (hit.rec.error) throw new HttpError(404, `run ${id} could not record its data: ${hit.rec.error}`);
    return { rec: hit.rec, dir };
  };
  const answer = (rec: Recording, key: string) => {
    const a = rec.reads[key];
    if (!a) throw new HttpError(404, NOT_RECORDED);
    if ('error' in a) throw new HttpError(a.status ?? 502, a.error);
    return a.ok;
  };
  const params = (url: URL) => Object.fromEntries(url.searchParams);
  const reply = (f: (url: URL, body: any) => unknown): Stream => (req, url, res) => void (async () => {
    try { json(res, 200, await f(url, req.method === 'POST' ? await readBody(req) : undefined)); }
    catch (e) { json(res, e instanceof HttpError ? e.status : 500, { error: e instanceof Error ? e.message : String(e) }); }
  })();
  const out: Record<string, Stream> = {};
  for (const path of Object.keys(READS)) out[`GET /api/${path}`] = reply((url) => answer(recordingFor(url).rec, readKey(path, params(url))));
  // what the recording answers for any page or pattern the screen asks: a topic's last messages, a store's keys
  out['GET /api/queue/peek'] = reply((url) => {
    const all = answer(recordingFor(url).rec, readKey('queue/peek', { topic: url.searchParams.get('topic') ?? '', limit: String(STATE_LIMITS.messages) })) as unknown[];
    return all.slice(0, Number(url.searchParams.get('limit') ?? 20));
  });
  out['GET /api/redis/keys'] = reply((url) => {
    const all = answer(recordingFor(url).rec, readKey('redis/keys', { service: url.searchParams.get('service') ?? '' })) as { service: string; keys: Array<{ key: string }> };
    const glob = new RegExp(`^${(url.searchParams.get('pattern') || '*').replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
    return { ...all, keys: all.keys.filter((k) => glob.test(k.key)) };
  });
  out['POST /api/vars/values'] = reply((url) => answer(recordingFor(url).rec, 'vars/values'));
  // the mailbox: its kinds and its searches (`de:ana asunto:pedido`) over the messages the run left
  out['GET /api/mail'] = reply((url) => {
    const p = params(url), box = answer(recordingFor(url).rec, readKey('mail', { kind: 'all' })) as { messages: mail.Row[] };
    const kind = p.kind === 'mail' || p.kind === 'sms' ? p.kind : undefined;
    return { ...box, messages: box.messages.filter((r) => (!kind || r.kind === kind) && mail.matches(r, undefined, p.q ?? '')).slice(0, Number(p.limit) || 500) };
  });
  out['POST /api/db/rows'] = reply((url, b: { service?: string; browse: Browse }) => {
    const { rec } = recordingFor(url);
    const service = b.service || (answer(rec, 'db/stores') as Array<{ service: string }>)[0]?.service;
    const t = rec.rows[`${service}|${b.browse.schema}.${b.browse.table}`];
    if (!t) throw new HttpError(404, NOT_RECORDED);
    if ('error' in t) throw new HttpError(502, t.error);
    return browseRecorded(t, b.browse);
  });
  out['POST /api/mongo/find'] = reply((url, b: { service?: string; db: string; collection: string; filter?: string; sort?: string; projection?: string; limit?: number; skip?: number }) => {
    const { rec } = recordingFor(url);
    const asked = (x?: string) => Boolean(x && x.trim() && x.trim() !== '{}');
    if (asked(b.filter) || asked(b.sort) || asked(b.projection)) throw new HttpError(409, 'a recording is walked as it was left: filtering, sorting or choosing fields needs the live env');
    const service = b.service || (answer(rec, 'mongo/stores') as Array<{ service: string }>)[0]?.service;
    const d = rec.docs[`${service}|${b.db}.${b.collection}`];
    if (!d) throw new HttpError(404, NOT_RECORDED);
    if ('error' in d) throw new HttpError(502, d.error);
    const skip = Math.max(Number(b.skip ?? 0), 0), limit = Math.max(Number(b.limit ?? 20), 1);
    return { docs: d.docs.slice(skip, skip + limit), more: d.more || d.docs.length > skip + limit, ms: 0 };
  });
  out['GET /api/mongo/doc'] = reply((url) => {
    const { rec } = recordingFor(url), p = params(url);
    const service = p.service || (answer(rec, 'mongo/stores') as Array<{ service: string }>)[0]?.service;
    const d = rec.docs[`${service}|${p.db}.${p.collection}`];
    if (!d || 'error' in d) throw new HttpError(404, NOT_RECORDED);
    const idOf = (x: unknown) => (typeof x === 'string' ? x : x && typeof x === 'object' && '$oid' in x ? String((x as { $oid: string }).$oid) : JSON.stringify(x));
    const doc = d.docs.find((x) => x && typeof x === 'object' && idOf((x as { _id?: unknown })._id) === p.id);
    if (!doc) throw new HttpError(404, NOT_RECORDED);
    return { doc };
  });
  // bytes the screen loads by address: a stored file the browser shows (by ranges, so a video can seek) and a mail's parts
  for (const path of ['storage/raw', 'mail/html', 'mail/part', 'mail/eml']) out[`GET /api/${path}`] = (req, url, res) => {
    try {
      const { rec, dir } = recordingFor(url), { width: _w, ...p } = params(url);
      const key = readKey(path, p), b = rec.blobs[key], bytes = b && blobOf(dir, b);
      if (!b || !bytes) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end(rec.withheld?.includes(key) ? WITHHELD : NOT_RECORDED); return; }
      const headers: Record<string, string | number> = { ...b.headers, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
      if (b.headers['content-type'] === 'image/svg+xml') headers['content-security-policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'";
      const m = path === 'storage/raw' ? /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? '')) : null;
      if (m && bytes.length) {
        const start = m[1] ? Number(m[1]) : Math.max(0, bytes.length - Number(m[2])), end = m[1] && m[2] ? Math.min(Number(m[2]), bytes.length - 1) : bytes.length - 1;
        if (start >= bytes.length || start > end) { res.writeHead(416, { 'content-range': `bytes */${bytes.length}` }).end(); return; }
        res.writeHead(206, { ...headers, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${bytes.length}`, 'content-length': end - start + 1 }).end(bytes.subarray(start, end + 1));
        return;
      }
      res.writeHead(b.status, { ...headers, ...(path === 'storage/raw' ? { 'accept-ranges': 'bytes' } : {}), 'content-length': bytes.length }).end(bytes);
    } catch (e) { res.writeHead(e instanceof HttpError ? e.status : 500, { 'content-type': 'text/plain; charset=utf-8' }).end(e instanceof Error ? e.message : String(e)); }
  };
  // a recording does not grow: its mailbox sends no news
  out['GET /api/mail/live'] = (_req, _url, res) => { res.writeHead(204).end(); };
  return out;
}

/**
 * `token`: the API and the pages need the session cookie, handed out for the token. `laru serve` always asks for it: a
 * container reaches 127.0.0.1 through host.docker.internal (Docker Desktop, OrbStack) with any Host header it likes and
 * no Sec-Fetch-Site, so only a secret keeps the app under test, an image of the compose or a spec out. `session`: the
 * cookie's value, kept across starts (sessionSecret) so a restart does not sign the browser out.
 */
export async function startDaemon(port = 4100, webDist = WEB_DIST, o: { token?: boolean; session?: string } = {}): Promise<Daemon> {
  const token = o.token ? randomBytes(24).toString('base64url') : null;
  const session = o.session ?? randomBytes(24).toString('base64url');
  keepKnowledge(); // the hooks asked here read each workspace's documentation from memory
  // One handler table per workspace root, made on its first request: each keeps its own ops, memos and streams.
  const apis = new Map<string, ReturnType<typeof makeApi>>();
  const apiOf = (root: string) => apis.get(root) ?? apis.set(root, makeApi(root)).get(root)!;
  let actual = port;
  const machine = machineApi(() => actual);
  const watcher = setInterval(() => void watchDocker(), 5000);
  watcher.unref();
  // Docker Engine in a WSL distribution stays on while this service runs, not only while its containers do (docker.ts)
  void keepEngineOn();
  // Docker is cleaned on a clock too, not only when something is built or run: what an agent built by hand gets trimmed
  const cleaner = setInterval(() => void sweepAll(), CLEANUP_EVERY_MS);
  cleaner.unref();

  const server = createServer(async (req, res) => {
    try {
      const host = (req.headers.host ?? '').replace(/:\d+$/, '');
      if (host !== '127.0.0.1' && host !== 'localhost') { res.writeHead(421).end('Misdirected request'); return; }
      const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
      // No page of another origin frames this one (clickjacking), whatever it serves.
      res.setHeader('content-security-policy', "frame-ancestors 'self'; frame-src 'self'");
      res.setHeader('x-frame-options', 'SAMEORIGIN');
      // A request that comes from another page of this machine (a dev server on another port is same-site, so the
      // SameSite cookie goes with it) is refused. This page, the address bar (none) and the CLI (no header) are not.
      const site = req.headers['sec-fetch-site'];
      if (url.pathname.startsWith('/api/') && site !== undefined && site !== 'same-origin' && site !== 'none') return json(res, 403, { error: 'This service answers only to its own page.' });
      // Cookies are per host, not per port: the name carries the port, so another Laru on 127.0.0.1 never replaces it.
      const cookie = new RegExp(`(?:^|;\\s*)laru_${actual}=([^;]+)`).exec(req.headers.cookie ?? '')?.[1] ?? '';
      const authed = !token || same(cookie, session);
      // Whether a Laru answers here, and which (its pid: daemon.json's file is checked against it): no session needed.
      if (url.pathname === '/api/ping') return json(res, 200, { laru: VERSION, pid: process.pid, ...webBuild(webDist) });

      // The token is exchanged for the cookie. One from an earlier start is dropped for whoever has the cookie already
      // (an old address, a bookmark) and refused to anyone else; with no token asked, it is just dropped.
      if (url.searchParams.has('token')) {
        const good = token !== null && same(url.searchParams.get('token')!, token);
        if (token && !good && !authed) { res.writeHead(403).end('Wrong token'); return; }
        url.searchParams.delete('token');
        // one slash: `/.//other.example` reads as `//other.example`, which a browser takes for another site
        const back = '/' + url.pathname.replace(/^\/+/, '') + url.search + url.hash;
        res.writeHead(303, { ...(good ? { 'set-cookie': `laru_${actual}=${session}; HttpOnly; SameSite=Strict; Path=/` } : {}), location: back });
        res.end();
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        if (!authed) return json(res, 401, { error: 'Open the address printed by `laru serve` or `laru open`.' });
        // A POST that is not JSON is refused, and one with no type too: a form or a no-cors fetch cannot send application/json.
        // The one exception: a screen recorded somewhere the runner is not (another browser, a device) hands its video in as video/webm.
        const video = req.method === 'POST' && url.pathname.endsWith('/run/screen-video') && /^video\/webm\s*(;|$)/i.test(req.headers['content-type'] ?? '');
        if (req.method === 'POST' && !video && !/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return json(res, 415, { error: 'JSON only' });
        // /api/w/<id>/<rest>: that workspace's "<METHOD> /api/<rest>"; anything else is the machine's.
        const m = /^\/api\/w\/([^/]+)(\/.*)$/.exec(url.pathname);
        let table: { api: Record<string, Handler>; streams: Record<string, Stream>; recorded?: Record<string, Stream> } = { api: machine, streams: {} };
        let key = `${req.method} ${url.pathname}`;
        if (m) {
          const id = decodeURIComponent(m[1]), root = resolveId(id);
          if (!root || !isWorkspace(root)) return json(res, 404, { error: `no workspace ${id} on this machine`, workspace: id });
          table = apiOf(root);
          key = `${req.method} /api${m[2]}`;
        }
        // a data screen on a run's recording: only the recording answers it, never the env (and nothing that changes one)
        if (url.searchParams.has('run') && DATA_PATH.test(key.slice(key.indexOf(' ') + 1))) {
          const r = table.recorded?.[key];
          if (!r) return json(res, 409, { error: RECORDED_ONLY });
          r(req, url, res);
          return;
        }
        const stream = table.streams[key];
        if (stream) { stream(req, url, res); return; }
        const handler = table.api[key];
        if (!handler) return json(res, 404, { error: 'Not found' });
        if (req.method === 'GET') return tagged(req, res, await handler(req, url, undefined));
        return json(res, 200, await handler(req, url, req.method === 'POST' ? await readBody(req) : undefined));
      }
      if (url.pathname.startsWith('/trace-viewer/') && authed) {
        const root = traceViewerDir();
        if (!root) { res.writeHead(503).end('Playwright\'s trace viewer is not installed here (playwright-core).'); return; }
        const rel = decodeURIComponent(url.pathname.slice('/trace-viewer/'.length)) || 'index.html';
        const file = resolve(root, rel);
        if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end('Not found'); return; }
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        res.end(readFileSync(file));
        return;
      }
      if (!authed) { res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' }).end('Laru: abre la dirección que da `laru open` (lleva el token que da acceso a este navegador).'); return; }
      // Static: the built interface, with index.html for every other path.
      const file = normalize(join(webDist, url.pathname));
      // inside the built folder itself, not a sibling whose name starts the same (dist-old/…); `sep`: Windows paths use \
      const target = file.startsWith(resolve(webDist) + sep) && existsSync(file) && statSync(file).isFile() ? file : join(webDist, 'index.html');
      if (!existsSync(target)) { res.writeHead(503).end('The interface is not built: run `pnpm --filter @laru/web build`.'); return; }
      const body = readFileSync(target), page = target.endsWith('index.html');
      res.writeHead(200, { 'content-type': TYPES[extname(target)] ?? 'application/octet-stream', 'cache-control': page ? 'no-store' : 'public, max-age=31536000, immutable', 'content-security-policy': uiCsp(page ? body.toString('utf8') : '') });
      res.end(body);
    } catch (e) {
      if (!(e instanceof HttpError) || e.status >= 500) noteError(req.url, req.method, e);
      if (res.headersSent) { res.end(); return; }
      json(res, e instanceof HttpError ? e.status : 500, { error: e instanceof Error ? e.message : String(e), ...(e instanceof HttpError ? e.extra : {}) });
    }
  });
  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', ok); });
  actual = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${actual}/${token ? `?token=${token}` : ''}`, port: actual, token, close: () => new Promise((ok) => { clearInterval(watcher); server.closeAllConnections(); server.close(() => ok()); }) };
}

/** «Añadir proyecto» says 20.000+ from here: past it, the count stops. */
export const PROBE_CAP = 20_000;
/**
 * What «Añadir proyecto» shows while a path is typed: a git clone with its origin, or a folder and how many files
 * Laru would read of it with the typed ignores, up to PROBE_CAP (a throwaway listing through a temporary git dir, removed after; the folder
 * is untouched), and whether it overlaps the workspace or another project. `/` and the home folder are too wide to be
 * a project (addRepo refuses them): answered at once, never listed.
 */
export async function probeFolder(w: Workspace, path: string, ignore: string[] = []): Promise<{ exists: boolean; isGit: boolean; origin: string | null; files: number; overlap?: string; wide?: true }> {
  const abs = path.replace(/^~(?=\/|$)/, homedir());
  if (!abs.startsWith('/') || !existsSync(abs) || !statSync(abs).isDirectory()) return { exists: false, isGit: false, origin: null, files: 0 };
  const real = realpathSync(abs);
  if (real === '/' || real === realpathSync(homedir())) return { exists: true, isGit: false, origin: null, files: 0, wide: true };
  const run = promisify(execFile);
  const tryGit = (args: string[], env: Record<string, string> = {}) => run('git', args, { cwd: real, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', ...env } }).then((r) => r.stdout.trim(), () => null);
  const isGit = (await tryGit(['rev-parse', '--is-inside-work-tree'])) === 'true';
  const origin = isGit ? await tryGit(['remote', 'get-url', 'origin']) : null;
  const inside = within;
  const root = realpathSync(w.root);
  let overlap: string | undefined;
  if (inside(real, root) || inside(root, real)) overlap = `el workspace (${root})`;
  for (const [name, dir] of Object.entries(w.checkouts)) if (!overlap && dir && existsSync(dir) && (inside(real, realpathSync(dir)) || inside(realpathSync(dir), real))) overlap = `${name} (${dir})`;
  let files = 0;
  if (!origin) {
    const tmp = mkdtempSync(join(tmpdir(), 'laru-probe-'));
    try {
      await tryGit(['init', '--bare', '-q', join(tmp, 'g')], { GIT_CONFIG_GLOBAL: '/dev/null' });
      writeFileSync(join(tmp, 'exclude'), [...DEFAULT_IGNORE, ...ignore].join('\n') + '\n');
      const env = { GIT_DIR: join(tmp, 'g'), GIT_WORK_TREE: real, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.excludesFile', GIT_CONFIG_VALUE_0: join(tmp, 'exclude') };
      // counted as they stream, and stopped at the cap: a big folder neither fills a buffer nor takes its whole walk
      files = await new Promise<number>((ok) => {
        const p = spawn('git', ['ls-files', '-z', '-o', '--exclude-standard'], { cwd: real, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'ignore'] });
        let n = 0;
        p.stdout.on('data', (c: Buffer) => { for (let i = c.indexOf(0); i >= 0; i = c.indexOf(0, i + 1)) n++; if (n >= PROBE_CAP) p.kill(); });
        p.on('close', () => ok(Math.min(n, PROBE_CAP)));
        p.on('error', () => ok(0));
      });
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  return { exists: true, isGit, origin, files, ...(overlap ? { overlap } : {}) };
}

/** Opens the system's file browser on a path the service built (macOS Finder, xdg-open, WSL's Explorer); never a shell. */
async function reveal(path: string): Promise<{ ok: true; path: string }> {
  if (!existsSync(path)) throw new HttpError(404, `no longer there: ${path}`, { path });
  const dir = statSync(path).isDirectory();
  // tests and headless machines: the path is answered, nothing opens
  if (envOf('REVEAL') === 'off') return { ok: true, path };
  const run = promisify(execFile);
  const wsl = process.platform === 'linux' && existsSync('/proc/version') && /microsoft/i.test(readFileSync('/proc/version', 'utf8'));
  if (process.platform === 'darwin') await run('open', dir ? [path] : ['-R', path]);
  else if (wsl) await run('explorer.exe', [(await run('wslpath', ['-w', dir ? path : join(path, '..')])).stdout.trim()]).catch(() => undefined); // explorer.exe exits 1 on success
  else await run('xdg-open', [dir ? path : join(path, '..')]);
  return { ok: true, path };
}

// ---------- the machine: daemon.json, the registry's workspaces, this machine's Docker ----------

export const daemonFile = () => join(laruHome(), 'daemon.json');
export interface DaemonInfo { pid: number; port: number; token?: string; startedAt: string; version: string }

export function readDaemonFile(): DaemonInfo | null {
  try { return JSON.parse(readFileSync(daemonFile(), 'utf8')) as DaemonInfo; } catch { return null; }
}
/** The token, when one is asked, lives here only (0600), never in a log or on argv. */
export function writeDaemonFile(d: Daemon): DaemonInfo {
  const info: DaemonInfo = { pid: process.pid, port: d.port, ...(d.token ? { token: d.token } : {}), startedAt: new Date().toISOString(), version: VERSION };
  mkdirSync(laruHome(), { recursive: true });
  const tmp = `${daemonFile()}.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(info, null, 2), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, daemonFile());
  return info;
}
/** The session cookie's value, kept in ~/.laru/session (0600) so a browser stays signed in across restarts; made once. */
export function sessionSecret(): string {
  const file = join(laruHome(), 'session');
  try { const s = readFileSync(file, 'utf8').trim(); if (/^[\w-]{32,}$/.test(s)) return s; } catch { /* none yet */ }
  const s = randomBytes(24).toString('base64url');
  mkdirSync(laruHome(), { recursive: true });
  const tmp = `${file}.${process.pid}`;
  writeFileSync(tmp, s, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
  return s;
}
/** How `laru serve` starts the service: with the token, always, and the session kept across starts. */
export const serveOptions = () => ({ token: true, session: sessionSecret() });
export function removeDaemonFile(): void {
  if (readDaemonFile()?.pid === process.pid) rmSync(daemonFile(), { force: true });
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const ping = (port: number) => fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(2000) });
/**
 * The service daemon.json names, when its pid is alive and its port answers as that process: takes the file's token, or
 * (no token asked) says its own pid at /api/ping. A stale file (a crash, a reboot) can name a pid that is anyone's now,
 * and a port another Laru listens on.
 */
export async function liveDaemon(): Promise<DaemonInfo | null> {
  const d = readDaemonFile();
  if (!d || !alive(d.pid)) return null;
  try {
    if (d.token) return (await fetch(`http://127.0.0.1:${d.port}/?token=${encodeURIComponent(d.token)}`, { redirect: 'manual', signal: AbortSignal.timeout(2000) })).status === 303 ? d : null;
    const r = await ping(d.port);
    return r.ok && (await r.json() as { pid?: number }).pid === d.pid ? d : null;
  } catch { return null; }
}
/**
 * A service that is there and does not answer: its process lives and its port takes the request, but nothing came back
 * in time (a long piece of work holds it). Never signalled from here, since its pid is only what the file says; told, so
 * a second service is not started beside it and `serve --stop` does not say none is running.
 */
export async function stuckDaemon(): Promise<DaemonInfo | null> {
  const d = readDaemonFile();
  if (!d || !alive(d.pid)) return null;
  // a port that takes the request and sends nothing back in 2 s; one that answers (another Laru) or refuses is not it
  const silent = await new Promise<boolean>((done) => {
    const q = httpRequest({ host: '127.0.0.1', port: d.port, path: '/api/ping', timeout: 2000 }, (res) => { res.resume(); done(false); });
    q.on('timeout', () => { done(true); q.destroy(); }).on('error', () => done(false)).end();
  });
  return silent ? d : null;
}
/** A Laru from before one service served every workspace: it answers /api/ping with its 401 and its old words. */
export async function olderLaru(port: number): Promise<boolean> {
  try { const r = await ping(port); return r.status === 401 && /Open the address printed by `laru serve`/.test(await r.text()); } catch { return false; }
}
/**
 * In every registered workspace that still exists: its runs to their retention (a run's end does it too, but a backlog
 * waits for no run) and the leftovers of finished ephemeral runs; then the machine's Docker: Laru's images and volumes
 * nothing uses, and the build cache down to its cap (prune's `images`, for every app at once).
 */
export async function sweepAll(): Promise<void> {
  let one: Workspace | undefined;
  for (const x of loadRegistry()) {
    let w: Workspace;
    try { w = loadWorkspace(x.root); } catch { continue; /* gone */ }
    one ??= w;
    // each workspace's runs to their retention, at the start and on the clock too: not only when a run ends
    await prune(w, { what: ['runs'] }).catch(() => undefined);
    await sweepOrphans(w).catch(() => undefined);
  }
  if (one) await prune(one, { what: ['images'] }).catch(() => undefined);
}

const home = () => realRoot(homedir()); // compared with real paths, as roots are
const expand = (p: string) => realRoot(p.replace(/^~(?=\/|$)/, home())); // as registry rows are kept: symlinks resolved
const inside = within;

/** The registered workspaces with what the home page and the switcher show; most recently opened first. */
async function workspaceRows() {
  const all = loadRegistry();
  const held = await heldNow();
  return Promise.all([...all].sort((a, b) => (b.openedAt ?? b.addedAt).localeCompare(a.openedAt ?? a.addedAt)).map(async (x) => {
    const exists = isWorkspace(x.root);
    const base = { root: x.root, addedAt: x.addedAt, openedAt: x.openedAt, exists, key: workspaceKey(x) };
    if (!exists) return { ...base, id: null };
    let w: Workspace;
    try { w = loadWorkspace(x.root); } catch (e) { return { ...base, id: idOf(x.root, all), error: (e as Error).message }; }
    const last = listRuns(w, 1)[0];
    return {
      ...base, id: idOf(x.root, all), app: w.app, title: w.title, projects: w.repos.length,
      envs: held.filter((h) => h.key === base.key && !h.run).map((h) => h.env),
      lastRun: last ? { id: last.id, status: last.status, startedAt: last.startedAt, env: last.env } : null,
      stateBytes: existsSync(stateDir(w)) ? await dirSize(stateDir(w)) : 0,
    };
  }));
}

function probeWorkspace(path: string) {
  if (!path.trim()) return { ok: false, reason: 'empty' };
  const root = expand(path.trim());
  if (!existsSync(root) || !statSync(root).isDirectory()) return { ok: false, reason: 'missing', root };
  if (!isWorkspace(root)) return { ok: false, reason: 'no-yaml', root };
  try {
    const w = loadWorkspace(root);
    return { ok: true, root, app: w.app, title: w.title, projects: w.repos.length, registered: loadRegistry().some((x) => x.root === root) };
  } catch (e) { return { ok: false, reason: 'invalid', root, error: (e as Error).message }; }
}

/** The machine's own routes: the registry, adding or creating a workspace, Docker and maxEnvs. */
function machineApi(port: () => number): Record<string, Handler> {
  return {
    'GET /api/workspaces': async () => workspaceRows(),
    // An agent's hooks, asked by `laru hook` (bin/hook.js) with the cookie it reads from ~/.laru/session: the same answer the
    // CLI works out, with the documentation this process keeps, so a hook waits a Node start and this request.
    'POST /api/hook': async (_req, _url, b: { event?: string; input?: HookInput; cwd?: string }) => {
      if (!b?.cwd) throw new HttpError(400, 'a hook says where it runs (cwd)');
      return { out: await hookAnswer(String(b.event ?? ''), b.input ?? {}, b.cwd) };
    },
    'GET /api/pulse': async () => ({ docker: look(), cleanup: { docker: lastCleanup() }, monitor: monitorState() }),
    // monitoring mode (laru serve --monitor): ended from the page, and the page's long tasks while it lasts
    'POST /api/monitor/stop': async () => ({ file: await stopMonitor('it was ended from the page') }),
    'POST /api/monitor/page': async (_req, _url, b: { screen?: unknown; tasks?: unknown }) => { notePage(b ?? {}); return { ok: true }; },
    'GET /api/workspaces/disk': async () => workspacesDisk(),
    'GET /api/workspaces/found': async () => {
      // ~/laru, and the folder where the workspaces made before the rename live
      const known = new Set(loadRegistry().map((x) => x.root));
      return [join(home(), 'laru'), join(home(), 'keelson')].filter((b) => existsSync(b)).flatMap((b) => readdirSync(b).map((d) => expand(join(b, d)))).filter((r) => !known.has(r) && isWorkspace(r)).map((r) => probeWorkspace(r)); // legacy-name
    },
    'GET /api/workspaces/probe': async (_req, url) => probeWorkspace(url.searchParams.get('path') ?? ''),
    'POST /api/workspaces/add': async (_req, _url, b: { root?: string }) => {
      const root = expand(String(b.root ?? ''));
      loadWorkspace(root); // no laru.yaml, or an invalid one: refused, naming the field
      const r = await register(root);
      return { id: idOf(root), root, ...r };
    },
    'POST /api/workspaces/init': async (_req, _url, b: { root?: string; app?: string; title?: string; docsLanguage?: string }) => {
      const root = expand(String(b.root ?? ''));
      // Only under the home folder, never inside a workspace or a project another workspace reads: nothing is written otherwise.
      if (!inside(root, home()) || root === home()) throw new HttpError(400, `root: a folder under ${home()}`, { field: 'root' });
      if (isWorkspace(root)) throw new HttpError(400, 'root: there is a workspace there already; open it instead', { field: 'root' });
      for (const x of loadRegistry()) if (inside(root, x.root) || inside(x.root, root)) throw new HttpError(400, `root: overlaps the workspace at ${x.root}`, { field: 'root' });
      const owners = byCwd(root);
      if (owners.length) throw new HttpError(400, `root: inside a project of ${owners.join(', ')}`, { field: 'root' });
      if (!/^[a-z0-9][a-z0-9-]*$/.test(String(b.app ?? ''))) throw new HttpError(400, 'app: lowercase letters, digits and dashes', { field: 'app' });
      if (b.docsLanguage && !['es', 'en'].includes(b.docsLanguage)) throw new HttpError(400, 'docsLanguage: es or en', { field: 'docsLanguage' });
      const w = initWorkspace(root, { app: String(b.app), title: b.title || undefined, docsLanguage: b.docsLanguage || 'es' });
      const r = await register(w.root);
      return { id: idOf(w.root), root: w.root, ...r };
    },
    'POST /api/workspaces/remove': async (_req, _url, b: { root?: string }) => { await unregister(String(b.root ?? '')); return { ok: true }; },
    'GET /api/machine': async () => {
      const up = await dockerAnswers(), version = up ? dockerState().version ?? null : null;
      const [info, held] = !up ? [[] as number[], []] : await Promise.all([
        docker(['info', '--format', '{{.NCPU}} {{.MemTotal}}'], { timeoutMs: 10_000 }).then((v) => v.trim().split(' ').map(Number), () => [] as number[]),
        heldNow(),
      ]);
      const persistent = held.filter((h) => !h.run);
      const usage = await recentStats(persistent.flatMap((h) => h.ids)).catch(() => []);
      const all = loadRegistry();
      const byKey = new Map(all.map((x) => [workspaceKey(x), x.root]));
      return {
        port: port(), version: VERSION, workspaces: all.length, docker: version, cpus: info[0] ?? null, memBytes: info[1] ?? null, maxEnvs: readConfig().maxEnvs,
        running: persistent.map((h) => {
          const root = byKey.get(h.key);
          let title: string | undefined, projects: string[] | undefined;
          if (root) try { const w = loadWorkspace(root); title = w.title; projects = w.repos.length > 1 ? envProjects(w, h.env) : undefined; } catch { /* its laru.yaml went away */ }
          return { key: h.key, app: h.app, env: h.env, ws: root ? idOf(root, all) : null, title, projects, services: h.ids.length, memBytes: usage.filter((u) => h.ids.some((id) => id.startsWith(u.id))).reduce((n, u) => n + u.memBytes, 0), since: h.since };
        }),
        home: { path: laruHome(), bytes: existsSync(laruHome()) ? await dirSize(laruHome()) : 0 },
      };
    },
    'GET /api/machine/docker': async () => (await docker(['system', 'df', '--format', '{{json .}}'], { timeoutMs: 120_000 })).split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    'POST /api/machine/config': async (_req, _url, b: { maxEnvs?: number }) => {
      if (!Number.isInteger(b.maxEnvs) || b.maxEnvs! < 0) throw new HttpError(400, 'maxEnvs: 0 for no limit, or how many at once');
      return writeConfig({ maxEnvs: b.maxEnvs });
    },
    'POST /api/machine/reveal': async (_req, _url, b: { what?: string; path?: unknown }) => {
      if (b.path !== undefined || b.what !== 'home') throw new HttpError(400, 'reveal takes {what: "home"} here');
      return reveal(laruHome());
    },
  };
}
