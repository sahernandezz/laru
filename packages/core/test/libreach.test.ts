/** The reach of the vulnerable libraries, without a project: an import as written against a library, and each library's reach. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Graph, importsLibrary, libraryReach, reachLines, type Audit } from '../src/index.ts';

test('an import as written names a library by its ecosystem\'s rules', () => {
  const m = (eco: Parameters<typeof importsLibrary>[0], name: string, spec: string) => importsLibrary(eco, name, spec);
  assert.deepEqual([m('npm', 'lodash', 'lodash'), m('npm', 'lodash', 'lodash/fp'), m('npm', '@scope/pkg', '@scope/pkg/x'), m('npm', 'lodash', 'lodash-es'), m('npm', 'lodash', './lodash')], [true, true, true, false, false]);
  assert.deepEqual([m('Maven', 'io.jsonwebtoken:jjwt-api', 'io.jsonwebtoken.Jwts'), m('Maven', 'com.fasterxml.jackson.core:jackson-databind', 'com.fasterxml.jackson.databind.ObjectMapper'), m('Maven', 'org.apache.tomcat.embed:tomcat-embed-core', 'org.apache.catalina.Context'), m('Maven', 'org.postgresql:postgresql', 'org.postgresqlx.Y')], [true, true, false, false]);
  // a group shared by many artifacts (org.springframework) names each by its own words, not by the group
  const spring = (artifact: string, spec: string) => m('Maven', artifact, spec);
  assert.deepEqual([
    spring('org.springframework:spring-core', 'org.springframework.core.io.Resource'), spring('org.springframework:spring-core', 'org.springframework.web.bind.annotation.GetMapping'),
    spring('org.springframework.security:spring-security-web', 'org.springframework.security.web.SecurityFilterChain'), spring('org.springframework.security:spring-security-web', 'org.springframework.security.core.Authentication'),
    spring('org.springframework.boot:spring-boot-devtools', 'org.springframework.boot.SpringApplication'), spring('org.springframework.boot:spring-boot', 'org.springframework.boot.SpringApplication'),
    spring('org.springframework.data:spring-data-commons', 'org.springframework.data.domain.Pageable'), spring('org.springframework.boot:spring-boot-starter-web', 'org.springframework.boot.SpringApplication'),
    spring('org.thymeleaf:thymeleaf-spring6', 'org.thymeleaf.spring6.SpringTemplateEngine'), spring('org.yaml:snakeyaml', 'org.yaml.snakeyaml.Yaml'),
  ], [true, false, true, false, false, true, true, false, true, true]);
  assert.deepEqual([m('PyPI', 'PyYAML', 'yaml'), m('PyPI', 'python-jose', 'python_jose.jwt'), m('PyPI', 'requests', 'requests.adapters')], [false, true, true]);
  assert.deepEqual([m('Go', 'golang.org/x/net', 'golang.org/x/net/http2'), m('Go', 'golang.org/x/net', 'golang.org/x/network')], [true, false]);
  assert.deepEqual([m('crates.io', 'serde', 'serde::Deserialize'), m('RubyGems', 'rack', 'rack/utils')], [true, true]);
});

test('each vulnerable library by reach: imported and run first, then imported, loaded by a framework, idle', () => {
  const g = new Graph({ version: 1, app: 'a', builtAt: '', repos: [], nodes: [
    { id: 'svc:api', type: 'service', name: 'api', repo: 'shop', attrs: { dir: 'api' } },
    { id: 'svc:batch', type: 'service', name: 'batch', repo: 'shop', attrs: { dir: '.' } },
  ], facts: [] });
  const pkg = (name: string, severity: string, direct = true, fixed?: string) => ({ ecosystem: 'Maven' as const, name, version: '1.0', direct, ...(direct ? {} : { via: ['org.springframework.boot:spring-boot-starter-web'] }), vulns: [{ id: `GHSA-${name}`, summary: '', severity, ...(fixed ? { fixed } : {}) }, { id: 'GHSA-x', summary: '', severity: 'LOW' }] });
  const audit: Audit = { at: '', db: {}, services: {
    'svc:api': { checked: 5, unresolved: [], packages: [pkg('org.mockito:mockito-core', 'LOW'), pkg('io.jsonwebtoken:jjwt-api', 'HIGH', true, '1.2'), pkg('org.apache.tomcat.embed:tomcat-embed-core', 'CRITICAL', false), { ecosystem: 'Maven', name: 'org.ok:fine', version: '1', direct: true, vulns: [] }] },
    'svc:batch': { checked: 2, unresolved: [], packages: [pkg('org.yaml:snakeyaml', 'MEDIUM'), pkg('org.quartz-scheduler:quartz', 'HIGH'), { ...pkg('org.eslint:eslint', 'HIGH', false), dev: true }, pkg('org.flywaydb:flyway-core', 'MEDIUM')] },
  } };
  const imports = new Map<string, Array<[string, number]>>([
    ['shop:api/src/Auth.java', [['io.jsonwebtoken.Jwts', 3], ['io.jsonwebtoken.Claims', 4]]],
    ['shop:api/src/Token.java', [['io.jsonwebtoken.Jwts', 7]]],
    ['shop:batch/Job.java', [['org.yaml.snakeyaml.Yaml', 2]]],
    ['shop:api/src/test/java/AuthTest.java', [['org.mockito.Mockito', 1]]],
    ['shop:flyway.config.js', [['org.flywaydb.core.Flyway', 1]]],
    ['other:api/src/X.java', [['org.quartz.Job', 1]]],
  ]);
  const traces = [{ flow: 'comprar', participants: [{ node: 'svc:api' }] }, { flow: 'entrar', participants: [{ node: 'svc:api' }] }, { flow: 'comprar', participants: [{ node: 'svc:api' }] }];
  const r = libraryReach(audit, g, imports, traces);
  assert.deepEqual(r.map((l) => `${l.reach} ${l.severity} ${l.name} ${l.importers} ${l.flows.join(',')}`), [
    'used HIGH io.jsonwebtoken:jjwt-api 2 comprar,entrar',
    'imported MEDIUM org.yaml:snakeyaml 1 ',
    'loaded CRITICAL org.apache.tomcat.embed:tomcat-embed-core 0 comprar,entrar',
    'tests HIGH org.eslint:eslint 0 ',
    'tests MEDIUM org.flywaydb:flyway-core 0 ',
    'tests LOW org.mockito:mockito-core 0 comprar,entrar',
    'idle HIGH org.quartz-scheduler:quartz 0 ',
  ]);
  assert.deepEqual([r[0].imports[0], r[0].fixed, r[0].vulns], [{ file: 'api/src/Auth.java', line: 3 }, '1.2', 2]);
  assert.deepEqual(libraryReach(null, g, imports, traces), []);
  const lines = reachLines(r, 3);
  assert.equal(lines[0], '## Vulnerable libraries by reach: 7; 1 used, 1 imported only, 1 loaded by a framework, 3 tests or tooling only, 1 with no sign of use');
  assert.match(lines[1], /^- used · HIGH io\.jsonwebtoken:jjwt-api 1\.0 \(svc:api\): imported by its code, and its service ran in the flows; 2 files, first api\/src\/Auth\.java:3; flows: comprar, entrar; fixed in 1\.2$/);
  assert.match(lines[3], /\(svc:api, via org\.springframework\.boot:spring-boot-starter-web\): not imported by its code/);
  assert.equal(lines.at(-1), '- and 4 more');
  assert.match(reachLines([])[0], /none/);
});
