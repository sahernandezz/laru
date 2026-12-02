/**
 * The real reach of the vulnerable libraries (docs/seguridad-plan.md, 18): of each one a service's audit found, whether
 * the service's own code imports it (where), and whether the service ran in the flows' last runs (which). Used: both;
 * imported: its code imports it but no flow ran it; loaded: no import of its own, but the service it is in ran (a
 * framework brings it: Tomcat, a JSON parser); tests: only the tests and the build use it (the lockfile says it is a
 * dev dependency, or only tests and tools' configs import it); idle: none of it. The list goes reach first, then by severity.
 */
import { TEST_CODE } from '@laru/detect';
import type { Graph } from './graph.ts';
import { SEVERITIES, type Audit, type Ecosystem } from './vulns.ts';

export type Reach = 'used' | 'imported' | 'loaded' | 'tests' | 'idle';
export interface LibReach {
  service: string; ecosystem: Ecosystem; name: string; version: string; direct: boolean; via?: string[];
  severity: string; vulns: number; fixed?: string; reach: Reach;
  /** the files of the service that import it, the first few, and how many in all */
  imports: Array<{ file: string; line: number }>; importers: number;
  /** the flows whose last run went through the service */
  flows: string[];
}
const ORDER: Reach[] = ['used', 'imported', 'loaded', 'tests', 'idle'];
const GENERIC = new Set(['api', 'commons', 'common', 'base', 'lib', 'impl']);
/** what the build and the tests use, not what runs: tests, and a tool's config (`vitest.config.ts`, `.eslintrc.js`) */
const TOOLING = (f: string) => TEST_CODE.test(f) || /(?:^|\/)(?:[^/]+\.config|\.[\w-]+rc)\.[cm]?[jt]s$/.test(f);

/**
 * Whether an import as written names the library: npm by its name (`lodash`, `lodash/fp`, `@scope/pkg/x`), PyPI by its
 * module, Go by its module path. Maven by the package its artifact names: the artifact's words past those its group
 * says (`spring-security-web` → `org.springframework.security.web`, `jackson-databind` → `com.fasterxml.jackson.databind`),
 * the whole group only when the artifact adds nothing to it or a generic word (`jjwt-api`, `spring-data-commons`).
 */
// ponytail: a Maven artifact whose package says neither its group nor its words (Tomcat's org.apache.catalina, spring-webmvc's web.servlet) reads as not imported
export function importsLibrary(eco: Ecosystem, name: string, spec: string): boolean {
  if (eco === 'npm') return spec === name || spec.startsWith(`${name}/`);
  if (eco === 'PyPI') return spec.split('.')[0].toLowerCase() === name.toLowerCase().replace(/[-.]/g, '_');
  if (eco === 'Go') return spec === name || spec.startsWith(`${name}/`);
  if (eco === 'Maven') {
    const [group, artifact = ''] = name.split(':'), segs = group.split('.'), words = artifact.toLowerCase().split('-');
    let i = 0;
    while (i < words.length && segs.some((s) => s.toLowerCase().startsWith(words[i]))) i++;
    const rest = words.slice(i), parent = segs.slice(0, -1).join('.');
    // `<group's name>-core` (mockito-core) lives in the group's package; spring-core (org.springframework) in its own
    const own = rest.join('.') === 'core' && words[i - 1] === segs.at(-1)?.toLowerCase();
    const prefixes = !rest.length ? [group] : [`${group}.${rest.join('.')}`, `${parent}.${rest.join('.')}`, ...(i === 0 || own || rest.every((w) => GENERIC.has(w)) ? [group] : [])];
    return prefixes.some((p) => spec === p || spec.startsWith(`${p}.`));
  }
  return spec.split(/[/.:\\]/)[0].toLowerCase() === name.toLowerCase();
}

