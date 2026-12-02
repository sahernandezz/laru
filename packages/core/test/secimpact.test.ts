/** The security review of a change, from what the impact found: surface, operations, threats, zone crossings, and the model that must move with the surface. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Graph, securityImpact, securityImpactLines } from '../src/index.ts';

const node = (id: string, type: string, attrs: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, name: id.replace(/^\w+:/, '').replace(/^api:/, ''), attrs, ...extra });
const g = new Graph({ version: 1, app: 'a', builtAt: '', repos: [], nodes: [
  node('svc:api', 'service', {}, { name: 'api', kind: 'docker' }), node('svc:web', 'service', {}, { name: 'web', kind: 'web' }), node('ds:db', 'datastore', { ports: [{ host: 5432, container: 5432 }] }, { name: 'db' }),
  node('ep:api:GET /orders', 'endpoint', { method: 'GET', path: '/orders', auth: { need: 'required', via: 'x' } }, { name: 'GET /orders', service: 'svc:api' }),
  node('ep:api:POST /refunds', 'endpoint', { method: 'POST', path: '/refunds', auth: { need: 'none', via: 'permitAll' } }, { name: 'POST /refunds', service: 'svc:api' }),
  node('ep:api:POST /graphql', 'endpoint', { method: 'POST', path: '/graphql' }, { name: 'POST /graphql', service: 'svc:api' }),
] as never, facts: [{ s: 'svc:api', p: 'uses', o: 'ds:db', origin: 'extracted' }, { s: 'svc:api', p: 'exposes', o: 'ep:api:GET /orders', origin: 'extracted' }] as never });
const k = { pieces: [
  { id: 'ctr:api', type: 'contract', path: 'docs/contracts/api.md', fields: { operations: [
    { method: 'GET', path: '/orders', service: 'svc:api', auth: 'required' }, { method: 'POST', path: '/refunds', service: 'svc:api' },
    ...['a', 'b', 'c', 'd'].map((n) => ({ method: 'POST', path: '/graphql', service: 'svc:api', summary: `query \`${n}\`: x`, auth: 'roles: admin' })),
  ] } },
  { id: 'arq:arquitectura', type: 'architecture', path: 'docs/architecture/arquitectura.md', fields: { threats: [
    { element: 'svc:api -> ds:db', stride: 'tampering', threat: 'SQL injection', status: 'mitigated' }, { element: 'svc:web', stride: 'spoofing', threat: 'x' }, { element: 'svc:api', stride: 'denial-of-service', threat: 'flood', status: 'open' }, { element: 'svc:api', stride: 'denial-of-service', threat: 'slow', status: 'open' },
  ] } },
] } as never;

test('a change that adds an open endpoint and keeps the threat model as it was: the surface, its operations, the threats and zone crossings it touches, and why the model must move', () => {
  const s = securityImpact(k, g, [{ id: 'ep:api:GET /orders', change: 'touched' }, { id: 'ep:api:POST /refunds', change: 'added' }, { id: 'ep:api:POST /graphql', change: 'touched' }, { id: 'ep:api:DELETE /old', change: 'removed' }], ['svc:api'], ['flows/x/flow.md']);
  assert.deepEqual(s.surface, [{ endpoint: 'ep:api:POST /refunds', change: 'added', open: true }, { endpoint: 'ep:api:DELETE /old', change: 'removed' }]);
  assert.deepEqual(s.operations.map((o) => `${o.endpoint} ${o.ops.length} ${o.declared ?? '-'} ${o.undeclared}`), ['ep:api:GET /orders 1 required 0', 'ep:api:POST /refunds 1 — 1', 'ep:api:POST /graphql 4 roles: admin 0']);
  assert.deepEqual(s.threats.map((t) => `${t.index} ${t.stride}`), ['0 tampering', '2 denial-of-service', '3 denial-of-service'], 'the web\'s threat is not this change\'s');
  assert.deepEqual(s.crossings, [{ from: 'svc:api', to: 'ds:db', way: 'in' }]);
  assert.equal(s.threatModelChanged, false);
  assert.equal(s.warnings.length, 3);
  assert.match(s.warnings[0], /^the attack surface changes \(1 endpoints added, 1 removed\) and the threat model does not: review its rows on svc:api$/);
  assert.match(s.warnings[1], /^ep:api:POST \/refunds is new and asks for no authentication/);
  const lines = securityImpactLines(s);
  assert.deepEqual(lines.slice(3), [
    'attack surface: ep:api:POST /refunds [added, open], ep:api:DELETE /old [removed]',
    'ep:api:GET /orders: GET /orders in ctr:api (Auth: required)',
    'ep:api:POST /refunds: POST /refunds in ctr:api (Auth: —), 1 with no Auth',
    'ep:api:POST /graphql: 4 operations in ctr:api (Auth: roles: admin)',
    'threats it touches: tampering on svc:api -> ds:db (mitigated); denial-of-service on svc:api (open) ×2',
    'zone crossings: svc:api -> ds:db (in)',
  ]);
  const es = securityImpactLines(s, (_en, x) => x);
  assert.match(es.join('\n'), /superficie de ataque: ep:api:POST \/refunds \[añadido, abierto\][\s\S]*amenazas que toca/);
});

test('the threat model changed with the surface: no warning about it; a change that touches nothing of security says nothing', () => {
  const s = securityImpact(k, g, [{ id: 'ep:api:GET /orders', change: 'added' }], [], ['docs/architecture/arquitectura.md']);
  assert.equal(s.threatModelChanged, true);
  assert.deepEqual(s.warnings, []);
  assert.match(securityImpactLines(s).at(-1)!, /— the model changed too|zone crossings/);
  const none = securityImpact(k, g, [], ['svc:web'], []);
  assert.deepEqual([none.surface, none.operations, none.crossings], [[], [], []]);
  assert.deepEqual(securityImpactLines(securityImpact({ pieces: [] }, g, [], [], [])), []);
});
