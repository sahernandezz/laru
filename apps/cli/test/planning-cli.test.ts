/** `laru spec`, `laru pr` and `laru dora`, against a fake gh and jira first on PATH: the real ones are never called. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeFixture } from '@laru/core/test/fixture';
import { knowledgeWrite, loadGraph, loadKnowledge, loadWorkspace, type WriteInput } from '@laru/core';
import { run } from '../src/cli.ts';
import { startDaemon } from '../src/daemon.ts';

const capture = () => {
  const out: string[] = [], err: string[] = [];
  return { io: { log: (s: string) => out.push(s), err: (s: string) => err.push(s) }, out, err };
};

test('a Spec\'s ticket and pull request from the CLI and the service, gh or jira only for what they read, a change only with --yes, and the Spec of a PR or a branch; the DORA metrics', async (t) => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws'), bin = join(fx.tmp, 'bin'), said = join(fx.tmp, 'gh.log');
  fx.write(bin, {
    gh: `#!/bin/sh\necho "$@" >> "${said}"\ncase "$1 $2" in\n  "issue view") echo '{"state":"OPEN","title":"Partial returns","url":"https://github.com/acme/billing/issues/12"}' ;;\n  "pr create") echo 'https://github.com/acme/billing/pull/5' ;;\n  "pr view") echo '{"state":"OPEN","reviewDecision":"CHANGES_REQUESTED","mergedAt":null,"url":"https://github.com/acme/billing/pull/5","title":"Partial returns"}' ;;\nesac\n`,
    jira: `#!/bin/sh\necho "jira $@" >> "${said}"\necho '{"key":"SHOP-9","self":"https://acme.atlassian.net/rest/api/2/issue/1","fields":{"summary":"Full returns","status":{"name":"In Progress","statusCategory":{"key":"indeterminate"}}}}'\n`,
  });
  chmodSync(join(bin, 'gh'), 0o755);
  chmodSync(join(bin, 'jira'), 0o755);
  const path = process.env.PATH, conf = process.env.JIRA_CONFIG_FILE;
  process.env.PATH = `${bin}:${path}`;
  process.env.JIRA_CONFIG_FILE = join(fx.tmp, 'jira.yml');
  t.after(() => { process.env.PATH = path; if (conf === undefined) delete process.env.JIRA_CONFIG_FILE; else process.env.JIRA_CONFIG_FILE = conf; });
  const calls = () => (existsSync(said) ? readFileSync(said, 'utf8').trim().split('\n') : []);

  assert.equal(await run(['init', root, '--app', 'tienda'], capture().io), 0);
  assert.equal(await run(['repo', 'add', fx.billingUrl], capture().io, root), 0);
  assert.equal(await run(['map'], capture().io, root), 0);
  const ws = loadWorkspace(root), g = loadGraph(ws);
  const pieces: WriteInput[] = [
    { type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'A shop.', fields: { purpose: 'Sell.' } },
    { type: 'module', in: 'app:tienda', title: 'Returns', kind: 'feature', status: 'active', summary: 'Return an order.', anchors: ['billing:api/**'], fields: { purpose: 'A customer returns an order.' } },
    { type: 'specification', in: 'mod:returns', title: 'Partial returns', status: 'active', summary: 'Return some lines.', meta: { ticket: 'acme/billing#12' }, fields: { goal: 'Only what is returned is refunded.', changes: [{ piece: 'mod:returns', change: 'A return names its lines' }], acceptance: [{ criterion: 'One line of two refunds only that one', flow: 'flow:return-part' }] } },
    { type: 'specification', in: 'mod:returns', title: 'Full returns', status: 'draft', summary: 'Return all of it.', meta: { ticket: 'SHOP-9' }, fields: { goal: 'All of it.', changes: [{ piece: 'mod:returns', change: 'A return takes the whole order' }], acceptance: [{ criterion: 'The whole order is refunded', flow: 'flow:return-part' }] } },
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
  assert.match(body.out.join('\n'), /Ticket: \[acme\/billing#12\]\(https:\/\/github\.com\/acme\/billing\/issues\/12\)\n\nSpec: sp:partial-returns\n\n## Goal\n\nOnly what is returned is refunded\.[\s\S]*## Acceptance criteria \(not started\)\n\n- \[ \] One line of two refunds only that one — `flow:return-part`: not run yet/);

  const asked = capture();
  assert.equal(await run(['pr', 'open', 'sp:partial-returns'], asked.io, root), 0);
  assert.match(asked.out.join('\n'), /would open a pull request in billing[\s\S]*Add --yes to open it\.$/);
  assert.equal(calls().length, 1, 'without --yes gh is not called');
  const opened = capture();
  assert.equal(await run(['pr', 'open', 'sp:partial-returns', '--yes'], opened.io, root), 0);
  assert.deepEqual(opened.out, ['opened https://github.com/acme/billing/pull/5, kept in sp:partial-returns\'s meta pr']);
  assert.match(calls()[1], /^pr create --title Partial returns --body-file .+\.md$/);
  assert.equal(loadKnowledge(ws).byId.get('sp:partial-returns')?.meta?.pr, 'https://github.com/acme/billing/pull/5');
  const st = capture();
  assert.equal(await run(['pr', 'status', 'sp:partial-returns'], st.io, root), 0);
  assert.deepEqual(st.out, ['https://github.com/acme/billing/pull/5\nOPEN, CHANGES_REQUESTED: Partial returns']);
  assert.equal(calls()[2], 'pr view https://github.com/acme/billing/pull/5 --json state,reviewDecision,mergedAt,url,title');

  // a Jira key: only a link until the person's jira CLI is set up, then read with it
  const linked = capture();
  assert.equal(await run(['spec', 'ticket', 'sp:full-returns'], linked.io, root), 0);
  assert.deepEqual(linked.out, ['SHOP-9', 'SHOP-9 is read and moved with your jira CLI (https://github.com/ankitpokhrel/jira-cli), installed and set up with `jira init`: until then Laru only links it']);
  fx.write(fx.tmp, { 'jira.yml': 'server: https://acme.atlassian.net\n' });
  const read = capture();
  assert.equal(await run(['spec', 'ticket', 'sp:full-returns'], read.io, root), 0);
  assert.deepEqual(read.out, ['SHOP-9', 'In Progress: Full returns (https://acme.atlassian.net/browse/SHOP-9)']);
  assert.equal(calls()[3], 'jira issue view SHOP-9 --raw');

  // the Spec of a ticket, a PR or the branch the checkout is on, and the default of laru pr
  const forOf = async (argv: string[], at = root) => { const c = capture(); const code = await run(['spec', 'for', ...argv, '-C', root], c.io, at); return [code, ...c.out, ...c.err]; };
  assert.deepEqual(await forOf(['https://github.com/acme/billing/pull/5']), [0, 'sp:partial-returns  Partial returns']);
  assert.deepEqual(await forOf(['feature/SHOP-9-all']), [0, 'sp:full-returns  Full returns']);
  assert.deepEqual((await forOf(['nothing']))[0], 1);
  const checkout = ws.checkouts.billing;
  assert.deepEqual((await forOf([], checkout)).slice(0, 2), [1, 'no Spec for the branch main of billing: a Spec names its ticket in its meta ticket and its pull request in its meta pr; a branch names its ticket\'s key, its issue\'s number or the Spec\'s slug']);
  execFileSync('git', ['checkout', '-q', '-b', '12-rounding'], { cwd: checkout });
  assert.equal((await forOf([], checkout))[0], 1, 'issue 12 of acme/billing, not of a project whose remote is not it');
  writeFileSync(join(root, 'laru.yaml'), readFileSync(join(root, 'laru.yaml'), 'utf8').replace(fx.billingUrl, 'git@github.com:acme/billing.git'));
  assert.deepEqual(await forOf([], checkout), [0, 'sp:partial-returns  Partial returns']);
  const byBranch = capture();
  assert.equal(await run(['pr', 'body', '-C', root], byBranch.io, checkout), 0);
  assert.match(byBranch.out.join('\n'), /^Return some lines\.\n[\s\S]*\nSpec: sp:partial-returns\n/, 'laru pr with no Spec: the one of the branch');

  const d = capture();
  assert.equal(await run(['dora', '--days', '30'], d.io, root), 0);
  assert.match(d.out.join('\n'), /^DORA, the last 30 days[\s\S]*- Deployment frequency: 0 \(0 a week\)\n {2}- billing: 0 deployments: no tag in the window/);

  // the Spec page and the application's summary
  const server = await startDaemon(0);
  try {
    const api = `${new URL(server.url).origin}/api/w/tienda`;
    const json = async (path: string) => { const r = await fetch(`${api}${path}`); assert.equal(r.status, 200, path); return r.json() as Promise<Record<string, any>>; };
    const info = await json('/spec-ticket?id=sp:partial-returns');
    assert.deepEqual([info.ticket.url, info.reads, info.pr], ['https://github.com/acme/billing/issues/12', 'gh', { url: 'https://github.com/acme/billing/pull/5', cli: 'gh' }]);
    assert.equal(calls().length, 4, 'the page reads the issue\'s state only when asked');
    assert.equal((await json('/spec-ticket?id=sp:partial-returns&state=1')).issue.state, 'OPEN');
    assert.deepEqual([(await json('/spec-pr?id=sp:partial-returns')).review, calls().length], ['CHANGES_REQUESTED', 6]);
    rmSync(join(fx.tmp, 'jira.yml'));
    assert.deepEqual([(await json('/spec-ticket?id=sp:full-returns')).linkOnly, (await json('/spec-ticket?id=sp:full-returns')).pr], ['jira-cli', null]);
    assert.match((await json('/pr-body?id=sp:partial-returns')).body, /^Return some lines\.\n\nTicket: /);
    assert.deepEqual([(await json('/dora?days=30')).days, (await fetch(`${api}/pr-body?id=mod:returns`)).status], [30, 404]);
  } finally { await server.close(); }
});
