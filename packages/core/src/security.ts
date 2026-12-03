/**
 * The application's security in one read, for the agent (MCP `security_context`), the CLI (`laru security`) and the web:
 * its attack surface (what each service exposes, what of it takes calls with no auth in its code, which external
 * systems it calls), what it brings from others (its libraries' known vulnerabilities), what its code and its running
 * app showed (secrets written in the code, what the runs saw), and its design (the threat model, what the map suggests
 * it consider). Each part says what is missing to know it, and the command that fills it in.
 */
import type { Graph } from './graph.ts';
import { acceptedRisks, lastTraces, loadAccepted, runIndex, type Acceptance, type AcceptedRisk, type Finding } from './findings.ts';
import { abuseCases, authzMatrix, classifyColumns, openEndpoints, proofOf, securityDecisions, threatProof, threatsToConsider, trustZones, zoneCrossings, type AbuseCase, type AuthzOp, type ClassifiedColumn, type Crossing, type Proof, type ProofData, type SecurityDecision, type Stride, type ZoneOf } from './knowledge/security.ts';
import type { Row } from './knowledge/piece.ts';
import type { Knowledge } from './knowledge/store.ts';
import { SEVERITIES, type Audit } from './vulns.ts';
import { readDdl, type DdlTable } from './knowledge/ddl.ts';
import { evaluateConventions } from './knowledge/coverage.ts';
import { canaries, excessExposure, type Canaries, type Overexposed } from './canary.ts';
import { hashLines, readHashes, type HashRun } from './hashes.ts';
import { iacLines, readIac, type IacRun } from './iac.ts';
import { libraryReach, reachLines, type LibReach } from './libreach.ts';
import { readSupply, supplyLines, type SupplyRun } from './supply.ts';
import { redTeamLines, redTeams, type RedTeam } from './redteam.ts';
import { replayLines, replaysOf, type Replay } from './replays.ts';
import { codeImports } from './quality.ts';
import { asvsLines, asvsOf, type AsvsResult } from './asvs.ts';
import { featureLines, securityFeatures, type SecurityFeature } from './secfeatures.ts';
import { openCalls, readAuthz, type AuthzRun } from './authztests.ts';
import { injectionHits, readInjection, taintedParams, type InjectRun, type Tainted } from './injecttests.ts';
import { readSessions, type SessionRun } from './sessiontests.ts';
import { readFuzz, type FuzzRun } from './fuzztests.ts';
import { readZap, type ZapRun } from './zaptests.ts';
import { brokenBy, chaosOf, readChaos, type ChaosResult } from './chaostests.ts';
import { WorkspaceError, type Workspace } from './workspace.ts';

/** The findings that are about security: a secret in the code, what passive DAST saw, and the security module's own. */
export const isSecurityFinding = (f: { type: string }) => f.type === 'secret-in-code' || f.type.startsWith('dast-') || f.type.startsWith('zone-') || f.type === 'threat-evidence-failing' || f.type === 'security-adr-unchecked' || f.type === 'canary-leak' || f.type === 'authz-open' || f.type === 'abuse-unlinked' || f.type === 'injection' || f.type === 'session-weak' || f.type === 'fuzz' || f.type === 'zap' || f.type === 'chaos' || f.type === 'excess-data-exposure' || f.type === 'secret-stored-plain' || f.type === 'iac-misconfig' || f.type === 'supply-chain';

