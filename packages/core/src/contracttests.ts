/**
 * Contract tests against an env that runs: each operation of the contracts sent to its service's address there, its
 * path and body from the operation's example, and its answer set against what the contract declares: a status it lists
 * (its response's success, or one of the operation's errors), the content type of its body, and the fields its response
 * writes, with their types and nested where it writes them. Nothing is invented: an operation whose path parameters or
 * body have no example, or whose service does not run there, is skipped with the reason. Each contract's result is a
 * JUnit report in Laru's state: the contract level of the test plans, and a finding `contract-broken` per failing operation.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { junitXml, parseJunit, type CaseStatus } from './codetests.ts';
import type { Row } from './knowledge/piece.ts';
import type { Knowledge, Loaded } from './knowledge/store.ts';
import { stateDir, WorkspaceError, type Workspace } from './workspace.ts';

/** One operation as it went: `got` the status it answered, `problems` why it failed or was skipped. */
export interface ContractCase { contract: string; method: string; path: string; status: CaseStatus; got?: number; ms?: number; problems: string[] }
export interface ContractRun { env: string; at: number; cases: ContractCase[] }
/** What an env runs, as the runtime's status says it: each service's health and the addresses it answers at. */
/** A request as a test sent it, to send again in an abuse case: to which service of the env (by its name there), as whom (an identity of the scenario; none: no session). */
export interface Sent { service?: string; method: string; target: string; body?: string; type?: string; as?: string }
export interface EnvView { services: Array<{ service: string; health: string }>; addresses: Array<{ service: string; url: string }> }

/** A body as a contract writes it (`{ id: UUID, state: a | b, lines?: [{ sku, qty: int }] }`); a word it does not know is no type. */
export type Shape =
  | { kind: 'object'; fields: Array<{ name: string; optional: boolean; nullable: boolean; type?: Shape }> }
  | { kind: 'array'; of?: Shape }
  | { kind: 'enum'; values: string[] }
  | { kind: 'string' | 'number' | 'integer' | 'boolean' };
type Scalar = 'string' | 'number' | 'integer' | 'boolean';
const TYPES: Record<string, Scalar> = Object.fromEntries([
  ...['string', 'str', 'text', 'uuid', 'guid', 'date', 'datetime', 'date-time', 'email', 'url', 'uri', 'texto', 'cadena', 'fecha'].map((t) => [t, 'string']),
  ...['number', 'float', 'double', 'decimal', 'bigdecimal', 'numero', 'número'].map((t) => [t, 'number']),
  ...['int', 'integer', 'long', 'int32', 'int64', 'entero'].map((t) => [t, 'integer']),
  ...['boolean', 'bool', 'booleano'].map((t) => [t, 'boolean']),
]);

/** A value written in words: a type (`UUID`, `string[]`, `List<int>`), a union with null, or an enum (`requested | approved`). */
function wordType(t: string): { type?: Shape; nullable: boolean } {
  const parts = t.split('|').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  const nullable = parts.some((p) => /^(null|nil|none)$/i.test(p)), rest = parts.filter((p) => !/^(null|nil|none)$/i.test(p));
  if (rest.length > 1) return { nullable, ...(rest.every((p) => /^[\w.-]+$/.test(p) && !TYPES[p.toLowerCase()]) ? { type: { kind: 'enum' as const, values: rest } } : {}) };
  const w = rest[0] ?? '', list = /^(.+)\[\]$/.exec(w) ?? /^(?:Array|List|Set)<(.+)>$/i.exec(w);
  if (list) return { nullable, type: { kind: 'array', of: wordType(list[1]).type } };
  if (/^(array|list|lista)$/i.test(w)) return { nullable, type: { kind: 'array' } };
  const k = TYPES[w.toLowerCase()];
  return { nullable, ...(k ? { type: { kind: k } } : {}) };
}

