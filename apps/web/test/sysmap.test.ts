/** A flow's map: how a trace folds into the system map's edges. Pure, so it is checked here instead of by eye. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Exchange, Participant, Trace } from '@laru/trace';
import type { Fact, MapNode, SystemMap } from '@laru/core';
import { labelSize } from '@laru/diagrams';
import { appsOf, archGraph, expectedGraph, flowGraph, groupsOf, homeOf, layout, litBy, NODE_H, NODE_W, pieceOn, type MapEdge } from '../src/lib/sysmap.ts';

const nodes: MapNode[] = [
  { id: 'svc:frontend', type: 'service', name: 'frontend', kind: 'web' },
  { id: 'svc:api-gateway', type: 'service', name: 'api-gateway', kind: 'spring' },
  { id: 'svc:file-service', type: 'service', name: 'file-service', kind: 'spring' },
  { id: 'svc:antivirus-service', type: 'service', name: 'antivirus-service', kind: 'spring' },
  { id: 'svc:notification-service', type: 'service', name: 'notification-service', kind: 'spring' },
  { id: 'ds:postgres', type: 'datastore', name: 'postgres', kind: 'relational' },
  { id: 'ds:kafka', type: 'datastore', name: 'kafka', kind: 'queue' },
  { id: 'ep:file-service:GET /api/files', type: 'endpoint', name: 'GET /api/files', service: 'svc:file-service' },
  { id: 'topic:file.uploaded', type: 'topic', name: 'file.uploaded' },
];
// The code knows frontend → api-gateway → file-service, file-service using postgres and the upload event; not
// notification-service.
const facts: Fact[] = [
  { s: 'svc:file-service', p: 'publishes', o: 'topic:file.uploaded', origin: 'extracted' },
  { s: 'svc:antivirus-service', p: 'consumes', o: 'topic:file.uploaded', origin: 'extracted' },
  { s: 'svc:frontend', p: 'calls', o: 'svc:api-gateway', origin: 'extracted' },
  { s: 'svc:api-gateway', p: 'forwards-to', o: 'ep:file-service:GET /api/files', origin: 'extracted' },
  { s: 'svc:file-service', p: 'uses', o: 'ds:postgres', origin: 'extracted' },
];
const map: SystemMap = { version: 1, app: 'vaultflow', builtAt: '', repos: [], nodes, facts };
const g = {
  map, nodes: new Map(nodes.map((n) => [n.id, n])),
  out: (id: string) => facts.filter((f) => f.s === id), in: (id: string) => facts.filter((f) => f.o === id),
};
const P: Participant[] = [
  { id: 'browser', name: 'Navegador', type: 'browser' },
  { id: 'runner', name: 'Prueba', type: 'runner' },
  ...nodes.filter((n) => n.type !== 'endpoint').map((n): Participant => ({ id: n.name, name: n.name, type: n.type === 'datastore' ? 'datastore' : 'service', node: n.id })),
];
let t = 0;
const ex = (id: string, from: string, to: string, more: Partial<Exchange> = {}): Exchange => ({ id, kind: 'http', from, to, t0: t++, t1: t, label: id, ok: true, origin: 'observed', ...more });
const exchanges: Exchange[] = [
  ex('page', 'browser', 'frontend', { step: 1 }),
  ex('login', 'frontend', 'api-gateway', { step: 3, status: 400, ok: false }),
  ex('stream', 'frontend', 'api-gateway', { kind: 'sse', step: 1 }),
  ex('list', 'api-gateway', 'file-service', { step: 1 }),
  ex('q1', 'file-service', 'postgres', { kind: 'sql', table: 'file_service.files', step: 1 }),
  ex('q2', 'file-service', 'postgres', { kind: 'sql', table: 'file_service.folders', step: 1 }),
  ex('pub', 'file-service', 'kafka', { kind: 'kafka', topic: 'file.uploaded', origin: 'derived', step: 2 }),
  ex('sub', 'kafka', 'antivirus-service', { kind: 'kafka', topic: 'file.uploaded', origin: 'derived', step: 2 }),
  ex('role', 'runner', 'api-gateway', { step: 4, status: 400, ok: false }),
  ex('notify', 'api-gateway', 'notification-service', { kind: 'sse', step: 1 }),
];
const fg = flowGraph(g, { participants: P, exchanges, failure: { step: 4, message: 'boom', exchange: 'role' } });
const edge = (id: string) => fg.edges.find((e) => e.id === id)!;

test('a Kafka publish and its consume are one event edge, labelled with the topic', () => {
  const e = edge('event|svc:file-service|svc:antivirus-service');
  assert.deepEqual([e.label, e.ex], ['file.uploaded', ['pub', 'sub']]);
  // the broker in between is not drawn when every message it carried is paired
  assert.equal(fg.edges.some((x) => x.from === 'ds:kafka' || x.to === 'ds:kafka'), false);
});

test('SQL makes a store edge with its tables; a stream counts on the call that opened it', () => {
  const s = edge('store|svc:file-service|ds:postgres');
  assert.deepEqual([s.n, s.tables, s.label], [2, ['file_service.files', 'file_service.folders'], '2 SQL · files, folders']);
  const c = edge('call|svc:frontend|svc:api-gateway');
  assert.deepEqual([c.n, c.sse], [1, 1]);
  assert.match(c.label, /^1 · \+1 SSE/);
});

test('the test calling the gateway is an edge from the «Prueba» actor', () => {
  const e = edge('call|actor:runner|svc:api-gateway');
  assert.equal(fg.sub.nodes.get('actor:runner')?.name, 'Prueba');
  assert.equal(fg.sub.nodes.get('actor:runner')?.kind, 'actor');
  assert.equal(e.label, '1 · 1 falló');
});

test('only the failing hop, or a non-ok exchange of the failed step, is bad; an expected 400 elsewhere is an error', () => {
  assert.deepEqual(fg.edges.filter((e) => e.bad).map((e) => e.id), ['call|actor:runner|svc:api-gateway']);
  const login = edge('call|svc:frontend|svc:api-gateway');
  assert.deepEqual([login.errors, login.bad], [1, false]);
  assert.match(login.label, /1 con error$/);
});

test('an edge with the failing hop and an expected error elsewhere says each apart', () => {
  const x = flowGraph(g, { participants: P, exchanges: [
    ex('expected400', 'runner', 'api-gateway', { step: 2, status: 400, ok: false }),
    ex('fine', 'runner', 'api-gateway', { step: 3 }),
    ex('hop', 'runner', 'api-gateway', { step: 4, status: 400, ok: false }),
  ], failure: { step: 4, message: 'boom', exchange: 'hop' } }).edges[0];
  assert.deepEqual([x.label, x.failed, x.errors, x.bad], ['3 · 1 falló · 1 con error', 1, 1, true]);
});

test('a Kafka consume whose publisher was not seen stays on the broker', () => {
  const x = flowGraph(g, { participants: P, exchanges: [ex('sub', 'kafka', 'notification-service', { kind: 'kafka', topic: 'file.clean', origin: 'derived', step: 1 })] });
  assert.deepEqual(x.edges.map((e) => e.id), ['event|ds:kafka|svc:notification-service']);
  assert.match(x.edges[0].label, /^file\.clean/);
});

test('an edge the code does not have says so; edges from actors are never «not in the code»', () => {
  const n = edge('call|svc:api-gateway|svc:notification-service');
  assert.equal(n.inMap, false);
  assert.match(n.label, /^1 SSE · no está en el código$/);
  assert.equal(edge('call|svc:api-gateway|svc:file-service').inMap, true);
  assert.equal(edge('call|actor:browser|svc:frontend').inMap, true);
});

test('a flow that never ran expects what it needs and its steps’ services, with the code’s edges among them', () => {
  const x = expectedGraph(g, { needs: ['svc:frontend', 'ds:postgres', 'svc:nope'], steps: [{ step: 'Entrar', actor: 'Usuario', service: 'svc:api-gateway', expected: 'Entra' }, { step: 'Mirar', actor: 'Usuario', expected: 'Ve' }] });
  assert.deepEqual([...x.sub.nodes.keys()].sort(), ['ds:postgres', 'svc:api-gateway', 'svc:frontend']);
  assert.deepEqual(x.edges.map((e) => e.id), ['call|svc:frontend|svc:api-gateway']);
});

test('a non-ok exchange of the failed step is bad too, even when it is not the one the test failed on', () => {
  const x = flowGraph(g, { participants: P, exchanges: [
    ex('hop', 'runner', 'api-gateway', { step: 4, status: 400, ok: false }),
    ex('behind', 'api-gateway', 'file-service', { step: 4, status: 500, ok: false }),
    ex('earlier', 'api-gateway', 'file-service', { step: 2, status: 404, ok: false }),
  ], failure: { step: 4, message: 'boom', exchange: 'hop' } });
  const e = x.edges.find((y) => y.id === 'call|svc:api-gateway|svc:file-service')!;
  assert.deepEqual([e.bad, e.failed, e.errors, e.label], [true, 1, 1, '2 · 1 falló · 1 con error']);
});

/** A map index over a few nodes and facts, as the core builds it. */
const index = (ns: MapNode[], fs: Fact[]) => ({ map: { ...map, nodes: ns, facts: fs }, nodes: new Map(ns.map((n) => [n.id, n])), out: (id: string) => fs.filter((f) => f.s === id), in: (id: string) => fs.filter((f) => f.o === id) });

