/**
 * Security beside the documentation: what each endpoint's code asks of its caller (read in every language) against its
 * contract operation's «Auth», and the threats the map suggests a threat model consider, STRIDE by STRIDE: endpoints
 * that take calls with no auth in their code, calls to external systems, stores holding secrets as the Secrets piece
 * says, endpoints that take files. A suggestion a row of the Architecture's «Modelo de amenazas» covers says so.
 */
import type { ChaosResult } from '../chaostests.ts';
import { normalizePath, type Auth } from '@laru/detect';
import type { Graph } from '../graph.ts';
import type { MapNode } from '../model.ts';
import type { Row } from './piece.ts';
import type { Knowledge, Loaded } from './store.ts';
import { DATA_CLASSES, ZONES, type STRIDE } from './standard.ts';
import type { DdlTable } from './ddl.ts';
import type { ConventionResult } from './coverage.ts';

export type Stride = (typeof STRIDE)[number];
export type Need = Omit<Auth, 'via'>;

/** A contract operation's «Auth» as written: `none`, `required` or `roles: admin, support`; undefined when it says something else. */
export function authCell(cell = ''): Need | undefined {
  const c = cell.trim(),
    roles = /^roles\s*:\s*(.*\S)$/i.exec(c)?.[1];
  if (/^none$/i.test(c)) return { need: 'none' };
  if (/^required$/i.test(c)) return { need: 'required' };
  return roles
    ? {
        need: 'roles',
        roles: roles
          .split(',')
          .map((r) => r.trim())
          .filter(Boolean),
      }
    : undefined;
}
/** As a contract writes it: `none`, `required`, `roles: admin`. */
export const authText = (a: Need) =>
  a.need === 'roles' ? `roles: ${a.roles?.length ? a.roles.join(', ') : 'nobody'}` : a.need;
/** `ROLE_ADMIN`, `Admin` and `admin` are one role. */
const roleSet = (a: Need) =>
  [...new Set((a.roles ?? []).map((r) => r.toLowerCase().replace(/^role_/, '')))].sort().join();

export interface AuthMismatch {
  contract: Loaded;
  row: number;
  op: string;
  said: string;
  code: string;
  via: string;
}
/** Each operation whose «Auth» says other than what its endpoint's code asks; one whose code says nothing (a global filter, a gateway) is not judged. */
export function authMismatches(k: Pick<Knowledge, 'pieces'>, g: Graph): AuthMismatch[] {
  const out: AuthMismatch[] = [];
  for (const c of k.pieces.filter((p) => p.type === 'contract'))
    ((c.fields.operations ?? []) as Row[]).forEach((o, row) => {
      const said = authCell(o.auth),
        method = String(o.method ?? '').toUpperCase();
      if (!said || !o.service) return;
      const ep = g
        .outOf(o.service)
        .filter((f) => f.p === 'exposes')
        .map((f) => g.nodes.get(f.o))
        .find(
          (n) =>
            (n?.attrs?.method === method || n?.attrs?.method === 'ANY') &&
            normalizePath(String(n.attrs?.path)) === normalizePath(o.path ?? ''),
        );
      const code = ep?.attrs?.auth as Auth | undefined;
      if (code && (code.need !== said.need || roleSet(code) !== roleSet(said)))
        out.push({
          contract: c,
          row,
          op: `${method} ${o.path}`,
          said: authText(said),
          code: authText(code),
          via: code.via,
        });
    });
  return out;
}

