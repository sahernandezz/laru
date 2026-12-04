/**
 * The last passing evidence of each flow, kept in the workspace (`evidence/<flow>/`) so that git shares it with the
 * team: its story's trace, video, screenshots and short cases, and the run's events of that flow. The rest of a run
 * (raw capture, logs, failed and older runs) stays in the ignored state folder.
 *
 * Each machine numbers its own runs, so a shared evidence is imported as a run of this machine, with an id of its own,
 * the first time it is seen: everything that reads runs (the studio, coverage, impact) reads it as any other.
 * What comes through git is someone else's: only plain files with plain names are copied, never a link.
 * What git takes leaves the machine, so it goes masked whatever `mask` says on it: every text file passes through the
 * caller's mask, and Playwright's own trace (a zip that holds the page and the network unmasked) is never shared.
 */
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { statKey } from './cache.ts';
import { plainPath as inside, stateDir, type Workspace } from './workspace.ts';

const NAME = /^[\w-]+$/;
const FILE = /^[\w.-]+$/;
export const evidenceDir = (ws: Pick<Workspace, 'root'>) => join(ws.root, 'evidence');
const runsOf = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'runs');
/** shared evidence already here: `<flow>@<when it ran>` → the local run that holds it */
const seenFile = (ws: Pick<Workspace, 'root'>) => join(runsOf(ws), 'shared.json');

interface Shared { run: Record<string, unknown> & { startedAt: string }; index: Record<string, unknown> & { at: string } }
const keyOf = (slug: string, at: string) => `${slug}@${at}`;
/** A text file of the evidence (its name, its text) as it may leave the machine: masked. */
export type EvidenceMask = (name: string, text: string) => string;
const TEXT = /\.(json|jsonl|md|txt|log)$/;
const readJson = <T>(f: string | undefined): T | undefined => { if (!f) return undefined; try { return JSON.parse(readFileSync(f, 'utf8')) as T; } catch { return undefined; } };
/** The plain files, with plain names, of a folder with no link on its way from `base`; one still being written (`<name>.part`, an encode's `.part.mp4`) is none. */
const plainFiles = (base: string, ...parts: string[]) => {
  const dir = inside(base, ...parts);
  return dir ? readdirSync(dir).filter((n) => FILE.test(n) && !/\.part(\.\w+)?$/.test(n) && lstatSync(join(dir, n)).isFile()).map((n) => join(dir, n)) : [];
};
const seen = (ws: Pick<Workspace, 'root'>) => readJson<Record<string, string>>(seenFile(ws)) ?? {};
const remember = (ws: Pick<Workspace, 'root'>, key: string, id: string) => { mkdirSync(runsOf(ws), { recursive: true }); writeFileSync(seenFile(ws), JSON.stringify({ ...seen(ws), [key]: id }, null, 2)); };
/** The run's events of one flow: those of its spec's tests (its .spec.ts, or a phone's .maestro.yaml), and those of no test. */
const eventsOf = (text: string, slug: string) => {
  const mine = new Set<string>();
  return text.split('\n').filter(Boolean).filter((l) => {
    let e: { e?: string; test?: string; file?: string } = {};
    try { e = JSON.parse(l); } catch { /* a torn line says nothing */ }
    if (e.e === 'test-begin' && e.test && [`/${slug}.spec.ts`, `/${slug}.maestro.yaml`].some((f) => e.file?.endsWith(f))) mine.add(e.test);
    return !e.test || mine.has(e.test);
  }).map((l) => l + '\n').join('');
};

/** A flow of a run into `to`: its story's files (each text through `put`, never Playwright's zip) and its events. */
function copyFlow(ws: Pick<Workspace, 'root'>, id: string, slug: string, to: string, put: (text: string, ...at: string[]) => void) {
  mkdirSync(join(to, 'flows', slug), { recursive: true });
  for (const f of plainFiles(runsOf(ws), id, 'flows', slug)) {
    if (TEXT.test(f)) put(readFileSync(f, 'utf8'), 'flows', slug, basename(f));
    else if (!f.endsWith('.zip')) copyFileSync(f, join(to, 'flows', slug, basename(f)));
  }
  const events = plainFiles(runsOf(ws), id, 'out').find((f) => basename(f) === 'events.jsonl');
  if (events) { mkdirSync(join(to, 'out'), { recursive: true }); put(eventsOf(readFileSync(events, 'utf8'), slug), 'out', 'events.jsonl'); }
}