export interface SecurityContext {
  /** what each service exposes and calls */
  surface: Array<{ service: string; name: string; endpoints: number; open: string[]; externals: string[] }>;
  /** its libraries, service by service: how many were checked and are vulnerable, the gravest first */
  libraries: Array<{ service: string; checked: number; vulnerable: number; grave: number; fixable: number; top: Array<{ name: string; version: string; severity: string; direct: boolean; fixed?: string }> }>;
  /** what its code and its running app showed */
  findings: Array<Pick<Finding, 'type' | 'subject' | 'severity' | 'message'>>;
  /** where each element sits, declared or proposed, and the calls between zones */
  zones: { elements: ZoneOf[]; crossings: Crossing[] };
  /** the personal, financial and secret columns, declared or proposed by name, each table with who reads and writes it */
  data: { columns: ClassifiedColumn[]; tables: Record<string, { reads: string[]; writes: string[] }>; canaries: Canaries;
    /** personal, financial or secret fields the API sends the page and no screen shows nor page sends back */
    exposure: Overexposed[];
    /** the newest check of what the stores keep in the secret columns */
    hashes?: HashRun };
  /** who may call each contract operation, as the contracts say it, against what the code asks */
  /** `tested`: the newest authorization tests against an env, what each caller got */
  authz: { roles: string[]; ops: AuthzOp[]; undeclared: number; mismatched: number; tested?: AuthzRun };
  /** the threat model, and what the map suggests it consider */
  threats: { open: Array<{ element: string; stride: Stride; threat: string; mitigation?: string }>; mitigated: number; accepted: number; suggested: Array<{ element: string; stride: Stride; text: string }>;
    /** every row with how its evidence stands */
    rows: Array<{ architecture: string; index: number; element: string; stride: Stride; threat: string; mitigation?: string; status: string; proof: Proof[]; proven: 'proven' | 'failing' | 'unproven';
      /** a denial of service: its piece taken down while the flows that use it played, the newest time */
      chaos?: ChaosResult }> };
  /** the decisions about security, and whether a convention with a rule keeps each */
  decisions: SecurityDecision[];
  /** the parameters the traces show reaching a query, an outgoing URL or the answer (`reach`), and the newest injection tests (`tested`) */
  injection: { reach: Array<Pick<Tainted, 'op' | 'service' | 'field' | 'sinks'>>; tested?: InjectRun };
  /** the newest session and token tests, when there are */
  sessions?: SessionRun;
  /** the newest fuzzing of the operations, when there is */
  fuzz?: FuzzRun;
  /** the newest active scan with ZAP, when there is */
  zap?: ZapRun;
  /** the newest check of the infrastructure's configuration (Dockerfiles, compose, Kubernetes, Helm, Terraform) */
  infra?: IacRun;
  /** every vulnerable library by its reach: imported by its service's code, its service run in the flows */
  libReach: LibReach[];
  /** the newest supply chain check: licences against the policy, lockfiles' integrity, names close to well-known ones */
  supply?: SupplyRun;
  /** the red-team rounds, the newest first: what each attack that worked did, and its abuse case */
  redTeams?: RedTeam[];
  /** the abuse cases (flows of kind abuse), and the threats no abuse case attempts yet: open ones, or mitigated with no flow as evidence */
  abuse: { cases: AbuseCase[]; uncovered: Array<{ architecture: string; index: number; element: string; stride: Stride; threat: string; status: string }> };
  /** every vulnerability found that an abuse case can replay, with its case and how that case's last run went */
  replays: Replay[];
  audit: { at: string } | null;
  /** the OWASP ASVS level, as far as the requirements Laru checks and those declared by hand say */
  asvs?: AsvsResult;
  /** the security findings accepted on purpose: why, who answers for each, until when, and how each stands */
  accepted: AcceptedRisk[];
  /** what Laru does about security, and how the application stands on each */
  features: SecurityFeature[];
  /** how many flows have a trace of their newest run: the passive checks (headers, cookies, URLs) read them */
  traced?: number;
  /** what is missing to know the rest, each with the command that fills it in */
  missing: string[];
}

const GRAVE = new Set(['MALICIOUS', 'CRITICAL', 'HIGH']);
const rank = (s: string) => (SEVERITIES.indexOf(s) + 1 || SEVERITIES.length + 1);

/**
 * The application's security, or one service's (`svc:x`): its surface, its libraries, its findings and its threats.
 * `findings` are the workspace's own (computeFindings), accepted ones left out.
 */
