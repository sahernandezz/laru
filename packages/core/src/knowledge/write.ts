/**
 * Writing by fields. `knowledgeWrite` validates, places the file in its container's folder and renders
 * deterministic Markdown; a piece with an error never reaches disk. `knowledgeShape` is what the AI reads
 * before writing: the fields, their limits and a worked example, with headings in the docs language.
 */
import { cacheOf, sha1, statKey } from '../cache.ts';
import { loadExtraction } from '../extract.ts';
import { checkFlowSpec, messagesOf, type FlowCheck } from '../flows.ts';
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { onMap, type Graph } from '../graph.ts';
import type { Workspace } from '../workspace.ts';
import { documentNote, endpointIn, type DocNote } from './lint.ts';
import { sheetNote } from './sheet.ts';
import { renderPiece, type FieldValue, type Piece, type Row } from './piece.ts';
import { agreementPath, anchorResolver, containerOf, DOCS_DIR, fingerprint, freshness, loadKnowledge, type Freshness, type Knowledge, type Loaded } from './store.ts';
import { folderFor, isContainer, OWN_FOLDER, STANDARD, type Lang, type PieceType } from './standard.ts';
import { EXAMPLE_ES } from './standard-es.ts';
import { validatePiece, type Issue } from './validate.ts';
import { coverage, endpointsWithoutContract, evaluateConventions, movedOnMap, undocumented } from './coverage.ts';
import { unmigrated } from '../migrations.ts';
import { deliveryOf } from '../pipelines.ts';
import { flagsOf } from '../flags.ts';
import { testPlanContrast } from './testplan.ts';
import { loadContrast } from './loadplan.ts';
import { traceability } from './traceability.ts';
import { authMismatches } from './security.ts';
import { sloContrast } from './slo.ts';
import { isRunbook, postmortemActions, runbookCheck } from './operate.ts';
import { architectureOf } from '../quality.ts';
import { gaps } from '../gaps.ts';
import { coveragePass, pct } from '../codecoverage.ts';
import { E2E_GUIDE, E2E_RULES } from './e2e.ts';
import { writeAgentFiles } from '../init.ts';
import { DIAGRAM_STANDARDS } from '@laru/diagrams';

export const docsLang = (ws: Workspace): Lang => (ws.docsLanguage === 'es' ? 'es' : 'en');
export const slugify = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '') || 'piece';

/** What exists, for reference checks: every piece, every node of the map, and what this same write adds. */
function knownIds(k: Knowledge, g: Graph | null, extra: string[] = []) {
  const ids = new Set<string>([...k.byId.keys(), ...(g ? g.nodes.keys() : []), ...extra]);
  return {
    exists: (id: string) => ids.has(id),
    ...(g ? { endpoint: endpointIn(g) } : {}),
    // Same prefix, and a shared start of at least four letters: `svc:files` → `svc:file-service`.
    suggest: (id: string) => {
      const [pre, rest = ''] = id.split(':');
      const head = rest.slice(0, 4);
      return [...ids].filter((x) => x.startsWith(pre + ':') && x !== id && (x.includes(rest) || (head.length === 4 && x.slice(pre.length + 1).startsWith(head)))).slice(0, 3);
    },
  };
}

/** How a class of diagram is drawn, as the agent needs it before writing one: its dialect, its shapes, its rules and a template. */
function drawn(kind: string) {
  const d = (DIAGRAM_STANDARDS as Record<string, (typeof DIAGRAM_STANDARDS)[keyof typeof DIAGRAM_STANDARDS] | undefined>)[kind];
  return d ? [{ kind, label: d.label, question: d.question, dialect: d.dialect, legend: d.legend.map((l) => `${l.shape}: ${l.means}`), rules: d.rules.map((r) => `${r.severity}: ${r.text}`), maxNodes: d.maxNodes, template: d.template }] : [];
}

/** How every piece is written: as long as it needs, every claim checkable. */
const WRITING = 'No size limits: write all it takes to be correct and complete, and structure it (headings, steps, tables, diagrams) when it grows. Every claim must be checkable: name the code, the endpoint (`GET /path`), the table, the topic or the flow, and Laru checks it against the map. No filler or vague words (probably, etc., as needed, TODO).';
const DIAGRAM_RULE = 'The suggested diagrams are a starting point, not a limit: draw any class of the catalogue, in any section (or in «Diagramas»), whenever it explains the case better than text. A derived class is computed by Laru from the map: written by hand it drifts. knowledge_shape with `diagram: <class>` gives how a class of the catalogue is drawn.';
/** Every class Laru draws, one line each: what it answers and who draws it. */
const CATALOGUE = Object.entries(DIAGRAM_STANDARDS).map(([kind, d]) => ({ kind, label: d.label, question: d.question, ...(d.origin === 'derived' ? { derived: true } : {}) }));
/** How one class of the catalogue is drawn, for `knowledge_shape` asked about a diagram. */
export const diagramShape = (kind: string) => drawn(kind)[0] ?? null;

