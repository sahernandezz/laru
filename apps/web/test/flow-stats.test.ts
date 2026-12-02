/** What each piece did in a test, from its trace. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Exchange, Participant } from '@laru/trace/trace';
import { momentOf, pieceRuns } from '../src/lib/flowStats.ts';

const P: Participant[] = [
  { id: 'browser', name: 'Navegador', type: 'browser' }, { id: 'api', name: 'api', type: 'service', node: 'svc:api' },
  { id: 'pg', name: 'postgres', type: 'datastore', node: 'ds:pg' }, { id: 'mail', name: 'mail', type: 'external', node: 'ext:mail' },
];
const ex = (id: string, kind: Exchange['kind'], from: string, to: string, t0: number, more: Partial<Exchange> = {}): Exchange => ({ id, kind, from, to, t0, label: id, ok: true, origin: 'observed', ...more });
const runs = pieceRuns({ participants: P, exchanges: [
  ex('a', 'http', 'browser', 'api', 10, { t1: 30, path: '/orders?x=1', method: 'GET' }),
  ex('b', 'http', 'browser', 'api', 50, { t1: 250, path: '/orders', method: 'POST', ok: false, status: 500 }),
  ex('s', 'sse', 'browser', 'api', 5, { t1: 9000, path: '/stream' }),
  ex('c', 'sql', 'api', 'pg', 12, { t1: 13, label: 'SELECT shop.orders', table: 'shop.orders' }),
  ex('d', 'sql', 'api', 'pg', 55, { t1: 56, label: 'INSERT shop.orders', table: 'shop.orders' }),
  ex('m', 'tcp', 'api', 'mail', 60, { mock: 'mailpit' }),
  ex('self', 'http', 'api', 'api', 61),
] });

test('a piece says what reached it and what it sent, how long it took to answer, and what went wrong at either end', () => {
  const api = runs.get('svc:api')!;
  assert.deepEqual([api.got, api.sent, api.errors], [3, 3, 1]);
  assert.deepEqual([api.p50, api.p95], [200, 200], 'a stream that stays open is not how long it took to answer');
  assert.deepEqual(api.top, [['/orders', 2]], 'its endpoints, the query aside, not the stream');
  assert.deepEqual([runs.get('actor:browser')!.sent, runs.get('actor:browser')!.errors], [3, 1]);
});

test('a store says what it read and wrote and its tables; an external, that a mock answered for it', () => {
  const pg = runs.get('ds:pg')!;
  assert.deepEqual([pg.reads, pg.writes, pg.top], [1, 1, [['orders', 2]]]);
  assert.deepEqual(pg.marks.map((m) => m.t), [12, 55], 'when it was busy, in order');
  assert.equal(runs.get('ext:mail')!.mock, 'mailpit');
});

test('the flow is at what crosses now or just did, then at its last message while nothing else crosses, and then it rests', () => {
  const beats = [ex('a', 'http', 'browser', 'api', 100, { t1: 400 }), ex('b', 'sql', 'api', 'pg', 200, { t1: 210 }), ex('s', 'sse', 'browser', 'api', 250, { t1: 99_000 }), ex('c', 'http', 'browser', 'api', 9000, { t1: 9050 })];
  assert.equal(momentOf(beats, 50), undefined, 'nothing happened yet');
  assert.deepEqual(momentOf(beats, 205), { ids: ['a', 'b'], main: 'b' });
  assert.deepEqual(momentOf(beats, 1500), { ids: ['a'], main: 'a' }, 'the one that ended last stays a little longer');
  assert.deepEqual(momentOf(beats, 3000), { ids: ['s'], main: 's' }, 'the last that started, while nothing else crosses');
  assert.equal(momentOf(beats, 6000), undefined, 'it rests: a stream left open is not something crossing');
  assert.deepEqual(momentOf(beats, 9010), { ids: ['c'], main: 'c' });
});
