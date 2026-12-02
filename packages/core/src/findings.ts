/**
 * Findings: where the code, the documentation and what runs disagree. Computed on demand from the map (with what
 * runs observed), the documentation, the runs index and the last traces; never stored. A finding is accepted in
 * the versioned findings.yaml with a reason, who answers for it and an expiry (a year at most) that reopens it.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import type { Graph } from './graph.ts';
import { evaluateConventions } from './knowledge/coverage.ts';
import { abuseCases, securityDecisions, threatProof, trustZones, zoneCrossings } from './knowledge/security.ts';
import type { Row } from './knowledge/piece.ts';
import { freshness, type Knowledge } from './knowledge/store.ts';
import { scanSecrets } from './secretscan.ts';
import { unstableTests } from './codetests.ts';
import { contractReports } from './contracttests.ts';
import { webBudget, webIssueLine, worstWebIssues, type QualityStep } from './webquality.ts';
import { lastVisual } from './visual.ts';
import { ownService, passiveDast, type DastTrace, type DastType } from './dast.ts';
import { canaries, excessExposure } from './canary.ts';
import { hashFindings, readHashes } from './hashes.ts';
import { readIac } from './iac.ts';
import { readSupply } from './supply.ts';
import { openCalls, readAuthz } from './authztests.ts';
import { injectionHits, readInjection } from './injecttests.ts';
import { readSessions } from './sessiontests.ts';
import { readFuzz } from './fuzztests.ts';
import { readZap, zapFindings } from './zaptests.ts';
import { brokenBy, chaosFindings, readChaos } from './chaostests.ts';
import { byIndex } from './lastruns.ts';
import { stateDir, WorkspaceError, type Workspace } from './workspace.ts';

export type FindingType = DastType | 'contract-broken' | 'a11y-violation' | 'web-vital-over-budget' | 'secret-in-code' | 'test-unstable' | 'undeclared-call' | 'dead-declaration' | 'contract-drift' | 'untested-endpoint' | 'stale-fact' | 'convention-violated' | 'missing-var' | 'unused-var' | 'table-multi-writer' | 'flow-unstable' | 'flow-env-missing' | 'scenario-broken' | 'behavior-drift' | 'visual-drift' | 'deviation-fixed' | 'fidelity-gap' | 'zone-exposed' | 'zone-skip' | 'threat-evidence-failing' | 'security-adr-unchecked' | 'canary-leak' | 'authz-open' | 'abuse-unlinked' | 'injection' | 'session-weak' | 'fuzz' | 'zap' | 'chaos' | 'excess-data-exposure' | 'secret-stored-plain' | 'iac-misconfig' | 'supply-chain';

export interface Finding {
  key: string;
  type: FindingType;
  subject: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  evidence?: string;
  accepted?: Acceptance;
  /** with several projects: the subject's (`audit`), or both ends of a call across (`audit → vaultflow`) */
  project?: string;
}

/** A finding accepted on purpose: why, who answers for it (a team or a role), until when, and who accepted it. */
export interface Acceptance { reason: string; owner?: string; until?: string; by?: string }
/** The longest an acceptance lasts: past it, the risk is looked at again. */
export const ACCEPT_MAX_DAYS = 365;
export const findingsFile = (ws: Workspace) => join(ws.root, 'findings.yaml');

export function loadAccepted(ws: Workspace): Record<string, Acceptance> {
  const f = findingsFile(ws);
  if (!existsSync(f)) return {};
  const doc = (parse(readFileSync(f, 'utf8')) ?? {}) as { accepted?: Record<string, Acceptance> };
  for (const [k, a] of Object.entries(doc.accepted ?? {})) if (!a?.reason?.trim()) throw new WorkspaceError('an accepted finding needs a reason', `findings.yaml: accepted.${k}.reason`);
  return doc.accepted ?? {};
}

/**
 * Accepts a finding: why, who answers for it and until when (a year at most); `flow-unstable` accepted is the flow's
 * quarantine. Past its date the finding opens again and the `aceptados` gate fails.
 */
export function acceptFinding(ws: Workspace, key: string, a: Acceptance, today = new Date().toISOString().slice(0, 10)): void {
  if (!a.reason?.trim()) throw new WorkspaceError('say why it is accepted', 'reason');
  if (!a.owner?.trim()) throw new WorkspaceError('say who answers for it: a team or a role', 'owner');
  if (!a.until || !/^\d{4}-\d\d-\d\d$/.test(a.until)) throw new WorkspaceError('until when it is accepted: a date YYYY-MM-DD', 'until');
  const last = new Date(Date.parse(today) + ACCEPT_MAX_DAYS * 86_400_000).toISOString().slice(0, 10);
  if (a.until < today || a.until > last) throw new WorkspaceError(`a date from today to ${last}: a risk is accepted for a year at most`, 'until');
  const accepted = { ...loadAccepted(ws), [key]: { reason: a.reason.trim(), owner: a.owner.trim(), until: a.until, ...(a.by ? { by: a.by } : {}) } };
  writeFileSync(findingsFile(ws), `# Findings accepted on purpose: why, who answers for it (owner) and until when. An expired \`until\` reopens the finding and fails the aceptados gate.\n${stringify({ accepted }, { lineWidth: 0 })}`);
}

