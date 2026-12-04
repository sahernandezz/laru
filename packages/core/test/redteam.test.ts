/** Red-team mode without an env: the plan of attack from what Laru knows, a round kept with its time, a finding drafted as an abuse case. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { abuseDraft, initWorkspace, minutesLeft, readRedTeam, redTeamBrief, redTeamLines, redTeams, saveRedTeam, securityContext, signInRecipe, type RedTeam } from '../src/index.ts';

const round: RedTeam = { session: '50', env: 'f-comprar', goal: 'pedidos de otros', startedAt: '2026-12-02T10:00:00.000Z', until: '2026-12-02T10:30:00.000Z', minutes: 30, found: [] };

test('the plan of attack: open threats, endpoints that ask for nobody, operations with no Auth, the rules of the round; passwords never written', () => {
  const k = { pieces: [{ id: 'arq:a', type: 'architecture', fields: { threats: [{ element: 'svc:api', stride: 'spoofing', threat: 'createOrder takes any email', status: 'open' }, { element: 'svc:api', stride: 'tampering', threat: 'fixed', status: 'mitigated' }] } },
    { id: 'ctr:api', type: 'contract', fields: { operations: [{ method: 'POST', path: '/orders', service: 'svc:api' }] } }] } as never;
  const c = securityContext(k, null, null, []);
  const b = redTeamBrief(c, round, { addresses: ['backend http://backend.shop.localhost:4181'], who: ['ana (ana@shop.test)'] });
  assert.match(b, /^Red-team round 50 on f-comprar: pedidos de otros; 30 minutes, until 10:30 UTC\./);
  assert.match(b, /attack only this env[\s\S]*redteam_found[\s\S]*redteam_stop/);
  assert.match(b, /The env: backend http:\/\/backend\.shop\.localhost:4181/);
  assert.match(b, /Who can sign in: ana \(ana@shop\.test\); their passwords are the scenario's, never written here\./);
  assert.match(b, /1\. threat spoofing on svc:api: createOrder takes any email\n2\. 1 operations whose contract says nobody may or may not call them \(no «Auth»\): POST \/orders/);
  assert.ok(!b.includes('fixed'), 'a mitigated threat proven or said is not a target');
  assert.match(redTeamBrief(securityContext({ pieces: [] }, null, null, []), round, { addresses: [], who: [] }), /nothing open known/);
});

test('an attack as an abuse case: its steps, its needs, a spec that replays each request and passes when the app holds', () => {
  const d = abuseDraft({ what: 'pedir a nombre de otra clienta', threat: 'spoofing on svc:backend', requests: [
    { service: 'backend', port: 8080, method: 'POST', path: '/graphql', body: '{"query":"mutation { createOrder(input: {emailCustomer: \\"luis@x\\"}) }"}', got: 200 },
    { service: 'backend', method: 'GET', path: "/api/v1/my-orders/7", as: 'ana', got: 200 },
  ] }, 'la ronda de equipo rojo 50 en f-tienda');
  assert.deepEqual(d.needs, ['svc:backend']);
  assert.deepEqual((d.fields.steps as Array<{ step: string; actor: string }>).map((s) => `${s.step} · ${s.actor}`), ['POST /graphql sin sesión · Atacante', 'GET /api/v1/my-orders/7 como ana · ana']);
  assert.deepEqual(d.fields.actors, ['ana (identidad del escenario)', 'Atacante sin sesión']);
  assert.match(String(d.fields.goal), /^El ataque que encontró la ronda de equipo rojo 50 en f-tienda: pedir a nombre de otra clienta\. Amenaza: spoofing on svc:backend\./);
  const spec = d.spec("Abuso: pedir a nombre de otra clienta");
  assert.match(spec, /story\('Abuso: pedir a nombre de otra clienta', async \(\{ api, given \}\) => \{/);
  assert.match(spec, /await api\('backend', 8080\);[\s\S]*fetch\('\/graphql', \{ method: 'POST', data: \{ query: 'mutation \{ createOrder\(input: \{emailCustomer: "luis@x"\}\) \}' \} \}\)/);
  assert.match(spec, /expect\(res\.status\(\) >= 400 \|\| \/"errors"[^,]*\.test\(text\), 'la app debe rechazar POST \/graphql \(en la prueba respondió 200\)'\)\.toBe\(true\)/);
  // with no sign-in to copy, its identity is left to write: the spec fails until it is
  assert.match(spec, /todo: no flow signs in[\s\S]*const as_ana: Record<string, string> = todo\(\);[\s\S]*headers: \{ \.\.\.as_ana \}/);
  assert.match(spec, /import \{ expect, step, story, todo \} from '@laru\/flow';/);
  assert.match(abuseDraft({ what: 'x', requests: [{ service: 'web', method: 'POST', path: '/f', body: 'a=1', type: 'application/x-www-form-urlencoded' }] }, 'x').spec('t'), /data: 'a=1', headers: \{ 'content-type': 'application\/x-www-form-urlencoded' \}/);
});

test('the flows\' sign-in as an abuse case sends it: email and password left out of its body, never written', () => {
  const jwt = `${[{ alg: 'HS256' }, { sub: 'a' }].map((x) => Buffer.from(JSON.stringify(x)).toString('base64url')).join('.')}.s`;
  const login = (body: string, type = 'application/json') => [{ participants: [{ id: 'b', type: 'browser' }], exchanges: [
    { kind: 'http', from: 'b', to: 'backend', method: 'POST', path: '/graphql', req: { text: body }, reqHeaders: { 'content-type': type }, res: { text: JSON.stringify({ data: { login: { token: jwt } } }) } },
  ] }];
  const r = signInRecipe(login(JSON.stringify({ query: 'mutation ($i: LoginInput!) { login(input: $i) { token } }', variables: { i: { email: 'ana@tienda.test', password: 'Clave-1' } } })), (pid) => (pid === 'backend' ? 8080 : undefined));
  assert.deepEqual({ ...r, body: undefined }, { service: 'backend', port: 8080, method: 'POST', path: '/graphql', body: undefined, type: 'application/json', carry: { header: 'authorization', prefix: 'Bearer ' } });
  assert.equal(r?.body, '{"query":"mutation ($i: LoginInput!) { login(input: $i) { token } }","variables":{"i":{"email":"«user»","password":"«password»"}}}');
  assert.equal(signInRecipe(login('email=ana%40tienda.test&password=Clave-1', 'application/x-www-form-urlencoded'), () => undefined)?.body, 'email=«user»&password=«password»', 'a form\'s values as the form writes them');
  assert.equal(signInRecipe(login('email=ana%40tienda.test&password=a+b', 'application/x-www-form-urlencoded'), () => undefined), undefined, 'a password it cannot take out of the body: no recipe, so it is never written');
  assert.equal(signInRecipe([], () => 8080), undefined);
});

test('an abuse case signs in the way the flows do, and holds by what its finding asks', () => {
  const signIn = { service: 'backend', port: 8080, method: 'POST', path: '/graphql', body: '{"query":"mutation { login(email: \\"«user»\\", password: \\"«password»\\") { token } }"}', type: 'application/json', carry: { header: 'authorization', prefix: 'Bearer ' } };
  const spec = abuseDraft({ what: 'un texto enorme rompe createOrder', requests: [
    { service: 'backend', port: 8080, method: 'POST', path: '/graphql', body: JSON.stringify({ query: 'q', variables: { id: 'A'.repeat(10_000) } }), as: 'ana', check: 'safe' },
    { service: 'backend', port: 8080, method: 'GET', path: '/search?q=x%27', hide: 'SQLSTATE|PSQLException' },
    { service: 'backend', port: 8080, method: 'GET', path: '/q?a=1', check: 'todo' },
  ] }, 'el fuzzing en f-x', { signIn }).spec('t');
  assert.match(spec, /import \{ expect, signIn, step, story, todo \} from '@laru\/flow';/);
  assert.match(spec, /const SIGN_IN = \{ service: 'backend', port: 8080, method: 'POST', path: '\/graphql', body: '\{"query":"mutation \{ login\(email: \\\\"«user»\\\\"/);
  assert.match(spec, /const as_ana = await signIn\(api, SIGN_IN, given\.identity\('ana'\)\);/);
  assert.match(spec, /variables: \{ id: 'A'\.repeat\(10000\) \}/, 'a fuzzer\'s long value stays short in the spec');
  assert.match(spec, /expect\(res\.status\(\) < 500 && !new RegExp\('[^']*INTERNAL_ERROR[^']*'\)\.test\(text\)/);
  assert.match(spec, /expect\(text, 'la respuesta a GET \/search\?q=x%27 no debe mostrar la señal del ataque'\)\.not\.toMatch\(new RegExp\('SQLSTATE\|PSQLException', 'i'\)\)/);
  assert.match(spec, /what in the answer shows the app still falls for it[^\n]*\n\s*todo\(\);/);
  const hand = abuseDraft({ what: 'la clave que firma los tokens está en el código', requests: [], byHand: 'forja un token con la clave y llama como admin' }, 'las pruebas de sesión');
  assert.deepEqual(hand.fields.steps, [{ step: 'El ataque, por escribir', actor: 'Atacante', expected: 'forja un token con la clave y llama como admin' }]);
  assert.match(hand.spec('t'), /\/\/ todo: forja un token con la clave y llama como admin\n\s*todo\(\);/);
});

test('a round kept with its time, its findings as lines, the newest first', () => {
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-red-')), { app: 'tienda' });
  saveRedTeam(ws, round);
  saveRedTeam(ws, { ...round, session: '51', startedAt: '2026-12-02T11:00:00.000Z', stoppedAt: '2026-12-02T11:20:00.000Z', found: [{ n: 1, at: '', what: 'leer pedidos ajenos', requests: [{ service: 'backend', method: 'GET', path: '/api/v1/my-orders/7', as: 'ana', got: 200 }], flow: 'flow:abuso-leer-pedidos-ajenos' }] });
  assert.deepEqual(redTeams(ws).map((r) => r.session), ['51', '50']);
  assert.equal(readRedTeam(ws, '50')?.goal, 'pedidos de otros');
  assert.equal(readRedTeam(ws, '../x'), undefined);
  assert.deepEqual([minutesLeft(round, Date.parse('2026-12-02T10:10:00.000Z')), minutesLeft(round, Date.parse('2026-12-02T11:00:00.000Z'))], [20, 0]);
  assert.deepEqual(redTeamLines(readRedTeam(ws, '51')!), ['## Red-team round 51 on f-comprar (pedidos de otros): stopped 2026-12-02T11:20, 1 attacks that worked', '- 1. leer pedidos ajenos: GET /api/v1/my-orders/7 as ana → 200 → flow:abuso-leer-pedidos-ajenos']);
  assert.match(redTeamLines(round, Date.parse('2026-12-02T10:10:00.000Z'))[0], /20 of 30 minutes left, 0 attacks that worked/);
});

test('security_context shows the rounds in its threats part', async () => {
  const { securityText } = await import('../src/index.ts');
  const c = securityContext({ pieces: [] }, null, null, [], undefined, { redTeams: [{ ...round, found: [{ n: 1, at: '', what: 'x', requests: [{ service: 'api', method: 'GET', path: '/' }] }] }] });
  assert.match(securityText(c, 'threats'), /## Red-team round 50 on f-comprar \(pedidos de otros\)[\s\S]*- 1\. x: GET \//);
});