test('a table is shown by the store that contains it, not by whoever else points at it; an endpoint by its service', () => {
  const x = index([...nodes, { id: 'tbl:file_service.files', type: 'table', name: 'file_service.files' }], [
    // the service mapping the table comes first: it must not win
    { s: 'svc:file-service', p: 'maps-table', o: 'tbl:file_service.files', origin: 'extracted' },
    { s: 'ds:postgres', p: 'contains', o: 'tbl:file_service.files', origin: 'extracted' },
  ]);
  assert.equal(homeOf(x, 'tbl:file_service.files'), 'ds:postgres');
  assert.equal(homeOf(x, 'ep:file-service:GET /api/files'), 'svc:file-service');
  assert.equal(homeOf(x, 'svc:frontend'), 'svc:frontend');
  assert.equal(homeOf(x, 'svc:postgres'), 'ds:postgres', 'an address of the kind it was read as before opens what it is now');
  assert.equal(homeOf(x, 'svc:nope'), 'svc:nope');
});

test('a node keeps the piece written under the id it had before the map read it as another kind', () => {
  const x = index(nodes, []);
  const replica = { id: 'svc:postgres' }, front = { id: 'svc:frontend' };
  assert.equal(pieceOn(x, [replica, front], 'ds:postgres'), replica);
  assert.equal(pieceOn(x, [replica, front], 'svc:frontend'), front);
  assert.equal(pieceOn(x, [replica, { id: 'ds:postgres' }], 'ds:postgres')?.id, 'ds:postgres', 'its own id first');
  assert.equal(pieceOn(x, [{ id: 'mod:pagos' }], 'ds:postgres'), undefined);
});

test('a store that only sends (a broker whose publisher was not seen) is placed, with its edge', () => {
  const x = flowGraph(g, { participants: P, exchanges: [ex('sub', 'kafka', 'notification-service', { kind: 'kafka', topic: 'file.clean', origin: 'derived', step: 1 })] });
  const lay = layout(x.sub, x.edges);
  assert.deepEqual(lay.nodes.map((n) => n.node.id).sort(), ['ds:kafka', 'svc:notification-service']);
  assert.deepEqual(lay.edges.map((e) => e.id), ['event|ds:kafka|svc:notification-service']);
});

// vaultflow's pieces and the facts the code gives between them: what the full map of a flow's page draws.
const VF_SERVICES = ['frontend', 'api-gateway', 'file-service', 'antivirus-service', 'notification-service', 'batch-service'];
const VF_STORES: Array<[string, MapNode['type'], string]> = [['ds:postgres', 'datastore', 'relational'], ['ds:kafka', 'datastore', 'queue'], ['ds:minio', 'datastore', 'file'], ['ext:clamav', 'external', 'tcp']];
const VF_USES: Array<[string, string]> = [['api-gateway', 'ds:postgres'], ['file-service', 'ds:postgres'], ['file-service', 'ds:kafka'], ['file-service', 'ds:minio'], ['batch-service', 'ds:postgres'], ['batch-service', 'ds:kafka'], ['batch-service', 'ds:minio'],
  ['antivirus-service', 'ds:kafka'], ['antivirus-service', 'ext:clamav'], ['antivirus-service', 'ds:minio'], ['notification-service', 'ds:kafka'], ['antivirus-service', 'ds:postgres']];
const vfNodes: MapNode[] = [
  ...VF_SERVICES.map((n): MapNode => ({ id: `svc:${n}`, type: 'service', name: n, kind: 'spring' })),
  ...VF_STORES.map(([id, type, kind]): MapNode => ({ id, type, name: id.slice(id.indexOf(':') + 1), kind })),
  ...['file.uploaded', 'file.clean', 'file.infected'].map((n): MapNode => ({ id: `topic:${n}`, type: 'topic', name: n })),
];
const vfFacts: Fact[] = [
  ...VF_USES.map(([a, b]): Fact => ({ s: `svc:${a}`, p: 'uses', o: b, origin: 'extracted' })),
  ...[['frontend', 'api-gateway'], ['api-gateway', 'file-service'], ['api-gateway', 'batch-service'], ['api-gateway', 'antivirus-service'], ['api-gateway', 'notification-service']].map(([a, b]): Fact => ({ s: `svc:${a}`, p: 'calls', o: `svc:${b}`, origin: 'extracted' })),
  ...[['file-service', 'file.uploaded'], ['antivirus-service', 'file.clean'], ['antivirus-service', 'file.infected']].map(([a, t]): Fact => ({ s: `svc:${a}`, p: 'publishes', o: `topic:${t}`, origin: 'extracted' })),
  ...[['antivirus-service', 'file.uploaded'], ['file-service', 'file.clean'], ['file-service', 'file.infected'], ['notification-service', 'file.clean'], ['notification-service', 'file.infected']].map(([a, t]): Fact => ({ s: `svc:${a}`, p: 'consumes', o: `topic:${t}`, origin: 'extracted' })),
];
const vf = { map: { version: 1, app: 'vaultflow', builtAt: '', repos: [], nodes: vfNodes, facts: vfFacts } as SystemMap, nodes: new Map(vfNodes.map((n) => [n.id, n])), out: (id: string) => vfFacts.filter((f) => f.s === id), in: (id: string) => vfFacts.filter((f) => f.o === id) };
const fixture = (f: string): Trace[] => JSON.parse(readFileSync(new URL(`../../../packages/trace/test/fixtures/${f}`, import.meta.url), 'utf8'));
const PAGES: Array<[string, Trace[]]> = [['42 subir-fichero-limpio', fixture('limpio-42.json')], ['44 subir-fichero-infectado', fixture('infectado-44.json')]];

