/**
 * How each piece of the system stands, in one answer for the architecture's home: per service, store and external, the
 * coverage its build's report gives its folder, how its code tests did, its libraries' known vulnerabilities, the auth its
 * endpoints ask in their code and in their contract, the threat model's rows about it and the threats the map suggests
 * that nobody modelled, the secrets a Secrets piece says it holds and those written in its code, what the passive DAST
 * found on it and its image's scan.
 * A row of the threat model about the flow between two (`svc:a -> ext:b`) is the pair's, not either end's.
 *
 * Everything here is read from files Laru already keeps; nothing runs. What could not be measured is in `gaps`.
 */
import { appCoverage, type CoverageReport, type CoverageTool, type Counted } from './codecoverage.ts';
import { withStates } from './codetests.ts';
import type { Finding } from './findings.ts';
import { gaps, type Gap } from './gaps.ts';
import type { Graph } from './graph.ts';
import type { MapNode } from './model.ts';
import { serviceTests } from './knowledge/live.ts';
import type { Row } from './knowledge/piece.ts';
import { arrow, authCell, threatsToConsider, type Stride } from './knowledge/security.ts';
import type { Knowledge } from './knowledge/store.ts';
import { lastAudit, lastImageAudit, SEVERITIES, type ServiceAudit } from './vulns.ts';
import type { Workspace } from './workspace.ts';

export type ThreatStatus = 'open' | 'mitigated' | 'accepted';
export interface NodeHealth {
  coverage?: {
    lines: Counted;
    branches?: Counted;
    tool: CoverageTool;
    at: number;
    worst: Array<{ file: string } & Counted>;
    /** the report, from the root of its checkout: services that share one count it once */
    path: string;
    /** the folder of the report built above its own that it inherits ('' for the repo's root); none when built in it */
    inherited?: string;
  };
  tests?: { passed: number; failed: number; skipped: number; none: number };
  libs?: {
    checked: number;
    vulnerable: number;
    unresolved: number;
    /** packages by their gravest advisory */
    worst: Partial<Record<string, number>>;
    fixable: number;
    gravest: Array<{ name: string; version: string; severity: string; direct: boolean; fixed?: string }>;
  };
  /**
   * its endpoints, those whose code asks for auth (`code`), those it declares public (`open`), and those its contract says
   * need it; `code` absent when it was not measured: a Spring Security app whose central rules Laru could not read
   */
  auth?: { endpoints: number; code?: number; open: number; contract: number };
  threats: Array<{ stride: Stride; status: ThreatStatus; threat: string; mitigation?: string }>;
  suggested: Array<{ stride: Stride; key: string; params: Record<string, string | number> }>;
  /** the secrets a Secrets piece says it holds */
  secrets?: string;
  /** the secrets written in its own code and still open, each by its file and line (`JwtUtils.java:24`), never its value */
  codeSecrets?: string[];
  dast?: { error: number; warning: number; info: number };
  image?: { env: string; image: string; at: string; counts: Record<string, number> };
}
export interface SystemHealth {
  /** services, stores and externals with anything to say */
  nodes: Record<string, NodeHealth>;
  /** the threat model's rows and the suggestions about a flow between two: `svc:a -> ext:b` */
  pairs: Record<string, Pick<NodeHealth, 'threats' | 'suggested'>>;
  audit: { at: string } | null;
  /** the Architecture piece that holds the threat model (else the first) */
  architecture: string | null;
  /** threat rows whose element is no piece of the map: counted, never dropped */
  stray: number;
  gaps: Gap[];
}

const PIECE = new Set(['service', 'datastore', 'external']);
const GRAVEST = 3;

/** A threat's element as the map's id: written by hand, it may name a piece by the kind it had (`svc:` read now as `ds:`). */
function elementOf(g: Graph, raw: string): string | undefined {
  const parts = arrow(raw).split(' -> ');
  const ids = parts.map((p) => {
    if (g.nodes.has(p)) return p;
    const m = /^(?:svc|ds|ext):(.+)$/.exec(p);
    return m ? ['svc', 'ds', 'ext'].map((k) => `${k}:${m[1]}`).find((x) => g.nodes.has(x)) : undefined;
  });
  return ids.every(Boolean) && ids.length <= 2 ? ids.join(' -> ') : undefined;
}

/** The report of a repo that covers a folder: the one built there, or the nearest above it ('' covers the whole repo). */
function reportFor(reports: CoverageReport[], dir: string): CoverageReport | undefined {
  const above = reports.filter((r) => r.project === dir || r.project === '' || dir.startsWith(`${r.project}/`));
  return above.sort((a, b) => b.project.length - a.project.length)[0];
}

