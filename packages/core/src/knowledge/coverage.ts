/**
 * Coverage by lifecycle stage, measured as contrasts and never as presence: a contract counts when the
 * extracted endpoints agree with it, an anchor when it finds files, a convention when its check passes.
 * Every reason travels with a stable key and its parameters; English is the default text.
 */
import { normalizePath } from '@laru/detect';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cacheOf, sha1 } from '../cache.ts';
import { specPath } from '../flows.ts';
import { gitOf } from '../folder.ts';
import { readBlobs } from '../git.ts';
import { configStamp, runSemgrep, semgrepConfig, type SemgrepResult } from '../semgrep.ts';
import { loadExtraction } from '../extract.ts';
import { onMap, type Graph } from '../graph.ts';
import type { MapNode } from '../model.ts';
import { stateDir, type Workspace } from '../workspace.ts';
import type { Row } from './piece.ts';
import { anchorResolver, ancestors, childrenOf, freshness, type Knowledge, type Loaded } from './store.ts';
import { DEFAULT_PROFILE, STAGES, type Stage } from './standard.ts';

export type CovState = 'full' | 'part' | 'miss' | 'na';
export interface Reason { key: string; params?: Record<string, string | number>; text: string }
export interface StageCoverage { stage: Stage; state: CovState; required: boolean; reasons: Reason[] }
export interface ConventionResult { id: string; checked: number; violations: Array<{ file: string; line?: number; rule: string }>; /** rules that could not run (Semgrep missing or failing): a skip, never a pass */ unchecked?: Array<{ rule: string; reason: string }> }

const R = (key: string, text: string, params?: Reason['params']): Reason => ({ key, text, params });

/** Files a container's code covers: its anchors, or the whole repo for a project, or everything for the application. */
export function scopeFiles(ws: Workspace, k: Knowledge, p: Loaded): Array<{ repo: string; file: string }> {
  const resolve = anchorResolver(ws);
  if (p.type === 'application') return ws.repos.flatMap((r) => Object.keys(loadExtraction(ws, r.name)?.files ?? {}).map((file) => ({ repo: r.name, file })));
  if (p.type === 'project') { const repo = p.id.slice(5); return Object.keys(loadExtraction(ws, repo)?.files ?? {}).map((file) => ({ repo, file })); }
  return (p.anchors ?? []).flatMap((a) => (resolve(a) ?? []).map((file) => ({ repo: a.split(':')[0], file })));
}

/** `#FileController` owns every method of the class, `#FileController.upload` only that one, `#FileController.upload*` upload and uploadBatch. */
export const symbolMatches = (sym: string | undefined, handler: string) =>
  !sym || (sym.endsWith('*') ? handler.startsWith(sym.slice(0, -1)) : handler === sym || handler.startsWith(sym + '.'));