export function knowledgeShape(ws: Workspace, type: PieceType, withExample = true) {
  const std = STANDARD[type];
  if (!std) return null;
  const lang = docsLang(ws);
  const ex = lang === 'es' && EXAMPLE_ES[type] ? { ...std.example, ...EXAMPLE_ES[type] } : std.example;
  const example: Piece = { id: `${std.prefix}:${slugify(ex.title)}`, type, kind: ex.kind, title: ex.title, status: ex.status, summary: ex.summary, anchors: ex.anchors, meta: ex.meta as Piece['meta'], relations: ex.relations as Piece['relations'], fields: ex.fields as Record<string, FieldValue> };
  return {
    type, prefix: `${std.prefix}:`, question: std.question[lang], livesIn: std.livesIn, kinds: std.kinds, statuses: std.statuses, anchors: std.anchors, stage: std.stage,
    meta: std.meta?.map((m) => ({ ...m, hint: lang === 'es' && m.hintEs ? m.hintEs : m.hint, hintEn: m.hint })), expects: std.expects, folder: isContainer(type) ? `${std.folder}/<slug>/${type}.md` : OWN_FOLDER.includes(type) ? `${std.folder}/<slug>/${type}.md` : `${std.folder}/<slug>.md`,
    fields: std.fields.map((f) => ({ name: f.name, heading: f.label[lang], type: f.type, required: Boolean(f.required), hint: lang === 'es' && f.hintEs ? f.hintEs : f.hint, hintEs: f.hintEs, hintEn: f.hint, diagram: f.diagram, suggested: f.kinds, minWords: f.minWords, ref: f.ref, columns: f.columns?.map((c) => ({ name: c.name, heading: c.label[lang], required: Boolean(c.required), enum: c.enum, ref: c.ref, date: c.date })) })),
    writing: WRITING,
    diagrams: { rule: DIAGRAM_RULE, suggested: (std.diagrams ?? []).flatMap((k) => drawn(k)), catalogue: CATALOGUE },
    ...(type === 'flow' ? { standard: { guide: E2E_GUIDE.id, rules: E2E_RULES } } : {}),
    ...(withExample ? { example: { input: { ...example, in: type === 'application' ? undefined : `<${std.livesIn[0]} id>` }, markdown: renderPiece(example, lang) } } : {}),
  };
}

export interface WriteInput {
  type: PieceType;
  id?: string;
  /** the container it lives in; omitted when updating an existing piece */
  in?: string;
  title: string;
  kind?: string;
  status?: string;
  summary: string;
  owner?: string;
  anchors?: string[];
  meta?: Piece['meta'];
  relations?: Piece['relations'];
  fields: Record<string, FieldValue>;
}
export interface WriteResult { ok: boolean; id: string; path?: string; issues: Issue[]; /** how complete the piece is and what it owes */ note?: DocNote; /** the decisions this one, accepted, superseded */ superseded?: string[] }

/**
 * `strict`, for the agent (knowledge_write, `laru docs write`): what a diagram's own standard calls an error, a diagram of a
 * class its section does not take, and a note under the workspace's `policies.documento` are refused, not warned about.
 */