/** An acceptance and how it stands: `expired` its finding open again, `incomplete` with no owner or date, `gone` its finding no longer seen. */
export interface AcceptedRisk extends Acceptance { key: string; type: string; state: 'active' | 'expired' | 'incomplete' | 'gone'; days?: number }
/** Each acceptance against the findings seen now (`findings`, accepted ones marked), the soonest to expire first. */
export function acceptedRisks(accepted: Record<string, Acceptance>, findings: Array<Pick<Finding, 'key'>>, today = new Date().toISOString().slice(0, 10)): AcceptedRisk[] {
  const seen = new Set(findings.map((f) => f.key));
  return Object.entries(accepted).map(([key, a]): AcceptedRisk => ({
    key, type: key.split(':')[0], ...a,
    ...(a.until ? { days: Math.round((Date.parse(a.until) - Date.parse(today)) / 86_400_000) } : {}),
    state: !seen.has(key) ? 'gone' : a.until && a.until < today ? 'expired' : !a.owner || !a.until ? 'incomplete' : 'active',
  })).sort((x, y) => (x.until ?? '9999').localeCompare(y.until ?? '9999') || x.key.localeCompare(y.key));
}

interface RunIndexRow { run: string; flow: string; status: string; at: string; fixed?: string[] }
export function runIndex(ws: Pick<Workspace, 'root'>): RunIndexRow[] {
  const f = join(stateDir(ws), 'runs', 'index.jsonl');
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as RunIndexRow) : [];
}

interface TraceLike extends DastTrace { flow: string; run: string; test?: string; variant?: string; steps?: QualityStep[]; exchanges: Array<{ id: string; from: string; to: string; label: string; status?: number; endpoint?: string; method?: string; path?: string; drift?: string[]; kind: string; asset?: boolean; t0: number; t1?: number }> }
/**
 * What the service sheet reads too: each flow's newest result that is not an error (a cached one read from the run
 * it reused), its story and its cases, each with its test so a finding says where to look.
 */
export function lastTraces(ws: Workspace, idx = runIndex(ws)): TraceLike[] {
  const last = new Map<string, RunIndexRow>();
  for (const r of idx) if (r.status !== 'error') last.set(r.flow, r);
  const read = (f: string) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : undefined);
  return [...last.values()].flatMap((r) => {
    const run = String((r.status === 'cached' ? read(join(stateDir(ws), 'runs', r.run, 'run.json'))?.results?.[r.flow]?.cachedFrom : undefined) ?? r.run);
    const dir = join(stateDir(ws), 'runs', run, 'flows', r.flow), story = read(join(dir, 'trace.json')) as TraceLike | undefined;
    return [...(story ? [story] : []), ...((read(join(dir, 'variants.json')) ?? []) as TraceLike[])].map((t) => ({ ...t, flow: r.flow, run }));
  });
}

/**
 * What the browser received from each service in the last runs (passive DAST), kept until the runs index changes; a
 * participant with no map node counts as `svc:<name>`, so ask it by a service's id (`context` does).
 */
export const lastDast = (ws: Workspace) => byIndex(ws, 'dast', () => passiveDast(lastTraces(ws), (t, to) => {
  const node = t.participants?.find((p) => p.id === to)?.node;
  return !node || node.startsWith('svc:') ? { subject: node ?? `svc:${to}`, tls: false } : undefined;
}));

/**
 * The application's own, for passive DAST: a map service, or in an env by URL the host of its address (the subject is
 * the env, as Laru knows no service there), https when its address is.
 */
function ownOf(ws: Workspace, g: Graph | null) {
  const urls = new Map<string, URL | null>();
  const urlOf = (env: string) => {
    if (!urls.has(env)) { try { const u = (parse(readFileSync(join(ws.root, 'envs', `${env}.yaml`), 'utf8')) as { url?: string } | null)?.url; urls.set(env, u ? new URL(u) : null); } catch { urls.set(env, null); } }
    return urls.get(env);
  };
  return (t: DastTrace, to: string) => {
    const mine = ownService(t, to) ?? (g?.nodes.get(`svc:${to}`)?.type === 'service' ? { subject: `svc:${to}`, tls: false } : undefined);
    if (mine || !t.env) return mine;
    const u = urlOf(t.env);
    return u && u.host === to ? { subject: `env:${t.env}`, tls: u.protocol === 'https:' } : undefined;
  };
}

/** `{x}`, `:x` and `${x}` as one placeholder, so a contract's path and the code's compare (as the web's contracts read them). */
const norm = (p: string) => ('/' + p).replace(/\/+/g, '/').replace(/\$\{[^}]*\}|\{[^}]*\}|:[A-Za-z_]\w*/g, '{}').replace(/(.)\/$/, '$1');
const holes = (p: string) => (norm(p).match(/\{\}/g) ?? []).length;
/** A status a contract's errors list: itself, or a class written as `4xx`. */
const listed = (status: string, declared: string[]) => declared.some((d) => d === status || (/^\dxx$/i.test(d) && d[0] === status[0]));

