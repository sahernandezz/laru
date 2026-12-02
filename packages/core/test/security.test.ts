/** Auth per endpoint against its contract, and the threat model against the threats the map suggests. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Finding } from '@laru/detect';
import { buildSystemMap } from '../src/build.ts';
import type { RepoExtraction } from '../src/extract.ts';
import { saveMap } from '../src/graph.ts';
import { bodyFields } from '../src/canary.ts';
import { validatePiece } from '../src/knowledge/validate.ts';
import {
  authCell,
  abuseCases,
  canaries,
  authText,
  authzMatrix,
  checkWorkspace,
  classifyColumns,
  computeFindings,
  context,
  Graph,
  initWorkspace,
  knowledgeWrite,
  loadKnowledge,
  openEndpoints,
  proofOf,
  securityContext,
  securityDecisions,
  securityInputs,
  securityText,
  threatProof,
  threatsToConsider,
  trustZones,
  zoneCrossings,
} from '../src/index.ts';
import type { Audit } from '../src/vulns.ts';
import type { Workspace } from '../src/workspace.ts';

const ep = (
  method: string,
  path: string,
  line: number,
  more: Partial<Extract<Finding, { kind: 'endpoint' }>> = {},
): Finding => ({ kind: 'endpoint', method, path, line, source: 'code', ...more });
const extraction: RepoExtraction = {
  repo: 'shop',
  commit: 'c0ffee',
  ref: 'main',
  detectors: 0,
  tree: {},
  files: Object.fromEntries(
    Object.entries({
      'api/pom.xml': [{ kind: 'service-root', tech: 'spring', name: 'shop-api' }],
      'api/src/main/java/acme/RefundController.java': [
        ep('POST', '/refunds', 3, {
          symbol: 'RefundController.create',
          auth: { need: 'roles', roles: ['ROLE_SUPPORT'], via: '@Secured' },
        }),
        ep('GET', '/refunds/{id}', 5, {
          symbol: 'RefundController.get',
          auth: { need: 'required', via: '@PreAuthorize' },
        }),
        ep('DELETE', '/refunds/{id}', 7, { symbol: 'RefundController.remove' }),
        ep('POST', '/receipts', 9, {
          symbol: 'RefundController.receipt',
          params: [{ in: 'form', name: 'file', type: 'MultipartFile' }],
          auth: { need: 'required', via: '@Authenticated' },
        }),
        ep('GET', '/health', 11, { symbol: 'RefundController.health' }),
        ep('PUT', '/profile', 13, {
          symbol: 'RefundController.profile',
          auth: { need: 'required', via: '@Authenticated' },
        }),
        { kind: 'outbound', method: 'POST', path: '/v1/refunds', url: 'https://api.stripe.com', line: 4 },
      ],
      'api/src/main/resources/application.properties': [
        { kind: 'config', key: 'spring.datasource.url', value: 'jdbc:postgresql://orders-db:5432/shop', line: 1 },
      ],
      'backoffice/requirements.txt': [{ kind: 'service-root', tech: 'python', name: 'backoffice' }],
      'backoffice/shop/urls.py': [
        ep('ANY', '/refunds', 2, { symbol: 'views.RefundView.as_view' }),
        ep('ANY', '/stats', 3, { symbol: 'views.stats' }),
      ],
      'backoffice/shop/views.py': [
        { kind: 'guard', symbol: 'RefundView', auth: { need: 'required', via: 'LoginRequiredMixin' }, line: 4 },
      ],
      'portal/Gemfile': [{ kind: 'service-root', tech: 'ruby', name: 'portal' }],
      'portal/config/routes.rb': [
        ep('GET', '/refunds', 2, { symbol: 'refunds#index' }),
        ep('POST', '/refunds', 2, { symbol: 'refunds#create' }),
      ],
      'portal/app/controllers/application_controller.rb': [
        { kind: 'guard', symbol: '*', auth: { need: 'required', via: 'authenticate_user' }, line: 2 },
      ],
      'portal/app/controllers/refunds_controller.rb': [
        {
          kind: 'guard',
          symbol: 'refunds#index',
          auth: { need: 'none', via: 'skip_before_action authenticate_user' },
          line: 3,
        },
      ],
    } as Record<string, Finding[]>).map(([p, findings]) => [p, { blob: p, findings }]),
  ),
};

function shop(ex = extraction) {
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-sec-')), {
    app: 'tienda',
    title: 'Tienda',
    docsLanguage: 'es',
  });
  const map = buildSystemMap(
    {
      ...ws,
      repos: [{ name: 'shop', source: 'git', url: 'https://x.test/shop.git', branch: 'main', role: 'service' }],
    } as unknown as Workspace,
    [ex],
  );
  saveMap(ws, map);
  return { ws, g: new Graph(map) };
}
const authOf = (g: Graph, id: string) => g.nodes.get(id)?.attrs?.auth as { need: string; via: string } | undefined;

test("the map carries each endpoint's auth: its own, or what its handler declares in another file, by name, its controller's or every route's", () => {
  const { g } = shop();
  assert.deepEqual(authOf(g, 'ep:shop-api:POST /refunds'), { need: 'roles', roles: ['ROLE_SUPPORT'], via: '@Secured' });
  assert.equal(authOf(g, 'ep:shop-api:DELETE /refunds/{id}'), undefined, 'its code says nothing');
  assert.equal(
    authOf(g, 'ep:backoffice:ANY /refunds')?.via,
    'LoginRequiredMixin',
    'urls.py names the view views.py guards',
  );
  assert.equal(authOf(g, 'ep:backoffice:ANY /stats'), undefined);
  assert.equal(
    authOf(g, 'ep:portal:GET /refunds')?.need,
    'none',
    'the controller skips what ApplicationController asks',
  );
  assert.equal(
    authOf(g, 'ep:portal:POST /refunds')?.via,
    'authenticate_user',
    'ApplicationController rules every controller',
  );
  assert.match(context(g, shop().ws, 'ep:shop-api:POST /refunds'), /Auth: roles: ROLE_SUPPORT \(@Secured\)\./);
});

test("Spring Security's chain rules each route its annotations leave unsaid: the first pattern that matches it, under the context path", () => {
  const guard = (path: string, auth: Record<string, unknown>, method?: string): Finding => ({ kind: 'guard', symbol: path, path, ...(method ? { method } : {}), auth: { via: 'chain', ...auth } as never, line: 1 });
  const { g } = shop({
    ...extraction,
    files: Object.fromEntries(
      Object.entries({
        'billing/pom.xml': [{ kind: 'service-root', tech: 'spring', name: 'billing' }],
        'billing/src/main/resources/application.properties': [{ kind: 'config', key: 'server.servlet.context-path', value: '/billing', line: 1 }],
        'billing/src/main/java/acme/SecurityConfig.java': [
          guard('/api/auth/**', { need: 'none' }),
          guard('/api/admin/**', { need: 'roles', roles: ['ADMIN'] }, 'DELETE'),
          guard('/**', { need: 'required' }),
        ],
        'billing/src/main/java/acme/Api.java': [
          ep('POST', '/api/auth/login', 2),
          ep('GET', '/api/auth', 3),
          ep('DELETE', '/api/admin/users/{id}', 4),
          ep('GET', '/api/admin/users', 5),
          ep('GET', '/api/orders/{id}', 6, { auth: { need: 'roles', roles: ['OPS'], via: '@PreAuthorize' } }),
        ],
      } as Record<string, Finding[]>).map(([p, findings]) => [p, { blob: p, findings }]),
    ),
  });
  const need = (id: string) => { const a = g.nodes.get(`ep:billing:${id}`)?.attrs?.auth as { need: string; roles?: string[]; via: string } | undefined; return a && `${a.need}${a.roles ? `[${a.roles}]` : ''} ${a.via}`; };
  assert.deepEqual(
    ['POST /billing/api/auth/login', 'GET /billing/api/auth', 'DELETE /billing/api/admin/users/{id}', 'GET /billing/api/admin/users', 'GET /billing/api/orders/{id}'].map(need),
    ['none chain', 'none chain', 'roles[ADMIN] chain', 'required chain', 'roles[OPS] @PreAuthorize'],
    '`/**` holds its base too; a rule for one method leaves the others to the next; an annotation is the route\'s own',
  );
});

test("a contract operation's Auth is none, required or its roles, and check says where its code asks otherwise", async () => {
  assert.deepEqual(
    [
      authCell('none'),
      authCell(' Required '),
      authCell('roles: admin, support'),
      authCell('admins'),
      authCell('roles:'),
    ],
    [{ need: 'none' }, { need: 'required' }, { need: 'roles', roles: ['admin', 'support'] }, undefined, undefined],
  );
  assert.equal(authText({ need: 'roles', roles: [] }), 'roles: nobody');
  const { ws, g } = shop();
  const w = (input: Parameters<typeof knowledgeWrite>[1]) => knowledgeWrite(ws, input, g);
  assert.ok(
    w({
      type: 'application',
      title: 'Tienda',
      kind: 'product',
      status: 'active',
      summary: 'Tienda en línea.',
      fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] },
    }).ok,
  );
  assert.ok(
    w({
      type: 'module',
      in: 'app:tienda',
      title: 'Devoluciones',
      kind: 'area',
      status: 'active',
      summary: 'Devolver un pedido.',
      fields: { purpose: 'p' },
    }).ok,
  );
  const op = (method: string, path: string, auth: string) => ({
    method,
    path,
    service: 'svc:shop-api',
    summary: 's',
    request: 'r',
    response: 'r',
    auth,
  });
  const r = w({
    type: 'contract',
    in: 'mod:devoluciones',
    title: 'API de devoluciones',
    summary: 'Lo que llama el portal.',
    fields: {
      purpose: 'p',
      auth: 'Token.',
      operations: [
        op('POST', '/refunds', 'roles: support'),
        op('GET', '/refunds/{id}', 'none'),
        op('DELETE', '/refunds/{id}', 'required'),
        op('POST', '/receipts', 'admins'),
      ],
      errors: [{ status: '404', when: 'No existe' }],
    },
  });
  assert.ok(r.ok, JSON.stringify(r.issues));
  assert.deepEqual(
    r.issues.filter((i) => i.at.endsWith('.auth')).map((i) => `${i.at} ${i.key}`),
    ['fields.operations[3].auth bad-enum'],
    'what is none of the three is said, not contrasted',
  );
  const mism = (await checkWorkspace(ws, g)).issues.filter((i) => i.key === 'auth-mismatch');
  // ROLE_SUPPORT is support; the code that says nothing (DELETE) is not judged: its auth may be a global filter
  assert.deepEqual(
    mism.map((i) => [i.at, i.params?.said, i.params?.code, i.block]),
    [['fields.operations[1].auth', 'none', 'required', 'contrast']],
  );
  // the authorization matrix: who each operation says may call it, its roles, and where its code asks otherwise
  const m = authzMatrix(loadKnowledge(ws), g);
  assert.deepEqual(m.roles, ['support']);
  assert.deepEqual(m.ops.map((o) => [o.op, o.declared?.need, o.code?.need, o.mismatch]), [
    ['POST /refunds', 'roles', 'roles', false],
    ['GET /refunds/{id}', 'none', 'required', true],
    ['DELETE /refunds/{id}', 'required', undefined, false],
    ['POST /receipts', undefined, 'required', false],
  ]);
  assert.equal(authzMatrix(loadKnowledge(ws), null).ops[1].code, undefined, 'with no map, only what the contracts say');
});

test("the matrix reads a GraphQL operation by its kind and name, all of them behind one endpoint", () => {
  const { ws, g } = shop();
  const k = { pieces: [{ id: 'ctr:gql', type: 'contract', fields: { operations: [
    { method: 'POST', path: '/graphql', service: 'svc:shop-api', summary: 'mutation `addProduct`: da de alta', auth: 'roles: ROLE_ADMIN' },
    { method: 'POST', path: '/graphql', service: 'svc:shop-api', summary: 'una consulta sin nombre' },
  ] } }] } as never;
  const m = authzMatrix(k, g);
  assert.deepEqual([m.roles, m.ops.map((o) => o.op)], [['admin'], ['mutation addProduct', 'POST /graphql']]);
  const c = securityContext(k, g, null, []);
  assert.deepEqual([c.authz.undeclared, c.authz.mismatched], [1, 0]);
  assert.match(securityText(c), /## Authorization: 2 contract operations, 1 with no «Auth» declared[\s\S]*with no «Auth»: POST \/graphql/);
  assert.ok(loadKnowledge(ws));
});

test('the threat model: the threats the map suggests, those its rows already cover, and a row with no mitigation warned', () => {
  const { ws, g } = shop();
  const w = (input: Parameters<typeof knowledgeWrite>[1]) => knowledgeWrite(ws, input, g);
  assert.ok(
    w({
      type: 'application',
      title: 'Tienda',
      kind: 'product',
      status: 'active',
      summary: 'Tienda en línea.',
      fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] },
    }).ok,
  );
  const store = g.ofType('datastore')[0];
  assert.ok(store, 'the jdbc URL is a store of the map');
  assert.ok(
    w({
      type: 'secrets',
      in: 'app:tienda',
      title: 'Secretos de la tienda',
      summary: 'Los secretos de la tienda.',
      fields: {
        needs: [
          { secret: 'DB_PASSWORD', lives: `En ${store.name}, cifrada` },
          { secret: 'Contraseña inicial de `admin`', lives: `En ${store.name}` },
          { secret: 'Stripe API key', lives: `En ${store.name}` },
          { secret: 'STRIPE_KEY', lives: 'Vault' },
        ],
      },
    }).ok,
  );
  const r = w({
    type: 'architecture',
    in: 'app:tienda',
    title: 'Arquitectura',
    summary: 'Cómo está montada la tienda.',
    fields: {
      components: [{ component: 'shop-api', role: 'Pedidos' }],
      threats: [
        {
          element: 'svc:shop-api → ext:api.stripe.com',
          stride: 'information-disclosure',
          threat: 'La tarjeta podría pasar por shop-api',
          mitigation: 'Stripe Elements',
          status: 'mitigated',
        },
        { element: 'svc:backoffice', stride: 'spoofing', threat: 'Cualquiera llama a /stats', status: 'open' },
        { element: 'svc:portal', stride: 'spoofing', threat: 'El listado es público', status: 'accepted' },
      ],
    },
  });
  assert.ok(r.ok, JSON.stringify(r.issues));
  assert.deepEqual(
    r.issues.filter((i) => i.key === 'threat-unmitigated').map((i) => i.at),
    ['fields.threats[1].mitigation'],
    'an accepted risk needs no mitigation',
  );
  const hints = threatsToConsider(loadKnowledge(ws), g).map(
    (t) => `${t.element} ${t.stride} ${t.key}${t.modeled ? ' modeled' : ''}`,
  );
  assert.deepEqual(hints, [
    'svc:shop-api spoofing threat-no-auth',
    'svc:shop-api tampering threat-upload',
    'svc:backoffice spoofing threat-no-auth modeled',
    'svc:portal spoofing threat-no-auth modeled',
    'svc:shop-api -> ext:api.stripe.com information-disclosure threat-external modeled',
    `${store.id} information-disclosure threat-secrets-store`,
  ]);
  assert.equal(
    threatsToConsider(loadKnowledge(ws), g).find((x) => x.key === 'threat-secrets-store')?.params.secrets,
    'DB_PASSWORD, contraseña inicial de admin, Stripe API key',
    'a name written as prose is said mid-sentence; an identifier or a name before a capital, as written',
  );
  const t = threatsToConsider(loadKnowledge(ws), g)[0];
  assert.deepEqual(
    [t.params.count, t.params.endpoints],
    [1, 'DELETE /refunds/{id}'],
    'a health probe is not a threat to model, and what has auth is not either',
  );
  assert.equal(
    threatsToConsider(loadKnowledge(ws), g)[1].params.endpoints,
    'POST /receipts',
    'a file parameter takes files; a profile is no file',
  );
  assert.match(
    context(g, ws, 'arch:arquitectura'),
    /## Threats to consider, from the map[^\n]*\n- svc:shop-api · spoofing: 1 endpoints of shop-api take calls with no auth in their code: DELETE \/refunds\/\{id\}/,
  );
  const by = (element: string) =>
    threatsToConsider(
      { pieces: [{ type: 'architecture', fields: { threats: [{ element, stride: 'information-disclosure' }] } }] } as never,
      g,
    ).find((x) => x.key === 'threat-external')?.modeled;
  assert.equal(by('svc:shop-api'), false, 'a row on the caller covers no external it calls');
  assert.equal(by('ext:api.stripe.com'), true, 'a row on the far end covers the flow to it');
  assert.equal(threatsToConsider(loadKnowledge(ws), null).length, 0, 'no map, nothing to suggest');
});

test("a Django view's guard is its own app's, never another app's view of the same name; a health probe is a GET, not a write", () => {
  const guard = (symbol: string, line: number): Finding => ({
    kind: 'guard',
    symbol,
    auth: { need: 'required', via: 'login_required' },
    line,
  });
  const { ws, g } = shop({
    ...extraction,
    files: Object.fromEntries(
      Object.entries({
        'site/requirements.txt': [{ kind: 'service-root', tech: 'python', name: 'site' }],
        'site/blog/urls.py': [ep('ANY', '/blog', 1, { symbol: 'views.index' })],
        'site/shop/urls.py': [
          ep('ANY', '/shop', 1, { symbol: 'views.index' }),
          ep('ANY', '/cart', 2, { symbol: 'cart' }),
        ],
        'site/shop/views.py': [guard('index', 3), guard('cart', 6)],
        'site/pages/views.py': [guard('cart', 2)],
        'site/config/urls.py': [ep('ANY', '/about', 1, { symbol: 'about' })],
        'site/about/views.py': [guard('about', 2)],
        'site/api.py': [
          ep('PATCH', '/orders/{id}/status', 1),
          ep('GET', '/actuator/health/liveness', 2),
          ep('GET', '/status', 3),
          ep('POST', '/health', 4),
        ],
      } as Record<string, Finding[]>).map(([p, findings]) => [p, { blob: p, findings }]),
    ),
  });
  assert.deepEqual(
    ['ANY /blog', 'ANY /shop', 'ANY /cart', 'ANY /about'].map((e) => authOf(g, `ep:site:${e}`)?.need ?? '-'),
    ['-', 'required', 'required', 'required'],
    "blog/urls.py's views.index is blog/views.py's; an imported view by its own app's folder, else by its name when one file guards it",
  );
  assert.equal(
    threatsToConsider(loadKnowledge(ws), g).find((t) => t.element === 'svc:site' && t.key === 'threat-no-auth')?.params
      .endpoints,
    'ANY /blog, PATCH /orders/{id}/status, POST /health',
    'a status a write changes is no probe',
  );
});

test('a contract whose operations, or an architecture whose threats, are no list gets a bad-type, never a crash', () => {
  const { ws, g } = shop();
  const w = (input: Parameters<typeof knowledgeWrite>[1]) => knowledgeWrite(ws, input, g);
  w({
    type: 'application',
    title: 'Tienda',
    kind: 'product',
    status: 'active',
    summary: 'Tienda en línea.',
    fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] },
  });
  w({
    type: 'module',
    in: 'app:tienda',
    title: 'Devoluciones',
    kind: 'area',
    status: 'active',
    summary: 'Devolver un pedido.',
    fields: { purpose: 'p' },
  });
  const bad = (input: Parameters<typeof knowledgeWrite>[1], at: string) =>
    assert.ok(
      w(input).issues.some((i) => i.at === at && i.key === 'bad-type'),
      at,
    );
  bad(
    {
      type: 'contract',
      in: 'mod:devoluciones',
      title: 'API',
      summary: 'Lo que llama el portal.',
      fields: { purpose: 'p', operations: 'GET /x' },
    },
    'fields.operations',
  );
  bad(
    {
      type: 'architecture',
      in: 'app:tienda',
      title: 'Arquitectura',
      summary: 'Cómo está montada.',
      fields: { components: [{ component: 'api', role: 'r' }], threats: 'Spoofing en la API' },
    },
    'fields.threats',
  );
});

test("the security context: each service's surface, its libraries split from what the code and the runs showed, the threats, and what is missing", () => {
  const { ws, g } = shop();
  const k = loadKnowledge(ws);
  const audit: Audit = { at: '2026-11-30T10:00:00Z', db: {}, services: { 'svc:shop-api': { checked: 40, unresolved: [], packages: [
    { ecosystem: 'Maven', name: 'org.acme:core', version: '1.0', direct: true, vulns: [{ id: 'GHSA-1', summary: 'x', severity: 'CRITICAL', fixed: '1.1' }] },
    { ecosystem: 'Maven', name: 'org.acme:util', version: '2.0', direct: false, vulns: [{ id: 'GHSA-2', summary: 'y', severity: 'LOW' }] },
  ] } } };
  const findings = [
    { key: 'secret-in-code:shop:api/Keys.java', type: 'secret-in-code', subject: 'shop:api/Keys.java', severity: 'error', message: 'a key written' },
    { key: 'dast-csp:svc:shop-api', type: 'dast-csp', subject: 'svc:shop-api', severity: 'warning', message: 'no CSP' },
    { key: 'untested-endpoint:x', type: 'untested-endpoint', subject: 'svc:shop-api', severity: 'info', message: 'not security' },
    { key: 'dast-hsts:svc:shop-api', type: 'dast-hsts', subject: 'svc:shop-api', severity: 'warning', message: 'accepted', accepted: { reason: 'internal only' } },
  ] as never;
  const c = securityContext(k, g, audit, findings);
  const api = c.surface.find((s) => s.service === 'svc:shop-api')!;
  assert.ok(api.open.includes('DELETE /refunds/{id}') && !api.open.some((e) => e.includes('/health')), 'an endpoint with no auth is open; a health probe is not');
  assert.deepEqual(api.externals, ['api.stripe.com']);
  assert.deepEqual(c.libraries[0], { service: 'svc:shop-api', checked: 40, vulnerable: 2, grave: 1, fixable: 1, top: [
    { name: 'org.acme:core', version: '1.0', severity: 'CRITICAL', direct: true, fixed: '1.1' },
    { name: 'org.acme:util', version: '2.0', severity: 'LOW', direct: false },
  ] });
  assert.deepEqual(c.findings.map((f) => f.type), ['secret-in-code', 'dast-csp'], 'only security findings, the accepted ones left out');
  assert.ok(c.threats.suggested.length > 0 && c.missing.some((m) => /threat model/.test(m)), 'no model yet: the map suggests where to start');
  const text = securityText(c);
  assert.match(text, /## Libraries \(others' code: fixed by upgrading\), audited 2026-11-30/);
  assert.match(text, /CRITICAL org\.acme:core 1\.0, fixed in 1\.1/);
  assert.match(text, /\[error\] secret-in-code/);
  const one = securityContext(k, g, audit, findings, 'svc:portal');
  assert.deepEqual([one.surface.map((s) => s.service), one.libraries.length], [['svc:portal'], 0], 'one service: its own surface and libraries');
  assert.match(securityText(securityContext(k, null, null, [])), /No library audit yet[\s\S]*No map yet/);
});

test('a declared endpoint counts when the chain says what it asks (GraphQL behind permitAll), and is not judged when nothing is known', () => {
  const node = (id: string, attrs: Record<string, unknown>) => ({ id, type: 'endpoint' as const, name: id.split(':').pop()!, service: 'svc:api', attrs });
  const g = new Graph({ version: 1, app: 'a', builtAt: '', repos: [], nodes: [
    { id: 'svc:api', type: 'service', name: 'api' },
    node('ep:api:POST /graphql', { method: 'POST', path: '/graphql', declared: true, auth: { need: 'none', via: 'requestMatchers("/graphql/**").permitAll()' } }),
    node('ep:api:GET /status', { method: 'GET', path: '/status', declared: true }),
    node('ep:api:GET /orders', { method: 'GET', path: '/orders', auth: { need: 'required', via: 'anyRequest().authenticated()' } }),
  ], facts: ['POST /graphql', 'GET /status', 'GET /orders'].map((e) => ({ s: 'svc:api', p: 'exposes' as const, o: `ep:api:${e}`, origin: 'declared' as const })) });
  assert.deepEqual(openEndpoints(g, 'svc:api'), ['POST /graphql']);
});

test('trust zones: proposed from the map, as the Architecture says when it does; the calls between them, and what publishes a port outside its zone', () => {
  const node = (id: string, type: 'service' | 'datastore' | 'external' | 'endpoint', kind?: string, attrs: Record<string, unknown> = {}) => ({ id, type, name: id.replace(/^\w+:/, ''), ...(kind ? { kind } : {}), attrs });
  const g = new Graph({ version: 1, app: 'a', builtAt: '', repos: [], nodes: [
    node('svc:web', 'service', 'web'), node('svc:api', 'service', 'docker'), node('svc:worker', 'service', 'docker'),
    { ...node('ep:api:POST /graphql', 'endpoint', undefined, { method: 'POST', path: '/graphql', auth: { need: 'none', via: 'permitAll' } }), service: 'svc:api' },
    node('ds:db', 'datastore', 'relational', { ports: [{ host: 5432, container: 5432 }] }), node('ext:mail', 'external', 'service'), node('ext:ci', 'external', 'infra', { ports: [{ host: 8081, container: 8080 }] }), node('ds:cache', 'datastore', 'kv', { ports: [{ host: 6379, container: 6379, ip: '127.0.0.1' }, { host: 6380, container: 6379, ip: '0.0.0.0' }] }),
  ], facts: [
    { s: 'svc:api', p: 'exposes', o: 'ep:api:POST /graphql', origin: 'extracted' },
    { s: 'svc:web', p: 'calls', o: 'ep:api:POST /graphql', origin: 'extracted' },
    { s: 'svc:api', p: 'uses', o: 'ds:db', origin: 'extracted' }, { s: 'svc:api', p: 'uses', o: 'ext:mail', origin: 'extracted' },
    { s: 'svc:worker', p: 'uses', o: 'ds:db', origin: 'extracted' },
  ] });
  const z = trustZones({ pieces: [] }, g);
  assert.deepEqual(z.map((x) => [x.element, x.zone, x.why]), [
    ['svc:web', 'perimeter', 'front'], ['svc:api', 'perimeter', 'open-endpoints'], ['svc:worker', 'internal', 'internal'],
    ['ds:db', 'data', 'store'], ['ext:mail', 'internet', 'external'], ['ext:ci', 'internal', 'infra'], ['ds:cache', 'data', 'store'],
  ]);
  // a port on the loopback is reached from this machine only: not published outside it
  assert.deepEqual([z.find((x) => x.element === 'ds:cache')?.ports, z.find((x) => x.element === 'ds:cache')?.local], [[6380], [6379]]);
  assert.deepEqual(z.find((x) => x.element === 'ds:db')?.ports, [5432]);
  assert.deepEqual(zoneCrossings(g, z).map((c) => `${c.from}>${c.to}:${c.way}`), ['svc:api>ds:db:skips', 'svc:api>ext:mail:out', 'svc:worker>ds:db:in'],
    'the front calling the API is one zone: no crossing; the API reaching the store skips the internal zone');
  const declared = trustZones({ pieces: [{ type: 'architecture', fields: { zones: [{ element: 'svc:api', zone: 'internal', why: 'behind the gateway' }, { element: 'ds:db', zone: 'nowhere' }] } }] } as never, g);
  assert.deepEqual(declared.find((x) => x.element === 'svc:api'), { element: 'svc:api', name: 'api', zone: 'internal', declared: true, said: 'behind the gateway', ports: [] });
  assert.equal(declared.find((x) => x.element === 'ds:db')?.declared, false, 'a zone that is none of the four is not taken');
  const c = securityContext({ pieces: [] }, g, null, []);
  assert.match(securityText(c), /## Trust zones[\s\S]*- data: db \(proposed\) \[publishes 5432 on the host\][\s\S]*skipping a zone: svc:api -> ds:db[\s\S]*out to a less trusted zone \(what leaves, over TLS\?\): svc:api -> ext:mail/);
  assert.deepEqual(trustZones({ pieces: [] }, null), []);
});

test("data classification: each column by its Data model's row, else by its name (a bare name only in a table of people), with who reads and writes its table", () => {
  const t = (columns: string[]) => ({ columns, refs: [] });
  const ddl = new Map([
    ['auth.customer', t(['id BIGSERIAL PK', 'email VARCHAR(255)', 'name VARCHAR(255)', 'password VARCHAR(255)', 'recoveryCode VARCHAR(8)', 'card_number TEXT', 'status TEXT'])],
    ['catalog.product', t(['id BIGSERIAL PK', 'name VARCHAR(50)', 'price INTEGER'])],
  ]);
  const k = { pieces: [{ type: 'data-model', fields: { classes: [{ column: 'customer.email', class: 'internal', why: 'only the shop sees it' }, { column: 'catalog.product.price', class: 'public' }, { column: 'auth.customer.status', class: 'nonsense' }] } }] } as never;
  assert.deepEqual(classifyColumns(ddl, k).map((c) => `${c.table}.${c.column}:${c.class}${c.declared ? '!' : ''}`), [
    'auth.customer.email:internal!', 'auth.customer.name:personal', 'auth.customer.password:secret', 'auth.customer.recoveryCode:secret', 'auth.customer.card_number:financial',
    'catalog.product.price:public!',
  ], 'a product name is no person\'s; a class that is none of the five is not taken');
  const g = new Graph({ version: 1, app: 'a', builtAt: '', repos: [], nodes: [{ id: 'svc:api', type: 'service', name: 'api' }, { id: 'tbl:auth.customer', type: 'table', name: 'auth.customer' }],
    facts: [{ s: 'svc:api', p: 'reads', o: 'tbl:auth.customer', origin: 'extracted' }, { s: 'svc:api', p: 'writes', o: 'tbl:auth.customer', origin: 'extracted' }] });
  const c = securityContext({ pieces: [] }, g, null, [], undefined, { ddl });
  assert.deepEqual(c.data.tables['auth.customer'], { reads: ['svc:api'], writes: ['svc:api'] });
  assert.match(securityText(c), /- secret: auth\.customer\.password \(proposed\), auth\.customer\.recoveryCode \(proposed\)[\s\S]*auth\.customer: read by svc:api, written by svc:api/);
  assert.equal(securityContext({ pieces: [] }, g, null, [], 'svc:other', { ddl }).data.columns.length, 0, 'another service: none of its tables');
});

test("a threat's evidence: a flow by its last run, a convention by its rule, a finding type by whether it is open on the element", () => {
  const d = {
    flows: new Map([['flow:abuse-price', 'passed'], ['flow:abuse-qty', 'failed']]),
    conventions: new Map([['conv:hash', { violations: [], checked: 3 }], ['conv:broken', { violations: [{ file: 'a', rule: 'x' }], checked: 3 }], ['conv:semgrep', { violations: [], checked: 0, unchecked: [{ rule: 'p/owasp', reason: 'no semgrep' }] }]]),
    findings: [{ type: 'untested-endpoint', subject: 'ep:api:GET /orders' }, { type: 'dast-csp', subject: 'svc:web' }, { type: 'dast-hsts', subject: 'svc:web', accepted: { reason: 'x' } }],
  };
  const row = (element: string, evidence: string) => ({ element, stride: 'tampering', threat: 't', evidence });
  assert.deepEqual(threatProof(row('svc:api', 'flow:abuse-price, [[conv:hash]]'), d).map((p) => [p.ref, p.state, p.why]), [['flow:abuse-price', 'ok', 'flow-passed'], ['conv:hash', 'ok', 'conv-kept']]);
  assert.deepEqual(threatProof(row('svc:api', 'flow:abuse-qty conv:broken conv:semgrep flow:none conv:none'), d).map((p) => p.why), ['flow-failed', 'conv-broken', 'conv-unchecked', 'flow-not-run', 'unknown-ref']);
  assert.deepEqual(threatProof(row('svc:web -> ext:cdn', 'dast-csp, finding:dast-hsts, dast-cors, nonsense'), d).map((p) => p.state), ['failing', 'ok', 'ok', 'unknown'], 'an accepted finding does not fail it; a word that is no reference says nothing');
  assert.equal(threatProof(row('svc:api', 'untested-endpoint'), d)[0].why, 'finding-open', "a finding on one of the element's endpoints is on it");
  assert.deepEqual([proofOf([]), proofOf(threatProof(row('svc:api', 'flow:abuse-price'), d)), proofOf(threatProof(row('svc:api', 'flow:abuse-price flow:abuse-qty'), d)), proofOf(threatProof(row('svc:api', 'flow:none'), d))], ['unproven', 'proven', 'failing', 'unproven']);
});

test('security decisions: by their title and what they decide (not a word in code), with the conventions that keep them; findings for an unkept one and for failing evidence', async () => {
  const dec = (id: string, title: string, decision: string, status = 'accepted') => ({ id, type: 'decision', title, status, fields: { context: 'Sessions are mentioned here only.', decision } });
  const k = { pieces: [
    dec('dec:jwt', 'Sesiones con JWT sin estado', 'El backend firma un token.'),
    dec('dec:modules', 'Monolito modular', 'Cada módulo en su esquema: `auth`, `orders`.'),
    dec('dec:old', 'Tokens viejos', 'Rechazado.', 'rejected'),
    dec('dec:hash', 'Contraseñas con BCrypt', 'Se guardan con hash.'),
    { id: 'conv:bcrypt', type: 'convention', title: 'BCrypt', status: 'active', relations: { relates_to: ['dec:hash'] }, fields: { rule: 'r', check: ['forbid: MessageDigest'] } },
    { id: 'conv:mention', type: 'convention', title: 'Mention', status: 'active', fields: { rule: 'Sigue [[dec:jwt]].' } },
    { id: 'arch:a', type: 'architecture', title: 'A', status: 'active', fields: { threats: [
      { element: 'svc:api', stride: 'tampering', threat: 'Cambiar el precio', mitigation: 'El backend lo recalcula', status: 'mitigated', evidence: 'flow:abuse-price' },
      { element: 'svc:api', stride: 'spoofing', threat: 'Otra', mitigation: 'm', status: 'mitigated', evidence: 'flow:abuse-ok' },
    ] } },
  ] } as never;
  assert.deepEqual(securityDecisions(k).map((d) => [d.id, d.conventions, d.checked]), [['dec:jwt', ['conv:mention'], false], ['dec:hash', ['conv:bcrypt'], true]]);
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-secf-')), { app: 'tienda', title: 'Tienda' });
  mkdirSync(join(ws.root, '.laru', 'runs'), { recursive: true });
  writeFileSync(join(ws.root, '.laru', 'runs', 'index.jsonl'), [{ run: '1', flow: 'abuse-price', status: 'failed', at: '2026-11-30T10:00:00Z' }, { run: '1', flow: 'abuse-ok', status: 'passed', at: '2026-11-30T10:00:00Z' }].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const pieces = (k as { pieces: unknown[] }).pieces;
  const f = await computeFindings(ws, null, { pieces, byId: new Map(), issues: [] } as never);
  assert.deepEqual(f.filter((x) => x.type === 'threat-evidence-failing' || x.type === 'security-adr-unchecked').map((x) => `${x.type} ${x.subject}`), ['threat-evidence-failing arch:a', 'security-adr-unchecked dec:jwt']);
  const c = securityContext(k, null, null, f, undefined, { proof: { flows: new Map([['flow:abuse-price', 'failed'], ['flow:abuse-ok', 'passed']]), conventions: new Map() } });
  assert.deepEqual(c.threats.rows.map((r) => r.proven), ['failing', 'proven']);
  assert.match(securityText(c), /mitigated: 1 proven by their evidence, 1 whose evidence fails, 0 with none[\s\S]*## Security decisions: 2, 1 no convention with a check keeps[\s\S]*dec:jwt \(accepted\): named by conv:mention, none with a check/);
});

test("canaries: what a flow's actors send by a sensitive name is followed through its trace to where it must not be", async () => {
  // built at runtime: no secret-shaped literal in the sources
  const pw = ['Kanario', String(7 * 13), 'zz'].join('-'), mail = 'ana.canario@acme.test';
  const gql = JSON.stringify({ query: `mutation { login(email: "${mail}", password: "${pw}") { token } }` });
  const trace = {
    flow: 'entrar', run: '4', logs: [{ id: 'api:3', service: 'api', line: `login ok for ${mail}` }, { id: 'api:4', service: 'api', line: 'nothing here' }],
    participants: [{ id: 'browser', type: 'browser' }, { id: 'api', type: 'service', node: 'svc:api' }, { id: 'db', type: 'datastore', node: 'ds:db' }, { id: 'mailer', type: 'external', node: 'ext:mailer' }],
    exchanges: [
      { id: '1', kind: 'http', from: 'browser', to: 'api', label: 'POST /graphql', path: '/graphql', req: { text: gql }, res: { text: `{"data":{"login":{"token":"t","echo":"${pw}"}}}` } },
      { id: '2', kind: 'http', from: 'browser', to: 'api', label: 'POST /form', path: '/form', req: { text: `card_number=4000${'0'.repeat(12)}&name=x` } },
      { id: '3', kind: 'http', from: 'browser', to: 'api', label: 'GET /orders', path: '/orders', query: `email=${encodeURIComponent(mail)}` },
      { id: '4', kind: 'sql', from: 'api', to: 'db', label: 'INSERT users', req: { text: `insert into users (email, password) values ('${mail}', '${pw}')` } },
      { id: '5', kind: 'http', from: 'api', to: 'mailer', label: 'POST /send', path: '/send', req: { text: `{"to":"${mail}","body":"${'4000' + '0'.repeat(12)}"}` } },
      { id: '6', kind: 'http', from: 'browser', to: 'api', label: 'POST /short', path: '/short', req: { text: '{"pin":"123","email":"a@b"}' } },
    ],
  };
  assert.deepEqual(bodyFields(gql), [['email', mail], ['password', pw]]);
  assert.deepEqual(bodyFields('{"a":[{"emailCustomer":"x"}]}'), [['emailCustomer', 'x']]);
  assert.deepEqual(bodyFields('not a body'), []);
  const c = canaries([trace]);
  assert.deepEqual(c.followed.map((f) => `${f.field}:${f.class}`), ['email:personal', 'password:secret', 'card_number:financial'], 'a value too short to tell apart is not followed');
  assert.deepEqual(c.leaks.map((l) => `${l.where} ${l.subject} ${l.field} ${l.at}`).sort(), [
    'external ext:mailer card_number POST /send',
    'log svc:api email api:3',
    'response svc:api password POST /graphql',
    'sql ds:db password INSERT users',
    'url svc:api email GET /orders',
  ], 'a personal value only in a log or a URL; a secret also in a response, a query as typed or a call out; the email to the mailer is its job');

  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-canary-')), { app: 'tienda', title: 'Tienda' });
  const dir = join(ws.root, '.laru', 'runs', '4', 'flows', 'entrar');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'trace.json'), JSON.stringify(trace));
  writeFileSync(join(ws.root, '.laru', 'runs', 'index.jsonl'), JSON.stringify({ run: '4', flow: 'entrar', status: 'passed', at: '2026-12-01T10:00:00Z' }) + '\n');
  const k = { pieces: [], byId: new Map(), issues: [] } as never;
  const f = (await computeFindings(ws, null, k)).filter((x) => x.type === 'canary-leak');
  assert.deepEqual(f.map((x) => [x.subject, x.severity]).sort(), [['ds:db', 'error'], ['ext:mailer', 'error'], ['svc:api', 'error'], ['svc:api', 'warning'], ['svc:api', 'warning']]);
  assert.match(f.find((x) => x.subject === 'ds:db')!.message, /^the password \(secret\) that flow:entrar sends in POST \/graphql turns up in a query to ds:db \(INSERT users\), as it was typed/);
  assert.ok(!f.some((x) => x.message.includes(pw)), 'a finding never repeats the value');
  const ctx = securityContext(k, null, null, f, 'svc:api', await securityInputs(ws, k));
  assert.deepEqual(ctx.data.canaries.leaks.map((l) => l.where).sort(), ['log', 'response', 'url'], 'one service asks for its own');
  assert.match(securityText(securityContext(k, null, null, [], undefined, { canaries: canaries([]) })), /^## Summary[\s\S]*?\n\n## Attack surface/, 'the summary, then the surface');
  assert.match(securityText(ctx), /## Canaries: 3 sensitive fields the flows send \(email, password, card_number\), followed through 1 flows' traces; 3 turn up/);
  assert.match(securityText(securityContext(k, null, null, [], undefined, { canaries: { followed: c.followed, leaks: [] } })), /- none in a log, a URL/);
});

test('abuse cases: a flow of kind abuse is the attack played; the threats that name it, how it went, and the threats with none yet', async () => {
  const flow = (id: string, kind?: string) => ({ id, type: 'flow', ...(kind ? { kind } : {}), title: id.slice(5), status: 'active', summary: 's', dir: `docs/flows/${id.slice(5)}`, fields: {} });
  const arch = { id: 'arch:a', type: 'architecture', title: 'A', status: 'active', summary: 's', fields: { threats: [
    { element: 'svc:api', stride: 'tampering', threat: 'Cantidad negativa', status: 'open', evidence: 'flow:cantidad-negativa' },
    { element: 'svc:api', stride: 'spoofing', threat: 'Pedido de otro', mitigation: 'm', status: 'mitigated', evidence: '[[flow:pedido-ajeno]], dast-csp' },
    { element: 'svc:api', stride: 'repudiation', threat: 'Sin rastro', status: 'open' },
    { element: 'svc:api', stride: 'denial-of-service', threat: 'Asumido', status: 'accepted' },
  ] } };
  const k = { pieces: [arch, flow('flow:cantidad-negativa', 'abuse'), flow('flow:pedido-ajeno', 'abuse'), flow('flow:suelto', 'abuse'), flow('flow:comprar'), flow('flow:otro-viejo', 'journey')], byId: new Map(), issues: [] } as never;
  const flows = new Map([['flow:cantidad-negativa', 'failed'], ['flow:pedido-ajeno', 'passed']]);
  assert.deepEqual(abuseCases(k, flows).map((a) => [a.id, a.last, a.threats.map((t) => `${t.stride}:${t.status}`)]), [
    ['flow:cantidad-negativa', 'failed', ['tampering:open']], ['flow:pedido-ajeno', 'passed', ['spoofing:mitigated']], ['flow:suelto', undefined, []],
  ]);
  const c = securityContext(k, null, null, [], undefined, { proof: { flows, conventions: new Map() } });
  assert.deepEqual(c.abuse.uncovered.map((t) => t.threat), ['Sin rastro'], 'an accepted risk needs none; a threat with a flow as evidence has one');
  assert.match(securityText(c), /## Abuse cases \(flows of kind abuse[^)]*\): 3, 1 not refused, 1 no threat names\n- flow:cantidad-negativa: NOT refused in its last run: the attack may work; evidence of tampering on svc:api\n- flow:pedido-ajeno: the app refuses it; evidence of spoofing on svc:api\n- flow:suelto: not run yet; no threat's «Evidence» names it\n- 1 threats no abuse case attempts yet[^\n]*\n  - repudiation on svc:api \(open\): Sin rastro/);
  const many = securityContext({ pieces: [{ ...arch, fields: { threats: Array.from({ length: 12 }, (_, i) => ({ element: 'svc:api', stride: 'spoofing', threat: i ? 'x' : 'y'.repeat(150), status: 'open' })) } }] } as never, null, null, []);
  assert.match(securityText(many), /y{140}…[\s\S]*  - and 2 more/);

  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-abuse-')), { app: 'tienda', title: 'Tienda' });
  mkdirSync(join(ws.root, '.laru', 'runs'), { recursive: true });
  writeFileSync(join(ws.root, '.laru', 'runs', 'index.jsonl'), [{ run: '2', flow: 'suelto', status: 'failed', at: '2026-12-01T10:00:00Z' }].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const f = (await computeFindings(ws, null, k)).filter((x) => x.type === 'abuse-unlinked');
  assert.deepEqual(f.map((x) => [x.subject, x.severity]), [['flow:suelto', 'error']]);
  assert.match(f[0].message, /^flow:suelto is an abuse case that no threat's «Evidence» names, and its last run failed: the attack may work/);

  // a flow may leave its kind out (a journey); abuse is one of its kinds; anything else is not
  const kinds = (kind?: string) => validatePiece({ ...flow('flow:x', kind), fields: {} } as never, { exists: () => true, resolveAnchor: () => [] }).filter((i) => i.at === 'kind').map((i) => i.key);
  assert.deepEqual([kinds(), kinds('abuse'), kinds('journey'), kinds('ataque')], [[], [], [], ['bad-enum']]);
});
