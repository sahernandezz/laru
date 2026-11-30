/** A Spec and the work around it: its ticket, the issue closed when it is done, its pull request's description. Never the real gh. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, closeIssue, context, githubOf, initWorkspace, issueState, knowledgeWrite, loadGraph, loadKnowledge, openPr, prBody, refreshMap, specPath, specRepo, specTicket, stateDir, ticketOf, type Gh } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

test('a ticket as a Spec writes it: a GitHub issue by URL, org/name#n or #n with the GitHub remote; Jira and Linear only linked', () => {
  assert.deepEqual(ticketOf('https://github.com/acme/shop/issues/12'), { ref: 'https://github.com/acme/shop/issues/12', kind: 'github', url: 'https://github.com/acme/shop/issues/12', repo: 'acme/shop', number: 12 });
  assert.deepEqual(ticketOf('acme/shop#7'), { ref: 'acme/shop#7', kind: 'github', url: 'https://github.com/acme/shop/issues/7', repo: 'acme/shop', number: 7 });
  assert.deepEqual(ticketOf('#3', 'acme/shop'), { ref: '#3', kind: 'github', url: 'https://github.com/acme/shop/issues/3', repo: 'acme/shop', number: 3 });
  assert.deepEqual(ticketOf('#3'), { ref: '#3', kind: 'key' }, 'with no GitHub remote, #3 says nothing more');
  assert.deepEqual(ticketOf('SHOP-123'), { ref: 'SHOP-123', kind: 'key' });
  assert.equal(ticketOf('https://acme.atlassian.net/browse/SHOP-123').kind, 'jira');
  assert.equal(ticketOf('https://linear.app/acme/issue/SHO-4/partial-returns').kind, 'linear');
  assert.equal(ticketOf('https://tracker.example/t/9').kind, 'link');
  assert.deepEqual(['git@github.com:Acme/Shop.git', 'https://github.com/acme/shop', 'https://gitlab.com/acme/shop.git', undefined].map(githubOf), ['acme/shop', 'acme/shop', undefined, undefined]);
});

test('#n is an issue of the Spec\'s own project: a project not on GitHub leaves it a key, even beside a GitHub one', () => {
  const ws = { repos: [{ name: 'billing', source: 'git', url: 'git@gitlab.com:acme/billing.git' }, { name: 'portal', source: 'git', url: 'git@github.com:acme/portal.git' }] } as never;
  const k = (anchor: string) => ({ byId: new Map([['mod:x', { anchors: [anchor] }]]) }) as never;
  const sp = { meta: { ticket: '#12' }, fields: {}, parent: 'mod:x' } as never;
  assert.deepEqual(specTicket(ws, k('billing:api/**'), sp), { ref: '#12', kind: 'key' }, 'never #12 of portal');
  assert.equal(specTicket(ws, k('portal:web/**'), sp)?.url, 'https://github.com/acme/portal/issues/12');
  assert.equal(specTicket(ws, { byId: new Map() } as never, sp)?.url, 'https://github.com/acme/portal/issues/12', 'its project cannot be told: the only GitHub one');
});

test('a Spec\'s issue is read and closed with gh only once it is done and with a yes; its pull request is written from it', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await addRepo(ws, fx.portalUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (input: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, input, g); assert.ok(r.ok, JSON.stringify(r.issues)); };
  w({ type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.' } });
  w({ type: 'module', in: 'app:tienda', title: 'Devoluciones', kind: 'feature', status: 'active', summary: 'Devolver un pedido.', anchors: ['billing:api/src/main/java/acme/RefundResource.java'], fields: { purpose: 'El cliente devuelve un pedido.' } });
  w({ type: 'flow', in: 'mod:devoluciones', title: 'Devolver parte', status: 'active', summary: 'Una línea de dos.', fields: { goal: 'Solo vuelve lo devuelto.', actors: ['Cliente'], steps: [{ step: 'Devuelve una línea', actor: 'Cliente', expected: 'Ve su reembolso' }] } });
  w({ type: 'specification', in: 'mod:devoluciones', title: 'Devolución parcial', status: 'active', summary: 'Devolver solo algunas líneas.', meta: { ticket: 'acme/billing#12' }, fields: {
    goal: 'Un cliente recupera solo lo que devuelve.',
    changes: [{ piece: 'mod:devoluciones', change: 'Una devolución nombra sus líneas' }],
    acceptance: [{ criterion: 'Devolver una línea de dos reembolsa solo esa', flow: 'flow:devolver-parte' }],
  } });
  const k = () => loadKnowledge(ws), sp = () => k().byId.get('sp:devolucion-parcial')!;
  assert.equal(specRepo(ws, k(), sp()), 'billing', 'the project its changed pieces are anchored in');
  assert.deepEqual(specTicket(ws, k(), sp()), ticketOf('acme/billing#12'));
  assert.match(context(g, ws, 'sp:devolucion-parcial'), /\nTicket: acme\/billing#12 \(`laru spec ticket sp:devolucion-parcial`/, 'the agent reads it in its context');

  const calls: Array<{ args: string[]; cwd?: string; body?: string }> = [];
  const fake: Gh = async (args, cwd) => {
    const file = args[args.indexOf('--body-file') + 1];
    calls.push({ args, cwd, ...(args.includes('--body-file') ? { body: readFileSync(file, 'utf8') } : {}) });
    return args[0] === 'issue' && args[1] === 'view' ? JSON.stringify({ state: 'OPEN', title: 'Partial returns', url: 'https://github.com/acme/billing/issues/12' }) : 'https://github.com/acme/billing/pull/5\n';
  };
  assert.deepEqual(await issueState(ws, k(), sp(), fake), { state: 'OPEN', title: 'Partial returns', url: 'https://github.com/acme/billing/issues/12' });
  assert.deepEqual(calls.pop()?.args, ['issue', 'view', '12', '--repo', 'acme/billing', '--json', 'state,title,url']);
  await assert.rejects(closeIssue(ws, k(), sp(), { yes: true, run: fake }), /sp:devolucion-parcial is not done yet: flow:devolver-parte has no spec/);
  assert.equal(calls.length, 0, 'a Spec not done closes nothing');

  // its flow passes in a run after it: the Spec is done
  writeFileSync(join(ws.root, specPath(k().byId.get('flow:devolver-parte')!)), "test('Devolver parte', async () => {});\n");
  mkdirSync(join(stateDir(ws), 'runs'), { recursive: true });
  writeFileSync(join(stateDir(ws), 'runs', 'index.jsonl'), `${JSON.stringify({ run: '7', flow: 'devolver-parte', status: 'passed', at: new Date(Date.now() + 1000).toISOString() })}\n`);
  const asked = await closeIssue(ws, k(), sp(), { run: fake });
  assert.equal(asked.closed, false);
  assert.equal(calls.length, 0, 'without a yes it only says what it would do');
  assert.match(asked.comment, /^Hecha en Laru: \*\*Devolución parcial\*\* \(`sp:devolucion-parcial`\)\. Sus criterios de aceptación pasan:\n\n- Devolver una línea de dos reembolsa solo esa — `flow:devolver-parte`: pasó en el run 7, \d{4}-/);
  assert.equal((await closeIssue(ws, k(), sp(), { yes: true, run: fake })).closed, true);
  assert.deepEqual(calls.pop()?.args, ['issue', 'close', '12', '--repo', 'acme/billing', '--comment', asked.comment]);

  // a change in the working copy, and the evidence of its flow shared through the workspace's GitHub remote
  const checkout = ws.checkouts.billing;
  writeFileSync(join(checkout, 'api/src/main/java/acme/RefundResource.java'), readFileSync(join(checkout, 'api/src/main/java/acme/RefundResource.java'), 'utf8').replace('return null;', 'return Response.accepted().build();'));
  mkdirSync(join(ws.root, 'evidence', 'devolver-parte'), { recursive: true });
  writeFileSync(join(ws.root, 'evidence', 'devolver-parte', 'evidence.json'), '{}\n');
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/tienda-docs.git'], { cwd: ws.root });
  const pr = await prBody(ws, k(), g, sp());
  assert.equal(pr.title, 'Devolución parcial');
  assert.equal(pr.repo, 'billing');
  for (const part of [
    'Ticket: [acme/billing#12](https://github.com/acme/billing/issues/12)',
    '## Objetivo\n\nUn cliente recupera solo lo que devuelve.',
    '## Cambios\n\n- `mod:devoluciones`: Una devolución nombra sus líneas',
    '## Criterios de aceptación (hecha)\n\n- [x] Devolver una línea de dos reembolsa solo esa — `flow:devolver-parte`: pasó en el run 7',
    '## Impacto\n\n- Ficheros cambiados: 1\n- Servicios: `svc:billing-api` (1)',
    'Piezas cuyo código cambió: `mod:devoluciones`',
    '## Cobertura de lo que cambió (billing)\n\nNinguna línea cambiada la cuenta un informe de cobertura',
    '## Evidencia\n\n- `flow:devolver-parte`: [evidence/devolver-parte](https://github.com/acme/tienda-docs/tree/HEAD/evidence/devolver-parte)',
  ]) assert.ok(pr.body.includes(part), `${part}\n— not in —\n${pr.body}`);

  const shown = await openPr(ws, k(), g, sp(), { run: fake });
  assert.equal(shown.url, undefined);
  assert.equal(calls.length, 0, 'without a yes no pull request is opened');
  const opened = await openPr(ws, k(), g, sp(), { yes: true, run: fake });
  const call = calls.pop()!;
  assert.deepEqual([call.args.slice(0, 4), call.args[4], call.cwd, call.body], [['pr', 'create', '--title', 'Devolución parcial'], '--body-file', checkout, pr.body], 'from its checkout, the description through a file');
  assert.ok(call.args[5].startsWith(stateDir(ws)) && !existsSync(call.args[5]), 'the file is in Laru\'s state, never the repo, and goes when it is done');
  assert.equal(opened.url, 'https://github.com/acme/billing/pull/5');

  // a Jira key is only linked
  w({ type: 'specification', in: 'mod:devoluciones', title: 'Devolución total', status: 'draft', summary: 'Todo el pedido.', meta: { ticket: 'SHOP-9' }, fields: { goal: 'g', changes: [{ piece: 'mod:devoluciones', change: 'c' }], acceptance: [{ criterion: 'c', flow: 'flow:devolver-parte' }] } });
  await assert.rejects(issueState(ws, k(), k().byId.get('sp:devolucion-total')!, fake), /SHOP-9 is not a GitHub issue: Laru only links it/);
  assert.match((await prBody(ws, k(), g, k().byId.get('sp:devolucion-total')!)).body, /\nTicket: SHOP-9\n/);
});