/**
 * A flow of a run, whatever its result, masked as shared evidence is into `<to>/<flow>/`: what a CI job keeps of a
 * failure once its machine is gone. Returns that folder, or undefined when the run has no such flow.
 */
export function exportEvidence(ws: Pick<Workspace, 'root'>, id: string, slug: string, mask: EvidenceMask, to: string): string | undefined {
  if (!NAME.test(id) || !NAME.test(slug) || !inside(runsOf(ws), id, 'flows', slug)) return undefined;
  const dest = join(to, slug);
  rmSync(dest, { recursive: true, force: true });
  copyFlow(ws, id, slug, dest, (text, ...at) => writeFileSync(join(dest, ...at), mask(at.at(-1)!, text)));
  return dest;
}

/**
 * Keeps a passed flow of a run as the flow's shared evidence, unless a newer one is already there.
 * Called when a run ends, and again when a screen's video reaches a finished run.
 */
export function shareEvidence(ws: Workspace, id: string, slug: string, mask: EvidenceMask): boolean {
  if (!NAME.test(id) || !NAME.test(slug)) return false;
  const runDir = join(runsOf(ws), id);
  const run = readJson<Record<string, any>>(join(runDir, 'run.json'));
  const result = run?.results?.[slug];
  if (!run || run.kind === 'session' || result?.status !== 'passed') return false;
  const index = readFileSync(join(runsOf(ws), 'index.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).findLast((x) => x.run === id && x.flow === slug);
  if (!index) return false;
  if (existsSync(evidenceDir(ws)) && !inside(ws.root, 'evidence')) return false;
  mkdirSync(evidenceDir(ws), { recursive: true });
  const dest = join(evidenceDir(ws), slug);
  const there = readJson<Shared>(inside(ws.root, 'evidence', slug, 'evidence.json'));
  if (there && there.run.startedAt > run.startedAt) return false;
  const tmp = join(evidenceDir(ws), `.${slug}.tmp`);
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(join(tmp, 'flows', slug), { recursive: true });
  // The same run shared again (a screen's video came after it): its text stays as it was masked then, with the values
  // its env had; a video encoded or put again since has another kind (.webm, .mp4), and the text names the one copied.
  const again = there?.run.origin === id && there.run.startedAt === String(run.startedAt);
  const files = plainFiles(runsOf(ws), id, 'flows', slug), names = new Set(files.map((f) => basename(f)));
  const follow = (text: string) => text.replace(/"([\w.-]+)\.(webm|mp4)"/g, (was, stem: string, kind: string) => { const now = `${stem}.${kind === 'webm' ? 'mp4' : 'webm'}`; return names.has(`${stem}.${kind}`) || !names.has(now) ? was : JSON.stringify(now); });
  const put = (text: string, ...to: string[]) => {
    const name = to.at(-1)!;
    const kept = again && plainFiles(ws.root, 'evidence', slug, ...to.slice(0, -1)).find((f) => basename(f) === name);
    writeFileSync(join(tmp, ...to), kept ? follow(readFileSync(kept, 'utf8')) : mask(name, text));
  };
  copyFlow(ws, id, slug, tmp, put);
  const { pid: _pid, results: _r, flows: _f, id: _id, ...rest } = run;
  const shared: Shared = { run: { ...rest, origin: id, flows: [slug], results: { [slug]: result }, status: 'passed', startedAt: String(run.startedAt) }, index: { ...index, run: undefined } };
  writeFileSync(join(tmp, 'evidence.json'), mask('evidence.json', JSON.stringify(shared, null, 2)) + '\n');
  rmSync(dest, { recursive: true, force: true });
  renameSync(tmp, dest);
  remember(ws, keyOf(slug, run.startedAt), id);
  return true;
}

/**
 * The evidence as importEvidence last found it, per workspace: each flow's evidence.json and the list of what was
 * imported, as file stats. Found the same, there is nothing new to import, and nothing is read: the service asks on every
 * request, and a few hundred flows were a few hundred files read each time.
 */
const lastFound = new Map<string, string>();
const statOf = (f: string) => { try { return statKey(f); } catch { return '-'; } };
const foundNow = (ws: Pick<Workspace, 'root'>, root: string) => [statOf(seenFile(ws)), ...readdirSync(root).filter((n) => NAME.test(n)).sort().map((n) => `${n}:${statOf(join(root, n, 'evidence.json'))}`)].join('\n');

/** Imports the shared evidence this machine has not seen yet as runs of its own. Returns the new run ids. */
export function importEvidence(ws: Workspace): string[] {
  const root = inside(ws.root, 'evidence');
  if (!root) return [];
  const before = foundNow(ws, root);
  if (lastFound.get(ws.root) === before) return [];
  const known = seen(ws), added: string[] = [];
  for (const slug of readdirSync(root).filter((n) => NAME.test(n))) {
    const dir = inside(ws.root, 'evidence', slug);
    if (!dir || !lstatSync(dir).isDirectory()) continue;
    const s = readJson<Shared>(inside(ws.root, 'evidence', slug, 'evidence.json'));
    const result = (s?.run?.results as Record<string, { status?: string }> | undefined)?.[slug];
    if (!s || typeof s.run.startedAt !== 'string' || typeof s.index?.at !== 'string' || result?.status !== 'passed' || known[keyOf(slug, s.run.startedAt)]) continue;
    const id = nextRunId(ws);
    const to = join(runsOf(ws), id);
    mkdirSync(join(to, 'flows', slug), { recursive: true });
    for (const f of plainFiles(ws.root, 'evidence', slug, 'flows', slug)) copyFileSync(f, join(to, 'flows', slug, basename(f)));
    const events = plainFiles(ws.root, 'evidence', slug, 'out').find((f) => basename(f) === 'events.jsonl');
    if (events) { mkdirSync(join(to, 'out')); copyFileSync(events, join(to, 'out', 'events.jsonl')); }
    const { kind: _kind, pid: _pid, ...run } = s.run;
    writeFileSync(join(to, 'run.json'), JSON.stringify({ ...run, id, flows: [slug], results: { [slug]: result }, phase: 'done', status: 'passed', shared: true }, null, 2));
    addToIndex(ws, { ...s.index, run: id, flow: slug, status: 'passed' });
    remember(ws, keyOf(slug, s.run.startedAt), id);
    known[keyOf(slug, s.run.startedAt)] = id;
    added.push(id);
  }
  lastFound.set(ws.root, added.length ? foundNow(ws, root) : before);
  return added;
}

/** The workspace, with the shared evidence it carries already imported: what every entry point (CLI, service, MCP) loads. */
export function withEvidence<T extends Workspace>(ws: T): T {
  try { importEvidence(ws); } catch { /* a broken evidence folder never stops the workspace from opening */ }
  return ws;
}

function nextRunId(ws: Workspace): string {
  mkdirSync(runsOf(ws), { recursive: true });
  const ids = readdirSync(runsOf(ws)).filter((d) => /^\d+$/.test(d)).map(Number);
  for (let n = (ids.length ? Math.max(...ids) : 0) + 1; ; n++) {
    try { mkdirSync(join(runsOf(ws), String(n))); return String(n); } catch { /* taken by a run starting now */ }
  }
}

/** The index is read in order, the last line of a flow being its result: an imported line goes where its time puts it. */
function addToIndex(ws: Workspace, line: Record<string, unknown> & { at: string }) {
  const f = join(runsOf(ws), 'index.jsonl');
  const lines = existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : [];
  if (!lines.length || (JSON.parse(lines.at(-1)!).at ?? '') <= line.at) { appendFileSync(f, JSON.stringify(line) + '\n'); return; }
  const all = [...lines.map((l) => ({ l, at: String(JSON.parse(l).at ?? '') })), { l: JSON.stringify(line), at: line.at }];
  writeFileSync(f, all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map((x) => x.l).join('\n') + '\n');
}