export function securityContext(k: Pick<Knowledge, 'pieces'>, g: Graph | null, audit: Audit | null, findings: Finding[], service?: string, o: { ddl?: Map<string, DdlTable>; proof?: Omit<ProofData, 'findings'>; canaries?: Canaries; exposure?: Overexposed[]; hashes?: HashRun; authz?: AuthzRun; reach?: Tainted[]; injection?: InjectRun; sessions?: SessionRun; fuzz?: FuzzRun; zap?: ZapRun; infra?: IacRun; supply?: SupplyRun; redTeams?: RedTeam[]; imports?: Map<string, Array<[string, number]>>; traces?: Array<{ flow: string; participants?: Array<{ node?: string }> }>; accepted?: Record<string, Acceptance> } = {}): SecurityContext {
  const mine = (id: string) => !service || id === service || id.startsWith(`${service} `) || id.endsWith(` ${service}`);
  const surface: SecurityContext['surface'] = [];
  for (const svc of g?.ofType('service') ?? []) {
    if (!mine(svc.id)) continue;
    const endpoints = g!.outOf(svc.id).filter((f) => f.p === 'exposes').length;
    const externals = [...new Set(g!.map.facts.filter((f) => (f.p === 'calls' || f.p === 'uses') && (f.s === svc.id || g!.nodes.get(f.s)?.service === svc.id))
      .map((f) => g!.nodes.get(f.o)).filter((n) => n?.type === 'external' && n.kind !== 'infra').map((n) => n!.name))];
    surface.push({ service: svc.id, name: svc.name, endpoints, open: openEndpoints(g!, svc.id), externals });
  }
  const libraries: SecurityContext['libraries'] = Object.entries(audit?.services ?? {}).filter(([id]) => mine(id)).map(([id, a]) => {
    const graded = a.packages.map((p) => {
      const v = [...p.vulns].sort((x, y) => rank(x.severity) - rank(y.severity))[0];
      return { name: p.name, version: p.version, severity: v?.severity ?? 'UNKNOWN', direct: p.direct, ...(p.vulns.find((x) => x.fixed)?.fixed ? { fixed: p.vulns.find((x) => x.fixed)!.fixed } : {}) };
    }).sort((x, y) => rank(x.severity) - rank(y.severity) || Number(y.direct) - Number(x.direct));
    return { service: id, checked: a.checked, vulnerable: a.packages.length, grave: graded.filter((p) => GRAVE.has(p.severity)).length, fixable: graded.filter((p) => p.fixed).length, top: graded.slice(0, 5) };
  });
  const rows = k.pieces.filter((p) => p.type === 'architecture').flatMap((p) => (p.fields.threats ?? []) as Row[]).filter((r) => mine(String(r.element ?? '').trim()));
  const status = (r: Row) => r.status || 'open';
  const zones = trustZones(k, g);
  const matrix = authzMatrix(k, g), ops = matrix.ops.filter((o) => !service || o.service === service);
  const missing: string[] = [];
  if (!audit) missing.push('No library audit yet: `laru deps audit` (or «Revisar las librerías» on a service) checks them against OSV, on this machine.');
  if (!k.pieces.some((p) => p.type === 'architecture' && ((p.fields.threats ?? []) as Row[]).length)) missing.push('No threat model yet: write the «threats» table of the Architecture piece (knowledge_write, type architecture); `suggested` below is where to start.');
  if (!g) missing.push('No map yet: `laru map` reads the code (map_refresh).');
  const threatRows = k.pieces.filter((p) => p.type === 'architecture').flatMap((p) => ((p.fields.threats ?? []) as Row[]).map((r, index) => ({ p, r, index }))).filter(({ r }) => mine(String(r.element ?? '').trim())).map(({ p, r, index }) => {
    const proof = threatProof(r, { flows: o.proof?.flows ?? new Map(), conventions: o.proof?.conventions ?? new Map(), findings, chaos: o.proof?.chaos });
    const chaos = r.stride === 'denial-of-service' ? chaosOf(o.proof?.chaos, p.id, index, String(r.element ?? '')) : undefined;
    return { architecture: p.id, index, element: String(r.element), stride: r.stride as Stride, threat: String(r.threat), ...(r.mitigation ? { mitigation: String(r.mitigation) } : {}), status: status(r), proof, proven: proofOf(proof), ...(chaos ? { chaos } : {}) };
  });
  const c: Omit<SecurityContext, 'asvs' | 'features' | 'replays'> = {
    surface,
    libraries,
    data: { ...dataOf(o.ddl, k, g, service), canaries: { followed: o.canaries?.followed ?? [], leaks: (o.canaries?.leaks ?? []).filter((l) => !service || l.subject === service) }, exposure: (o.exposure ?? []).filter((x) => !service || x.service === service), ...(o.hashes ? { hashes: o.hashes } : {}) },
    zones: { elements: zones.filter((z) => mine(z.element)), crossings: zoneCrossings(g, zones).filter((c) => mine(c.from) || mine(c.to)) },
    authz: { roles: matrix.roles, ops, undeclared: ops.filter((o) => !o.declared).length, mismatched: ops.filter((o) => o.mismatch).length, ...(o.authz ? { tested: { ...o.authz, calls: o.authz.calls.filter((c) => !service || c.service === service) } } : {}) },
    findings: findings.filter((f) => isSecurityFinding(f) && !f.accepted && (!service || f.subject === service || f.subject.startsWith(service.replace(/^svc:/, '')))).map(({ type, subject, severity, message }) => ({ type, subject, severity, message })),
    threats: {
      open: rows.filter((r) => status(r) === 'open').map((r) => ({ element: String(r.element), stride: r.stride as Stride, threat: String(r.threat), ...(r.mitigation ? { mitigation: String(r.mitigation) } : {}) })),
      mitigated: rows.filter((r) => status(r) === 'mitigated').length,
      accepted: rows.filter((r) => status(r) === 'accepted').length,
      suggested: threatsToConsider(k, g).filter((h) => !h.modeled && mine(h.element)).map(({ element, stride, text }) => ({ element, stride, text })),
      rows: threatRows,
    },
    decisions: securityDecisions(k),
    injection: { reach: (o.reach ?? []).filter((t) => !service || t.service === service).map(({ op, service: svc, field, sinks }) => ({ op, service: svc, field, sinks })), ...(o.injection ? { tested: { ...o.injection, tries: o.injection.tries.filter((t) => !service || t.service === service) } } : {}) },
    ...(o.sessions ? { sessions: o.sessions } : {}),
    ...(o.fuzz ? { fuzz: { ...o.fuzz, hits: o.fuzz.hits.filter((h) => !service || h.service === service) } } : {}),
    ...(o.infra ? { infra: o.infra } : {}),
    ...(o.redTeams?.length ? { redTeams: o.redTeams.slice(0, 5) } : {}),
    ...(o.supply ? { supply: { ...o.supply, issues: o.supply.issues.filter((i) => !service || i.service === service) } } : {}),
    libReach: libraryReach(audit, g, o.imports ?? new Map(), o.traces ?? []).filter((l) => !service || l.service === service),
    ...(o.zap ? { zap: { ...o.zap, alerts: o.zap.alerts.filter((a) => !service || a.at.some((x) => x.service === service)) } } : {}),
    abuse: { cases: abuseCases(k, o.proof?.flows ?? new Map()), uncovered: threatRows.filter((r) => r.status !== 'accepted' && !r.proof.some((p) => p.ref.startsWith('flow:'))).map(({ architecture, index, element, stride, threat, status }) => ({ architecture, index, element, stride, threat, status })) },
    audit: audit ? { at: audit.at } : null,
    traced: o.traces?.length ?? 0,
    accepted: acceptedRisks(o.accepted ?? {}, findings).filter((r) => isSecurityFinding(r) && (!service || r.key.includes(service.replace(/^svc:/, '')))),
    missing,
  };
  const r = { ...c, replays: replaysOf(c) }, judged = { ...r, asvs: asvsOf(k, r) };
  return { ...judged, features: securityFeatures(judged) };
}