test('the full map of a flow’s page has every piece for the story and each case; batch-service is never used by the uploads', () => {
  for (const [name, tests] of PAGES) {
    const a = archGraph(vf, tests);
    assert.equal(a.pieces.length, 10, name);
    for (const id of a.pieces.map((p) => p.id)) assert.ok(a.sub.nodes.has(id), `${name}: ${id} is on the map`);
    assert.deepEqual([...a.sub.nodes.keys()].filter((id) => id.startsWith('actor:')).sort(), ['actor:browser', 'actor:runner'], name);
    assert.equal(a.lits.length, tests.length);
    for (const l of a.lits) assert.ok(!l.nodes.has('svc:batch-service'), `${name}: batch-service untouched`);
    // the story goes through the other nine
    assert.equal(a.pieces.filter((p) => a.lits[0].nodes.has(p.id)).length, 9, name);
  }
});

test('«Subir sin sesión» lights only the test’s call to the gateway, red: it was refused there', () => {
  const [, , sinSesion] = fixture('limpio-42.json');
  const l = litBy(vf, sinSesion);
  assert.deepEqual([...l.edges.keys()], ['call|actor:runner|svc:api-gateway']);
  assert.equal(l.edges.get('call|actor:runner|svc:api-gateway')!.bad, true);
  assert.deepEqual([...l.nodes].filter((id) => !id.startsWith('actor:')), ['svc:api-gateway']);
});

test('a Kafka publish lights the code’s edge from its service to the broker; a delivery that caused nothing says so and lights no node', () => {
  const [limpio, pendiente] = fixture('limpio-42.json');
  const l = litBy(vf, limpio);
  assert.ok(l.edges.has('store|svc:file-service|ds:kafka'));
  assert.ok(l.edges.has('store|svc:antivirus-service|ds:kafka'));
  assert.ok(!l.edges.has('store|svc:batch-service|ds:kafka'));
  // «Descargar mientras está pendiente»: notification-service only receives file.clean, and does nothing visible with it
  const p = litBy(vf, pendiente);
  assert.deepEqual([...p.quiet], ['event|svc:antivirus-service|svc:notification-service']);
  assert.match(p.edges.get('event|svc:antivirus-service|svc:notification-service')!.label, /· sin efecto visible$/);
  assert.ok(!p.nodes.has('svc:notification-service'));
  assert.ok(!p.edges.has('store|svc:notification-service|ds:kafka'), 'nor the way to it');
});

test('laid out once, the page keeps every node in place from the story to its cases, and each test’s label fits the room kept for it', () => {
  for (const [name, tests] of PAGES) {
    const a = archGraph(vf, tests);
    const lay = layout(a.sub, a.edges, { keep: true });
    // the same tests in another order lay out the same nodes in the same place
    const b = archGraph(vf, [...tests].reverse());
    const lay2 = layout(b.sub, b.edges, { keep: true });
    assert.deepEqual(lay2.nodes.map((n) => [n.node.id, n.x, n.y]).sort(), lay.nodes.map((n) => [n.node.id, n.x, n.y]).sort(), name);
    const room = new Map(lay.edges.map((e) => [e.id, e.label.length]));
    for (const [i, l] of a.lits.entries()) for (const e of l.edges.values()) assert.ok(e.label.length <= (room.get(e.id) ?? -1), `${name} · ${tests[i].test}: «${e.label}» fits ${e.id}`);
  }
});

test('`keep` places every store, with edges or not; without it only the stores an edge reaches', () => {
  const calls = fg.edges.filter((e) => e.kind === 'call' && !e.from.startsWith('actor:') && !e.to.startsWith('ds:'));
  const stores = (o = {}) => layout(g, calls, o).nodes.map((n) => n.node.id).filter((id) => id.startsWith('ds:')).sort();
  assert.deepEqual(stores(), []);
  assert.deepEqual(stores({ keep: true }), ['ds:kafka', 'ds:postgres']);
  // infrastructure only the Terraform declares has its place: no code uses it yet, so no edge would place it
  const bucket: MapNode = { id: 'ds:shop-receipts', type: 'datastore', name: 'shop-receipts', kind: 'file', attrs: { source: 'terraform', cloud: 'AWS S3' } };
  assert.deepEqual(layout(index([...nodes, bucket], facts), calls).nodes.map((n) => n.node.id).filter((id) => id.startsWith('ds:')), ['ds:shop-receipts']);
});

test('a flow that never ran lights what it expects on the same full map', () => {
  const e = expectedGraph(vf, { needs: ['svc:file-service', 'ds:postgres'], steps: [{ step: 'Subir', service: 'svc:api-gateway' }] });
  const a = archGraph(vf, []);
  assert.equal(a.pieces.length, 10);
  assert.ok(e.edges.every((x) => a.edges.some((y) => y.id === x.id)), 'every expected edge has its place on the full map');
});

