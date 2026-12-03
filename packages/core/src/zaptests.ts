/**
 * Active DAST with OWASP ZAP (docs/seguridad-plan.md, 11). Each contract operation's request (its example, or what a
 * flow's browser sent it) is handed to ZAP, which sends it, reads the answers (passive rules) and then attacks every input
 * of those requests (active rules: injections, path traversal, command execution…), with a flow's session. Its scope is
 * the env's own services and nothing else. The plan is written here; the runtime runs ZAP in a pinned container on the
 * env's network and hands its report back. An alert of medium or high risk, with ZAP fairly sure of it, is a finding (`zap`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { requestOf, type AuthzRun, type AuthzTrace } from './authztests.ts';
import { pathRe } from './contracttests.ts';
import type { Graph } from './graph.ts';
import { authzMatrix } from './knowledge/security.ts';
import type { Knowledge } from './knowledge/store.ts';
import { stateDir, type Workspace } from './workspace.ts';

/** A request ZAP starts from: an operation's, at the address the env's service has on its own network. */
export interface ZapTarget { op: string; contract: string; service: string; base: string; method: string; target: string; body?: string; type?: string }
export type ZapRisk = 'High' | 'Medium' | 'Low' | 'Informational';
export interface ZapAlert {
  ref: string; name: string; risk: ZapRisk; confidence: string; cwe?: string; count: number; desc: string; solution: string;
  /** where ZAP saw it, the first few: the operation, the input and what it sent */
  /** `body`: the operation's body with the input set to the attack, to replay as an abuse case */
  at: Array<{ op?: string; service: string; method: string; path: string; param?: string; attack?: string; evidence?: string; body?: string; type?: string }>;
}
export interface ZapRun {
  env: string; at: string; image: string;
  /** whose session ZAP carried, if any signed in */
  as?: string;
  identities: AuthzRun['identities'];
  ops: number; skipped: Array<{ op: string; why: string }>; minutes: number;
  alerts: ZapAlert[];
  /** what kept ZAP from reporting */
  error?: string;
}