/** The classified columns (of one service's tables, when one is asked), and who reads and writes each table that holds one. */
function dataOf(ddl: Map<string, DdlTable> | undefined, k: Pick<Knowledge, 'pieces'>, g: Graph | null, service?: string): Omit<SecurityContext['data'], 'canaries' | 'exposure' | 'hashes'> {
  const all = ddl ? classifyColumns(ddl, k) : [];
  const tables: SecurityContext['data']['tables'] = {};
  for (const t of new Set(all.map((c) => c.table))) {
    const facts = g?.inOf(`tbl:${t}`) ?? [], who = (p: string) => [...new Set(facts.filter((f) => f.p === p).map((f) => (g!.nodes.get(f.s)?.type === 'endpoint' ? g!.nodes.get(f.s)?.service : f.s)).filter((s): s is string => Boolean(s)))];
    tables[t] = { reads: who('reads'), writes: who('writes') };
  }
  const mine = (t: string) => !service || tables[t].reads.includes(service) || tables[t].writes.includes(service);
  return { columns: all.filter((c) => mine(c.table)), tables: Object.fromEntries(Object.entries(tables).filter(([t]) => mine(t))) };
}

/** What the context reads of the workspace besides the knowledge and the map: the DDL's columns, each flow's last result and trace, each convention's evaluation. */
export async function securityInputs(ws: Workspace, k: Knowledge): Promise<{ ddl: Map<string, DdlTable>; proof: Omit<ProofData, 'findings'>; canaries: Canaries; exposure: Overexposed[]; hashes?: HashRun; authz?: AuthzRun; reach: Tainted[]; injection?: InjectRun; sessions?: SessionRun; fuzz?: FuzzRun; zap?: ZapRun; infra?: IacRun; supply?: SupplyRun; redTeams: RedTeam[]; imports: Map<string, Array<[string, number]>>; traces: Array<{ flow: string; participants?: Array<{ node?: string }> }>; accepted: Record<string, Acceptance> }> {
  const flows = new Map<string, string>(), idx = runIndex(ws), traces = lastTraces(ws, idx);
  for (const r of idx) flows.set(`flow:${r.flow}`, r.status);
  return { ddl: readDdl(ws), proof: { flows, conventions: await evaluateConventions(ws, k), chaos: readChaos(ws) }, canaries: canaries(traces), exposure: excessExposure(traces), hashes: readHashes(ws), authz: readAuthz(ws), reach: taintedParams(traces), injection: readInjection(ws), sessions: readSessions(ws), fuzz: readFuzz(ws), zap: readZap(ws), infra: readIac(ws), supply: readSupply(ws), redTeams: redTeams(ws), imports: codeImports(ws), traces, accepted: loadAccepted(ws) };
}

const OUTCOME = { held: 'held: every flow passed without it', broke: 'broke', skipped: 'not taken down' };
/** Each threat of denial of service with what its piece's fall did to the flows that use it. */
export function chaosLines(results: ChaosResult[] | undefined): string[] {
  if (!results?.length) return ['## Chaos: not run yet: laru security chaos <env> (a flow\'s env) takes down what each threat of denial of service fears and plays the flows that use it'];
  const out = [`## Chaos: ${results.length} threats of denial of service, ${results.filter((r) => r.outcome === 'broke').length} whose fall breaks flows`];
  for (const r of results) {
    const broke = brokenBy(r);
    out.push(`- ${r.piece} down (${r.element}): ${r.outcome === 'broke' ? `${broke.length} of ${r.tested.length} flows fail: ${broke.map((x) => `${x.flow}${x.failedStep ? ` at «${x.failedStep}»` : ''}`).join(', ')}` : r.outcome === 'held' ? `${OUTCOME.held} (${r.tested.map((x) => x.flow).join(', ')})` : `${OUTCOME.skipped}: ${r.skipped}`}${r.run ? `; run ${r.run} on ${r.env}` : ''}`);
    if (r.left.length) out.push(`  not played: ${r.left.map((x) => `${x.flow} (${x.why})`).join(', ')}`);
  }
  return out;
}