/** The body shape a response or a request writes: its first `{…}` or `[…]` in backticks, else its first one in the text (not a path's `/{id}`). */
export function shapeOf(text = ''): Shape | undefined {
  const at = /(?<![\w/$])[{[]/.exec(text)?.index;
  const s = [...text.matchAll(/`([^`]*)`/g)].map((m) => m[1].trim()).find((x) => /^[{[]/.test(x)) ?? (at === undefined ? '' : text.slice(at).trim());
  if (!/^[{[]/.test(s)) return undefined;
  let i = 0;
  const space = () => { while (/\s/.test(s[i] ?? '')) i++; };
  // to the next `,` `;` or closing bracket of this level, over whatever nests in between
  const skip = () => {
    for (let depth = 0; i < s.length; i++) {
      const c = s[i];
      if ('{[(<'.includes(c)) depth++;
      else if ('}])>'.includes(c)) { if (depth) depth--; else if (c !== '>') return; }
      else if (!depth && (c === ',' || c === ';')) return;
    }
  };
  const value = (): { type?: Shape; nullable: boolean } => {
    space();
    if (s[i] === '[') { i++; const of = value().type; skip(); i++; return { nullable: false, type: { kind: 'array', of } }; }
    if (s[i] === '{') {
      i++;
      const fields: Extract<Shape, { kind: 'object' }>['fields'] = [];
      for (space(); i < s.length && s[i] !== '}'; space()) {
        const m = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][\w$-]*))\s*(\?)?/.exec(s.slice(i));
        if (m) {
          i += m[0].length;
          space();
          const v = s[i] === ':' ? (i++, value()) : { nullable: false };
          fields.push({ name: m[1] ?? m[2] ?? m[3], optional: Boolean(m[4]), nullable: v.nullable, ...(v.type ? { type: v.type } : {}) });
        }
        skip();
        if (s[i] === ',' || s[i] === ';') i++;
        else if (s[i] !== '}') break;
      }
      i++;
      return { nullable: false, type: { kind: 'object', fields } };
    }
    const from = i;
    skip();
    return wordType(s.slice(from, i).trim());
  };
  return value().type;
}

const kindOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
/** Where a body strays from its shape: a field missing, of another type, an enum's value none of its own. */
export function shapeProblems(v: unknown, s: Shape, at = '', problems: string[] = []): string[] {
  const got = kindOf(v);
  // a union of words held against strings only: one of types (`CardPayment | BankTransfer`), or an enum sent as its number, is not checked
  if (s.kind === 'enum' ? typeof v === 'string' && !s.values.includes(v) : s.kind === 'integer' ? !Number.isInteger(v) : got !== s.kind) {
    if (s.kind === 'enum') problems.push(`${at ? `\`${at}\`` : 'its body'} is none of ${s.values.join(' | ')}`);
    else problems.push(`${at ? `\`${at}\`` : 'its body'} is ${got} where it declares ${s.kind}`);
  } else if (s.kind === 'object') {
    for (const f of s.fields) {
      const x = (v as Record<string, unknown>)[f.name], p = at ? `${at}.${f.name}` : f.name;
      if (x === undefined) { if (!f.optional) problems.push(`\`${p}\` is missing`); }
      else if (x === null) { if (f.type && !f.optional && !f.nullable) problems.push(`\`${p}\` is null: write \`${f.name}?\` if it may be`); }
      else if (f.type) shapeProblems(x, f.type, p, problems);
    }
  } else if (s.kind === 'array' && s.of) {
    // the first element that strays says it for all of them
    for (const x of (v as unknown[]).slice(0, 50)) { const n = problems.length; shapeProblems(x, s.of, `${at}[]`, problems); if (problems.length > n) break; }
  }
  return problems;
}

/** `{x}` and `:x` as one placeholder, as findings.ts compares paths. */
const norm = (p: string) => ('/' + p).replace(/\/+/g, '/').replace(/\$\{[^}]*\}|\{[^}]*\}|:[A-Za-z_]\w*/g, '{}').replace(/(.)\/$/, '$1');
export const pathRe = (t: string) => new RegExp(`^${norm(t).split('{}').map((x) => x.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')).join('[^/]+')}/?$`);
/** A status a contract lists: itself, or a class written as `2xx`. */
const listed = (status: string, declared: string[]) => declared.some((d) => d === status || (/^\dxx$/i.test(d) && d[0] === status[0]));
const namedOps = (text: string) => [...text.matchAll(/\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+`?(\/[^\s`,;)|]*)/g)].map((m) => `${m[1]} ${norm(m[2])}`);
/** The error statuses an operation may answer: the contract's rows that name it, and those that name none (as the web's contracts.ts). */
const errorsOf = (c: Loaded, key: string) => ((c.fields.errors ?? []) as Row[]).filter((r) => String(r.status ?? '').trim()).filter((r) => {
  const said = namedOps(r.operation ?? '').length ? namedOps(r.operation ?? '') : namedOps(r.when ?? '');
  return !said.length || said.includes(key);
}).map((r) => String(r.status).trim());

export const RUNNING = new Set(['healthy', 'running', 'host']);
const isJson = (s: string) => { try { JSON.parse(s); return true; } catch { return false; } };
/** What a request says when it takes no body: `none`, `no body`, `Body: none`, `sin cuerpo`, `ninguno`. */
const NO_BODY = /\b(no|sin) (body|cuerpo)\b|\b(body|cuerpo)\s*:?\s*(none|ninguno|vac[ií]o|empty)\b|^\W*(none|ninguno|nada|-)\W*$/i;

