/** Reproducir: every vulnerability a test found, as the attack its abuse case replays; and where abuse cases live. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initWorkspace, knowledgeWrite, loadKnowledge, movePiece, newPiece, replayLines, replaysOf, slugify, withParam } from '../src/index.ts';

const none = { cases: [], uncovered: [] };
const ctx = (o: Partial<Parameters<typeof replaysOf>[0]>): Parameters<typeof replaysOf>[0] => ({ authz: { roles: [], ops: [], undeclared: 0, mismatched: 0 }, injection: { reach: [] }, abuse: none, ...o });
const ids = { identities: [], skipped: [] };

test('each kind of finding becomes the attack that replays it, with what the app must do to hold', () => {
  const rs = replaysOf(ctx({
    injection: { reach: [], tested: { env: 'f-a', at: '', ...ids, tries: [
      { op: 'GET /products', service: 'svc:api', field: 'q', kind: 'sql', payload: "x'", hit: true, status: 500, evidence: 'the answer says «SQLSTATE»', sent: { service: 'api', method: 'GET', target: "/products?q=x'", as: 'ana' } },
      { op: 'GET /products', service: 'svc:api', field: 'q', kind: 'sql', payload: "x' AND '1'='1 / x' AND '1'='2", hit: true, status: 200 },
      { op: 'POST /hook', service: 'svc:api', field: 'url', kind: 'url', payload: 'http://127.0.0.1:9/laru-ssrf', hit: false, status: 200 },
    ] } },
    fuzz: { env: 'f-a', at: '', ...ids, ops: 1, sent: 9, hits: [
      { op: 'mutation createOrder', contract: 'ctr:x', service: 'svc:api', field: 'productId', what: 'a text of 10 000 characters', kind: 'server-error', status: 200, evidence: 'INTERNAL_ERROR', sent: { service: 'api', method: 'POST', target: '/graphql', body: '{"query":"q"}', type: 'application/json' } },
      { op: 'POST /orders', contract: 'ctr:x', service: 'svc:api', field: 'laruFuzzExtra', what: 'a field it does not declare', kind: 'slips', status: 201, evidence: '{}' },
    ] },
    zap: { env: 'f-a', at: '', image: 'zap', as: 'admin', ...ids, ops: 3, minutes: 5, alerts: [
      { ref: '40018', name: 'SQL Injection', risk: 'High', confidence: 'Medium', count: 1, desc: '', solution: '', at: [{ op: 'mutation updateHomepageConfig', service: 'svc:api', method: 'POST', path: '/graphql', param: 'bannerSubtitle', attack: "x AND 1=1 -- ", body: '{"variables":{"bannerSubtitle":"x AND 1=1 -- "}}', type: 'application/json' }] },
      { ref: '6', name: 'Path Traversal', risk: 'Medium', confidence: 'Low', count: 1, desc: '', solution: '', at: [{ service: 'svc:api', method: 'GET', path: '/files?name=../../etc/passwd', param: 'name', attack: '../../etc/passwd', evidence: 'root:x:0:0' }] },
      { ref: '10021', name: 'X-Content-Type-Options Header Missing', risk: 'Low', confidence: 'Medium', count: 9, desc: '', solution: '', at: [{ service: 'svc:api', method: 'GET', path: '/' }] },
    ] },
    sessions: { env: 'f-a', at: '', service: 'svc:api', identities: [], results: [{ check: 'key-in-code', result: 'weak', detail: 'the key is written in Jwt.java:24' }, { check: 'alg-none', result: 'ok', detail: '' }] },
  }));
  assert.deepEqual(rs.map((r) => r.key), ['inject:GET /products:q:sql', 'fuzz:mutation createOrder:productId:server-error', 'fuzz:POST /orders:laruFuzzExtra:slips', 'zap:40018:mutation updateHomepageConfig:bannerSubtitle', 'zap:6:GET /files?name=../../etc/passwd:name', 'session:key-in-code']);
  const [sql, broke, slips, zsql, traversal, key] = rs;
  assert.deepEqual(sql.attack.requests, [{ service: 'api', method: 'GET', path: "/products?q=x'", as: 'ana', hide: sql.attack.requests[0].hide }]);
  assert.match('ERROR: SQLSTATE 42601', new RegExp(sql.attack.requests[0].hide!, 'i'), 'an injection holds when its answer no longer shows the database\'s error');
  assert.equal(sql.origin, 'las pruebas de inyección en f-a');
  assert.deepEqual([broke.attack.requests[0].check, broke.attack.requests[0].body, broke.attack.requests[0].got], ['safe', '{"query":"q"}', 200]);
  assert.match(broke.attack.what, /^mutation createOrder · productId con un texto de 10 000 caracteres: falla en el servidor$/);
  assert.deepEqual(slips.attack.requests, [], 'a hit kept before its request was: written by hand');
  assert.deepEqual([zsql.attack.requests[0].check, zsql.attack.requests[0].as, zsql.attack.requests[0].body], ['todo', 'admin', '{"variables":{"bannerSubtitle":"x AND 1=1 -- "}}'], 'an alert with no evidence leaves what shows it to write');
  assert.equal(traversal.attack.requests[0].hide, 'root:x:0:0');
  assert.deepEqual([key.attack.requests.length, key.attack.byHand], [0, 'la clave que firma los tokens está escrita en el código: the key is written in Jwt.java:24. Repite el ataque y comprueba que la app lo rechaza']);
});

test('authorization, red team and threats: each with its case and how its last run went', () => {
  const rs = replaysOf(ctx({
    authz: { roles: [], ops: [], undeclared: 0, mismatched: 0, tested: { env: 'f-p', at: '', identities: [], untried: [], calls: [
      { contract: 'ctr:p', op: 'DELETE /orders/{id}', service: 'svc:api', who: 'anon', expected: false, got: 'allowed', status: 204, request: 'DELETE /orders/7' },
      { contract: 'ctr:p', op: 'GET /admin', service: 'svc:api', who: 'ana', role: 'user', expected: false, got: 'allowed', status: 200, request: 'GET /admin', sent: { service: 'backend', method: 'GET', target: '/admin', as: 'ana' } },
      { contract: 'ctr:p', op: 'GET /orders', service: 'svc:api', who: 'ana', expected: true, got: 'allowed', status: 200, request: 'GET /orders' },
    ] } },
    redTeams: [{ session: '46', env: 'f-c', startedAt: '', until: '', minutes: 15, found: [{ n: 1, at: '', what: 'pedir a nombre de otro', requests: [{ service: 'backend', method: 'POST', path: '/graphql' }], flow: 'flow:abuso-pedir' }] }],
    abuse: { cases: [{ id: 'flow:abuso-pedir', title: 'Abuso: pedir', last: 'failed', threats: [] }, { id: 'flow:abuso-admin', title: 'Abuso: admin', last: 'passed', replays: 'authz:GET /admin:ana', threats: [] }],
      uncovered: [{ architecture: 'arch:tienda', index: 2, element: 'svc:api', stride: 'spoofing', threat: 'Otro correo', status: 'open' }, { architecture: 'arch:tienda', index: 3, element: 'ds:db', stride: 'denial-of-service', threat: 'La base cae', status: 'open' }] },
  }));
  assert.deepEqual(rs.map((r) => [r.key, r.flow, r.last]), [['authz:DELETE /orders/{id}:anon', undefined, undefined], ['authz:GET /admin:ana', 'flow:abuso-admin', 'passed'], ['redteam:46:1', 'flow:abuso-pedir', 'failed'], ['threat:arch:tienda#2', undefined, undefined]]);
  assert.deepEqual(rs[0].attack.requests, [{ service: 'api', method: 'DELETE', path: '/orders/7', got: 204 }], 'a call kept before its request was: by its line, with no session');
  assert.equal(rs[0].attack.what, 'DELETE /orders/{id} deja entrar a quien no tiene sesión y su «Auth» no lo permite');
  assert.deepEqual(rs[1].attack.requests, [{ service: 'backend', method: 'GET', path: '/admin', as: 'ana', got: 200 }]);
  assert.deepEqual([rs[3].threat?.architecture, rs[3].threat?.index, rs[3].attack.what], ['arch:tienda', 2, 'suplantación sobre svc:api: Otro correo']);
  const lines = replayLines(rs).join('\n');
  assert.match(lines, /4, 2 with no case, 1 still reproduce/);
  assert.match(lines, /- \[threat\] threat:arch:tienda#2: .* \(written by hand\) → no abuse case yet/);
  assert.match(lines, /flow:abuso-admin: the app refuses it/);
  assert.match(lines, /security_replay with a key writes its abuse case/);
});

test('an abuse case lives in the application\'s security/, apart from the modules\' journeys; a journey there is told it does not belong', () => {
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-secflows-')), { app: 'tienda', title: 'Tienda' });
  knowledgeWrite(ws, { type: 'application', title: 'Tienda', summary: 'La tienda.', fields: {} });
  knowledgeWrite(ws, { type: 'module', in: 'app:tienda', kind: 'area', title: 'Pedidos', summary: 'Pedidos.', fields: {} });
  const abuse = newPiece(ws, null, { type: 'flow', title: 'Abuso: pedir a nombre de otro', kind: 'abuse' });
  assert.equal(abuse.path, 'docs/security/abuso-pedir-a-nombre-de-otro/flow.md');
  assert.equal(newPiece(ws, null, { type: 'flow', title: 'Comprar' }).ok, false, 'a journey still says its module or process');
  const journey = knowledgeWrite(ws, { type: 'flow', in: 'app:tienda', title: 'Comprar', summary: 'Comprar.', fields: {} });
  assert.match(JSON.stringify(journey.issues), /a journey lives in a module or a process; the application holds only the abuse cases/);
  const old = knowledgeWrite(ws, { type: 'flow', in: 'mod:pedidos', kind: 'abuse', title: 'Abuso: cantidad negativa', summary: 'x', fields: {} });
  assert.equal(old.path, 'docs/modules/pedidos/flows/abuso-cantidad-negativa/flow.md');
  const moved = movePiece(ws, old.id, 'app:tienda');
  assert.equal(moved.path, 'docs/security/abuso-cantidad-negativa/flow.md');
  const k = loadKnowledge(ws);
  assert.deepEqual([k.byId.get(abuse.id)?.parent, k.byId.get(old.id)?.parent], ['app:tienda', 'app:tienda']);
  assert.ok(!existsSync(join(ws.root, 'docs/modules/pedidos/flows')));
});

test('a long title\'s id is cut to 60 characters and never ends in a dash', () => {
  assert.equal(slugify('Abuso: mutation createOrder · productId con un texto de 10 000 caracteres'), 'abuso-mutation-createorder-productid-con-un-texto-de-10-000');
});

test('a ZAP attack set in the body it went in: a JSON one at any depth, a form by its field', () => {
  assert.equal(withParam('{"query":"q","variables":{"input":{"email":"a@b","tags":["x"]}}}', 'email', 'graphql'), '{"query":"q","variables":{"input":{"email":"graphql","tags":["x"]}}}');
  assert.equal(withParam('a=1&b=2', 'b', '<x>'), 'a=1&b=%3Cx%3E');
  assert.equal(withParam('{"a":1}', 'b', 'x'), undefined);
  assert.equal(withParam('a=1', 'b', 'x'), undefined);
});