export function knowledgeWrite(ws: Workspace, input: WriteInput, g: Graph | null = null, opts: { dryRun?: boolean; batch?: string[]; strict?: boolean } = {}): WriteResult {
  const k = loadKnowledge(ws);
  const std = STANDARD[input.type];
  if (!std) return { ok: false, id: input.id ?? '', issues: [{ level: 'error', at: 'type', key: 'unknown-type', message: `types are ${Object.keys(STANDARD).join(', ')}` }] };
  const id = input.id ?? (input.type === 'application' ? `app:${ws.app}` : `${std.prefix}:${slugify(input.title)}`);
  const existing = k.byId.get(id);
  const parentId = input.type === 'application' ? null : input.in ?? existing?.parent ?? null;
  const parent = parentId ? containerOf(k, parentId) : null;
  const issues: Issue[] = [];
  if (parentId && !parent) issues.push({ level: 'error', at: 'in', key: 'unknown-ref', message: k.byId.has(parentId) ? `"${parentId}" is a facet; pieces live in containers` : `"${parentId}" is not a documented container; write it first`, params: { id: parentId } });
  if (existing && existing.type !== input.type) issues.push({ level: 'error', at: 'id', key: 'duplicate-id', message: `"${id}" is already a ${existing.type}` });
  if (existing && input.in && existing.parent !== input.in) issues.push({ level: 'error', at: 'in', key: 'use-move', message: `"${id}" lives in ${existing.parent}; moving it is \`laru move\`, not a write` });
  // one working agreement in force per workspace: another is deprecated first (or this one is written deprecated)
  // and each person keeps one file: another id, whatever its status, would be written over the one they have
  const held = input.type === 'agreement' && k.pieces.find((p) => p.type === 'agreement' && p.path === agreementPath(ws) && p.id !== id);
  if (held) issues.push({ level: 'error', at: 'id', key: 'agreement-one', message: `you already have a working agreement here, ${held.id}: update that one (with its id); writing another would replace it`, params: { id: held.id } });
  const rival = !held && input.type === 'agreement' && input.status !== 'deprecated' && k.pieces.find((p) => p.type === 'agreement' && p.status !== 'deprecated' && p.id !== id);
  if (rival) issues.push({ level: 'error', at: 'type', key: 'agreement-one', message: `this workspace already has a working agreement in force, ${rival.id}: update that one, or mark it deprecated first`, params: { id: rival.id } });
  // An accepted decision keeps what it decided; where it stands today (compliance, anchors, relations, owner) keeps up, and
  // a section it left empty is filled. What it decided changes reopened (written `proposed`, then accepted again) or with a
  // new decision that supersedes it.
  if (existing?.type === 'decision' && existing.status === 'accepted' && input.status !== 'proposed') {
    const was = decided(existing), now = decided(input);
    const at = Object.keys(was).find((f) => reads(was[f]) && reads(was[f]) !== reads(now[f])) ?? (['accepted', 'superseded'].includes(input.status ?? 'accepted') ? undefined : 'status');
    if (at) issues.push({ level: 'error', at, key: 'immutable', params: { id }, message: `an accepted decision keeps what it decided (${at} would change): to change it, reopen it (write it \`proposed\` with the change, and \`accepted\` again once its text is final), or, for a change of mind, write a new decision with \`meta.supersedes: ${id}\`; once that one is accepted, Laru marks this one superseded. Its compliance, anchors, relations and owner do change, and so does a section it left empty.` });
  }

  // A decision is numbered when it is created: in order, never reused (a deleted file leaves its number spent in git, not here).
  let meta = input.meta;
  if (input.type === 'decision') {
    const used = k.pieces.filter((x) => x.type === 'decision' && x.id !== id).map((x) => String(x.meta?.number ?? '')).filter(Boolean);
    const given = meta?.number ? String(meta.number) : existing?.meta?.number ? String(existing.meta.number) : '';
    if (given && used.includes(given)) issues.push({ level: 'error', at: 'number', key: 'duplicate-number', message: `${given} is already taken by another decision`, params: { number: given } });
    const next = Math.max(0, ...used.map((n) => Number(n.match(/^DEC-(\d+)$/)?.[1] ?? 0))) + 1;
    meta = { ...meta, number: given || `DEC-${String(next).padStart(4, '0')}` };
  }
  const piece: Piece = {
    id, type: input.type, kind: input.kind, title: input.title?.trim() ?? '', status: input.status ?? existing?.status ?? (std.statuses.includes('proposed') ? 'proposed' : 'draft'),
    summary: input.summary?.trim() ?? '', owner: input.owner, anchors: input.anchors?.length ? input.anchors : undefined, meta, relations: input.relations, fields: input.fields ?? {},
  };
  const known = knownIds(k, g, [id, ...(opts.batch ?? [])]);
  issues.push(...validatePiece(piece, { ...known, parent: input.type === 'application' ? null : parent ?? (parentId ? undefined : null), resolveAnchor: anchorResolver(ws) }));
  if (opts.strict) {
    for (const i of issues) if (i.key.startsWith('diagram-') && i.params?.severity === 'error') i.level = 'error';
    const min = ws.policies?.documento, note = documentNote(piece, known).score;
    if (min !== undefined && note < min) issues.push({ level: 'error', at: 'note', key: 'policy-documento', message: `the document's note would be ${note} and this workspace asks at least ${min}: fill what the warnings say it owes`, params: { note, min } });
  }
  if (issues.some((i) => i.level === 'error')) return { ok: false, id, issues };
  // a contract written for a service says which of that service's endpoints are still in no contract: the scan is not done
  if (piece.type === 'contract' && g) {
    const left = endpointsWithoutContract(g, [...k.pieces.filter((x) => x.id !== id), piece]);
    for (const svc of new Set(((piece.fields.operations ?? []) as Row[]).map((o) => o.service).filter(Boolean))) {
      const eps = left.get(svc) ?? [];
      if (eps.length) issues.push({ level: 'warning', at: 'fields.operations', key: 'service-endpoints-uncovered', message: `${svc} still has ${eps.length} endpoints in no contract: ${eps.map((e) => e.name).join(', ')}. Write each as an operation, here or in the contract it belongs to`, params: { service: svc, count: eps.length, endpoints: eps.map((e) => e.name).join(', ') } });
    }
  }

  if (piece.anchors?.length) { const fp = fingerprint(ws, piece.anchors); piece.verified = { fingerprint: fp.fingerprint, commits: fp.commits, at: new Date().toISOString().slice(0, 10) }; }
  const path = existing?.path ?? pathFor(ws, k, piece, parentId);
  // what an accepted decision supersedes stops ruling: superseded, as it was written
  const replaced = piece.type === 'decision' && piece.status === 'accepted'
    ? [meta?.supersedes ?? []].flat().map((r) => k.byId.get(r)).filter((x): x is Loaded => x?.type === 'decision' && x.id !== id && ['accepted', 'proposed'].includes(x.status))
    : [];
  if (!opts.dryRun) {
    save(ws, path, piece);
    for (const x of replaced) save(ws, x.path, { ...x, status: 'superseded' });
    if (piece.type === 'application' && !existing) writeFlowGuide(ws);
    // the agent files import the working agreement: written, they point at it at once
    if (piece.type === 'agreement') writeAgentFiles(ws);
  }
  return { ok: true, id, path, issues, note: documentNote(piece, known), ...(replaced.length ? { superseded: replaced.map((x) => x.id) } : {}) };
}

/** Written whole or not at all: a reader never sees half a piece. */
function save(ws: Workspace, path: string, p: Piece) {
  const abs = join(ws.root, path);
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = `${abs}.${process.pid}.tmp`;
  writeFileSync(tmp, renderPiece(p, docsLang(ws)));
  renameSync(tmp, abs);
}

/**
 * Laru's e2e standard as the workspace's own guide, written once the application exists (its first write, or the
 * agent files of a workspace that has one). Never overwritten: the team owns it after.
 */
export function writeFlowGuide(ws: Workspace): string | null {
  const k = loadKnowledge(ws);
  const app = k.pieces.find((p) => p.type === 'application');
  if (!app || k.byId.has(E2E_GUIDE.id)) return null;
  const r = knowledgeWrite(ws, { ...E2E_GUIDE, in: app.id });
  return r.ok ? r.path ?? null : null;
}

/** What a decision decided, by where a write says it: its title, summary, what it supersedes and every section but its compliance. */
const decided = (p: Pick<WriteInput, 'title' | 'summary' | 'meta' | 'fields'>): Record<string, unknown> =>
  ({ title: p.title, summary: p.summary, supersedes: p.meta?.supersedes, ...Object.fromEntries(Object.entries(p.fields ?? {}).filter(([f]) => f !== 'compliance').map(([f, v]) => [`fields.${f}`, v])) });
/** A value as it reads, whatever its spacing or the order of a row's columns: '' when nothing is written. */
const reads = (v: unknown): string => (typeof v === 'string' ? [v] : Array.isArray(v) ? v : [])
  .map((x) => (x && typeof x === 'object' ? Object.entries(x).filter(([, c]) => String(c ?? '').trim()).sort(([a], [b]) => a.localeCompare(b)).map(([c, s]) => `${c}: ${s}`).join('\n') : String(x ?? '')).replace(/\s+/g, ' ').trim())
  .filter(Boolean).join('\n');

