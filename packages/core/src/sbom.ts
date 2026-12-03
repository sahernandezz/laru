/**
 * A service's SBOM, or a project's (every service in it), as CycloneDX 1.5 JSON, from what Laru already reads: the
 * libraries its manifests declare in every ecosystem, at the version their lockfile resolved (with what that lockfile
 * brings along), and the image its Dockerfile builds from. Nothing is fetched and nothing guessed: a library with no
 * version written here (a range with no lockfile, a property) is listed without one.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { declaredOf, type Graph } from './graph.ts';
import { exact, lastAudit, lockedOf, normName, OSV_ECOSYSTEM, treeFile } from './vulns.ts';
import { WorkspaceError, type Workspace } from './workspace.ts';

/** purl's type of each ecosystem Laru reads. */
const PURL: Record<string, string> = { maven: 'maven', npm: 'npm', pypi: 'pypi', go: 'golang', nuget: 'nuget', rubygems: 'gem', packagist: 'composer', cargo: 'cargo' };
const path = (p: string) => p.split('/').map(encodeURIComponent).join('/');

/** A library's package URL: Maven's group as its namespace, npm's scope as `%40scope`, PyPI's and Composer's names as their registry compares them. */
export function purl(kind: string, name: string, version?: string): string {
  const n = kind === 'maven' ? name.replace(':', '/') : kind === 'pypi' ? name.toLowerCase().replace(/_/g, '-') : kind === 'packagist' ? name.toLowerCase() : name;
  return `pkg:${PURL[kind]}/${path(n)}${version ? `@${encodeURIComponent(version)}` : ''}`;
}

/** An image reference as a component: `pkg:docker/<path>@<digest, tag or latest>`, a registry other than Docker Hub as `repository_url`. */
export function imagePurl(ref: string): { name: string; version: string; purl: string } {
  const [rest, digest] = ref.split('@');
  const colon = rest.lastIndexOf(':'), tagged = colon > rest.lastIndexOf('/');
  let name = tagged ? rest.slice(0, colon) : rest;
  const first = name.split('/')[0], registry = name.includes('/') && (/[.:]/.test(first) || first === 'localhost') ? first : undefined;
  if (registry) name = name.slice(first.length + 1);
  const version = digest ?? (tagged ? rest.slice(colon + 1) : 'latest');
  return { name, version, purl: `pkg:docker/${path(name)}@${encodeURIComponent(version)}${registry ? `?repository_url=${encodeURIComponent(registry)}` : ''}` };
}

export interface SbomComponent { type: 'library' | 'container'; 'bom-ref': string; name: string; version?: string; purl: string; scope?: 'required' | 'excluded' }
export interface Sbom {
  bomFormat: 'CycloneDX'; specVersion: '1.5'; serialNumber: string; version: 1;
  metadata: { timestamp: string; tools: { components: Array<{ type: 'application'; name: string; version?: string }> }; component: { type: 'application'; 'bom-ref': string; name: string } };
  components: SbomComponent[];
  dependencies: Array<{ ref: string; dependsOn: string[] }>;
}

/** The SBOM of `svc:<name>` or `repo:<name>`; `tool` is Laru's version, written as the tool that made it. */
export function sbom(ws: Workspace, g: Graph, target: string, opts: { tool?: string; now?: number } = {}): Sbom {
  const node = g.nodes.get(target);
  if (!node || (node.type !== 'service' && node.type !== 'repository')) throw new WorkspaceError(`"${target}" is not a service or a project of the map: give svc:<name> or repo:<name>`, 'sbom');
  const services = node.type === 'service' ? [node] : g.ofType('service').filter((s) => s.repo === node.name);
  const components = new Map<string, SbomComponent>(), direct = new Set<string>();
  // the versions the last audit read of what a build does not write (a BOM's, a parent's): from its resolved tree, or Boot's
  const audited = lastAudit(ws)?.services ?? {};
  for (const s of services) {
    // each library as this service declares it: the node is shared by every service that does
    const deps = g.outOf(s.id).filter((f) => f.p === 'depends-on' && f.o.startsWith('dep:')).flatMap((f) => { const d = g.nodes.get(f.o); return d && PURL[d.kind ?? ''] ? [{ id: f.o, name: d.name, kind: d.kind!, how: declaredOf(g, f) }] : []; });
    const checkout = s.repo ? ws.checkouts?.[s.repo] : undefined;
    for (const kind of new Set(deps.map((d) => d.kind))) {
      const eco = OSV_ECOSYSTEM[kind], mine = deps.filter((d) => d.kind === kind);
      // a JVM build's: the tree its last audit resolved, as the audit reads it
      const dir = String(s.attrs?.dir ?? ''), tree = eco === 'Maven' && s.repo ? treeFile(ws, s.repo, dir) : undefined;
      const lock = (checkout ? lockedOf(eco, join(checkout, dir), checkout, tree) : null) ?? [];
      const locked = new Set(lock.map((p) => normName(eco, p.name)));
      // what its build declares, and how: what only its tests and build use (provided too) is not in what it runs; declared both ways, it is
      const scope = new Map<string, 'required' | 'excluded'>(), declared = new Map<string, { name: string; version?: string }>();
      for (const d of mine) {
        const k = normName(eco, d.name);
        if (scope.get(k) !== 'required') scope.set(k, /^(test|dev|provided)$/i.test(String(d.how.scope ?? '')) ? 'excluded' : 'required');
        if (!locked.has(k) && !declared.get(k)?.version) declared.set(k, { name: d.name, version: exact(eco, String(d.how.version ?? '').trim()) ?? audited[s.id]?.versions?.[d.id]?.version });
      }
      // what it does not declare is as its lockfile says: dev-only, or run with it when that lockfile tells them apart
      const tells = lock.some((p) => p.dev);
      for (const r of [...lock, ...declared.values()]) {
        const p = purl(kind, r.name, r.version), own = scope.get(normName(eco, r.name)), sc = own ?? ('dev' in r && r.dev ? 'excluded' : tells ? 'required' : undefined);
        if (own) direct.add(p);
        if (!components.has(p)) components.set(p, { type: 'library', 'bom-ref': p, name: r.name, ...(r.version ? { version: r.version } : {}), purl: p, ...(sc ? { scope: sc } : {}) });
      }
    }
    if (s.attrs?.base) {
      const b = imagePurl(String(s.attrs.base));
      direct.add(b.purl);
      components.set(b.purl, { type: 'container', 'bom-ref': b.purl, name: b.name, version: b.version, purl: b.purl });
    }
  }
  return {
    bomFormat: 'CycloneDX', specVersion: '1.5', serialNumber: `urn:uuid:${randomUUID()}`, version: 1,
    metadata: { timestamp: new Date(opts.now ?? Date.now()).toISOString(), tools: { components: [{ type: 'application', name: 'Laru', ...(opts.tool ? { version: opts.tool } : {}) }] }, component: { type: 'application', 'bom-ref': target, name: node.name } },
    components: [...components.values()].sort((a, b) => a.purl.localeCompare(b.purl)),
    dependencies: [{ ref: target, dependsOn: [...direct].sort() }],
  };
}
