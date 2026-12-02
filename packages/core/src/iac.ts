/**
 * The infrastructure's configuration (docs/seguridad-plan.md, 16): what each project's Dockerfiles, Kubernetes
 * manifests, Helm charts and Terraform say, as Trivy's config checks read them (the runtime runs Trivy with no network),
 * and its compose files, which Trivy does not read, by Laru's own checks: a container that controls the host
 * (privileged, Docker's socket, the host's network or processes, every capability), an image that is not pinned, a
 * secret written in its environment. Each failed check is a finding (`iac-misconfig`).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml';
import { IMAGE_KINDS } from './build.ts';
import type { K8sObject } from './k8s.ts';
import { stateDir, type Workspace } from './workspace.ts';

export type IacSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
/** A failed check: the file of a project it is in (its line when known), what it checks and how it is fixed. */
export interface IacIssue { repo: string; file: string; line?: number; id: string; title: string; severity: IacSeverity; message: string; resolution?: string; by: 'trivy' | 'laru' }
export interface IacRun { at: string; repos: string[]; files: number; issues: IacIssue[]; errors: Array<{ repo: string; why: string }> }

const SEV: IacSeverity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
/** What neither Trivy nor the compose checks read: dependencies, builds, Git. */
export const IAC_SKIP = ['node_modules', '.git', 'build', 'dist', 'target', '.next', 'vendor', '.gradle', 'out'];

