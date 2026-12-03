/** The architecture's home as rules: labels, traffic, gates, shields, STRIDE, halos and the words of a card. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Fact, MapNode, SystemMap } from '@laru/core';
import type { FlowInfo, NodeHealth, Seen, SystemHealth } from '../src/api.ts';
import { edgesOf, flowGraph, layout } from '../src/lib/sysmap.ts';
import {
  authText,
  capaOf,
  capaQuery,
  cardWords,
  edgeProtocol,
  edgeQuality,
  edgeTraffic,
  gateTone,
  haloNodes,
  keyText,
  particleGap,
  rowsText,
  shieldTone,
  speaks,
  strideCells,
} from '../src/lib/system.ts';

// E-commerce as its map reads it: a Next front over a GraphQL backend, a write pool and a read replica, Gmail and a mailer
const nodes: MapNode[] = [
  { id: 'svc:frontend', type: 'service', name: 'frontend', kind: 'web' },
  { id: 'svc:backend', type: 'service', name: 'backend', kind: 'docker' },
  { id: 'svc:postgres-replica', type: 'service', name: 'postgres-replica', kind: 'docker' },
  { id: 'ds:postgres-master', type: 'datastore', name: 'postgres-master', kind: 'relational' },
  { id: 'ds:kafka', type: 'datastore', name: 'kafka', kind: 'queue' },
  { id: 'ext:smtp.gmail.com', type: 'external', name: 'smtp.gmail.com', kind: 'service' },
  { id: 'ext:smtp', type: 'external', name: 'smtp', kind: 'service', attrs: { messaging: 'smtp' } },
  { id: 'ext:jenkins', type: 'external', name: 'jenkins', kind: 'infra' },
  {
    id: 'ep:backend:POST /graphql',
    type: 'endpoint',
    name: 'POST /graphql',
    service: 'svc:backend',
    attrs: { method: 'POST', path: '/graphql' },
  },
  {
    id: 'ep:backend:GET /api/v1/profile',
    type: 'endpoint',
    name: 'GET /api/v1/profile',
    service: 'svc:backend',
    attrs: { method: 'GET', path: '/api/v1/profile' },
  },
  { id: 'topic:order.created', type: 'topic', name: 'order.created' },
];
const facts: Fact[] = [
  { s: 'svc:frontend', p: 'calls', o: 'ep:backend:POST /graphql', origin: 'declared' },
  { s: 'svc:backend', p: 'uses', o: 'ds:postgres-master', origin: 'extracted', note: 'compose depends_on' },
  {
    s: 'svc:backend',
    p: 'uses',
    o: 'ds:postgres-master',
    origin: 'extracted',
    note: 'config spring.datasource.write.url (docker)',
  },
  {
    s: 'svc:backend',
    p: 'calls',
    o: 'svc:postgres-replica',
    origin: 'extracted',
    note: 'config spring.datasource.read.url (docker)',
  },
  { s: 'svc:postgres-replica', p: 'uses', o: 'ds:postgres-master', origin: 'extracted', note: 'compose depends_on' },
  { s: 'svc:backend', p: 'uses', o: 'ext:smtp.gmail.com', origin: 'extracted', note: 'config spring.mail.host/port' },
  { s: 'svc:backend', p: 'calls', o: 'ext:smtp', origin: 'derived', note: 'sends mail (Spring Mail)' },
  { s: 'svc:backend', p: 'uses', o: 'ds:kafka', origin: 'extracted' },
  { s: 'svc:backend', p: 'publishes', o: 'topic:order.created', origin: 'extracted' },
  { s: 'svc:frontend', p: 'consumes', o: 'topic:order.created', origin: 'extracted' },
];
const map: SystemMap = { version: 1, app: 'ecommerce', builtAt: '', repos: [], nodes, facts };
const g = {
  map,
  nodes: new Map(nodes.map((n) => [n.id, n])),
  out: (id: string) => facts.filter((f) => f.s === id),
  in: (id: string) => facts.filter((f) => f.o === id),
};
const edges = edgesOf(g);
const edge = (id: string) => edges.find((e) => e.id === id)!;
const flow = (slug: string, status: string, ns: string[], hop?: string) =>
  ({
    slug,
    id: `flow:${slug}`,
    last: {
      status,
      nodes: ns,
      endpoints: [],
      variants: [],
      ...(hop ? { failure: { step: 1, hop: { from: 'backend', to: hop } } } : {}),
    },
  }) as unknown as FlowInfo;
const flows = [
  flow('comprar', 'passed', ['svc:frontend', 'svc:backend', 'ds:postgres-master']),
  flow('ver', 'passed', ['svc:frontend', 'svc:backend', 'ds:postgres-master']),
];
const seen = {
  endpoints: { 'ep:backend:POST /graphql': { count: 187 } },
  topics: { 'order.created': { count: 4 } },
  targets: { 'smtp.gmail.com': { count: 1 } },
} as unknown as Seen;
const row = (stride: string, status: string, mitigation?: string) =>
  ({ stride, status, threat: 't', ...(mitigation ? { mitigation } : {}) }) as NodeHealth['threats'][number];

test('each edge says what it carries, short: GraphQL, SQL that writes or reads, a dependency, SMTP, messages, its topics', () => {
  assert.deepEqual(edges.map((e) => `${e.from} → ${e.to}: ${edgeProtocol(g, e)}`).sort(), [
    'svc:backend → ds:kafka: mensajes',
    'svc:backend → ds:postgres-master: SQL · escribe',
    'svc:backend → ext:smtp.gmail.com: SMTP',
    'svc:backend → ext:smtp: SMTP',
    'svc:backend → svc:frontend: order.created',
    'svc:backend → svc:postgres-replica: SQL · lee',
    'svc:frontend → svc:backend: GraphQL',
    'svc:postgres-replica → ds:postgres-master: depende de',
  ]);
});

test('a datasource to a service (the read replica run as a container) is SQL to a store: filtered with the stores, laid out after whoever reads it, the same edge as a flow draws it', () => {
  assert.equal(edges.filter((e) => e.to === 'svc:postgres-replica').map((e) => e.id).join(), 'store|svc:backend|svc:postgres-replica');
  const lay = layout(g, edges);
  const col = (id: string) => lay.nodes.find((n) => n.node.id === id)!.col;
  assert.ok(col('svc:postgres-replica') > col('svc:backend'), 'the replica stays to the right of the backend');
  const fg = flowGraph(g, {
    participants: [
      { id: 'backend', name: 'backend', type: 'service', node: 'svc:backend' },
      { id: 'postgres-replica', name: 'postgres-replica', type: 'service', node: 'svc:postgres-replica' },
    ],
    exchanges: [{ id: 'q', kind: 'sql', from: 'backend', to: 'postgres-replica', t0: 0, t1: 1, label: 'q', ok: true, origin: 'observed', table: 'public.products' }],
  });
  assert.deepEqual(
    fg.edges.map((e) => [e.id, e.inMap]),
    [['store|svc:backend|svc:postgres-replica', true]],
    'a read on the replica is the code edge, never «not in the code»',
  );
});

test("traffic: the calls to its endpoints, its topics' messages, an external by its name, a store only when a flow went through both ends", () => {
  assert.deepEqual(edgeTraffic(edge('call|svc:frontend|svc:backend'), g, seen, flows), { n: 187, seen: true });
  assert.deepEqual(edgeTraffic(edge('event|svc:backend|svc:frontend'), g, seen, flows), { n: 4, seen: true });
  assert.deepEqual(edgeTraffic(edge('store|svc:backend|ext:smtp.gmail.com'), g, seen, flows), { n: 1, seen: true });
  assert.deepEqual(edgeTraffic(edge('store|svc:backend|ds:postgres-master'), g, seen, flows), { seen: true });
  assert.deepEqual(
    edgeTraffic(edge('store|svc:backend|svc:postgres-replica'), g, seen, flows),
    { seen: false },
    'the read replica: never seen',
  );
  assert.deepEqual(
    [
      particleGap({ n: 187, seen: true }),
      particleGap({ n: 12, seen: true }),
      particleGap({ n: 1, seen: true }),
      particleGap({ seen: true }),
      particleGap({ seen: false }),
    ],
    [14, 22, 40, 22, undefined],
  );
  assert.deepEqual(
    edgeQuality(edge('store|svc:backend|ds:postgres-master'), [
      ...flows,
      flow('x', 'failed', ['svc:backend', 'ds:postgres-master']),
    ]),
    { tone: 'err', passed: 2, failed: 1 },
  );
  assert.equal(edgeQuality(edge('store|svc:backend|svc:postgres-replica'), flows).tone, 'idle');
});

test('a gate: red for an open grave row with nothing written, amber for any other open one or a suggestion, green when all is mitigated, grey with nothing', () => {
  const gmail = [row('information-disclosure', 'mitigated', 'STARTTLS'), row('denial-of-service', 'open')];
  assert.equal(gateTone(gmail, []), 'run', 'Gmail: a denial of service open, the leak mitigated');
  assert.equal(rowsText(gmail, []), 'fuga de información mitigada · denegación de servicio abierta');
  assert.equal(gateTone([], [{}]), 'run', 'smtp: one suggestion nobody modelled');
  assert.equal(rowsText([], [{}]), '1 amenaza sugerida sin modelar');
  assert.equal(
    gateTone([row('information-disclosure', 'accepted', 'x')], [], { warn: true }),
    'run',
    'the front: the DAST warns',
  );
  assert.equal(gateTone([row('elevation-of-privilege', 'open')], []), 'err');
  assert.equal(
    gateTone([row('spoofing', 'open', 'BCrypt, sin límite')], []),
    'run',
    'open with something written: not the gravest',
  );
  assert.equal(gateTone([row('tampering', 'mitigated', 'x'), row('spoofing', 'accepted', 'y')], []), 'ok');
  assert.equal(gateTone([], [], { clean: true }), 'ok', 'the DAST went through it and found nothing');
  assert.equal(gateTone([], [], { err: true }), 'err');
  assert.equal(gateTone([], []), 'idle');
});

test('the auth shield and its words never say «no auth»: the code may say nothing because a global filter asks it', () => {
  const auth = { endpoints: 12, code: 0, open: 0, contract: 12 };
  assert.equal(shieldTone(auth, [row('spoofing', 'open')]), 'err');
  assert.equal(shieldTone(auth, [row('spoofing', 'mitigated', 'x')]), 'run', 'the contract documents it');
  assert.equal(shieldTone({ endpoints: 3, code: 3, open: 0, contract: 0 }, []), 'ok');
  assert.equal(shieldTone({ endpoints: 12, code: 6, open: 6, contract: 0 }, []), 'ok', 'a route its code declares public is said too');
  assert.equal(shieldTone({ endpoints: 3, code: 0, open: 3, contract: 0 }, []), 'run', 'all public is no green');
  assert.equal(shieldTone({ endpoints: 3, code: 0, open: 0, contract: 0 }, []), 'idle');
  assert.equal(shieldTone({ endpoints: 12, open: 0, contract: 0 }, []), 'idle', 'unmeasured');
  assert.equal(shieldTone(undefined, []), 'idle');
  assert.equal(authText(auth), 'auth en el código de 0 de 12 endpoints; el contrato la documenta en 12');
  assert.equal(authText({ endpoints: 12, code: 6, open: 6, contract: 0 }), 'auth en el código de sus 12 endpoints, 6 declarados públicos; ningún contrato la documenta');
  assert.equal(
    authText({ endpoints: 12, open: 0, contract: 0 }),
    'sin medir: Laru no pudo leer la seguridad central (SecurityFilterChain); ningún contrato la documenta',
    'a Spring Security app whose rules Laru cannot read',
  );
  assert.equal(
    authText({ endpoints: 12, open: 0, contract: 0 }, true),
    'sin medir: el mapa se leyó antes de que Laru supiera leer la seguridad central; léelo de nuevo; ningún contrato la documenta',
    'a map read before Laru read the central rules: reading it again measures it',
  );
  for (const a of [auth, { endpoints: 2, code: 0, open: 0, contract: 0 }, { endpoints: 12, open: 0, contract: 0 }]) assert.doesNotMatch(authText(a), /sin auth|sin autenticación/);
});

test('STRIDE: every letter, each with its worst status: open, then accepted, then mitigated', () => {
  const cells = strideCells([
    row('spoofing', 'mitigated', 'x'),
    row('spoofing', 'open'),
    row('information-disclosure', 'accepted', 'y'),
    row('tampering', 'mitigated', 'z'),
  ]);
  assert.deepEqual(
    cells.map((c) => `${c.letter}:${c.status}`),
    ['S:open', 'T:mitigated', 'R:none', 'I:accepted', 'D:none', 'E:none'],
  );
  assert.equal(cells[0].rows.length, 2);
});

test('halos: in «Seguridad» the critical pieces, at most three; elsewhere only where a flow fails now', () => {
  const h = (critical: number, rows: NodeHealth['threats'] = []): NodeHealth => ({
    threats: rows,
    suggested: [],
    libs: { checked: 1, vulnerable: 1, unresolved: 0, worst: { CRITICAL: critical }, fixable: 0, gravest: [] },
  });
  const sys = {
    nodes: {
      'svc:frontend': h(6),
      'svc:backend': h(1, [row('spoofing', 'open')]),
      'svc:postgres-replica': h(0),
      a: h(1),
      b: h(1),
    },
    pairs: {},
    audit: null,
    architecture: null,
    stray: 0,
    gaps: [],
  } as SystemHealth;
  assert.deepEqual(haloNodes(sys, flows, g, 'seguridad'), ['svc:frontend', 'svc:backend', 'a']);
  assert.deepEqual(haloNodes(sys, flows, g, 'todo'), [], 'no flow fails');
  assert.deepEqual(haloNodes(sys, [...flows, flow('x', 'failed', [], 'postgres-master')], g, 'todo'), [
    'ds:postgres-master',
  ]);
  assert.deepEqual(haloNodes(sys, flows, g, 'calidad'), []);
  assert.ok(
    speaks(
      { ...sys, nodes: { 'ext:jenkins': { threats: [row('elevation-of-privilege', 'open')], suggested: [] } } },
      'ext:jenkins',
    ),
  );
  assert.ok(
    speaks(
      {
        ...sys,
        pairs: {
          'svc:backend -> ext:smtp': {
            threats: [],
            suggested: [{ stride: 'information-disclosure', key: 'threat-external', params: {} }],
          },
        },
      },
      'ext:smtp',
    ),
  );
  assert.ok(!speaks(sys, 'ext:quiet'));
});

test('a card in words: every layer at once, what is unmeasured said so, and where it leaves the system', () => {
  const backend = nodes[1];
  const h: NodeHealth = {
    coverage: { lines: { covered: 158, total: 1145 }, tool: 'jacoco', at: 0, worst: [], path: 'jacoco.xml' },
    tests: { passed: 55, failed: 0, skipped: 2, none: 0 },
    libs: { checked: 140, vulnerable: 27, unresolved: 0, worst: { CRITICAL: 6, HIGH: 10 }, fixable: 20, gravest: [] },
    auth: { endpoints: 12, code: 6, open: 6, contract: 12 },
    threats: [row('spoofing', 'open'), row('tampering', 'mitigated', 'x')],
    suggested: [],
  };
  assert.equal(
    cardWords(backend, {
      code: true,
      endpoints: 12,
      h,
      flows: { total: 13, ok: 13, failed: 0 },
      exits: [{ to: 'smtp.gmail.com', tone: 'run' }],
    }),
    'backend, servicio contenedor, 12 endpoints; cobertura 13,8 % de líneas; 27 de 140 librerías con vulnerabilidades conocidas, 6 críticas; 55 de 57 pruebas pasan; 13 flujos pasan por él, 13 salieron bien; 1 amenaza abierta; auth en el código de sus 12 endpoints, 6 declarados públicos; el contrato la documenta en 12; salida a smtp.gmail.com: riesgo abierto',
  );
  assert.equal(
    cardWords(nodes[0], { code: true, flows: { total: 1, ok: 1, failed: 0 } }),
    'frontend, servicio web; cobertura sin medir; librerías sin auditar; 1 flujo pasa por él, 1 salió bien',
  );
  assert.equal(
    cardWords(nodes[0], {
      flows: { total: 0, ok: 0, failed: 0 },
      h: { threats: [], suggested: [], secrets: 'contraseña de admin', codeSecrets: ['JwtUtils.java:24'], auth: { endpoints: 2, open: 0, contract: 0 } },
      old: true,
    }),
    'frontend, servicio web; ningún flujo pasa por él; sin medir: el mapa se leyó antes de que Laru supiera leer la seguridad central; léelo de nuevo; ningún contrato la documenta; guarda contraseña de admin; secreto escrito en su código: JwtUtils.java:24',
    'the secrets it holds and the one written in its code, each said where',
  );
  assert.equal(keyText({ codeSecrets: ['JwtUtils.java:24', 'Keys.java:3'] }), '2 secretos escritos en su código: JwtUtils.java:24, Keys.java:3');
  assert.equal(keyText({}), '');
  assert.equal(
    cardWords(nodes[2], { flows: { total: 0, ok: 0, failed: 0 } }),
    'postgres-replica, servicio contenedor; ningún flujo pasa por él',
    'a container with no code of its own: no coverage nor libraries to speak of',
  );
});

test('the layer is a way of showing, kept in the address', () => {
  assert.deepEqual(
    [
      capaOf('#/overview?capa=seguridad'),
      capaOf('#/map/svc%3Ab?capa=calidad'),
      capaOf('#/overview?capa=nada'),
      capaOf('#/overview'),
    ],
    ['seguridad', 'calidad', 'todo', 'todo'],
  );
  assert.deepEqual([capaQuery('todo'), capaQuery('calidad')], ['', '?capa=calidad']);
});