// The flow maps of runs 42 and 44 as vaultflow drew them, and its system map: their nodes, and their edges with labels
// in flowGraph's (or edgesOf's) order.
const MAPS: Array<[string, string[], Array<[MapEdge['kind'], string, string, string]>]> = [
  // run 42, administrar-usuarios, the story
  ['42 administrar-usuarios', ['actor:browser', 'actor:runner', 'svc:api-gateway', 'svc:frontend', 'svc:file-service', 'svc:notification-service', 'ds:postgres'], [
    ['call', 'actor:runner', 'svc:api-gateway', '6 · 1 falló'],
    ['store', 'svc:api-gateway', 'ds:postgres', '20 SQL · users'],
    ['call', 'actor:browser', 'svc:frontend', '28 · +4 SSE · 1 con error'],
    ['call', 'svc:frontend', 'svc:api-gateway', '23 · +4 SSE · 1 con error'],
    ['call', 'svc:api-gateway', 'svc:file-service', '10'],
    ['store', 'svc:file-service', 'ds:postgres', '14 SQL · files, folders'],
    ['call', 'svc:api-gateway', 'svc:notification-service', '4 SSE'],
  ]],
  // run 42, generar-informe, the story
  ['42 generar-informe', ['actor:browser', 'actor:runner', 'svc:api-gateway', 'svc:file-service', 'svc:antivirus-service', 'svc:notification-service', 'svc:frontend', 'svc:batch-service', 'ds:postgres', 'ds:minio', 'ext:clamav'], [
    ['call', 'actor:runner', 'svc:api-gateway', '7'],
    ['store', 'svc:api-gateway', 'ds:postgres', '5 SQL · users'],
    ['call', 'svc:api-gateway', 'svc:file-service', '6'],
    ['store', 'svc:file-service', 'ds:minio', '3 HTTP · quarantine, files'],
    ['store', 'svc:file-service', 'ds:postgres', '10 SQL · files, folders'],
    ['store', 'svc:antivirus-service', 'ds:minio', '1 HTTP · quarantine'],
    ['store', 'svc:antivirus-service', 'ext:clamav', '1 conexión'],
    ['call', 'actor:browser', 'svc:frontend', '13 · +1 SSE'],
    ['call', 'svc:frontend', 'svc:api-gateway', '9 · +1 SSE'],
    ['call', 'svc:api-gateway', 'svc:notification-service', '1 SSE'],
    ['call', 'svc:api-gateway', 'svc:batch-service', '6'],
    ['store', 'svc:batch-service', 'ds:postgres', '66 SQL · storage_reports, batch_job_instance +6'],
    ['store', 'svc:batch-service', 'ds:minio', '16 HTTP · reports'],
    ['event', 'svc:file-service', 'svc:antivirus-service', 'file.uploaded'],
    ['event', 'svc:antivirus-service', 'svc:file-service', 'file.clean'],
    ['event', 'svc:antivirus-service', 'svc:notification-service', 'file.clean'],
  ]],
  // run 44, subir-fichero-limpio, the story
  ['44 subir-fichero-limpio', ['actor:browser', 'actor:runner', 'svc:api-gateway', 'svc:frontend', 'svc:file-service', 'svc:notification-service', 'svc:antivirus-service', 'ds:postgres', 'ds:minio', 'ext:clamav'], [
    ['call', 'actor:runner', 'svc:api-gateway', '2'],
    ['store', 'svc:api-gateway', 'ds:postgres', '4 SQL · users'],
    ['call', 'actor:browser', 'svc:frontend', '14 · +2 SSE'],
    ['call', 'svc:frontend', 'svc:api-gateway', '11 · +2 SSE'],
    ['call', 'svc:api-gateway', 'svc:file-service', '10'],
    ['store', 'svc:file-service', 'ds:postgres', '16 SQL · files, folders'],
    ['call', 'svc:api-gateway', 'svc:notification-service', '2 SSE'],
    ['store', 'svc:file-service', 'ds:minio', '6 HTTP · quarantine, files'],
    ['store', 'svc:antivirus-service', 'ds:minio', '1 HTTP · quarantine'],
    ['store', 'svc:antivirus-service', 'ext:clamav', '1 conexión'],
    ['event', 'svc:file-service', 'svc:antivirus-service', 'file.uploaded'],
    ['event', 'svc:antivirus-service', 'svc:file-service', 'file.clean'],
    ['event', 'svc:antivirus-service', 'svc:notification-service', 'file.clean'],
  ]],
  // run 44, subir-fichero-limpio, «Descargar mientras está pendiente»
  ['44 subir-fichero-limpio · Descargar mientras está pendiente', ['actor:runner', 'svc:api-gateway', 'svc:file-service', 'svc:antivirus-service', 'svc:notification-service', 'ds:postgres', 'ds:minio', 'ext:clamav'], [
    ['call', 'actor:runner', 'svc:api-gateway', '7 · 2 con error'],
    ['store', 'svc:api-gateway', 'ds:postgres', '3 SQL · users'],
    ['call', 'svc:api-gateway', 'svc:file-service', '6 · 2 con error'],
    ['store', 'svc:file-service', 'ds:minio', '6 HTTP · quarantine, files'],
    ['store', 'svc:file-service', 'ds:postgres', '12 SQL · files'],
    ['store', 'svc:antivirus-service', 'ds:minio', '2 HTTP · quarantine'],
    ['store', 'svc:antivirus-service', 'ext:clamav', '2 conexiones'],
    ['event', 'svc:file-service', 'svc:antivirus-service', 'file.uploaded'],
    ['event', 'svc:antivirus-service', 'svc:file-service', 'file.clean'],
    ['event', 'svc:antivirus-service', 'svc:notification-service', 'file.clean'],
  ]],
  // run 44, subir-fichero-infectado, «Restaurar el infectado desde la papelera»
  ['44 subir-fichero-infectado · Restaurar el infectado desde la papelera', ['actor:runner', 'svc:api-gateway', 'svc:file-service', 'svc:antivirus-service', 'svc:notification-service', 'ds:postgres', 'ds:minio', 'ext:clamav'], [
    ['call', 'actor:runner', 'svc:api-gateway', '6 · 1 falló'],
    ['store', 'svc:api-gateway', 'ds:postgres', '3 SQL · users'],
    ['call', 'svc:api-gateway', 'svc:file-service', '5 · 1 con error'],
    ['store', 'svc:file-service', 'ds:minio', '4 HTTP · quarantine'],
    ['store', 'svc:file-service', 'ds:postgres', '8 SQL · files'],
    ['store', 'svc:antivirus-service', 'ds:minio', '1 HTTP · quarantine'],
    ['store', 'svc:antivirus-service', 'ext:clamav', '1 conexión'],
    ['event', 'svc:file-service', 'svc:antivirus-service', 'file.uploaded'],
    ['event', 'svc:antivirus-service', 'svc:file-service', 'file.infected'],
    ['event', 'svc:antivirus-service', 'svc:notification-service', 'file.infected'],
  ]],
  // run 42, the full map of the page (the story and its cases): every piece, each edge as wide as its widest label
  ['42 subir-fichero-limpio · mapa completo', ['svc:antivirus-service', 'svc:api-gateway', 'svc:batch-service', 'svc:file-service', 'svc:frontend', 'svc:notification-service', 'ds:postgres', 'ds:kafka', 'ds:minio', 'ext:clamav', 'actor:browser', 'actor:runner'], [
    ['store', 'svc:api-gateway', 'ds:postgres', '4 SQL · users'],
    ['store', 'svc:file-service', 'ds:postgres', '16 SQL · files, folders'],
    ['store', 'svc:file-service', 'ds:kafka', ''],
    ['store', 'svc:file-service', 'ds:minio', '5 HTTP · quarantine, files'],
    ['store', 'svc:batch-service', 'ds:postgres', ''],
    ['store', 'svc:batch-service', 'ds:kafka', ''],
    ['store', 'svc:batch-service', 'ds:minio', ''],
    ['store', 'svc:antivirus-service', 'ds:kafka', ''],
    ['store', 'svc:antivirus-service', 'ext:clamav', '1 conexión'],
    ['store', 'svc:antivirus-service', 'ds:minio', '1 HTTP · quarantine'],
    ['store', 'svc:notification-service', 'ds:kafka', ''],
    ['store', 'svc:antivirus-service', 'ds:postgres', ''],
    ['call', 'svc:api-gateway', 'svc:file-service', '4 · 1 con error'],
    ['call', 'svc:api-gateway', 'svc:batch-service', ''],
    ['call', 'svc:api-gateway', 'svc:antivirus-service', ''],
    ['call', 'svc:api-gateway', 'svc:notification-service', '2 SSE'],
    ['call', 'svc:frontend', 'svc:api-gateway', '11 · +2 SSE'],
    ['event', 'svc:file-service', 'svc:antivirus-service', 'file.uploaded'],
    ['event', 'svc:antivirus-service', 'svc:file-service', 'file.clean'],
    ['event', 'svc:antivirus-service', 'svc:notification-service', 'file.clean · sin efecto visible'],
    ['call', 'actor:runner', 'svc:api-gateway', '5 · 1 con error'],
    ['call', 'actor:browser', 'svc:frontend', '14 · +2 SSE'],
  ]],
  // run 44, the full map of the page (the story and its cases): every piece, each edge as wide as its widest label
  ['44 subir-fichero-infectado · mapa completo', ['svc:antivirus-service', 'svc:api-gateway', 'svc:batch-service', 'svc:file-service', 'svc:frontend', 'svc:notification-service', 'ds:postgres', 'ds:kafka', 'ds:minio', 'ext:clamav', 'actor:browser', 'actor:runner'], [
    ['store', 'svc:api-gateway', 'ds:postgres', '5 SQL · users'],
    ['store', 'svc:file-service', 'ds:postgres', '22 SQL · files, folders +1'],
    ['store', 'svc:file-service', 'ds:kafka', ''],
    ['store', 'svc:file-service', 'ds:minio', '6 HTTP · quarantine'],
    ['store', 'svc:batch-service', 'ds:postgres', ''],
    ['store', 'svc:batch-service', 'ds:kafka', ''],
    ['store', 'svc:batch-service', 'ds:minio', ''],
    ['store', 'svc:antivirus-service', 'ds:kafka', ''],
    ['store', 'svc:antivirus-service', 'ext:clamav', '1 conexión'],
    ['store', 'svc:antivirus-service', 'ds:minio', '2 HTTP · quarantine'],
    ['store', 'svc:notification-service', 'ds:kafka', ''],
    ['store', 'svc:antivirus-service', 'ds:postgres', ''],
    ['call', 'svc:api-gateway', 'svc:file-service', '1 · 1 con error'],
    ['call', 'svc:api-gateway', 'svc:batch-service', ''],
    ['call', 'svc:api-gateway', 'svc:antivirus-service', ''],
    ['call', 'svc:api-gateway', 'svc:notification-service', '3 SSE'],
    ['call', 'svc:frontend', 'svc:api-gateway', '17 · +3 SSE'],
    ['event', 'svc:file-service', 'svc:antivirus-service', 'file.uploaded'],
    ['event', 'svc:antivirus-service', 'svc:file-service', 'file.infected'],
    ['event', 'svc:antivirus-service', 'svc:notification-service', 'file.infected · sin efecto visible'],
    ['call', 'actor:runner', 'svc:api-gateway', '2 · 1 con error'],
    ['call', 'actor:browser', 'svc:frontend', '21 · +3 SSE'],
  ]],
  // vaultflow's system map: three events within one column, two of them both ways between the same pair, and twelve
  // store edges turning in the same gap
  ['vaultflow, system map', ['svc:antivirus-service', 'svc:api-gateway', 'svc:batch-service', 'svc:file-service', 'svc:frontend', 'svc:notification-service', 'ds:postgres', 'ds:kafka', 'ds:minio', 'ext:clamav'], [
    ...([['api-gateway', 'postgres'], ['file-service', 'postgres'], ['file-service', 'kafka'], ['file-service', 'minio'], ['batch-service', 'postgres'], ['batch-service', 'kafka'], ['batch-service', 'minio'], ['antivirus-service', 'kafka'], ['antivirus-service', 'clamav'], ['antivirus-service', 'minio'], ['notification-service', 'kafka'], ['antivirus-service', 'postgres']] as const)
      .map(([a, b]): [MapEdge['kind'], string, string, string] => ['store', `svc:${a}`, b === 'clamav' ? 'ext:clamav' : `ds:${b}`, '']),
    ['call', 'svc:api-gateway', 'svc:file-service', '24 endpoints'],
    ['call', 'svc:api-gateway', 'svc:batch-service', '5 endpoints'],
    ['call', 'svc:api-gateway', 'svc:antivirus-service', '1 endpoint'],
    ['call', 'svc:api-gateway', 'svc:notification-service', '1 endpoint'],
    ['call', 'svc:frontend', 'svc:api-gateway', '17 endpoints'],
    ['event', 'svc:file-service', 'svc:antivirus-service', 'file.uploaded'],
    ['event', 'svc:antivirus-service', 'svc:file-service', 'file.clean, file.infected'],
    ['event', 'svc:antivirus-service', 'svc:notification-service', 'file.clean, file.infected'],
  ]],
  // a long label into a column two edges come back to from under the drawing: it keeps left of their lanes
  ['back into a column', ['svc:a', 'svc:b', 'svc:c', 'svc:d'], [
    ['event', 'svc:c', 'svc:b', 'c.done'],
    ['event', 'svc:d', 'svc:b', 'd.done'],
    ['call', 'svc:a', 'svc:b', '40 · +12 SSE · 3 fallaron · 9 con error · no está en el código'],
    ['call', 'svc:b', 'svc:c', '1'],
    ['call', 'svc:b', 'svc:d', '1'],
  ]],
];
const ACTOR_NAME: Record<string, string> = { 'actor:browser': 'Navegador', 'actor:runner': 'Prueba' };

