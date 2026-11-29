/** `laru spec`, `laru pr` and `laru dora`, against a fake gh first on PATH: the real one is never called. */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeFixture } from '../../../packages/core/test/fixture.ts';
import { knowledgeWrite, loadGraph, loadWorkspace, type WriteInput } from '@laru/core';
import { run } from '../src/cli.ts';
import { startDaemon } from '../src/daemon.ts';

const capture = () => {
  const out: string[] = [], err: string[] = [];
  return { io: { log: (s: string) => out.push(s), err: (s: string) => err.push(s) }, out, err };
};

test('a Spec\'s ticket and pull request from the CLI and the service, gh only for what it reads, and a change only with --yes; the DORA metrics', async (t) => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws'), bin = join(fx.tmp, 'bin'), said = join(fx.tmp, 'gh.log');
  fx.write(bin, { gh: `#!/bin/sh\necho "$@" >> "${said}"\ncase "$1 $2" in\n  "issue view") echo '{"state":"OPEN","title":"Partial returns","url":"https://github.com/acme/billing/issues/12"}' ;;\n  "pr create") echo 'https://github.com/acme/billing/pull/5' ;;\nesac\n` });
  chmodSync(join(bin, 'gh'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  t.after(() => { process.env.PATH = path; });
  const calls = () => (existsSync(said) ? readFileSync(said, 'utf8').trim().split('\n') : []);

  assert.equal(await run(['init', root, '--app', 'tienda'], capture().io), 0);
  assert.equal(await run(['repo', 'add', fx.billingUrl], capture().io, root), 0);
  assert.equal(await run(['map'], capture().io, root), 0);
  const ws = loadWorkspace(root), g = loadGraph(ws);
  const pieces: WriteInput[] = [
    { type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'A shop.', fields: { purpose: 'Sell.' } },
    { type: 'module', in: 'app:tienda', title: 'Returns', kind: 'feature', status: 'active', summary: 'Return an order.', anchors: ['billing:api/**'], fields: { purpose: 'A customer returns an order.' } },
    { type: 'specification', in: 'mod:returns', title: 'Partial returns', status: 'active', summary: 'Return some lines.', meta: { ticket: 'acme/billing#12' }, fields: { goal: 'Only what is returned is refunded.', changes: [{ piece: 'mod:returns', change: 'A return names its lines' }], acceptance: [{ criterion: 'One line of two refunds only that one', flow: 'flow:return-part' }] } },
  ];
  for (const piece of pieces) assert.ok(knowledgeWrite(ws, piece, g).ok);

  const ticket = capture();
  assert.equal(await run(['spec', 'ticket', 'sp:partial-returns'], ticket.io, root), 0);
  assert.deepEqual(ticket.out, ['acme/billing#12 → https://github.com/acme/billing/issues/12', 'OPEN: Partial returns']);
  assert.deepEqual(calls(), ['issue view 12 --repo acme/billing --json state,title,url']);

  const close = capture();
  assert.equal(await run(['spec', 'close', 'sp:partial-returns', '--yes'], close.io, root), 1);
  assert.match(close.err.join('\n'), /sp:partial-returns is not done yet: flow:return-part is not written/);
  assert.equal(calls().length, 1, 'a Spec not done closes nothing');
  assert.equal(await run(['spec', 'close', 'sp:nope'], capture().io, root), 2);

  const body = capture();
  assert.equal(await run(['pr', 'body', 'sp:partial-returns'], body.io, root), 0);
  assert.match(body.out.join('\n'), /Ticket: \[acme\/billing#12\]\(https:\/\/github\.com\/acme\/billing\/issues\/12\)\n\n## Goal\n\nOnly what is returned is refunded\.[\s\S]*## Acceptance criteria \(not started\)\n\n- \[ \] One line of two refunds only that one — `flow:return-part`: not run yet/);

  const asked = capture();
  assert.equal(await run(['pr', 'open', 'sp:partial-returns'], asked.io, root), 0);
  assert.match(asked.out.join('\n'), /would open a pull request in billing[\s\S]*Add --yes to open it\.$/);
  assert.equal(calls().length, 1, 'without --yes gh is not called');
  const opened = capture();
  assert.equal(await run(['pr', 'open', 'sp:partial-returns', '--yes'], opened.io, root), 0);
  assert.deepEqual(opened.out, ['opened https://github.com/acme/billing/pull/5']);
  assert.match(calls()[1], /^pr create --title Partial returns --body-file .+\.md$/);

  const d = capture();
  assert.equal(await run(['dora', '--days', '30'], d.io, root), 0);
  assert.match(d.out.join('\n'), /^DORA, the last 30 days[\s\S]*- Deployment frequency: 0 \(0 a week\)\n {2}- billing: 0 deployments: no tag in the window/);

  // the Spec page and the application's summary
  const server = await startDaemon(0);
  try {
    const api = `${new URL(server.url).origin}/api/w/tienda`;
    const json = async (path: string) => { const r = await fetch(`${api}${path}`); assert.equal(r.status, 200, path); return r.json() as Promise<Record<string, any>>; };
    assert.equal((await json('/spec-ticket?id=sp:partial-returns')).ticket.url, 'https://github.com/acme/billing/issues/12');
    assert.equal(calls().length, 2, 'the page reads the issue\'s state only when asked');
    assert.equal((await json('/spec-ticket?id=sp:partial-returns&state=1')).issue.state, 'OPEN');
    assert.match((await json('/pr-body?id=sp:partial-returns')).body, /^Return some lines\.\n\nTicket: /);
    assert.deepEqual([(await json('/dora?days=30')).days, (await fetch(`${api}/pr-body?id=mod:returns`)).status], [30, 404]);
  } finally { await server.close(); }
});