/** One request to a service, as Laru's own HTTP: a `*.localhost` name (the env's entrance routes by it) is this machine. */
export function send(url: string, method: string, body?: string, headers: Record<string, string> = {}): Promise<{ status: number; type: string; text: string; ms: number; headers: Record<string, string | string[] | undefined> }> {
  const u = new URL(url), t0 = performance.now(), local = u.hostname === 'localhost' || u.hostname.endsWith('.localhost');
  return new Promise((resolve, reject) => {
    const req = request({ host: local ? '127.0.0.1' : u.hostname, port: u.port || 80, path: `${u.pathname}${u.search}`, method, timeout: 15_000,
      headers: { host: u.host, accept: 'application/json, */*', ...(body !== undefined ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}), ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? ''), text: Buffer.concat(chunks).toString('utf8'), ms: Math.round(performance.now() - t0), headers: res.headers }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('it did not answer in 15 s')));
    req.on('error', reject);
    req.end(body);
  });
}

/** What an answer owes its operation: a status it declares and, on its success, the content type and the fields of its response. */
function answerProblems(c: Loaded, op: Row, key: string, a: { status: number; type: string; text: string }, problems: string[]): void {
  const response = String(op.response ?? ''), success = [...response.matchAll(/\b([23]\d\d)\b/g)].map((m) => m[1]);
  const ok = success.length ? success : ['2xx'], declared = [...ok, ...errorsOf(c, key)], got = String(a.status);
  if (!listed(got, declared)) { problems.push(`answered ${got}, which it does not declare (${declared.join(', ')})`); return; }
  // a declared error, or no content: the contract says nothing of its body
  if (!listed(got, ok) || a.status === 204) return;
  const shape = shapeOf(response), mime = /\b((?:application|text|image)\/[\w.+-]+)/i.exec(response)?.[1].toLowerCase();
  const want = mime ?? (shape || /\bjson\b/i.test(response) ? 'application/json' : undefined);
  if (!want) return;
  const type = a.type.split(';')[0].trim().toLowerCase();
  if (want === 'application/json' ? !/[/+]json$/.test(type) : type !== want) { problems.push(type ? `its content type is ${type} where it declares ${want}` : `its body has no content type where it declares ${want}`); return; }
  if (!shape || !/json$/.test(want)) return;
  if (!isJson(a.text)) { problems.push('its body is not JSON'); return; }
  shapeProblems(JSON.parse(a.text), shape, '', problems);
}

/**
 * One operation against the env: skipped with the reason when its service does not run there, its contract's scenario is
 * not the one applied, or its example lacks what the request needs; else sent, and its answer checked.
 */