export interface VaultIssueLike { level: string; key: string; code?: string; service?: string; message: string }

/** The map endpoint a request to a service reached (trace's `endpointMatcher`), so a literal one is not taken for a template. */
export type EndpointMatch = (svc: string, method?: string, path?: string) => string | undefined;

export async function computeFindings(ws: Workspace, g: Graph | null, k: Knowledge, o: { vaultIssues?: VaultIssueLike[]; today?: string; match?: EndpointMatch; envGaps?: Array<{ flow: string; projects: string[] }>; fidelityGaps?: Array<{ env: string; kind: string; name: string; aspect?: string; local: string; prod: string | null; source: string | null }> } = {}): Promise<Finding[]> {
  const out: Finding[] = [];
  const projectOf = (subject: string, detail?: string) => {
    if (ws.repos.length < 2 || !g) return undefined;
    const a = g.nodes.get(subject)?.repo, b = detail ? g.nodes.get(detail)?.repo : undefined;
    return a && b && a !== b ? `${a} → ${b}` : a ?? b;
  };
  const add = (f: Omit<Finding, 'key'> & { detail?: string }) => {
    const project = projectOf(f.subject, f.detail);
    out.push({ key: `${f.type}:${f.subject}${f.detail ? `:${f.detail}` : ''}`, type: f.type, subject: f.subject, severity: f.severity, message: f.message, evidence: f.evidence, ...(project ? { project } : {}) });
  };
  const idx = runIndex(ws);
  const traces = lastTraces(ws, idx);

  if (g) {
    // A call runs made that the code analysis does not know; a declared call no run has made although its caller ran.
    for (const f of g.map.facts) {
      if (f.origin === 'observed' && f.p === 'calls') add({ type: 'undeclared-call', subject: f.s, detail: f.o, severity: 'warning', message: `${f.s} calls ${f.o} in runs, and nothing in the code says so`, evidence: f.seen ? `run ${f.seen.run}, ${f.seen.count}×` : undefined });
    }
    const ran = new Set(g.map.facts.filter((f) => f.seen).map((f) => f.s));
    // Calls the last runs made, matched at read time too (old traces carry no endpoint and left no seen fact), and
    // followed through proxies: a call reaches whatever endpoint the same method and path hit inside its time.
    const made = new Set<string>();
    for (const t of traces) for (const e of t.exchanges) {
      if (!e.method || !e.path) continue;
      for (const x of t.exchanges) {
        if (x.method !== e.method || x.path !== e.path || x.t0 < e.t0 - 2 || x.t0 > (e.t1 ?? e.t0) + 2) continue;
        const id = x.endpoint ?? o.match?.(x.to, x.method, x.path);
        if (id) made.add(`svc:${e.from}|${id}`);
      }
    }
    for (const f of g.map.facts) {
      if (f.p !== 'calls' || f.origin === 'observed' || f.seen || made.has(`${f.s}|${f.o}`) || !ran.has(f.s) || !f.o.startsWith('ep:')) continue;
      add({ type: 'dead-declaration', subject: f.s, detail: f.o, severity: 'info', message: `${f.s} declares a call to ${f.o} that no run has made`, evidence: f.anchor ? `${f.anchor.path}${f.anchor.line ? `:${f.anchor.line}` : ''}` : undefined });
    }
    // Endpoints no run has reached, once runs exist.
    if (idx.length) {
      const reached = new Set(g.map.facts.filter((f) => f.p === 'calls' && f.seen).map((f) => f.o));
      // matched at read time too, as the service sheet does: old traces carry no endpoint
      for (const t of traces) for (const e of t.exchanges) { const id = e.endpoint ?? o.match?.(e.to, e.method, e.path); if (id) reached.add(id); }
      for (const ep of g.ofType('endpoint')) if (!reached.has(ep.id) && !ep.attrs?.contract) add({ type: 'untested-endpoint', subject: ep.id, severity: 'info', message: `no flow reaches ${ep.name}` });
    }
    // More than one service writing a table, against the owner the documentation names.
    const writers = new Map<string, Set<string>>();
    for (const f of g.map.facts) if (f.p === 'writes') (writers.get(f.o) ?? writers.set(f.o, new Set()).get(f.o)!).add(f.s);
    const owners = new Map<string, string>();
    for (const p of k.pieces) {
      if (p.type === 'data-model') for (const e of (p.fields.entities ?? []) as Row[]) if (e.table && e.owner) owners.set(`tbl:${e.table}`, e.owner);
      if (p.type === 'datastore') for (const c of (p.fields.contents ?? []) as Row[]) if (c.name && c.owner) owners.set(`tbl:${c.name}`, c.owner);
    }
    for (const [t, ws_] of writers) {
      const owner = owners.get(t);
      const others = [...ws_].filter((s) => !owner || s !== owner);
      if (ws_.size > 1 || (owner && others.length)) add({ type: 'table-multi-writer', subject: t, severity: 'warning', message: `${t} is written by ${[...ws_].join(', ')}${owner ? `; its owner is ${owner}` : ''}` });
    }
  }

  // Contract drift: what a mock saw stray, and observed operations the contracts of a service do not declare.
  const contracts = k.pieces.filter((p) => p.type === 'contract');
  for (const t of traces) for (const e of t.exchanges) {
    const evidence = `run ${t.run} ${t.flow}${t.test ? ` · ${t.test}` : ''}`;
    for (const d of e.drift ?? []) if (!d.startsWith('not validated')) add({ type: 'contract-drift', subject: e.to, detail: d, severity: 'warning', message: `${e.from}→${e.to} ${e.label}: ${d}`, evidence });
    // a CORS preflight is the browser's, answered by the framework: never a contract operation
    if (e.kind !== 'http' || e.asset || !e.method || !e.path || e.method === 'OPTIONS') continue;
    const mine = contracts.flatMap((c) => ((c.fields.operations ?? []) as Row[]).filter((op) => op.service === `svc:${e.to}`).map((op) => ({ c, op })));
    if (!mine.length) continue;
    const ops = mine.filter(({ op }) => String(op.method).toUpperCase() === e.method);
    // The map endpoint it reached decides, as on the service sheet: `/api/files/quarantine` is its own, not `{fileId}`.
    const id = e.endpoint ?? o.match?.(e.to, e.method, e.path), ep = id ? g?.nodes.get(id) : undefined;
    const match = ep ? ops.find(({ op }) => norm(op.path) === norm(String(ep.attrs?.path)))
      : [...ops].sort((a, b) => holes(a.op.path) - holes(b.op.path)).find(({ op }) => new RegExp(`^${norm(op.path).replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\}/g, '[^/]+')}/?$`).test(e.path!));
    if (!match) {
      // an endpoint the code's own OpenAPI file declares is documented there
      if (!ep?.attrs?.contract) add({ type: 'contract-drift', subject: e.to, detail: `${e.method} ${ep ? ep.attrs?.path : e.path}`, severity: 'warning', message: `${e.method} ${e.path} reached ${e.to} and none of its contracts declares it`, evidence });
      continue;
    }
    if (e.status && e.status >= 400) {
      const declared = ((match.c.fields.errors ?? []) as Row[]).map((r) => String(r.status ?? r.code ?? '').trim());
      if (!listed(String(e.status), declared)) add({ type: 'contract-drift', subject: e.to, detail: `${e.method} ${match.op.path} ${e.status}`, severity: 'warning', message: `${e.method} ${match.op.path} answered ${e.status}, which ${match.c.id} does not list among its errors`, evidence });
    }
  }

  // An operation that broke its contract the last time its contract was tested against an env (laru test contracts).
  for (const r of contractReports(ws)) for (const x of r.cases.filter((c) => c.status === 'failed' && k.byId.has(c.contract))) {
    add({ type: 'contract-broken', subject: x.contract, detail: `${x.method} ${x.path}`, severity: 'warning', evidence: `${r.env}, ${new Date(r.at).toISOString().slice(0, 16).replace('T', ' ')}`, message: `${x.method} ${x.path} on ${r.env} breaks ${x.contract}: ${x.problems.join('; ')}` });
  }

  // Documentation whose anchored code moved, and conventions the code breaks.
  for (const p of k.pieces) if (freshness(ws, p) === 'stale') add({ type: 'stale-fact', subject: p.id, severity: 'warning', message: `${p.id}: its anchored code changed since it was verified` });
  const conventions = await evaluateConventions(ws, k);
  for (const [id, r] of conventions) for (const v of r.violations) add({ type: 'convention-violated', subject: id, detail: `${v.file}${v.line ? `:${v.line}` : ''}`, severity: 'warning', message: `${v.file}${v.line ? `:${v.line}` : ''} breaks ${id} (${v.rule})` });

  // Variables, from the runtime's checks.
  for (const i of o.vaultIssues ?? []) {
    const type: FindingType | null = i.code === 'unused-var' ? 'unused-var' : i.code === 'missing-var' || i.code === 'blank-override' ? 'missing-var' : null;
    if (type) add({ type, subject: `var:${i.key}`, detail: i.service, severity: type === 'missing-var' ? 'error' : 'info', message: i.message });
  }

  // A flow whose projects no env runs together: it cannot be played anywhere.
  for (const gap of o.envGaps ?? []) add({ type: 'flow-env-missing', subject: gap.flow, severity: 'warning', message: `${gap.flow} necesita ${gap.projects.slice(0, -1).join(', ')}${gap.projects.length > 1 ? ' y ' : ''}${gap.projects.at(-1)}; ningún entorno los tiene` });

  // A secret written in the code: an error where the code runs, a warning in its tests and examples (often fake, still worth a look).
  // Its key is its fingerprint, so accepting it holds when its line moves; the value is never said.
  for (const h of await scanSecrets(ws)) {
    const subject = `${h.repo}:${h.file}`;
    out.push({ key: `secret-in-code:${subject}:${h.rule}:${h.fingerprint}`, type: 'secret-in-code', subject, severity: h.test ? 'warning' : 'error', message: `${subject}:${h.line} holds a secret (${h.rule}): move it to the vault or the environment, and rotate it if it ever left this machine`, ...(ws.repos.length > 1 ? { project: h.repo } : {}) });
  }

  // The trust zones: a store or an internal service that publishes a port outside the system's network, and a call from
  // the perimeter straight to a store, past the internal zone (if the perimeter falls, its credentials open the data)
  if (g) {
    const zones = trustZones(k, g), name = new Map(zones.map((z) => [z.element, z.name]));
    for (const z of zones.filter((x) => (x.zone === 'data' || x.zone === 'internal') && x.ports.length))
      add({ type: 'zone-exposed', subject: z.element, severity: z.zone === 'data' ? 'error' : 'warning', message: `${z.name} sits in the ${z.zone} zone${z.declared ? '' : ' (proposed)'} but publishes ${z.ports.join(', ')} on the host: anyone who reaches the machine reaches it, past every other zone` });
    for (const c of zoneCrossings(g, zones).filter((x) => x.way === 'skips'))
      add({ type: 'zone-skip', subject: c.from, detail: c.to, severity: 'info', message: `${name.get(c.from)} (${c.fromZone}) reaches ${name.get(c.to)} (${c.toZone}) directly, skipping the zones between: if it falls, what it holds to reach it opens ${name.get(c.to)}` });
  }

  // What the browser received from the application's own services: passive DAST of the last traces.
  for (const h of passiveDast(traces, ownOf(ws, g))) add(h);

  // The sensitive values each flow's actors sent, where its own trace shows them and they must not be (canaries).
  const PLACE = { log: 'the log of', url: 'a URL to', external: 'a call to the external', response: 'a response of', sql: 'a query to' };
  for (const l of canaries(traces).leaks)
    add({ type: 'canary-leak', subject: l.subject, detail: `${l.where}:${l.field}`, severity: l.class === 'personal' ? 'warning' : 'error', message: `the ${l.field} (${l.class}) that flow:${l.flow} sends in ${l.sent} turns up in ${PLACE[l.where]} ${l.subject} (${l.at})${l.where === 'sql' ? ', as it was typed: stored or compared in plain text' : ''}`, evidence: `run ${l.run}` });

  // What the API sends the page and no screen shows nor page sends back, of a personal, financial or secret name.
  for (const x of excessExposure(traces))
    add({ type: 'excess-data-exposure', subject: x.service, detail: `${x.op}:${x.field}`, severity: x.class === 'personal' ? 'warning' : 'error', message: `${x.op} sends ${x.field} (${x.class}) to the page, and no flow saw it on screen nor did the page keep or send it back (${x.flows.map((f) => `flow:${f}`).join(', ')}): leave it out of the answer, or play a flow whose screen shows it`, evidence: `${x.n} ${x.n === 1 ? 'value' : 'values'}` });

  // A secret column whose values the store keeps as given, or only as a fast digest: whoever reads the table has them.
  const hs = readHashes(ws);
  for (const c of hashFindings(hs))
    add({ type: 'secret-stored-plain', subject: `ds:${c.store}`, detail: `${c.table}.${c.column}`, severity: c.plain ? 'error' : 'warning', message: c.plain ? `${c.table}.${c.column} keeps ${c.plain} of ${c.read} values as given (on ${hs!.env}): store a slow hash (bcrypt, argon2, scrypt or PBKDF2), never the secret` : `${c.table}.${c.column} keeps ${c.fast} of ${c.read} values as a fast digest (MD5/SHA, no salt; on ${hs!.env}): cracked offline in minutes; use bcrypt, argon2, scrypt or PBKDF2`, evidence: `stored secrets check, ${hs!.at.slice(0, 16)}` });

  // A check of the infrastructure's configuration that failed: a Dockerfile, a compose file, a manifest, Terraform.
  const iac = readIac(ws), IAC_SEV = { CRITICAL: 'error', HIGH: 'error', MEDIUM: 'warning', LOW: 'info' } as const;
  for (const i of iac?.issues ?? [])
    add({ type: 'iac-misconfig', subject: `${i.repo}:${i.file}`, detail: `${i.id}${i.line ? `:${i.line}` : ''}`, severity: IAC_SEV[i.severity], message: `${i.repo}:${i.file}${i.line ? `:${i.line}` : ''} ${i.title} (${i.id}, ${i.severity.toLowerCase()}): ${i.message}${i.resolution ? `. ${i.resolution}` : ''}`, evidence: `${i.by === 'trivy' ? 'Trivy config' : 'Laru compose check'}, ${iac!.at.slice(0, 16)}`, ...(ws.repos.length > 1 ? { project: i.repo } : {}) });

  // The supply chain: a licence the policy refuses, a lockfile that does not check what it downloads, a name close to a well-known package.
  const sc = readSupply(ws);
  for (const i of (sc?.issues ?? []).filter((x) => x.severity !== 'info'))
    add({ type: 'supply-chain', subject: i.service, detail: [i.kind, i.file, i.name].filter(Boolean).join(':'), severity: i.severity, message: i.message, evidence: `supply chain check, ${sc!.at.slice(0, 16)}` });

  // What the injection tests sent and the app took as code: a query, an address, a template.
  const inj = readInjection(ws), WHAT = { sql: 'SQL injection', url: 'server-side request forgery', reflected: 'template injection' };
  for (const h of injectionHits(inj))
    add({ type: 'injection', subject: h.service, detail: `${h.op}:${h.field}:${h.kind}`, severity: 'error', message: `${h.op}: its ${h.field} takes ${WHAT[h.kind]}: sending «${h.payload}» on ${inj!.env}, ${h.evidence ?? ''}`, evidence: `injection tests, ${inj!.at.slice(0, 16)}` });

  // What the session and token tests found weak: a forged or stale token let in, a password or a code that can be guessed.
  const ses = readSessions(ws);
  for (const r of (ses?.results ?? []).filter((x) => x.result === 'weak'))
    add({ type: 'session-weak', subject: ses!.service ?? 'app', detail: r.check, severity: r.check === 'brute-login' || r.check === 'logout' ? 'warning' : 'error', message: `${r.check}: ${r.detail} (on ${ses!.env})`, evidence: `session tests, ${ses!.at.slice(0, 16)}` });

  // What the fuzzing sent and the app did not hold: a server error, its insides shown, a wrong input taken.
  const fz = readFuzz(ws), SAID = { 'server-error': 'fails with a server error', internals: 'shows its insides', slips: 'takes it as good' };
  for (const h of fz?.hits ?? [])
    add({ type: 'fuzz', subject: h.service || h.contract, detail: `${h.op}:${h.field}:${h.kind}`, severity: h.kind === 'slips' ? 'warning' : 'error', message: `${h.op}: with ${h.what} in ${h.field}, it ${SAID[h.kind]} (${h.status} on ${fz!.env}): ${h.evidence}`, evidence: `fuzzing, ${fz!.at.slice(0, 16)}` });

  // What ZAP's active scan raised of medium or high risk, one finding per alert, where it saw it first.
  const zap = readZap(ws);
  for (const a of zapFindings(zap)) {
    const x = a.at[0];
    add({ type: 'zap', subject: x?.service ?? 'app', detail: a.ref, severity: a.risk === 'High' ? 'error' : 'warning', message: `ZAP: ${a.name} (${a.risk} risk${a.cwe ? `, CWE-${a.cwe}` : ''}), ${a.count} ${a.count === 1 ? 'place' : 'places'}${x ? `, first ${x.op ?? `${x.method} ${x.path}`}${x.param ? ` in ${x.param}` : ''}${x.attack ? ` with «${x.attack}»` : ''}` : ''} on ${zap!.env}: ${a.solution.slice(0, 160)}`, evidence: `ZAP scan, ${zap!.at.slice(0, 16)}` });
  }

  // A threat of denial of service whose piece, taken down, broke flows that use it: how far its fall reaches.
  const chaos = readChaos(ws);
  for (const r of chaosFindings(k, chaos)) {
    const broke = brokenBy(r);
    add({ type: 'chaos', subject: r.piece, detail: `${r.architecture}#${r.index}`, severity: r.status === 'mitigated' ? 'error' : 'warning', message: `with ${r.piece} down, ${broke.length} of ${r.tested.length} flows that use it fail: ${broke.map((x) => `${x.flow}${x.failedStep ? ` at «${x.failedStep}»` : ''}`).join(', ')} (run ${r.run} on ${r.env}); the threat: ${r.threat.slice(0, 160)}`, evidence: `chaos run ${r.run}, ${r.at.slice(0, 16)}` });
  }

  // An abuse case no threat's «Evidence» names: what it proves is not on the threat model.
  const ran = new Map(idx.map((r) => [`flow:${r.flow}`, r.status]));
  for (const a of abuseCases(k, ran).filter((x) => !x.threats.length))
    add({ type: 'abuse-unlinked', subject: a.id, severity: a.last === 'failed' ? 'error' : 'warning', message: `${a.id} is an abuse case that no threat's «Evidence» names${a.last === 'failed' ? ', and its last run failed: the attack may work' : ''}: add it to the «Evidence» of the threat it attempts in the Architecture's threat model` });

  // What the authorization tests sent and the app let in although the operation's «Auth» leaves that caller out.
  const authz = readAuthz(ws);
  for (const c of openCalls(authz))
    add({ type: 'authz-open', subject: c.service || c.contract, detail: `${c.op}:${c.who}`, severity: 'error', message: `${c.op} (${c.contract}) lets in ${c.who === 'anon' ? 'a caller with no session' : `${c.who}${c.role ? ` (role ${c.role})` : ''}`}, which its «Auth» leaves out: ${c.request} answered ${c.status} on ${authz!.env}`, evidence: `authorization tests, ${authz!.at.slice(0, 16)}` });

  // A test of the code that flips with its file unchanged: accepting it is its quarantine, as a flow's.
  for (const t of unstableTests(ws)) add({ type: 'test-unstable', subject: t.file, detail: t.name, severity: 'warning', message: `${t.file}: ${t.name} changed result ${t.flips} times in its last ${t.statuses.length} runs of the same code (${t.statuses.join(' ')})` });

  // What a story's pages broke of the workspace's budget: axe-core's rules past the impact allowed, vitals over their mark;
  // once per flow, from the play (its story or a variant) it is worst in.
  const budget = webBudget(ws);
  for (const [flow, plays] of Map.groupBy(traces, (t) => t.flow)) for (const { issue: i, play: t } of worstWebIssues(plays, budget)) {
    const subject = `flow:${flow}`;
    add({ type: i.kind === 'a11y' ? 'a11y-violation' : 'web-vital-over-budget', subject, detail: i.kind === 'a11y' ? i.rule : i.kind, severity: i.kind === 'a11y' && i.impact === 'critical' ? 'error' : 'warning', message: webIssueLine(subject, i), evidence: `run ${t.run}${t.variant ? ` · ${t.variant}` : ''}` });
  }

  // A flow that flips: at least 2 changes of result in its last 6 (infrastructure errors do not count).
  const byFlow = new Map<string, string[]>();
  for (const r of idx) if (r.status === 'passed' || r.status === 'failed') byFlow.set(r.flow, [...(byFlow.get(r.flow) ?? []), r.status]);
  for (const [flow, statuses] of byFlow) {
    const last = statuses.slice(-6);
    const flips = last.slice(1).filter((s, i) => s !== last[i]).length;
    if (flips >= 2) add({ type: 'flow-unstable', subject: `flow:${flow}`, severity: 'warning', message: `flow:${flow} changed result ${flips} times in its last ${last.length} runs (${last.join(' ')})` });
  }

  // A story whose newest run does not do what its approved behavior says (the run kept the drift beside its trace).
  for (const p of k.pieces.filter((x) => x.type === 'flow' && existsSync(join(ws.root, x.dir, 'behavior.yaml')))) {
    const slug = p.id.replace(/^flow:/, '');
    const last = idx.filter((r) => r.flow === slug && r.status !== 'error' && r.status !== 'cached').at(-1);
    const file = last && join(stateDir(ws), 'runs', last.run, 'flows', slug, 'behavior-diff.json');
    if (!file || !existsSync(file)) continue;
    const d = JSON.parse(readFileSync(file, 'utf8')) as { approvedRun: string; drifts: Array<{ step: string; kind: string; hop: string }> };
    if (!d.drifts.length) continue;
    const first = d.drifts[0];
    add({ type: 'behavior-drift', subject: p.id, severity: 'warning', evidence: last.run, message: `${p.id}: ${d.drifts.length} hop(s) differ from the behavior approved in run ${d.approvedRun}, in run ${last.run}; first, step «${first.step}»: ${first.kind} ${first.hop}` });
  }

  // A story whose newest run does not look like its approved screenshots, against the ones approved now.
  for (const p of k.pieces.filter((x) => x.type === 'flow')) {
    const d = lastVisual(ws, p.dir, p.id.replace(/^flow:/, '')), off = d?.steps.filter((s) => s.drift) ?? [];
    if (!d || !off.length) continue;
    add({ type: 'visual-drift', subject: p.id, severity: 'warning', evidence: d.run, message: `${p.id}: ${off.length} step(s) look different from the screenshots approved in run ${d.approvedRun}, in run ${d.run}; first, step «${off[0].step}»: ${off[0].size ? 'another screen size' : `${off[0].pct}% of its pixels`}` });
  }

  // A known deviation that stopped failing while the flow still says «hoy …» about it: the text is what is out of date.
  for (const p of k.pieces.filter((x) => x.type === 'flow')) {
    const slug = p.id.replace(/^flow:/, '');
    const fixed = new Set(idx.filter((r) => r.flow === slug).flatMap((r) => r.fixed ?? []));
    if (!fixed.size) continue;
    const rows = [...((p.fields.steps ?? []) as Row[]).map((r) => [String(r.step ?? ''), String(r.expected ?? ''), 'paso'] as const), ...((p.fields.cases ?? []) as Row[]).map((r) => [String(r.case ?? ''), String(r.expected ?? ''), 'caso'] as const)];
    const last = idx.filter((r) => r.flow === slug && (r.status === 'passed' || r.status === 'failed')).at(-1);
    const dir = last && join(stateDir(ws), 'runs', last.run, 'flows', slug);
    const failing = new Set<string>();
    for (const f of ['trace.json', 'variants.json']) {
      if (!dir || !existsSync(join(dir, f))) continue;
      const t = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { test?: string; status?: string; steps?: Array<{ title: string; status: string }> } | Array<{ test: string; status: string }>;
      for (const x of Array.isArray(t) ? t : [t]) { if (x.status === 'failed' && 'test' in x && x.test) failing.add(x.test); for (const st of ('steps' in x ? x.steps ?? [] : [])) if (st.status === 'failed') failing.add(st.title); }
    }
    for (const [name, expected, what] of rows) {
      if (!fixed.has(name) || failing.has(name) || !/\bhoy\b/i.test(expected)) continue;
      add({ type: 'deviation-fixed', subject: p.id, detail: name, severity: 'info', evidence: last?.run, message: `${p.id}: el ${what} «${name}» ya no falla, pero «Se espera» aún dice «hoy …»; actualiza el texto de «Lo que debe»` });
    }
  }

  // A scenario with no setup to play, or whose setup failed on an env (the runtime keeps that in .laru/envs/<env>/scenarios/).
  for (const p of k.pieces.filter((x) => x.type === 'scenario')) {
    const slug = p.id.replace(/^scn:/, '');
    // its data alone (`<slug>.<store>.sql`, as `laru scenario synth` writes it) is a setup too
    const data = () => { try { return readdirSync(join(ws.root, p.dir)).some((f) => f.startsWith(`${slug}.`) && f.endsWith('.sql')); } catch { return false; } };
    if (!p.meta?.extends && !existsSync(join(ws.root, p.dir, `${slug}.setup.ts`)) && !data()) add({ type: 'scenario-broken', subject: p.id, detail: 'setup', severity: 'warning', message: `${p.id} has no setup to play: ${p.dir}/${slug}.setup.ts` });
  }
  const envs = join(stateDir(ws), 'envs');
  for (const env of existsSync(envs) ? readdirSync(envs) : []) {
    const dir = join(envs, env, 'scenarios');
    for (const f of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'applied.json' && !n.endsWith('.storage.json')) : []) {
      let st: { slug?: string; broken?: string; provisionedAt?: string } = {};
      try { st = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { continue; }
      if (st.broken && st.slug && k.byId.has(`scn:${st.slug}`)) add({ type: 'scenario-broken', subject: `scn:${st.slug}`, detail: env, severity: 'error', message: `scn:${st.slug} failed its setup on ${env}: ${st.broken.split('\n')[0]}`, evidence: st.provisionedAt });
    }
  }

  // Where an env differs from what the repos (or a piece) say production runs: informative, accepted with a reason.
  for (const d of o.fidelityGaps ?? []) add({ type: 'fidelity-gap', subject: `env:${d.env}`, detail: `${d.kind}:${d.name}${d.aspect ? `:${d.aspect}` : ''}`, severity: 'info', evidence: d.source ?? undefined, message: `${d.env}: ${d.name} (${d.kind}) runs ${d.local}; production: ${d.prod} (${d.source})` });

  // A threat the model says is mitigated whose evidence fails: the abuse case passes the attack, the rule is broken, the
  // finding that proved it closed is open again. Read after every other finding, against them.
  const lastOf = new Map<string, string>();
  for (const r of idx) lastOf.set(`flow:${r.flow}`, r.status);
  for (const p of k.pieces.filter((x) => x.type === 'architecture'))
    ((p.fields.threats ?? []) as Row[]).forEach((r, i) => {
      if (r.status !== 'mitigated' || !r.evidence) return;
      const failing = threatProof(r, { flows: lastOf, conventions, findings: out, chaos }).filter((x) => x.state === 'failing');
      if (failing.length) add({ type: 'threat-evidence-failing', subject: p.id, detail: `threats[${i}]`, severity: 'error', message: `the threat on ${r.element} (${r.stride}) is marked mitigated but its evidence fails: ${failing.map((x) => `${x.ref} (${x.why})`).join(', ')}` });
    });

  // An accepted decision about security that no convention with a rule keeps: it holds only while people remember it.
  for (const d of securityDecisions(k).filter((x) => x.status === 'accepted' && !x.checked))
    add({ type: 'security-adr-unchecked', subject: d.id, severity: 'warning', message: `${d.title} decides something about security${d.conventions.length ? `, and ${d.conventions.join(', ')} name it` : ''}, but no convention with a check keeps it: write one (its «check»: forbid:, require: or semgrep:) so the code cannot drift from it` });

  // Acceptances: a valid one silences its finding until it expires.
  const accepted = loadAccepted(ws);
  const today = o.today ?? new Date().toISOString().slice(0, 10);
  for (const f of out) { const a = accepted[f.key]; if (a && (!a.until || a.until >= today)) f.accepted = a; }
  const seen = new Set<string>();
  return out.filter((f) => (seen.has(f.key) ? false : (seen.add(f.key), true)));
}
