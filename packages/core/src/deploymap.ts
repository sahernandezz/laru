/**
 * How each piece of the map is deployed, as the repos declare it: a Kubernetes workload, a Terraform resource or a
 * service of the compose that deploys; with what it runs, its copies and limits, the ports it publishes outside and the
 * infrastructure checks it fails; and the pipelines that deploy it. Drawn over the map in «Infraestructura».
 */
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { parse } from 'yaml';
import type { Finding } from './findings.ts';
import type { Graph } from './graph.ts';
import { composeFilesIn, readIac, type IacIssue } from './iac.ts';
import { k8sOf, serviceOf, WORKLOADS } from './k8s.ts';
import type { MapNode } from './model.ts';
import { pipelinesOf, runsTests, shipsTo, type PipelineTool } from './pipelines.ts';
import type { Workspace } from './workspace.ts';

export interface Deployed {
  by: 'kubernetes' | 'terraform' | 'compose';
  /** what declares it: `docker-compose.yml`, `k8s/api.yaml`, `main.tf:12` */
  file: string;
  /** a workload's kind or a resource's type */
  kind?: string;
  /** what it runs: an image, or the Dockerfile it is built from */
  image?: string; build?: string;
  replicas?: number; memory?: string; cpu?: string; restart?: string;
  /** ports reached from outside the host or the cluster; those published on its loopback only */
  ports: number[]; local: number[];
  /** whether its compose says how to know it is alive; absent where Laru does not read it */
  health?: boolean;
  /** a port of it that should not be published, by its zone */
  exposed: boolean;
  /** the infrastructure checks it fails, the gravest first */
  issues: Array<Pick<IacIssue, 'id' | 'severity' | 'title' | 'message' | 'resolution' | 'repo' | 'file' | 'by'>>;
}
export interface DeployMap { nodes: Record<string, Deployed>; pipelines: Array<{ file: string; repo: string; tool: PipelineTool; tested: boolean }> }

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
type Y = Record<string, unknown>;
const obj = (v: unknown): Y => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Y) : {});
/** A compose for a person's machine or for tests deploys nothing. */
const NOT_DEPLOYED = /[.-](?:dev|development|local|test|tests|ci|e2e|override)[.-]/i;
/** The composes of a repo that deploy: its production ones, else those that are not for development or tests. */
// ponytail: by the file's name; a compose named otherwise counts as one that deploys
const deploying = (files: string[]) => { const prod = files.filter((f) => /compose[.-]prod/i.test(f)); return prod.length ? prod : files.filter((f) => !NOT_DEPLOYED.test(posix.basename(f))); };
const LOOPBACK = /^(?:127\.|::1$|localhost$)/;
/** `5432:5432`, `127.0.0.1:8080:80`, `{ published, host_ip }`: the host's port and whether only its loopback has it. */
function published(p: unknown): { port: number; local: boolean } | undefined {
  if (p && typeof p === 'object') { const o = obj(p), n = Number(o.published); return n ? { port: n, local: LOOPBACK.test(String(o.host_ip ?? '')) } : undefined; }
  const parts = String(p).replace(/\/\w+$/, '').split(':');
  if (parts.length < 2) return undefined;
  const n = Number(/\d+/.exec(parts.at(-2)!)?.[0]);
  return n ? { port: n, local: LOOPBACK.test(parts.slice(0, -2).join(':')) } : undefined;
}

const SEV = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

