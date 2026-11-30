/** The contract page asks what changed in a contract piece since the workspace's last tag, said in both languages. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { initWorkspace, knowledgeWrite } from '@laru/core';
import { makeFixture } from '../../../packages/core/test/fixture.ts';
import { makeApi } from '../src/daemon.ts';

test('GET /api/contract-changes: a contract against its file at the last tag, breaking or not; none before a tag', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'A shop.', fields: { purpose: 'To sell.' } }, null).ok);
  const contract = (v2: boolean) => knowledgeWrite(ws, { type: 'contract', in: 'app:comercio', id: 'ctr:returns-api', title: 'Returns API', status: 'active', summary: 'What the portal calls to return an order.', fields: {
    purpose: 'The portal asks for a return.', auth: 'The customer token.',
    operations: [{ method: 'POST', path: '/returns', service: 'svc:billing-api', summary: 'Ask for a return', request: `Body \`{ orderId: UUID${v2 ? ', channel: string' : ''} }\``, response: '201 with `{ id }`' }],
  } }, null);
  assert.ok(contract(false).ok);
  const { api } = makeApi(ws.root);
  const ask = async () => (await api['GET /api/contract-changes']({} as never, new URL('http://x/?id=ctr:returns-api'), undefined)) as { since?: string; changes: Array<{ breaking: boolean; en: string; es: string }> };
  assert.deepEqual(await ask(), { changes: [] }, 'no tag: nothing to compare with');
  fx.sh(ws.root, 'add', '-A');
  fx.sh(ws.root, 'commit', '--quiet', '-m', 'docs: the returns API');
  fx.sh(ws.root, 'tag', 'v0.3.0');
  assert.ok(contract(true).ok);
  assert.deepEqual(await ask(), { since: 'v0.3.0', changes: [{ breaking: true, en: 'POST /returns: the request now requires `channel`', es: 'POST /returns: la petición ahora exige `channel`' }] });
});