async function testOperation(c: Loaded, op: Row, env: string, view: EnvView, applied?: string): Promise<ContractCase> {
  const method = String(op.method ?? '').toUpperCase(), path = String(op.path ?? ''), key = `${method} ${norm(path)}`;
  const out: ContractCase = { contract: c.id, method, path, status: 'skipped', problems: [] }, problems = out.problems;
  const name = String(op.service ?? '').replace(/^svc:/, ''), need = [c.meta?.scenario ?? []].flat()[0];
  const svc = view.services.find((s) => s.service === name), url = view.addresses.find((a) => a.service === name && a.url.startsWith('http:'))?.url;
  const example = String(op.example ?? '').replace(/`/g, '').trim().replace(new RegExp(`^${method}\\s+`, 'i'), '');
  const [, target = path, rest = ''] = /^(\S+)\s*([\s\S]*)$/.exec(example) ?? [];
  const body = rest.trim() || undefined, holes = [...path.matchAll(/\{([^}]+)\}|:([A-Za-z_]\w*)/g)].map((m) => m[1] ?? m[2]);
  // a POST, PUT or PATCH takes a body unless its request says it takes none, whatever it writes of it
  const needsBody = ['POST', 'PUT', 'PATCH'].includes(method) && !NO_BODY.test(String(op.request ?? ''));
  if (need && applied !== need.replace(/^scn:/, '')) problems.push(`needs ${need} applied on ${env}: laru scenario apply ${need} --env ${env}`);
  else if (!svc) problems.push(`${name} does not run in ${env}`);
  else if (!RUNNING.has(svc.health)) problems.push(`${name} is not running in ${env}: it is ${svc.health}`);
  else if (!url) problems.push(`${name} has no HTTP address in ${env}`);
  else if (!example && holes.length) problems.push(`no example for ${holes.join(', ')}: write the path it is sent to in its example`);
  else if (!pathRe(path).test(target.split('?')[0])) problems.push(`its example ${target} is not a path of ${path}`);
  else if (body === undefined && needsBody) problems.push('no example of its body: write it as JSON after the path in its example, or `none` as its request');
  else if (body !== undefined && !isJson(body)) problems.push('its example body is not JSON');
  else {
    try {
      const a = await send(`${url.replace(/\/$/, '')}${target}`, method, body);
      Object.assign(out, { got: a.status, ms: a.ms });
      answerProblems(c, op, key, a, problems);
    } catch (e) { problems.push(`no answer from ${name}: ${(e as Error).message}`); }
    out.status = problems.length ? 'failed' : 'passed';
  }
  return out;
}

const reportsDir = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'contract-tests');

/**
 * Every operation of the contracts (or of one) against an env, one at a time and in their order (a POST before the GET
 * that reads it). `applied`: the scenario applied on the env, which a contract's `scenario` asks for.
 */
export async function testContracts(ws: Workspace, k: Knowledge, env: string, view: EnvView, o: { contract?: string; applied?: string; each?: ContractProgress } = {}): Promise<ContractRun> {
  const contracts = k.pieces.filter((p) => p.type === 'contract' && (!o.contract || p.id === o.contract));
  if (o.contract && !contracts.length) throw new WorkspaceError('no such contract', 'contract');
  const at = Date.now(), cases: ContractCase[] = [], ops = (c: (typeof contracts)[number]) => ((c.fields.operations ?? []) as Row[]).filter((r) => r.method && r.path);
  const total = contracts.reduce((n, c) => n + ops(c).length, 0);
  for (const c of contracts) {
    const mine: ContractCase[] = [];
    for (const op of ops(c)) {
      o.each?.({ contract: c.id, operation: `${op.method} ${op.path}` }, cases.length + mine.length, total);
      mine.push(await testOperation(c, op, env, view, o.applied));
      o.each?.({ contract: c.id, operation: `${op.method} ${op.path}` }, cases.length + mine.length, total, mine.at(-1));
    }
    cases.push(...mine);
    // a run that sent nothing says nothing of the contract: the last one that sent keeps its word
    if (mine.every((x) => x.status === 'skipped')) continue;
    mkdirSync(join(reportsDir(ws), env), { recursive: true });
    writeFileSync(join(reportsDir(ws), env, `${c.id.replace(/[^\w.-]+/g, '~')}.xml`), junitXml(mine.map((x) => ({ classname: x.contract, name: `${x.method} ${x.path}`, status: x.status, ms: x.ms, message: x.problems.join('\n') || undefined })), at));
  }
  return { env, at, cases };
}

/** Said before each operation is sent (how many are done of all) and after (with its case). */
export type ContractProgress = (at: { contract: string; operation: string }, done: number, total: number, c?: ContractCase) => void;

/** Each contract's newest result on any env, read back from its JUnit report. */
export function contractReports(ws: Pick<Workspace, 'root'>): ContractRun[] {
  const dir = reportsDir(ws), newest = new Map<string, ContractRun>();
  for (const env of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []) {
    for (const f of readdirSync(join(dir, env)).filter((n) => n.endsWith('.xml'))) {
      const r = parseJunit(readFileSync(join(dir, env, f), 'utf8')), id = r.cases[0]?.classname;
      if (!id || (newest.get(id)?.at ?? -1) >= (r.at ?? 0)) continue;
      newest.set(id, { env, at: r.at ?? 0, cases: r.cases.map((x) => ({ contract: id, method: x.name.split(' ')[0], path: x.name.slice(x.name.indexOf(' ') + 1), status: x.status, ...(x.ms !== undefined ? { ms: x.ms } : {}), problems: x.message ? x.message.split('\n') : [] })) });
    }
  }
  return [...newest.values()];
}

/** A run as the CLI and the agent read it: one line per operation, then the count. */
export function contractLines(r: ContractRun): string[] {
  const n = (s: CaseStatus) => r.cases.filter((x) => x.status === s).length;
  return [
    ...r.cases.map((x) => `${x.status === 'passed' ? '✓' : x.status === 'failed' ? '✕' : '·'} ${x.contract} ${x.method} ${x.path}${x.got ? ` → ${x.got}${x.ms !== undefined ? ` (${x.ms} ms)` : ''}` : ''}${x.problems.length ? `\n    ${x.problems.join('\n    ')}` : ''}`),
    r.cases.length ? `${n('passed')} passed, ${n('failed')} failed, ${n('skipped')} skipped on ${r.env}` : 'No contract declares an operation to test.',
  ];
}
