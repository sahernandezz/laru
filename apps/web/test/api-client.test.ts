/** How the page talks to the service: shared GETs, answers kept by their tag, errors in the person's words, a run's reads. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SystemMap } from '@laru/core';

// the page of a workspace, as the browser gives it: its path, its hash and a document to listen to clicks on
const page = globalThis as Record<string, unknown>;
page.location = { pathname: '/w/shop/', hash: '' };
page.document = { addEventListener: () => {}, documentElement: {} };
type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
const calls: Call[] = [];
let answer: (c: Call) => { status: number; body?: unknown; etag?: string } = () => ({ status: 200, body: {} });
page.fetch = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
  const c = { url, method: init.method, headers: init.headers, body: init.body };
  calls.push(c);
  const a = answer(c);
  return { ok: a.status < 400, status: a.status, json: async () => (a.body === undefined ? Promise.reject(new Error('no body')) : a.body), headers: { get: (h: string) => (h === 'etag' ? (a.etag ?? null) : null) } };
};
const { api, ApiError, apiUrl, indexMap, recordedFlow, recordedRun, withRun, WS } = await import('../src/api.ts');

test('the workspace comes from the page\'s path and its API goes under it', () => {
  assert.equal(WS, 'shop');
  assert.equal(apiUrl('/api/runs'), '/api/w/shop/runs');
});

test('GETs asked at once share one request; asked again, the tag brings back the very same object on a 304', async () => {
  calls.length = 0;
  answer = (c) => (c.headers['if-none-match'] === '"v1"' ? { status: 304 } : { status: 200, body: { envs: ['local'] }, etag: '"v1"' });
  const [a, b] = await Promise.all([api('/api/envs'), api('/api/envs')]);
  assert.equal(calls.length, 1, 'one request for both');
  assert.equal(a, b);
  const again = await api('/api/envs');
  assert.deepEqual([calls.length, calls[1].headers['if-none-match'], calls[1].url], [2, '"v1"', '/api/w/shop/envs']);
  assert.equal(again, a, 'nothing downloaded nor parsed again');
});

test('a POST carries its body as JSON, is never shared nor kept, and an error says the service\'s reason in the person\'s words', async () => {
  calls.length = 0;
  answer = (c) => (c.method === 'POST' ? { status: 200, body: { ok: true } } : { status: 404, body: { error: 'no such workspace', workspace: 'old' } });
  const [x, y] = await Promise.all([api('/api/env/up', { method: 'POST', body: { env: 'local' } }), api('/api/env/up', { method: 'POST', body: { env: 'local' } })]);
  assert.deepEqual([x, y, calls.length], [{ ok: true }, { ok: true }, 2], 'each click its own request');
  assert.deepEqual([calls[0].headers['content-type'], calls[0].body], ['application/json', '{"env":"local"}']);
  const e = await api('/api/runs').catch((err: unknown) => err);
  assert.ok(e instanceof ApiError);
  assert.deepEqual([e.status, e.workspace], [404, 'old'], 'a workspace the service no longer knows is said so');
  answer = () => ({ status: 500 });
  const bare = (await api('/api/flows').catch((err: unknown) => err)) as InstanceType<typeof ApiError>;
  assert.deepEqual([bare.message, bare.status], ['500', 500], 'with no reason in the answer, its status');
});

test('on a run\'s recording, the data screens read the run, never the env', () => {
  (page.location as { hash: string }).hash = '#/data/local?run=21&flujo=pago';
  assert.deepEqual([recordedRun(), recordedFlow()], ['21', 'pago']);
  assert.equal(withRun('/api/db/tables?env=local'), '/api/db/tables?env=local&run=21');
  assert.equal(withRun('/api/mail'), '/api/mail?run=21');
  assert.equal(withRun('/api/envs'), '/api/envs', 'what is not a data screen\'s stays as asked');
  assert.equal(withRun('/api/mail?run=3'), '/api/mail?run=3', 'a run already named is kept');
  assert.equal(recordedRun('#/data/local?run=x1'), null, 'a run is a number');
  (page.location as { hash: string }).hash = '';
  assert.equal(withRun('/api/mail'), '/api/mail');
});

test('the map with its two indexes: what goes out of a piece and what comes in', () => {
  const g = indexMap({ nodes: [{ id: 'svc:a', type: 'service', name: 'a' }, { id: 'ds:b', type: 'datastore', name: 'b' }], facts: [{ s: 'svc:a', p: 'reads', o: 'ds:b' }, { s: 'svc:a', p: 'writes', o: 'ds:b' }] } as unknown as SystemMap);
  assert.equal(g.nodes.get('ds:b')?.name, 'b');
  assert.deepEqual(g.out('svc:a').map((f) => f.p), ['reads', 'writes']);
  assert.deepEqual([g.in('ds:b').length, g.in('svc:a').length, g.out('nope').length], [2, 0, 0]);
});
