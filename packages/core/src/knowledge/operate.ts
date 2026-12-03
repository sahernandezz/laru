/**
 * Operating the application, set against what is there now. A runbook is a guide that names a service, a store or an
 * external system (`[[svc:shop-api]]`, as the operate stage reads it): every name it gives must still exist, the pieces
 * and ids it links, the `laru` commands it runs, the envs they act on and the services, variables, topics, tables and
 * stores it names in code. A postmortem's actions are set against what became of them: one a Spec carries is done when
 * the Spec is (`specProgress`), never because someone wrote it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { Graph } from '../graph.ts';
import type { MapNode } from '../model.ts';
import type { Workspace } from '../workspace.ts';
import { specProgress, type SpecState } from './coverage.ts';
import type { Row } from './piece.ts';
import type { Knowledge, Loaded } from './store.ts';

/**
 * Laru's commands and, for those whose second word picks what they do, those words: what a runbook may run. `null`: what
 * follows is free (a target, a flow, a service). apps/cli's test keeps it equal to `laru help`.
 */
export const LARU_COMMANDS: Record<string, string[] | null> = {
  init: null, workspace: ['list', 'add', 'remove'], repo: ['add', 'link', 'list'], sync: null, status: null, map: null, verify: null, tree: null, context: null,
  rules: ['commit', 'push', 'pr', 'ticket'], ask: null, path: null, check: null,
  docs: ['tree', 'todo', 'release-notes', 'shape', 'write', 'verify', 'changes', 'new', 'move', 'rename', 'delete', 'migrate', 'scaffold', 'note', 'trace', 'contract-changes'],
  env: ['init', 'list', 'status'], up: null, down: null, logs: null, start: null, exec: null, run: null,
  db: ['list', 'schema', 'query', 'conn', 'password'], mongo: ['dbs', 'collections', 'find', 'get', 'conn'], redis: ['keys', 'get', 'del'], snapshot: null, reset: null,
  flow: ['list', 'scaffold', 'env'], test: null, impact: null, deps: ['audit'], images: ['audit'], sbom: null, infra: ['cost'], gate: null, ci: ['init', 'status', 'local'], tests: ['diff-coverage', 'coverage', 'run', 'mutation'], findings: ['accept'],
  hook: ['pre-edit', 'post-edit', 'pre-bash', 'stop'], calibrate: null, behavior: ['show', 'diff', 'approve'], fidelity: null, scenario: ['list', 'apply', 'provision', 'synth'],
  session: ['start', 'mark', 'show', 'stop', 'to-flow', 'to-scenario', 'browser'], runs: ['list', 'show', 'cancel', 'compare', 'share'], fault: ['list', 'set', 'clear', 'save'],
  mail: ['list', 'status', 'read', 'wait', 'clear', 'enable'], sms: ['status', 'reply'], mock: null, queue: ['topics', 'peek', 'publish'], storage: ['ls', 'cat'],
  vars: ['list', 'set', 'unset', 'reveal', 'import'], vault: ['key'], where: null, prune: ['runs', 'snapshots', 'images', 'shadow'], videos: ['optimize'], security: null, doctor: null, mcp: null, serve: null, open: null, help: null,
  spec: ['ticket', 'close', 'for'], pr: ['body', 'open', 'status'], dora: null,
};

export type RunbookKind = 'link' | 'command' | 'env' | 'service' | 'variable' | 'topic' | 'table' | 'store' | 'external';
export interface RunbookItem { kind: RunbookKind; name: string; ok: boolean; at: string }
/** `operates`: the services, stores and external systems it names, which make it a runbook. */
export interface RunbookCheck { operates: string[]; items: RunbookItem[]; missing: RunbookItem[] }

