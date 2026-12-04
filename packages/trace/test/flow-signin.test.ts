/** An abuse case signs its identity in by the API the way the app's own sign-in does, and carries the session after. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signIn, type SignInRecipe } from '../src/flow.ts';

/** An API that answers the sign-in with `answer`, keeping what it was sent. */
const fake = (answer: { status: number; text: string; cookies?: string[] }) => {
  const sent: Array<{ service: string; port?: number; path: string; o: { method: string; data: string; headers: Record<string, string> } }> = [];
  const api = (service: string, port?: number) => Promise.resolve({
    fetch: (path: string, o: { method: string; data: string; headers: Record<string, string> }) => {
      sent.push({ service, port, path, o });
      return Promise.resolve({ status: () => answer.status, text: () => Promise.resolve(answer.text), headersArray: () => (answer.cookies ?? []).map((value) => ({ name: 'Set-Cookie', value })) });
    },
  }) as never;
  return { api, sent };
};
const how: SignInRecipe = { service: 'backend', port: 8080, method: 'POST', path: '/graphql', body: '{"query":"mutation { login(email: \\"«user»\\", password: \\"«password»\\") { token } }"}', type: 'application/json', carry: { header: 'authorization', prefix: 'Bearer ' } };
const ana = { name: 'ana', email: 'ana@tienda.test', password: 'cl"ave' };

test('a token in the answer becomes the header the flows carry it in; the values go JSON-escaped', async () => {
  const jwt = `${[{ alg: 'HS256' }, { sub: 'ana' }].map((x) => Buffer.from(JSON.stringify(x)).toString('base64url')).join('.')}.sig`;
  const { api, sent } = fake({ status: 200, text: JSON.stringify({ data: { login: { token: jwt } } }) });
  assert.deepEqual(await signIn(api, how, ana), { authorization: `Bearer ${jwt}` });
  assert.equal(sent[0].service, 'backend');
  assert.equal(sent[0].port, 8080);
  assert.equal(sent[0].o.data, '{"query":"mutation { login(email: \\"ana@tienda.test\\", password: \\"cl\\"ave\\") { token } }"}');
  assert.deepEqual(sent[0].o.headers, { 'content-type': 'application/json' });
  const plain = fake({ status: 200, text: '{"accessToken":"abc123"}' });
  assert.deepEqual(await signIn(plain.api, { ...how, carry: { header: 'x-auth', prefix: '' } }, ana), { 'x-auth': 'abc123' });
});

test('a cookie session is carried as the cookie; a form escapes its values as a form; no session fails the step', async () => {
  const { api, sent } = fake({ status: 200, text: 'ok', cookies: ['SID=1; Path=/; HttpOnly', 'XSRF=2; Path=/'] });
  assert.deepEqual(await signIn(api, { ...how, body: 'user=«user»&pass=«password»', type: 'application/x-www-form-urlencoded', carry: 'cookie' }, ana), { cookie: 'SID=1; XSRF=2' });
  assert.equal(sent[0].o.data, 'user=ana%40tienda.test&pass=cl%22ave');
  await assert.rejects(signIn(fake({ status: 401, text: '{"errors":[{"message":"bad credentials"}]}' }).api, how, ana), /ana debe poder iniciar sesión \(respondió 401\)/);
  await assert.rejects(signIn(fake({ status: 200, text: '' }).api, { ...how, carry: 'cookie' }, ana), /respondió 200/);
});