/** One operation of a contract in the authorization matrix: who it says may call it, and what its endpoint's code asks. */
export interface AuthzOp {
  contract: string;
  /** `GET /orders/{id}`, or a GraphQL operation by its kind and name: `mutation createOrder` */
  op: string;
  method: string;
  path: string;
  /** its example request, as the contract writes it */
  example?: string;
  service?: string;
  /** its «Auth»: undefined when nothing (or something unreadable) is written */
  declared?: Need;
  /** what its endpoint's code asks; undefined when its code says nothing */
  code?: Auth;
  /** the code asks other than what is declared */
  mismatch: boolean;
}
/** A GraphQL operation by its kind and name, as its summary starts: «query `getDashboardStats`: …» */
const GQL = /^\s*(query|mutation|subscription)\s+`?([A-Za-z_]\w*)`?/i;
/** Who may call each operation of every contract, the roles they name, and where its code asks otherwise. */
export function authzMatrix(k: Pick<Knowledge, 'pieces'>, g: Graph | null): { roles: string[]; ops: AuthzOp[] } {
  const ops: AuthzOp[] = [];
  for (const c of k.pieces.filter((p) => p.type === 'contract'))
    for (const o of (c.fields.operations ?? []) as Row[]) {
      const method = String(o.method ?? '').toUpperCase(), path = String(o.path ?? ''),
        gql = /graphql$/i.test(path) ? GQL.exec(String(o.summary ?? '')) : null;
      const declared = authCell(o.auth);
      const ep = g && o.service ? g.outOf(o.service).filter((f) => f.p === 'exposes').map((f) => g.nodes.get(f.o))
        .find((n) => (n?.attrs?.method === method || n?.attrs?.method === 'ANY') && normalizePath(String(n.attrs?.path)) === normalizePath(path)) : undefined;
      const code = ep?.attrs?.auth as Auth | undefined;
      ops.push({
        contract: c.id, op: gql ? `${gql[1].toLowerCase()} ${gql[2]}` : `${method} ${path}`, method, path, ...(o.example ? { example: String(o.example) } : {}), ...(o.service ? { service: o.service } : {}),
        ...(declared ? { declared } : {}), ...(code ? { code } : {}),
        mismatch: Boolean(declared && code && (code.need !== declared.need || roleSet(code) !== roleSet(declared))),
      });
    }
  const roles = [...new Set(ops.flatMap((x) => (x.declared?.roles ?? []).map((r) => r.toLowerCase().replace(/^role_/, ''))))].sort();
  return { roles, ops };
}

/** A threat's element as the map's id: written by hand, it may name a piece by the kind it had (`svc:` read now as `ds:`). */
export function elementOf(g: Graph, raw: string): string | undefined {
  const parts = arrow(raw).split(' -> ');
  const ids = parts.map((p) => {
    if (g.nodes.has(p)) return p;
    const m = /^(?:svc|ds|ext):(.+)$/.exec(p);
    return m ? ['svc', 'ds', 'ext'].map((k) => `${k}:${m[1]}`).find((x) => g.nodes.has(x)) : undefined;
  });
  return ids.every(Boolean) && ids.length <= 2 ? ids.join(' -> ') : undefined;
}

/** A threat the map suggests: the element it threatens, its STRIDE category, and why, with a stable key and its values for the interface. */
export interface ThreatHint {
  element: string;
  stride: Stride;
  key: string;
  text: string;
  params: Record<string, string | number>;
  modeled: boolean;
}

/** A health probe a platform reads with no auth: `GET /health`, `/actuator/health/liveness`, `/q/health/ready`, `/readyz`; never `PATCH /orders/{id}/status` */
const PROBE =
  /^(?:\/(?:actuator|q|api|_?internal|v\d+))?\/(?:health\w*(?:\/(?:live|ready|started|startup)\w*)?|readyz?|livez?|ping|status)$/i;
const probe = (n: MapNode) =>
  ['GET', 'HEAD', 'ANY'].includes(String(n.attrs?.method)) && PROBE.test(String(n.attrs?.path));
const FILE_TYPE = /file|upload|multipart|blob|stream/i;
// ponytail: an endpoint takes files when a parameter says so, else by its name; a route with no such words is missed
const UPLOAD_NAME = /\b(?:uploads?|attach(?:ments?)?|imports?|avatars?|receipts?|files?)\b/;
/** `uploadReceipt`, `file_upload`, `/api/files` as words: `profile` is no file */
const words = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\W]+/g, ' ')
    .toLowerCase();
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'ANY']);
/** The first five, and `…` for the rest: the count is said beside it */
/**
 * A name written as prose, said mid-sentence: «Contraseña inicial de Jenkins» is «contraseña inicial de Jenkins»; an
 * identifier, an acronym or a name before another capital (`SECRET_KEY`, `GitHub token`, `Stripe API key`) as written.
 */
