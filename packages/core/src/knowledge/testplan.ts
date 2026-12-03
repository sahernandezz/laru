/**
 * A test plan set against what proves it: each row of its «Alcance» says the levels its target needs and a minimum;
 * the target's code has its tests (unit, integration, contract, by the tests Laru reads in every language, and its
 * contracts' operations Laru sent to an env), its flows
 * (e2e) and its coverage (the lines its tests run, from the newest coverage reports). A level declared and not found,
 * or a coverage under its minimum, is what the plan still owes.
 */
import { filesCovered, isCode, laruCoverage, pct, type Counted } from '../codecoverage.ts';
import { contractReports } from '../contracttests.ts';
import { loadExtraction } from '../extract.ts';
import type { Graph } from '../graph.ts';
import type { Workspace } from '../workspace.ts';
import { scopeFiles } from './coverage.ts';
import { liveOf, serviceTests, type LiveTest } from './live.ts';
import type { Row } from './piece.ts';
import { ancestors, type Knowledge, type Loaded } from './store.ts';

export type TestLevel = 'unit' | 'integration' | 'contract' | 'e2e';
export interface PlanRowContrast {
  target: string;
  /** the levels the row asks for, as Laru reads its words */
  levels: TestLevel[];
  /** what proves each: test cases for unit, integration and contract, flows for e2e */
  found: Record<TestLevel, number>;
  /** the levels asked for and not found */
  missing: TestLevel[];
  /** the lines of the target's code its tests run; absent when no report covers it */
  coverage?: Counted;
  /** the row's minimum as a percentage, when it says one */
  minimum?: number;
  below?: boolean;
  /** the target is not a piece of the documentation */
  unknown?: boolean;
}

const WORDS: Array<[TestLevel, RegExp]> = [
  ['unit', /\b(unit\w*|unidad\w*)\b/i], ['integration', /\b(integra\w*)\b/i], ['contract', /\b(contract\w*|contrato\w*|pact)\b/i], ['e2e', /\b(e2e|end[- ]to[- ]end|punta a punta|extremo a extremo|flujo\w*|flows?)\b/i],
];
/** The levels a row's words ask for: «unitaria, integración y e2e» as well as «unit, contract». */
export const levelsOf = (text = '') => WORDS.filter(([, re]) => re.test(text)).map(([l]) => l);

/** The lines a piece's code has and its tests run, from the newest coverage reports of its projects. */
export function pieceCoverage(ws: Workspace, k: Knowledge, g: Graph | null, p: Loaded): Counted | undefined {
  return pieceCoverageIn(ws, k, g, p).counted;
}
/**
 * A piece's coverage, and where it comes from: the top folders of its code some report counts (`measured`) and those no
 * report counts at all (`unmeasured`: a front its build cannot measure), so «175 líneas» is not read as all of it.
 */
export function pieceCoverageIn(ws: Workspace, k: Knowledge, g: Graph | null, p: Loaded): { counted?: Counted; measured: string[]; unmeasured: string[] } {
  const files = p.type === 'service' && g ? serviceFiles(ws, g, p.id) : scopeFiles(ws, k, p);
  const byRepo = new Map<string, Set<string>>();
  for (const f of files) (byRepo.get(f.repo) ?? byRepo.set(f.repo, new Set()).get(f.repo)!).add(f.file);
  const c: Counted = { covered: 0, total: 0 }, measured = new Set<string>(), seen = new Set<string>();
  const top = (f: string) => (f.includes('/') ? f.slice(0, f.indexOf('/')) : '.');
  for (const [repo, mine] of byRepo) {
    const root = ws.checkouts?.[repo];
    if (!root) continue;
    for (const [file, hit] of filesCovered(root, laruCoverage(ws, repo))) if (mine.has(file)) { measured.add(top(file)); for (const ran of hit.values()) { c.total++; if (ran) c.covered++; } }
    for (const f of mine) if (isCode(f)) seen.add(top(f));
  }
  return { ...(c.total ? { counted: c } : {}), measured: [...measured].sort(), unmeasured: [...seen].filter((d) => !measured.has(d)).sort() };
}
/** A service's files: those under its folder, as the map read them. */
export function serviceFiles(ws: Workspace, g: Graph, id: string): Array<{ repo: string; file: string }> {
  const n = g.nodes.get(id), dir = String(n?.attrs?.dir ?? '').replace(/^\.$/, '');
  if (!n?.repo) return [];
  return Object.keys(loadExtraction(ws, n.repo)?.tree ?? {}).filter((f) => !dir || f.startsWith(`${dir}/`)).map((file) => ({ repo: n.repo!, file }));
}

/** Each row of a test plan's «Alcance» against the tests, flows and coverage of its target. */
export function testPlanContrast(ws: Workspace, k: Knowledge, g: Graph | null, plan: Loaded): PlanRowContrast[] {
  const reports = contractReports(ws);
  return ((plan.fields.scope ?? []) as Row[]).filter((r) => r.target).map((r): PlanRowContrast => {
    const levels = levelsOf(r.levels), minimum = Number(/(\d+(?:[.,]\d+)?)\s*%/.exec(r.minimum ?? '')?.[1]?.replace(',', '.')) || undefined;
    const t = k.byId.get(r.target);
    const found: Record<TestLevel, number> = { unit: 0, integration: 0, contract: 0, e2e: 0 };
    if (!t) return { target: r.target, levels, found, missing: levels, ...(minimum ? { minimum } : {}), unknown: true };
    const tests: LiveTest[] = t.type === 'service' ? (g ? serviceTests(ws, g, t.id) : []) : t.anchors?.length ? liveOf(ws, k, g, t).tests : [];
    for (const f of tests) {
      const n = f.cases.length || f.count;
      if (/contract|pact/i.test(`${f.file} ${f.title ?? ''}`)) found.contract += n;
      else found[f.level === 'e2e' || f.level === 'integration' ? f.level : 'unit'] += n;
    }
    // its contracts tested against an env: each operation sent of a contract below it, or that its service answers
    for (const r of reports) {
      const c = k.byId.get(r.cases[0]?.contract ?? ''), below = c && (c.parent === t.id || ancestors(k, c.id).some((x) => x.id === t.id));
      if (c) found.contract += r.cases.filter((x) => x.status !== 'skipped' && (below || ((c.fields.operations ?? []) as Row[]).some((op) => op.service === t.id && String(op.method).toUpperCase() === x.method && op.path === x.path))).length;
    }
    // the flows that prove it: below it, or the ones its use cases name, wherever they live
    const cited = new Set(((t.fields.usecases ?? []) as Row[]).map((u) => u.flow).filter(Boolean));
    found.e2e += k.pieces.filter((x) => x.type === 'flow' && (x.parent === t.id || ancestors(k, x.id).some((a) => a.id === t.id) || cited.has(x.id))).length;
    const coverage = pieceCoverage(ws, k, g, t);
    return { target: r.target, levels, found, missing: levels.filter((l) => !found[l]), ...(coverage ? { coverage } : {}), ...(minimum ? { minimum } : {}), ...(minimum && coverage ? { below: (pct(coverage) ?? 0) < minimum } : {}) };
  });
}