/** What the newest authorization tests got, a line each for who could not sign in and what let in who it should not. */
export function authzLines(t: AuthzRun | undefined): string[] {
  if (!t) return ['- not tested against a running app yet: laru security authz <env> (a flow\'s env, laru flow env <flow>)'];
  const open = openCalls(t), unclear = t.calls.filter((c) => c.got === 'unclear').length;
  const free = [...new Set(t.calls.filter((c) => c.who === 'anon' && c.got === 'allowed' && c.expected === undefined).map((c) => c.op))];
  return [
    `- tested on ${t.env} ${t.at.slice(0, 16)}: ${t.calls.length} calls as ${['nobody', ...t.identities.filter((i) => i.signedIn).map((i) => `${i.name}${i.role ? ` (${i.role})` : ''}`)].join(', ')}; ${open.length} let in who their «Auth» leaves out, ${unclear} unclear${t.untried.length ? `, ${t.untried.length} operations not sent (no example and no flow sends them)` : ''}`,
    ...t.identities.filter((x) => !x.signedIn).map((i) => `  - ${i.name} could not sign in: ${i.why}`),
    ...open.map((c) => `  - ${c.op} lets in ${c.who === 'anon' ? 'nobody signed in' : c.who}: ${c.request} → ${c.status}`),
    ...(free.length ? [`  - with no «Auth» declared, a caller with no session gets in: ${free.slice(0, 15).join(', ')}${free.length > 15 ? ', …' : ''}. Declare who may call each in its contract`] : []),
  ];
}

/** Where the traces show parameters going and what the newest injection tests got. */
export function injectionLines(i: SecurityContext['injection']): string[] {
  const n = (k: string) => i.reach.filter((t) => t.sinks.some((s) => s.kind === k)).length, t = i.tested, hits = injectionHits(t);
  const out = [`## Injection, guided by the traces: ${n('sql')} parameters reach a query, ${n('url')} an outgoing URL, ${n('reflected')} come back in the answer`];
  for (const r of i.reach.slice(0, 12)) out.push(`- ${r.op} · ${r.field} → ${r.sinks.map((s) => (s.kind === 'reflected' ? 'the answer' : `${s.kind} ${s.at}`)).join(', ')}`);
  if (i.reach.length > 12) out.push(`- and ${i.reach.length - 12} more`);
  if (!t) out.push(i.reach.length ? '- not tested yet: laru security inject <env> (a flow\'s env, laru flow env <flow>) tries each with the payloads of where it goes' : '- the last runs show no parameter reaching a query, an outgoing URL or the answer');
  else {
    out.push(`- tested on ${t.env} ${t.at.slice(0, 16)}: ${t.tries.length} tries, ${hits.length} the app took as code${t.skipped.length ? `, ${t.skipped.length} parameters not tried` : ''}`);
    for (const h of hits) out.push(`  - ${h.op}: ${h.field} (${h.kind}) with «${h.payload}»: ${h.evidence ?? ''}`);
  }
  return out;
}

/** What the newest session and token tests found, a line per check. */
export function sessionLines(r: SessionRun | undefined): string[] {
  if (!r) return ['## Sessions and tokens: not tested yet: laru security session <env> (a flow\'s env) tries forged, expired and signed-out tokens, and guessing passwords and codes'];
  const weak = r.results.filter((x) => x.result === 'weak');
  return [`## Sessions and tokens, tested on ${r.env} ${r.at.slice(0, 16)}${r.probe ? ` (probe: ${r.probe})` : ''}: ${weak.length} weak`, ...r.results.map((x) => `- ${x.result === 'weak' ? 'WEAK' : x.result} ${x.check}: ${x.detail}`)];
}

/** What the newest fuzzing found, a line per input that failed. */
export function fuzzLines(r: FuzzRun | undefined): string[] {
  if (!r) return ['## Invalid inputs (fuzzing): not tested yet: laru security fuzz <env> (a flow\'s env) sends each operation with one input changed at a time'];
  const WORD = { 'server-error': 'server error', internals: 'shows its insides', slips: 'takes it as good' };
  return [`## Invalid inputs (fuzzing), on ${r.env} ${r.at.slice(0, 16)}: ${r.ops} operations, ${r.sent} requests, ${r.hits.length} inputs the app does not hold${r.skipped.length ? `; ${r.skipped.length} operations not sent` : ''}`,
    ...r.hits.slice(0, 20).map((h) => `- ${h.op} · ${h.field}: ${h.what} → ${WORD[h.kind]} (${h.status}): ${h.evidence.slice(0, 120)}`), ...(r.hits.length > 20 ? [`- and ${r.hits.length - 20} more`] : [])];
}

/** What the newest ZAP scan raised, a line per alert, the gravest first. */
export function zapLines(r: ZapRun | undefined): string[] {
  if (!r) return ['## Active DAST (ZAP): not run yet: laru security zap <env> (a flow\'s env) attacks every operation\'s inputs with OWASP ZAP'];
  if (r.error) return [`## Active DAST (ZAP), on ${r.env} ${r.at.slice(0, 16)}: ${r.error}`];
  const where = (a: ZapRun['alerts'][number]) => a.at.slice(0, 2).map((x) => `${x.op ?? `${x.method} ${x.path}`}${x.param ? ` · ${x.param}` : ''}`).join(', ');
  return [`## Active DAST (ZAP), on ${r.env} ${r.at.slice(0, 16)}${r.as ? ` as ${r.as}` : ', with no session'}: ${r.ops} operations, ${r.alerts.length} alerts${r.skipped.length ? `; ${r.skipped.length} operations not sent` : ''}`,
    ...r.alerts.slice(0, 20).map((a) => `- ${a.risk} ${a.name}${a.cwe ? ` (CWE-${a.cwe})` : ''}, ${a.count}×: ${where(a)}`), ...(r.alerts.length > 20 ? [`- and ${r.alerts.length - 20} more`] : [])];
}

