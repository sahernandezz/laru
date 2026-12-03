/** «Mocks y fallos» lists only mocks and the systems outside that could be: never the application's own pieces, nor Laru's, each once. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Indexed, MocksData, TapRoute } from '../src/api.ts';
import { mockRoutes } from '../src/lib/mockRoutes.ts';

const route = (svc: string, net?: string, aliases: string[] = []) => ({ svc, aliases, ports: [80], upstream: `${svc}-real`, proto: 'http', ...(net ? { net } : {}) }) as TapRoute;
const d = {
  rules: { mocks: { 'smtp.gmail.com': 'mailbox' } },
  routes: [route('backend'), route('postgres'), route('postgres-replica', 'a'), route('postgres-replica', 'b'), route('laru-mailbox'), route('smtp.gmail.com', 'a'), route('smtp.gmail.com', 'b'), route('pay', undefined, ['api.pay.example'])],
  spec: { mocks: {}, faults: {} },
} as unknown as MocksData;
const g = { map: { nodes: [{ id: 'ext:pay', type: 'external', name: 'api.pay.example' }, { id: 'svc:backend', type: 'service', name: 'backend' }, { id: 'ext:laru', type: 'external', name: 'laru-mailbox' }] } } as unknown as Indexed;

test('the mocks, then the outside systems that go real; own services, stores and Laru never, each once', () => {
  const { mocked, could } = mockRoutes(d, g);
  assert.deepEqual(mocked.map((r) => r.svc), ['smtp.gmail.com']);
  assert.deepEqual(could.map((r) => r.svc), ['pay'], 'known as outside by an alias');
  assert.deepEqual(mockRoutes(d, null).could, [], 'without the map nothing is known to be outside');
});
