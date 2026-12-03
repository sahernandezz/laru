/**
 * What changed in the application's contracts since their last version, and whether it breaks a caller: each contract
 * piece against its file at the workspace's last tag (or a given ref), and each project's OpenAPI files
 * (`openapi*`/`swagger*`, YAML or JSON) between its last tag and the commit the map read. Removing an operation,
 * changing its method or path, removing a response field or status, changing a field's type and asking for a new
 * required request field or parameter break a caller; adding something optional does not.
 */
import { execFileSync } from 'node:child_process';
import { normalizePath, topLevel } from '@laru/detect';
import { parse as parseYaml } from 'yaml';
import { loadExtraction } from './extract.ts';
import { gitOf } from './folder.ts';
import { parsePiece, type FieldValue, type Row } from './knowledge/piece.ts';
import type { Knowledge } from './knowledge/store.ts';
import type { Workspace } from './workspace.ts';

export type ChangeKind = 'removed-operation' | 'changed-operation' | 'removed-status' | 'removed-field' | 'changed-type' | 'new-required' | 'added-operation' | 'added-optional' | 'added-field' | 'added-status';
const BREAKING = new Set<ChangeKind>(['removed-operation', 'changed-operation', 'removed-status', 'removed-field', 'changed-type', 'new-required']);
/**
 * `op`: the operation (`GET /refunds/{id}`, `publishes refunds.created`); `name`: the parameter (`query page`) or the
 * field it is about; `status`: the response it is in; `from`/`to`: the operation or the type before and after.
 */
export interface ContractChange { kind: ChangeKind; breaking: boolean; op: string; service?: string; name?: string; status?: string; from?: string; to?: string }
/** `id`: the contract piece, or the project (`repo:<name>`) whose OpenAPI files changed; `since`: the ref it is compared from; `to`: the commit, or the piece's file as it is. */
export interface ContractDiff { source: 'piece' | 'openapi'; id: string; since: string; to: string; changes: ContractChange[] }

interface Field { type?: string; required: boolean }
/** `unsaid`: the prose says nothing of its request, so its parameters and body are not known (`none` is known: none). */
interface Op { label: string; path: string; service?: string; summary?: string; unsaid?: boolean; params: Map<string, Field>; body: Map<string, Field>; responses: Map<string, Map<string, Field>> }
type Api = Map<string, Op>;
const op = (method: string, path: string, o: Partial<Op> = {}): [string, Op] => {
  const norm = method.startsWith('publishes') || method.startsWith('consumes') ? path : normalizePath(path);
  return [`${method} ${norm}${o.service ? ` @${o.service}` : ''}`, { label: `${method} ${path}`, path: norm, params: new Map(), body: new Map(), responses: new Map(), ...o }];
};

/** `loose`: both sides are prose (a contract piece's rows), so a response or its fields one side says nothing of are not compared. */
function diff(before: Api, after: Api, loose: boolean): ContractChange[] {
  const out: ContractChange[] = [];
  const add = (kind: ChangeKind, o: Op, x: Partial<ContractChange> = {}) => out.push({ kind, breaking: BREAKING.has(kind), op: o.label, ...(o.service ? { service: o.service } : {}), ...x });
  const fresh = [...after].filter(([key]) => !before.has(key));
  for (const [key, o] of before) {
    if (after.has(key)) continue;
    // the same operation moved: its path under another method, or its summary on another path
    const i = fresh.findIndex(([, n]) => n.service === o.service && (n.path === o.path || (!!o.summary && n.summary === o.summary)));
    if (i < 0) { add('removed-operation', o); continue; }
    add('changed-operation', o, { from: o.label, to: fresh[i][1].label });
    fresh.splice(i, 1);
  }
  for (const [, n] of fresh) add('added-operation', n);
  const skip = (a: Map<string, unknown>, b: Map<string, unknown>) => loose && (!a.size || !b.size);
  const request = (n: Op, was: Map<string, Field>, now: Map<string, Field>) => {
    for (const [name, f] of now) {
      const w = was.get(name);
      if (!w || (f.required && !w.required)) add(f.required ? 'new-required' : 'added-optional', n, { name });
      else if (w.type && f.type && w.type !== f.type) add('changed-type', n, { name, from: w.type, to: f.type });
    }
  };
  for (const [key, o] of before) {
    const n = after.get(key);
    if (!n) continue;
    if (!o.unsaid && !n.unsaid) { request(n, o.params, n.params); request(n, o.body, n.body); }
    if (skip(o.responses, n.responses)) continue;
    for (const [status, was] of o.responses) {
      const now = n.responses.get(status);
      if (!now) { add('removed-status', n, { status }); continue; }
      if (skip(was, now)) continue;
      for (const [name, f] of was) {
        const x = now.get(name);
        if (!x) add('removed-field', n, { name, status });
        else if (f.type && x.type && f.type !== x.type) add('changed-type', n, { name, status, from: f.type, to: x.type });
      }
      for (const name of now.keys()) if (!was.has(name)) add('added-field', n, { name, status });
    }
    for (const status of n.responses.keys()) if (!o.responses.has(status)) add('added-status', n, { status });
  }
  return out;
}

