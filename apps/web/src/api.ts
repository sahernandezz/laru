/** The local service's API. Types come from the core and the runtime as type-only imports: one definition, never a copy. */
import { useCallback, useEffect, useReducer, useSyncExternalStore } from 'react';
import { toast } from './components/ui.tsx';
import { apiUrlFor, queryOf, wsOf } from './lib/route.ts';
import type { Dora, IssueState, LinkOnly, PrBody, PrState, Ticket, Tracker, ThreatHint, InfraCost, CiSkip, RepoCi, TraceRow, TraceStatus, RepoMutation, MutationCounts, LoadRowContrast, ReleaseNotes, DiffCoverage, PlanRowContrast, SloResult, Counted, Pipeline, Audit, PackageVulns, AppCoverage, RepoCoverage, CodeReview, DiffLine, FileDiff, ReviewSide, Impact, TopicContract, LiveData, OwedItem, SheetNote, SpecProgress, DocNote, ConventionResult, Fact, FileIssue, Finding, FindingType, Freshness, Issue, knowledgeShape, Loaded, MapNode, PieceType, RepoConfig, RepoStatus, StageCoverage, SystemMap, WriteInput, WriteResult } from '@laru/core';
import type { Mounted, Fidelity, Applied, Scenario, ScenarioState, Shown, Address, Admission, Browse, Column, Connection, DestroyReport, DiskReport, EnvEvent, EnvSpec, PruneReport, EnvStatus, FaultRule, Filter, FlowSpec, kafka, Level, MockContract, MockOperation, MockSpec, mongo, rabbit, redis, RowUpdate, ServiceStatus, storage, Store, Table, TapRoute, TapRules, TrafficRecord, VarIssue, VarRow, WorkspacesDisk } from '@laru/runtime';
import type { Exchange, FlowLast, JournalEndpoint, JournalOther, KafkaLine, Pulse, LogLine, RunInfo, RunnerEvent, Sample, Seen, SeenEndpoint, SeenTopic, Span, Step, Trace } from '@laru/trace';
import { tr } from './lib/i18n.ts';
export type { ImageAudit, ImageScan } from '@laru/core';
import { fromService } from './lib/service-es.ts';
import { pendingOn } from './lib/pending.ts';
type S3Entry = storage.S3Entry;

