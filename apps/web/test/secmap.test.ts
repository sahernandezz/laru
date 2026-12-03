/** «Seguridad»'s own map: each piece in its trust zone with its risk, the links, the way in to the data, what to fix first. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Fact, MapNode, SystemMap } from '@laru/core';
import type { SecurityContext } from '../src/api.ts';
import { firstFixes, INTERNET, securityLayout, securityModel, worse } from '../src/lib/secmap.ts';

const nodes: MapNode[] = [
  { id: 'svc:web', type: 'service', name: 'web', kind: 'web', repo: 'shop', attrs: { dir: 'front' } },
  { id: 'svc:api', type: 'service', name: 'api', kind: 'docker', repo: 'shop', attrs: { dir: 'back' } },
  { id: 'svc:jobs', type: 'service', name: 'jobs', kind: 'docker' },
  { id: 'ds:db', type: 'datastore', name: 'db', kind: 'relational' },
  { id: 'ext:mail', type: 'external', name: 'mail', kind: 'saas' },
  { id: 'tbl:auth.users', type: 'table', name: 'auth.users' },
];
const facts: Fact[] = [
  { s: 'svc:web', p: 'calls', o: 'svc:api', origin: 'extracted' },
  { s: 'svc:api', p: 'uses', o: 'ds:db', origin: 'extracted' },
  { s: 'svc:api', p: 'uses', o: 'ext:mail', origin: 'extracted' },
  { s: 'svc:jobs', p: 'uses', o: 'ds:db', origin: 'extracted' },
  { s: 'ds:db', p: 'contains', o: 'tbl:auth.users', origin: 'derived' },
];
const map: SystemMap = { version: 1, app: 'shop', builtAt: '', repos: [], nodes, facts };
const by = new Map(nodes.map((n) => [n.id, n])), out = Map.groupBy(facts, (f) => f.s), inn = Map.groupBy(facts, (f) => f.o);
const g = { map, nodes: by, out: (id: string) => out.get(id) ?? [], in: (id: string) => inn.get(id) ?? [] };
const zone = (element: string, z: string, ports: number[] = []) => ({ element, name: by.get(element)!.name, zone: z, declared: false, ports });
const ctx = (o: Record<string, unknown> = {}) => ({
  zones: { elements: [zone('svc:web', 'perimeter'), zone('svc:api', 'perimeter'), zone('svc:jobs', 'internal'), zone('ds:db', 'data', [5432]), zone('ext:mail', 'internet')], crossings: [] },
  findings: [{ type: 'secret-in-code', subject: 'shop:back/src/Jwt.java', severity: 'error', message: '' }, { type: 'zone-exposed', subject: 'ds:db', severity: 'error', message: '' }, { type: 'dast-csp', subject: 'svc:web', severity: 'warning', message: '' }],
  data: { columns: [{ table: 'auth.users', column: 'password', class: 'secret', declared: false }, { table: 'auth.users', column: 'email', class: 'personal', declared: false }], tables: { 'auth.users': { reads: ['svc:api'], writes: ['svc:api'] } } },
  threats: { rows: [{ architecture: 'arch:shop', index: 0, element: 'svc:api', stride: 'spoofing', threat: 'x', status: 'open', proof: [], proven: 'unproven' }, { architecture: 'arch:shop', index: 1, element: 'svc:api -> ds:db', stride: 'tampering', threat: 'y', mitigation: 'z', status: 'mitigated', proof: [], proven: 'proven' }] },
  surface: [{ service: 'svc:api', name: 'api', endpoints: 10, open: ['POST /login', 'POST /graphql'], externals: [] }],
  libraries: [{ service: 'svc:web', checked: 100, vulnerable: 3, grave: 0, fixable: 1, top: [] }],
  replays: [], libReach: [], accepted: [],
  ...o,
}) as unknown as SecurityContext;

test('each piece in its zone with its risk and why; an external of Internet is outside the system', () => {
  const m = securityModel(g, ctx());
  const at = new Map(m.pieces.map((p) => [p.id, p]));
  assert.deepEqual(m.pieces.map((p) => `${p.id} ${p.zone} ${p.level}`), [`${INTERNET} internet unknown`, 'svc:web perimeter medium', 'svc:api perimeter critical', 'svc:jobs internal unknown', 'ds:db data critical', 'ext:mail outside unknown']);
  assert.deepEqual(at.get('svc:api')!.why.map((w) => `${w.tone} ${w.part}`), ['err code', 'err threats', 'warn authz'], 'a secret in its folder, a grave threat open, endpoints that ask for nobody');
  assert.deepEqual(at.get('ds:db')!.keeps, { secret: 1, financial: 0, personal: 1 });
  assert.deepEqual(at.get('svc:web')!.why.map((w) => w.text), ['3 librerías vulnerables', 'cabeceras de seguridad que faltan']);
  assert.equal(worse('high', 'critical'), 'critical');
});

test('the links cross the trust boundaries and carry what they read and write; the way in goes to the data', () => {
  const m = securityModel(g, ctx());
  const link = (id: string) => m.links.find((l) => l.id === id)!;
  assert.deepEqual(link('store|svc:api|ds:db').carries, ['secret', 'personal']);
  assert.equal(link('store|svc:api|ds:db').crossing, 'skips', 'perimeter straight to the data skips the inside');
  assert.equal(link('store|svc:api|ext:mail').crossing, 'out');
  assert.equal(link('store|svc:jobs|ds:db').carries.length, 0, 'jobs reads no table the data model knows');
  assert.equal(link(`entry|ds:db`).exposed, true, 'a store that publishes its port is a way in from Internet');
  assert.equal(link('entry|svc:api').label, '2 sin auth');
  assert.deepEqual(m.attack, [INTERNET, 'ds:db'], 'the shortest way to the data: its published port');
  // closed, the way goes through what asks for nobody
  const closed = securityModel(g, ctx({ zones: { elements: [zone('svc:web', 'perimeter'), zone('svc:api', 'perimeter'), zone('ds:db', 'data'), zone('ext:mail', 'internet')], crossings: [] } }));
  assert.deepEqual(closed.attack, [INTERNET, 'svc:api', 'ds:db']);
  assert.equal(securityModel(g, ctx({ surface: [], zones: { elements: [zone('svc:api', 'internal'), zone('ds:db', 'data')], crossings: [] } })).attack.length, 0, 'nothing open from outside: no way in');
});

test('what to fix first: the way in, what makes a piece critical, what still reproduces, the grave libraries the code uses', () => {
  const c = ctx({
    replays: [{ key: 'a', flow: 'flow:a', last: 'failed', attack: { requests: [{}] } }, { key: 'b', attack: { requests: [{}] } }],
    libReach: [{ service: 'svc:web', name: 'next', version: '16.1.1', severity: 'CRITICAL', reach: 'used', fixed: '16.4.1' }],
    accepted: [{ state: 'expired' }],
  });
  const { fixes, more } = firstFixes(securityModel(g, c), c, 20);
  assert.match(fixes[0].text, /Cierra el puerto que db publica fuera \(5432\)/);
  assert.equal(fixes[0].part, 'zones');
  assert.ok(fixes.some((f) => f.where === 'api' && f.part === 'code'), 'the secret in the api');
  assert.ok(fixes.some((f) => f.part === 'replay' && /se reproducen todavía/.test(f.text)));
  assert.ok(fixes.some((f) => f.text === 'Sube next 16.1.1 a 16.4.1: su código la usa'));
  assert.ok(fixes.some((f) => f.part === 'accepted'));
  assert.ok(fixes.some((f) => f.part === 'replay' && /sin un flujo/.test(f.text)));
  assert.equal(more, 0);
  assert.equal(firstFixes(securityModel(g, c), c, 2).more, fixes.length - 2);
});

test('laid out a column per zone, the least trusted first, with a boundary between each two', () => {
  const m = securityModel(g, ctx());
  const lay = securityLayout(m, { w: 200, h: 100 }, (l) => l.carries.join(', '));
  assert.deepEqual(lay.columns.map((c) => c.title), ['Internet', 'Perímetro', 'Interno', 'Datos', 'Fuera del sistema']);
  const x = (id: string) => lay.nodes.find((n) => n.node.id === id)!.x;
  assert.ok(x(INTERNET) < x('svc:api') && x('svc:api') < x('svc:jobs') && x('svc:jobs') < x('ds:db') && x('ds:db') < x('ext:mail'));
  assert.equal(lay.boundaries.length, 4);
  assert.ok(lay.boundaries.every((b, i) => b.x > lay.columns[i].x + 200 && b.x < lay.columns[i + 1].x));
  assert.equal(lay.edges.find((e) => e.id === 'store|svc:api|ds:db')!.label, 'secret, personal', 'each view gives the links its words');
  assert.ok(lay.nodes.every((n) => n.y > 40), 'below the zone titles');
});