type Y = Record<string, unknown>;
const obj = (v: unknown): Y => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Y) : {});
/** An OpenAPI (3) or Swagger (2) document as operations: their parameters, request fields and responses' fields, `$ref`s followed. */
function openApi(doc: Y, api: Api = new Map()): Api {
  const ref = (v: unknown, depth = 0): Y => {
    const o = obj(v), r = o.$ref;
    return typeof r !== 'string' || !r.startsWith('#/') || depth > 8 ? o : ref(r.slice(2).split('/').reduce<unknown>((x, k) => obj(x)[k.replace(/~1/g, '/').replace(/~0/g, '~')], doc), depth + 1);
  };
  // a `$ref` by the schema it points to: renaming a component changes nothing on the wire
  const typeOf = (v: unknown, depth = 0): string | undefined => {
    const o = ref(v);
    if (o.type === 'array') return `array<${(depth < 8 && typeOf(o.items, depth + 1)) || '?'}>`;
    return typeof o.type === 'string' ? `${o.type}${typeof o.format === 'string' ? `(${o.format})` : ''}` : undefined;
  };
  // an object's properties (its allOf's too); a body that is no object, by its type alone
  const fieldsOf = (schema: unknown): Map<string, Field> => {
    const s = ref(schema), out = new Map<string, Field>();
    for (const part of [s, ...(Array.isArray(s.allOf) ? s.allOf.map((x) => ref(x)) : [])]) {
      const req = new Set(Array.isArray(part.required) ? part.required.map(String) : []);
      for (const [name, p] of Object.entries(obj(part.properties))) out.set(name, { type: typeOf(p), required: req.has(name) });
    }
    if (!out.size && typeOf(schema)) out.set('(body)', { type: typeOf(schema), required: true });
    return out;
  };
  const schemaOf = (x: Y) => x.schema ?? obj(Object.values(obj(x.content))[0]).schema;
  for (const [path, ops] of Object.entries(obj(doc.paths))) {
    const shared = Array.isArray(obj(ops).parameters) ? (obj(ops).parameters as unknown[]) : [];
    for (const [verb, raw] of Object.entries(obj(ops))) {
      if (!/^(get|post|put|patch|delete|head|options)$/.test(verb)) continue;
      const o = obj(raw), [key, it] = op(verb.toUpperCase(), path, { summary: (o.operationId ?? o.summary) as string | undefined });
      for (const p of [...shared, ...(Array.isArray(o.parameters) ? o.parameters : [])].map((x) => ref(x))) {
        if (typeof p.name !== 'string' || typeof p.in !== 'string') continue;
        if (p.in === 'body') for (const [n, f] of fieldsOf(p.schema)) it.body.set(n, f);
        else if (p.in === 'formData') it.body.set(p.name, { type: typeOf(p) ?? (p.type as string), required: !!p.required });
        // a path parameter is its place in the path: renaming it changes nothing for a caller
        else it.params.set(p.in === 'path' ? `path #${[...path.matchAll(/\{([^}]+)\}/g)].findIndex((m) => m[1] === p.name) + 1}` : `${p.in} ${p.name}`, { type: typeOf(p.schema) ?? (typeof p.type === 'string' ? p.type : undefined), required: p.in === 'path' || !!p.required });
      }
      for (const [n, f] of o.requestBody ? fieldsOf(schemaOf(ref(o.requestBody))) : []) it.body.set(n, f);
      for (const [status, r] of Object.entries(obj(o.responses))) it.responses.set(status, fieldsOf(schemaOf(ref(r))));
      api.set(key, it);
    }
  }
  return api;
}