export type { Impact, TopicContract, Fact, Finding, FindingType, Issue, MapNode, PieceType, RepoStatus, StageCoverage, SystemMap, WriteInput, WriteResult };
export type { Mounted, Address, Admission, Browse, Column, DestroyReport, DiskReport, EnvEvent, PruneReport, FaultRule, Filter, Level, MockSpec, RowUpdate, ServiceStatus, Table, TapRoute, TrafficRecord, VarIssue, VarRow, WorkspacesDisk };
export type { Exchange, FlowLast, JournalEndpoint, JournalOther, KafkaLine, Pulse, LogLine, RunInfo, RunnerEvent, S3Entry, Sample, Seen, SeenEndpoint, SeenTopic, Span, Step, Trace };
export type { MockContract, MockOperation };
import type { WebBudget } from '@laru/core';
export type { WebBudget };
export type { Fidelity, Scenario, ScenarioState };
export type { FidelityRow, Verdict } from '@laru/runtime';
export type { ContractCase, ContractRun } from '@laru/core';
export type { Gap, Job, JobName, JobPhase, ServiceAudit, VersionFrom } from '@laru/core';
export type { NodeHealth, SecurityContext, SystemHealth, DeployFeature, DeployMap, Deployed, InfraDiagram, TestFeature, ThreatStatus } from '@laru/core';
export type { DbMigration } from '@laru/core';
/** What the service answers about scenarios: nobody's password in the identities, ever. */
export type AppliedShown = Shown<Applied>;
/** A scenario on an env, as the service lists it. */
/** `source`: its setup's text, a password written in it as a literal masked by the service. */
export interface ScenarioRow extends Scenario { state: Shown<ScenarioState> | null }
export interface ScenariosData { applied: { slug: string; at: string } | null; scenarios: ScenarioRow[] }
export type StoreInfo = Store & { conn: Connection };
export interface QueryResult { columns: string[]; rows: Array<Array<string | null>>; truncated: boolean; ms: number }
export type FlowInfo = FlowSpec & { history: Array<{ run: string; status: string; ms?: number; at: string }>; last: FlowLast | null; projects?: string[]; runsOn?: { env: string; ready: boolean } | null };
export interface JointProposal { name: string; members: Array<{ repo: string; env: string; create?: string }>; share: Record<string, string>; shareWhy: Record<string, string>; collisions: Array<{ name: string; as: Record<string, string> }>; talks: Array<{ from: string; to: string; note?: string; at?: string }>; yaml: string }
interface Side { count: number; statuses: number[]; p50?: number }
export interface Comparison { exchanges: Array<{ flow: string; from: string; to: string; label: string; a?: Side; b?: Side }>; steps: { a: Record<string, string[]>; b: Record<string, string[]> } }
export type Shape = NonNullable<ReturnType<typeof knowledgeShape>>;
/** `homes`: the services and projects its anchored code lives in, as the map says (map ids). */
export type DocPiece = Omit<Loaded, 'source'> & { freshness: Freshness; coverage?: StageCoverage[]; progress?: SpecProgress; note: DocNote; sheet?: SheetNote; homes?: { services: string[]; projects: string[] } };
export type { Dora, IssueState, LinkOnly, PrBody, PrState, Ticket, Tracker, ThreatHint, InfraCost, CiSkip, RepoCi, TraceRow, TraceStatus, RepoMutation, MutationCounts, LoadRowContrast, ReleaseNotes, DiffCoverage, PlanRowContrast, SloResult, Counted, Pipeline, Audit, PackageVulns, AppCoverage, RepoCoverage, CodeReview, DiffLine, DocNote, FileDiff, LiveData, OwedItem, ReviewSide, SheetNote };
export type { ActionState, RunbookCheck } from '@laru/core';
export type { AppDebt, ArchitectureCheck, Debt, DebtFunction } from '@laru/core';
import type { CiTool, Gate, Workspace } from '@laru/core';
export type { CiTool, Gate };
/** The quality gates (GET /api/gates), beside the policies of laru.yaml each holds the workspace to. */
export interface GatesData { gates: Gate[]; policies: NonNullable<Workspace['policies']> }
/** The workspace's own pipeline as POST /api/ci/init shows it before writing it, or wrote it. */
export interface CiInit { file: string; text: string; env: string | null; exists: boolean; written: boolean }
export interface DerivedInfo { id: string; kind: string; title: string }
export interface StandardData { lang: 'en' | 'es'; types: Shape[] }
export interface KnowledgeData { lang: 'en' | 'es'; issues: FileIssue[]; shapes: Record<PieceType, Shape>; containers: string[]; conventions: Record<string, ConventionResult>; pieces: DocPiece[] }
export interface WorkspaceInfo { app: string; title: string; docsLanguage: string; repos: RepoConfig[]; root: string; id: string; key: string }
/** A registered workspace as the home page and the switcher show it. */
export interface WorkspaceRow {
  id: string | null; root: string; key: string; exists: boolean; addedAt: string; openedAt?: string; error?: string;
  app?: string; title?: string; projects?: number; envs?: string[]; lastRun?: { id: string; status: string; startedAt: string; env: string } | null; stateBytes?: number;
}
export interface MachineInfo {
  port: number; version: string; workspaces: number; docker: string | null; cpus: number | null; memBytes: number | null; maxEnvs: number;
  running: Array<{ key: string; app: string; env: string; ws: string | null; title?: string; projects?: string[]; services: number; memBytes: number; since: string }>;
  home: { path: string; bytes: number };
}
export interface WorkspaceProbe { ok: boolean; reason?: 'empty' | 'missing' | 'no-yaml' | 'invalid'; error?: string; root?: string; app?: string; title?: string; projects?: number; registered?: boolean }
/** An up or down the service runs detached; `done` once it settles, with `error` when it failed. */
export interface EnvOp { kind: 'up' | 'down'; startedAt: string; error?: string; done?: boolean }
/** With several projects: which ones an env runs, and a joint env's members and shares. */
export interface EnvShape { projects?: string[]; join?: string[]; share?: Record<string, string>; /** an env by URL: the app already running at this address, which Laru opens and never runs */ url?: string }
export type EnvSummary = EnvStatus & EnvShape & { op: EnvOp | null };
export type EnvDetail = EnvSummary & { spec: EnvSpec | null; specError: string | null; dir: string };
/** A run with where it lives on this machine and how much it weighs. */
export type RunDetail = RunInfo & { dir: string; bytes: number; projects?: string[]; retention?: { policy: { videoDays: number; keepRuns: number; maxGB: number }; keptFor?: { why: 'pivot' | 'recent'; flows: string[] } } };
export interface VarsData { env: string; read: boolean; rows: VarRow[]; issues: VarIssue[] }
export interface Check { name: string; ok: boolean; note: string }
export interface FlowEnvData { instance: string; exists: boolean; base?: string; services: string[]; status?: EnvStatus; op: (EnvOp & { admission?: { kind: 'maxEnvs' | 'memory'; max?: number; needBytes?: number; totalBytes?: number; foreignBytes?: number; offer?: { app: string; env: string; memBytes: number }; others: Array<{ app: string; env: string; memBytes?: number }> } }) | null }
export interface Overview {
  envs: Array<{ env: string; state: EnvStatus['state']; source?: string; lastReadyAt?: string; services: number; healthy: number }>;
  runs: RunInfo[];
  flows: Array<{ id: string; slug: string; title: string; exists: boolean }>;
  findings: { open: number; accepted: number; byType: Partial<Record<FindingType, number>>; subjects?: Partial<Record<FindingType, string[]>>; errors: Finding[] };
  stale: Array<{ id: string; title: string }>;
  impact: { changes: number; services: Array<{ id: string; files: number }>; flows: Array<{ id: string; why: string[] }> } | null;
}
export interface MocksData { rules: TapRules; routes: TapRoute[]; spec: { mocks: Record<string, MockSpec>; faults: Record<string, FaultRule[]> } }
export interface QueuesData { broker: string; topics: kafka.Topic[]; groups: kafka.GroupLag[] }
export type MongoStoreInfo = mongo.MongoStore & { conn: ReturnType<typeof mongo.connection> };
export type MongoDb = mongo.MongoDb;
export type MongoCollection = mongo.MongoCollection;
export type MongoPage = Awaited<ReturnType<typeof mongo.find>>;
export interface RedisStoreInfo { service: string; conn: ReturnType<typeof redis.connection> }
export type RedisKey = redis.RedisKey;
export type RedisValue = redis.RedisValue;
export interface BrokerInfo { kind: 'kafka' | 'rabbitmq' | 'sqs'; service: string }
export interface SqsQueueInfo { name: string; url: string; visible: number; inFlight: number; delayed: number; createdAt?: string; deadLetter?: string }
export interface SqsMessageInfo { id: string; body: string; sentAt?: string; receiveCount?: number; attributes: Record<string, string> }
export interface RabbitData { broker: string; queues: Awaited<ReturnType<typeof rabbit.queues>>; bindings: Awaited<ReturnType<typeof rabbit.bindings>>; exchanges: Array<{ name: string; type: string }> }
export type RabbitMessage = rabbit.RabbitMessage;
export type RabbitRoute = rabbit.Route;
export interface StoredObject { meta: { size?: number; lastModified?: string; etag?: string; metadata?: Record<string, string> }; /** the content type, from what is stored or from the extension */ type?: string; truncated: boolean; text?: string; base64?: string; /** what the browser reads it with: its own viewers (`raw`) or the spreadsheet reader (`sheet`) */ stream?: 'raw' | 'sheet' }
export interface SheetData { name: string; rows: string[][]; truncated: boolean; sheets: number }