const midSentence = (s: string) => (/^\p{Lu}\p{Ll}+\s+\p{Ll}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const some = (xs: string[], n = 5) => xs.slice(0, n).join(', ') + (xs.length > n ? ', …' : '');
export const arrow = (s = '') => s.trim().replace(/\s*(?:->|→)\s*/g, ' -> ');

/**
 * A service's endpoints, not a catch-all `/**`: those its code serves, and those laru.yaml declares (a GraphQL endpoint,
 * a route a framework adds) when Spring Security's chain says what they ask: one with nothing known about it is not judged.
 */
const endpointsOf = (g: Graph, svc: string) =>
  g
    .outOf(svc)
    .filter((f) => f.p === 'exposes')
    .map((f) => g.nodes.get(f.o))
    .filter((n): n is MapNode => n?.type === 'endpoint' && !(n.attrs?.declared && !n.attrs?.auth) && !String(n.attrs?.path).endsWith('/**'));
/** A service's endpoints that take calls with no auth in their code, health probes aside; those that change something first: they are the ones an anonymous caller hurts most. */
export const openEndpoints = (g: Graph, svc: string): string[] =>
  endpointsOf(g, svc)
    .filter((n) => [undefined, 'none'].includes((n.attrs?.auth as Auth | undefined)?.need) && !probe(n))
    .sort((a, b) => Number(a.attrs?.method === 'GET') - Number(b.attrs?.method === 'GET'))
    .map((n) => n.name);

/** What a threat model should consider, from the map and the Secrets pieces; `modeled` when a row of an Architecture's «Modelo de amenazas» has its element (or the far end of its flow) and category. */
export function threatsToConsider(k: Pick<Knowledge, 'pieces'>, g: Graph | null): ThreatHint[] {
  if (!g) return [];
  const rows = k.pieces.filter((p) => p.type === 'architecture').flatMap((p) => (p.fields.threats ?? []) as Row[]);
  const out: ThreatHint[] = [];
  const add = (element: string, stride: Stride, key: string, text: string, params: ThreatHint['params']) =>
    out.push({
      element,
      stride,
      key,
      text,
      params,
      modeled: rows.some(
        (r) =>
          // a flow counts by a row for itself or for its far end: a row on the caller covers no other external it calls
          r.stride === stride &&
          (arrow(r.element) === element ||
            (element.includes(' -> ') && arrow(r.element) === element.split(' -> ')[1])),
      ),
    });

  for (const svc of g.ofType('service')) {
    const eps = endpointsOf(g, svc.id);
    const open = openEndpoints(g, svc.id);
    if (open.length)
      add(
        svc.id,
        'spoofing',
        'threat-no-auth',
        `${open.length} endpoints of ${svc.name} take calls with no auth in their code: ${some(open)}. Who may call them, and how does it know who calls?`,
        { service: svc.name, count: open.length, endpoints: some(open) },
      );
    const files = eps
      .filter(
        (n) =>
          WRITES.has(String(n.attrs?.method)) &&
          (((n.attrs?.params ?? []) as Array<{ in: string; name: string; type?: string }>).some(
            (p) => p.in === 'form' && FILE_TYPE.test(p.type ?? p.name),
          ) ||
            UPLOAD_NAME.test(words(`${n.attrs?.path} ${n.attrs?.handler ?? ''}`))),
      )
      .map((n) => n.name);
    if (files.length)
      add(
        svc.id,
        'tampering',
        'threat-upload',
        `${files.length} endpoints of ${svc.name} take files: ${some(files)}. Their size, type and content come from the caller: what limits and checks them before it is stored or read?`,
        { service: svc.name, count: files.length, endpoints: some(files) },
      );
  }

  // a service's calls to an external system (`uses` an API, `calls` a mail server): what leaves the system, and what comes
  // back from outside it; a container its compose runs beside it (`infra`) is not outside
  const calls = new Map<string, [MapNode, MapNode]>();
  for (const f of g.map.facts) {
    const ext = g.nodes.get(f.o),
      from = g.nodes.get(f.s),
      svc = from?.type === 'endpoint' && from.service ? g.nodes.get(from.service) : from;
    if (
      (f.p === 'calls' || f.p === 'uses') &&
      ext?.type === 'external' &&
      ext.kind !== 'infra' &&
      svc?.type === 'service'
    )
      calls.set(`${svc.id} -> ${ext.id}`, [svc, ext]);
  }
  for (const [element, [svc, ext]] of calls)
    add(
      element,
      'information-disclosure',
      'threat-external',
      `${svc.name} calls ${ext.name}: what it sends leaves the system and what it answers comes from outside. Over TLS, with which credentials, and what reaches it of the people's data?`,
      { service: svc.name, external: ext.name },
    );

  // the stores and systems a Secrets piece says hold its secrets
  const holders = new Map<string, { n: MapNode; secrets: string[]; piece: string }>();
  const stores = [...g.ofType('datastore'), ...g.ofType('external')];
  for (const sp of k.pieces.filter((p) => p.type === 'secrets'))
    for (const r of (sp.fields.needs ?? []) as Row[]) {
      const lives = r.lives ?? '';
      for (const n of stores.filter(
        (x) =>
          lives.includes(x.id) ||
          (x.name.length >= 3 &&
            new RegExp(`(^|[^\\w-])${x.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w-]|$)`, 'i').test(lives)),
      )) {
        const h = holders.get(n.id) ?? holders.set(n.id, { n, secrets: [], piece: sp.title }).get(n.id)!;
        // the piece's markdown («usuario `postgres`») stays in the piece: titles and spoken text say it plain, mid-sentence
        if (r.secret) h.secrets.push(midSentence(String(r.secret).replace(/`/g, '')));
      }
    }
  for (const { n, secrets, piece } of holders.values())
    add(
      n.id,
      'information-disclosure',
      'threat-secrets-store',
      `${n.name} holds ${some(secrets)}, as «${piece}» says: who can read it, is it encrypted, and what does a leak open?`,
      { store: n.name, secrets: some(secrets), piece },
    );
  return out;
}

export type Zone = (typeof ZONES)[number];
/** Why Laru proposes a zone for an element no row of «Zonas de confianza» places: the web says each in its words. */
export type ZoneWhy = 'external' | 'store' | 'front' | 'open-endpoints' | 'internal' | 'infra';
export interface ZoneOf { element: string; name: string; zone: Zone; declared: boolean; why?: ZoneWhy; said?: string; ports: number[];
  /** ports published on this machine's loopback only (`127.0.0.1:5432:5432`): not reached from outside it */
  local?: number[] }
const PLACED = new Set(['service', 'datastore', 'external']);
const LOOPBACK = /^(?:127\.|::1$|localhost$)/;
/**
 * The ports an element publishes on the host (compose's `5432:5432`), not those it listens on inside its network: those
 * reached from outside the machine, and (`local`) those published on its loopback only (`127.0.0.1:5432:5432`).
 */
const hostPorts = (n: MapNode, local = false): number[] =>
  ((n.attrs?.ports ?? []) as Array<{ host?: unknown; ip?: unknown }>).flatMap((p) => (p && typeof p === 'object' && typeof p.host === 'number' && LOOPBACK.test(String(p.ip ?? '')) === local ? [p.host] : []));

/** Each service, store and external system with its trust zone: as the Architecture's «Zonas de confianza» says, else proposed from the map. */
export function trustZones(k: Pick<Knowledge, 'pieces'>, g: Graph | null): ZoneOf[] {
  if (!g) return [];
  const rows = new Map(k.pieces.filter((p) => p.type === 'architecture').flatMap((p) => (p.fields.zones ?? []) as Row[])
    .filter((r) => (ZONES as readonly string[]).includes(String(r.zone))).map((r) => [String(r.element).trim(), r]));
  return g.map.nodes.filter((n) => PLACED.has(n.type)).map((n): ZoneOf => {
    const r = rows.get(n.id), ports = hostPorts(n), local = hostPorts(n, true), lo = local.length ? { local } : {};
    if (r) return { element: n.id, name: n.name, zone: r.zone as Zone, declared: true, ...(r.why ? { said: String(r.why) } : {}), ports, ...lo };
    const why: ZoneWhy = n.type === 'datastore' ? 'store' : n.type === 'external' ? (n.kind === 'infra' ? 'infra' : 'external')
      : n.kind === 'web' ? 'front' : openEndpoints(g, n.id).length ? 'open-endpoints' : 'internal';
    const zone: Zone = why === 'store' ? 'data' : why === 'external' ? 'internet' : why === 'front' || why === 'open-endpoints' ? 'perimeter' : 'internal';
    return { element: n.id, name: n.name, zone, declared: false, why, ports, ...lo };
  });
}

/** A call between two elements of different zones: out to a less trusted one, into the next, or skipping one on the way in. */
export interface Crossing { from: string; to: string; fromZone: Zone; toZone: Zone; way: 'out' | 'in' | 'skips' }
const RANK: Record<Zone, number> = { internet: 0, perimeter: 1, internal: 2, data: 3 };
/** The calls, reads and writes between elements of different zones, once per pair; an endpoint's call is its service's. */
export function zoneCrossings(g: Graph | null, zones: ZoneOf[]): Crossing[] {
  if (!g) return [];
  const at = new Map(zones.map((z) => [z.element, z.zone])), seen = new Set<string>(), out: Crossing[] = [];
  for (const f of g.map.facts) {
    if (!['calls', 'uses', 'reads', 'writes', 'forwards-to'].includes(f.p)) continue;
    const s = g.nodes.get(f.s)?.type === 'endpoint' ? g.nodes.get(f.s)?.service : f.s, o = g.nodes.get(f.o)?.type === 'endpoint' ? g.nodes.get(f.o)?.service : f.o;
    const a = s ? at.get(s) : undefined, b = o ? at.get(o) : undefined;
    if (!a || !b || a === b || seen.has(`${s} ${o}`)) continue;
    seen.add(`${s} ${o}`);
    out.push({ from: s!, to: o!, fromZone: a, toZone: b, way: RANK[b] < RANK[a] ? 'out' : RANK[b] - RANK[a] > 1 ? 'skips' : 'in' });
  }
  return out;
}

export type DataClass = (typeof DATA_CLASSES)[number];
/** A column with its class: as a Data model's «Clasificación de datos» says, else proposed from its name; `who` reads or writes its table. */
export interface ClassifiedColumn { table: string; column: string; class: DataClass; declared: boolean; why?: string }
// ponytail: by the column's name alone, in English and Spanish; a column named otherwise (`x1`, `datos`) is not proposed
const NAMED: Array<[DataClass, RegExp]> = [
  ['secret', /(?:^|_)(?:pass(?:word|wd)?|pwd|contrase(?:n|ñ)a|clave|secret|token|api_?key|private_?key|salt|otp|pin|code_?recovery|recovery_?code|codigo_?recuperacion|hash(?:ed)?_?password|password_?hash)(?:_|$)/],
  ['financial', /(?:^|_)(?:card(?:_?number)?|tarjeta|pan|cvv|cvc|iban|swift|bic|account_?(?:number|no)|cuenta_?bancaria|bank(?:_?account)?|tax_?id|nit|rut)(?:_|$)/],
  ['personal', /(?:^|_)(?:e?mail|correo|phone|tel(?:efono)?|mobile|celular|address|direccion|street|calle|city|ciudad|zip|postal|birth(?:_?date|day)?|fecha_?nacimiento|dni|cedula|ssn|passport|pasaporte|document(?:_?number)?|documento|first_?name|last_?name|full_?name|nombres?|apellidos?|ip_?address|lat(?:itude)?|lon(?:gitude)?|gender|genero)(?:_|$)/],
];
/** A table of people, where a bare `name` is a person's. */
const PEOPLE = /^(?:customers?|users?|usuarios?|clientes?|persons?|people|personas?|employees?|empleados?|accounts?|cuentas?|profiles?|perfiles?|members?|miembros?|patients?|pacientes?)$/i;
const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
/** What a name says its value is (`password`, `emailCustomer`, `card_number`): secret, financial or personal, or nothing. */
export const nameClass = (name: string): DataClass | undefined => NAMED.find(([, re]) => re.test(snake(name)))?.[0];
/** Every column of the DDL that is personal, financial or secret, by its Data model's row or its name; declared public or internal ones too. */
export function classifyColumns(ddl: Map<string, DdlTable>, k: Pick<Knowledge, 'pieces'>): ClassifiedColumn[] {
  const rows = k.pieces.filter((p) => p.type === 'data-model').flatMap((p) => (p.fields.classes ?? []) as Row[])
    .filter((r) => (DATA_CLASSES as readonly string[]).includes(String(r.class)));
  const said = (table: string, column: string) => rows.find((r) => { const c = String(r.column ?? '').toLowerCase().trim(); return c === `${table}.${column}` || c === `${table.split('.').pop()}.${column}`; });
  const out: ClassifiedColumn[] = [];
  for (const [table, t] of [...ddl].sort(([a], [b]) => a.localeCompare(b)))
    for (const written of t.columns) {
      // the DDL keeps a column with its type (`email VARCHAR(255)`): its name is the first word
      const column = written.trim().split(/\s+/)[0].replace(/^["`[]|["`\]]$/g, '');
      const r = said(table, column.toLowerCase());
      if (r) { out.push({ table, column, class: r.class as DataClass, declared: true, ...(r.why ? { why: String(r.why) } : {}) }); continue; }
      const hit = nameClass(column) ?? (PEOPLE.test(table.split('.').pop()!) && /^(?:name|nombre)$/i.test(column) ? 'personal' : undefined);
      if (hit) out.push({ table, column, class: hit, declared: false });
    }
  return out;
}

/** How a piece of a threat's evidence stands: it holds, it fails, or nothing says yet. */
export type ProofState = 'ok' | 'failing' | 'unknown';
export interface Proof { ref: string; state: ProofState; why: 'flow-passed' | 'flow-failed' | 'flow-not-run' | 'conv-kept' | 'conv-broken' | 'conv-unchecked' | 'finding-open' | 'finding-none' | 'chaos-held' | 'chaos-broke' | 'chaos-not-run' | 'unknown-ref' }
/** What a threat's evidence is read against: each flow's last result, each convention's evaluation, the open findings, the chaos results. */
export interface ProofData { flows: Map<string, string>; conventions: Map<string, Pick<ConventionResult, 'violations' | 'unchecked' | 'checked'>>; findings: Array<{ type: string; subject: string; accepted?: unknown }>; chaos?: ChaosResult[] }
/** The refs a threat row's «Evidence» names, by commas or spaces, a [[link]] as its id. */
const refsOf = (row: Row) => String(row.evidence ?? '').split(/[\s,;]+/).map((x) => x.replace(/^\[\[|\]\]$/g, '').trim()).filter(Boolean);
/**
 * A threat row's «Evidencia», each reference with how it stands: a flow (`flow:x`, an abuse case that the attack fails)
 * by its last run, a convention (`conv:x`, a rule the code keeps) by its evaluation, a finding type (`dast-csp`) by
 * whether one is open on the threat's element or one of its endpoints, `chaos` (a denial of service) by the flows played
 * with its piece down. Separated by commas or spaces.
 */
export function threatProof(row: Row, d: ProofData): Proof[] {
  const element = arrow(String(row.element ?? ''));
  return refsOf(row).map((ref): Proof => {
    if (ref.startsWith('flow:')) {
      const st = d.flows.get(ref);
      return { ref, state: st === 'passed' ? 'ok' : st ? 'failing' : 'unknown', why: st === 'passed' ? 'flow-passed' : st ? 'flow-failed' : 'flow-not-run' };
    }
    if (ref === 'chaos') {
      // its piece taken down while the flows that use it play (laru security chaos): they all passed, or one failed
      const c = d.chaos?.find((x) => x.element === element && x.threat === String(row.threat ?? ''));
      return c?.outcome === 'held' ? { ref, state: 'ok', why: 'chaos-held' } : c?.outcome === 'broke' ? { ref, state: 'failing', why: 'chaos-broke' } : { ref, state: 'unknown', why: 'chaos-not-run' };
    }
    if (ref.startsWith('conv:')) {
      const c = d.conventions.get(ref);
      if (!c) return { ref, state: 'unknown', why: 'unknown-ref' };
      return c.violations.length ? { ref, state: 'failing', why: 'conv-broken' } : c.unchecked?.length || !c.checked ? { ref, state: 'unknown', why: 'conv-unchecked' } : { ref, state: 'ok', why: 'conv-kept' };
    }
    const type = ref.replace(/^finding:/, '');
    if (!/^[a-z]+(?:-[a-z0-9]+)+$/.test(type)) return { ref, state: 'unknown', why: 'unknown-ref' };
    const ends = element.split(' -> ');
    const open = d.findings.some((f) => f.type === type && !f.accepted && ends.some((e) => { const name = e.replace(/^\w+:/, ''); return f.subject === e || f.subject.startsWith(`${e}:`) || f.subject.startsWith(`ep:${name}:`) || f.subject.endsWith(`:${name}`); }));
    return { ref, state: open ? 'failing' : 'ok', why: open ? 'finding-open' : 'finding-none' };
  });
}
/** An abuse case (a flow of kind `abuse`): how its last run went, and the threats whose «Evidence» names it. */
/** `replays`: the vulnerability Laru found that it replays, by its key (replays.ts) */
export interface AbuseCase { id: string; title: string; last?: string; replays?: string; threats: Array<{ architecture: string; index: number; element: string; stride: string; status: string }> }
/** Every abuse case, with its last run (`flows`: `flow:x` → its last status) and the threats it is the evidence of. */
export function abuseCases(k: Pick<Knowledge, 'pieces'>, flows: Map<string, string>): AbuseCase[] {
  const rows = k.pieces.filter((p) => p.type === 'architecture').flatMap((p) => ((p.fields.threats ?? []) as Row[]).map((r, index) => ({ architecture: p.id, index, r })));
  return k.pieces.filter((p) => p.type === 'flow' && p.kind === 'abuse').map((f) => ({
    id: f.id, title: f.title, ...(flows.get(f.id) ? { last: flows.get(f.id) } : {}), ...(typeof f.meta?.replays === 'string' ? { replays: f.meta.replays } : {}),
    threats: rows.filter(({ r }) => refsOf(r).includes(f.id)).map(({ architecture, index, r }) => ({ architecture, index, element: String(r.element ?? ''), stride: String(r.stride ?? ''), status: String(r.status ?? 'open') })),
  }));
}

/** A threat by its evidence: proven when every piece holds, failing when one fails, unproven when it has none or none says yet. */
export const proofOf = (ps: Proof[]): 'proven' | 'failing' | 'unproven' => (ps.some((p) => p.state === 'failing') ? 'failing' : ps.length && ps.every((p) => p.state === 'ok') ? 'proven' : 'unproven');

// ponytail: a decision is about security by its words (English and Spanish); one that says it otherwise is not seen
const SECURITY_WORDS = /\b(?:auth\w*|autentica\w*|autoriza\w*|jwt|tokens?|sesi(?:o|ó)n(?:es)?|sessions?|contrase(?:n|ñ)as?|passwords?|cifr\w*|encrypt\w*|hash\w*|tls|https|cors|csrf|secret\w*|secretos?|permis\w*|roles?|vault|xss|inyecci\w*|injection|ataques?|attacks?|vulnerab\w*)\b/i;
export interface SecurityDecision { id: string; title: string; status: string; parent?: string; conventions: string[]; checked: boolean }
/**
 * The decisions that decide something about security (by their title and what they decide: a context that only mentions
 * it is not one, nor a word in code: the schema `auth`), each with the conventions that
 * name it (a relation or a link in their text) and whether one of them has a rule Laru checks (`check`): a security
 * decision nothing checks is kept only by memory.
 */
export function securityDecisions(k: Pick<Knowledge, 'pieces'>): SecurityDecision[] {
  const convs = k.pieces.filter((p) => p.type === 'convention' && p.status !== 'deprecated');
  return k.pieces.filter((p) => p.type === 'decision' && (p.status === 'accepted' || p.status === 'proposed') && SECURITY_WORDS.test(`${p.title} ${String(p.fields.decision ?? '')}`.replace(/`[^`]*`/g, ' ')))
    .map((d) => {
      const naming = convs.filter((c) => Object.values(c.relations ?? {}).some((xs) => xs?.includes(d.id)) || Object.values(c.meta ?? {}).some((v) => ([] as string[]).concat(v).includes(d.id)) || JSON.stringify(c.fields).includes(d.id));
      return { id: d.id, title: d.title, status: d.status, ...(d.parent ? { parent: d.parent } : {}), conventions: naming.map((c) => c.id), checked: naming.some((c) => ((c.fields.check ?? []) as unknown[]).length > 0) };
    });
}
