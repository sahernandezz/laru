/**
 * How the application is deployed and how each part of it stands: what the Summary of «Infraestructura» shows. Only the
 * deployment (where production runs, how a change reaches it, how it is watched), never Laru's own envs. `ok` needs
 * evidence of its own; `problems` counts what is wrong; `pending` is not written, not read or not run yet.
 */
import { dora } from './dora.ts';
import type { Finding } from './findings.ts';
import type { Graph } from './graph.ts';
import { readIac } from './iac.ts';
import { derivedList } from './knowledge/derive.ts';
import { isRunbook, runbookCheck } from './knowledge/operate.ts';
import type { Row } from './knowledge/piece.ts';
import { sloContrast } from './knowledge/slo.ts';
import type { Knowledge } from './knowledge/store.ts';
import { deliveryOf, type Pipeline } from './pipelines.ts';
import type { TestFeature } from './testfeatures.ts';
import { lastImageAudit } from './vulns.ts';
import type { Workspace } from './workspace.ts';

export type DeployGroup = 'where' | 'delivery' | 'operation';
export type DeployFeature = Omit<TestFeature, 'group'> & { group: DeployGroup; how?: string; at?: string };

/** A pipeline that deploys, and whether any of its jobs runs tests. */
const deploys = (p: Pipeline) => p.jobs.some((j) => j.environment || j.does.includes('deploy'));
const tests = (p: Pipeline) => p.jobs.some((j) => j.does.includes('test') || j.does.includes('laru'));

export async function deployFeatures(ws: Workspace, k: Knowledge, g: Graph | null, findings: Finding[]): Promise<DeployFeature[]> {
  const row = (key: string, group: DeployGroup, bad: number, done: boolean, o: { miss?: number; of?: number; how?: string; at?: string } = {}): DeployFeature => {
    const n = bad || o.miss;
    return { key, group, state: bad ? 'problems' : done && !o.miss ? 'ok' : 'pending', ...(n ? { n } : {}), ...(o.of ? { of: o.of } : {}), ...(o.how ? { how: o.how } : {}), ...(o.at ? { at: o.at } : {}) };
  };
  const open = (...types: string[]) => findings.filter((f) => !f.accepted && f.severity !== 'info' && types.includes(f.type)).length;
  const pieces = k.pieces.filter((p) => p.type === 'infrastructure' && p.status !== 'deprecated'), written = (f: string) => pieces.some((p) => String(p.fields[f] ?? '').trim());
  const envs = pieces.flatMap((p) => (p.fields.envs ?? []) as Row[]).length;
  const ci = deliveryOf(ws, k), shipping = ci.pipelines.filter(deploys), untested = shipping.filter((p) => !tests(p)).length;
  const iac = readIac(ws);
  // an image several envs build is one
  const scans = [...new Map(Object.values(lastImageAudit(ws)?.envs ?? {}).flatMap((e) => Object.values(e)).map((s) => [s.image, s])).values()], read = scans.filter((s) => !s.error);
  const repos = (await dora(ws, k)).repos, slo = pieces.flatMap((p) => sloContrast(ws, k, g, p));
  const books = k.pieces.filter((p) => isRunbook(p) && p.status !== 'deprecated'), stale = books.filter((p) => runbookCheck(ws, k, g, p).missing.length).length;
  return [
    row('envs', 'where', ci.undocumented.length, envs > 0, { of: envs }),
    row('topology', 'where', 0, written('topology') || derivedList(ws, g, k, []).some((d) => d.id === 'deployment')),
    row('network', 'where', open('zone-exposed'), written('network')),
    row('config', 'where', open('iac-misconfig'), Boolean(iac?.files), { how: 'laru security infra', ...(iac ? { at: iac.at } : {}) }),
    row('pipelines', 'delivery', ci.undeployed.length, shipping.length > 0),
    row('tested', 'delivery', untested, shipping.length > 0, { of: shipping.length }),
    row('images', 'delivery', read.filter((s) => (s.counts.CRITICAL ?? 0) + (s.counts.HIGH ?? 0) > 0).length, read.length > 0, { of: read.length, how: 'laru images audit <env>' }),
    row('releases', 'delivery', 0, repos.length > 0, { miss: repos.filter((r) => r.source === 'none').length, of: repos.length }),
    row('slo', 'operation', slo.filter((r) => r.breached.length).length, slo.length > 0, { miss: slo.filter((r) => !r.got && !r.load?.length).length, of: slo.length }),
    row('runbooks', 'operation', stale, books.length > 0, { of: books.length }),
  ];
}