const OPERATES = /\[\[((?:svc|ds|ext):[^\]]+)\]\]/g;
export const isRunbook = (p: Pick<Loaded, 'type' | 'fields'>) => p.type === 'guide' && /\[\[(svc|ds|ext):/.test(JSON.stringify(p.fields));

/** Every text of a piece with where it is: a section, an item of a list, a cell of a table. */
const textsOf = (p: Loaded) => Object.entries(p.fields).flatMap(([name, v]): Array<{ at: string; text: string }> =>
  typeof v === 'string' ? [{ at: `fields.${name}`, text: v }]
    : (v as Array<string | Row>).flatMap((x, i) => typeof x === 'string' ? [{ at: `fields.${name}[${i}]`, text: x }] : Object.entries(x).map(([c, t]) => ({ at: `fields.${name}[${i}].${c}`, text: String(t ?? '') }))));
const FENCE = /```(\w*)[^\n]*\n([\s\S]*?)```/g;
/** What a text says in code: each line of its fenced blocks (diagrams aside) and each inline span. */
const codeIn = (text: string) => [
  ...[...text.matchAll(FENCE)].filter((m) => m[1] !== 'mermaid').flatMap((m) => m[2].split('\n')),
  ...[...text.replace(FENCE, ' ').matchAll(/`([^`\n]+)`/g)].map((m) => m[1]),
].map((s) => s.trim()).filter(Boolean);

const MAP_ID = /^(svc|ds|ext|tbl|topic|var):(.+)$/;
const BY_PREFIX: Record<string, RunbookKind> = { svc: 'service', ds: 'store', ext: 'external', tbl: 'table', topic: 'topic', var: 'variable' };
/** what a name of each kind may be in the map: a service (`laru logs postgres`) is any container, or a mock of an env */
const NODE_OF: Partial<Record<RunbookKind, Array<MapNode['type']>>> = { service: ['service', 'datastore', 'external'], store: ['datastore'], external: ['external'], table: ['table'], topic: ['topic'], variable: ['env-var'] };
/** an env variable as code reads or sets it: $ORDERS_DB_URL, ${ORDERS_DB_URL}, ORDERS_DB_URL=…; a bare PENDING_REFUND is a value */
const VARIABLE = /^(?:\$\{?([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\}?|([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)=.*)$/;
/** the word that says what a name in code is, before it (Spanish, English) or after it (English) */
const KIND_WORD: Record<string, RunbookKind> = { service: 'service', servicio: 'service', topic: 'topic', tema: 'topic', table: 'table', tabla: 'table', variable: 'variable', store: 'store', 'almacén': 'store', env: 'env', environment: 'env', entorno: 'env' };
/** an env variable is a variable, not an env: «variable de entorno `X`», «`X` env var», «`X` environment variable» */
const ENV_VAR = String.raw`variables?\s+de\s+entorno|(?:env|environment)\s+var(?:iable)?s?`;
const WORDS = `${ENV_VAR}|${Object.keys(KIND_WORD).join('|')}`;
const kindOf = (word: string): RunbookKind => KIND_WORD[word.toLowerCase()] ?? 'variable'; // no single word: ENV_VAR
const BEFORE = new RegExp(`(?<![\\p{L}])(${WORDS})\\s+\`([^\`\\s]+)\``, 'giu');
const AFTER = new RegExp(`\`([^\`\\s]+)\`\\s+(${WORDS})(?![\\p{L}])`, 'giu');
/** a placeholder of a usage line, never a name: <env>, {service}, $NAME, flow… */
const PLACEHOLDER = /[<>{}$*…[\]|]/;
/** where a command takes an env or a service as its first word */
const ENV_AT = new Set(['up', 'down', 'snapshot', 'reset', 'fidelity']);
const SERVICE_AT = new Set(['logs', 'exec', 'mock']);

/** A `laru` command line: whether it is one Laru has, and the envs and services it names. */
function laruLine(line: string): { command: string; ok: boolean; envs: string[]; services: string[] } | null {
  const t = line.replace(/^\$\s*/, '').split(/\s+/);
  if (t[0] !== 'laru') return null;
  let i = 1;
  while (t[i]?.startsWith('-')) i += /^(-C|--workspace|--ws)$/.test(t[i]) ? 2 : 1;
  const cmd = t[i], next = t[i + 1];
  if (!cmd || PLACEHOLDER.test(cmd)) return null;
  const subs = LARU_COMMANDS[cmd];
  if (subs === undefined) return { command: `laru ${cmd}`, ok: false, envs: [], services: [] };
  const word = next && /^[a-z][a-z-]*$/.test(next) ? next : undefined;
  if (subs && word && !subs.includes(word)) return { command: `laru ${cmd} ${word}`, ok: false, envs: [], services: [] };
  const flag = (...names: string[]) => t.flatMap((x, j) => (names.includes(x) ? [t[j + 1] ?? ''] : names.flatMap((n) => (x.startsWith(`${n}=`) ? [x.slice(n.length + 1)] : []))));
  const free = (v?: string) => (v && !v.startsWith('-') && !PLACEHOLDER.test(v) ? [v] : []);
  const envs = [...flag('--env').flatMap((v) => free(v)), ...(ENV_AT.has(cmd) ? free(next) : []), ...(cmd === 'env' && next === 'status' ? free(t[i + 2]) : [])];
  const services = [...flag('--service', '--services', '--hybrid').flatMap((v) => v.split(',')).flatMap((v) => free(v)), ...(SERVICE_AT.has(cmd) && next !== 'list' ? free(next) : [])];
  return { command: `laru ${cmd}${subs && word ? ` ${word}` : ''}`, ok: true, envs, services };
}

/** Laru's envs of this workspace, `envs/<name>.yaml`, with what each mocks or sinks (`mocks: { stripe: … }`). */
function laruEnvs(ws: Workspace): Array<{ name: string; mocks: string[] }> {
  const dir = join(ws.root, 'envs');
  const mocksOf = (f: string) => { try { const m = (parse(readFileSync(join(dir, f), 'utf8')) as { mocks?: unknown } | null)?.mocks; return m && typeof m === 'object' ? Object.keys(m) : []; } catch { return []; } };
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => ({ name: f.slice(0, -5), mocks: mocksOf(f) })) : [];
}

/**
 * A runbook against the map and Laru: each name it gives, and whether it still exists. Without a map only what Laru
 * itself knows is checked (its commands, its envs, the pieces it links).
 */
export function runbookCheck(ws: Workspace, k: Knowledge, g: Graph | null, p: Loaded): RunbookCheck {
  const found = new Map<string, RunbookItem>();
  // a name is missing where any use of it fails: `laru up staging` needs envs/staging.yaml though prose names staging well
  const add = (kind: RunbookKind, name: string, ok: boolean, at: string) => { const had = found.get(`${kind}:${name}`); if (!had || (had.ok && !ok)) found.set(`${kind}:${name}`, { kind, name, ok, at }); };
  const laru = laruEnvs(ws), own = new Set(laru.map((e) => e.name)), mocks = new Set(laru.flatMap((e) => e.mocks));
  // an env a runbook names in prose may be one of production's, as the infrastructure piece names them
  const envs = new Set([...own, ...k.pieces.filter((x) => x.type === 'infrastructure').flatMap((x) => ((x.fields.envs ?? []) as Row[]).map((r) => r.env)).filter(Boolean)]);
  const vars = new Set(g?.ofType('env-var').map((n) => n.name));
  // a table by its name with or without its schema: `refunds` is `billing.refunds`
  const named = (types: Array<MapNode['type']>, name: string) => g!.map.nodes.some((n) => types.includes(n.type) && (n.name === name || (n.type === 'table' && n.name.endsWith(`.${name}`))));
  const claim = (kind: RunbookKind, name: string, at: string) => {
    const id = MAP_ID.exec(name);
    if (id) { if (g) add(BY_PREFIX[id[1]], name, k.byId.has(name) || g.nodes.has(name), at); return; }
    if (kind === 'env') add('env', name, envs.has(name), at);
    else if (kind === 'service' && mocks.has(name)) add(kind, name, true, at);
    else if (g && NODE_OF[kind]) add(kind, name, named(NODE_OF[kind], name), at);
  };
  for (const { at, text } of textsOf(p)) {
    for (const m of text.matchAll(/\[\[([^\]]+)\]\]/g)) if (g || !MAP_ID.test(m[1])) add('link', m[1], k.byId.has(m[1]) || Boolean(g?.nodes.has(m[1])), at);
    for (const code of codeIn(text)) {
      const lines = code.split(/\s*(?:&&|\|\||;|\|)\s*/).map((l) => laruLine(l)).filter((l) => l !== null);
      for (const l of lines) {
        add('command', l.command, l.ok, at);
        for (const e of l.envs) add('env', e, own.has(e), at);
        for (const s of l.services) claim('service', s, at);
      }
      if (lines.length || /\s/.test(code)) continue;
      // ponytail: a bare name is a claim only as a map id, a $VARIABLE or VARIABLE=… or after its kind's word; any other word in code (a file, a value) is not checked
      const v = VARIABLE.exec(code);
      if (MAP_ID.test(code)) claim('service', code, at);
      else if (v && vars.size) add('variable', v[1] ?? v[2], vars.has(v[1] ?? v[2]), at);
    }
    const prose = text.replace(FENCE, ' ');
    for (const m of prose.matchAll(BEFORE)) claim(kindOf(m[1]), m[2], at);
    for (const m of prose.matchAll(AFTER)) claim(kindOf(m[2]), m[1], at);
  }
  const items = [...found.values()];
  return { operates: [...new Set(textsOf(p).flatMap(({ text }) => [...text.matchAll(OPERATES)].map((m) => m[1])))], items, missing: items.filter((i) => !i.ok) };
}

/** `spec`: where the Spec it links stands, `missing` when that Spec is not written. */
export interface ActionState { action: string; owner?: string; due?: string; link?: string; done: boolean; overdue: boolean; spec?: SpecState | 'missing' }

/** A postmortem's actions and what became of each: done, overdue, and where the Spec that carries it stands. */
export function postmortemActions(ws: Workspace, k: Knowledge, p: Loaded, today = new Date().toISOString().slice(0, 10)): ActionState[] {
  return ((p.fields.actions ?? []) as Row[]).filter((r) => r.action).map((r) => {
    const link = r.link?.replace(/^\[\[|\]\]$/g, '').trim() || undefined; // `sp:x` or `[[sp:x]]`
    const sp = link?.startsWith('sp:') ? k.byId.get(link) : undefined;
    const spec = link?.startsWith('sp:') ? (sp ? specProgress(ws, k, sp).state : 'missing') : undefined;
    const done = spec ? spec === 'done' : r.done === 'yes';
    return { action: r.action, owner: r.owner, due: r.due, link, done, overdue: !done && Boolean(r.due) && r.due < today, ...(spec ? { spec } : {}) };
  });
}