type Box = { x: number; y: number; w: number; h: number };
const meets = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** The segments of a path, as boxes with no thickness. */
const segments = (ps: Array<{ x: number; y: number }>): Box[] => ps.slice(1).map((p, i) => ({ x: Math.min(p.x, ps[i].x), y: Math.min(p.y, ps[i].y), w: Math.abs(p.x - ps[i].x), h: Math.abs(p.y - ps[i].y) }));

test('on the flow maps of runs 42 and 44 and the system map, no line runs behind a node it does not join, and every edge label is whole, by its own line, and hides no node, no other label and no other edge’s line', () => {
  for (const [name, ids, es] of MAPS) {
    const ns = ids.map((id): MapNode => ({ id, type: id.startsWith('ds:') ? 'datastore' : id.startsWith('ext:') ? 'external' : 'service', name: ACTOR_NAME[id] ?? id.replace(/^\w+:/, ''), kind: id.startsWith('actor:') ? 'actor' : undefined }));
    const lay = layout(index(ns, []), es.map(([kind, from, to, label]): MapEdge => ({ id: `${kind}|${from}|${to}`, kind, from, to, label, origin: 'observed', facts: [] })));
    assert.equal(lay.edges.length, es.length, name);
    const back = lay.edges.map((e) => e.box);
    const lines = lay.edges.map((e) => segments(e.points));
    for (const [i, ss] of lines.entries()) for (const s of ss) assert.ok(!s.w || !s.h, `${name}: ${lay.edges[i].id} goes at right angles`);
    // each edge turns in a lane of its own, however many turn in one gap
    for (const [i, ss] of lines.entries()) for (const s of ss.filter((s) => !s.w)) for (const o of lines.slice(i + 1).flat().filter((o) => !o.w && o.x === s.x)) assert.ok(Math.min(s.y + s.h, o.y + o.h) - Math.max(s.y, o.y) <= 0, `${name}: ${lay.edges[i].id} shares a lane at x=${s.x}`);
    // a long edge crosses the columns between above or below their nodes, never behind one it does not join
    for (const [i, e] of lay.edges.entries()) for (const s of lines[i]) for (const n of lay.nodes) if (n.node.id !== e.from && n.node.id !== e.to) assert.ok(!meets(s, { x: n.x, y: n.y, w: NODE_W, h: NODE_H }), `${name}: ${e.id} runs behind ${n.node.id}`);
    for (const [i, e] of lay.edges.entries()) {
      const b = back[i], t = labelSize(e.label);
      assert.equal(Boolean(b), Boolean(e.label), `${name}: ${e.id} has a place for its words`);
      if (!b) continue;
      assert.ok(t.w <= b.w && t.h <= b.h && t.lines.join(' ') === e.label, `${name}: the backdrop of «${e.label}» holds its words`);
      assert.ok(b.x >= 0 && b.x + b.w <= lay.width && b.y >= 0 && b.y + b.h <= lay.height, `${name}: «${e.label}» is inside the drawing`);
      assert.ok(lines[i].some((s) => meets({ x: b.x - 6, y: b.y - 6, w: b.w + 12, h: b.h + 12 }, s)), `${name}: «${e.label}» is by its own line`);
      for (const n of lay.nodes) assert.ok(!meets(b, { x: n.x, y: n.y, w: NODE_W, h: NODE_H }), `${name}: «${e.label}» runs under ${n.node.id}`);
      for (const [j, o] of back.entries()) if (o && j > i) assert.ok(!meets(b, o), `${name}: «${e.label}» and «${lay.edges[j].label}» overlap`);
      // its own line is strictly the nearest, so it never reads as the caption of another
      const dist = (s: Box) => Math.hypot(Math.max(0, s.x - (b.x + b.w), b.x - (s.x + s.w)), Math.max(0, s.y - (b.y + b.h), b.y - (s.y + s.h)));
      const own = Math.min(...lines[i].map(dist));
      for (const [j, ss] of lines.entries()) if (j !== i) for (const s of ss) assert.ok(dist(s) >= own + 2, `${name}: «${e.label}» is nearer ${lay.edges[j].id} than its own line`);
      // hiding a stretch of another edge, above all its last one into an arrowhead, reads as that edge's label
      for (const [j, ss] of lines.entries()) if (j !== i) for (const s of ss) assert.ok(!meets(b, s), `${name}: «${e.label}» hides a stretch of ${lay.edges[j].id}`);
    }
  }
});