export function deployMap(ws: Workspace, g: Graph | null, findings: Finding[]): DeployMap {
  const nodes: DeployMap['nodes'] = {};
  const pieces = (g?.map.nodes ?? []).filter((n) => ['service', 'datastore', 'external'].includes(n.type) && n.kind !== 'actor');
  const exposed = new Set(findings.filter((f) => f.type === 'zone-exposed' && !f.accepted).map((f) => f.subject));
  const iac = readIac(ws)?.issues ?? [];
  const put = (n: MapNode, d: Omit<Deployed, 'exposed' | 'issues'>, mine: (i: IacIssue) => boolean) => {
    if (nodes[n.id]) return;
    const issues = iac.filter(mine).sort((a, b) => SEV.indexOf(a.severity) - SEV.indexOf(b.severity)).map(({ id, severity, title, message, resolution, repo, file, by }) => ({ id, severity, title, message, ...(resolution ? { resolution } : {}), repo, file, by }));
    nodes[n.id] = { ...d, exposed: exposed.has(n.id), issues };
  };

  // 1. Kubernetes: a workload by its name, a container's or its image's
  const k8s = k8sOf(ws);
  for (const w of k8s.filter((o) => WORKLOADS.has(o.kind))) for (const c of w.containers ?? []) {
    const names = new Set([w.name, c.name, posix.basename(c.image.split('@')[0]).replace(/:.*$/, '')].map(norm));
    const n = pieces.find((x) => names.has(norm(x.name)));
    if (!n) continue;
    const s = serviceOf(k8s, w), out = s?.type === 'LoadBalancer' || s?.type === 'NodePort' || k8s.some((i) => i.kind === 'Ingress' && i.namespace === w.namespace && s && i.backends?.includes(s.name));
    put(n, { by: 'kubernetes', file: w.file, kind: w.kind, image: c.image, replicas: w.replicas ?? 1, ...(c.memory ? { memory: c.memory } : {}), ...(c.cpu ? { cpu: c.cpu } : {}), ports: out ? (s?.ports ?? []).map((p) => p.port) : [], local: [] }, (i) => i.repo === w.repo && i.file === w.file);
  }
  // 2. Terraform: the resource the map took it from
  for (const n of pieces) {
    const at = /^(\S+)\.\S+ \(([^:]+):(.+?):(\d+)\)$/.exec(String(n.attrs?.terraform ?? ''));
    if (at) put(n, { by: 'terraform', file: `${at[3]}:${at[4]}`, kind: at[1], ports: [], local: [] }, (i) => i.repo === at[2] && i.file === at[3] && Boolean(i.line && Math.abs(i.line - Number(at[4])) < 60));
  }
  // 3. the compose that deploys
  for (const [repo, root] of Object.entries(ws.checkouts ?? {})) for (const file of root ? deploying(composeFilesIn(root)) : []) {
    let services: Y;
    try { services = obj(obj(parse(readFileSync(join(root, file), 'utf8'))).services); } catch { continue; /* not a compose Laru reads */ }
    for (const [name, raw] of Object.entries(services)) {
      const s = obj(raw), b = s.build, context = typeof b === 'string' ? b : typeof obj(b).context === 'string' ? String(obj(b).context) : undefined;
      const dir = context === undefined ? undefined : posix.normalize(posix.join(posix.dirname(file), context)).replace(/\/$/, '');
      const n = pieces.find((x) => norm(x.name) === norm(name)) ?? pieces.find((x) => dir !== undefined && x.repo === repo && x.attrs?.dir === dir) ?? pieces.find((x) => s.container_name && norm(x.name) === norm(String(s.container_name)));
      if (!n) continue;
      const ports = (Array.isArray(s.ports) ? s.ports : []).map(published).filter((p): p is { port: number; local: boolean } => Boolean(p));
      const dockerfile = dir === undefined ? undefined : posix.join(dir, String(obj(b).dockerfile ?? 'Dockerfile'));
      const limits = obj(obj(obj(s.deploy).resources).limits), memory = limits.memory ?? s.mem_limit, cpu = limits.cpus ?? s.cpus, replicas = Number(obj(s.deploy).replicas ?? s.scale) || undefined;
      put(n, {
        by: 'compose', file, ...(typeof s.image === 'string' ? { image: s.image } : {}), ...(dockerfile ? { build: dockerfile } : {}), ...(replicas ? { replicas } : {}),
        ...(memory ? { memory: String(memory) } : {}), ...(cpu ? { cpu: String(cpu) } : {}), ...(s.restart ? { restart: String(s.restart) } : {}),
        ports: ports.filter((p) => !p.local).map((p) => p.port), local: ports.filter((p) => p.local).map((p) => p.port), health: Boolean(s.healthcheck),
      }, (i) => i.repo === repo && (i.file === dockerfile || (i.file === file && i.message.startsWith(`${name}: `))));
    }
  }
  return { nodes, pipelines: pipelinesOf(ws).filter(shipsTo).map((p) => ({ file: p.file, repo: p.repo, tool: p.tool, tested: runsTests(p) })) };
}
