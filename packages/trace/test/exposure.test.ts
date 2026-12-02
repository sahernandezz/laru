/**
 * What the page did with the API's answers, without a browser: each answer read as fields, the screen and the page's
 * later requests judged against their values, and only the fields' places and marks kept; the reporter keeps that shape.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exposureWatch, gqlOp } from '../src/flow.ts';
import { exposureOf } from '../src/reporter.ts';

test('a GraphQL request names its operation by its kind and first field, as the contracts do', () => {
  assert.equal(gqlOp(JSON.stringify({ query: 'mutation Login($i: In!) { login(input: $i) { token } }' })), 'mutation login');
  assert.equal(gqlOp(JSON.stringify({ query: '{ me: getMyProfile { email } }' })), 'query getMyProfile');
  assert.equal(gqlOp(JSON.stringify([{ query: '# a comment\nquery { products { name } }' }])), 'query products');
  assert.equal(gqlOp('not json'), undefined);
  assert.equal(gqlOp(undefined), undefined);
});

test('each field of the answers: shown when the screen has one of its values, sent when the page sends one back; never its values', () => {
  const w = exposureWatch();
  const gql = JSON.stringify({ query: 'query { getMyOrders { id } }' });
  w.answer('POST', 'http://backend:8080/graphql', gql, { data: { getMyOrders: [
    { id: 'A-1001', customer: { email: 'ana@tienda.test', password: '$2a$10$hashhashhash', phone: '600 111 222' }, paid: true, note: null, qty: 2 },
    { id: 'A-1002', customer: { email: 'ana@tienda.test', password: '$2a$10$otherhash', phone: '600 111 222' }, paid: false, qty: 12345 },
  ] } });
  w.answer('POST', 'http://backend:8080/api/auth', '{}', { token: 'eyJ.token.sig', user: { name: 'Lucía' }, zip: '600' });
  w.answer('GET', 'not a url', undefined, { x: 'ignored' });
  w.look('Mis pedidos\nA-1001 · ANA@TIENDA.TEST\nA-1002 · 16000 €'); // a screen that writes it in capitals still shows it
  w.request('GET http://backend:8080/api/me\nauthorization: Bearer eyJ.token.sig');
  const by = Object.fromEntries(w.fields().map((f) => [`${f.op ?? `${f.method} ${f.path}`} ${f.field}`, `${f.n} ${f.shown ? 'shown' : '-'} ${f.sent ? 'sent' : '-'}`]));
  assert.deepEqual(by, {
    'query getMyOrders data.getMyOrders[].id': '2 shown -',
    'query getMyOrders data.getMyOrders[].customer.email': '2 shown -',
    'query getMyOrders data.getMyOrders[].customer.password': '2 - -',
    'query getMyOrders data.getMyOrders[].customer.phone': '2 - -',
    'query getMyOrders data.getMyOrders[].qty': '1 - -',
    'POST /api/auth token': '1 - sent',
    'POST /api/auth user.name': '1 - -',
    'POST /api/auth zip': '1 - -',
  }, 'booleans, nulls and values too short to tell are not judged; a value counts whole, not inside a longer number');
  assert.ok(!JSON.stringify(w.fields()).includes('hash'), 'no value leaves the runner');
  assert.equal(w.fields()[0].host, 'backend:8080');
});

test('the reporter keeps the exposure\'s shape and nothing else', () => {
  const body = (x: unknown) => Buffer.from(JSON.stringify(x));
  assert.deepEqual(exposureOf(body([{ method: 'POST', host: 'backend:8080', path: '/graphql', op: 'query x', field: 'data.x.email', n: 3, shown: false, sent: 'yes', value: 'ana@t' }, 'junk', { method: 'GET' }])),
    [{ method: 'POST', host: 'backend:8080', path: '/graphql', op: 'query x', field: 'data.x.email', n: 3, shown: false, sent: false }]);
  assert.deepEqual(exposureOf(body({ not: 'a list' })), []);
  assert.deepEqual(exposureOf(Buffer.from('{oops')), []);
  assert.deepEqual(exposureOf(undefined), []);
  assert.equal(exposureOf(body([{ field: 'a', n: -2 }]))[0].n, 1);
});

test('what the page sent after an answer arrived, before the runner read it, counts as sending it back', () => {
  const w = exposureWatch();
  const at = w.mark();
  w.request('GET http://api/orders\nauthorization: Bearer tok-123456');
  w.answer('POST', 'http://api/auth', undefined, { token: 'tok-123456', other: 'zzz-999' }, at);
  assert.deepEqual(w.fields().map((f) => `${f.field} ${f.sent}`), ['token true', 'other false']);
  // a long flow keeps its last requests: one sent after the answer still counts
  const v = exposureWatch(), early = v.mark();
  for (let i = 0; i < 250; i++) v.request(`GET /r${i}`);
  v.request('GET /late?t=tok-777');
  v.answer('GET', 'http://api/b', undefined, { t: 'tok-777' }, early);
  assert.equal(v.fields()[0].sent, true);
});