/** The query parameter that tells apart operations that share a path (GraphQL's): ZAP takes it as structure, not as an input. */
export const ZAP_MARK = 'laruOp';
const RISK: ZapRisk[] = ['Informational', 'Low', 'Medium', 'High'];
const cut = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n)}…` : s);
const text = (h = '') => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameOf = (op: string) => /^(?:query|mutation|subscription) (\w+)$/.exec(op)?.[1] ?? op.replace(/\W+/g, '-');

/** Each operation with a request and an address in the env, or why it has none; a path several share gets the mark. */
export function zapTargets(k: Pick<Knowledge, 'pieces'>, g: Graph | null, traces: AuthzTrace[], address: (pid: string) => string | undefined): { targets: ZapTarget[]; skipped: ZapRun['skipped'] } {
  const pidOf = (svc: string) => traces.flatMap((t) => t.participants ?? []).find((p) => p.node === svc)?.id ?? svc.replace(/^svc:/, '');
  const targets: ZapTarget[] = [], skipped: ZapRun['skipped'] = [];
  for (const op of authzMatrix(k, g).ops) {
    const pid = pidOf(op.service ?? ''), base = address(pid), req = base ? requestOf(op, pid, traces) : undefined;
    if (!base || !req) { skipped.push({ op: op.op, why: !base ? `${pid || 'its service'} is not an HTTP service of the env` : 'no example and no flow sends it' }); continue; }
    targets.push({ op: op.op, contract: op.contract, service: op.service ?? `svc:${pid}`, base, method: req.method, target: req.target, ...(req.body ? { body: req.body, type: req.type ?? 'application/json' } : {}) });
  }
  const shared = new Set(targets.map((t) => `${t.base} ${t.method} ${t.target.split('?')[0]}`).filter((x, i, a) => a.indexOf(x) !== i));
  for (const t of targets) if (shared.has(`${t.base} ${t.method} ${t.target.split('?')[0]}`)) t.target += `${t.target.includes('?') ? '&' : '?'}${ZAP_MARK}=${encodeURIComponent(nameOf(t.op))}`;
  return { targets, skipped };
}

/**
 * ZAP's automation plan (JSON, which its YAML reader takes): a context of the env's addresses only, the requests sent,
 * the passive rules waited for, the active scan of that context within `minutes`, and its report as JSON in `/tmp`.
 */
export function zapPlan(targets: ZapTarget[], minutes: number): string {
  const bases = [...new Set(targets.map((t) => t.base))];
  return JSON.stringify({
    env: {
      contexts: [{ name: 'laru', urls: bases, includePaths: bases.map((b) => `${esc(b)}(?:[/?].*)?`), structure: { structuralParameters: [ZAP_MARK] } }],
      parameters: { failOnError: false, failOnWarning: false, progressToStdout: true },
    },
    jobs: [
      { type: 'requestor', requests: targets.map((t) => ({ url: `${t.base}${t.target}`, name: t.op, method: t.method, ...(t.type ? { headers: [`Content-Type: ${t.type}`] } : {}), ...(t.body ? { data: t.body } : {}) })) },
      { type: 'passiveScan-wait', parameters: { maxDuration: 5 } },
      { type: 'activeScan', parameters: { context: 'laru', maxScanDurationInMins: minutes, maxRuleDurationInMins: 2 } },
      { type: 'report', parameters: { template: 'traditional-json', reportDir: '/tmp', reportFile: 'laru-zap.json' } },
    ],
  }, null, 1);
}

interface ZapReport { site?: Array<{ '@name'?: string; alerts?: Array<{ alertRef?: string; pluginid?: string; alert?: string; name?: string; riskcode?: string; confidence?: string; cweid?: string; count?: string; desc?: string; solution?: string; instances?: Array<{ uri?: string; method?: string; param?: string; attack?: string; evidence?: string }> }> }> }
const CONFIDENCE = ['False Positive', 'Low', 'Medium', 'High', 'Confirmed'];

/** A body with the input `param` set to `value`: a JSON one at any depth (a GraphQL one's variables too), a form by its field; undefined when it has no such input. */
export function withParam(body: string, param: string, value: string): string | undefined {
  let found = false;
  try {
    const set = (v: unknown): unknown => (Array.isArray(v) ? v.map(set) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => (k === param && (typeof x !== 'object' || x === null) ? (found = true, [k, value]) : [k, set(x)]))) : v);
    const out = JSON.stringify(set(JSON.parse(body)));
    return found ? out : undefined;
  } catch {
    const q = new URLSearchParams(body);
    if (!q.has(param)) return undefined;
    q.set(param, value);
    return q.toString();
  }
}

/** ZAP's JSON report as alerts, the worst first, each place named by the operation it was sent as. What it says of the mark is left out: the app never reads it. */
export function readZapReport(json: string, targets: ZapTarget[]): ZapAlert[] {
  const r = JSON.parse(json) as ZapReport, byRef = new Map<string, ZapAlert>();
  const opAt = (base: string, method: string, path: string, mark: string | null) => targets.find((t) => t.base === base && t.method === method && (mark ? new URLSearchParams(t.target.split('?')[1] ?? '').get(ZAP_MARK) === mark : pathRe(t.target.split('?')[0]).test(path)));
  for (const site of r.site ?? []) for (const a of site.alerts ?? []) {
    const ref = a.alertRef ?? a.pluginid ?? a.alert ?? '?', risk = RISK[Number(a.riskcode)] ?? 'Informational';
    const x = byRef.get(ref) ?? { ref, name: a.alert ?? a.name ?? ref, risk, confidence: CONFIDENCE[Number(a.confidence)] ?? '', ...(a.cweid && a.cweid !== '-1' && a.cweid !== '0' ? { cwe: a.cweid } : {}), count: 0, desc: cut(text(a.desc)), solution: cut(text(a.solution)), at: [] };
    const ours = (a.instances ?? []).filter((i) => i.param === ZAP_MARK).length;
    x.count += Number(a.count ?? a.instances?.length ?? 0) - ours;
    for (const i of a.instances ?? []) {
      if (i.param === ZAP_MARK) continue;
      if (x.at.length >= 5) break;
      let u: URL;
      try { u = new URL(i.uri ?? ''); } catch { continue; }
      const method = i.method ?? 'GET', t = opAt(u.origin, method, u.pathname, u.searchParams.get(ZAP_MARK));
      u.searchParams.delete(ZAP_MARK);
      const body = t?.body && i.param && i.attack ? withParam(t.body, i.param, i.attack) : undefined;
      x.at.push({ ...(t ? { op: t.op } : {}), service: t?.service ?? site['@name'] ?? u.origin, method, path: cut(`${u.pathname}${u.search}`, 160), ...(i.param ? { param: i.param } : {}), ...(i.attack ? { attack: cut(i.attack, 160) } : {}), ...(i.evidence ? { evidence: cut(i.evidence, 160) } : {}),
        ...(body ? { body, ...(t?.type ? { type: t.type } : {}) } : {}) });
    }
    byRef.set(ref, x);
  }
  return [...byRef.values()].filter((a) => a.count > 0).sort((a, b) => RISK.indexOf(b.risk) - RISK.indexOf(a.risk) || b.count - a.count);
}

const file = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'security', 'zap.json');
export function saveZap(ws: Pick<Workspace, 'root'>, run: ZapRun): ZapRun {
  mkdirSync(join(stateDir(ws), 'security'), { recursive: true });
  writeFileSync(file(ws), JSON.stringify(run, null, 2));
  return run;
}
/** The newest ZAP scan, if any. */
export function readZap(ws: Pick<Workspace, 'root'>): ZapRun | undefined {
  try { return existsSync(file(ws)) ? (JSON.parse(readFileSync(file(ws), 'utf8')) as ZapRun) : undefined; } catch { return undefined; }
}
/** The alerts that are findings: medium or high risk that ZAP is at least fairly sure of (a low confidence is its guess, listed but not a finding). */
export const zapFindings = (r: ZapRun | undefined) => (r?.alerts ?? []).filter((a) => (a.risk === 'High' || a.risk === 'Medium') && ['Medium', 'High', 'Confirmed'].includes(a.confidence));