function pathFor(ws: Workspace, k: Knowledge, p: Piece, parentId: string | null): string {
  const std = STANDARD[p.type];
  if (p.type === 'application') return join(DOCS_DIR, 'application.md');
  if (p.type === 'agreement') return agreementPath(ws);
  const base = k.byId.get(parentId!)!.dir;
  const slug = p.id.split(':')[1];
  if (isContainer(p.type)) return join(base, std.folder, slug, `${p.type}.md`);
  if (OWN_FOLDER.includes(p.type)) return join(base, folderFor(p, k.byId.get(parentId!)!.type), slug, `${p.type}.md`);
  let file = join(base, std.folder, `${slug}.md`);
  for (let n = 2; existsSync(join(ws.root, file)) && !k.pieces.some((x) => x.path === file && x.id === p.id); n++) file = join(base, std.folder, `${slug}-${n}.md`);
  return file;
}

/** Re-anchors a piece to the code as it is now: the reviewer says it is still true. */
export function verifyPiece(ws: Workspace, id: string): WriteResult {
  const k = loadKnowledge(ws);
  const p = k.byId.get(id);
  if (!p) return { ok: false, id, issues: [{ level: 'error', at: 'id', key: 'unknown-ref', message: `no piece "${id}"` }] };
  if (!p.anchors?.length) return { ok: false, id, issues: [{ level: 'error', at: 'anchors', key: 'no-anchors', message: 'this piece has no code anchors to verify' }] };
  const fp = fingerprint(ws, p.anchors);
  const updated: Piece = { ...p, verified: { fingerprint: fp.fingerprint, commits: fp.commits, at: new Date().toISOString().slice(0, 10) } };
  writeFileSync(join(ws.root, p.path), renderPiece(updated, docsLang(ws)));
  return { ok: true, id, path: p.path, issues: [] };
}

export interface CheckResult { issues: Array<Issue & { path: string; id?: string; block: 'structure' | 'contrast' | 'policy' }>; pieces: number; stale: string[] }
const BLOCK = (key: string): 'structure' | 'contrast' =>
  /^(stale|unverified|coverage|convention-violated|flow-|anchor-empty|unknown-repo)/.test(key) ? 'contrast' : 'structure';

/**
 * A check at a size a person and an agent can read, whatever the workspace: the first `max` issues, errors first, and
 * the first `max` stale pieces, with how many were left out and of which kinds. `laru check --json` gives it whole.
 */
export function checkDigest(r: CheckResult, max = 50) {
  const issues = [...r.issues].sort((a, b) => Number(b.level === 'error') - Number(a.level === 'error'));
  const left = issues.slice(max), kinds: Record<string, number> = {};
  for (const i of left) kinds[i.key] = (kinds[i.key] ?? 0) + 1;
  const errors = r.issues.filter((i) => i.level === 'error').length;
  return {
    pieces: r.pieces, errors, warnings: r.issues.length - errors, issues: issues.slice(0, max), stale: r.stale.slice(0, max),
    ...(left.length || r.stale.length > max ? { omitted: { issues: left.length, kinds, stale: Math.max(0, r.stale.length - max), whole: 'laru check --json' } } : {}),
  };
}

/**
 * What documenting the whole application still owes, section by section of Laru in the order to write them, read from a
 * check: what `knowledge_todo` hands the agent so that no section is left undocumented. Done only when it is empty.
 */
export function todoOf(r: CheckResult, g: Graph | null, k: Pick<Knowledge, 'pieces'>): string {
  if (!k.pieces.some((p) => p.type === 'application')) return 'Nothing is documented yet. Start with the application («Resumen»): knowledge_shape application, then knowledge_write; then run knowledge_todo again.';
  const of = (key: string) => r.issues.filter((i) => i.key === key);
  const front = (id?: string) => ['web', 'mobile'].includes(g?.nodes.get(id ?? '')?.kind ?? '');
  const write = (i: CheckResult['issues'][number]) => `- ${i.id}: knowledge_write type ${i.params?.type}, id ${i.id}`;
  const said = (i: CheckResult['issues'][number]) => `- ${i.id}: ${i.message}`;
  const undocumented = of('undocumented'), coverage = of('coverage');
  // flows are played in a browser or on a phone: an application with flows has a front, and a map without one starts at a backend
  const fronts = [...(g?.nodes.values() ?? [])].some((n) => n.type === 'service' && ['web', 'mobile'].includes(n.kind ?? ''));
  const noFront = g && !fronts && k.pieces.some((p) => p.type === 'flow')
    ? ['- No front in the map, yet its flows are played in a browser or on a phone: declare the service people open with `kind: web` (or `mobile`) in laru.yaml (`services: { <name>: { kind: web } }`), then map_refresh. The map starts from it and «Clientes» lists it.'] : [];
  const sections: Array<[string, string[]]> = [
    ['The map «Mapa y estado»', noFront],
    ['Projects «Proyectos»', undocumented.filter((i) => i.params?.type === 'project').map(write)],
    ['Services, stores and external systems «Mapa y estado»', undocumented.filter((i) => i.params?.type !== 'project' && !front(i.id)).map(write)],
    ['Fronts «Clientes»', undocumented.filter((i) => front(i.id)).map(write)],
    ['The application\'s pieces «Piezas» (what each stage still lacks)', coverage.filter((i) => i.id?.startsWith('app:')).map(said)],
    ['Modules, processes and services: their stages, scenarios and flows «Módulos», «Escenarios y flujos»', coverage.filter((i) => !i.id?.startsWith('app:')).map(said)],
    ['Contracts «Interfaces»', of('endpoint-without-contract').map(said)],
    ['Required sections left empty', of('required').map((i) => `- ${i.id}: ${i.at}`)],
    ['Diagrams that do not draw', of('diagram-draw').map((i) => `- ${i.id} ${i.at}: ${i.message}`)],
    ['Stale pieces (their code changed)', r.stale.map((id) => `- ${id}: code_changes, update it, then knowledge_verify`)],
    ['Errors', r.issues.filter((i) => i.level === 'error' && i.key !== 'diagram-draw').map((i) => `- ${i.id ?? i.path} ${i.at}: ${i.message}`)],
  ];
  const owed = sections.filter(([, lines]) => lines.length);
  if (!owed.length) return 'Nothing left to document: every project, service, store, external system, front, module, stage, contract and diagram of the application is covered.';
  return [
    'Documenting the application still owes this, by section of Laru, in the order to write it:',
    ...owed.flatMap(([title, lines]) => ['', `## ${title}`, ...lines]),
    '',
    'Done only when this says nothing is left: run knowledge_todo again after writing. What only the person knows (the plan, their working agreement) you ask them, never invent.',
  ].join('\n');
}