interface TrivyConfigReport { Results?: Array<{ Target?: string; Misconfigurations?: Array<{ ID?: string; AVDID?: string; Title?: string; Message?: string; Resolution?: string; Severity?: string; Status?: string; CauseMetadata?: { StartLine?: number } }> }> }
/** Trivy's config report as issues of a project: only the checks that failed, the file as the project names it. */
export function readTrivyConfig(json: string, repo: string): { issues: IacIssue[]; files: number } {
  const r = JSON.parse(json) as TrivyConfigReport, issues: IacIssue[] = [];
  for (const res of r.Results ?? []) for (const m of res.Misconfigurations ?? []) {
    if (m.Status && m.Status !== 'FAIL') continue;
    const severity = (SEV.includes(String(m.Severity).toUpperCase() as IacSeverity) ? String(m.Severity).toUpperCase() : 'LOW') as IacSeverity;
    issues.push({ repo, file: String(res.Target ?? '').replace(/^\/?src\//, ''), ...(m.CauseMetadata?.StartLine ? { line: m.CauseMetadata.StartLine } : {}), id: m.AVDID ?? m.ID ?? '?', title: m.Title ?? '', severity, message: m.Message ?? '', ...(m.Resolution ? { resolution: m.Resolution } : {}), by: 'trivy' });
  }
  return { issues, files: (r.Results ?? []).length };
}

const COMPOSE = /^(?:docker-)?compose(?:[.-][\w.-]+)?\.ya?ml$/i;
/** A project's compose files, its dependencies and builds left out. */
export function composeFilesIn(dir: string, depth = 4): string[] {
  const out: string[] = [];
  const walk = (d: string, n: number) => {
    let names: string[];
    try { names = readdirSync(d); } catch { return; }
    for (const name of names) {
      if (IAC_SKIP.includes(name)) continue;
      const p = join(d, name);
      let dirLike = false;
      try { dirLike = statSync(p).isDirectory(); } catch { continue; }
      if (dirLike) { if (n > 0) walk(p, n - 1); } else if (COMPOSE.test(name)) out.push(relative(dir, p));
    }
  };
  walk(dir, depth);
  return out.sort();
}

// ponytail: a name that says secret, with a literal value; one read from elsewhere (`${X}`, a file) is not
const SECRET_NAME = /(?:^|_)(?:PASS(?:WORD|WD)?|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY|CREDENTIALS?)(?:_|$)/i;
const PINNED = /@sha256:[a-f0-9]{64}$|:(?!latest$)[\w][\w.-]{0,127}$/;
/**
 * A compose file's services against Laru's checks: what lets a container reach the host, an image that is not pinned
 * (no tag, `latest`), a secret written as a literal in its environment (its value never repeated).
 */
export function composeIssues(repo: string, file: string, text: string): IacIssue[] {
  const lc = new LineCounter(), doc = parseDocument(text, { lineCounter: lc }), out: IacIssue[] = [];
  const services = doc.get('services');
  if (!isMap(services)) return out;
  for (const pair of services.items) {
    const name = String(isScalar(pair.key) ? pair.key.value : pair.key), s = pair.value;
    if (!isMap(s)) continue;
    const line = (key?: string) => { const node = key ? s.items.find((p) => isScalar(p.key) && p.key.value === key)?.key : pair.key; return isScalar(node) && node.range ? lc.linePos(node.range[0]).line : undefined; };
    const add = (id: string, key: string | undefined, severity: IacSeverity, title: string, message: string, resolution: string) => { const l = line(key); out.push({ repo, file, ...(l ? { line: l } : {}), id, title, severity, message: `${name}: ${message}`, resolution, by: 'laru' }); };
    const get = (k: string) => s.get(k);
    if (get('privileged') === true) add('LARU-DC-001', 'privileged', 'HIGH', 'Privileged container', 'runs privileged: it can do anything the host can', 'Remove privileged: true; add only the capability it needs (cap_add)');
    const vols = get('volumes'), mounts = isSeq(vols) ? vols.items.map((v) => (isScalar(v) ? String(v.value) : isMap(v) ? String(v.get('source') ?? '') : '')) : [];
    if (mounts.some((m) => m.includes('docker.sock'))) add('LARU-DC-002', 'volumes', 'CRITICAL', "Docker's socket mounted", "mounts Docker's socket: whoever controls it runs any container on the host, as root", 'Do not mount /var/run/docker.sock; a CI that builds images can use a rootless builder (BuildKit, Kaniko)');
    if (get('network_mode') === 'host') add('LARU-DC-003', 'network_mode', 'HIGH', "Host's network", "uses the host's network: it reaches and listens on everything the host does", 'Remove network_mode: host and publish only the ports it serves');
    if (get('pid') === 'host') add('LARU-DC-004', 'pid', 'HIGH', "Host's processes", "shares the host's processes: it sees and signals them", 'Remove pid: host');
    const caps = get('cap_add'), capList = isSeq(caps) ? caps.items.map((c) => String(isScalar(c) ? c.value : '').toUpperCase()) : [];
    if (capList.some((c) => c === 'ALL' || c === 'SYS_ADMIN')) add('LARU-DC-005', 'cap_add', 'HIGH', 'Every capability', `adds ${capList.filter((c) => c === 'ALL' || c === 'SYS_ADMIN').join(', ')}: close to privileged`, 'Add only the capability it needs');
    const image = get('image');
    if (typeof image === 'string' && !get('build') && !PINNED.test(image)) add('LARU-DC-006', 'image', 'MEDIUM', 'Image not pinned', `runs ${image}, with no version: each pull may bring another one`, 'Pin a version, or better its digest (image@sha256:…)');
    const env = get('environment'), vars: Array<[string, string]> = isMap(env) ? env.items.map((p) => [String(isScalar(p.key) ? p.key.value : ''), isScalar(p.value) ? String(p.value.value ?? '') : '']) : isSeq(env) ? env.items.map((v) => { const t = String(isScalar(v) ? v.value : ''), i = t.indexOf('='); return (i < 0 ? [t, ''] : [t.slice(0, i), t.slice(i + 1)]); }) : [];
    const written = vars.filter(([k, v]) => SECRET_NAME.test(k) && v && !/^\$\{?\w/.test(v) && !/_FILE$/i.test(k)).map(([k]) => k);
    if (written.length) add('LARU-DC-007', 'environment', 'HIGH', 'Secret written in the environment', `writes ${written.join(', ')} in the file: whoever reads the repo has ${written.length === 1 ? 'it' : 'them'}`, 'Read it from the environment (${NAME}) or a secret file, and rotate it');
  }
  return out;
}

const OUTSIDE = new Set(['LoadBalancer', 'NodePort']);
/**
 * Network exposure in Kubernetes (docs/seguridad-plan.md, 17): a Service of type LoadBalancer or NodePort takes the
 * workloads it selects outside the cluster. A store (its image says it: Postgres, Redis…) so reached is a finding to
 * fix; any other is said, for the zone it is in to judge.
 */
export function k8sIssues(objects: K8sObject[]): IacIssue[] {
  const out: IacIssue[] = [];
  for (const s of objects.filter((o) => o.kind === 'Service' && OUTSIDE.has(o.type ?? ''))) {
    const sel = Object.entries(s.labels);
    const picked = sel.length ? objects.filter((o) => o.containers && o.namespace === s.namespace && sel.every(([k, v]) => o.labels[k] === v)) : [];
    const store = picked.find((o) => (o.containers ?? []).some((c) => IMAGE_KINDS.some(([re, t]) => t === 'datastore' && re.test(c.image))));
    const ports = (s.ports ?? []).map((p) => p.port).join(', ');
    out.push({ repo: s.repo, file: s.file, id: 'LARU-K8S-001', severity: store ? 'HIGH' : 'LOW', by: 'laru',
      title: store ? 'Store reached from outside the cluster' : 'Reached from outside the cluster',
      message: `${s.name}: its Service of type ${s.type} takes ${picked.map((o) => o.name).join(', ') || 'what it selects'} outside the cluster${ports ? ` on ${ports}` : ''}${store ? `, and ${store.name} is a store` : ''}`,
      resolution: store ? 'Make it a ClusterIP Service: whatever needs the store reaches it inside the cluster' : 'Keep it only if it is the way in (the perimeter); otherwise a ClusterIP Service, with an Ingress in front of what is public' });
  }
  return out;
}

const file = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'security', 'iac.json');
export function saveIac(ws: Pick<Workspace, 'root'>, run: IacRun): IacRun {
  run.issues.sort((a, b) => SEV.indexOf(a.severity) - SEV.indexOf(b.severity) || a.repo.localeCompare(b.repo) || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
  mkdirSync(join(stateDir(ws), 'security'), { recursive: true });
  writeFileSync(file(ws), JSON.stringify(run, null, 2));
  return run;
}
/** The newest check of the infrastructure's configuration, if any. */
export function readIac(ws: Pick<Workspace, 'root'>): IacRun | undefined {
  try { return existsSync(file(ws)) ? (JSON.parse(readFileSync(file(ws), 'utf8')) as IacRun) : undefined; } catch { return undefined; }
}

/** The check as lines: what was read, and each failed check where it is, the gravest first. */
export function iacLines(r: IacRun | undefined): string[] {
  if (!r) return ['## Infrastructure configuration: not checked yet: laru security infra reads every project\'s Dockerfiles, compose files, Kubernetes manifests, Helm charts and Terraform'];
  const out = [`## Infrastructure configuration, ${r.at.slice(0, 16)}: ${r.files} files of ${r.repos.join(', ')}, ${r.issues.length} failed checks (${SEV.map((s) => `${r.issues.filter((i) => i.severity === s).length} ${s.toLowerCase()}`).join(', ')})`];
  for (const i of r.issues.slice(0, 30)) out.push(`- ${i.severity} ${i.repo}:${i.file}${i.line ? `:${i.line}` : ''} ${i.id} ${i.title}: ${i.message}`);
  if (r.issues.length > 30) out.push(`- and ${r.issues.length - 30} more`);
  for (const e of r.errors) out.push(`- ${e.repo}: not read: ${e.why}`);
  return out;
}