test('a system where no service calls another (they only publish, consume and store) is laid out: every node has its place, no column is left empty', () => {
  const ns: MapNode[] = [
    { id: 'svc:orders', type: 'service', name: 'orders' }, { id: 'svc:billing', type: 'service', name: 'billing' }, { id: 'svc:mailer', type: 'service', name: 'mailer' },
    { id: 'ds:postgres', type: 'datastore', name: 'postgres' },
  ];
  const es: MapEdge[] = [['store', 'svc:orders', 'ds:postgres'], ['store', 'svc:billing', 'ds:postgres'], ['event', 'svc:mailer', 'svc:billing']]
    .map(([kind, from, to]) => ({ id: `${kind}|${from}|${to}`, kind: kind as MapEdge['kind'], from, to, label: '', origin: 'observed', facts: [] }));
  const lay = layout(index(ns, []), es, { keep: true });
  assert.equal(lay.nodes.length, ns.length);
  for (const n of lay.nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y), `${n.node.id} at ${n.x},${n.y}`);
  assert.ok(Number.isFinite(lay.width) && Number.isFinite(lay.height));
  for (const e of lay.edges) assert.ok(!e.d.includes('NaN'), e.id);
  const xs = new Set(lay.nodes.map((n) => n.x));
  assert.equal(Math.min(...xs), 24, 'the first column holds a node: none is left empty at the left');
  assert.deepEqual(lay.columns.map((c) => c.title), ['Servicios, nivel 1', 'Datos'], 'each column keeps the title of what it holds');
});

test('onlyUsed draws just the pieces some test went through; when none went through any, every piece', () => {
  const few = { participants: P, exchanges: [ex('page2', 'browser', 'frontend'), ex('list2', 'api-gateway', 'file-service')] };
  const a = archGraph(g, [few], { onlyUsed: true });
  assert.deepEqual([...a.sub.nodes.keys()].sort(), ['actor:browser', 'svc:api-gateway', 'svc:file-service', 'svc:frontend']);
  assert.equal(a.pieces.length, nodes.filter((n) => n.type !== 'endpoint' && n.type !== 'topic').length, 'pieces still counts the whole system');
  const none = archGraph(g, [{ participants: P, exchanges: [] }], { onlyUsed: true });
  assert.equal(none.sub.map.nodes.length, a.pieces.length);
});

