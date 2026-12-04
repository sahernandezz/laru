/** What each card of the architecture shows, and the same card in the deployment layer. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Deployed, EnvSummary, Fact, FlowInfo, Gap, Indexed, MapNode, NodeHealth, Seen, SystemHealth } from '../src/api.ts';
import { cardModels, coverGap, firstChips } from '../src/components/cards.ts';
import { DEPLOYED_BY, deployLines, deployModel } from '../src/components/deployCards.ts';

const nodes: MapNode[] = [
  { id: 'svc:shop-api', type: 'service', name: 'shop-api', kind: 'spring', repo: 'shop', attrs: { dir: 'api' } },
  { id: 'svc:portal', type: 'service', name: 'portal', kind: 'web', repo: 'portal' },
  { id: 'ds:orders', type: 'datastore', name: 'orders', kind: 'relational' },
  { id: 'ext:pay', type: 'external', name: 'pay.example', kind: 'service' },
  { id: 'ext:mail', type: 'external', name: 'mail', kind: 'service', attrs: { messaging: 'smtp' } },
  { id: 'ext:who', type: 'external', name: 'cliente', kind: 'actor' },
  { id: 'ep:shop-api:POST /refunds', type: 'endpoint', name: 'POST /refunds' },
  { id: 'ep:shop-api:GET /orders', type: 'endpoint', name: 'GET /orders' },
  { id: 'tbl:orders.refunds', type: 'table', name: 'refunds' },
];
const facts: Fact[] = [
  { s: 'svc:shop-api', p: 'exposes', o: 'ep:shop-api:POST /refunds' },
  { s: 'svc:shop-api', p: 'exposes', o: 'ep:shop-api:GET /orders' },
  { s: 'ds:orders', p: 'contains', o: 'tbl:orders.refunds' },
] as Fact[];
const g: Indexed = {
  map: { nodes, facts } as unknown as Indexed['map'],
  nodes: new Map(nodes.map((n) => [n.id, n])),
  out: (id) => facts.filter((f) => f.s === id),
  in: (id) => facts.filter((f) => f.o === id),
};
const flow = (status: string, at: string[], endpoints: string[] = [], hopTo?: string) =>
  ({ last: { status, nodes: at, endpoints: endpoints.map((id) => ({ id })), ...(hopTo ? { failure: { hop: { to: hopTo } } } : {}) } }) as unknown as FlowInfo;

const api: NodeHealth = {
  coverage: { lines: { covered: 42, total: 100 }, branches: { covered: 3, total: 10 }, tool: 'jacoco', at: 0, worst: [{ file: 'src/Refunds.java', covered: 1, total: 20 }], path: 'api/target/site/jacoco/jacoco.xml', inherited: '' } as NodeHealth['coverage'],
  tests: { passed: 5, failed: 1, skipped: 0, none: 2 },
  libs: { checked: 40, vulnerable: 2, unresolved: 0, worst: { CRITICAL: 1, HIGH: 1 }, fixable: 1, gravest: [{ name: 'log4j-core', version: '2.14.0', severity: 'CRITICAL', direct: true, fixed: '2.17.1' }, { name: 'jackson', version: '2.9', severity: 'HIGH', direct: false }] },
  auth: { endpoints: 2, code: 1, open: 0, contract: 1 },
  threats: [
    { stride: 'spoofing', status: 'open', threat: 'tokens forjados' },
    { stride: 'information-disclosure', status: 'open', threat: 'fuga', mitigation: 'cifrar' },
  ],
  suggested: [],
  dast: { error: 1, warning: 2, info: 0 },
  codeSecrets: [{ rule: 'aws', file: 'a.ts', line: 1 }],
} as unknown as NodeHealth;
const sys = {
  nodes: {
    'svc:shop-api': api,
    'ds:orders': { threats: [], suggested: [{ stride: 'tampering', key: 'k', params: {} }], image: { counts: { HIGH: 2 } } },
    'svc:portal': { threats: [], suggested: [], libs: { checked: 3, vulnerable: 0, unresolved: 0, worst: {}, fixable: 0, gravest: [] }, tests: { passed: 1, failed: 0, skipped: 0, none: 0 } },
  },
  pairs: {}, audit: null, architecture: null,
  gaps: [{ key: 'stale-audit', subject: 'svc:portal', params: {} }, { key: 'no-coverage', subject: 'repo:portal', params: {}, command: 'laru tests coverage portal' }],
} as unknown as SystemHealth;
const envs = [
  { env: 'local', state: 'ready', services: [{ service: 'shop-api-real', compose: 'shop-api', health: 'unhealthy' }, { service: 'orders', compose: 'orders', health: 'healthy' }] },
  { env: 'by-url', state: 'ready', url: 'https://x.test', services: [{ service: 'portal', compose: 'portal', health: 'healthy' }] },
] as unknown as EnvSummary[];

test('a service with code: its ring, its libraries, its tests, its red corner, its chips, its shield, its key and its env', () => {
  const cards = cardModels({ g, sys, flows: [flow('failed', ['svc:shop-api'], ['ep:shop-api:POST /refunds'], 'shop-api'), flow('passed', ['svc:shop-api'])], several: true, exits: new Map(), envs });
  assert.deepEqual([...cards.keys()], ['svc:shop-api', 'svc:portal', 'ds:orders', 'ext:pay', 'ext:mail'], 'an actor is no card');
  const c = cards.get('svc:shop-api')!;
  assert.equal(c.compact, false);
  assert.match(c.sub, /2 endpoints · shop$/, 'several projects: the one it is in');
  assert.deepEqual(c.ring && 'covered' in c.ring ? [c.ring.covered, c.ring.total, c.ring.tone] : null, [42, 100, 'err']);
  assert.match(c.ring!.tip, /42 % de líneas \(42\/100\) · ramas 30 % \(3\/10\) · jacoco · del informe de shop · peor: Refunds 1\/20/);
  assert.equal(c.libs!.line, '2 de 40 librerías');
  assert.match(c.libs!.tip, /2 de 40 librerías con vulnerabilidades conocidas, 1 crítica\nlog4j-core 2\.14\.0 · crítica · directa · arreglada en 2\.17\.1\njackson 2\.9 · alta · transitiva/);
  assert.equal(c.tests, '5/8 pruebas');
  assert.deepEqual(c.flows, { total: 2, ok: 1, failed: 1 });
  assert.equal(c.big, '2 flujos');
  assert.match(c.flag!, /1 librería crítica · 1 amenaza abierta de suplantación o escalada sin mitigación · 1 flujo falla aquí/);
  assert.equal(c.chips.a[0].label, '1 flujo falla', 'the gravest chip first');
  assert.equal(c.chips.q[0].label, '1 endpoint sin flujo', 'GET /orders: no flow goes through it');
  assert.deepEqual(c.pill, { label: '2 abiertas', tone: 'err' });
  assert.equal(c.shield?.tone, 'err');
  assert.match(String(c.shield?.words), /amenaza abierta de suplantación/);
  assert.equal(c.key?.red, true, 'a secret in its code turns its key red');
  assert.deepEqual(c.env, { state: 'err', word: 'enfermo' }, 'its env is the one up on this machine, by the compose\'s name');
  assert.equal(c.blank, false);
});

test('a service with nothing measured, a store, an external and a front: what each card says', () => {
  const seen = { targets: { 'pay.example': { mock: true } } } as unknown as Seen;
  const cards = cardModels({ g, sys, seen, several: false, exits: new Map(), envs });
  const portal = cards.get('svc:portal')!;
  assert.match(portal.ring!.tip, /laru tests coverage portal$/, 'why its coverage is unknown, and the command that measures it');
  assert.deepEqual([portal.libs!.line, portal.libs!.stale], ['auditoría antigua', true]);
  assert.match(portal.libs!.tip, /Ninguna vulnerabilidad conocida en 3 librerías/);
  assert.equal(portal.env, undefined, 'an env by URL is not one Laru runs');
  assert.equal(portal.big, 'ningún flujo lo ve');
  const store = cards.get('ds:orders')!;
  assert.deepEqual([store.compact, store.sub, store.extra], [true, 'relacional · 1 tabla', 'imagen: 2 alta']);
  assert.deepEqual(store.pill, { label: '1 sugerida', tone: 'dashed' });
  assert.deepEqual(store.env, { state: 'ok', word: 'sano' });
  assert.equal(cards.get('ext:pay')!.extra, 'en los runs: mock');
  assert.equal(cards.get('ext:mail')!.sub, 'SMTP');
  assert.equal(cards.get('ext:pay')!.blank, true, 'nothing about it is measured or modelled');
  const bare = cardModels({ g, several: false, exits: new Map() }).get('svc:shop-api')!;
  assert.deepEqual([bare.blank, bare.tests, bare.libs!.line], [false, 'sin pruebas', 'sin auditar'], 'with no health read yet, never blank');
});

test('the gap that says why coverage is unknown: none in the project, or a build Laru cannot measure', () => {
  const n = nodes[0], gaps = [{ key: 'coverage-tool', subject: 'repo:shop', params: { build: 'shop:api' } }, { key: 'no-coverage', subject: 'repo:other', params: {} }] as unknown as Gap[];
  assert.equal(coverGap(gaps, n), gaps[0]);
  assert.equal(coverGap(gaps.slice(1), n), undefined);
});

test('chips: one alone stays, two when both fit, never a third (with no canvas to measure, both fit)', () => {
  const a = { label: 'uno', tone: 'err' as const }, b = { label: 'dos', tone: 'warn' as const };
  assert.deepEqual(firstChips([a]), [a]);
  assert.deepEqual(firstChips([a, b, { label: 'tres', tone: 'idle' }]), [a, b]);
});

test('the deployment layer: what it runs, how many copies, what it publishes and its grave failures', () => {
  const base = cardModels({ g, sys, several: false, exits: new Map(), envs }).get('svc:shop-api')!;
  const d: Deployed = {
    by: 'kubernetes', file: 'k8s/api.yaml', kind: 'Deployment', image: 'shop/api:1.4', replicas: 3, ports: [8080], local: [5005], exposed: true, health: false,
    issues: [{ id: 'KSV001', severity: 'CRITICAL', title: 'Runs as root', message: 'x', by: 'trivy' }, { id: 'KSV011', severity: 'LOW', title: 'No CPU limit', message: 'y', by: 'trivy' }],
  } as unknown as Deployed;
  assert.deepEqual(deployLines(d), ['Kubernetes Deployment · k8s/api.yaml', 'shop/api:1.4', '3 copias · sin límites', 'publica 8080 · no debería, por su zona', '5005 solo en esta máquina', 'Runs as root']);
  const m = deployModel(base, d);
  assert.deepEqual([m.compact, m.blank, m.big, m.bigTip, m.extra, m.flag], [true, false, 'shop/api:1.4', 'shop/api:1.4', 'Kubernetes · 3 copias · sin límites', 'Runs as root']);
  assert.deepEqual(m.chips.d, [{ label: '1 fallo grave', tone: 'err' }, { label: 'sin healthcheck', tone: 'idle' }]);
  assert.deepEqual([m.ring, m.shield, m.env, m.stride, m.flows.failed], [undefined, undefined, undefined, [], 0], 'tests, security and runs belong to other layers');
  const built = deployModel(base, { by: 'compose', file: 'docker-compose.yml', build: './api', ports: [], local: [], exposed: false, issues: [] } as unknown as Deployed);
  assert.deepEqual([built.big, built.extra, built.chips.d], ['su Dockerfile', 'Compose · sin límites', []]);
  assert.equal(DEPLOYED_BY.terraform, 'Terraform');
  const none = deployModel(base, undefined), outside = deployModel(cardModels({ g, several: false, exits: new Map() }).get('ext:pay')!, undefined);
  assert.deepEqual([none.blank, none.big, outside.blank, outside.big], [true, 'sin despliegue declarado', false, 'fuera del despliegue']);
});

test('with a canvas to measure, a long name is cut in the middle by words, and a row keeps only the chip that fits', async () => {
  const { fitText } = await import('../src/lib/es.ts');
  const page = globalThis as { document?: unknown };
  // 7px a character: what a 12px font roughly measures
  page.document = { createElement: () => ({ getContext: () => ({ font: '', measureText: (t: string) => ({ width: t.length * 7 }) }) }) };
  try {
    assert.equal(fitText('orders', '12px x', 100), 'orders', 'what fits stays whole');
    const cut = fitText('payments-reconciliation-service', '12px x', 100);
    assert.ok(cut.includes('…') && cut.length * 7 <= 100 && cut.startsWith('pay'), cut);
    assert.equal(fitText('payments-reconciliation-service', '12px x', 100, false).at(-1), '…', 'cut at its end when asked');
    assert.equal(fitText('abcdefghij', '12px x', 10), 'abcd…', 'nothing fits: its first letters');
    const a = { label: 'dos flujos fallan', tone: 'err' as const }, b = { label: 'tres amenazas abiertas', tone: 'warn' as const };
    assert.deepEqual(firstChips([a, b]), [a], 'both would not fit in the card\'s row');
  } finally { delete page.document; }
});