const rank = (s: string) => {
  const i = SEVERITIES.indexOf(s);
  return i < 0 ? SEVERITIES.length : i;
};
function libsOf(a: ServiceAudit): NonNullable<NodeHealth['libs']> {
  const worst: Partial<Record<string, number>> = {};
  const graded = a.packages.map((p) => {
    const v = [...p.vulns].sort((x, y) => rank(x.severity) - rank(y.severity))[0];
    const severity = SEVERITIES[rank(v?.severity ?? '')] ?? 'UNKNOWN';
    worst[severity] = (worst[severity] ?? 0) + 1;
    const fixed = v?.fixed ?? p.vulns.find((x) => x.fixed)?.fixed;
    return { name: p.name, version: p.version, severity, direct: p.direct, ...(fixed ? { fixed } : {}) };
  });
  const gravest = graded
    .sort((x, y) => rank(x.severity) - rank(y.severity) || Number(y.direct) - Number(x.direct))
    .slice(0, GRAVEST);
  return {
    checked: a.checked,
    vulnerable: a.packages.length,
    unresolved: a.unresolved.length,
    worst,
    fixable: a.packages.filter((p) => p.vulns.some((v) => v.fixed)).length,
    gravest,
  };
}

function testsOf(ws: Workspace, g: Graph, id: string): NodeHealth['tests'] {
  // ponytail: re-parses a shared JS junit per file; cache by report mtime if /api/system exceeds its budget
  const files = withStates(ws, serviceTests(ws, g, id));
  if (!files.length) return undefined;
  const all = files.flatMap((f) => f.cases.map((c) => f.state?.cases[c.name]?.status));
  const n = (s?: string) => all.filter((x) => x === s).length;
  return { passed: n('passed'), failed: n('failed'), skipped: n('skipped'), none: n(undefined) };
}

function authOf(k: Pick<Knowledge, 'pieces'>, g: Graph, id: string): NodeHealth['auth'] {
  const eps = g
    .outOf(id)
    .flatMap((f) => (f.p === 'exposes' && g.nodes.get(f.o)?.type === 'endpoint' ? [g.nodes.get(f.o)!] : []));
  const contract = k.pieces
    .filter((p) => p.type === 'contract')
    .flatMap((p) => (p.fields.operations ?? []) as Row[])
    .filter((o) => o.service === id && ['required', 'roles'].includes(authCell(o.auth)?.need ?? '')).length;
  if (!eps.length && !contract) return undefined;
  const need = eps.map((n) => (n.attrs?.auth as { need?: string } | undefined)?.need).filter(Boolean);
  // with Spring Security every route needs a caller unless its rules say otherwise: none read is not «no auth»
  const spring = g.outOf(id).some((f) => f.p === 'depends-on' && /:spring-(?:boot-starter-security|security-(?:web|config))$/.test(f.o));
  const open = need.filter((x) => x === 'none').length;
  return { endpoints: eps.length, ...(need.length || !spring ? { code: need.length - open } : {}), open, contract };
}

/** The newest scan of the image built for a service, across the envs, skipping the ones that failed. */
function imageOf(ws: Workspace, id: string): NodeHealth['image'] {
  const scans = Object.entries(lastImageAudit(ws)?.envs ?? {}).flatMap(([env, by]) =>
    by[id] && !by[id].error ? [{ env, ...by[id] }] : [],
  );
  const s = scans.sort((a, b) => b.at.localeCompare(a.at))[0];
  return s && { env: s.env, image: s.image, at: s.at, counts: s.counts };
}

/** What the threat model says, row by row, split between pieces and flows between two; and what the map suggests nobody modelled. */
function threatsIn(k: Pick<Knowledge, 'pieces'>, g: Graph) {
  const arch = k.pieces.filter((p) => p.type === 'architecture');
  const node = new Map<string, Pick<NodeHealth, 'threats' | 'suggested' | 'secrets'>>();
  const at = (id: string) => node.get(id) ?? node.set(id, { threats: [], suggested: [] }).get(id)!;
  let stray = 0;
  for (const r of arch.flatMap((p) => (p.fields.threats ?? []) as Row[])) {
    const id = elementOf(g, r.element ?? '');
    if (!id) {
      stray++;
      continue;
    }
    const status = (['open', 'mitigated', 'accepted'].includes(r.status ?? '') ? r.status : 'open') as ThreatStatus;
    at(id).threats.push({
      stride: r.stride as Stride,
      status,
      threat: r.threat ?? '',
      ...(r.mitigation ? { mitigation: r.mitigation } : {}),
    });
  }
  for (const h of threatsToConsider(k, g)) {
    if (!h.modeled) at(h.element).suggested.push({ stride: h.stride, key: h.key, params: h.params });
    if (h.key === 'threat-secrets-store') at(h.element).secrets = String(h.params.secrets);
  }
  const holder = arch.find((p) => ((p.fields.threats ?? []) as Row[]).length) ?? arch[0];
  return { node, stray, architecture: holder?.id ?? null };
}

/** A service's folder in its repo ('' for the repo's root). */
const dirOf = (n: MapNode) => String(n.attrs?.dir ?? '').replace(/^\.$/, '');