/** The context as the agent and the CLI read it: a few lines per part, the gravest first. */
function securityLines(c: SecurityContext): string[] {
  const out: string[] = [];
  out.push('## Attack surface');
  for (const s of c.surface) out.push(`- ${s.name}: ${s.endpoints} endpoints${s.open.length ? `, ${s.open.length} with no auth in their code (${s.open.slice(0, 8).join(', ')}${s.open.length > 8 ? ', …' : ''})` : ''}${s.externals.length ? `; calls ${s.externals.join(', ')}` : ''}`);
  if (!c.surface.length) out.push('- (no service on the map)');
  out.push('', `## Libraries (others' code: fixed by upgrading)${c.audit ? `, audited ${c.audit.at.slice(0, 10)}` : ''}`);
  for (const l of c.libraries) {
    out.push(`- ${l.service}: ${l.vulnerable} of ${l.checked} vulnerable, ${l.grave} grave, ${l.fixable} with a fix`);
    for (const p of l.top) out.push(`  - ${p.severity} ${p.name} ${p.version}${p.direct ? '' : ' (transitive)'}${p.fixed ? `, fixed in ${p.fixed}` : ', no fix published'}`);
  }
  if (c.zones.elements.length) {
    out.push('', '## Trust zones (internet < perimeter < internal < data)');
    for (const zone of ['internet', 'perimeter', 'internal', 'data'] as const) {
      const here = c.zones.elements.filter((z) => z.zone === zone);
      if (here.length) out.push(`- ${zone}: ${here.map((z) => `${z.name}${z.declared ? '' : ' (proposed)'}${z.ports.length ? ` [publishes ${z.ports.join(', ')} on the host]` : ''}`).join(', ')}`);
    }
    const skips = c.zones.crossings.filter((x) => x.way === 'skips'), outs = c.zones.crossings.filter((x) => x.way === 'out');
    if (skips.length) out.push(`- skipping a zone: ${skips.map((x) => `${x.from} -> ${x.to}`).join(', ')}`);
    if (outs.length) out.push(`- out to a less trusted zone (what leaves, over TLS?): ${outs.map((x) => `${x.from} -> ${x.to}`).join(', ')}`);
    if (c.zones.elements.some((z) => !z.declared)) out.push('- write the Architecture\'s «zones» table to confirm or correct the proposed ones');
  }
  if (c.data.columns.length) {
    out.push('', '## Sensitive data (columns by class; proposed ones by their name)');
    for (const cls of ['secret', 'financial', 'personal'] as const) {
      const here = c.data.columns.filter((x) => x.class === cls);
      if (here.length) out.push(`- ${cls}: ${here.map((x) => `${x.table}.${x.column}${x.declared ? '' : ' (proposed)'}`).join(', ')}`);
    }
    for (const [t, w] of Object.entries(c.data.tables)) if (w.reads.length || w.writes.length) out.push(`  - ${t}: read by ${w.reads.join(', ') || 'nobody seen'}, written by ${w.writes.join(', ') || 'nobody seen'}`);
    if (c.data.columns.some((x) => !x.declared)) out.push('- write the Data model\'s «classes» table to confirm or correct the proposed ones');
  }
  const cn = c.data.canaries;
  if (cn.followed.length) {
    out.push('', `## Canaries: ${new Set(cn.followed.map((f) => f.field)).size} sensitive fields the flows send (${[...new Set(cn.followed.map((f) => f.field))].join(', ')}), followed through ${new Set(cn.followed.map((f) => f.flow)).size} flows' traces; ${cn.leaks.length} turn up where they must not`);
    for (const l of cn.leaks) out.push(`- ${l.field} (${l.class}) from flow:${l.flow}: in ${l.where} of ${l.subject} (${l.at})`);
    if (!cn.leaks.length) out.push('- none in a log, a URL, a call to an external system; no secret in a response or a query as it was typed');
  }
  const ex = c.data.exposure;
  if (ex.length) {
    out.push('', `## Excess data exposure: ${ex.length} personal, financial or secret fields the API sends the page, that no flow saw on screen nor its page kept or sent back (leave them out of the answer, or play a flow whose screen shows them)`);
    for (const x of ex.slice(0, 20)) out.push(`- ${x.service} ${x.op}: ${x.field} (${x.class}), ${x.n}× in ${x.flows.map((f) => `flow:${f}`).join(', ')}`);
    if (ex.length > 20) out.push(`- and ${ex.length - 20} more`);
  }
  out.push('', ...hashLines(c.data.hashes));
  const a = c.authz;
  out.push('', `## Authorization: ${a.ops.length} contract operations, ${a.undeclared} with no «Auth» declared, ${a.mismatched} whose code asks otherwise${a.roles.length ? `; roles: ${a.roles.join(', ')}` : ''}`);
  for (const o of a.ops.filter((x) => x.mismatch)) out.push(`- ${o.op} (${o.contract}): declared ${o.declared!.need === 'roles' ? `roles: ${o.declared!.roles?.join(', ')}` : o.declared!.need}, the code asks ${o.code!.need === 'roles' ? `roles: ${o.code!.roles?.join(', ')}` : o.code!.need} (${o.code!.via})`);
  if (a.undeclared) out.push(`- with no «Auth»: ${a.ops.filter((x) => !x.declared).slice(0, 12).map((x) => x.op).join(', ')}${a.undeclared > 12 ? ', …' : ''}. Write each operation's «Auth» (none, required, or roles: a, b) in its contract.`);
  out.push(...authzLines(a.tested));
  out.push('', ...injectionLines(c.injection));
  out.push('', ...sessionLines(c.sessions));
  out.push('', ...fuzzLines(c.fuzz));
  out.push('', ...zapLines(c.zap));
  out.push('', ...iacLines(c.infra));
  out.push('', ...reachLines(c.libReach));
  out.push('', ...supplyLines(c.supply));
  out.push('', '## The application (your code and its running app: fixed by changing the code)');
  for (const f of c.findings) out.push(`- [${f.severity}] ${f.type} ${f.subject}: ${f.message}`);
  if (!c.findings.length) out.push('- no secret written in the code, nothing the runs saw');
  out.push('', `## Threats (the design): ${c.threats.open.length} open, ${c.threats.mitigated} mitigated, ${c.threats.accepted} accepted`);
  for (const t of c.threats.open) out.push(`- ${t.stride} on ${t.element}: ${t.threat}${t.mitigation ? ` (mitigation written: ${t.mitigation})` : ' (no mitigation)'}`);
  const mit = c.threats.rows.filter((r) => r.status === 'mitigated');
  if (mit.length) out.push(`- mitigated: ${mit.filter((r) => r.proven === 'proven').length} proven by their evidence, ${mit.filter((r) => r.proven === 'failing').length} whose evidence fails, ${mit.filter((r) => r.proven === 'unproven').length} with none (write «evidence»: flow:x, conv:x, a finding type, or chaos for a denial of service)`);
  const ab = c.abuse, refused = (a: AbuseCase) => (a.last === 'passed' ? 'the app refuses it' : a.last === 'failed' ? 'NOT refused in its last run: the attack may work' : 'not run yet');
  if (ab.cases.length || ab.uncovered.length) {
    out.push('', `## Abuse cases (flows of kind abuse: the attack played, passing when the app refuses it): ${ab.cases.length}, ${ab.cases.filter((a) => a.last === 'failed').length} not refused, ${ab.cases.filter((a) => !a.threats.length).length} no threat names`);
    for (const a of ab.cases) out.push(`- ${a.id}: ${refused(a)}; ${a.threats.length ? `evidence of ${a.threats.map((t) => `${t.stride} on ${t.element}`).join(', ')}` : 'no threat\'s «Evidence» names it'}`);
    if (ab.uncovered.length) {
      out.push(`- ${ab.uncovered.length} threats no abuse case attempts yet (open, or mitigated with no flow as evidence). For each, security_replay threat:<architecture>#<row> drafts its case in «Seguridad» (docs/security/) and adds it to the threat's «Evidence»; fill in its spec so it attempts the attack and asserts the app refuses it:`);
      for (const t of ab.uncovered.slice(0, 10)) out.push(`  - ${t.stride} on ${t.element} (${t.status}): ${t.threat.length > 140 ? `${t.threat.slice(0, 140)}…` : t.threat}`);
      if (ab.uncovered.length > 10) out.push(`  - and ${ab.uncovered.length - 10} more`);
    }
  }
  // the threats of denial of service: what taking their piece down did to the flows that use it
  const dos = c.threats.rows.filter((r) => r.stride === 'denial-of-service');
  if (dos.length) {
    out.push('', ...chaosLines(dos.flatMap((r) => (r.chaos ? [r.chaos] : []))));
    const not = dos.filter((r) => !r.chaos);
    if (not.length && not.length < dos.length) out.push(`- not taken down yet: ${not.map((r) => r.element).join(', ')}`);
  }
  // the red-team rounds: what each attack that worked did, and the abuse case it became
  for (const r of c.redTeams ?? []) out.push('', ...redTeamLines(r));
  if (c.replays.length) out.push('', ...replayLines(c.replays));
  if (c.decisions.length) {
    out.push('', `## Security decisions: ${c.decisions.length}, ${c.decisions.filter((d) => !d.checked).length} no convention with a check keeps`);
    for (const d of c.decisions) out.push(`- ${d.id} (${d.status}): ${d.checked ? `kept by ${d.conventions.join(', ')}` : d.conventions.length ? `named by ${d.conventions.join(', ')}, none with a check` : 'no convention names it'}`);
  }
  if (c.threats.suggested.length) {
    out.push('', '## Suggested by the map, not modeled');
    for (const t of c.threats.suggested) out.push(`- ${t.stride} on ${t.element}: ${t.text}`);
  }
  if (c.accepted.length) {
    const n = (st: string) => c.accepted.filter((r) => r.state === st).length;
    out.push('', `## Accepted risks: ${c.accepted.length} findings accepted on purpose, ${n('expired')} expired (open again), ${n('incomplete')} with no owner or date, ${n('gone')} no longer seen (the acceptance can go)`);
    for (const r of c.accepted) out.push(`- ${r.key} [${r.state}]: ${r.reason}; owner ${r.owner ?? 'none'}, until ${r.until ?? 'no date'}${r.days !== undefined && r.state === 'active' ? ` (${r.days} days left)` : ''}${r.by ? `, accepted by ${r.by}` : ''}`);
    if (n('expired') || n('incomplete')) out.push('- fix it, or accept it again with its owner and a date: laru findings accept <key> --reason "…" --owner "<team>" --until YYYY-MM-DD');
  }
  if (c.asvs) out.push('', ...asvsLines(c.asvs));
  out.push('', ...featureLines(c.features));
  if (c.missing.length) out.push('', '## Missing', ...c.missing.map((m) => `- ${m}`));
  return out;
}