/** The workspace this page serves (`/w/<id>/`); none on the home page. */
export const WS = wsOf(location.pathname);
/**
 * A data screen on a run's recording (`#/data/local?run=21&flujo=x`): what it reads is the run's, never the env's.
 * Every read of those screens carries the run, so the service answers it from the recording (and refuses any change).
 */
const DATA = /^\/api\/(db|mongo|redis|custom|brokers|queues?|rabbit|sqs|storage|mail|vars|mocks)(\/|\?|$)/;
export const recordedRun = (hash = location.hash): string | null => { const r = queryOf(hash).get('run'); return r && /^\d+$/.test(r) ? r : null; };
export const withRun = (p: string, run = recordedRun()) => (!run || !DATA.test(p) || /[?&]run=/.test(p) ? p : `${p}${p.includes('?') ? '&' : '?'}run=${run}`);
const onHash = (f: () => void) => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); };
/** The run whose recording the screen shows, or null when it shows the env live; follows the address. */
export const useRecorded = () => useSyncExternalStore(onHash, () => recordedRun());
/** The flow a recording is of (`flujo=`), for the menu and the band. */
export const recordedFlow = (hash = location.hash) => queryOf(hash).get('flujo');

/** Every per-workspace URL goes through here: fetches, event streams, video and file links. */
export const apiUrl = (p: string) => apiUrlFor(WS, withRun(p));

/** `workspace`: the id the service no longer knows (404). */
export class ApiError extends Error {
  readonly status?: number;
  readonly workspace?: string;
  constructor(message: string, status?: number, workspace?: string) { super(message); this.status = status; this.workspace = workspace; }
}

/** GETs on their way: views that ask for the same thing at once (a page has several that read /api/envs) share one. */
const inflight = new Map<string, Promise<unknown>>();
/** The button whose click asked shows it is waiting and takes no second click until the service answers (lib/pending.ts). */
const track = pendingOn(document);

export function api<T>(asked: string, init?: { method?: 'GET' | 'POST'; body?: unknown }): Promise<T> {
  const path = withRun(asked);
  if (init?.method === 'POST') return track(request<T>(path, init));
  const p = inflight.get(path) ?? request<T>(path).finally(() => inflight.delete(path));
  inflight.set(path, p);
  return track(p as Promise<T>);
}

