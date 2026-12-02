/** Warnings while editing: a file that handles authentication, cryptography or security configuration, by its path or what it holds. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, Graph, initWorkspace, knowledgeWrite, loadGraph, preEdit, refreshMap, securityNote, securityTouch } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

test('what of security a file handles: by its path and what it holds; a design token or a hashtag is not', () => {
  assert.deepEqual(securityTouch('api/src/main/java/acme/config/SecurityConfiguration.java', '@Bean SecurityFilterChain chain(HttpSecurity h) { h.cors(); }'), ['auth']);
  assert.deepEqual(securityTouch('src/jwt/JwtUtils.java', 'Jwts.builder().signWith(key)'), ['auth']);
  assert.deepEqual(securityTouch('src/util/Ids.java', 'MessageDigest.getInstance("SHA-256")'), ['crypto']);
  assert.deepEqual(securityTouch('src/web/WebConfig.java', 'registry.addMapping("/**").allowedOrigins("*")'), ['config']);
  assert.deepEqual(securityTouch('server/app.js', "app.use(helmet()); app.post('/login', passport.authenticate('local'))"), ['auth', 'config']);
  assert.deepEqual(securityTouch('src/styles/tokens.css', ':root { --hash: 1 }'), []);
  assert.deepEqual(securityTouch('src/orders/OrderService.java', 'class OrderService {}'), []);
});

test('the note names the service that owns the file, its threats and the decisions about security, and asks to keep them true', () => {
  const g = new Graph({ version: 1, app: 'a', builtAt: '', repos: [], nodes: [{ id: 'svc:api', type: 'service', name: 'api', repo: 'shop', attrs: { dir: 'api' } }, { id: 'svc:web', type: 'service', name: 'web', repo: 'shop', attrs: { dir: 'web' } }], facts: [] } as never);
  const k = { pieces: [
    { id: 'arq:a', type: 'architecture', fields: { threats: [{ element: 'svc:api', stride: 'spoofing', threat: 'forging a JWT with the key in the code', status: 'open' }, { element: 'svc:web', stride: 'tampering', threat: 'x' }] } },
    { id: 'dec:jwt-sin-estado', type: 'decision', status: 'accepted', title: 'Sesiones con JWT sin estado', fields: { decision: 'El token JWT lo firma el backend' } },
  ] } as never;
  const note = securityNote(k, g, { repo: 'shop', path: 'api/src/jwt/JwtUtils.java' }, ['auth', 'crypto']);
  assert.deepEqual(note.slice(0, 3), [
    '- security: this file handles authentication or authorization, cryptography in svc:api.',
    '  threats of the model on svc:api: spoofing (open): forging a JWT with the key in the code',
    '  decisions about security: dec:jwt-sin-estado «Sesiones con JWT sin estado»',
  ]);
  assert.match(note[3], /update in this task the threat it affects[\s\S]*security_context \(svc:api\)/);
  assert.deepEqual(securityNote(k, g, { repo: 'shop', path: 'api/x' }, []), []);
  assert.match(securityNote({ pieces: [] }, null, { repo: 'other', path: 'x' }, ['config'])[0], /handles security configuration \(CORS, CSRF, headers, TLS\)\.$/);
});

test('the edit hook says it before the agent edits a file that handles security, even one no piece is anchored to', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  await addRepo(ws, fx.billingUrl);
  await refreshMap(ws);
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }, loadGraph(ws)).ok);
  const file = join(ws.checkouts.billing, 'api/src/main/java/acme/SecurityConfig.java');
  writeFileSync(file, 'class SecurityConfig { SecurityFilterChain chain() { return null; } }\n');
  const pre = preEdit(ws, { session_id: 'sec', tool_name: 'Edit', tool_input: { file_path: file } }) as { hookSpecificOutput: { additionalContext: string } };
  assert.match(pre.hookSpecificOutput.additionalContext, /^Laru on billing:api\/src\/main\/java\/acme\/SecurityConfig\.java:\n- security: this file handles authentication or authorization/);
  const plain = join(ws.checkouts.billing, 'api/src/main/java/acme/Plain.java');
  writeFileSync(plain, 'class Plain {}\n');
  assert.equal(preEdit(ws, { session_id: 'sec', tool_name: 'Edit', tool_input: { file_path: plain } }), null, 'nothing anchored and nothing of security: silence');
});