/** Its coverage, from the report that covers its folder. */
function coverageOf(cov: ReturnType<typeof appCoverage>['repos'], n: MapNode): NodeHealth['coverage'] {
  if (n.type !== 'service' || !n.repo) return undefined;
  const dir = dirOf(n);
  const report = reportFor(cov.find((r) => r.repo === n.repo)?.reports ?? [], dir);
  if (!report) return undefined;
  const { lines, branches, tool, at, path, project } = report;
  return {
    lines,
    ...(branches ? { branches } : {}),
    tool,
    at,
    worst: report.worst.slice(0, 3),
    path,
    ...(project !== dir ? { inherited: project } : {}),
  };
}

/** What the passive DAST found on it, by severity, without what was accepted. */
function dastOf(findings: Finding[], id: string): NodeHealth['dast'] {
  const mine = findings.filter((f) => f.type.startsWith('dast-') && !f.accepted && f.subject === id);
  const n = (s: Finding['severity']) => mine.filter((f) => f.severity === s).length;
  return mine.length ? { error: n('error'), warning: n('warning'), info: n('info') } : undefined;
}

/**
 * The secrets written in the code (`repo:path`, open), each on the service whose folder holds its file (the deepest, when
 * one service's folder is inside another's), by its file and line.
 */
function codeSecretsOf(findings: Finding[], services: MapNode[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const f of findings.filter((x) => x.type === 'secret-in-code' && !x.accepted)) {
    const inside = (n: MapNode) => {
      const file = f.subject.slice(`${n.repo}:`.length), dir = dirOf(n);
      return f.subject.startsWith(`${n.repo}:`) && (!dir || file.startsWith(`${dir}/`));
    };
    const n = services.filter((x) => x.repo && inside(x)).sort((a, b) => dirOf(b).length - dirOf(a).length)[0];
    if (!n) continue;
    // its message says where: `repo:path:line holds a secret (rule)`
    const line = /^:(\d+)/.exec(f.message.slice(f.subject.length))?.[1],
      name = f.subject.slice(`${n.repo}:`.length).split('/').pop();
    out.set(n.id, [...(out.get(n.id) ?? []), `${name}${line ? `:${line}` : ''}`]);
  }
  return out;
}

/** Drops what is undefined, so the answer says only what is known. */
const known = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

interface Read {
  ws: Workspace;
  k: Pick<Knowledge, 'pieces'>;
  g: Graph;
  findings: Finding[];
  audit: ReturnType<typeof lastAudit>;
  cov: ReturnType<typeof appCoverage>['repos'];
  modelled: ReturnType<typeof threatsIn>['node'];
  codeSecrets: Map<string, string[]>;
}
/** One piece: what everything above says of it; a service adds its tests, auth, image and libraries. */
function nodeHealth(r: Read, n: MapNode): NodeHealth {
  const m = r.modelled.get(n.id);
  const h = known({
    threats: m?.threats ?? [],
    suggested: m?.suggested ?? [],
    secrets: m?.secrets,
    coverage: coverageOf(r.cov, n),
    dast: dastOf(r.findings, n.id),
  });
  if (n.type !== 'service') return h;
  const libs = r.audit?.services[n.id];
  return known({
    ...h,
    tests: testsOf(r.ws, r.g, n.id),
    auth: authOf(r.k, r.g, n.id),
    image: imageOf(r.ws, n.id),
    libs: libs && libsOf(libs),
    codeSecrets: r.codeSecrets.get(n.id),
  });
}

/** How every piece of the system stands, from what Laru already keeps (see the top of this file). */
export function systemHealth(ws: Workspace, k: Pick<Knowledge, 'pieces'>, g: Graph, findings: Finding[]): SystemHealth {
  const audit = lastAudit(ws);
  const model = threatsIn(k, g),
    { node: modelled, architecture } = model;
  const codeSecrets = codeSecretsOf(findings, g.ofType('service'));
  const read: Read = { ws, k, g, findings, audit, cov: appCoverage(ws).repos, modelled, codeSecrets };
  const nodes: SystemHealth['nodes'] = {};
  for (const n of g.map.nodes.filter((x) => PIECE.has(x.type) && x.kind !== 'actor')) {
    const h = nodeHealth(read, n);
    // a service always; a store or an external only with something to say
    if (n.type === 'service' || Object.keys(h).length > 2 || h.threats.length || h.suggested.length) nodes[n.id] = h;
  }
  const pairs: SystemHealth['pairs'] = {};
  for (const [id, x] of modelled) if (id.includes(' -> ')) pairs[id] = { threats: x.threats, suggested: x.suggested };
  // a row on a node of the map that is no piece here (an endpoint, a table, the application, an actor): counted, never dropped
  let stray = model.stray;
  for (const [id, x] of modelled) if (!id.includes(' -> ') && !nodes[id]) stray += x.threats.length;
  return { nodes, pairs, audit: audit && { at: audit.at }, architecture, stray, gaps: gaps(ws, g) };
}