/**
 * What each GET last answered, with its tag: asked again, the service answers 304 when nothing changed and the page
 * keeps this very object, neither downloaded nor parsed again (a big workspace's documentation is megabytes).
 */
const tagged = new Map<string, { tag: string; body: unknown }>();

async function request<T>(path: string, init?: { method?: 'GET' | 'POST'; body?: unknown }): Promise<T> {
  const post = init?.method === 'POST', had = post ? undefined : tagged.get(path);
  const headers: Record<string, string> = { ...(post ? { 'content-type': 'application/json' } : {}), ...(had ? { 'if-none-match': had.tag } : {}) };
  const res = await fetch(apiUrl(path), { method: init?.method ?? 'GET', headers, body: post ? JSON.stringify(init?.body ?? {}) : undefined, cache: 'no-store' });
  if (res.status === 304 && had) return had.body as T;
  const body = await res.json().catch(() => ({}));
  // the service speaks English: what it answers is said in the person's language (lib/service-es.ts)
  if (!res.ok) throw new ApiError(fromService((body as { error?: string }).error ?? `${res.status}`), res.status, (body as { workspace?: string }).workspace);
  const tag = res.headers.get('etag');
  if (!post && tag) tagged.set(path, { tag, body });
  return body as T;
}

/**
 * What the GETs answered, shared by every view and kept while the page is open: a screen opened again, or a menu and a
 * screen that read the same path, show what is known at once and refresh it behind (nothing goes blank, nothing jumps).
 * A refresh keeps the data on screen while it runs and when it fails (a toast says so, once); a path never shows another
 * path's data (another env's, another run's).
 */
type Entry = { data?: unknown; error?: ApiError; busy?: boolean; again?: boolean; at?: number; subs: Set<() => void> };
const known = new Map<string, Entry>();
const entryOf = (path: string) => known.get(path) ?? known.set(path, { subs: new Set() }).get(path)!;
function refresh(path: string): void {
  const e = entryOf(path);
  // asked again while a GET is on its way (a save just landed): one more after it, so the answer is never older than the ask
  if (e.busy) { e.again = true; return; }
  e.busy = true;
  const done = () => { e.busy = false; e.subs.forEach((f) => f()); if (e.again) { e.again = false; refresh(path); } };
  api(path).then((data) => { e.data = data; e.error = undefined; e.at = Date.now(); done(); }, (err: ApiError) => {
    if (e.data !== undefined) toast(tr('No se pudo actualizar: {message}', { message: err.message })); else e.error = err;
    done();
  });
}

const FRESH_MS = 2000;

/**
 * A GET that loads on mount and can be reloaded; it comes back again when the service answers after a break or the
 * workspace changed from outside (`laru:back`, `laru:changed`).
 */
export function useApi<T>(asked: string | null) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  // the same screen on a recording and live are two answers, never one cached for the other
  const run = useRecorded(), path = asked && withRun(asked, run);
  useEffect(() => {
    if (!path) return;
    const e = entryOf(path), load = () => refresh(path);
    e.subs.add(rerender);
    // what arrived a moment ago (another view of the same screen asked for it) is not asked for again on mounting;
    // a change on disk still reaches it (laru:changed), and so does the next screen
    if (!(e.data !== undefined && Date.now() - (e.at ?? 0) < FRESH_MS)) load();
    for (const ev of ['laru:back', 'laru:changed']) addEventListener(ev, load);
    return () => { e.subs.delete(rerender); for (const ev of ['laru:back', 'laru:changed']) removeEventListener(ev, load); };
  }, [path]);
  const reload = useCallback(() => { if (path) refresh(path); }, [path]);
  const e = path ? known.get(path) : undefined;
  const fresh = e?.data === undefined;
  return { data: e?.data as T | undefined, error: fresh ? e?.error?.message : undefined, gone: fresh && Boolean(e?.error?.workspace), loading: !e || Boolean(e.busy) || (fresh && !e.error), reload };
}

/** The map with its two indexes, as the core's Graph builds them. */
export interface Indexed { map: SystemMap; nodes: Map<string, MapNode>; out: (id: string) => Fact[]; in: (id: string) => Fact[] }
export function indexMap(map: SystemMap): Indexed {
  const nodes = new Map(map.nodes.map((n) => [n.id, n]));
  const out = new Map<string, Fact[]>(), inn = new Map<string, Fact[]>();
  for (const f of map.facts) { (out.get(f.s) ?? out.set(f.s, []).get(f.s)!).push(f); (inn.get(f.o) ?? inn.set(f.o, []).get(f.o)!).push(f); }
  return { map, nodes, out: (id) => out.get(id) ?? [], in: (id) => inn.get(id) ?? [] };
}