/** Every vulnerable library of every service with its reach: its service's files that import it and the flows that ran the service. */
export function libraryReach(audit: Audit | null, g: Graph | null, imports: Map<string, Array<[string, number]>>, traces: Array<{ flow: string; participants?: Array<{ node?: string }> }>): LibReach[] {
  if (!audit) return [];
  const out: LibReach[] = [];
  for (const [service, a] of Object.entries(audit.services)) {
    const n = g?.nodes.get(service), dir = String(n?.attrs?.dir ?? '').replace(/^\.$/, '');
    const mine = [...imports].filter(([k]) => n?.repo && k.startsWith(`${n.repo}:`) && (!dir || k.slice(n.repo.length + 1).startsWith(`${dir}/`)));
    const flows = [...new Set(traces.filter((t) => (t.participants ?? []).some((p) => p.node === service)).map((t) => t.flow))].sort();
    for (const p of a.packages.filter((x) => x.vulns.length)) {
      const hits = mine.flatMap(([k, is]) => is.filter(([spec]) => importsLibrary(p.ecosystem, p.name, spec)).map(([, line]) => ({ file: k.slice(k.indexOf(':') + 1), line })));
      const all = hits.filter((h, i) => hits.findIndex((x) => x.file === h.file) === i), files = p.dev ? [] : all.filter((h) => !TOOLING(h.file));
      const severity = p.vulns.map((v) => v.severity).sort((x, y) => SEVERITIES.indexOf(x) - SEVERITIES.indexOf(y))[0] ?? 'UNKNOWN';
      const fixed = p.vulns.find((v) => v.fixed)?.fixed;
      const reach: Reach = files.length ? (flows.length ? 'used' : 'imported') : all.length || p.dev ? 'tests' : flows.length ? 'loaded' : 'idle';
      out.push({ service, ecosystem: p.ecosystem, name: p.name, version: p.version, direct: p.direct, ...(p.via?.length ? { via: p.via } : {}), severity, vulns: p.vulns.length, ...(fixed ? { fixed } : {}), reach, imports: files.slice(0, 3), importers: files.length, flows });
    }
  }
  return out.sort((x, y) => ORDER.indexOf(x.reach) - ORDER.indexOf(y.reach) || SEVERITIES.indexOf(x.severity) - SEVERITIES.indexOf(y.severity) || x.name.localeCompare(y.name));
}

const SAID: Record<Reach, string> = { tests: 'only the tests and the build use it (a dev dependency, a tool\'s config): not in what runs', used: 'imported by its code, and its service ran in the flows', imported: 'imported by its code; no flow ran its service', loaded: 'not imported by its code, but its service ran in the flows (a framework brings it)', idle: 'neither imported nor run by a flow' };
/** The vulnerable libraries by reach, a line each for the first ones. */
export function reachLines(r: LibReach[], top = 20): string[] {
  if (!r.length) return ['## Vulnerable libraries by reach: none (or no library audit yet: laru vulns audit)'];
  const n = (x: Reach) => r.filter((l) => l.reach === x).length;
  const out = [`## Vulnerable libraries by reach: ${r.length}; ${n('used')} used, ${n('imported')} imported only, ${n('loaded')} loaded by a framework, ${n('tests')} tests or tooling only, ${n('idle')} with no sign of use`];
  for (const l of r.slice(0, top)) out.push(`- ${l.reach} · ${l.severity} ${l.name} ${l.version} (${l.service}${l.direct ? '' : `, via ${l.via?.[0] ?? 'another'}`}): ${SAID[l.reach]}${l.imports[0] ? `; ${l.importers} files, first ${l.imports[0].file}:${l.imports[0].line}` : ''}${l.flows.length ? `; flows: ${l.flows.slice(0, 4).join(', ')}${l.flows.length > 4 ? ', …' : ''}` : ''}${l.fixed ? `; fixed in ${l.fixed}` : ''}`);
  if (r.length > top) out.push(`- and ${r.length - top} more`);
  return out;
}
