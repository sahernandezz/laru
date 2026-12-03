/**
 * Secrets written in the code, in any language: each provider's key by its shape, a private key, credentials in a URL,
 * a password written in a configuration file. The value is never kept nor said. The values here are put together when
 * the test runs, so no line of this file has the shape of a secret (CONSTRAINTS.md, E3).
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, computeFindings, initWorkspace, loadGraph, loadKnowledge, refreshMap, scanSecrets, secretsIn, syncRepos } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

const k = (...parts: string[]) => parts.join('');
const AWS = k('AK', 'IA', 'Q7', 'LMNOPQRSTUVWXY');
const GH = k('gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8');
const PEM = k('-----BEGIN ', 'RSA PRIVATE', ' KEY-----');
const PASS = k('Zq9', '!vL2', '#pX7w');
// a synthetic 40-hex key, built here: never a real one
const HEX = Array.from({ length: 40 }, (_, i) => '0123456789ABCDEF'[(i * 7 + 3) % 16]).join('');

test('each kind of secret is found by its shape, in any language, and its value is never said', () => {
  const found = (path: string, text: string) => secretsIn(path, text).map((h) => `${h.rule}@${h.line}`);
  assert.deepEqual(found('svc/main.go', `package main\nconst key = "${AWS}"\n`), ['aws-access-key@2']);
  assert.deepEqual(found('app/settings.py', `TOKEN = "${GH}"\n`), ['github-token@1']);
  assert.deepEqual(found('deploy/id_rsa', `${PEM}\nMIIE...\n`), ['private-key@1']);
  assert.deepEqual(found('src/Db.cs', `var url = "postgres://shop:${PASS}@db.acme.io/shop";`), ['url-credentials@1']);
  assert.deepEqual(found('src/Db.cs', `var url = "postgres://shop:${PASS}@localhost/shop";`), [], 'a local env\'s own database is not a leak');
  assert.deepEqual(found('config/application.yml', `spring:\n  datasource:\n    password: ${PASS}\n`), ['config-secret@3']);
  assert.deepEqual(found('config/application.yml', 'password: ${DB_PASSWORD}\nsecret: changeme\napi_key: <your-key>\ntoken: true\n'), [], 'a reference to where it lives or a placeholder is not a secret');
  assert.deepEqual(found('src/Pay.java', `String password = "${PASS}";`), [], 'outside a configuration file only a provider\'s shape counts: names alone are too noisy');
  assert.deepEqual(found('api/src/main/java/acme/JwtUtils.java', `  private static final String SECRET_KEY = "${HEX}";`), ['code-secret@1'], 'a long key a name says is a secret is one, in code too');
  assert.deepEqual(found('web/src/api.ts', `const apiToken: string = '${HEX.toLowerCase()}';`), ['code-secret@1']);
  assert.deepEqual(found('api/src/test/java/acme/JwtUtilsTest.java', `String SECRET_KEY = "${HEX}";`), [], 'a test\'s own key is a fixture');
  assert.deepEqual(found('web/src/routes.ts', `const PASSWORD_RESET = "/api/v1/auth/recover-password/step2";\nconst TOKEN_KEY = "laru_session_token_storage_key_v2";`), [], 'a path or a name is not a key');
  const hit = secretsIn('svc/.env', `API_KEY=${PASS}\n`)[0];
  assert.ok(!JSON.stringify(hit).includes(PASS) && /^[0-9a-f]{10}$/.test(hit.fingerprint), 'the value is not kept: its fingerprint is');
});

test('every project is scanned at its reference branch, once per blob, and a secret is a finding that can be accepted', async () => {
  const fx = makeFixture();
  const seed = join(fx.tmp, 'seed', 'billing');
  fx.write(seed, { 'api/src/main/resources/application.properties': `quarkus.datasource.password=${PASS}\n`, 'api/src/test/resources/fixture.json': `{"token": "${GH}"}` });
  fx.sh(seed, 'add', '-A');
  fx.sh(seed, 'commit', '--quiet', '-m', 'oops');
  fx.sh(seed, 'push', '--quiet', fx.billingUrl.replace('file://', ''), 'main');
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  await addRepo(ws, fx.billingUrl);
  await syncRepos(ws);
  await refreshMap(ws);
  const hits = await scanSecrets(ws);
  assert.deepEqual(hits.map((h) => `${h.repo}:${h.file}:${h.line} ${h.rule}${h.test ? ' (test)' : ''}`).sort(), [
    'billing:api/src/main/resources/application.properties:1 config-secret',
    'billing:api/src/test/resources/fixture.json:1 github-token (test)',
  ]);
  const t0 = performance.now();
  await scanSecrets(ws);
  assert.ok(performance.now() - t0 < 500, 'a blob already read is not read again');
  const fs = (await computeFindings(ws, loadGraph(ws), loadKnowledge(ws))).filter((f) => f.type === 'secret-in-code');
  assert.deepEqual(fs.map((f) => [f.subject, f.severity]).sort(), [['billing:api/src/main/resources/application.properties', 'error'], ['billing:api/src/test/resources/fixture.json', 'warning']]);
  assert.ok(fs.every((f) => !f.message.includes(PASS) && !f.message.includes(GH)), 'a finding says the rule and where, never the value');
  assert.match(fs[0].key, /^secret-in-code:billing:api\/src\/.+:[a-z-]+:[0-9a-f]{10}$/, 'its key is its fingerprint, so accepting it survives a moved line');
});