test('bands: one per application, in order, each piece in its own; an external takes its user’s band, or «Compartido»; none with one group or none', () => {
  const ns: MapNode[] = [
    { id: 'actor:browser', type: 'service', name: 'Navegador', kind: 'actor' },
    { id: 'svc:shop-web', type: 'service', name: 'shop-web', repo: 'shop-web' },
    { id: 'svc:shop-api', type: 'service', name: 'shop-api', repo: 'shop-api' },
    { id: 'svc:audit-api', type: 'service', name: 'audit-api', repo: 'audit-api' },
    { id: 'svc:tools', type: 'service', name: 'tools', repo: 'tools' },
    { id: 'ext:payments', type: 'external', name: 'payments' },
    { id: 'ext:mail', type: 'external', name: 'mail' },
  ];
  const repos = [['shop-web', 'Tienda'], ['shop-api', 'Tienda'], ['audit-api', 'Auditoría'], ['tools', undefined]].map(([name, group]) => ({ name: name!, commit: 'c', ref: 'main', ...(group ? { group } : {}) }));
  const x = { ...index(ns, []), map: { ...map, repos, nodes: ns, facts: [] } };
  const es: MapEdge[] = [['call', 'actor:browser', 'svc:shop-web'], ['call', 'svc:shop-web', 'svc:shop-api'], ['call', 'svc:shop-api', 'svc:audit-api'], ['store', 'svc:shop-api', 'ext:payments'], ['store', 'svc:shop-api', 'ext:mail'], ['store', 'svc:audit-api', 'ext:mail'], ['call', 'svc:tools', 'svc:audit-api']]
    .map(([kind, from, to]) => ({ id: `${kind}|${from}|${to}`, kind: kind as MapEdge['kind'], from, to, label: '', origin: 'extracted', facts: [] }));
  const { of } = groupsOf(x, es);
  assert.deepEqual(['ext:payments', 'ext:mail', 'svc:tools'].map((id) => of.get(id)), ['Tienda', 'Compartido', 'Sin grupo']);
  const lay = layout(x, es, { keep: true, bands: true });
  assert.deepEqual(lay.bands.map((b) => b.title), ['Actores', 'Tienda', 'Auditoría', 'Sin grupo', 'Compartido']);
  for (const p of lay.nodes) {
    const b = lay.bands.find((b) => b.title === of.get(p.node.id))!;
    assert.ok(p.y >= b.y && p.y + NODE_H <= b.y + b.h, `${p.node.id} in ${b.title}`);
  }
  for (let i = 1; i < lay.bands.length; i++) assert.ok(lay.bands[i].y >= lay.bands[i - 1].y + lay.bands[i - 1].h, 'bands do not overlap');
  for (const e of lay.edges) assert.ok(!e.d.includes('NaN'), e.id);
  assert.ok(lay.height >= lay.bands.at(-1)!.y + lay.bands.at(-1)!.h);
  const one = { ...x, map: { ...x.map, repos: repos.map((r) => ({ ...r, group: r.group && 'Tienda' })) } };
  assert.deepEqual(layout(one, es, { keep: true, bands: true }).bands, [], 'one application: no bands');
  assert.deepEqual(layout({ ...x, map: { ...x.map, repos: [] } }, es, { keep: true, bands: true }).bands, [], 'no groups: no bands');
  assert.deepEqual(layout(x, es, { keep: true }).bands, [], 'not asked: no bands');
});

test('a service’s own group (laru.yaml) places it and its endpoints, over its project’s; two named are enough for applications', () => {
  const ns: MapNode[] = [
    { id: 'svc:a', type: 'service', name: 'a', repo: 'portal', attrs: { group: 'Usuarios' } },
    { id: 'svc:b', type: 'service', name: 'b', repo: 'portal', attrs: { group: 'Pagos' } },
    { id: 'ep:a:GET /x', type: 'endpoint', name: 'GET /x', service: 'svc:a', repo: 'portal' },
    { id: 'svc:gw', type: 'service', name: 'gw', attrs: { group: 'Usuarios' } },
  ];
  const apps = appsOf(index(ns, []) as unknown as Parameters<typeof appsOf>[0]);
  assert.deepEqual(['svc:a', 'svc:b', 'ep:a:GET /x', 'svc:gw'].map((id) => apps?.get(id)), ['Usuarios', 'Pagos', 'Usuarios', 'Usuarios']);
});

test('the map reads by tiers: messaging, data and the systems of others each in a column of their own, and a column of many splits instead of growing tall', () => {
  const svc = Array.from({ length: 9 }, (_, i) => ({ id: `svc:s${i}`, type: 'service' as const, name: `servicio-${i}` }));
  const ns: MapNode[] = [
    { id: 'svc:front', type: 'service', name: 'frontend' }, ...svc,
    { id: 'ds:kafka', type: 'datastore', name: 'kafka', kind: 'queue' }, { id: 'ds:pg', type: 'datastore', name: 'postgres', kind: 'relational' },
    { id: 'ext:pay', type: 'external', name: 'pasarela' },
  ];
  const es: MapEdge[] = [...svc.map((s) => ['call', 'svc:front', s.id]), ['event', 'svc:s0', 'ds:kafka'], ['store', 'svc:s1', 'ds:pg'], ['call', 'svc:s2', 'ext:pay']]
    .map(([kind, from, to]) => ({ id: `${kind}|${from}|${to}`, kind: kind as MapEdge['kind'], from, to, label: '', origin: 'observed', facts: [] }));
  const lay = layout(index(ns, []), es, { keep: true });
  const x = (id: string) => lay.nodes.find((n) => n.node.id === id)!.x;
  assert.ok(x('ds:kafka') < x('ds:pg') && x('ds:pg') < x('ext:pay'), 'messaging, then data, then the systems of others');
  assert.ok(x('svc:s8') < x('ds:kafka'), 'every service before them');
  const services = lay.nodes.filter((n) => n.node.id.startsWith('svc:s'));
  assert.ok(new Set(services.map((n) => n.x)).size >= 2, 'nine services of one level split into columns');
  for (const xs of new Set(services.map((n) => n.x))) assert.ok(services.filter((n) => n.x === xs).length <= 5, 'no column holds more than five');
  assert.deepEqual(lay.columns.map((c) => c.title), ['Entrada', 'Servicios, nivel 1', '', 'Mensajería', 'Datos', 'Sistemas externos']);
  for (const e of lay.edges) assert.ok(!e.d.includes('NaN'), e.id);
});

test('with no person in the map, the fronts are the entrance: a backend that names its front (a mail\'s link) never stands before it, whatever the order of the map', () => {
  for (const order of [['svc:frontend', 'svc:backend'], ['svc:backend', 'svc:frontend']]) {
    const ns: MapNode[] = [
      ...order.map((id): MapNode => ({ id, type: 'service', name: id.slice(4), kind: id === 'svc:frontend' ? 'web' : 'docker' })),
      { id: 'svc:replica', type: 'service', name: 'replica', kind: 'docker' },
      { id: 'ds:pg', type: 'datastore', name: 'postgres-master', kind: 'relational' },
    ];
    const gg = { map: { version: 1, app: 'shop', builtAt: '', repos: [], nodes: ns, facts: [] } as SystemMap, nodes: new Map(ns.map((n) => [n.id, n])), out: () => [], in: () => [] };
    const e = (from: string, to: string, kind: MapEdge['kind'] = 'call'): MapEdge => ({ id: `${kind}|${from}|${to}`, from, to, kind, label: '', origin: 'observed', facts: [] });
    const l = layout(gg as never, [e('svc:frontend', 'svc:backend'), e('svc:backend', 'svc:frontend'), e('svc:backend', 'svc:replica'), e('svc:backend', 'ds:pg', 'store')]);
    const col = (id: string) => l.nodes.find((n) => n.node.id === id)!.col;
    assert.deepEqual([col('svc:frontend'), col('svc:backend'), col('svc:replica')], [0, 1, 2], `order ${order.join(', ')}`);
  }
});