/** Each section's part, by its heading: what `part` asks for. */
const PARTS: Array<[string, RegExp]> = [
  ['surface', /^## Attack surface/], ['libraries', /^## Libraries/], ['reach', /^## Vulnerable libraries by reach/], ['supply', /^## Supply chain/],
  ['zones', /^## Trust zones/], ['data', /^## (?:Sensitive data|Canaries|Excess data exposure|Stored secrets)/], ['authz', /^## Authorization/],
  ['injection', /^## Injection/], ['sessions', /^## Sessions/], ['fuzz', /^## Invalid inputs/], ['zap', /^## Active DAST/], ['infra', /^## Infrastructure/],
  ['findings', /^## The application/], ['threats', /^## (?:Threats|Abuse cases|Chaos|Red-team round|Security decisions|Suggested by the map)/], ['accepted', /^## Accepted risks/], ['asvs', /^## OWASP ASVS/], ['features', /^## Security features/], ['missing', /^## Missing/],
];
export const SECURITY_PARTS = PARTS.map(([p]) => p);
const SEV_RANK = { error: 0, warning: 1, info: 2 } as const;

/** What to look at first: the open findings by severity and the gravest of them, and each test and check, when it last ran or how to run it. */
export function securitySummary(c: SecurityContext): string[] {
  const n = (s: keyof typeof SEV_RANK) => c.findings.filter((f) => f.severity === s).length;
  const out = ['## Summary', `- open findings: ${n('error')} errors, ${n('warning')} warnings, ${n('info')} notes${c.findings.length ? '; the gravest:' : ''}`];
  for (const f of [...c.findings].sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity]).slice(0, 8)) {
    // a message that opens with its subject says it once
    const m = f.message.startsWith(f.subject) ? f.message.slice(f.subject.length).replace(/^:?\s*/, '') : f.message;
    out.push(`  - [${f.severity}] ${f.type} ${f.subject}: ${m.length > 140 ? `${m.slice(0, 140)}…` : m}`);
  }
  const ran = (what: string, r: { at: string; env?: string } | undefined, how: string) => `${what} ${r ? `${r.at.slice(0, 16)}${r.env ? ` on ${r.env}` : ''}` : `not run (${how})`}`;
  const chaos = c.threats.rows.flatMap((r) => (r.chaos ? [r.chaos] : [])).sort((a, b) => b.at.localeCompare(a.at))[0];
  out.push(`- against the running app: ${[ran('authz', c.authz.tested, 'laru security authz f-…'), ran('injection', c.injection.tested, 'laru security inject f-…'), ran('sessions', c.sessions, 'laru security session f-…'), ran('fuzz', c.fuzz, 'laru security fuzz f-…'), ran('zap', c.zap, 'laru security zap f-…'), ran('chaos', chaos, 'laru security chaos f-…'), ran('hashes', c.data.hashes, 'laru security hashes <env>')].join('; ')}`);
  out.push(`- of the code and its build: ${[ran('libraries', c.audit ?? undefined, 'laru deps audit'), ran('infra', c.infra, 'laru security infra'), ran('supply', c.supply, 'laru security supply')].join('; ')}`);
  out.push(`- parts (one alone: part): ${SECURITY_PARTS.join(', ')}`);
  return out;
}

/** The context as text: the summary, then every part; or only the part asked for. */
export function securityText(c: SecurityContext, part?: string): string {
  if (part && !SECURITY_PARTS.includes(part)) throw new WorkspaceError(`a part is one of ${SECURITY_PARTS.join(', ')}`, 'part');
  const lines = securityLines(c);
  if (!part) return [...securitySummary(c), '', ...lines].join('\n');
  const out: string[] = [];
  let keep = false;
  for (const l of lines) {
    if (l.startsWith('## ')) keep = PARTS.find(([, re]) => re.test(l))?.[0] === part;
    if (keep) out.push(l);
  }
  return out.join('\n').trim() || `## ${part}: nothing to say yet`;
}
