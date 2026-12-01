/** How each piece of the system stands: coverage by folder, tests by report, libraries by audit, the threat model split by element. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { Finding as Detected } from '@laru/detect';
import { buildSystemMap } from '../src/build.ts';
import type { RepoExtraction } from '../src/extract.ts';
import { saveMap } from '../src/graph.ts';
import { Graph, initWorkspace, systemHealth, type Audit, type Finding } from '../src/index.ts';
import type { Workspace } from '../src/workspace.ts';

const write = (root: string, files: Record<string, string>) => {
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), t);
  }
};
const ep = (method: string, path: string, line: number, auth?: 'required' | 'none'): Detected => ({
  kind: 'endpoint',
  method,
  path,
  line,
  source: 'code',
  ...(auth ? { auth: { need: auth, via: '@PreAuthorize' } } : {}),
});
const TEST = 'api/src/test/java/acme/RefundControllerTest.java';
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
        ep('POST', '/refunds', 3, 'required'),
        ep('DELETE', '/refunds/{id}', 7),
        ep('GET', '/refunds', 9, 'none'),
        { kind: 'outbound', method: 'POST', path: '/v1/refunds', url: 'https://api.stripe.com', line: 4 },
      ],
      'login/pom.xml': [
        { kind: 'service-root', tech: 'spring', name: 'shop-login' },
        { kind: 'dependency', ecosystem: 'maven', name: 'org.springframework.boot:spring-boot-starter-security', line: 9 },
      ],
      'login/src/main/java/acme/LoginController.java': [ep('POST', '/login', 3)],
      'api/src/main/resources/application.properties': [
        { kind: 'config', key: 'spring.datasource.url', value: 'jdbc:postgresql://orders-db:5432/shop', line: 1 },
      ],
      [TEST]: [
        {
          kind: 'tests',
          count: 4,
          level: 'unit',
          cases: ['creates', 'rejects', 'later', 'unrun'].map((name, i) => ({ name, line: i + 2 })),
        },
      ],
    } as Record<string, Detected[]>).map(([p, findings]) => [p, { blob: p, findings }]),
  ),
};

const JACOCO = `<report name="api"><package name="acme">
<sourcefile name="RefundController.java"><counter type="LINE" missed="30" covered="10"/><counter type="BRANCH" missed="6" covered="2"/></sourcefile>
<sourcefile name="Refund.java"><counter type="LINE" missed="0" covered="20"/></sourcefile>
</package></report>`;
const JUNIT = `<testsuite name="acme.RefundControllerTest" tests="3">
<testcase name="creates" classname="acme.RefundControllerTest"/>
<testcase name="rejects" classname="acme.RefundControllerTest"><failure message="no"/></testcase>
<testcase name="later" classname="acme.RefundControllerTest"><skipped/></testcase>
</testsuite>`;

function shop() {
  const base = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-health-')), {
    app: 'tienda',
    title: 'Tienda',
    docsLanguage: 'es',
  });
  const checkout = mkdtempSync(join(tmpdir(), 'laru-health-shop-'));
  write(checkout, {
    'api/pom.xml': '<project><artifactId>shop-api</artifactId></project>',
    'api/target/site/jacoco/jacoco.xml': JACOCO,
    [TEST]: 'class RefundControllerTest {}',
    'api/target/surefire-reports/TEST-acme.RefundControllerTest.xml': JUNIT,
  });
  const ws = {
    ...base,
    repos: [{ name: 'shop', source: 'git', url: 'https://x.test/shop.git', branch: 'main', role: 'service' }],
    checkouts: { shop: checkout },
  } as unknown as Workspace;
  const map = buildSystemMap(ws, [extraction]);
  saveMap(ws, map);
  write(ws.root, { '.laru/extract/shop.json': JSON.stringify(extraction) });
  return { ws, g: new Graph(map) };
}

const vuln = (severity: string, fixed?: string) => ({
  id: `GHSA-${severity}`,
  summary: 's',
  severity,
  ...(fixed ? { fixed } : {}),
});
const AUDIT: Audit = {
  at: '2026-11-01T10:00:00.000Z',
  db: {},
  services: {
    'svc:shop-api': {
      checked: 40,
      unresolved: ['dep:maven:acme:x'],
      packages: [
        {
          ecosystem: 'Maven',
          name: 'jackson',
          version: '2.0',
          direct: false,
          vulns: [vuln('MEDIUM'), vuln('HIGH', '2.1')],
        },
        { ecosystem: 'Maven', name: 'spring-web', version: '6.0', direct: true, vulns: [vuln('CRITICAL', '6.1')] },
        { ecosystem: 'Maven', name: 'snakeyaml', version: '1.0', direct: false, vulns: [vuln('CRITICAL')] },
        { ecosystem: 'Maven', name: 'log', version: '1.0', direct: true, vulns: [vuln('LOW')] },
      ],
    },
  },
};

const pieces = (stripe: string) =>
  ({
    pieces: [
      {
        id: 'arch:a',
        type: 'architecture',
        title: 'Arquitectura',
        fields: {
          threats: [
            { element: 'svc:shop-api', stride: 'spoofing', threat: 'Llamar sin token', status: 'open' },
            {
              element: 'svc:shop-api',
              stride: 'tampering',
              threat: 'Cambiar el total',
              mitigation: 'Se calcula en el servidor',
              status: 'mitigated',
            },
            {
              element: `svc:shop-api → ${stripe}`,
              stride: 'information-disclosure',
              threat: 'La tarjeta sale',
              mitigation: 'TLS',
            },
            { element: 'ds:shop-api', stride: 'denial-of-service', threat: 'Escrito con el tipo de antes' },
            { element: 'svc:nadie', stride: 'repudiation', threat: 'Sin elemento' },
            { element: 'ep:shop-api:POST /refunds', stride: 'tampering', threat: 'En un endpoint, no en una pieza' },
          ],
        },
      },
      {
        id: 'ctr:refunds',
        type: 'contract',
        title: 'Devoluciones',
        fields: {
          operations: [
            { service: 'svc:shop-api', method: 'POST', path: '/refunds', auth: 'required' },
            { service: 'svc:shop-api', method: 'DELETE', path: '/refunds/{id}', auth: 'roles: admin' },
            { service: 'svc:shop-api', method: 'GET', path: '/refunds', auth: 'none' },
          ],
        },
      },
    ],
  }) as never;

const finding = (type: string, severity: Finding['severity'], subject = 'svc:shop-api', accepted?: boolean): Finding =>
  ({
    key: `${type} ${subject}`,
    type,
    subject,
    severity,
    message: 'm',
    ...(accepted ? { accepted: { reason: 'r' } } : {}),
  }) as Finding;

test("a service: its folder's coverage, its tests by their report, its libraries by their gravest advisory, its auth in code and contract", () => {
  const { ws, g } = shop();
  write(ws.root, { '.laru/vulnerabilities.json': JSON.stringify(AUDIT) });
  const h = systemHealth(ws, pieces('ext:api.stripe.com'), g, []);
  const api = h.nodes['svc:shop-api'];
  assert.ok(api, JSON.stringify(Object.keys(h.nodes)));
  assert.deepEqual(
    [api.coverage?.lines, api.coverage?.branches, api.coverage?.tool],
    [{ covered: 30, total: 60 }, { covered: 2, total: 8 }, 'jacoco'],
  );
  assert.equal(api.coverage?.worst[0].file, 'acme/RefundController.java', 'the least covered file first');
  assert.deepEqual(
    [api.coverage?.path, api.coverage?.inherited],
    ['api/target/site/jacoco/jacoco.xml', undefined],
    'its own report, built in its folder: never inherited',
  );
  assert.deepEqual(api.tests, { passed: 1, failed: 1, skipped: 1, none: 1 }, 'a case no report names has no result');
  assert.deepEqual(
    api.libs?.worst,
    { HIGH: 1, CRITICAL: 2, LOW: 1 },
    'each package counted once, by its gravest advisory',
  );
  assert.deepEqual([api.libs?.checked, api.libs?.vulnerable, api.libs?.unresolved, api.libs?.fixable], [40, 4, 1, 2]);
  assert.deepEqual(
    api.libs?.gravest.map((p) => `${p.name} ${p.severity}${p.direct ? ' direct' : ''}${p.fixed ? ` ${p.fixed}` : ''}`),
    ['spring-web CRITICAL direct 6.1', 'snakeyaml CRITICAL', 'jackson HIGH 2.1'],
    'the gravest first, a direct one before a transitive one',
  );
  assert.deepEqual(
    api.auth,
    { endpoints: 3, code: 1, open: 1, contract: 2 },
    "«none» in the code asks nothing, and says the route is public; a contract's roles do",
  );
  assert.deepEqual(
    h.nodes['svc:shop-login']?.auth,
    { endpoints: 1, open: 0, contract: 0 },
    'with Spring Security and no rule read, its code is unmeasured: never «0 ask auth»',
  );
  assert.deepEqual(h.audit, { at: AUDIT.at });
});

test('the threat model: rows by element, a flow between two on its pair, a piece by the kind it had, and what matches nothing counted', () => {
  const { ws, g } = shop();
  const stripe = g.ofType('external')[0]?.id;
  assert.ok(stripe, 'the outbound call is an external of the map');
  const h = systemHealth(ws, pieces(stripe), g, []);
  assert.deepEqual(
    h.nodes['svc:shop-api'].threats.map((t) => `${t.stride} ${t.status}${t.mitigation ? ' +' : ''}`),
    ['spoofing open', 'tampering mitigated +', 'denial-of-service open'],
    "a row on «ds:shop-api» is the service's: the map reads it as svc:",
  );
  assert.deepEqual(
    h.pairs[`svc:shop-api -> ${stripe}`]?.threats.map((t) => `${t.stride} ${t.status}`),
    ['information-disclosure open'],
    'no status is open',
  );
  assert.equal(h.stray, 2, 'a row on an element of no map piece, and one on an endpoint: both counted, neither shown');
  assert.equal(h.architecture, 'arch:a');
  assert.deepEqual(
    h.nodes['svc:shop-api'].suggested.map((s) => `${s.stride} ${s.key}`),
    [],
    'a spoofing row covers the no-auth suggestion',
  );
  const bare = systemHealth(ws, { pieces: [] }, g, []);
  assert.deepEqual(
    bare.nodes['svc:shop-api'].suggested.map((s) => s.key),
    ['threat-no-auth'],
    'with no model, what the map suggests',
  );
  assert.deepEqual(
    bare.pairs[`svc:shop-api -> ${stripe}`]?.suggested.map((s) => s.key),
    ['threat-external'],
  );
  assert.equal(bare.architecture, null);
});

test('the passive DAST is counted by severity on its subject, never what was accepted; no audit, no libraries', () => {
  const { ws, g } = shop();
  const h = systemHealth(ws, { pieces: [] }, g, [
    finding('dast-csp', 'warning'),
    finding('dast-frame', 'warning'),
    finding('dast-version', 'info'),
    finding('dast-hsts', 'error', 'svc:shop-api', true),
    finding('untested-endpoint', 'warning'),
    finding('dast-csp', 'warning', 'svc:other'),
  ]);
  assert.deepEqual(h.nodes['svc:shop-api'].dast, { error: 0, warning: 2, info: 1 });
  assert.equal(h.nodes['svc:shop-api'].libs, undefined);
  assert.equal(h.audit, null);
  const store = g.ofType('datastore')[0];
  assert.equal(h.nodes[store.id], undefined, 'a store with nothing to say is left out');
});

test('a secret written in the code is on the service whose folder holds its file, by file and line; one accepted is not', () => {
  const { ws, g } = shop();
  const secret = (file: string, line: number, accepted?: boolean): Finding => ({
    ...finding('secret-in-code', 'error', `shop:${file}`, accepted),
    key: `secret-in-code:shop:${file}:${line}`,
    message: `shop:${file}:${line} holds a secret (code-secret): move it to the vault or the environment`,
  });
  const h = systemHealth(ws, { pieces: [] }, g, [
    secret('api/src/main/java/acme/JwtUtils.java', 24),
    secret('api/src/main/java/acme/Old.java', 3, true),
    secret('login/src/main/java/acme/Keys.java', 7),
    secret('docs/notes.md', 1),
  ]);
  assert.deepEqual(h.nodes['svc:shop-api'].codeSecrets, ['JwtUtils.java:24']);
  assert.deepEqual(h.nodes['svc:shop-login'].codeSecrets, ['Keys.java:7']);
  assert.ok(
    Object.values(h.nodes).every((n) => !n.codeSecrets?.some((x) => x.startsWith('notes.md'))),
    "a file in no service's folder is no service's",
  );
});