/** `{ orderId: UUID, reason: string, lines?: [{ sku, qty }] }` → its fields; a `?` makes one optional. */
function braced(text = ''): Map<string, Field> {
  const out = new Map<string, Field>(), at = text.indexOf('{');
  let depth = 0;
  for (let i = at; at >= 0 && i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) {
      for (const part of topLevel(text.slice(at + 1, i))) {
        const m = /^([\w$-]+)(\?)?\s*(?::\s*([\s\S]+))?$/.exec(part);
        if (m) out.set(m[1], { ...(m[3] ? { type: m[3].replace(/\s+/g, ' ').trim() } : {}), required: !m[2] });
      }
      break;
    }
  }
  return out;
}
const WHERE: Record<string, string> = { path: 'path', ruta: 'path', query: 'query', consulta: 'query', header: 'header', cabecera: 'header', cookie: 'cookie' };
/** `Path \`id\`; query \`page?\``: the parameters a request's prose names, by where they go (in English or Spanish); a path's by its place. */
function proseParams(text = ''): Map<string, Field> {
  const out = new Map<string, Field>();
  for (const seg of text.split(/;|\.\s/)) {
    const where = WHERE[/^\s*(path|ruta|query|consulta|header|cabecera|cookie)\b/i.exec(seg)?.[1].toLowerCase() ?? ''];
    if (where) [...seg.matchAll(/`([\w.-]+)(\?)?`/g)].forEach((t, i) => out.set(where === 'path' ? `path #${i + 1}` : `${where} ${t[1]}`, { required: where === 'path' || (!t[2] && !/optional|opcional/i.test(seg)) }));
  }
  return out;
}
/** The statuses a response's prose answers: each one that opens it or a clause (`201 with …; 409 if …`, `200 or 404`), not a number inside it. */
const statuses = (text = '') => [...text.matchAll(/(?:^\s*|[;,.]\s*|\b(?:or|o|and|y)\s+)([1-5]\d\d)\b/gi)].map((m) => m[1]);
/**
 * A contract piece's rows as operations, from their prose: a request's parameters and body fields, a response's statuses
 * (its success one with the fields it says, and each error the errors table gives the operation) and an event's payload.
 * ponytail: prose is read by its usual shapes (`{ a, b?: T }`, «Path `id`»); a contract written otherwise compares by its operations only.
 */