test('a cycle is cut where the walk from the people closes it: the backend a frontend calls never stands at the entrance, whatever the order of the map', () => {
  for (const order of [['svc:frontend', 'svc:backend'], ['svc:backend', 'svc:frontend']]) {
    const ns: MapNode[] = [
      { id: 'actor:browser', type: 'service', name: 'Navegador', kind: 'actor' },
      ...order.map((id): MapNode => ({ id, type: 'service', name: id.slice(4), kind: 'node' })),
      { id: 'ds:pg', type: 'datastore', name: 'postgres-master', kind: 'relational' },
    ];
    const gg = { map: { version: 1, app: 'shop', builtAt: '', repos: [], nodes: ns, facts: [] } as SystemMap, nodes: new Map(ns.map((n) => [n.id, n])), out: () => [], in: () => [] };
    const e = (from: string, to: string, kind: MapEdge['kind'] = 'call'): MapEdge => ({ id: `${kind}|${from}|${to}`, from, to, kind, label: '', origin: 'observed', facts: [] });
    const l = layout(gg as never, [e('actor:browser', 'svc:frontend'), e('svc:frontend', 'svc:backend'), e('svc:backend', 'svc:frontend'), e('svc:frontend', 'ds:pg', 'store'), e('svc:backend', 'ds:pg', 'store')]);
    const col = (id: string) => l.nodes.find((n) => n.node.id === id)!.col;
    assert.deepEqual([col('actor:browser'), col('svc:frontend'), col('svc:backend')], [0, 1, 2], `order ${order.join(', ')}`);
    assert.equal(l.columns[0].title, 'Entrada');
  }
});

test('the architecture home: cards of their own size, room on the left, a store kept by a rule, and where each edge meets its target', () => {
  const ns: MapNode[] = [
    { id: 'svc:web', type: 'service', name: 'web', kind: 'web' }, { id: 'svc:api', type: 'service', name: 'api' },
    { id: 'ds:pg', type: 'datastore', name: 'pg', kind: 'relational' }, { id: 'ext:mail', type: 'external', name: 'mail' },
    { id: 'ext:ci', type: 'external', name: 'ci', kind: 'infra' }, { id: 'ext:quiet', type: 'external', name: 'quiet' },
  ];
  const es: MapEdge[] = [['call', 'svc:web', 'svc:api', 'GraphQL'], ['store', 'svc:api', 'ds:pg', 'SQL · escribe'], ['store', 'svc:api', 'ext:mail', 'SMTP']]
    .map(([kind, from, to, label]) => ({ id: `${kind}|${from}|${to}`, kind: kind as MapEdge['kind'], from, to, label, origin: 'extracted', facts: [] }));
  const lay = layout(index(ns, []), es, { bands: true, keep: (n) => n.id === 'ext:ci', size: { w: 200, h: 116 }, gap: 88, left: 64 });
  assert.deepEqual([lay.nw, lay.nh], [200, 116]);
  assert.deepEqual(lay.nodes.map((n) => n.node.id).sort(), ['ds:pg', 'ext:ci', 'ext:mail', 'svc:api', 'svc:web'], 'a store with no edge only when the rule keeps it');
  assert.equal(Math.min(...lay.nodes.map((n) => n.x)), 64);
  const at = new Map(lay.nodes.map((n) => [n.node.id, n]));
  assert.ok(at.get('svc:api')!.x - (at.get('svc:web')!.x + 200) >= 88, 'at least the gap asked between two columns');
  for (const e of lay.edges) {
    const to = at.get(e.to)!;
    assert.equal(e.end[0], to.x, `${e.id} ends on its target's left side`);
    assert.ok(e.end[1] > to.y && e.end[1] < to.y + 116, `${e.id} ends within its target's height`);
    const before = e.points.at(-2)!;
    assert.equal(before.y, e.end[1], `${e.id}: its last stretch is horizontal`);
    assert.ok(e.end[0] - before.x >= 22, `${e.id}: room for a gate before its arrowhead`);
  }
  const plain = layout(index(ns, []), es);
  assert.deepEqual([plain.nw, plain.nh, Math.min(...plain.nodes.map((n) => n.x))], [NODE_W, NODE_H, 24], 'what is not asked stays as it was');
});

test('a flow map whose first sweep leaves arrows crossing is ordered again until none cross, both across and down', () => {
  // two entrances, three services, one store, three externals: from the names' order a sweep settles with the store's
  // two callers apart and the externals in the order that crosses the long arrows
  const ns: MapNode[] = [
    ...['g', 'h', 'm', 't'].map((n): MapNode => ({ id: `svc:${n}`, type: 'service', name: n })), { id: 'actor:browser', type: 'service', name: 'Navegador', kind: 'actor' },
    { id: 'ds:s', type: 'datastore', name: 's' }, ...['e1', 'e2', 'e3'].map((n): MapNode => ({ id: `ext:${n}`, type: 'external', name: n })),
  ];
  const es: MapEdge[] = [['call', 'actor:browser', 'svc:m', '29 · 8 fallaron'], ['call', 'svc:g', 'svc:h', '1 · 1 falló'], ['call', 'svc:g', 'svc:t', '3 · 1 falló'],
    ['store', 'svc:h', 'ds:s', '1 HTTP · t1'], ['store', 'svc:m', 'ds:s', '46 HTTP · t2'], ['store', 'svc:t', 'ext:e1', '3 HTTP'], ['store', 'svc:m', 'ext:e1', '15 HTTP · p1 · 7 fallaron'],
    ['store', 'svc:m', 'ext:e2', '7 HTTP · p2'], ['store', 'svc:t', 'ext:e3', '4 HTTP · p3 · 1 falló · no está en el código']]
    .map(([kind, from, to, label]) => ({ id: `${kind}|${from}|${to}`, kind: kind as MapEdge['kind'], from, to, label, origin: 'observed', facts: [] }));
  for (const dir of ['LR', 'TB'] as const) {
    const lay = layout(index(ns, []), es, { keep: true, dir, size: { w: 204, h: 100 }, gap: dir === 'TB' ? 48 : 64, row: dir === 'TB' ? 44 : 26, words: 124 });
    const rows = new Map(lay.nodes.map((n) => [n.node.id, dir === 'TB' ? n.x : n.y]));
    const before = (a: string, b: string) => rows.get(a)! < rows.get(b)!;
    // t calls e1 and e3, m calls e1 and e2: e1 stands between the other two, each on its caller's side
    assert.ok(before('ext:e3', 'ext:e1') === before('svc:t', 'svc:m') && before('ext:e1', 'ext:e2') === before('svc:t', 'svc:m'), `${dir}: externals ${[...rows].filter(([id]) => id.startsWith('ext:')).sort((a, b) => a[1] - b[1]).map(([id]) => id).join(', ')}`);
    // the store's two callers side by side, so neither of its arrows crosses t's
    assert.ok(before('svc:h', 'svc:t') === before('svc:m', 'svc:t'), `${dir}: h and m on the same side of t`);
  }
});