/** Whether an endpoint belongs to a piece's code: an anchor with `#Symbol` narrows a file shared by several features. */
export function endpointOwner(ws: Workspace, p: Pick<Loaded, 'anchors'>): (repo: string, file: string, handler: string) => boolean {
  const resolve = anchorResolver(ws);
  const rules = (p.anchors ?? []).flatMap((a) => { const sym = a.match(/#([\w.$*]+)$/)?.[1]; return (resolve(a.replace(/#.*$/, '')) ?? []).map((file) => ({ key: `${a.split(':')[0]}:${file}`, sym })); });
  return (repo, file, handler) => rules.some((r) => r.key === `${repo}:${file}` && symbolMatches(r.sym, handler));
}

/** The piece that documents each kind of container the map reads, with the map's own id (`repo:x` is a project). */
const DOCUMENTED_AS: Partial<Record<MapNode['type'], 'project' | 'service' | 'datastore' | 'external'>> = { repository: 'project', service: 'service', datastore: 'datastore', external: 'external' };
/**
 * The map's projects, services, stores and external systems that no piece documents yet: what documenting still owes.
 * A store only the Terraform declares and no code uses is the infrastructure piece's, which lists every resource.
 */
export const undocumented = (g: Graph, k: Pick<Knowledge, 'byId'>) => {
  const moved = movedOnMap(g, k);
  return [...g.nodes.values()].flatMap((n) => {
    const type = DOCUMENTED_AS[n.type];
    if (n.attrs?.source === 'terraform' && !g.inOf(n.id).some((f) => f.p === 'uses')) return [];
    return type && !k.byId.has(n.id) && !moved.has(n.id) ? [{ id: n.id, type }] : [];
  });
};

/**
 * The pieces written under the id a node had before the map read it as another kind, by the node's id now: the
 * documentation of svc:postgres-replica is ds:postgres-replica's once its Dockerfile builds from postgres's image.
 */
export const movedOnMap = (g: Graph, k: Pick<Knowledge, 'byId'>) => new Map([...k.byId.values()].flatMap((p): Array<[string, Loaded]> => { const to = onMap(g, p.id); return to && to !== p.id ? [[to, p]] : []; }));
/** The piece that documents a node: the one with its id, or the one written under the id it had before (movedOnMap). */
export const pieceOn = (g: Graph, k: Pick<Knowledge, 'byId'>, id: string) => k.byId.get(id) ?? movedOnMap(g, k).get(id);
/** The ids a guide names, as the map has them now: a runbook of svc:postgres-replica is ds:postgres-replica's too. */
export const guideNames = (g: Graph | null, x: Pick<Loaded, 'fields'>) => [...JSON.stringify(x.fields).matchAll(/\[\[([^\]]+)\]\]/g)].flatMap((m) => [m[1], (g && onMap(g, m[1])) ?? m[1]]);

/**
 * Each service's endpoints that no contract declares as an operation: what a documentation scan still owes. One its
 * code's OpenAPI file declares, or one that only forwards to others (a gateway's `/api/x/**`, or its route that passes a
 * call on to the same route of a service it calls), has its contract elsewhere; a wildcard route is no operation.
 */
export function endpointsWithoutContract(g: Graph, pieces: Array<Pick<Loaded, 'type' | 'fields'>>): Map<string, MapNode[]> {
  const declared = new Set(pieces.filter((p) => p.type === 'contract').flatMap((c) => ((c.fields.operations ?? []) as Row[]).map((o) => `${o.service} ${String(o.method ?? '').toUpperCase()} ${normalizePath(o.path ?? '')}`)));
  const out = new Map<string, MapNode[]>();
  for (const ep of g.ofType('endpoint')) {
    if (!ep.service || ep.attrs?.contract || String(ep.attrs?.path).endsWith('/**') || g.outOf(ep.id).some((f) => f.p === 'forwards-to')) continue;
    const at = normalizePath(String(ep.attrs?.path));
    const methods = ep.attrs?.method === 'ANY' ? ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] : [String(ep.attrs?.method)];
    if (methods.some((m) => declared.has(`${ep.service} ${m} ${at}`))) continue;
    (out.get(ep.service) ?? out.set(ep.service, []).get(ep.service)!).push(ep);
  }
  return out;
}

/** Conventions that rule over a piece: its own, its ancestors', and its repository's. */
export function conventionsFor(k: Knowledge, p: Loaded): Loaded[] {
  const chain = [...ancestors(k, p.id), p];
  return chain.flatMap((c) => childrenOf(k, c.id).filter((x) => x.type === 'convention'));
}

/**
 * Semgrep runs by what they read and with which PATH: callers asking at once (the Docs page asks for the knowledge and
 * the findings together) share one, and its answer stays for a minute after it ends, so a Semgrep that cannot run is
 * not run again on every call.
 */
const semgrepRuns = new Map<string, { run: Promise<SemgrepResult>; until: number }>();
function semgrepOnce(key: string, files: Map<string, string>, config: string): Promise<SemgrepResult> {
  const now = Date.now();
  for (const [k, r] of semgrepRuns) if (r.until < now) semgrepRuns.delete(k);
  const k = `${key}\0${config}\0${process.env.PATH}`;
  const was = semgrepRuns.get(k);
  if (was) return was.run;
  const e = { run: runSemgrep(files, config), until: Infinity };
  const ended = () => { e.until = Date.now() + 60_000; };
  e.run.then(ended, ended);
  semgrepRuns.set(k, e);
  return e.run;
}

/**
 * Runs every convention's `forbid:`/`require:`/`semgrep:` checks over the files it rules. Kept by the blobs it read and
 * the rules files of the repo it names (an index of `cache.ts`), and the blobs of every convention still to run read
 * with one git process per repo. A result with a rule that could not run is not kept, so installing Semgrep checks it
 * the next time.
 */
export async function evaluateConventions(ws: Workspace, k: Knowledge): Promise<Map<string, ConventionResult>> {
  const out = new Map<string, ConventionResult>();
  const index = cacheOf<ConventionResult>(ws, 'conventions');
  const resolve = anchorResolver(ws);
  const todo: Array<{ c: Loaded; key: string; files: Array<{ repo: string; file: string }>; byRepo: Map<string, string[]> }> = [];
  for (const c of k.pieces.filter((x) => x.type === 'convention' && (x.fields.check as string[] | undefined)?.length)) {
    const owner = c.parent ? k.byId.get(c.parent) : undefined;
    if (!owner) continue;
    const files = c.anchors?.length ? c.anchors.flatMap((a) => (resolve(a) ?? []).map((file) => ({ repo: a.split(':')[0], file }))) : scopeFiles(ws, k, owner);
    const byRepo = new Map<string, string[]>();
    for (const f of files) (byRepo.get(f.repo) ?? byRepo.set(f.repo, []).get(f.repo)!).push(f.file);
    const rulesFiles = (c.fields.check as string[]).flatMap((x) => { const m = x.match(/^semgrep:\s*(.+)$/); return m ? [...byRepo.keys()].map((r) => configStamp(semgrepConfig(m[1].trim(), ws.checkouts[r]))) : []; });
    const key = sha1(JSON.stringify(c.fields.check) + [...byRepo].map(([r, fs]) => `${r}:${fs.map((f) => `${f}=${loadExtraction(ws, r)?.tree[f]}`).join()}`).join('\n') + rulesFiles.join());
    const hit = index.get(c.id, key);
    if (hit) out.set(c.id, hit);
    else todo.push({ c, key, files, byRepo });
  }
  const read = new Map<string, Map<string, string>>();
  for (const repo of new Set(todo.flatMap((t) => [...t.byRepo.keys()]))) {
    const ex = loadExtraction(ws, repo), checkout = ws.checkouts[repo];
    if (!ex || !checkout || !ws.repos.some((r) => r.name === repo)) continue;
    const blobs = new Set(todo.flatMap((t) => (t.byRepo.get(repo) ?? []).map((f) => ex.tree[f]).filter(Boolean)));
    read.set(repo, await readBlobs(checkout, [...blobs], gitOf(ws, repo).env));
  }
  for (const { c, key, files, byRepo } of todo) {
    const rules = (c.fields.check as string[]).map((s) => s.match(/^(forbid|require|semgrep):\s*(.+)$/)).filter(Boolean).map((m) => ({ mode: m![1], arg: m![2].trim(), re: m![1] === 'semgrep' ? undefined : new RegExp(m![2], 'm'), text: m![0] }));
    const result: ConventionResult = { id: c.id, checked: files.length, violations: [] };
    for (const [repo, list] of byRepo) {
      const ex = loadExtraction(ws, repo), blobs = read.get(repo);
      if (!ex || !blobs) continue;
      const sources = new Map<string, string>();
      for (const f of list) {
        const src = blobs.get(ex.tree[f]);
        if (src === undefined) continue;
        sources.set(f, src);
        for (const r of rules) {
          if (!r.re) continue;
          const m = r.re.exec(src);
          if (r.mode === 'forbid' && m) result.violations.push({ file: `${repo}:${f}`, line: src.slice(0, m.index).split('\n').length, rule: r.text });
          if (r.mode === 'require' && !m) result.violations.push({ file: `${repo}:${f}`, rule: r.text });
        }
      }
      // ponytail: a ruleset the registry updates is not run again until the code changes; key on the day if that matters
      for (const r of rules.filter((x) => x.mode === 'semgrep')) {
        const s = await semgrepOnce(`${key}:${repo}`, sources, semgrepConfig(r.arg, ws.checkouts[repo]));
        if ('hits' in s) for (const h of s.hits) result.violations.push({ file: `${repo}:${h.file}`, line: h.line, rule: `${r.text} (${h.rule})` });
        else if (!result.unchecked?.some((u) => u.rule === r.text)) (result.unchecked ??= []).push({ rule: r.text, reason: s.unchecked });
      }
    }
    if (!result.unchecked) index.set(c.id, key, result);
    out.set(c.id, result);
  }
  index.save();
  return out;
}

/** The last result of each flow (error runs, which say nothing about the code, do not count). */
export function lastResults(ws: Workspace): Map<string, { run: string; status: string; at?: string }> {
  const f = join(stateDir(ws), 'runs', 'index.jsonl');
  const out = new Map<string, { run: string; status: string; at?: string }>();
  if (!existsSync(f)) return out;
  for (const l of readFileSync(f, 'utf8').split('\n').filter(Boolean)) { const x = JSON.parse(l); if (x.status !== 'error') out.set(x.flow, { run: x.run, status: x.status, at: x.at }); }
  return out;
}

export type SpecState = 'pending' | 'building' | 'done';
export interface SpecProgress { state: SpecState; reasons: Reason[] }

export type ProofState = 'proven' | 'failing' | 'not-run' | 'no-flow' | 'no-spec';
/**
 * How the flow a criterion names proves it: none named or not written, no spec to play, not run, failing, or passed.
 * A Spec's (`since`, its file) is proven only by a pass after it and that flow last changed.
 */
export function flowProof(ws: Workspace, k: Knowledge, last: ReturnType<typeof lastResults>, criterion: string, flow?: string, since?: string): { state: ProofState; reason?: Reason; run?: string; at?: string } {
  // ponytail: a file's mtime says when it changed, so a checkout or a typo fixed asks for the flow to be played again; a content hash if that bothers
  const changed = (...files: string[]) => Math.max(...files.map((f) => { try { return Math.floor(statSync(join(ws.root, f)).mtimeMs); } catch { return 0; } }));
  const fl = flow ? k.byId.get(flow) : undefined;
  if (!flow) return { state: 'no-flow', reason: R('criterion-no-flow', `"${criterion}" names no flow that proves it`, { criterion }) };
  if (!fl) return { state: 'no-flow', reason: R('flow-missing', `${flow} is not written`, { flow }) };
  const spec = specPath(fl);
  if (!existsSync(join(ws.root, spec))) return { state: 'no-spec', reason: R('flow-no-spec', `${fl.id} has no spec`, { flow: fl.id }) };
  const r = last.get(fl.id.replace(/^flow:/, ''));
  if (!r) return { state: 'not-run', reason: R('flow-not-run', `${fl.id} has not run`, { flow: fl.id }) };
  const ran = { run: r.run, ...(r.at ? { at: r.at } : {}) };
  if (r.status !== 'passed') return { state: 'failing', reason: R('flow-failed', `${fl.id} ${r.status} in run ${r.run}`, { flow: fl.id, run: r.run, status: r.status }), ...ran };
  if (since && (!r.at || Date.parse(r.at) < changed(since, fl.path, spec))) return { state: 'not-run', reason: R('flow-passed-before', `${fl.id} last passed before it or this spec changed: play it again`, { flow: fl.id, run: r.run }), ...ran };
  return { state: 'proven', ...ran };
}

/**
 * Where a specification stands, from what proves it and never from what someone wrote: done when the flow of every
 * criterion passed in a run after the specification and that flow last changed, and every piece it changes is written
 * and not STALE; pending while none of its flows has a spec to play and none of its pieces' code has moved.
 */
export function specProgress(ws: Workspace, k: Knowledge, p: Loaded): SpecProgress {
  const last = lastResults(ws);
  const criteria = (p.fields.acceptance ?? []) as Row[];
  const reasons: Reason[] = [];
  let started = false;
  if (!criteria.length) reasons.push(R('no-criteria', 'No acceptance criterion'));
  for (const c of criteria) {
    const r = flowProof(ws, k, last, c.criterion, c.flow, p.path);
    if (r.state !== 'no-flow' && r.state !== 'no-spec') started = true;
    if (r.reason) reasons.push(r.reason);
  }
  for (const c of (p.fields.changes ?? []) as Row[]) {
    const x = c.piece ? k.byId.get(c.piece) : undefined;
    if (!x) reasons.push(R('piece-missing', `${c.piece} is not written`, { piece: c.piece }));
    else if (freshness(ws, x) === 'stale') { started = true; reasons.push(R('piece-stale', `${x.id} is STALE: its code changed, review it and verify it`, { piece: x.id })); }
  }
  if (!reasons.length) return { state: 'done', reasons: [R('spec-done', criteria.length === 1 ? 'Its criterion is proven by a flow that passed' : `Its ${criteria.length} criteria are proven by flows that passed`, { count: criteria.length })] };
  return { state: started ? 'building' : 'pending', reasons };
}

/** Envs this machine has started: when each was last ready and which services its last up included (from the runtime's state.json). */
function envStates(ws: Workspace): Array<{ env: string; ready?: string; services: string[] }> {
  const dir = join(stateDir(ws), 'envs');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((env) => {
    const f = join(dir, env, 'state.json');
    try { const s = JSON.parse(readFileSync(f, 'utf8')); return [{ env, ready: s.lastReadyAt as string | undefined, services: Object.keys(s.built ?? {}) }]; } catch { return []; }
  });
}

export function coverage(ws: Workspace, k: Knowledge, g: Graph | null, p: Loaded, conventions?: Map<string, ConventionResult>, today = new Date().toISOString().slice(0, 10)): StageCoverage[] {
  const profile = { ...DEFAULT_PROFILE, ...(ws.profile ?? {}) };
  const required = new Set<Stage>(profile[p.kind ?? p.type] ?? profile[p.type] ?? []);
  const facets = childrenOf(k, p.id);
  const of = (t: string) => facets.filter((f) => f.type === t);
  const files = p.type === 'module' || p.type === 'service' ? scopeFiles(ws, k, p) : [];
  const fileSet = new Set(files.map((f) => `${f.repo}:${f.file}`));

  const stage = (s: Stage): StageCoverage => {
    const req = required.has(s);
    const done = (state: CovState, reasons: Reason[]): StageCoverage => ({ stage: s, state: !req && state === 'miss' ? 'na' : state, required: req, reasons: !req && state === 'miss' ? [R('not-required', 'Not required for this class')] : reasons });
    switch (s) {
      case 'plan': {
        const plans = of('plan');
        if (!plans.length) return done('miss', [R('no-pieces', 'No plan', { pieces: 'plan' })]);
        const overdue = plans.flatMap((pl) => ((pl.fields.milestones ?? []) as Row[]).filter((m) => m.done !== 'yes' && m.date && m.date < today));
        return overdue.length ? done('part', overdue.map((m) => R('milestone-overdue', `"${m.milestone}" was due on ${m.date}`, { milestone: m.milestone, date: m.date }))) : done('full', [R('milestones-ok', 'No milestone overdue')]);
      }
      case 'design': {
        const contracts = of('contract'), models = of('data-model'), decisions = of('decision');
        if (!contracts.length && !models.length && !decisions.length) return done('miss', [R('no-pieces', 'No contract, data model or decision', { pieces: 'contract, data-model, decision' })]);
        const reasons: Reason[] = [];
        if (g) {
          for (const c of contracts) for (const op of (c.fields.operations ?? []) as Row[]) {
            const svc = op.service?.replace(/^svc:/, '');
            const hit = g.outOf(`svc:${svc}`).some((f) => f.p === 'exposes' && g.nodes.get(f.o)?.attrs?.method === op.method && normalizePath(String(g.nodes.get(f.o)?.attrs?.path)) === normalizePath(op.path));
            if (!hit) reasons.push(R('contract-missing-in-code', `${op.method} ${op.path} is in ${c.id} but not in the code`, { op: `${op.method} ${op.path}`, contract: c.id }));
          }
          if (contracts.length && fileSet.size) {
            const declared = new Set(contracts.flatMap((c) => ((c.fields.operations ?? []) as Row[]).map((o) => `${o.method} ${normalizePath(o.path)}`)));
            const owns = endpointOwner(ws, p);
            for (const ep of g.ofType('endpoint')) {
              if (!ep.anchor || !owns(ep.anchor.repo, ep.anchor.path, String(ep.attrs?.handler ?? '')) || ep.attrs?.contract) continue;
              if (!declared.has(`${ep.attrs?.method} ${normalizePath(String(ep.attrs?.path))}`)) reasons.push(R('endpoint-without-contract', `${ep.name} is in the code but in no contract`, { op: String(ep.name) }));
            }
          }
          for (const m of models) for (const e of (m.fields.entities ?? []) as Row[]) if (e.table && !g.nodes.has(`tbl:${e.table}`)) reasons.push(R('table-missing', `Table ${e.table} is declared but not found in the code`, { table: e.table }));
        }
        if (reasons.length) return done('part', reasons);
        return done('full', [R('design-ok', `${contracts.length + models.length + decisions.length} design pieces agree with the code`, { count: contracts.length + models.length + decisions.length })]);
      }
      case 'build': {
        if (p.type !== 'module' && p.type !== 'service' && p.type !== 'project' && p.type !== 'application') return done('miss', []);
        const rules = conventionsFor(k, p);
        const failing = rules.filter((c) => (conventions?.get(c.id)?.violations.length ?? 0) > 0);
        const unchecked = rules.filter((c) => conventions?.get(c.id)?.unchecked?.length);
        if ((p.type === 'module' || p.type === 'service') && !p.anchors?.length) return done('miss', [R('no-anchors', 'No code anchored')]);
        if ((p.type === 'module' || p.type === 'service') && !files.length) return done('part', [R('anchors-empty', 'The anchors find no file')]);
        if (failing.length || unchecked.length) return done('part', [...failing.map((c) => R('convention-fails', `${c.title}: ${conventions!.get(c.id)!.violations.length} violations`, { id: c.id, title: c.title, count: conventions!.get(c.id)!.violations.length })),
          ...unchecked.map((c) => { const u = conventions!.get(c.id)!.unchecked![0]; return R('convention-unchecked', `${c.title}: ${u.rule} could not be checked (${u.reason})`, { id: c.id, title: c.title, rule: u.rule, reason: u.reason }); })]);
        return done('full', [R('build-ok', `${files.length ? `${files.length} files anchored` : 'Code in place'}${rules.length ? `, ${rules.length} conventions apply` : ''}`, { files: files.length, conventions: rules.length })]);
      }
      case 'test': {
        // A test plan covers what its scope names, wherever the plan lives.
        const plans = k.pieces.filter((x) => x.type === 'test-plan' && (x.parent === p.id || ((x.fields.scope ?? []) as Row[]).some((r) => r.target === p.id)));
        // Flows anywhere below count: an application is tested by the flows of its modules and processes.
        // and the ones its use cases point at, wherever they live (the upload flows are in the process, and prove the upload module)
        const cited = new Set(((p.fields.usecases ?? []) as Row[]).map((r) => r.flow).filter(Boolean));
        const flows = k.pieces.filter((x) => x.type === 'flow' && (x.parent === p.id || ancestors(k, x.id).some((a) => a.id === p.id) || cited.has(x.id)));
        if (!plans.length && !flows.length) return done('miss', [R('no-pieces', 'No test plan or flow', { pieces: 'test-plan, flow' })]);
        if (!flows.length) return done('part', [R('no-pieces', 'No flow', { pieces: 'flow' })]);
        // Tested means: every flow below has a spec and its last run passed (or was cached from a pass).
        const last = lastResults(ws);
        const reasons: Reason[] = [];
        for (const fl of flows) {
          const slug = fl.id.replace(/^flow:/, '');
          const r = last.get(slug);
          if (!existsSync(join(ws.root, specPath(fl)))) reasons.push(R('flow-no-spec', `${fl.id} has no spec`, { flow: fl.id }));
          else if (!r) reasons.push(R('flow-not-run', `${fl.id} has not run`, { flow: fl.id }));
          else if (r.status !== 'passed') reasons.push(R('flow-failed', `${fl.id} ${r.status} in run ${r.run}`, { flow: fl.id, run: r.run, status: r.status }));
        }
        if (reasons.length) return done('part', reasons);
        return done('full', [R('flows-green', `${flows.length} flows passed in their last run`, { count: flows.length })]);
      }
      case 'deploy': {
        if (!['application', 'service', 'datastore', 'external'].includes(p.type)) return done('miss', []);
        const envs = envStates(ws);
        if (!envs.length) return done('miss', [R('no-envs', 'No env has been started: laru env init, then laru up')]);
        const name = p.type === 'application' ? null : p.id.slice(p.id.indexOf(':') + 1);
        const mine = name ? envs.filter((e) => e.services.includes(name)) : envs;
        if (!mine.length) return done('miss', [R('not-in-env', `${name} is in no env`, { name: name! })]);
        const ready = mine.filter((e) => e.ready).sort((a, b) => b.ready!.localeCompare(a.ready!));
        if (!ready.length) return done('part', [R('env-not-ready', `${mine.map((e) => e.env).join(', ')} never reached ready`, { envs: mine.map((e) => e.env).join(', ') })]);
        return done('full', [R('env-ready', `Ready in ${ready[0].env} at ${ready[0].ready}`, { env: ready[0].env, at: ready[0].ready!.slice(0, 16).replace('T', ' ') })]);
      }
      case 'operate': {
        const targets = p.type === 'application' && g ? [...g.ofType('service'), ...g.ofType('datastore')].map((n) => n.id) : ['service', 'datastore', 'external'].includes(p.type) ? [p.id] : [];
        if (!targets.length) return done('miss', []);
        // Operating it is written as a runbook, a guide that names it (`[[ds:kafka]]`): there is no piece type of its own for that.
        const named = new Set(k.pieces.filter((x) => x.type === 'guide').flatMap((x) => guideNames(g, x)));
        const covered = targets.filter((t) => named.has(t));
        const missing = targets.filter((t) => !covered.includes(t));
        if (!covered.length) return done('miss', [R('operate-guide-missing', `No runbook for ${missing.join(', ')}`, { list: missing.join(', ') })]);
        return missing.length ? done('part', [R('operate-guide-missing', `No runbook for ${missing.join(', ')}`, { list: missing.join(', ') })]) : done('full', [R('operate-guides-ok', `${covered.length} runbooks`, { count: covered.length })]);
      }
    }
  };
  return STAGES.map(stage);
}