function pieceApi(fields: Record<string, FieldValue>): Api {
  const api: Api = new Map();
  for (const r of (fields.operations ?? []) as Row[]) {
    if (!r.method || !r.path) continue;
    const responses = new Map<string, Map<string, Field>>();
    statuses(r.response).forEach((s, i) => responses.set(s, i ? new Map() : braced(r.response)));
    api.set(...op(r.method.toUpperCase(), r.path, { service: r.service, summary: r.summary, unsaid: !r.request?.trim(), params: proseParams(r.request), body: braced(r.request), responses }));
  }
  for (const e of (fields.errors ?? []) as Row[]) {
    for (const o of (e.operation ?? '').split(',').map((x) => x.trim().split(/\s+/)).filter((x) => x.length === 2)) {
      for (const it of api.values()) if (it.label.startsWith(`${o[0].toUpperCase()} `) && it.path === normalizePath(o[1]) && /^\d{3}$/.test(e.status ?? '')) it.responses.set(e.status, it.responses.get(e.status) ?? new Map());
    }
  }
  for (const r of (fields.events ?? []) as Row[]) {
    if (!r.topic || !r.direction) continue;
    const payload = r.payload ? (r.payload.includes('{') ? braced(r.payload) : new Map([['(payload)', { type: r.payload.replace(/`/g, '').trim(), required: true }]])) : new Map<string, Field>();
    api.set(...op(r.direction, r.topic, { service: r.service, summary: r.summary, ...(r.direction === 'consumes' ? { unsaid: !r.payload, body: payload } : { responses: new Map([['message', payload]]) }) }));
  }
  return api;
}

const gitSync = (cwd: string, args: string[], env?: Record<string, string>): string | null => {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...env }, stdio: ['ignore', 'pipe', 'ignore'] }).trimEnd(); } catch { return null; }
};
/** Whether a ref names a commit of that git: comparing against one it does not know would say every operation is new. */
const isCommit = (cwd: string, ref: string, env?: Record<string, string>) => !!gitSync(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], env);

/** Each contract piece against its file at a ref of the workspace's git (its last tag by default); none where it did not exist. */
export function pieceChanges(ws: Workspace, k: Pick<Knowledge, 'pieces'>, since?: string): ContractDiff[] {
  const contracts = k.pieces.filter((p) => p.type === 'contract');
  const ref = since ?? (contracts.length ? gitSync(ws.root, ['describe', '--tags', '--abbrev=0']) : null);
  if (!ref) return [];
  if (!isCommit(ws.root, ref)) throw new Error(`${ref} is not a commit of the workspace's git`);
  return contracts.flatMap((p) => {
    const old = parsePiece(gitSync(ws.root, ['show', `${ref}:./${p.path}`]) ?? '').piece;
    return old ? [{ source: 'piece' as const, id: p.id, since: ref, to: 'working tree', changes: diff(pieceApi(old.fields), pieceApi(p.fields), true) }] : [];
  });
}

const OPENAPI = /(^|\/)(openapi|swagger)[\w.-]*\.(ya?ml|json)$/i;
/** A project's OpenAPI files, all of them as one API, between a ref (its last tag by default) and the commit the map read; null with none at either. */
export function openApiChanges(ws: Workspace, repo: string, since?: string): ContractDiff | null {
  const to = loadExtraction(ws, repo)?.commit;
  let at: ReturnType<typeof gitOf>;
  try { at = gitOf(ws, repo); } catch { return null; /* not on this machine */ }
  const ref = to ? since ?? gitSync(at.cwd, ['describe', '--tags', '--abbrev=0', to], at.env) : null;
  if (!to || !ref) return null;
  if (!isCommit(at.cwd, ref, at.env)) throw new Error(`${ref} is not a commit of ${repo}`);
  const apiAt = (commit: string) => (gitSync(at.cwd, ['ls-tree', '-r', '--name-only', commit], at.env) ?? '').split('\n')
    .filter((f) => OPENAPI.test(f) && !/(^|\/)(node_modules|vendor|dist|build|target)\//.test(f))
    .reduce<Api>((api, f) => {
      let doc: Y;
      try { doc = obj(parseYaml(gitSync(at.cwd, ['show', `${commit}:${f}`], at.env) ?? '')); } catch { return api; /* not YAML or JSON */ }
      return doc.paths && (doc.openapi || doc.swagger) ? openApi(doc, api) : api;
    }, new Map());
  const [before, after] = [apiAt(ref), apiAt(to)];
  // no operation on either side: the project has no OpenAPI contract to compare, not one that did not change
  return before.size || after.size ? { source: 'openapi', id: `repo:${repo}`, since: ref, to, changes: diff(before, after, false) } : null;
}

/** Every change of every contract since its last version: the contract pieces (since a ref of the workspace's git), then each project's OpenAPI files since its own last tag. */
export function contractChanges(ws: Workspace, k: Pick<Knowledge, 'pieces'>, since?: string): ContractDiff[] {
  return [...pieceChanges(ws, k, since), ...ws.repos.map((r) => openApiChanges(ws, r.name))].filter((d): d is ContractDiff => !!d?.changes.length);
}

/** A change in words, in the documentation's language. */
export function changeText(c: ContractChange, lang: 'en' | 'es' = 'en'): string {
  const es = lang === 'es', n = `\`${c.name}\``, of = c.status ? (es ? ` de la respuesta ${c.status}` : ` of the ${c.status} response`) : '';
  const say: Record<ChangeKind, [string, string]> = {
    'removed-operation': [`${c.op} was removed`, `${c.op} ya no existe`],
    'changed-operation': [`${c.from} became ${c.to}`, `${c.from} pasó a ser ${c.to}`],
    'removed-status': [`${c.op} no longer answers ${c.status}`, `${c.op} ya no responde ${c.status}`],
    'removed-field': [`${c.op}: the ${c.status} response no longer has ${n}`, `${c.op}: la respuesta ${c.status} ya no trae ${n}`],
    'changed-type': [`${c.op}: ${n}${of} changed from ${c.from} to ${c.to}`, `${c.op}: ${n}${of} pasó de ${c.from} a ${c.to}`],
    'new-required': [`${c.op}: the request now requires ${n}`, `${c.op}: la petición ahora exige ${n}`],
    'added-operation': [`${c.op} is new`, `${c.op} es nueva`],
    'added-optional': [`${c.op}: the request takes ${n}, optional`, `${c.op}: la petición acepta ${n}, opcional`],
    'added-field': [`${c.op}: the ${c.status} response adds ${n}`, `${c.op}: la respuesta ${c.status} añade ${n}`],
    'added-status': [`${c.op} also answers ${c.status}`, `${c.op} también responde ${c.status}`],
  };
  return say[c.kind][es ? 1 : 0];
}