/** Every file under a folder with its stat key, sorted; none when there is no folder. */
const filesUnder = (dir: string, keep: (f: string) => boolean = () => true) => {
  let names: string[];
  try { names = (readdirSync(dir, { recursive: true }) as string[]).filter(keep).sort(); } catch { return []; /* no such folder */ }
  return names.map((f) => { try { return `${f}:${statKey(join(dir, f))}`; } catch { return `${f}:gone`; /* removed while listed */ } });
};

/**
 * Everything `laru check` reports: errors fail CI, warnings do not. What a piece finds about itself and what a flow's spec
 * finds are kept between runs (indexes of `cache.ts`) with the key of what they depend on: for a piece, its file, its
 * container, every id it can name (pieces and the map's nodes) and the code its anchors read; for a flow's spec, the
 * flows, specs and support files it can reach, and the mail its last run saw. Coverage and notes, which read runs and
 * envs, are computed every time.
 */
export const checkWorkspace = (ws: Workspace, g: Graph | null): Promise<CheckResult> => coveragePass(() => checkOnce(ws, g));
async function checkOnce(ws: Workspace, g: Graph | null): Promise<CheckResult> {
  const k = loadKnowledge(ws);
  const out: CheckResult['issues'] = k.issues.map((i) => ({ ...i, block: BLOCK(i.key) }));
  // two agreements in force (written by hand, or merged from two branches): which one rules is a guess, so it is an error
  const agreements = k.pieces.filter((p) => p.type === 'agreement' && p.status !== 'deprecated');
  // one in docs/ goes to git, and a working agreement is each person's
  for (const a of k.pieces.filter((p) => p.type === 'agreement' && p.path.startsWith(`${DOCS_DIR}/`))) out.push({ level: 'warning', at: 'path', key: 'agreement-shared', message: `a working agreement in ${DOCS_DIR}/ is shared through git, and each person works their own way: move it to ${agreementPath(ws)}, which git ignores`, path: a.path, id: a.id, block: 'structure' });
  for (const a of agreements.slice(1)) out.push({ level: 'error', at: 'status', key: 'agreement-one', message: `a second working agreement in force, beside ${agreements[0].id}: keep one, mark the other deprecated`, path: a.path, id: a.id, block: 'structure' });
  const known = knownIds(k, g);
  const resolve = anchorResolver(ws);
  const stale: string[] = [];
  const conventions = await evaluateConventions(ws, k);
  const named = sha1([...[...k.byId.keys(), ...(g ? g.nodes.keys() : [])].sort(), ...ws.repos.map((r) => { const ex = loadExtraction(ws, r.name); return `${r.name}:${ex ? sha1(JSON.stringify(ex.tree)) : '-'}`; })].join('\n'));
  // ponytail: a spec that imports a file outside docs/ and support/ is not watched; watch the import graph if that happens
  const reach = sha1([...k.pieces.filter((p) => p.type === 'flow').map((p) => `${p.path}:${statKey(join(ws.root, p.path))}`), ...filesUnder(join(ws.root, DOCS_DIR), (f) => !f.endsWith('.md')), ...filesUnder(join(ws.root, 'support'))].join('\n'));
  const own = cacheOf<{ issues: Issue[]; fresh: Freshness }>(ws, 'check');
  const specs = cacheOf<FlowCheck[]>(ws, 'check-flows');
  for (const p of k.pieces) {
    const parent = p.parent ? containerOf(k, p.parent) : null;
    const key = sha1(`${named}|${statKey(join(ws.root, p.path))}|${parent?.id}:${parent?.type}`);
    let mine = own.get(p.path, key);
    if (!mine) { mine = { issues: validatePiece(p, { ...known, parent, resolveAnchor: resolve }), fresh: freshness(ws, p) }; own.set(p.path, key, mine); }
    // a diagram that does not draw is an error here too, as it is to the agent's write: it never stays in the documentation
    for (const i of mine.issues) out.push({ ...i, level: i.key === 'diagram-draw' ? 'error' : i.level, path: p.path, id: p.id, block: BLOCK(i.key) });
    const f = mine.fresh;
    if (f === 'stale') { stale.push(p.id); out.push({ level: 'warning', at: 'anchors', key: 'stale', message: 'the anchored code changed since this piece was verified: review it, then `laru docs verify`', path: p.path, id: p.id, block: 'contrast' }); }
    if (f === 'unverified') out.push({ level: 'warning', at: 'anchors', key: 'unverified', message: 'never verified against the code: `laru docs verify`', path: p.path, id: p.id, block: 'contrast' });
    if (p.type === 'convention') for (const v of conventions.get(p.id)?.violations ?? []) out.push({ level: 'warning', at: 'fields.check', key: 'convention-violated', message: `${v.file}${v.line ? `:${v.line}` : ''} breaks "${v.rule}"`, path: p.path, id: p.id, block: 'contrast' });
    if (p.type === 'convention') for (const u of conventions.get(p.id)?.unchecked ?? []) out.push({ level: 'warning', at: 'fields.check', key: 'convention-unchecked', message: `"${u.rule}" could not be checked: ${u.reason}`, params: { rule: u.rule, reason: u.reason }, path: p.path, id: p.id, block: 'contrast' });
    if (p.type === 'flow') {
      const skey = sha1(`${reach}|${p.path}|${messagesOf(ws, p.id.replace(/^flow:/, ''))}`);
      let found = specs.get(p.path, skey);
      if (!found) specs.set(p.path, skey, (found = checkFlowSpec(ws, p, k.byId)));
      for (const c of found) out.push({ level: c.level, at: c.line ? `${c.spec}:${c.line}` : c.spec, key: c.key, message: c.message, path: p.path, id: p.id, block: 'contrast' });
    }
    if (['module', 'process', 'application', 'service'].includes(p.type)) {
      for (const c of coverage(ws, k, g, p as Loaded, conventions)) if (c.required && c.state !== 'full') out.push({ level: 'warning', at: `coverage.${c.stage}`, key: 'coverage', message: `${c.stage}: ${c.reasons.map((r) => r.text).join('; ')}`, path: p.path, id: p.id, block: 'contrast' });
    }
  }
  own.save();
  specs.save();
  // Every endpoint of every service is an operation of some contract: one warning per service that still owes some.
  if (g) for (const [svc, eps] of endpointsWithoutContract(g, k.pieces)) {
    out.push({ level: 'warning', at: 'operations', key: 'endpoint-without-contract', message: `${eps.length} endpoints in no contract: ${eps.map((e) => e.name).join(', ')}. Write each as an operation of a contract (knowledge_write, type contract), with its summary, request and response`, params: { service: svc, count: eps.length, endpoints: eps.map((e) => e.name).join(', ') }, path: k.byId.get(svc)?.path ?? svc, id: svc, block: 'contrast' });
  }
  // Every project, service, store and external system of the map has its piece, with the map's id.
  if (g) for (const n of undocumented(g, k)) out.push({ level: 'warning', at: 'id', key: 'undocumented', message: `in the map and not documented: write it with knowledge_write, type ${n.type}, id ${n.id}`, params: { type: n.type }, path: n.id, id: n.id, block: 'contrast' });
  // A piece written under the id its node had before the map read it as another kind: it documents that node until it is
  // written again with the node's id (svc:postgres-replica, now a store, is ds:postgres-replica).
  if (g) for (const [to, p] of movedOnMap(g, k)) {
    const type = g.nodes.get(to)!.type;
    out.push({ level: 'warning', at: 'id', key: 'moved-on-map', message: `the map reads it as a ${type} now, ${to}: write it again as a ${type} with that id (knowledge_write, type ${type}, id ${to}) and delete ${p.id}; until then it documents ${to}`, params: { id: p.id, to, type }, path: p.path, id: p.id, block: 'contrast' });
  }
  // A service, store or external system the map has no node for: its page lives on the map, so no screen shows it until
  // laru.yaml declares it (what the code does not show: a folder of files, a source fetched by hand, a partner's site).
  if (g) for (const p of k.pieces.filter((x) => (x.type === 'service' || x.type === 'datastore' || x.type === 'external') && !onMap(g, x.id))) {
    const name = p.id.replace(/^\w+:/, ''), entry = p.type === 'service' ? `services: ${name}` : `stores: ${name}${p.type === 'external' ? ', external: true' : ''}`;
    out.push({ level: 'warning', at: 'id', key: 'off-map', message: `the map has no ${p.id}, so no screen shows this piece: declare it in laru.yaml (${entry}) and run laru map`, params: { id: p.id, entry }, path: p.path, id: p.id, block: 'contrast' });
  }
  // A data model against the migrations that make the schema: an entity whose table none of them creates.
  if (g) for (const u of unmigrated(g, k)) out.push({ level: 'warning', at: 'fields.entities', key: 'entity-no-migration', message: `${u.entity}: no migration creates its table ${u.table}`, params: { entity: u.entity, table: u.table }, path: u.piece.path, id: u.piece.id, block: 'contrast' });
  // A test plan against what proves it: a level it asks for that nothing proves, a coverage under its minimum.
  for (const tp of k.pieces.filter((p) => p.type === 'test-plan')) for (const r of testPlanContrast(ws, k, g, tp)) {
    for (const l of r.unknown ? [] : r.missing) out.push({ level: 'warning', at: 'fields.scope', key: 'test-plan-level-missing', message: `${r.target}: the plan asks for ${l} tests and ${l === 'e2e' ? 'no flow proves it' : 'its code has none'}`, params: { target: r.target, level: l }, path: tp.path, id: tp.id, block: 'contrast' });
    if (r.below) out.push({ level: 'warning', at: 'fields.scope', key: 'test-plan-below-minimum', message: `${r.target}: its tests run ${pct(r.coverage)}% of its code, under the plan's minimum of ${r.minimum}%`, params: { target: r.target, got: pct(r.coverage) ?? 0, want: r.minimum ?? 0 }, path: tp.path, id: tp.id, block: 'contrast' });
  }
  // A test plan's load rows against their budgets: the last result of a row over its p95 or its error rate.
  for (const tp of k.pieces.filter((p) => p.type === 'test-plan')) for (const r of loadContrast(ws, tp)) for (const m of r.over) {
    const got = m === 'p95' ? r.result?.p95 ?? 0 : r.result?.errorRate ?? 0, want = (m === 'p95' ? r.p95 : r.errors) ?? 0;
    out.push({ level: 'warning', at: 'fields.load', key: 'load-over-budget', message: `${r.target}: under load its ${m === 'p95' ? `p95 is ${got} ms, over the budget of ${want} ms` : `error rate is ${got}%, over the budget of ${want}%`} (laru test load ${r.result?.env})`, params: { target: r.target, metric: m, got, want }, path: tp.path, id: tp.id, block: 'contrast' });
  }
  // An active Spec's criteria against what proves them: its flow failed or has not passed since, or a test naming it fails.
  // No flow, or a flow with no spec, is said already (a required cell, an unknown id, flow-spec-missing): not again here.
  for (const r of traceability(ws, k, (p) => p.type === 'specification' && p.status === 'active')) {
    const why = r.reason && ['flow-failed', 'flow-not-run', 'flow-passed-before'].includes(r.reason.key) ? r.reason : undefined;
    const tests = (r.tests ?? []).filter((t) => t.status === 'failed').map((t) => `${t.file}:${t.line}`).join(', ');
    if (!why && !tests) continue;
    const sp = k.byId.get(r.piece)!;
    out.push({ level: 'warning', at: 'fields.acceptance', key: 'criterion-unproven', message: `"${r.criterion}" is not proven: ${[why?.text, tests && `${tests} fail`].filter(Boolean).join('; ')}`, params: { criterion: r.criterion, flow: r.flow ?? '', why: why?.key ?? '', run: r.run ?? '', tests }, path: sp.path, id: sp.id, block: 'contrast' });
  }
  // What a contract's operations say a caller needs, against what their endpoints' code asks.
  if (g) for (const m of authMismatches(k, g)) out.push({ level: 'warning', at: `fields.operations[${m.row}].auth`, key: 'auth-mismatch', message: `${m.op}: the contract says auth ${m.said} and its code asks ${m.code} (${m.via}): make them agree, in the code or in the contract`, params: { op: m.op, said: m.said, code: m.code, via: m.via }, path: m.contract.path, id: m.contract.id, block: 'contrast' });
  // A runbook against the map and Laru: what it names that no longer exists. A postmortem's actions against what became of them.
  for (const rb of k.pieces.filter(isRunbook)) {
    const gone = runbookCheck(ws, k, g, rb).missing.map((m) => m.name).join(', ');
    if (gone) out.push({ level: 'warning', at: 'fields', key: 'runbook-stale', message: `it names what no longer exists: ${gone}. Bring it to what the map and Laru have now`, params: { list: gone }, path: rb.path, id: rb.id, block: 'contrast' });
  }
  // A postmortem leaves a flow that replays what happened, named as the evidence of the threat it proves.
  const proving = new Set(k.pieces.filter((p) => p.type === 'architecture').flatMap((p) => ((p.fields.threats ?? []) as Row[]).flatMap((r) => String(r.evidence ?? '').split(/[\s,;]+/).map((x) => x.replace(/^\[\[|\]\]$/g, '').trim()))));
  for (const pm of k.pieces.filter((p) => p.type === 'postmortem' && p.status !== 'deprecated')) {
    const flows = ((pm.fields.regression ?? []) as string[]).map(String);
    if (!flows.length) out.push({ level: 'warning', at: 'fields.regression', key: 'postmortem-no-regression', message: 'no flow replays what happened: write a regression flow (an abuse case if it was an attack) and name it in «Regression»', path: pm.path, id: pm.id, block: 'contrast' });
    for (const f of flows.filter((x) => !proving.has(x))) out.push({ level: 'warning', at: 'fields.regression', key: 'postmortem-regression-unlinked', message: `${f} is named by no threat: add it to the «Evidence» of the threat it proves in the threat model`, params: { flow: f }, path: pm.path, id: pm.id, block: 'contrast' });
  }
  for (const pm of k.pieces.filter((p) => p.type === 'postmortem')) for (const a of postmortemActions(ws, k, pm)) {
    if (a.overdue) out.push({ level: 'warning', at: 'fields.actions', key: 'postmortem-action-overdue', message: `"${a.action}" was due on ${a.due} and is not done${a.spec ? ` (${a.link} is ${a.spec})` : ''}`, params: { action: a.action, due: a.due ?? '', ...(a.spec ? { spec: a.link ?? '', state: a.spec } : {}) }, path: pm.path, id: pm.id, block: 'contrast' });
    else if (a.spec && a.spec !== 'done') out.push({ level: 'warning', at: 'fields.actions', key: 'postmortem-action-spec', message: `"${a.action}": ${a.link} ${a.spec === 'missing' ? 'is not written' : `is ${a.spec}, not done`}`, params: { action: a.action, spec: a.link ?? '', state: a.spec }, path: pm.path, id: pm.id, block: 'contrast' });
  }
  // The Architecture piece's dependency rules against the imports of the code: each import that breaks one, and a side that names no file.
  for (const a of architectureOf(ws, k, g)) {
    const p = k.byId.get(a.piece)!;
    for (const r of a.rules) for (const side of ['from', 'to'] as const) if (r[side] && !r.files[side === 'from' ? 0 : 1]) out.push({ level: 'warning', at: `fields.rules[${r.index}].${side}`, key: 'architecture-rule-unresolved', message: `«${r[side]}» names no file of the code: a module, a project, \`repo:path/**\` or a path glob`, params: { value: r[side] }, path: p.path, id: p.id, block: 'contrast' });
    for (const v of a.violations) out.push({ level: 'warning', at: `fields.rules[${v.index}]`, key: 'architecture-rule', message: `${v.file}:${v.line} imports ${v.target}: ${v.kind === 'forbidden' ? `${v.from} must not depend on ${v.to}` : `${v.from} may only depend on ${v.to}`}${v.reason ? ` (${v.reason})` : ''}`, params: { file: `${v.file}:${v.line}`, target: v.target, kind: v.kind, from: v.from, to: v.to, reason: v.reason ?? '' }, path: p.path, id: p.id, block: 'contrast' });
  }
  // Where it is deployed, as the repos' pipelines say, against the environments the infrastructure piece names.
  const infra = k.pieces.find((p) => p.type === 'infrastructure');
  if (infra) for (const e of deliveryOf(ws, k).undocumented) out.push({ level: 'warning', at: 'fields.envs', key: 'pipeline-env-undocumented', message: `a pipeline deploys to ${e} and «${infra.title}» does not name it among its environments`, params: { env: e }, path: infra.path, id: infra.id, block: 'contrast' });
  // The flags the code reads against the «Feature flags» of the Versioning pieces: each warning goes to its project's piece, else the first.
  const versioning = k.pieces.filter((p) => p.type === 'versioning');
  if (versioning.length) {
    const { flags, gone } = flagsOf(g, k), byId = (id: string) => k.byId.get(id) ?? versioning[0];
    const home = (svc?: string) => versioning.find((p) => svc && p.parent === `repo:${g?.nodes.get(svc)?.repo}`) ?? versioning[0];
    for (const f of flags) {
      const services = [...new Set(f.reads.map((r) => r.service))].join(', ');
      if (!f.documented) { const p = home(f.reads[0]?.service); out.push({ level: 'warning', at: 'fields.flags', key: 'flag-undocumented', message: `${services} reads the feature flag ${f.name} and no Versioning piece documents it: add it to «Feature flags» with its purpose, owner and remove-by date`, params: { flag: f.name, services }, path: p.path, id: p.id, block: 'contrast' }); }
      else if (f.overdue) { const p = byId(f.documented.piece); out.push({ level: 'warning', at: 'fields.flags', key: 'flag-overdue', message: `the feature flag ${f.name} was to be removed by ${f.documented.removeBy} and ${services} still reads it`, params: { flag: f.name, date: f.documented.removeBy ?? '', services }, path: p.path, id: p.id, block: 'contrast' }); }
    }
    for (const r of gone) { const p = byId(r.piece); out.push({ level: 'warning', at: 'fields.flags', key: 'flag-gone', message: `the feature flag ${r.flag} is in «Feature flags» and no code reads it any more: remove its row`, params: { flag: r.flag }, path: p.path, id: p.id, block: 'contrast' }); }
  }
  // Each SLO against what the last runs measured, and its load tests: one warning for each aspect it breaks.
  for (const p of k.pieces.filter((x) => x.type === 'infrastructure')) for (const r of sloContrast(ws, k, g, p)) {
    const unit = (a: string) => (a === 'p95' || a === 'p99' ? ' ms' : '%'), most = (a: string) => (a === 'availability' ? 'at least' : 'at most');
    for (const a of r.breached) out.push({ level: 'warning', at: 'fields.slo', key: 'slo-breached', message: `${r.target}: ${a} is ${r.got![a]}${unit(a)} in the last runs, its SLO asks ${most(a)} ${r.want[a]}${unit(a)}`, params: { target: r.target, aspect: a, got: r.got![a] ?? 0, want: r.want[a] ?? 0 }, path: p.path, id: p.id, block: 'contrast' });
    for (const l of r.load ?? []) for (const a of l.breached) {
      const got = l.p95 ?? 0;
      out.push({ level: 'warning', at: 'fields.slo', key: 'slo-breached', message: `${r.target}: ${a} is ${got}${unit(a)} under the load test of ${l.target}, its SLO asks ${most(a)} ${r.want[a]}${unit(a)}`, params: { target: r.target, aspect: a, got, want: r.want[a] ?? 0, load: l.target }, path: p.path, id: p.id, block: 'contrast' });
    }
  }
  // What Laru could not work out here (a version, a coverage, a map read by an older Laru), each with the command that
  // gets it: an agent runs it before relying on what depends on it.
  for (const x of gaps(ws, g)) out.push({ level: 'warning', at: 'gaps', key: 'unmeasured', message: `Laru could not work out ${x.what}: ${x.why}${x.command ? `; \`${x.command}\` gets it` : ''}`, params: { gap: x.key, ...x.params, ...(x.command ? { command: x.command } : {}) }, path: k.byId.get(x.subject)?.path ?? x.subject, id: x.subject, block: 'contrast' });
  // Policies, only when the workspace turns them on: a note under the minimum breaks the check.
  const memo = new Map();
  for (const p of k.pieces) {
    const note = documentNote(p, known).score;
    if (ws.policies?.documento !== undefined && note < ws.policies.documento) out.push({ level: 'error', at: 'note', key: 'policy-documento', message: `the document's note is ${note}, the policy asks ${ws.policies.documento}`, params: { note, min: ws.policies.documento }, path: p.path, id: p.id, block: 'policy' });
    if (ws.policies?.hoja !== undefined && (p.type === 'application' || (p.type === 'module' && p.kind === 'feature'))) {
      const sh = sheetNote(ws, k, g, p, conventions, memo).sheet ?? 100;
      if (sh < ws.policies.hoja) out.push({ level: 'error', at: 'sheet', key: 'policy-hoja', message: `the sheet's note is ${sh}, the policy asks ${ws.policies.hoja}`, params: { note: sh, min: ws.policies.hoja }, path: p.path, id: p.id, block: 'policy' });
    }
  }
  return { issues: out, pieces: k.pieces.length, stale };
}
